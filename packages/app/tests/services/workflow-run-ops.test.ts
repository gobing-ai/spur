import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb, RunDao, TaskClaimDao, TaskRunLinkDao } from '@gobing-ai/spur-domain';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import { WorkflowRunOps } from '../../src/services/workflow-run-ops';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';

// WorkflowRunOps holds the run-lifecycle verbs (`workflow run`, `workflow cancel`, the paused-run
// lookup and the run-row stamps). Driven with a real engine over an in-memory DB and a
// shell-free workflow, so the run row it writes is the one cancel/stamp then act on.

let dir: string;
let ctx: WorkflowAppServiceContext;
let ops: WorkflowRunOps;
let wfPath: string;

const LINEAR = `name: linear
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: done
transitions:
  - from: start
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spur-wf-run-ops-'));
    const wfDir = join(dir, '.spur', 'workflows');
    mkdirSync(wfDir, { recursive: true });
    wfPath = join(wfDir, 'linear.yaml');
    writeFileSync(wfPath, LINEAR);
    let db: ReturnType<typeof createMigratedDb> | undefined;
    ctx = {
        cwd: dir,
        getDb: async () => {
            db ??= createMigratedDb({ url: ':memory:' });
            return db;
        },
        agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
    } as WorkflowAppServiceContext;
    ops = new WorkflowRunOps(ctx, new WorkflowEngineFactory(ctx));
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('WorkflowRunOps', () => {
    test('a managed live corpus claim prevents an ordinary task pipeline launch', async () => {
        const now = Date.now();
        await new TaskClaimDao(await ctx.getDb()).put({
            projectPath: ctx.cwd,
            wbs: '1234',
            ownerCallerId: 'worker',
            attemptToken: 'fence',
            generation: 1,
            state: 'active',
            priorStatus: 'todo',
            expiresAt: now + 60000,
            createdAt: now,
            updatedAt: now,
        });
        writeFileSync(
            wfPath,
            LINEAR.replace('name: linear', 'name: task-pipeline').replace(
                'initialState:',
                'vars:\n  wbs: "1234"\ninitialState:',
            ),
        );
        await expect(ops.run(wfPath, { runId: 'claimed-run', vars: { wbs: '1234' } })).rejects.toThrow('claimed');
        expect(await new RunDao(await ctx.getDb()).traceRowById('claimed-run')).toBeUndefined();
    });

    test('run drives a workflow to its terminal state and records the run row', async () => {
        const result = await ops.run(wfPath, { runId: 'ro-1' });
        expect(result.status).toBe('done');
        expect(result.finalState).toBe('done');
        expect((await new RunDao(await ctx.getDb()).traceRowById('ro-1'))?.status).toBe('done');
        expect(await ops.latestPausedRun()).toBeNull();
    });

    test('cancel: unknown run → not_found; a terminal run is never finalized or signalled', async () => {
        expect(await ops.cancel('nope')).toEqual({
            runId: 'nope',
            finalized: false,
            status: 'not_found',
            killed: false,
        });
        await ops.run(wfPath, { runId: 'ro-2' });
        expect(await ops.cancel('ro-2')).toEqual({ runId: 'ro-2', finalized: false, status: 'done', killed: false });
    });

    test('cancel projects the terminal status into an existing run record (1317 R4)', async () => {
        await ops.run(wfPath, { runId: 'ro-4' });
        const db = await ctx.getDb();
        const dao = new RunDao(db);
        const running = await dao.open({ status: 'running' });
        const records = join(dir, '.spur', 'memory', 'runs');
        mkdirSync(records, { recursive: true });
        const statePath = join(records, `${running.id}.state.json`);
        writeFileSync(
            statePath,
            JSON.stringify({
                schemaVersion: 1,
                runId: running.id,
                status: 'running',
                startedAt: '2026-01-01T00:00:00.000Z',
            }),
        );
        // A cancelled run that owns no run record must not gain one.
        const recordless = await dao.open({ status: 'running' });

        expect((await ops.cancel(running.id)).finalized).toBe(true);
        expect(await ops.cancel(recordless.id)).toEqual({
            runId: recordless.id,
            finalized: true,
            status: 'failed',
            killed: false,
        });

        const projected = JSON.parse(readFileSync(statePath, 'utf8'));
        expect(projected.status).toBe('failed');
        expect(projected.startedAt).toBe('2026-01-01T00:00:00.000Z');
        expect(existsSync(join(records, `${recordless.id}.state.json`))).toBe(false);
    });

    test('stampPlanArtifactPath merges metadata; stampFailureReason ignores non-failed results', async () => {
        await ops.run(wfPath, { runId: 'ro-3' });
        await ops.stampPlanArtifactPath('ro-3', '.spur/run/plan.md');
        await ops.stampFailureReason('ro-3', { status: 'done' } as never);
        await ops.stampFailureReason('ro-3', { status: 'failed', reason: '' } as never);
        const row = await new RunDao(await ctx.getDb()).traceRowById('ro-3');
        const meta = JSON.parse(row?.metadata_json || '{}') as Record<string, unknown>;
        expect(meta.planArtifactPath).toBe('.spur/run/plan.md');
        expect(meta.failureReason).toBeUndefined();
        await ops.stampFailureReason('ro-3', { status: 'failed', reason: 'boom' } as never);
        const after = await new RunDao(await ctx.getDb()).traceRowById('ro-3');
        expect(after?.metadata_json ?? '').toContain('boom');
    });
});

describe('1584: a fleet-enabled project delegates agent.run stages by default', () => {
    test('the run records executor=fleet when the project enables the fleet and the caller chose no surface', async () => {
        // Fleet enabled on the config the run-ops seam reads; the workflow itself declares nothing.
        const fleetCtx = {
            ...ctx,
            spurConfig: { agent: { fleet: { enabled: true } } },
        } as unknown as WorkflowAppServiceContext;
        const fleetOps = new WorkflowRunOps(fleetCtx, new WorkflowEngineFactory(fleetCtx));
        const result = await fleetOps.run(wfPath, { runId: 'ro-fleet' });
        expect(result.status).toBe('done');
        // R3: the injected var is part of the run's effective vars, so the choice is auditable.
        const { effectiveVarsOf } = await import('./workflow-run-ops.helpers');
        expect((await effectiveVarsOf(fleetCtx, 'ro-fleet')).executor).toBe('fleet');
    });

    test('an explicit caller surface survives the fleet default', async () => {
        const fleetCtx = {
            ...ctx,
            spurConfig: { agent: { fleet: { enabled: true } } },
        } as unknown as WorkflowAppServiceContext;
        const fleetOps = new WorkflowRunOps(fleetCtx, new WorkflowEngineFactory(fleetCtx));
        expect((await fleetOps.run(wfPath, { runId: 'ro-host', vars: { executor: 'host' } })).status).toBe('done');
        const { effectiveVarsOf } = await import('./workflow-run-ops.helpers');
        expect((await effectiveVarsOf(fleetCtx, 'ro-host')).executor).toBe('host');
    });
});

describe('WorkflowRunOps — operation identity resolution (1685)', () => {
    test('a malformed inherited SPUR_OPERATION warns and still stamps a fresh context on a task-pipeline run', async () => {
        const { setEnvVar, getEnvVars } = await import('@gobing-ai/spur-config');
        const previous = getEnvVars().SPUR_OPERATION;
        setEnvVar('SPUR_OPERATION', 'not-json');
        try {
            writeFileSync(
                wfPath,
                LINEAR.replace('name: linear', 'name: task-pipeline').replace(
                    'initialState:',
                    'vars:\n  wbs: "1234"\ninitialState:',
                ),
            );
            const result = await ops.run(wfPath, { runId: 'op-warn-1', vars: { wbs: '1234' } });
            expect(result.status).toBe('done');
            expect(JSON.stringify((result as unknown as { warnings?: string[] }).warnings ?? '')).toContain(
                'SPUR_OPERATION',
            );
            const row = await new RunDao(await ctx.getDb()).traceRowById('op-warn-1');
            const metadata = JSON.parse(row?.metadata_json ?? '{}') as { operation?: Record<string, unknown> };
            expect(metadata.operation).toMatchObject({ op: 'task.run', target: '1234', origin: 'cli' });
        } finally {
            setEnvVar('SPUR_OPERATION', previous);
        }
    });

    test('an existing pipeline link for the run id is skipped instead of duplicated', async () => {
        writeFileSync(
            wfPath,
            LINEAR.replace('name: linear', 'name: task-pipeline').replace(
                'initialState:',
                'vars:\n  wbs: "1234"\ninitialState:',
            ),
        );
        await new TaskRunLinkDao(await ctx.getDb()).insert({
            id: 'trl-seeded',
            wbs: '1234',
            run_id: 'link-dup-1',
            kind: 'pipeline',
            created_at: '2026-12-22T00:00:00.000Z',
        });
        const result = await ops.run(wfPath, { runId: 'link-dup-1', vars: { wbs: '1234' } });
        expect(result.status).toBe('done');
        const links = await new TaskRunLinkDao(await ctx.getDb()).listByRun('link-dup-1', 10);
        expect(links.filter((row) => row.kind === 'pipeline')).toHaveLength(1);
    });

    test('an unknown agent.default warns once and falls back to the pipeline literal', async () => {
        writeFileSync(
            wfPath,
            LINEAR.replace('name: linear', 'name: task-pipeline').replace(
                'initialState:',
                'vars:\n  wbs: "1234"\ninitialState:',
            ),
        );
        (ctx as unknown as { spurConfig: unknown }).spurConfig = {
            agent: { default: 'no-such-agent-default-xyz' },
        };
        try {
            const result = await ops.run(wfPath, { runId: 'default-warn-1', vars: { wbs: '1234' } });
            expect(result.status).toBe('done');
            const warnings = (result as unknown as { warnings?: string[] }).warnings ?? [];
            expect(warnings.some((w) => w.includes('agent.default'))).toBe(true);
        } finally {
            (ctx as unknown as { spurConfig: unknown }).spurConfig = undefined;
        }
    });
});
