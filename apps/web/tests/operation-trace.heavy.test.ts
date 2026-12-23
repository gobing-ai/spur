/**
 * E722 task 1689 — Trace shows an operation as a readable execution tree.
 *
 * Failure modes first: wrong nesting/order; Turn and Work merged; no cause or member link; a host
 * run showing a message; a member run shown twice; an old response without steps failing to render;
 * a blank instead of "not recorded"; a link unreachable by keyboard.
 */
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { messageLink } from '../src/lib/integration-helpers';
import { a2aTimelineInput, decodeA2aFilters, withA2aFilters } from '../src/modules/observability/a2a-sequence-model';
import { OperationsList, operationRunTarget, parseOperationsList } from '../src/modules/observability/OperationsList';
import {
    formatDuration,
    layoutTraceTree,
    OperationTree,
    shortId,
    type TraceStep,
    type TraceTreeNode,
} from '../src/modules/observability/OperationTree';
import { parseAgentTrace } from '../src/modules/observability/TraceTab';
import { registerHappyDom, teardownHappyDom } from './happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
afterEach(() => cleanup());

const ROOT = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const DUP = `${MEMBER}:implement`;
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';

const STEP = {
    operationId: 'op-1',
    op: 'task.run',
    target: '0400',
    origin: 'a2a',
    caller: 'operator',
    parentOperationId: null,
    workflow: 'task-pipeline',
    stage: 'implement',
    executor: 'coder-1',
    message: null,
    turn: 'failed',
    work: 'not-done',
    workDetail: 'task 0400 status testing',
    cause: 'tsc failed on line 3',
    startedAt: '2026-12-22T00:00:00.000Z',
    durationMs: 1500,
    evidence: ['run:11111111-1111-4111-8111-111111111111'],
    childRunIds: [MEMBER],
};

const NODES: TraceTreeNode[] = [
    { runId: ROOT, kind: 'workflow', status: 'failed', parentRunId: null, steps: [STEP] },
    { runId: MEMBER, kind: 'agent', status: 'failed', parentRunId: ROOT },
    // A member run's own `<runId>:<action>` row must fold into its parent, not show twice.
    { runId: DUP, kind: 'agent', status: 'failed', parentRunId: MEMBER },
];

describe('1689 — the operation tree (AC1)', () => {
    test('workflow → stage step → member run nest in that order and a member run appears once', () => {
        const { container } = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: NODES }, runId: MEMBER }),
        );
        const nodes = container.querySelectorAll('[data-trace-node]');
        expect([...nodes].map((node) => node.getAttribute('data-trace-node'))).toEqual([ROOT, MEMBER]);
        const steps = container.querySelectorAll('[data-trace-step]');
        expect(steps).toHaveLength(1);
        expect(steps[0]?.getAttribute('data-trace-step')).toBe('task.run');
        expect(container.textContent).toContain('implement');
        expect(container.textContent).toContain('0400');
        // The requested run is the member run, marked current on its own row.
        expect(container.querySelector('[data-trace-node-requested="true"]')?.getAttribute('data-trace-node')).toBe(
            MEMBER,
        );
        // A requested folded `<parent>:<action>` row marks its parent as current instead.
        cleanup();
        const folded = render(createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: NODES }, runId: DUP }));
        expect(
            folded.container.querySelector('[data-trace-node-requested="true"]')?.getAttribute('data-trace-node'),
        ).toBe(MEMBER);
    });

    test('list markup is nested lists (no tree ARIA role) and ids carry a copy affordance', () => {
        const { container } = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: NODES }, runId: ROOT }),
        );
        expect(container.querySelector('[role="tree"]')).toBeNull();
        expect(container.querySelectorAll('ul li').length).toBeGreaterThan(2);
        const copy = container.querySelector('button[aria-label^="Copy run"]');
        expect(copy).not.toBeNull();
        expect(shortId(ROOT)).toBe('11111111…1111');
    });

    test('a run that no step claims is listed under its parent and rendered once', () => {
        const nodes: TraceTreeNode[] = [
            { runId: ROOT, kind: 'workflow', status: 'done', parentRunId: null, steps: [] },
            { runId: MEMBER, kind: 'agent', status: 'exited', parentRunId: ROOT },
        ];
        const layout = layoutTraceTree(nodes, ROOT);
        expect(layout.unclaimed.get(ROOT)).toEqual([MEMBER]);
        const { container } = render(createElement(OperationTree, { tree: { rootRunId: ROOT, nodes }, runId: ROOT }));
        expect(container.querySelectorAll(`[data-trace-node="${MEMBER}"]`)).toHaveLength(1);
    });
});

describe('1689 — Turn and Work are separate, missing reads "not recorded" (AC2)', () => {
    test('Turn and Work (now) are distinct labelled rows, with the unmet condition', () => {
        const { container } = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: NODES }, runId: ROOT }),
        );
        const text = container.textContent ?? '';
        expect(text).toContain('Turn');
        expect(text).toContain('Work (now)');
        expect(text).toContain('failed');
        expect(text).toContain('not done — task 0400 status testing');
    });

    test('a blank value reads "not recorded" and an old response without steps still renders', () => {
        const old: TraceTreeNode[] = [{ runId: ROOT, kind: 'workflow', status: 'done', parentRunId: null }];
        const { container } = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: old }, runId: ROOT }),
        );
        expect(container.querySelector(`[data-trace-node="${ROOT}"]`)).not.toBeNull();
        expect(container.textContent).not.toContain('undefined');
        const absent = parseAgentTrace({ rootRunId: ROOT, nodes: [{ runId: ROOT, kind: 'workflow', status: 'done' }] });
        expect(absent?.nodes[0]?.steps).toBeUndefined();

        const emptyStep: TraceTreeNode = {
            runId: ROOT,
            kind: 'workflow',
            status: 'done',
            parentRunId: null,
            steps: [{ turn: 'not-recorded', work: 'not-recorded' }],
        };
        const view = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: [emptyStep] }, runId: ROOT }),
        );
        expect(view.container.textContent).toContain('not recorded');
        expect(formatDuration(null)).toBe('not recorded');
        expect(formatDuration(1500)).toBe('1.5 s');
    });
});

describe('1689 — a step shows every recorded fact (R4, R5)', () => {
    const show = (step: TraceStep) =>
        render(
            createElement(OperationTree, {
                tree: {
                    rootRunId: ROOT,
                    nodes: [{ runId: ROOT, kind: 'workflow', status: 'done', parentRunId: null, steps: [step] }],
                },
                runId: ROOT,
            }),
        ).container;
    const value = (container: HTMLElement, term: string) =>
        [...container.querySelectorAll('dt')].find((dt) => dt.textContent === term)?.nextElementSibling?.textContent;

    test('origin, executor and turn are labelled, and the turn has an icon beside its text', () => {
        const container = show(STEP);
        expect(value(container, 'Origin')).toBe('a2a');
        expect(value(container, 'Executor')).toBe('coder-1');
        expect(value(container, 'Turn')).toBe('✗ failed');
    });

    test('an absent fact reads "not recorded" in its own row, never the raw enum', () => {
        const container = show({ turn: 'not-recorded', work: 'not-recorded' });
        for (const term of ['Origin', 'Executor', 'Turn', 'Work (now)', 'Evidence']) {
            expect(value(container, term)).toBe('not recorded');
        }
        // An older response without a \`cause\` field is not a failure.
        expect(container.querySelector('[data-testid="trace-step-cause"]')).toBeNull();
    });

    test('a dispatched step links to its message in the A2A sequence (1690 R4)', () => {
        const container = show({
            ...STEP,
            message: { id: MESSAGE_ID, threadId: 'thread-1', createdAt: '2026-12-22T00:00:00.000Z' },
        });
        const href = container.querySelector('[data-testid="trace-step-message"]')?.getAttribute('href') ?? '';
        expect(href).toContain('/board/observability?tab=a2a');
        expect(href).toContain(`a2a.messageId=${MESSAGE_ID}`);
        expect(href).toContain('a2a.threadId=thread-1');
    });

    test('folding a `<parent>:<action>` row keeps its steps and children', () => {
        const child = '33333333-3333-4333-8333-333333333333';
        const nodes: TraceTreeNode[] = [
            { runId: ROOT, kind: 'workflow', status: 'done', parentRunId: null },
            { runId: `${ROOT}:execute`, kind: 'agent', status: 'exited', parentRunId: ROOT, steps: [STEP] },
            { runId: child, kind: 'agent', status: 'exited', parentRunId: `${ROOT}:execute` },
        ];
        const { container } = render(createElement(OperationTree, { tree: { rootRunId: ROOT, nodes }, runId: ROOT }));
        expect(container.querySelectorAll('[data-trace-step]')).toHaveLength(1);
        expect(container.querySelector(`[data-trace-node="${ROOT}"]`)?.parentElement?.textContent).toContain(
            shortId(child),
        );
    });
});

describe('1689 — a failed step shows its cause inline with a keyboard link (R3)', () => {
    test('the cause is inline and the member link is a real anchor', () => {
        const { container } = render(
            createElement(OperationTree, { tree: { rootRunId: ROOT, nodes: NODES }, runId: ROOT }),
        );
        expect(container.querySelector('[data-testid="trace-step-cause"]')?.textContent).toBe('tsc failed on line 3');
        const link = container.querySelector('a.link');
        expect(link?.getAttribute('href')).toContain('runId=');
        expect(link?.getAttribute('href')).toContain(MEMBER);
    });

    test('a host operation shows the same view with no message and no member link', () => {
        const hostStep = { ...STEP, origin: 'cli', executor: null, message: null, childRunIds: [], cause: null };
        const nodes: TraceTreeNode[] = [
            { runId: ROOT, kind: 'workflow', status: 'done', parentRunId: null, steps: [hostStep] },
        ];
        const { container } = render(createElement(OperationTree, { tree: { rootRunId: ROOT, nodes }, runId: ROOT }));
        const text = container.textContent ?? '';
        expect(text).toContain('Turn');
        expect(text).toContain('Work (now)');
        expect(text).not.toContain('Message');
        expect(container.querySelector('a.link')).toBeNull();
        expect(container.querySelector('[data-trace-step="task.run"]')).not.toBeNull();
    });

    test('parseAgentTrace keeps tolerant step fields and drops malformed steps', () => {
        const parsed = parseAgentTrace({
            rootRunId: ROOT,
            requestedRunId: ROOT,
            nodes: [{ runId: ROOT, kind: 'workflow', status: 'failed', parentRunId: null, steps: [STEP, 42] }],
        });
        expect(parsed?.nodes[0]?.steps).toHaveLength(1);
        expect(parsed?.nodes[0]?.steps?.[0]?.op).toBe('task.run');
        expect(parsed?.nodes[0]?.steps?.[0]?.childRunIds).toEqual([MEMBER]);
        expect(JSON.stringify(parsed)).not.toContain('prompt');
    });
});

describe('1690 — the Operations list opens the matching trace (AC1)', () => {
    const listed = async (rows: unknown[], status = 200) => {
        const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
            (async () =>
                new Response(JSON.stringify({ operations: { rows, truncated: false } }), {
                    status,
                })) as unknown as typeof fetch,
        );
        const opened: unknown[] = [];
        const { container } = render(
            createElement(OperationsList, { timeRange: '4h' as never, onNavigate: (intent) => opened.push(intent) }),
        );
        await act(async () => {
            await Bun.sleep(20);
        });
        fetchSpy.mockRestore();
        return { container, opened };
    };

    test('a stage row names its parent run and opens it; an unrecorded turn is not the raw enum', async () => {
        const { container, opened } = await listed([
            { runId: MEMBER, parentRunId: ROOT, op: 'stage.run', target: 'enrich', executor: 'r-1', turn: 'completed' },
            { runId: null, op: 'task.verify', target: '0401', turn: 'not-recorded', work: 'not-recorded' },
        ]);
        expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
            'Operation',
            'Target',
            'Executor',
            'Turn',
            'Work (now)',
            'Duration',
            'Parent run',
        ]);
        const rows = [...container.querySelectorAll('[data-testid="observability-operations-row"]')];
        expect(rows[0]?.textContent).toContain(shortId(ROOT));
        expect(rows[1]?.textContent).not.toContain('not-recorded');
        expect(rows[1]?.querySelector('button')).toBeNull();
        rows[0]?.querySelector('button')?.click();
        expect(opened).toEqual([{ tab: 'trace', runId: ROOT }]);
    });

    test('at 639 px each operation stacks with labelled values instead of a wide table', async () => {
        const original = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query === '(max-width: 639px)',
            addEventListener() {},
            removeEventListener() {},
        })) as unknown as typeof window.matchMedia;
        try {
            const { container } = await listed([{ runId: ROOT, op: 'task.run', target: '0400', turn: 'completed' }]);
            expect(container.querySelector('table')).toBeNull();
            const row = container.querySelector('[data-testid="observability-operations-row"]');
            for (const label of ['Target', 'Executor', 'Turn', 'Work (now)', 'Duration', 'Parent run']) {
                expect(row?.textContent).toContain(label);
            }
        } finally {
            window.matchMedia = original;
        }
    });

    test('a row opens its own run in Trace, and a row without a run has no link', () => {
        expect(operationRunTarget({ runId: 'run-1' })).toEqual({ tab: 'trace', runId: 'run-1' });
        expect(operationRunTarget({ runId: null })).toBeNull();
        const parsed = parseOperationsList({
            operations: {
                rows: [
                    {
                        runId: 'run-1',
                        op: 'task.run',
                        target: '0400',
                        executor: 'coder-1',
                        turn: 'failed',
                        work: 'not-done',
                        workDetail: 'task 0400 status testing',
                        durationMs: 1500,
                    },
                    { runId: null, op: 'task.verify', target: '0401', turn: 'not-recorded', work: 'not-recorded' },
                    'malformed',
                ],
                truncated: true,
            },
        });
        expect(parsed?.rows).toHaveLength(2);
        expect(parsed?.truncated).toBe(true);
        expect(parsed?.rows[1]?.turn).toBe('not-recorded');
    });

    test('error and empty states are separate', async () => {
        const states = (container: HTMLElement) =>
            ['loading', 'empty', 'error', 'table'].filter((state) =>
                container.querySelector(`[data-testid="observability-operations-${state}"]`),
            );
        expect(states((await listed([])).container)).toEqual(['empty']);
        cleanup();
        expect(states((await listed([], 500)).container)).toEqual(['error']);
    });
});

describe('1690 — messages and traces link to each other (AC2)', () => {
    test('a message link carries thread, own time bound and focus id', () => {
        const link = messageLink({ id: MESSAGE_ID, threadId: 'thread-1', createdAt: '2026-12-22T00:00:00.000Z' });
        expect(link).not.toBeNull();
        const params = new URLSearchParams(String(link).split('?')[1]);
        expect(params.get('tab')).toBe('a2a');
        expect(params.get('a2a.threadId')).toBe('thread-1');
        expect(params.get('a2a.since')).toBe('2026-12-22T00:00:00.000Z');
        expect(params.get('a2a.messageId')).toBe(MESSAGE_ID);
        expect(messageLink({ id: '', threadId: null, createdAt: null })).toBeNull();
    });

    test('messageId round-trips in the query codec, is never sent to the timeline, and is dropped when a filter changes', () => {
        const filters = decodeA2aFilters(`a2a.messageId=${MESSAGE_ID}&a2a.threadId=thread-1&keep=1`);
        expect(filters.messageId).toBe(MESSAGE_ID);
        expect(filters.threadId).toBe('thread-1');
        const encoded = new URLSearchParams(`tab=a2a&${withA2aFilters('', filters)}`);
        expect(encoded.get('a2a.messageId')).toBe(MESSAGE_ID);
        // Changing a filter (a new filter object without messageId) removes the focus id and keeps other params.
        const changed = withA2aFilters('tab=a2a&keep=1', { threadId: 'thread-1' });
        expect(changed).not.toContain('messageId');
        expect(changed).toContain('keep=1');
        expect(changed).toContain('tab=a2a');
        const input = a2aTimelineInput(filters);
        expect(JSON.stringify(input)).not.toContain(MESSAGE_ID);
    });
});
