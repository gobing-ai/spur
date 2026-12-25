registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Window as HappyWindow } from 'happy-dom';
import { createElement } from 'react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import ProcessesView from '../../../src/modules/projects/ProcessesView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

// Projects › Fleet: declared roster + A2A members around the process watch list.

const FLEET = {
    path: '/p',
    enabled: true,
    strategy: null,
    orchestrator: { state: 'missing', reason: 'no-orchestrator-declared' },
    members: [] as unknown[],
    capacity: { total: 0, enabled: 0, writeCapable: 0, missing: [] },
};
const CODER = {
    instanceId: 'proj-coder',
    localId: 'coder',
    role: 'coder',
    executor: 'claude',
    enabled: true,
    writeCapable: true,
    capabilityState: 'available',
};

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const originalEventSource = globalThis.EventSource;

afterEach(() => {
    cleanup();
    resetFetchForTesting();
    globalThis.EventSource = originalEventSource;
});

afterAll(async () => {
    await teardownHappyDom();
});

test('a declared member with no process is listed, and its card opens the pane that starts it', async () => {
    let streams = 0;
    globalThis.EventSource = class {
        constructor() {
            streams += 1;
        }
        close() {}
        addEventListener() {}
    } as unknown as typeof EventSource;
    let started = false;
    setFetchForTesting((async (input: Request) => {
        const { pathname } = new URL(input.url, 'http://localhost');
        if (pathname.endsWith('/project/fleet')) return json({ ...FLEET, members: [CODER] });
        if (pathname.endsWith('/agents/proj-coder/start') && input.method === 'POST') {
            started = true;
            return json({ ok: true }, 201);
        }
        if (pathname.endsWith('/processes'))
            return json({
                processes: started
                    ? [
                          {
                              agentId: 'proj-coder',
                              pid: 7,
                              status: 'running',
                              startedAt: '2026-11-23T00:00:00.000Z',
                              exitCode: null,
                          },
                      ]
                    : [],
            });
        return json({}, 500);
    }) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 20 }));
    const card = '[data-fleet-section] [data-roster-entry="proj-coder"]';
    await waitFor(() => expect(view.container.querySelector(card)?.textContent).toContain('not-started'));
    expect(view.container.querySelector('[data-processes-tab-empty]')).not.toBeNull();

    const opener = view.container.querySelector(`${card} button`) as HTMLButtonElement;
    fireEvent.click(opener);
    const start = () => view.container.querySelector('[data-member-start]') as HTMLButtonElement;
    const stop = () => view.container.querySelector('[data-member-stop]') as HTMLButtonElement;
    expect(start().disabled).toBe(false);
    expect(streams).toBe(0); // nothing to attach to before the first start
    fireEvent.click(start());
    // The open pane follows the poll: the started member can now be stopped.
    await waitFor(() => expect(stop().disabled).toBe(false));
    expect(start().disabled).toBe(true);
    // The stream opens in an effect, which can run after the render that enabled Stop.
    await waitFor(() => expect(streams).toBe(1));

    fireEvent.click(view.container.querySelector('[data-member-detail-close]') as HTMLElement);
    expect(view.container.querySelector('[data-member-detail]')).toBeNull();
    expect(document.activeElement).toBe(opener);
});

test('a refused start shows the reason the server gave', async () => {
    setFetchForTesting((async (input: Request) => {
        const { pathname } = new URL(input.url, 'http://localhost');
        if (pathname.endsWith('/project/fleet')) return json({ ...FLEET, members: [CODER] });
        if (pathname.endsWith('/processes')) return json({ processes: [] });
        if (pathname.endsWith('/agents/proj-coder/start'))
            return json({ error: 'No agent spec found for "proj-coder"' }, 400);
        return json({}, 500);
    }) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    const card = '[data-fleet-section] [data-roster-entry="proj-coder"] button';
    await waitFor(() => expect(view.container.querySelector(card)).not.toBeNull());
    fireEvent.click(view.container.querySelector(card) as HTMLElement);
    fireEvent.click(view.container.querySelector('[data-member-start]') as HTMLElement);
    await waitFor(() =>
        expect(view.container.querySelector('[data-lifecycle-error]')?.textContent).toBe(
            'start failed: No agent spec found for "proj-coder"',
        ),
    );
});

test('a project without a fleet says it is optional and shows the config to add', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(FLEET) : json({}, 500)) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.querySelector('[data-roster-empty]')).not.toBeNull());
    const empty = view.container.querySelector('[data-roster-empty]');
    expect(empty?.textContent).toContain('optional');
    const agent = Bun.YAML.parse(empty?.querySelector('pre')?.textContent ?? '') as {
        agent: { fleet: { orchestrator: string; members: Array<{ id: string }> } };
    };
    expect(agent.agent.fleet.members.map((m) => m.id)).toContain(agent.agent.fleet.orchestrator);
});

test('an unreadable fleet feed is reported while the process list still renders', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/processes') ? json({ processes: [] }) : json({}, 500)) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('the fleet feed could not be read'));
    expect(view.container.querySelector('[data-processes-tab-empty]')).not.toBeNull();
});

test('feeds slower than the poll interval still render instead of being aborted by the next tick', async () => {
    setFetchForTesting(
        ((input: Request) =>
            new Promise<Response>((resolve, reject) => {
                const handle = setTimeout(
                    () =>
                        resolve(
                            input.url.endsWith('/project/fleet')
                                ? json({ ...FLEET, members: [CODER] })
                                : json({ processes: [] }),
                        ),
                    150,
                );
                input.signal.addEventListener('abort', () => {
                    clearTimeout(handle);
                    reject(input.signal.reason);
                });
            })) as unknown as typeof fetch,
    );
    const view = render(createElement(ProcessesView, { pollMs: 40 }));
    await waitFor(() => expect(view.container.querySelector('[data-roster-grid]')).not.toBeNull(), { timeout: 1000 });
});

test('Fleet renders member credentials, receipts and on-demand card JSON', async () => {
    let cards = 0;
    setFetchForTesting((async (input: Request) => {
        const url = new URL(input.url, 'http://localhost');
        if (url.pathname.endsWith('/project/fleet')) return json(FLEET);
        if (url.pathname.endsWith('/processes')) return json({ processes: [] });
        if (url.pathname.endsWith('/integrations/status'))
            return json({
                a2a: {
                    enabled: true,
                    auth: { envName: 'A2A_TOKEN' },
                    members: [
                        {
                            member: 'local',
                            direction: 'inbound',
                            role: 'coder',
                            writeFenced: true,
                            cardUrl: 'http://localhost/a2a/members/local/.well-known/agent-card.json',
                        },
                        {
                            member: 'peer',
                            direction: 'outbound',
                            kind: 'a2a',
                            target: 'https://peer.example',
                            auth: { envName: 'PEER_TOKEN', tokenPresent: false },
                        },
                    ],
                },
            });
        if (url.pathname.endsWith('/a2a/requests')) return json([]);
        if (url.pathname.endsWith('/a2a/threads/messages'))
            return json({
                messages: [{ id: 'receipt-1', kind: 'request', status: 'sent', taskId: null, requestKey: 'a2a:1' }],
            });
        if (url.pathname.endsWith('/agent-card.json')) {
            cards += 1;
            return json({ name: 'local-card' });
        }
        return json({}, 500);
    }) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('receipt-1'));
    expect(view.container.textContent).toContain('write-fenced');
    expect(view.container.textContent).toContain('PEER_TOKEN');
    expect(view.container.textContent).toContain('unset');
    expect(cards).toBe(0);
    const browser = window as unknown as HappyWindow;
    browser.happyDOM.setURL('http://localhost');
    fireEvent.click(view.getByTestId('integrations-a2a-card-load'));
    try {
        await waitFor(() => expect(view.getByTestId('integrations-a2a-card-json').textContent).toContain('local-card'));
        expect(cards).toBe(1);
    } finally {
        browser.happyDOM.setURL('about:blank');
    }
});

// ─── 1441 R1: the transport badge, beside the lifecycle states ──────────────────────────────
test('remote members carry a transport badge, render remote target without false executor errors, and local rows carry none', async () => {
    const fleet = {
        ...FLEET,
        members: [
            {
                instanceId: 'proj-coder',
                localId: 'coder',
                role: 'coder',
                executor: 'claude',
                enabled: true,
                writeCapable: true,
                capabilityState: 'available',
            },
            {
                instanceId: 'proj-a2a',
                localId: 'macmini-coder',
                executor: '',
                enabled: true,
                writeCapable: false,
                capabilityState: 'unavailable',
                a2a: 'https://peer.example/.well-known/agent-card.json',
                a2aEnv: 'MACMINI_A2A_URL',
                authEnv: 'PEER_TOKEN',
            },
            {
                instanceId: 'proj-cross',
                localId: 'tslibs-coder',
                executor: '',
                enabled: true,
                writeCapable: false,
                capabilityState: 'unavailable',
                project: 'other-project',
                member: 'coder-1',
                authEnv: 'CROSS_TOKEN',
            },
            {
                instanceId: 'proj-a2a-env',
                localId: 'macmini-env',
                executor: '',
                enabled: false,
                writeCapable: false,
                capabilityState: 'unknown',
                a2aEnv: 'UNSET_PEER_URL',
                authEnv: 'PEER_TOKEN',
            },
        ],
    };
    // The roster needs BOTH feeds: the declaration and the observed process list.
    const processes = {
        processes: [
            {
                agentId: 'proj-coder',
                status: 'running',
                startedAt: '2026-11-23T00:00:00.000Z',
                pid: 11,
                exitCode: null,
            },
            {
                agentId: 'proj-a2a',
                status: 'running',
                startedAt: '2026-11-23T00:00:00.000Z',
                pid: 12,
                exitCode: null,
            },
            {
                agentId: 'proj-cross',
                status: 'running',
                startedAt: '2026-11-23T00:00:00.000Z',
                pid: 13,
                exitCode: null,
            },
        ],
    };
    setFetchForTesting((async (input: Request) => {
        if (input.url.endsWith('/project/fleet')) return json(fleet);
        if (input.url.endsWith('/processes')) return json(processes);
        return json({ error: 'unexpected read' }, 500);
    }) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    await waitFor(() =>
        expect(view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-a2a"]')).not.toBeNull(),
    );
    const badge = (id: string): string | null =>
        view.container.querySelector(`[data-fleet-section] [data-roster-entry="${id}"] [data-roster-transport]`)
            ?.textContent ?? null;
    expect(badge('proj-a2a')).toBe('A2A');
    expect(badge('proj-cross')).toBe('Cross-project');
    expect(badge('proj-a2a-env')).toBe('A2A');
    expect(badge('proj-coder')).toBeNull();

    // Real FleetService remote payloads must never show executor-unavailable or capability-unknown.
    for (const id of ['proj-a2a', 'proj-cross', 'proj-a2a-env']) {
        const card = view.container.querySelector(`[data-fleet-section] [data-roster-entry="${id}"]`);
        expect(card?.querySelector('[data-roster-issue="executor-unavailable"]')).toBeNull();
        expect(card?.querySelector('[data-roster-issue="capability-unknown"]')).toBeNull();
    }

    // Role-less remote cards surface localId and target instead of generic "member" / blank executor.
    expect(
        view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-a2a"] [data-roster-role]')
            ?.textContent,
    ).toBe('macmini-coder');
    expect(
        view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-a2a"] [data-roster-executor]')
            ?.textContent,
    ).toBe('https://peer.example/.well-known/agent-card.json');
    expect(
        view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-cross"] [data-roster-executor]')
            ?.textContent,
    ).toBe('other-project/coder-1');
    expect(
        view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-a2a-env"] [data-roster-executor]')
            ?.textContent,
    ).toBe('env:UNSET_PEER_URL');

    // The existing lifecycle states stay visible beside the badge, and unset a2aEnv names the variable.
    const envCard = view.container.querySelector('[data-fleet-section] [data-roster-entry="proj-a2a-env"]');
    expect(envCard?.querySelector('[data-roster-declared]')?.textContent).toContain('disabled · remote transport');
    expect(envCard?.querySelector('[data-roster-issue="disabled"]')?.textContent).toContain('UNSET_PEER_URL');
});

// ─── R8/R9: unavailable process feed reports the roster as unavailable, not stopped ───────────
test('unavailable process feed reports the roster as unavailable instead of treating members as stopped', async () => {
    const fleet = {
        ...FLEET,
        members: [
            {
                instanceId: 'proj-coder',
                localId: 'coder',
                role: 'coder',
                executor: 'claude',
                enabled: true,
                writeCapable: true,
                capabilityState: 'available',
            },
        ],
    };
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(fleet) : json({ error: 'boom' }, 500)) as typeof fetch);
    const view = render(createElement(ProcessesView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.querySelector('[data-roster-fetch-failed="true"]')).not.toBeNull());
    const alert = view.container.querySelector('[data-roster-fetch-failed="true"]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('Live member status unavailable');
    expect(alert?.textContent).toContain('proj-coder');
    expect(view.container.querySelector('[data-roster-grid]')).toBeNull();
    // The A2A read fails on its own too, without taking the roster section with it.
    await waitFor(() => expect(view.container.textContent).toContain('A2A members unavailable'));
    expect(view.container.querySelector('[data-fleet-section]')?.textContent).toContain('Fleet Enabled');
});
