/**
 * Workflow-eval measurement request servicing, refusal boundary (task 1542, design workflow-eval-improvement §§3-5, 7).
 *
 * Written before the service: every refusal below must stop BEFORE any worktree, fixture task, claim
 * or comparator child exists. Positive comparator execution (real worktrees, child runs, timeout and
 * cleanup) lives in `service.heavy.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createMigratedDb, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import { writeWorkflowEvalRequest } from '../../../../src/workflow/improvement/workflow-eval/request';
import {
    serviceWorkflowEvalRequest,
    WorkflowEvalRequestRefusal,
} from '../../../../src/workflow/improvement/workflow-eval/service';
import { makeWorkflowEvalProject, type WorkflowEvalProject } from '../../workflow-eval-fixture';

let project: WorkflowEvalProject;
let db: DbAdapter;

beforeEach(async () => {
    project = await makeWorkflowEvalProject();
    db = await createMigratedDb({ url: join(project.root, '.spur/spur.db') });
});

afterEach(async () => {
    db.close();
    await rm(project.tempParent, { recursive: true, force: true });
});

async function pausedParentWithRequest(overrides: { status?: string } = {}) {
    const run = await new RunDao(db).open({ status: overrides.status ?? 'paused' });
    const issued = await writeWorkflowEvalRequest({
        workdir: project.root,
        parentRunId: run.id,
        sequence: 1,
        operation: 'initialize',
        label: 'baseline',
        attempt: 0,
        outerRepetition: 0,
        split: 'tuning',
        bindings: project.bindings,
        bindingsRoot: project.root,
        candidateRoot: project.root,
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
        timeoutMs: 60_000,
    });
    const statePath = join(project.root, `.spur/run/${run.id}-measured-improvement/state.json`);
    await writeFile(
        statePath,
        JSON.stringify({
            pendingMeasurement: {
                kind: 'workflow-eval-measurement',
                requestId: issued.request.requestId,
                requestHash: issued.requestHash,
            },
        }),
    );
    return { runId: run.id, ...issued };
}

async function refusal(promise: Promise<unknown>): Promise<WorkflowEvalRequestRefusal> {
    try {
        await promise;
    } catch (error) {
        if (error instanceof WorkflowEvalRequestRefusal) return error;
        throw error;
    }
    throw new Error('expected a WorkflowEvalRequestRefusal');
}

function service(requestPath: string, extra: Partial<Parameters<typeof serviceWorkflowEvalRequest>[0]> = {}) {
    return serviceWorkflowEvalRequest({
        projectDir: project.root,
        requestPath,
        spurArgv: project.installedArgv,
        env: {},
        preflight: async () => [],
        ...extra,
    });
}

function noSpend(requestDir: string): void {
    expect(existsSync(join(requestDir, 'claim.json'))).toBe(false);
    expect(existsSync(join(requestDir, 'result.json'))).toBe(false);
    const worktrees = new NodeSyncProcessExecutor().runSync({
        command: 'git',
        args: ['worktree', 'list', '--porcelain'],
        cwd: project.root,
    });
    expect((worktrees.stdout ?? '').match(/^worktree /gm)?.length).toBe(1);
}

describe('workflow-eval request: supported top-level boundary (AC1)', () => {
    for (const marker of ['SPUR_EVAL_PIPELINE_ACTIVE', 'SPUR_RUN_ID', 'SPUR_WORKFLOW_RUN_ACTIVE']) {
        test(`refuses a caller carrying ${marker} before spending, without removing the marker`, async () => {
            const issued = await pausedParentWithRequest();
            const env = { [marker]: 'parent-run' };
            const err = await refusal(service(issued.requestPath, { env }));
            expect(err.code).toBe('nested-origin');
            expect(env[marker]).toBe('parent-run');
            noSpend(issued.requestDir);
        });
    }

    test('refuses a parent that is not paused', async () => {
        const issued = await pausedParentWithRequest({ status: 'running' });
        expect((await refusal(service(issued.requestPath))).code).toBe('parent-not-paused');
        noSpend(issued.requestDir);
    });

    test('refuses a parent whose pending measurement names another request', async () => {
        const issued = await pausedParentWithRequest();
        await writeFile(
            join(project.root, `.spur/run/${issued.runId}-measured-improvement/state.json`),
            JSON.stringify({ pendingMeasurement: { requestId: 'wer_'.padEnd(36, '0'), requestHash: 'f'.repeat(64) } }),
        );
        expect((await refusal(service(issued.requestPath))).code).toBe('parent-pending-mismatch');
        noSpend(issued.requestDir);
    });

    test('refuses a request outside the managed measurement directory', async () => {
        const issued = await pausedParentWithRequest();
        const foreign = join(project.root, 'request.json');
        await writeFile(foreign, await readFile(issued.requestPath));
        expect((await refusal(service(foreign))).code).toBe('unmanaged-path');
    });

    test('refuses an expired request', async () => {
        const run = await new RunDao(db).open({ status: 'paused' });
        const issued = await writeWorkflowEvalRequest({
            workdir: project.root,
            parentRunId: run.id,
            sequence: 1,
            operation: 'initialize',
            label: 'baseline',
            attempt: 0,
            outerRepetition: 0,
            split: 'tuning',
            bindings: project.bindings,
            bindingsRoot: project.root,
            candidateRoot: project.root,
            deadline: new Date(Date.now() - 1000).toISOString(),
            timeoutMs: 60_000,
        });
        expect((await refusal(service(issued.requestPath))).code).toBe('deadline');
        noSpend(issued.requestDir);
    });
});

describe('workflow-eval request: frozen candidate, ref and fixtures (AC2)', () => {
    test('refuses a substituted candidate workflow snapshot', async () => {
        const issued = await pausedParentWithRequest();
        await writeFile(join(issued.requestDir, 'snapshot', project.bindings.workflowPath), 'kind: other\n');
        expect((await refusal(service(issued.requestPath))).code).toBe('hash-mismatch');
        noSpend(issued.requestDir);
    });

    test('refuses a changed frozen fixture body', async () => {
        const issued = await pausedParentWithRequest();
        const fixture = issued.request.fixtures[0];
        if (!fixture) throw new Error('fixture missing');
        await writeFile(join(issued.requestDir, fixture.path), '### Background\n\nswapped\n');
        expect((await refusal(service(issued.requestPath))).code).toBe('hash-mismatch');
    });

    test('refuses an edited request document (identity no longer sealed)', async () => {
        const issued = await pausedParentWithRequest();
        const doc = JSON.parse(await readFile(issued.requestPath, 'utf-8')) as Record<string, unknown>;
        doc.samples = 4;
        await writeFile(issued.requestPath, JSON.stringify(doc));
        expect((await refusal(service(issued.requestPath))).code).toBe('parent-pending-mismatch');
    });

    test('refuses a source-local launcher as the comparator', async () => {
        const issued = await pausedParentWithRequest();
        const err = await refusal(service(issued.requestPath, { spurArgv: project.sourceLocalArgv }));
        expect(err.code).toBe('comparator-not-installed');
        noSpend(issued.requestDir);
    });

    test('refuses an installed comparator whose bytes differ from the frozen identity', async () => {
        const issued = await pausedParentWithRequest();
        await writeFile(project.installedEntry, `${await readFile(project.installedEntry, 'utf-8')}\n// drift\n`);
        expect((await refusal(service(issued.requestPath))).code).toBe('comparator-identity');
        noSpend(issued.requestDir);
    });

    test('refuses when the candidate workflow fails capability preflight', async () => {
        const issued = await pausedParentWithRequest();
        const err = await refusal(service(issued.requestPath, { preflight: async () => ['agent codex unavailable'] }));
        expect(err.code).toBe('capability');
        expect(err.message).toContain('codex');
        noSpend(issued.requestDir);
    });
});

describe('workflow-eval request: claim and replay (AC4)', () => {
    test('an existing claim without a receipt is an ambiguous crash and is never rerun', async () => {
        const issued = await pausedParentWithRequest();
        await writeFile(join(issued.requestDir, 'claim.json'), '{}');
        expect((await refusal(service(issued.requestPath))).code).toBe('abandoned-claim');
        expect(existsSync(join(issued.requestDir, 'result.json'))).toBe(false);
    });

    test('a foreign published receipt is refused rather than replayed', async () => {
        const issued = await pausedParentWithRequest();
        await writeFile(join(issued.requestDir, 'result.json'), JSON.stringify({ requestId: 'wer_other' }));
        expect((await refusal(service(issued.requestPath))).code).toBe('receipt-mismatch');
    });
});

describe('workflow-eval request: uncertain mid-run comparator failure', () => {
    test('a comparator that fails after the claim publishes a refused, unscored receipt and is never rerun', async () => {
        const issued = await pausedParentWithRequest();
        // The service boundary reads the injected env; the comparator's own nesting guard reads the
        // process env, so this makes the comparator throw after the claim without spawning children.
        const saved = getEnvVar('SPUR_EVAL_PIPELINE_ACTIVE');
        setEnvVar('SPUR_EVAL_PIPELINE_ACTIVE', '1');
        let outcome: Awaited<ReturnType<typeof serviceWorkflowEvalRequest>>;
        try {
            outcome = await service(issued.requestPath);
        } finally {
            if (saved === undefined) removeEnvVar('SPUR_EVAL_PIPELINE_ACTIVE');
            else setEnvVar('SPUR_EVAL_PIPELINE_ACTIVE', saved);
        }
        expect(outcome.status).toBe('published');
        if (outcome.status !== 'published') throw new Error('unreachable');
        expect(outcome.receipt.status).toBe('refused');
        expect(outcome.receipt.passed).toBe(false);
        expect(outcome.receipt.score).toBeNull();
        expect(outcome.receipt.reason).toContain('comparator failed');
        expect(outcome.receipt.observations).toEqual([]);
        expect(outcome.receipt.costUsd).toBeNull();
        expect(existsSync(join(issued.requestDir, 'claim.json'))).toBe(true);
        expect(existsSync(outcome.receiptPath)).toBe(true);
        // Servicing again replays the published receipt rather than spending a second time.
        const again = await service(issued.requestPath);
        expect(again.status).toBe('replayed');
    });
});

describe('workflow-eval request: comparator records become a bound, measured receipt', () => {
    test('every execution is recorded once, persisted as partial evidence and aggregated into the receipt', async () => {
        const issued = await pausedParentWithRequest();
        const seen: string[] = [];
        const outcome = await service(issued.requestPath, {
            comparator: async (ctx) => {
                // The frozen source is the sealed snapshot at the pinned commit, never the live tree.
                expect(ctx.frozen.sourceRef).toBe(issued.request.sourceCommit);
                expect(ctx.frozen.overlayRoot).toEndWith('/measurements/1/snapshot');
                const records = [];
                for (const execution of ctx.executions) {
                    seen.push(execution.childRunId);
                    const record = {
                        wbs: '9500',
                        pipeline: ctx.pipeline,
                        verdict: 'PASS',
                        split: null,
                        gateOutcomes: issued.request.requiredGates.map((gate) => `${gate}=PASS`),
                        artifactsWritten: [],
                        tokenCost: null,
                        wallClockMs: 1000 + execution.repetition,
                        exitCode: 0,
                        fixture: execution.fixture,
                        repetition: execution.repetition,
                        childRunId: execution.childRunId,
                        definitionDigest: 'sha256:abc',
                    };
                    records.push(record);
                    await ctx.onRecord?.(record);
                }
                return { records, warnings: ['cleanup note'] };
            },
        });
        if (outcome.status !== 'published') throw new Error(`expected published, got ${outcome.status}`);
        expect(outcome.receipt.reason).toBeNull();
        const expected = issued.request.samples * issued.request.fixtures.length;
        expect(seen).toHaveLength(expected);
        expect(new Set(seen).size).toBe(expected);
        for (const id of seen) expect(id).toMatch(/^[A-Za-z0-9-]+$/);
        expect(outcome.receipt.status).toBe('measured');
        expect(outcome.receipt.passed).toBe(true);
        expect(outcome.receipt.score).toBeGreaterThan(0);
        expect(outcome.receipt.observations).toHaveLength(expected);
        expect(outcome.receipt.costUsd).toBeNull();
        expect(outcome.warnings).toEqual(['cleanup note']);
        expect(outcome.reportPath).not.toBeNull();
        const report = JSON.parse(await readFile(outcome.reportPath ?? '', 'utf8')) as { records: unknown[] };
        expect(report.records).toHaveLength(expected);
    });
});
