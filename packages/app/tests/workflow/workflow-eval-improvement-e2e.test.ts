/**
 * Task 1543 e2e: the bundled measured-improvement workflow measures a workflow candidate through
 * sealed workflow-eval requests serviced outside the parent run, then re-enters exactly once per receipt.
 *
 * The servicer below stands in for the top-level `spur workflow eval --improvement-request` boundary
 * (real comparator coverage lives in the 1542 request e2e and the installed-host proof): it reads the
 * sealed request, derives deterministic observations from the frozen candidate workflow, aggregates
 * them with the production rule and publishes the bound receipt.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ImprovementConfig, WorkflowEvalBindings, WorkflowEvalObservation } from '@gobing-ai/spur-config';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
    type WorkflowRunResult,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse } from 'yaml';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';
import { sha256 } from '../../src/workflow/improvement/contract';
import { prepareImprovement } from '../../src/workflow/improvement/prepare';
import {
    assertMeasurementReceiptReady,
    readPendingMeasurement,
} from '../../src/workflow/improvement/workflow-eval/pause';
import {
    aggregateWorkflowEvalObservations,
    publishWorkflowEvalReceipt,
    requestShape,
    WORKFLOW_EVAL_COST_LIMITATION,
} from '../../src/workflow/improvement/workflow-eval/receipt';
import { loadWorkflowEvalRequest } from '../../src/workflow/improvement/workflow-eval/request';
import { makeWorkflowEvalProject, type WorkflowEvalProject } from './workflow-eval-fixture';

const definition = parse(
    readFileSync(join(import.meta.dir, '../../../..', 'config', 'workflows', 'measured-improvement.yaml'), 'utf8'),
) as StateMachineWorkflowDef;

const WORKFLOW = 'workflows/pipeline.yaml';
const ASSETS_ROOT = join(import.meta.dir, '../../../..', 'config');
const projects: WorkflowEvalProject[] = [];
afterEach(async () => {
    for (const project of projects.splice(0)) await rm(project.tempParent, { recursive: true, force: true });
});

/** Candidate edits keyed by marker; the servicer derives timing/correctness from the frozen workflow. */
type Edit = 'BROKEN' | 'FAST' | 'FAST-BROKEN' | 'TUNING-ONLY';

function wallFor(workflow: string, split: 'tuning' | 'final'): { wall: number; verdict: string } {
    if (workflow.includes('# FAST-BROKEN')) return { wall: 20, verdict: 'FAIL' };
    if (workflow.includes('# BROKEN')) return { wall: 300, verdict: 'FAIL' };
    if (workflow.includes('# TUNING-ONLY')) return { wall: split === 'tuning' ? 40 : 250, verdict: 'PASS' };
    if (workflow.includes('# FAST')) return { wall: 50, verdict: 'PASS' };
    return { wall: 100, verdict: 'PASS' };
}

interface ServiceOptions {
    late?: boolean;
    foreign?: boolean;
}

/** Service the run's pending request the way the top-level command does; returns the request id. */
async function service(root: string, runId: string, options: ServiceOptions = {}): Promise<string> {
    const pending = await readPendingMeasurement(root, runId);
    if (pending === null) throw new Error(`run ${runId} has no pending measurement`);
    const { request, requestHash, requestDir } = await loadWorkflowEvalRequest(root, pending.requestPath);
    const workflow = readFileSync(join(requestDir, 'snapshot', request.workflowPath), 'utf8');
    const { wall, verdict } = wallFor(workflow, request.split);
    const observations: WorkflowEvalObservation[] = request.fixtures.flatMap((fixture) =>
        Array.from({ length: request.samples }, (_, repetition) => ({
            fixture: fixture.name,
            repetition,
            childRunId: `child-${request.sequence}-${fixture.name}-${repetition}`,
            wbs: '0001',
            wallClockMs: wall + repetition,
            exitCode: 0,
            verdict,
            gateOutcomes: request.requiredGates.map((gate) => `${gate}=${verdict}`),
            definitionDigest: sha256(workflow),
            tokenCost: 0.5,
            recordHash: sha256(`${request.requestId}-${fixture.name}-${repetition}`),
        })),
    );
    const aggregate = aggregateWorkflowEvalObservations(requestShape(request), observations);
    await publishWorkflowEvalReceipt(requestDir, {
        schemaVersion: 1,
        kind: 'workflow-eval-measurement-receipt',
        requestId: request.requestId,
        requestHash: options.foreign ? sha256('another request') : requestHash,
        parentRunId: request.parentRunId,
        operation: request.operation,
        label: request.label,
        split: request.split,
        sequence: request.sequence,
        outerRepetition: request.outerRepetition,
        snapshotHash: request.snapshotHash,
        status: aggregate.score === null ? 'refused' : 'measured',
        reason: aggregate.reason,
        passed: aggregate.passed,
        score: aggregate.score,
        repetitionMeans: aggregate.repetitionMeans,
        relativeSpread: aggregate.relativeSpread,
        observations,
        observationsHash: sha256(JSON.stringify(observations)),
        definitionDigest: aggregate.definitionDigest,
        comparator: request.comparator,
        costUsd: null,
        costLimitation: WORKFLOW_EVAL_COST_LIMITATION,
        completedAt: options.late
            ? new Date(Date.parse(request.deadline) + 60_000).toISOString()
            : new Date().toISOString(),
    });
    return request.requestId;
}

async function project(opts: { repetitions?: number; maxAttempts?: number } = {}) {
    const p = await makeWorkflowEvalProject({ samples: 3 });
    projects.push(p);
    // Holdout must differ from tuning (design §4); the fixture ships two identical bodies.
    writeFileSync(join(p.root, 'fixtures/good-hold.md'), '### Background\n\nholdout fixture.\n');
    const bindings: WorkflowEvalBindings = { ...p.bindings, maxRelativeSpread: 0.5 };
    writeFileSync(join(p.root, 'bindings.json'), JSON.stringify(bindings, null, 2));
    const contract = {
        targetPaths: [WORKFLOW],
        inputPaths: ['fixtures/good-tune.md', 'fixtures/good-hold.md', '.spur/config.yaml'],
        evaluatorPaths: ['bindings.json'],
        evaluator: { kind: 'workflow-eval-receipt', bindingsPath: 'bindings.json' },
        metric: 'minimize',
        minGain: 1,
        repetitions: opts.repetitions ?? 2,
        maxAttempts: opts.maxAttempts ?? 2,
        maxWallClockMs: 600_000,
        evaluationTimeoutMs: 120_000,
        maxConsecutiveMisses: Math.min(2, opts.maxAttempts ?? 2),
    };
    writeFileSync(join(p.root, 'contract.json'), JSON.stringify(contract));
    return p;
}

function harness(root: string, edits: { negative: Edit; candidates: Edit[] }, improvement?: ImprovementConfig) {
    const host = createDefaultWorkflowEngineHost();
    const executor = new NodeProcessExecutor();
    host.registerAction(
        new MeasuredImprovementActionRunner(executor, createNodeFileSystem(root), {
            assetsRoot: ASSETS_ROOT,
            improvement,
        }),
        'builtin',
    );
    host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
    let attempt = 0;
    host.registerAction(
        {
            kind: 'agent.run',
            async execute(options, context) {
                const negative = context.stateOrNodeId === 'negative-control';
                const dir = String(negative ? context.vars.__negativeDir : context.vars.__candidateDir);
                const edit = negative ? edits.negative : (edits.candidates[attempt++] ?? 'BROKEN');
                const path = join(dir, WORKFLOW);
                writeFileSync(path, `${readFileSync(path, 'utf8')}# ${edit}\n`);
                writeFileSync(String(options.expectFile), JSON.stringify({ hypothesis: `apply ${edit}` }));
                return { ok: true };
            },
        },
        'builtin',
    );
    const persistence = new MemoryWorkflowPersistenceAdapter();
    const driver = new StateMachineDriver({ host, persistence });
    return { driver, persistence, root };
}

/** Project config for the bundled workflow-eval profile, bound to the fixture project. */
function profileConfig(bindings: WorkflowEvalBindings, targetPath = WORKFLOW): ImprovementConfig {
    const { fixtures: _fixtures, schemaVersion: _v, metric: _m, workflowPath: _w, ...workflowEval } = bindings;
    return {
        profiles: {
            'workflow-eval': {
                version: 1,
                defaults: { minGain: 1, maxAttempts: 1, maxConsecutiveMisses: 1 },
                bindings: {
                    targetPath,
                    tuningCases: 'fixtures/good-tune.md',
                    finalCases: 'fixtures/good-hold.md',
                    workflowEval: { ...workflowEval, maxRelativeSpread: 0.5 },
                },
            },
        },
    };
}

function state(root: string, runId: string) {
    return JSON.parse(readFileSync(join(root, '.spur/run', `${runId}-measured-improvement/state.json`), 'utf8'));
}

/** Drive to a terminal state, servicing every request; returns the ordered request labels. */
async function drive(
    h: ReturnType<typeof harness>,
    runId: string,
    hook?: (pauses: number) => Promise<ServiceOptions | 'skip'>,
    vars: Record<string, string> = { __runId: runId, contractPath: 'contract.json' },
): Promise<{ result: WorkflowRunResult; operations: string[] }> {
    let result = await h.driver.run(definition, { runId, workdir: h.root, vars });
    const operations: string[] = [];
    while (result.status === 'paused') {
        const pending = state(h.root, runId).pendingMeasurement;
        expect(pending?.kind).toBe('workflow-eval-measurement');
        operations.push(`${pending.operation}#${pending.outerRepetition}`);
        const choice = hook === undefined ? {} : await hook(operations.length);
        if (choice !== 'skip') await service(h.root, runId, choice);
        // Mirror WorkflowService.resumeRun: persisted effectiveVars restore under caller vars.
        const snapshot = await h.persistence.loadLatestStateSnapshot(runId);
        const persisted = (snapshot?.data as { effectiveVars?: Record<string, string> } | undefined)?.effectiveVars;
        result = await h.driver.resume(definition, runId, result.finalState, undefined, {
            resumeMode: 'rerun-enter',
            workdir: h.root,
            vars: { ...persisted, ...vars },
        });
        if (operations.length > 40) throw new Error('runaway measurement loop');
    }
    return { result, operations };
}

describe('workflow-eval measured improvement (task 1543)', () => {
    test('measures every phase through paused requests and keeps the correct faster winner', async () => {
        const p = await project();
        const runId = 'wf-eval-improve';
        const { result, operations } = await drive(
            harness(p.root, { negative: 'BROKEN', candidates: ['FAST-BROKEN', 'FAST'] }),
            runId,
        );
        expect(result.status).toBe('done');
        // Two outer repetitions per measurement; the final step measures the baseline before the winner.
        expect(operations).toEqual([
            'initialize#0',
            'initialize#1',
            'calibrate#0',
            'calibrate#1',
            'evaluate#0',
            'evaluate#1',
            'evaluate#0',
            'evaluate#1',
            'finalize-baseline#0',
            'finalize-baseline#1',
            'finalize-winner#0',
            'finalize-winner#1',
        ]);
        const receipt = JSON.parse(
            readFileSync(join(p.root, '.spur/run', `${runId}-measured-improvement/receipt.json`), 'utf8'),
        );
        // The fast incorrect candidate keeps its real timing but loses on correctness.
        expect(receipt.attempts.map((a: { outcome: string }) => a.outcome)).toEqual(['rejected', 'accepted']);
        expect(receipt.attempts[0].measurement.score).toBeLessThan(receipt.attempts[1].measurement.score);
        expect(receipt.attempts[0].measurement.passed).toBe(false);
        expect(receipt.finalValidation.verdict).toBe('pass');
        expect(receipt.finalValidation.baseline.score).toBeGreaterThan(receipt.finalValidation.winner.score);
        // Cost stays unknown, never the history-window tokenCost sum.
        expect(receipt.baseline.costUsd).toBeNull();
        expect(readFileSync(join(receipt.paths.incumbent, WORKFLOW), 'utf8')).toContain('# FAST');
        expect(readFileSync(join(p.root, WORKFLOW), 'utf8')).not.toContain('# FAST');
        // Each request was consumed exactly once.
        const final = state(p.root, runId);
        expect(final.consumedRequestHashes).toHaveLength(12);
        expect(new Set(final.consumedRequestHashes).size).toBe(12);
        // Final requests drew only holdout fixtures; tuning requests only tuning fixtures.
        const seq = (n: number) =>
            JSON.parse(
                readFileSync(
                    join(p.root, '.spur/run', `${runId}-measured-improvement/measurements/${n}/request.json`),
                    'utf8',
                ),
            );
        expect(seq(1).fixtures.map((f: { name: string }) => f.name)).toEqual(['good-tune']);
        expect(seq(12).fixtures.map((f: { name: string }) => f.name)).toEqual(['good-hold']);
        expect(seq(12).split).toBe('final');
    }, 120_000);

    test('the bundled workflow-eval profile prepares a receipt contract and drives the same loop', async () => {
        const p = await project();
        const runId = 'wf-eval-profile';
        const improvement = profileConfig(p.bindings);
        const vars = {
            __runId: runId,
            profileId: 'workflow-eval',
            preparationRequest: JSON.stringify({
                mode: 'profile',
                profileId: 'workflow-eval',
                targetPaths: [WORKFLOW],
            }),
        };
        const { result, operations } = await drive(
            harness(p.root, { negative: 'BROKEN', candidates: ['FAST'] }, improvement),
            runId,
            undefined,
            vars,
        );
        expect(result.status).toBe('done');
        expect(operations).toEqual([
            'initialize#0',
            'calibrate#0',
            'evaluate#0',
            'finalize-baseline#0',
            'finalize-winner#0',
        ]);
        const artifacts = join(p.root, '.spur/run', `${runId}-improvement-preparation`);
        const contract = JSON.parse(readFileSync(join(artifacts, 'effective-contract.json'), 'utf8'));
        expect(contract.evaluator).toEqual({
            kind: 'workflow-eval-receipt',
            bindingsPath: `.spur/run/${runId}-improvement-preparation/bindings.json`,
        });
        expect(contract.finalEvaluator).toBeUndefined();
        const bindings = JSON.parse(readFileSync(join(artifacts, 'bindings.json'), 'utf8'));
        expect(bindings.workflowPath).toBe(WORKFLOW);
        expect(bindings.fixtures.map((f: { split: string }) => f.split)).toEqual(['tuning', 'holdout']);
        const recipe = JSON.parse(readFileSync(join(artifacts, 'recipe.json'), 'utf8'));
        expect(recipe.kind).toBe('workflow-eval-comparison-recipe');
        const resolution = JSON.parse(readFileSync(join(artifacts, 'resolution.json'), 'utf8'));
        // repetitions*samples*((maxAttempts+2)*tuning+2*final) = 1*3*((1+2)*1+2*1)
        expect(resolution.callBound.maximumCalls).toBe(15);
    }, 120_000);

    test('the workflow-eval profile refuses more than one mutable target before writing anything', async () => {
        const p = await project();
        const result = await prepareImprovement(
            {
                mode: 'profile',
                runId: 'wf-two',
                profileId: 'workflow-eval',
                targetPaths: [WORKFLOW, 'fixtures/good-tune.md'],
            },
            { projectRoot: p.root, assetsRoot: ASSETS_ROOT, improvement: profileConfig(p.bindings) },
        );
        expect(result.status).not.toBe('ready');
        expect(result.reasonCode).toBe('invalid-bindings');
        expect(result.warnings.join(' ')).toContain('exactly one workflow target');
        expect(existsSync(join(p.root, '.spur/run/wf-two-improvement-preparation'))).toBe(false);
    });

    test('a missing receipt re-pauses on the same request without mutating the run', async () => {
        const p = await project({ repetitions: 1 });
        const runId = 'wf-eval-missing';
        const h = harness(p.root, { negative: 'BROKEN', candidates: ['FAST'] });
        const vars = { __runId: runId, contractPath: 'contract.json' };
        const paused = await h.driver.run(definition, { runId, workdir: h.root, vars });
        expect(paused.status).toBe('paused');
        const before = readFileSync(join(p.root, '.spur/run', `${runId}-measured-improvement/state.json`), 'utf8');
        const pending = JSON.parse(before).pendingMeasurement;
        await expect(assertMeasurementReceiptReady(p.root, pending)).rejects.toMatchObject({ code: 'receipt-missing' });
        const again = await h.driver.resume(definition, runId, paused.finalState, undefined, {
            resumeMode: 'rerun-enter',
            workdir: h.root,
            vars,
        });
        expect(again.status).toBe('paused');
        expect(readFileSync(join(p.root, '.spur/run', `${runId}-measured-improvement/state.json`), 'utf8')).toBe(
            before,
        );
    }, 60_000);

    test('refuses a foreign receipt and fails a late receipt closed', async () => {
        for (const kind of ['foreign', 'late'] as const) {
            const p = await project({ repetitions: 1 });
            const runId = `wf-eval-${kind}`;
            const h = harness(p.root, { negative: 'BROKEN', candidates: ['FAST'] });
            const vars = { __runId: runId, contractPath: 'contract.json' };
            const paused = await h.driver.run(definition, { runId, workdir: h.root, vars });
            await service(p.root, runId, { [kind]: true });
            const pending = state(p.root, runId).pendingMeasurement;
            if (kind === 'foreign') {
                await expect(assertMeasurementReceiptReady(p.root, pending)).rejects.toMatchObject({
                    code: 'receipt-mismatch',
                });
                const resumed = await h.driver.resume(definition, runId, paused.finalState, undefined, {
                    resumeMode: 'rerun-enter',
                    workdir: h.root,
                    vars,
                });
                expect(resumed.status).toBe('failed');
                expect(state(p.root, runId).consumedRequestHashes ?? []).toHaveLength(0);
            } else {
                const resumed = await h.driver.resume(definition, runId, paused.finalState, undefined, {
                    resumeMode: 'rerun-enter',
                    workdir: h.root,
                    vars,
                });
                // A late baseline receipt is consumed once and rejected: the run cannot measure a baseline.
                expect(resumed.status).toBe('failed');
                expect(state(p.root, runId).consumedRequestHashes).toHaveLength(1);
            }
        }
    }, 60_000);

    test('refuses a receipt after the candidate snapshot drifted', async () => {
        const p = await project({ repetitions: 1 });
        const runId = 'wf-eval-drift';
        const h = harness(p.root, { negative: 'BROKEN', candidates: ['FAST'] });
        const { result } = await drive(h, runId, async (pauses) => {
            // The 3rd request measures the candidate: edit the snapshot after it was sealed.
            if (pauses === 3) {
                const pending = state(p.root, runId).pendingMeasurement;
                writeFileSync(join(pending.snapshot, WORKFLOW), '# tampered\n');
            }
            return {};
        });
        const receipt = JSON.parse(
            readFileSync(join(p.root, '.spur/run', `${runId}-measured-improvement/receipt.json`), 'utf8'),
        );
        expect(receipt.attempts[0].outcome).not.toBe('accepted');
        expect(JSON.stringify(receipt.attempts[0])).toContain('changed');
        expect(['done', 'failed']).toContain(result.status);
    }, 60_000);

    test('a tuning-only win is caught by the holdout final regression', async () => {
        const p = await project({ repetitions: 1, maxAttempts: 1 });
        const runId = 'wf-eval-final-regression';
        const { result } = await drive(harness(p.root, { negative: 'BROKEN', candidates: ['TUNING-ONLY'] }), runId);
        const receipt = JSON.parse(
            readFileSync(join(p.root, '.spur/run', `${runId}-measured-improvement/receipt.json`), 'utf8'),
        );
        expect(receipt.attempts[0].outcome).toBe('accepted');
        expect(receipt.finalValidation.verdict).toBe('fail');
        expect(result.status).toBe('failed');
    }, 60_000);

    test('a duplicate consume of the same request is refused', async () => {
        const p = await project({ repetitions: 1 });
        const runId = 'wf-eval-duplicate';
        const h = harness(p.root, { negative: 'BROKEN', candidates: ['FAST'] });
        const vars = { __runId: runId, contractPath: 'contract.json' };
        await h.driver.run(definition, { runId, workdir: h.root, vars });
        await service(p.root, runId);
        const statePath = join(p.root, '.spur/run', `${runId}-measured-improvement/state.json`);
        const pendingState = JSON.parse(readFileSync(statePath, 'utf8'));
        // Forge a replay: the request hash is already in the consumed ledger.
        pendingState.consumedRequestHashes = [pendingState.pendingMeasurement.requestHash];
        writeFileSync(statePath, JSON.stringify(pendingState));
        const runner = new MeasuredImprovementActionRunner(new NodeProcessExecutor());
        const result = await runner.execute(
            { operation: 'initialize', contractPath: 'contract.json' },
            { runId, stateOrNodeId: 'start', workdir: p.root, vars, env: {} },
        );
        expect(result.ok).toBe(false);
        expect(String(result.error)).toContain('already consumed');
    }, 60_000);
});
