registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { REGISTERED_CANONICAL_STAGES } from '@gobing-ai/spur-domain';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Window as HappyWindow } from 'happy-dom';
import { createElement } from 'react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import AgentsView from '../../../src/modules/settings/AgentsView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

// Regression (2026-10-17): Settings › Agents showed only "Fleet roster unavailable" — the
// configured roles/stages/executors rendered only when BOTH the fleet and the process feed
// succeeded, and every poll aborted the previous in-flight request, whose AbortError was
// reported as a feed failure. A feed slower than the poll interval therefore never rendered.

const FLEET = {
    path: '/p',
    enabled: true,
    strategy: null,
    orchestrator: { state: 'missing', reason: 'no-orchestrator-declared' },
    members: [],
    capacity: { total: 0, enabled: 0, writeCapable: 0, missing: [] },
    roles: [
        { name: 'auditor', tier: 'cheap', stages: [], isCustom: true, electedExecutor: null, candidateExecutors: [] },
    ],
    stages: [],
    executors: [],
};

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A feed that answers after `ms`, honouring abort like the platform fetch. */
const slow = (input: Request, ms: number, body: () => Response): Promise<Response> =>
    new Promise((resolve, reject) => {
        const handle = setTimeout(() => resolve(body()), ms);
        input.signal.addEventListener('abort', () => {
            clearTimeout(handle);
            reject(input.signal.reason);
        });
    });

afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

afterAll(async () => {
    await teardownHappyDom();
});

test('member and readiness reads fail independently of each other and Fleet', async () => {
    for (const failed of ['status', 'agent-readiness']) {
        setFetchForTesting((async (input: Request) => {
            if (input.url.endsWith('/project/fleet')) return json(FLEET);
            if (input.url.endsWith('/processes')) return json({ processes: [] });
            if (input.url.endsWith(`/integrations/${failed}`)) return json({}, 500);
            if (input.url.endsWith('/integrations/status')) return json({ a2a: { members: [] } });
            return json({
                available: true,
                agents: [
                    {
                        agent: 'claude',
                        label: 'Claude Code',
                        state: 'active',
                        detail: 'Ready',
                        remedy: null,
                        observedCalls: 0,
                    },
                ],
            });
        }) as typeof fetch);
        const view = render(createElement(AgentsView, { pollMs: 60_000 }));
        await waitFor(() => expect(view.container.textContent).toContain('auditor'));
        await waitFor(() =>
            expect(view.container.textContent).toContain(
                failed === 'status' ? 'A2A members unavailable' : 'MCP readiness unavailable',
            ),
        );
        expect(view.container.textContent).toContain(
            failed === 'status' ? 'Claude Code' : 'No members declare an A2A surface.',
        );
        cleanup();
    }
});

test('readiness absence and section filters survive a failed fleet read without rereading', async () => {
    for (const status of [404, 503]) {
        let reads = 0;
        setFetchForTesting((async (input: Request) => {
            if (input.url.endsWith('/integrations/status')) return json({ a2a: { members: [] } });
            if (input.url.endsWith('/integrations/agent-readiness')) {
                reads += 1;
                return json({}, status);
            }
            return json({}, 500);
        }) as typeof fetch);
        const view = render(createElement(AgentsView, { pollMs: 60_000 }));
        await waitFor(() =>
            expect(view.container.textContent).toContain('This server does not report per-agent readiness.'),
        );
        fireEvent.click(view.container.querySelector('[data-section-filter="mcp"]') as HTMLElement);
        expect((view.container.querySelector('[data-a2a-members-section]') as HTMLElement).hidden).toBe(true);
        fireEvent.click(view.container.querySelector('[data-section-filter="a2a"]') as HTMLElement);
        expect((view.container.querySelector('[data-mcp-readiness-section]') as HTMLElement).hidden).toBe(true);
        fireEvent.click(view.container.querySelector('[data-section-filter="all"]') as HTMLElement);
        expect(reads).toBe(1);
        cleanup();
    }
});

test('Settings renders member credentials, receipts, readiness and on-demand card JSON', async () => {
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
        if (url.pathname.endsWith('/integrations/agent-readiness'))
            return json({
                available: true,
                agents: [
                    {
                        agent: 'claude',
                        label: 'Claude Code',
                        state: 'not-configured',
                        detail: 'Missing entry',
                        remedy: 'Configure MCP',
                        transport: null,
                        observedCalls: 0,
                    },
                ],
            });
        if (url.pathname.endsWith('/agent-card.json')) {
            cards += 1;
            return json({ name: 'local-card' });
        }
        return json({}, 500);
    }) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('receipt-1'));
    expect(view.container.textContent).toContain('write-fenced');
    expect(view.container.textContent).toContain('PEER_TOKEN');
    expect(view.container.textContent).toContain('unset');
    expect(view.container.textContent).toContain('Configure MCP');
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

test('configured roles render when the process feed fails', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(FLEET) : json({ error: 'boom' }, 500)) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('auditor'));
});

test('a feed slower than the poll interval still renders instead of reporting failure', async () => {
    setFetchForTesting(((input: Request) =>
        slow(input, 150, () =>
            input.url.endsWith('/project/fleet') ? json(FLEET) : json({ processes: [] }),
        )) as unknown as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 40 }));
    await waitFor(() => expect(view.container.textContent).toContain('auditor'), { timeout: 1000 });
    expect(view.container.querySelector('[data-roster-fetch-failed]')).toBeNull();
});

// Regression (1321): the fallback stage table named `/sp:brainstorm`, a command that does not exist.
test('fallback stages name the shipped brainstorm command', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(FLEET) : json({ processes: [] })) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('/sp:dev-brainstorm'));
    expect(view.container.textContent).not.toContain('/sp:brainstorm');
});

// Regression (1321): fallback skills must mirror the registry's `reasoning_skill`
// (packages/domain/src/stage-registry/schema.ts), which the live server path renders.
test('fallback stages name the registry reasoning skills', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(FLEET) : json({ processes: [] })) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('sp:code-implementation'));
    const expectedStageIds = [
        'plan',
        'refine',
        'brainstorm',
        'implement',
        'test',
        'review',
        'verify',
        'dogfood',
        'wrap',
        'changelog',
    ];
    const registrySkills = new Map(REGISTERED_CANONICAL_STAGES.map((stage) => [stage.id, stage.reasoning_skill]));
    const cards = [...view.container.querySelectorAll('[data-stage-card]')];
    expect(cards.map((card) => card.getAttribute('data-stage-card'))).toEqual(expectedStageIds);
    for (const id of expectedStageIds) {
        const badge = view.container.querySelector(`[data-stage-card="${id}"] [title^="Reasoning skill: "]`);
        expect(badge?.getAttribute('title')).toBe(`Reasoning skill: ${registrySkills.get(id)}`);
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
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    // The roster lives on the Fleet tab; roles/stages are the default view.
    await waitFor(() => expect(view.container.textContent).toContain('auditor'));
    const fleetTab = [...view.container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Fleet'));
    expect(fleetTab).toBeDefined();
    fireEvent.click(fleetTab as HTMLButtonElement);
    await waitFor(() => expect(view.container.querySelector('[data-roster-entry="proj-a2a"]')).not.toBeNull());
    const badge = (id: string): string | null =>
        view.container.querySelector(`[data-roster-entry="${id}"] [data-roster-transport]`)?.textContent ?? null;
    expect(badge('proj-a2a')).toBe('A2A');
    expect(badge('proj-cross')).toBe('Cross-project');
    expect(badge('proj-a2a-env')).toBe('A2A');
    expect(badge('proj-coder')).toBeNull();

    // Real FleetService remote payloads must never show executor-unavailable or capability-unknown.
    for (const id of ['proj-a2a', 'proj-cross', 'proj-a2a-env']) {
        const card = view.container.querySelector(`[data-roster-entry="${id}"]`);
        expect(card?.querySelector('[data-roster-issue="executor-unavailable"]')).toBeNull();
        expect(card?.querySelector('[data-roster-issue="capability-unknown"]')).toBeNull();
    }

    // Role-less remote cards surface localId and target instead of generic "member" / blank executor.
    expect(view.container.querySelector('[data-roster-entry="proj-a2a"] [data-roster-role]')?.textContent).toBe(
        'macmini-coder',
    );
    expect(view.container.querySelector('[data-roster-entry="proj-a2a"] [data-roster-executor]')?.textContent).toBe(
        'https://peer.example/.well-known/agent-card.json',
    );
    expect(view.container.querySelector('[data-roster-entry="proj-cross"] [data-roster-executor]')?.textContent).toBe(
        'other-project/coder-1',
    );
    expect(view.container.querySelector('[data-roster-entry="proj-a2a-env"] [data-roster-executor]')?.textContent).toBe(
        'env:UNSET_PEER_URL',
    );

    // The existing lifecycle states stay visible beside the badge, and unset a2aEnv names the variable.
    const envCard = view.container.querySelector('[data-roster-entry="proj-a2a-env"]');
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
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.querySelector('[data-roster-fetch-failed="true"]')).not.toBeNull());
    const alert = view.container.querySelector('[data-roster-fetch-failed="true"]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('Fleet roster unavailable');
});
