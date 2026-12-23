/**
 * E722 task 1688 — the operation read model and both routes (docs/design/operation-trace.md §2–§5).
 *
 * Seeded temporary project + migrated in-memory database. Named failure modes come first: a cause
 * that is missing, oversized, carries a secret or is the generic contract text; a thrown evaluation;
 * an ended turn that is not done; an old run with no identity; a read that changes nothing.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperationTraceService, type SpurOpDoneDeps } from '@gobing-ai/spur-app';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { observabilityModule } from '../src/modules/observability';

const WBS = '0400';
const RUN = '11111111-1111-4111-8111-111111111111';
const OLD_RUN = '22222222-2222-4222-8222-222222222222';
const TURN_RUN = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const SECRET = 'sk-live-secret-operation-trace-0001';

interface Kit {
    dir: string;
    db: Awaited<ReturnType<typeof createMigratedDb>>;
    service: (deps?: Partial<ConstructorParameters<typeof OperationTraceService>[0]>) => OperationTraceService;
    close: () => Promise<void>;
}

async function makeKit(): Promise<Kit> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-operation-trace-'));
    const db = await createMigratedDb({ url: ':memory:' });
    return {
        dir,
        db,
        service: (deps = {}) =>
            new OperationTraceService({
                projectPath: dir,
                openDb: async () => db,
                secrets: [SECRET],
                ...deps,
            }),
        close: async () => {
            await db.close();
            rmSync(dir, { recursive: true, force: true });
        },
    };
}

async function seedRun(
    db: Kit['db'],
    runId: string,
    options: {
        operation?: Record<string, unknown>;
        status?: string;
        startedAt?: number;
        completedAt?: number | null;
    } = {},
): Promise<void> {
    const metadata = options.operation === undefined ? '{}' : JSON.stringify({ operation: options.operation });
    await db.run(
        `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
         VALUES (?, 'task-pipeline', ?, ?, ?, ?, 1, 1)`,
        runId,
        options.status ?? 'done',
        options.startedAt ?? 1_700_000_000_000,
        options.completedAt === undefined ? 1_700_000_010_000 : options.completedAt,
        metadata,
    );
}

async function seedAction(
    db: Kit['db'],
    runId: string,
    options: { id: string; node: string; kind: string; status: string; ok?: number; result?: Record<string, unknown> },
): Promise<void> {
    await db.run(
        `INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 120, ?, ?, '2026-12-22T00:00:00.000Z', 10, 10)`,
        options.id,
        runId,
        options.node,
        options.kind,
        options.status,
        options.ok ?? null,
        options.result === undefined
            ? null
            : // The engine's stored envelope: everything but `error` sits under `data`.
              JSON.stringify({ ok: options.ok === 1, error: options.result.error, data: options.result }),
    );
}

const OPERATION = {
    operationId: 'op-1',
    op: 'task.run',
    target: WBS,
    origin: 'cli',
    caller: 'cli',
};

describe('1688 — a failed operation names its cause (AC1)', () => {
    test('the cause comes from the failed action, redacted and bounded to 2,000 chars', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            const oversized = `prefix ${SECRET} ${'x'.repeat(4000)} tail`;
            await seedAction(kit.db, RUN, {
                id: 'a-fail',
                node: 'implement',
                kind: 'agent.run',
                status: 'failed',
                ok: 0,
                result: { stderrTail: oversized },
            });
            const trace = await kit.service().trace(RUN);
            const step = trace.nodes[0]?.steps?.[0];
            expect(step).toBeDefined();
            expect(step?.cause).not.toBeNull();
            expect(String(step?.cause)).toContain('[REDACTED]');
            expect(String(step?.cause)).not.toContain(SECRET);
            expect(String(step?.cause).length).toBeLessThanOrEqual(2001);
            expect(String(step?.cause)).toContain('prefix');
            expect(String(step?.cause)).toContain('tail');
        } finally {
            await kit.close();
        }
    });

    test('the generic contract text is never returned; the run record stderr lines are the fallback', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            await seedAction(kit.db, RUN, {
                id: 'a-generic',
                node: 'implement',
                kind: 'agent.run',
                status: 'failed',
                ok: 0,
                result: { error: 'Fleet work-item contract failed; inspect member run x' },
            });
            const service = kit.service({
                inspectRunRecord: () => ({
                    status: 'record',
                    markdown: 'line one\nstderr| real failure reason here\nother',
                    state: {},
                }),
            });
            const trace = await service.trace(RUN);
            expect(trace.nodes[0]?.steps?.[0]?.cause).toBe('real failure reason here');
            const none = kit.service({ inspectRunRecord: () => ({ status: 'missing' }) });
            const again = await none.trace(RUN);
            expect(again.nodes[0]?.steps?.[0]?.cause).toBeNull();
            const generic = kit.service({
                inspectRunRecord: () => ({
                    status: 'record',
                    markdown: 'stderr| Fleet work-item contract failed',
                    state: {},
                }),
            });
            expect((await generic.trace(RUN)).nodes[0]?.steps?.[0]?.cause).toBeNull();
        } finally {
            await kit.close();
        }
    });

    test('a linked member with no cause does not borrow the parent action error', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            await seedRun(kit.db, TURN_RUN, { status: 'failed' });
            await kit.db.run(
                `INSERT INTO coordination_runs (spec_id, agent_kind, run_id, generation, status, started_at, message_ids_json)
                 VALUES ('coder-1', 'a2a', ?, 1, 'exited', '2026-12-22T00:00:00.000Z', ?)`,
                TURN_RUN,
                JSON.stringify([MESSAGE_ID]),
            );
            await seedAction(kit.db, RUN, {
                id: 'a-parent',
                node: 'implement',
                kind: 'agent.run',
                status: 'failed',
                ok: 0,
                result: { messageId: MESSAGE_ID, error: 'parent transport error' },
            });
            const trace = await kit.service().trace(RUN);
            const step = trace.nodes.find((node) => node.runId === RUN)?.steps?.[0];
            expect(step?.childRunIds).toContain(TURN_RUN);
            expect(step?.cause).toBeNull();
        } finally {
            await kit.close();
        }
    });
});

describe('1688 — missing evidence is shown as missing (AC2)', () => {
    test('a thrown evaluation is not-recorded, never not-done; an ended turn with an unfinished task is not-done', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, TURN_RUN, { operation: OPERATION, status: 'done' });
            await kit.db.run(
                `INSERT INTO coordination_runs (spec_id, agent_kind, run_id, generation, status, started_at, message_ids_json)
                 VALUES ('coder-1', 'a2a', ?, 1, 'exited', '2026-12-22T00:00:00.000Z', ?)`,
                TURN_RUN,
                JSON.stringify([MESSAGE_ID]),
            );
            await seedAction(kit.db, TURN_RUN, {
                id: 'a-turn',
                node: 'implement',
                kind: 'agent.run',
                status: 'done',
                ok: 1,
                result: { messageId: MESSAGE_ID, surface: 'fleet', memberId: 'coder-1' },
            });
            // A reader that throws -> not-recorded.
            const throwing: SpurOpDoneDeps = {
                taskStatus: async () => {
                    throw new Error('db locked');
                },
                taskReady: async () => false,
                verdictPass: async () => false,
                reviewWritten: async () => false,
                featureHasBacklog: async () => false,
            };
            const unreadable = await kit.service({ opDoneDeps: () => throwing }).trace(TURN_RUN);
            expect(unreadable.nodes[0]?.steps?.[0]?.work).toBe('not-recorded');

            // An ended turn only says `completed`; work stays `not-done` while the task is testing.
            const deps: SpurOpDoneDeps = {
                taskStatus: async () => 'testing',
                taskReady: async () => false,
                verdictPass: async () => true,
                reviewWritten: async () => false,
                featureHasBacklog: async () => false,
            };
            const trace = await kit.service({ opDoneDeps: () => deps }).trace(TURN_RUN);
            expect(trace.nodes[0]?.steps?.[0]?.turn).toBe('completed');
            expect(trace.nodes[0]?.steps?.[0]?.work).toBe('not-done');
        } finally {
            await kit.close();
        }
    });

    test('an old run with no identity gets no invented id, and a host run has no message', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, OLD_RUN, { status: 'done' });
            await seedRun(kit.db, RUN, { operation: { ...OPERATION, origin: 'mcp' } });
            const trace = await kit
                .service({
                    opDoneDeps: () => ({
                        taskStatus: async () => 'done',
                        taskReady: async () => true,
                        verdictPass: async () => true,
                        reviewWritten: async () => true,
                        featureHasBacklog: async () => false,
                    }),
                })
                .trace(OLD_RUN);
            expect((trace.nodes[0]?.steps ?? []).every((step) => step.operationId === null)).toBe(true);
            const list = await kit.service().list();
            const oldRow = list.rows.find((row) => row.startedAt !== null && row.operationId === null);
            expect(oldRow).toBeUndefined();
            const row = list.rows.find((r) => r.operationId === 'op-1');
            expect(row?.message).toBeNull();
        } finally {
            await kit.close();
        }
    });

    test('the prompt never leaks through the op payload: only the operation name and target are read', async () => {
        const kit = await makeKit();
        try {
            const op = {
                schema: 'spur.op/v1',
                type: 'task',
                id: WBS,
                action: 'run',
                payload: { vars: { prompt: 'SECRET PROMPT BODY' } },
            };
            await kit.db.run(
                `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, op, created_at, updated_at)
                 VALUES (?, 'operator', 'coder-1', 'the prompt body', 'request', 'queued', ?, 20, 20)`,
                MESSAGE_ID,
                JSON.stringify(op),
            );
            const list = await kit
                .service()
                .list({ since: '1970-01-01T00:00:00.000Z', until: '2100-01-01T00:00:00.000Z' });
            const row = list.rows.find((entry) => entry.operationId === MESSAGE_ID);
            expect(row?.op).toBe('task.run');
            expect(row?.target).toBe(WBS);
            expect(JSON.stringify(list)).not.toContain('SECRET PROMPT BODY');
        } finally {
            await kit.close();
        }
    });
});

describe('1688 — a read changes nothing (AC3)', () => {
    test('the list and trace leave every row unchanged', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            await seedAction(kit.db, RUN, { id: 'a1', node: 'implement', kind: 'agent.run', status: 'done', ok: 1 });
            const before = await kit.db.queryAll<{ count: number }>(
                'SELECT (SELECT COUNT(*) FROM runs) + (SELECT COUNT(*) FROM action_runs) + (SELECT COUNT(*) FROM inbox_messages) AS count',
            );
            await kit.service().trace(RUN);
            await kit.service().list();
            const after = await kit.db.queryAll<{ count: number }>(
                'SELECT (SELECT COUNT(*) FROM runs) + (SELECT COUNT(*) FROM action_runs) + (SELECT COUNT(*) FROM inbox_messages) AS count',
            );
            expect(after).toEqual(before);
        } finally {
            await kit.close();
        }
    });
});

describe('1688 — the route additions (R7)', () => {
    async function mount(kit: Kit): Promise<Hono> {
        const ctx = {
            cwd: kit.dir,
            fs: undefined,
            getDb: async () => kit.db,
            workflowService: () => ({ inspectRunRecord: () => ({ status: 'missing' }) }),
            taskService: () => ({
                show: async () => ({ status: 'testing', content: '', filePath: '/tmp/x.md' }),
            }),
            checkService: () => undefined,
            spurConfig: undefined,
            logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
            eventBus: () => ({ emit: () => {}, on: () => {} }),
        } as unknown as ServerContext;
        const app = new Hono();
        observabilityModule.mount(app, ctx);
        return app;
    }

    test('agent-trace returns the steps fields for a known run and 404 stays 404', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            await seedAction(kit.db, RUN, { id: 'a1', node: 'implement', kind: 'agent.run', status: 'done', ok: 1 });
            const app = await mount(kit);
            const res = await app.request(`http://localhost/api/observability/agent-trace/${RUN}`);
            expect(res.status).toBe(200);
            const body = (await res.json()) as { nodes: Array<{ steps: unknown[] }> };
            expect(Array.isArray(body.nodes[0]?.steps)).toBe(true);
            const missing = await app.request(
                'http://localhost/api/observability/agent-trace/99999999-9999-4999-8999-999999999999',
            );
            expect(missing.status).toBe(404);
        } finally {
            await kit.close();
        }
    });

    test('a2a operations=1 adds rows+truncated; without the flag the response has no operations; any other value is 400', async () => {
        const kit = await makeKit();
        try {
            await seedRun(kit.db, RUN, { operation: OPERATION });
            const app = await mount(kit);
            const plain = await app.request('http://localhost/api/observability/a2a');
            expect(plain.status).toBe(200);
            const plainBody = (await plain.json()) as Record<string, unknown>;
            expect(plainBody.operations).toBeUndefined();
            const withOps = await app.request('http://localhost/api/observability/a2a?operations=1');
            expect(withOps.status).toBe(200);
            const opsBody = (await withOps.json()) as { operations?: { rows: unknown[]; truncated: boolean } };
            expect(Array.isArray(opsBody.operations?.rows)).toBe(true);
            expect(typeof opsBody.operations?.truncated).toBe('boolean');
            const bad = await app.request('http://localhost/api/observability/a2a?operations=yes');
            expect(bad.status).toBe(400);
        } finally {
            await kit.close();
        }
    });
});
