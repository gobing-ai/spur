registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { REGISTERED_CANONICAL_STAGES } from '@gobing-ai/spur-domain';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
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

test('a failed readiness read does not hide the configuration', async () => {
    setFetchForTesting((async (input: Request) =>
        input.url.endsWith('/project/fleet') ? json(FLEET) : json({}, 500)) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('auditor'));
    await waitFor(() => expect(view.container.textContent).toContain('MCP readiness unavailable'));
});

test('the per-project fleet is linked, not rendered, and its feeds are not read', async () => {
    const reads: string[] = [];
    setFetchForTesting((async (input: Request) => {
        reads.push(input.url);
        return input.url.endsWith('/project/fleet') ? json(FLEET) : json({ available: true, agents: [] });
    }) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('auditor'));
    expect(view.container.querySelector('[data-fleet-link] a')?.getAttribute('href')).toBe('/board/projects/fleet');
    for (const gone of ['[data-fleet-section]', '[data-a2a-members-section]', '[data-section-filter="fleet"]'])
        expect(view.container.querySelector(gone)).toBeNull();
    expect(reads.some((url) => /\/processes$|\/integrations\/status$/.test(url))).toBe(false);
});

test('readiness absence and section filters survive a failed fleet read without rereading', async () => {
    for (const status of [404, 503]) {
        let reads = 0;
        setFetchForTesting((async (input: Request) => {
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
        fireEvent.click(view.container.querySelector('[data-section-filter="roles"]') as HTMLElement);
        expect((view.container.querySelector('[data-mcp-readiness-section]') as HTMLElement).hidden).toBe(true);
        fireEvent.click(view.container.querySelector('[data-section-filter="all"]') as HTMLElement);
        expect(reads).toBe(1);
        cleanup();
    }
});

test('Settings renders MCP readiness with its remedy', async () => {
    setFetchForTesting((async (input: Request) => {
        if (input.url.endsWith('/project/fleet')) return json(FLEET);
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
    }) as typeof fetch);
    const view = render(createElement(AgentsView, { pollMs: 60_000 }));
    await waitFor(() => expect(view.container.textContent).toContain('Claude Code'));
    expect(view.container.textContent).toContain('Configure MCP');
});

test('configured roles render when every other feed fails', async () => {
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
