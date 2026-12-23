/**
 * E722 task 1688 — operation read model: turn/work mapping, cause extraction, lineage, work and
 * list windowing. Seeds a migrated in-memory database; the heavy API proof lives in apps/server.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import {
    boundAndRedactCause,
    mapTurn,
    type OperationTraceDeps,
    OperationTraceService,
} from '../../src/services/operation-trace-service';
import type { SpurOpDoneDeps } from '../../src/services/spur-op';

const WBS = '0400';
const MESSAGE = '44444444-4444-4444-8444-444444444444';
const CHILD = '33333333-3333-4333-8333-333333333333';
const SECRET = 'fixture-secret-op-trace-0001';

const DONE_DEPS: SpurOpDoneDeps = {
    taskStatus: async () => 'done',
    taskReady: async () => true,
    verdictPass: async () => true,
    reviewWritten: async () => true,
    featureHasBacklog: async () => false,
};

async function kit(overrides: Partial<OperationTraceDeps> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'op-trace-unit-'));
    const db = await createMigratedDb({ url: ':memory:' });
    const service = (extra: Partial<OperationTraceDeps> = {}) =>
        new OperationTraceService({
            projectPath: dir,
            openDb: async () => db,
            secrets: [SECRET],
            opDoneDeps: () => DONE_DEPS,
            ...overrides,
            ...extra,
        });
    return {
        db,
        dir,
        service,
        close: async () => {
            await db.close();
            rmSync(dir, { recursive: true, force: true });
        },
    };
}

async function insertRun(
    db: Awaited<ReturnType<typeof createMigratedDb>>,
    id: string,
    opts: { metadata?: string; status?: string; started?: number; completed?: number | null } = {},
) {
    await db.run(
        `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
         VALUES (?, 'task-pipeline', ?, ?, ?, ?, 1, 1)`,
        id,
        opts.status ?? 'done',
        opts.started ?? 1_700_000_000_000,
        opts.completed === undefined ? 1_700_000_010_000 : opts.completed,
        opts.metadata ?? '{}',
    );
}

async function insertAction(
    db: Awaited<ReturnType<typeof createMigratedDb>>,
    id: string,
    runId: string,
    opts: { node?: string; kind?: string; status?: string; ok?: number | null; result?: string; created?: number } = {},
) {
    await db.run(
        `INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 100, ?, ?, '2026-12-22T00:00:00.000Z', ?, ?)`,
        id,
        runId,
        opts.node ?? 'implement',
        opts.kind ?? 'agent.run',
        opts.status ?? 'done',
        opts.ok === undefined ? null : opts.ok,
        opts.result ?? null,
        opts.created ?? 10,
        opts.created ?? 10,
    );
}

async function insertCoord(
    db: Awaited<ReturnType<typeof createMigratedDb>>,
    runId: string,
    opts: { status?: string; messageIds?: string[]; started?: string; parent?: string; artifacts?: string } = {},
) {
    await db.run(
        `INSERT INTO coordination_runs (spec_id, agent_kind, run_id, generation, status, started_at, message_ids_json, parent_run_id, artifact_refs_json)
         VALUES ('coder-1', 'a2a', ?, 1, ?, ?, ?, ?, ?)`,
        runId,
        opts.status ?? 'exited',
        opts.started ?? '2026-12-22T00:00:00.000Z',
        JSON.stringify(opts.messageIds ?? []),
        opts.parent ?? null,
        opts.artifacts ?? '[]',
    );
}

const OP = {
    operationId: 'op-1',
    op: 'task.run',
    target: WBS,
    origin: 'a2a',
    caller: 'operator',
};

describe('1688 — turn vocabulary', () => {
    test('each stored status maps to its turn value and unknown is not-recorded', () => {
        expect(mapTurn('exited')).toBe('completed');
        expect(mapTurn('completed')).toBe('completed');
        expect(mapTurn('done')).toBe('completed');
        expect(mapTurn('errored')).toBe('failed');
        expect(mapTurn('failed')).toBe('failed');
        expect(mapTurn('interrupted')).toBe('failed');
        expect(mapTurn('running')).toBe('running');
        expect(mapTurn('pending')).toBe('running');
        expect(mapTurn('paused')).toBe('input-required');
        expect(mapTurn('cancelled')).toBe('cancelled');
        expect(mapTurn('something-else')).toBe('not-recorded');
        expect(mapTurn(null)).toBe('not-recorded');
    });
});

describe('1688 — cause bound and redaction', () => {
    test('a cause is redacted and longer values keep both ends within 2,000 characters', () => {
        expect(boundAndRedactCause('short', [])).toBe('short');
        expect(boundAndRedactCause('token sk-live-secret-0001 here', ['sk-live-secret-0001'])).toBe(
            'token [REDACTED] here',
        );
        const bounded = boundAndRedactCause(`${'a'.repeat(3000)}`, []);
        expect(bounded.length).toBe(2000);
        expect(bounded).toContain('…');
    });
});

describe('1688 — trace: steps, identities, cause and lineage', () => {
    test('a member run exposes agent.run/failed steps, message linkage and the redacted cause', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, CHILD, {
                metadata: JSON.stringify({
                    operation: { ...OP, operationId: 'op-2', parentOperationId: 'op-1' },
                }),
            });
            await insertRun(k.db, 'member-run', {
                metadata: JSON.stringify({ operation: { ...OP, evidence: [] } }),
                started: 1_700_000_000_000,
                completed: 1_700_000_005_000,
            });
            await insertCoord(k.db, 'member-run', { status: 'exited', messageIds: [MESSAGE] });
            await insertCoord(k.db, CHILD, { status: 'exited', messageIds: [MESSAGE], parent: 'member-run' });
            await insertAction(k.db, 'a-ok', 'member-run', {
                kind: 'agent.run',
                status: 'done',
                ok: 1,
                created: 1,
                result: JSON.stringify({
                    ok: true,
                    data: { messageId: MESSAGE, surface: 'fleet', memberId: 'coder-1' },
                }),
            });
            const oversized = `start ${SECRET} ${'z'.repeat(4000)} end`;
            await insertAction(k.db, 'a-fail', 'member-run', {
                kind: 'agent.run',
                node: 'implement',
                status: 'failed',
                ok: 0,
                created: 2,
                result: JSON.stringify({ ok: false, data: { stderrTail: oversized } }),
            });
            await insertAction(k.db, 'a-shell', 'member-run', {
                kind: 'shell',
                status: 'done',
                created: 3,
                result: JSON.stringify({ ok: true, data: { stderrTail: 'not selected' } }),
            });
            const trace = await k.service().trace('member-run');
            const node = trace.nodes.find((entry) => entry.runId === 'member-run');
            expect(node?.steps).toHaveLength(2);
            const step = node?.steps?.[0];
            expect(step?.op).toBe('task.run');
            expect(step?.target).toBe(WBS);
            expect(step?.origin).toBe('a2a');
            expect(step?.caller).toBe('operator');
            expect(step?.executor).toBe('coder-1');
            expect(step?.message?.id).toBe(MESSAGE);
            expect(step?.turn).toBe('completed');
            expect(step?.work).toBe('done');
            expect(step?.childRunIds).toEqual([CHILD]);
            expect(step?.evidence).toContain('run:member-run');
            // The step that succeeded has no cause; the one that failed names its own, redacted.
            expect(step?.cause).toBeNull();
            const failed = node?.steps?.[1];
            expect(String(failed?.cause)).toContain('[REDACTED]');
            expect(String(failed?.cause)).not.toContain(SECRET);
            expect(step?.durationMs).toBe(100);
            // Lineage: the nested run shares/descends from the tree's operation id and joins it.
            expect(trace.nodes.some((entry) => entry.runId === CHILD)).toBe(true);
        } finally {
            await k.close();
        }
    });

    test('an error field is a cause; the generic contract text falls back to the run record stderr lines', async () => {
        const k = await kit({
            inspectRunRecord: () => ({
                status: 'legacy',
                content: 'noise\nstderr| real failure line\nother',
            }),
        });
        try {
            await insertRun(k.db, 'r1', { metadata: JSON.stringify({ operation: OP }) });
            await insertAction(k.db, 'a1', 'r1', {
                status: 'failed',
                ok: 0,
                result: JSON.stringify({ error: 'boom' }),
            });
            const first = await k.service().trace('r1');
            expect(first.nodes[0]?.steps?.[0]?.cause).toBe('boom');

            await insertRun(k.db, 'r2', { metadata: JSON.stringify({ operation: OP }) });
            await insertAction(k.db, 'a2', 'r2', {
                status: 'failed',
                ok: 0,
                result: JSON.stringify({ error: 'Fleet work-item contract failed; inspect member run x' }),
            });
            const second = await k.service().trace('r2');
            expect(second.nodes[0]?.steps?.[0]?.cause).toBe('real failure line');

            // No record evidence, oversized and throwing inspectors all report absent.
            const absent = await k.service({ inspectRunRecord: () => ({ status: 'missing' }) }).trace('r2');
            expect(absent.nodes[0]?.steps?.[0]?.cause).toBeNull();
            const oversizedRecord = await k
                .service({ inspectRunRecord: () => ({ status: 'oversized', sizeBytes: 10 }) })
                .trace('r2');
            expect(oversizedRecord.nodes[0]?.steps?.[0]?.cause).toBeNull();
            const throwing = await k
                .service({
                    inspectRunRecord: () => {
                        throw new Error('boom');
                    },
                })
                .trace('r2');
            expect(throwing.nodes[0]?.steps?.[0]?.cause).toBeNull();
            const noInspector = await k.service({ inspectRunRecord: undefined }).trace('r2');
            expect(noInspector.nodes[0]?.steps?.[0]?.cause).toBeNull();
        } finally {
            await k.close();
        }
    });

    test('stage.run, feature operations, unknown operations and unreadable readers map work correctly', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'stage-run', {
                metadata: JSON.stringify({
                    operation: { ...OP, op: 'stage.run', target: 's1', operationId: 'op-stage' },
                }),
            });
            await insertAction(k.db, 's1', 'stage-run', { status: 'done', ok: 1, created: 1 });
            await insertAction(k.db, 's2', 'stage-run', { status: 'failed', ok: 0, created: 2 });
            await insertAction(k.db, 's3', 'stage-run', { status: 'running', ok: null, created: 3 });
            await insertAction(k.db, 's4', 'stage-run', { status: 'paused', ok: null, created: 4 });
            await insertAction(k.db, 's5', 'stage-run', { status: 'pending', ok: null, created: 5 });
            const stageTrace = await k.service().trace('stage-run');
            const works = stageTrace.nodes[0]?.steps?.map((step) => step.work);
            expect(works).toEqual(['done', 'not-done', 'not-done', 'not-done', 'not-recorded']);

            await insertRun(k.db, 'feat-run', {
                metadata: JSON.stringify({
                    operation: { ...OP, op: 'feature.refine', target: 'G1', operationId: 'op-feat' },
                }),
            });
            await insertAction(k.db, 'f1', 'feat-run', { status: 'done', ok: 1 });
            const featureDone = await k.service().trace('feat-run');
            expect(featureDone.nodes[0]?.steps?.[0]?.work).toBe('done');
            const backlog = await k
                .service({ opDoneDeps: () => ({ ...DONE_DEPS, featureHasBacklog: async () => true }) })
                .trace('feat-run');
            expect(backlog.nodes[0]?.steps?.[0]?.work).toBe('not-done');

            await insertRun(k.db, 'unknown-run', {
                metadata: JSON.stringify({
                    operation: { ...OP, op: 'custom.thing', target: 'x', operationId: 'op-custom' },
                }),
            });
            await insertAction(k.db, 'u1', 'unknown-run', { status: 'done', ok: 1 });
            const unknown = await k.service().trace('unknown-run');
            expect(unknown.nodes[0]?.steps?.[0]?.work).toBe('not-recorded');

            const noDeps = await k.service({ opDoneDeps: () => undefined }).trace('feat-run');
            expect(noDeps.nodes[0]?.steps?.[0]?.work).toBe('not-recorded');
            const throwing = await k
                .service({
                    opDoneDeps: () => ({
                        ...DONE_DEPS,
                        taskStatus: async () => {
                            throw new Error('db locked');
                        },
                    }),
                })
                .trace('r-missing');
            expect(throwing.nodes.every((node) => (node.steps ?? []).every((s) => s.work !== 'done'))).toBe(true);
        } finally {
            await k.close();
        }
    });

    test('odd metadata, result JSON and runs without an operation are tolerated', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'bad-meta', { metadata: '{broken' });
            await insertAction(k.db, 'b1', 'bad-meta', { status: 'failed', ok: 0, result: '{broken' });
            const trace = await k.service().trace('bad-meta');
            expect(trace.nodes[0]?.steps?.[0]?.operationId).toBeNull();
            expect(trace.nodes[0]?.steps?.[0]?.work).toBe('not-recorded');

            await insertRun(k.db, 'no-op-meta', { metadata: JSON.stringify({ operation: { op: 'x' } }) });
            await insertAction(k.db, 'b2', 'no-op-meta', {
                status: 'done',
                ok: 1,
                result: JSON.stringify({ ok: true, data: { messageId: 'm' } }),
            });
            const second = await k.service().trace('no-op-meta');
            expect(second.nodes[0]?.steps?.[0]?.operationId).toBeNull();
        } finally {
            await k.close();
        }
    });
});

describe('1688 — list: windowing, dedupe, truncation and inbox rows', () => {
    test('runs and inbox rows are one row per operationId, newest first, with window and limit filters', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'run-a', {
                metadata: JSON.stringify({ operation: OP }),
                started: 1000,
                completed: 2000,
            });
            await insertRun(k.db, 'run-dup', { metadata: JSON.stringify({ operation: OP }), started: 1500 });
            await insertRun(k.db, 'run-b', {
                metadata: JSON.stringify({ operation: { ...OP, operationId: 'op-b', target: '0401' } }),
                started: 3000,
                completed: null,
            });
            await insertRun(k.db, 'run-old', {
                metadata: JSON.stringify({ operation: { ...OP, operationId: 'op-old' } }),
                started: 10,
            });
            await insertCoord(k.db, 'run-a', { status: 'exited', messageIds: ['msg-run-a'] });
            await insertAction(k.db, 'la1', 'run-a', { status: 'done', ok: 1 });

            await k.db.run(
                `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, op, thread_id, created_at, updated_at)
                 VALUES (?, 'operator', 'coder-1', 'body', 'request', 'delivered', ?, ?, ?, ?)`,
                MESSAGE,
                JSON.stringify({ schema: 'spur.op/v1', type: 'task', id: WBS, action: 'run' }),
                'thread-1',
                2500,
                2500,
            );
            await k.db.run(
                `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, op, created_at, updated_at)
                 VALUES ('m-bad', 'operator', 'coder-1', 'body', 'request', 'delivered', '{broken', 2600, 2600)`,
            );
            const all = await k.service().list();
            expect(all.rows.map((row) => row.operationId)).toEqual(['op-b', MESSAGE, 'op-1', 'op-old']);
            expect(all.truncated).toBe(false);
            const runRow = all.rows.find((row) => row.operationId === 'op-1');
            expect(runRow?.runId).toBe('run-a');
            expect(runRow?.message?.id).toBe('msg-run-a');
            expect(runRow?.durationMs).toBe(1000);
            const inboxRow = all.rows.find((row) => row.operationId === MESSAGE);
            expect(inboxRow?.op).toBe('task.run');
            expect(inboxRow?.target).toBe(WBS);
            expect(inboxRow?.message?.threadId).toBe('thread-1');
            expect(inboxRow?.message?.createdAt).toBe(new Date(2500).toISOString());
            expect(inboxRow?.turn).toBe('not-recorded');
            expect(inboxRow?.runId).toBeNull();

            const windowed = await k
                .service()
                .list({ since: new Date(2000).toISOString(), until: new Date(3000).toISOString() });
            expect(windowed.rows.map((row) => row.operationId)).toEqual([MESSAGE]);
            const limited = await k.service().list({ limit: 2 });
            expect(limited.rows).toHaveLength(2);
            expect(limited.truncated).toBe(true);
            const empty = await k.service().list({ since: new Date(9000).toISOString() });
            expect(empty.rows).toEqual([]);
        } finally {
            await k.close();
        }
    });

    test('a run view with no coordination row maps turn from the run status and no message', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'solo', {
                metadata: JSON.stringify({ operation: { ...OP, operationId: 'op-solo' } }),
                status: 'failed',
                started: 2000,
                completed: 3500,
            });
            const list = await k.service().list();
            const row = list.rows.find((entry) => entry.operationId === 'op-solo');
            expect(row?.turn).toBe('failed');
            expect(row?.message).toBeNull();
            expect(row?.durationMs).toBe(1500);
            expect(row?.startedAt).toBe(new Date(2000).toISOString());
        } finally {
            await k.close();
        }
    });
});

/**
 * Rows in the shape the engine really stores: `{ ok, error, data: { surface, memberId, messageId,
 * stderrTail, … } }`. A flat fixture hid that no production field was being read.
 */
describe('1688 — stored action rows (the `data` envelope)', () => {
    const op = (over: Record<string, unknown>) => JSON.stringify({ operation: { ...OP, origin: 'cli', ...over } });

    async function seedFleetFailure(db: Awaited<ReturnType<typeof createMigratedDb>>) {
        await insertRun(db, 'parent', { metadata: op({ operationId: 'op-parent' }), status: 'failed' });
        await insertAction(db, 'p-ok', 'parent', {
            node: 'precheck',
            ok: 1,
            created: 1,
            result: JSON.stringify({ ok: true, data: { surface: 'host', stderrTail: 'harmless warning' } }),
        });
        await insertAction(db, 'p-other', 'parent', {
            node: 'gate',
            kind: 'command.gate',
            status: 'failed',
            ok: 0,
            created: 2,
            result: JSON.stringify({ ok: false, error: 'gate failure, recovered later' }),
        });
        await insertAction(db, 'p-fleet', 'parent', {
            node: 'implement',
            status: 'failed',
            ok: 0,
            created: 3,
            result: JSON.stringify({
                ok: false,
                error: 'Fleet work-item contract failed; inspect member run member',
                data: { surface: 'fleet', agent: 'coder-1', memberId: 'coder-1', messageId: MESSAGE },
            }),
        });
        await insertRun(db, 'member', {
            metadata: op({
                operationId: MESSAGE,
                op: 'stage.run',
                target: 'implement',
                parentOperationId: 'op-parent',
            }),
            status: 'failed',
            started: 1_700_000_001_000,
        });
        await insertCoord(db, 'member', {
            status: 'errored',
            messageIds: [MESSAGE],
            parent: 'parent',
            artifacts: JSON.stringify([{ kind: 'log', path: '.spur/run/member.log' }]),
        });
        await insertAction(db, 'm-exec', 'member', {
            node: 'execute',
            status: 'failed',
            ok: 0,
            result: JSON.stringify({
                ok: false,
                error: 'exited with code 3',
                data: { exitCode: 3, agent: 'agy', stderrTail: `invalid model ${SECRET}` },
            }),
        });
        await db.run(
            `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, op, thread_id, created_at, updated_at)
             VALUES (?, 'operator', 'coder-1', 'body', 'request', 'delivered', ?, 'thread-9', 2500, 2500)`,
            MESSAGE,
            JSON.stringify({ schema: 'spur.op/v1', type: 'stage', id: 'implement', action: 'run' }),
        );
    }

    test('a failed fleet step reads the member run: cause, turn, message, artifacts; other steps keep their own', async () => {
        const k = await kit({ inspectRunRecord: () => ({ status: 'legacy', content: 'stderr| wrong record' }) });
        try {
            await seedFleetFailure(k.db);
            const trace = await k.service().trace('parent');
            const steps = trace.nodes.find((node) => node.runId === 'parent')?.steps ?? [];
            const [ok, gate, fleet] = steps;
            expect(ok?.executor).toBe('host');
            expect(ok?.cause).toBeNull();
            expect(ok?.message).toBeNull();
            expect(ok?.turn).toBe('completed');
            expect(gate?.cause).toBe('gate failure, recovered later');
            expect(fleet?.executor).toBe('coder-1');
            expect(fleet?.cause).toBe('invalid model [REDACTED]');
            expect(fleet?.turn).toBe('failed');
            expect(fleet?.childRunIds).toEqual(['member']);
            expect(fleet?.message).toEqual({
                id: MESSAGE,
                threadId: 'thread-9',
                createdAt: new Date(2500).toISOString(),
            });
            expect(fleet?.evidence).toContain('artifact:.spur/run/member.log');
        } finally {
            await k.close();
        }
    });

    test('the list names executor, parent run, message and the last failure; a stage is judged by its parent action', async () => {
        const k = await kit();
        try {
            await seedFleetFailure(k.db);
            const rows = (await k.service().list()).rows;
            const parent = rows.find((row) => row.operationId === 'op-parent');
            expect(parent?.executor).toBe('host, coder-1');
            expect(parent?.parentRunId).toBeNull();
            expect(parent?.cause).toBe('invalid model [REDACTED]');
            const stage = rows.find((row) => row.operationId === MESSAGE);
            expect(stage?.executor).toBe('coder-1');
            expect(stage?.parentRunId).toBe('parent');
            expect(stage?.message?.threadId).toBe('thread-9');
            expect(stage?.work).toBe('not-done');
            await k.db.run("UPDATE action_runs SET status = 'done', ok = 1 WHERE id = 'p-fleet'");
            await k.db.run("UPDATE runs SET status = 'done' WHERE id = 'parent'");
            const after = (await k.service().list()).rows;
            expect(after.find((row) => row.operationId === MESSAGE)?.work).toBe('done');
            // A run that recovered from an earlier failure did not fail: it has no cause.
            expect(after.find((row) => row.operationId === 'op-parent')?.cause).toBeNull();
        } finally {
            await k.close();
        }
    });

    test('an inbox-only operation reads its member run through the message', async () => {
        const k = await kit();
        try {
            await seedFleetFailure(k.db);
            await k.db.run("UPDATE runs SET metadata_json = '{}' WHERE id = 'member'");
            const row = (await k.service().list()).rows.find((entry) => entry.operationId === MESSAGE);
            expect(row).toMatchObject({
                runId: 'member',
                parentRunId: 'parent',
                executor: 'coder-1',
                turn: 'failed',
                work: 'not-done',
                cause: 'invalid model [REDACTED]',
            });
        } finally {
            await k.close();
        }
    });

    test('lineage joins under the earliest run and reaches a grandchild inserted before its parent', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'grandchild', {
                metadata: op({ operationId: 'op-c', parentOperationId: 'op-b' }),
                started: 1000,
            });
            await insertRun(k.db, 'root', { metadata: op({ operationId: 'op-a' }), started: 2000 });
            await insertRun(k.db, 'child', {
                metadata: op({ operationId: 'op-b', parentOperationId: 'op-a' }),
                started: 3000,
            });
            await insertRun(k.db, 'retry', { metadata: op({ operationId: 'op-b' }), started: 4000 });
            const nodes = (await k.service().trace('root')).nodes;
            const parents = Object.fromEntries(nodes.map((node) => [node.runId, node.parentRunId]));
            expect(parents).toEqual({ root: null, child: 'root', retry: 'child', grandchild: 'child' });
        } finally {
            await k.close();
        }
    });

    test('the list represents an operation by its earliest run even when a later one was stored first', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'later', { metadata: op({ operationId: 'op-x' }), started: 5000 });
            await insertRun(k.db, 'first', { metadata: op({ operationId: 'op-x' }), started: 1000 });
            expect((await k.service().list()).rows.map((row) => row.runId)).toEqual(['first']);
            // The operation started before the window, so its later run does not re-enter as a new one.
            expect((await k.service().list({ since: new Date(4000).toISOString() })).rows).toEqual([]);
        } finally {
            await k.close();
        }
    });

    test('one response evaluates each target once, and only for returned rows', async () => {
        const asked: string[] = [];
        const k = await kit({
            opDoneDeps: () => ({
                ...DONE_DEPS,
                taskStatus: async (wbs) => {
                    asked.push(wbs);
                    return 'done';
                },
            }),
        });
        try {
            for (const [id, target, started] of [
                ['r1', '0401', 1000],
                ['r2', '0402', 2000],
                ['r3', '0402', 3000],
            ] as const) {
                await insertRun(k.db, id, { metadata: op({ operationId: `op-${id}`, target }), started });
            }
            expect((await k.service().list({ limit: 2 })).truncated).toBe(true);
            expect(asked).toEqual(['0402']);
        } finally {
            await k.close();
        }
    });

    test('an operation with no done condition is not-recorded, not not-done', async () => {
        const k = await kit();
        try {
            await insertRun(k.db, 'r', { metadata: op({ op: 'task.transition' }) });
            expect((await k.service().list()).rows[0]?.work).toBe('not-recorded');
        } finally {
            await k.close();
        }
    });
});
