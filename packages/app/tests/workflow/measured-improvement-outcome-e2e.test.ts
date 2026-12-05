import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig } from '@gobing-ai/spur-config';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse } from 'yaml';
import { bundleConfig } from '../../src/builder/bundle-config';
import { EvolutionService } from '../../src/services/evolution-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';
import { validateOutcomeEvidence } from '../../src/workflow/improvement/outcome';

/**
 * Task 1538 (feature I66) — evidence-qualified outcome recording, failure cases first (design §5).
 *
 * Real SQLite (in-memory) and the production action/service/DAO path: validation, the deterministic
 * trial id, the single atomic write, replay, staleness and conflict refusal, and the record-only
 * workflow branch. Nothing here mocks the ledger.
 *
 * Installed layout: the final case runs the bundled workflow asset outside the checkout. What this does
 * NOT prove: a packaged-binary run of the full proposal→experiment→adoption→record chain.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
const WORKFLOW_PATH = join(REPO_ROOT, 'config', 'workflows', 'measured-improvement.yaml');

setDefaultTimeout(120_000);

const NOW = new Date('2026-12-04T00:00:00.000Z');

const PROPOSAL = {
    source: 'history-anatomy',
    findingKey: 'gate-red:0042',
    targetSurface: 'workflow',
    targetPath: 'packages/app/src/services/gate-x.ts',
    autonomyTier: 1,
    hypothesis: 'Raising the gate timeout removes the red gate',
    expectedDelta: { latencyMsPerCall: -0.4 },
    evidenceRef: 'docs/report/2026-12-04-history-anatomy.md',
};

interface Harness {
    root: string;
    service: EvolutionService;
    proposalId: string;
    close: () => void;
}

async function harness(): Promise<Harness> {
    const root = mkdtempSync(join(TMP_ROOT, 'improvement-outcome-'));
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const service = new EvolutionService({
        proposals: new EvolutionProposalDao(adapter),
        trials: new EvolutionTrialDao(adapter),
    });
    const ingested = await service.ingestProposals([PROPOSAL], { now: NOW });
    const proposalId = ingested.inserted[0]?.id as string;
    return { root, service, proposalId, close: () => adapter.close() };
}

function evidence(proposalId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        experimentRunId: 'experiment-1',
        proposalId,
        decision: 'promoted',
        direction: 'minimize',
        metric: 'latency_ms_per_call',
        unit: 'ms/call',
        measurementContextKey: 'ctx-1',
        minGain: 0.05,
        proposalSnapshot: { status: 'evaluating', updatedAt: NOW.toISOString() },
        finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 0.8 },
        adoption: { adoptedTargetHashes: { 'packages/app/src/services/gate-x.ts': 'sha256:adopted' } },
        postAdoptionVerification: {
            status: 'pass',
            checkedTargetHashes: { 'packages/app/src/services/gate-x.ts': 'sha256:adopted' },
        },
        ...overrides,
    };
}

/** Move the proposal into `evaluating` so the evidence snapshot matches the live row. */
async function markEvaluating(h: Harness): Promise<string> {
    await h.service.recordTrial({
        proposalId: h.proposalId,
        outcome: 'error',
        measuredDelta: {},
        proposalStatus: 'evaluating',
        // `error` is a negative outcome, so the existing vocabulary requires a root cause even when
        // the proposal is only being moved into evaluation.
        rootCause: 'fixture: proposal moved into evaluating',
        now: NOW,
    });
    const rows = await h.service.listProposals({});
    return String(rows.find((row) => row.id === h.proposalId)?.updated_at ?? '');
}

async function record(h: Harness, raw: unknown, now: Date = new Date('2026-12-04T01:00:00.000Z')) {
    const validation = validateOutcomeEvidence(raw);
    if (validation.status !== 'ready') return { validation, result: undefined };
    const value = validation.evidence as NonNullable<typeof validation.evidence>;
    const result = await h.service.recordMeasuredOutcome({
        proposalId: value.proposalId,
        experimentRunId: value.experimentRunId,
        trialId: validation.trialId as string,
        decision: value.decision,
        measuredDeltaJson: JSON.stringify({
            i66Outcome: {
                decision: value.decision,
                decisionFingerprint: validation.decisionFingerprint,
                experimentRunId: value.experimentRunId,
            },
            schemaVersion: 1,
            comparisonKey: value.measurementContextKey,
            metric: value.metric,
            unit: value.unit,
        }),
        expectedStatus: value.proposalSnapshot.status,
        expectedUpdatedAt: value.proposalSnapshot.updatedAt,
        ...(value.rejection === undefined ? {} : { rootCause: value.rejection.rootCause }),
        now,
    });
    return { validation, result };
}

describe('atomic, idempotent recording (task 1538)', () => {
    test('records one promoted decision and replays it without touching proposal state', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            const raw = evidence(h.proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } });
            const first = await record(h, raw);
            expect(first.result?.recorded).toBe(true);
            expect(first.result?.trial.outcome).toBe('promoted');
            const afterFirst = await h.service.listProposals({});
            expect(afterFirst.find((row) => row.id === h.proposalId)?.status).toBe('promoted');

            // Replay: same decision, later clock — no second row, no state churn.
            const replay = await record(h, raw, new Date('2026-12-04T05:00:00.000Z'));
            expect(replay.result?.replayed).toBe(true);
            expect(replay.result?.trial.id).toBe(first.result?.trial.id);
            const afterReplay = await h.service.listProposals({});
            expect(afterReplay.find((row) => row.id === h.proposalId)?.updated_at).toBe(
                afterFirst.find((row) => row.id === h.proposalId)?.updated_at,
            );
            expect(
                await h.service.lookupMemory({ proposalId: undefined } as never).then((m) => m.positiveTrials.length),
            ).toBe(1);
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });

    test('refuses stale evidence and a conflicting decision without writing', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            // Evidence produced against a `queued` snapshot while the row is `evaluating`: stale.
            await expect(
                record(h, evidence(h.proposalId, { proposalSnapshot: { status: 'queued', updatedAt } })),
            ).rejects.toThrow(/stale evidence refused/);
            await expect(
                h.service.recordMeasuredOutcome({
                    proposalId: h.proposalId,
                    experimentRunId: 'experiment-1',
                    trialId: 'evt_i66_stale',
                    decision: 'promoted',
                    measuredDeltaJson: '{}',
                    expectedStatus: 'queued',
                    expectedUpdatedAt: updatedAt,
                    now: NOW,
                }),
            ).rejects.toThrow(/stale evidence refused/);

            await record(h, evidence(h.proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } }));
            // A second, different decision for the same proposal is a conflict, not a newer truth.
            await expect(
                record(
                    h,
                    evidence(h.proposalId, {
                        decision: 'rejected',
                        proposalSnapshot: { status: 'promoted', updatedAt },
                        finalValidation: undefined,
                        rejection: { conclusive: true, rootCause: 'regressed later', independentEvidenceRef: 'ref' },
                    }),
                ),
            ).rejects.toThrow(/conflicting decision refused/);
            // The refused decision wrote nothing: the ledger still holds exactly one outcome row.
            const trials = await h.service.lookupMemory({
                findingKey: PROPOSAL.findingKey,
                targetPath: PROPOSAL.targetPath,
            });
            expect(trials.positiveTrials.length).toBe(1);
            // The only negative row is the fixture's own `error` trial; the refused rejection wrote none.
            expect(trials.negativeTrials.map((row) => row.outcome)).toEqual(['error']);
            await expect(
                h.service.recordMeasuredOutcome({
                    proposalId: h.proposalId,
                    experimentRunId: 'experiment-2',
                    trialId: 'evt_i66_other',
                    decision: 'rejected',
                    measuredDeltaJson: '{"i66Outcome":{}}',
                    expectedStatus: 'promoted',
                    expectedUpdatedAt: updatedAt,
                    rootCause: 'regressed later',
                    now: NOW,
                }),
            ).rejects.toThrow(/conflicting decision refused/);
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });

    test('two concurrent recorders of one decision return one original row, not a constraint error', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            const raw = evidence(h.proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } });
            // Both callers pass the replay read before either writes (the interrupted/concurrent retry).
            const [a, b] = await Promise.all([record(h, raw), record(h, raw)]);
            const results = [a.result, b.result];
            expect(results.filter((r) => r?.recorded).length).toBe(1);
            expect(results.filter((r) => r?.replayed).length).toBe(1);
            expect(a.result?.trial.id).toBe(b.result?.trial.id as string);
            const memory = await h.service.lookupMemory({
                findingKey: PROPOSAL.findingKey,
                targetPath: PROPOSAL.targetPath,
            });
            expect(memory.positiveTrials.length).toBe(1);
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });

    test('a proposal that moves between the staleness read and the write is not overwritten', async () => {
        const root = mkdtempSync(join(TMP_ROOT, 'improvement-outcome-race-'));
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const proposals = new EvolutionProposalDao(adapter);
            const trials = new EvolutionTrialDao(adapter);
            const seed = new EvolutionService({ proposals, trials });
            const proposalId = (await seed.ingestProposals([PROPOSAL], { now: NOW })).inserted[0]?.id as string;
            const h: Harness = { root, service: seed, proposalId, close: () => undefined };
            const updatedAt = await markEvaluating(h);
            const snapshot = await proposals.findById(proposalId);
            // A newer owner moves the proposal after the recorder read it; the recorder still sees the old row.
            await adapter.run(
                'UPDATE evolution_proposals SET status = ?, updated_at = ? WHERE id = ?',
                'rejected',
                '2026-12-04T00:30:00.000Z',
                proposalId,
            );
            // Only the recorder's first (pre-write) read is stale; later reads see the live row.
            let reads = 0;
            const racing = new EvolutionService({
                proposals: {
                    findById: async (id: string) => (reads++ === 0 ? snapshot : proposals.findById(id)),
                } as unknown as EvolutionProposalDao,
                trials,
            });
            const raw = evidence(proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } });
            await expect(record({ ...h, service: racing }, raw)).rejects.toThrow(/stale evidence refused/);
            const live = await proposals.findById(proposalId);
            expect(live?.status).toBe('rejected');
            expect(live?.updated_at).toBe('2026-12-04T00:30:00.000Z');
            const memory = await seed.lookupMemory({
                findingKey: PROPOSAL.findingKey,
                targetPath: PROPOSAL.targetPath,
            });
            expect(memory.positiveTrials.length).toBe(0);
        } finally {
            adapter.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('records a justified rejection with its root cause and leaves recordTrial semantics intact', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            const rejection = await record(
                h,
                evidence(h.proposalId, {
                    decision: 'rejected',
                    finalValidation: undefined,
                    proposalSnapshot: { status: 'evaluating', updatedAt },
                    rejection: {
                        conclusive: true,
                        rootCause: 'measured regression on the final corpus',
                        independentEvidenceRef: 'receipt:final',
                    },
                }),
            );
            expect(rejection.result?.recorded).toBe(true);
            expect(rejection.result?.trial.outcome).toBe('rejected');
            expect(rejection.result?.trial.negative_root_cause).toContain('regression');
            const rows = await h.service.listProposals({});
            expect(rows.find((row) => row.id === h.proposalId)?.status).toBe('rejected');
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });
});

describe('record-only workflow branch (task 1538)', () => {
    const definition = parse(readFileSync(WORKFLOW_PATH, 'utf8')) as StateMachineWorkflowDef;

    async function runRecordOnly(h: Harness, runId: string, raw: unknown) {
        const evidencePath = join(h.root, `${runId}-evidence.json`);
        mkdirSync(dirname(evidencePath), { recursive: true });
        writeFileSync(evidencePath, JSON.stringify(raw));
        const host = createDefaultWorkflowEngineHost();
        const executor = new NodeProcessExecutor();
        host.registerAction(
            new MeasuredImprovementActionRunner(executor, createNodeFileSystem(h.root), {
                outcomeRecorder: (input) => h.service.recordMeasuredOutcome(input),
            }),
            'builtin',
        );
        host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
        const result = await new StateMachineDriver({ host, persistence: new MemoryWorkflowPersistenceAdapter() }).run(
            definition,
            {
                runId,
                workdir: h.root,
                vars: { __runId: runId, outcomeEvidencePath: evidencePath },
            },
        );
        return result;
    }

    test('a recorded decision terminates without entering optimization', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            const result = await runRecordOnly(
                h,
                'record-1',
                evidence(h.proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } }),
            );
            expect(result.finalState).toBe('done');
            const trials = await h.service.lookupMemory({
                findingKey: PROPOSAL.findingKey,
                targetPath: PROPOSAL.targetPath,
            });
            expect(trials.positiveTrials.length).toBe(1);
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });

    test('a refused decision terminates failed and writes nothing', async () => {
        const h = await harness();
        try {
            const updatedAt = await markEvaluating(h);
            const result = await runRecordOnly(
                h,
                'record-2',
                evidence(h.proposalId, {
                    proposalSnapshot: { status: 'evaluating', updatedAt },
                    finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 1.19 },
                }),
            );
            expect(result.finalState).toBe('failed');
            const rows = await h.service.listProposals({});
            expect(rows.find((row) => row.id === h.proposalId)?.status).toBe('evaluating');
        } finally {
            h.close();
            rmSync(h.root, { recursive: true, force: true });
        }
    });
});

/** Config is not used by record-only mode; kept so an accidental profile path would fail loudly. */
const UNUSED_CONFIG: ImprovementConfig = { profiles: {} };
export default UNUSED_CONFIG;

/**
 * Production composition (task 1538 R5): the engine factory wires the evolution seam into the
 * builtin, so record-only mode runs end to end without a test-injected recorder. This is the
 * entry-level proof; a packaged-CLI run of the same flow is not produced here.
 */
test('record-only mode records through the production engine composition', async () => {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const dir = mkdtempSync(join(TMP_ROOT, 'improvement-outcome-factory-'));
    try {
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(adapter),
            trials: new EvolutionTrialDao(adapter),
        });
        const ingested = await evolution.ingestProposals([PROPOSAL], { now: NOW });
        const proposalId = ingested.inserted[0]?.id as string;
        await evolution.recordTrial({
            proposalId,
            outcome: 'error',
            measuredDelta: {},
            proposalStatus: 'evaluating',
            rootCause: 'fixture: proposal moved into evaluating',
            now: NOW,
        });
        const updatedAt = String((await evolution.listProposals({})).find((row) => row.id === proposalId)?.updated_at);
        const evidencePath = join(dir, 'outcome-evidence.json');
        writeFileSync(
            evidencePath,
            JSON.stringify(evidence(proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } })),
        );

        const ctx = {
            cwd: dir,
            getDb: async () => adapter,
            agentService: () => ({ runTraced: async () => ({ exitCode: 0, stdout: '' }) }),
            ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }),
            hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            events: () => ({ emit: async () => undefined }),
        } as unknown as WorkflowAppServiceContext;
        const engine = await new WorkflowEngineFactory(ctx).createEngineService();
        const definition = parse(readFileSync(WORKFLOW_PATH, 'utf8')) as StateMachineWorkflowDef;
        const result = await engine.run(definition, {
            runId: 'factory-record-only',
            workdir: dir,
            vars: { __runId: 'factory-record-only', outcomeEvidencePath: evidencePath },
        });
        expect(result.finalState).toBe('done');
        const rows = await evolution.lookupMemory({ findingKey: PROPOSAL.findingKey, targetPath: PROPOSAL.targetPath });
        expect(rows.positiveTrials.length).toBe(1);

        // Replay through the same composition is idempotent: still one row.
        const replay = await engine.run(definition, {
            runId: 'factory-record-only-2',
            workdir: dir,
            vars: { __runId: 'factory-record-only-2', outcomeEvidencePath: evidencePath },
        });
        expect(replay.finalState).toBe('done');
        const afterReplay = await evolution.lookupMemory({
            findingKey: PROPOSAL.findingKey,
            targetPath: PROPOSAL.targetPath,
        });
        expect(afterReplay.positiveTrials.length).toBe(1);
    } finally {
        await adapter.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

/**
 * Installed-layout proof (task 1538 R5): the workflow asset comes from a BUNDLED config tree (the
 * shape a published package carries) outside the checkout, and the run's workdir is outside it too.
 * Record, replay, and a refused decision all go through the production engine composition on real
 * SQLite. Boundary: a bundled-asset run, not a packaged-binary run of the full adoption chain.
 */
test('record-only mode runs from a bundled config layout outside the checkout', async () => {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const packageRoot = mkdtempSync(join(TMP_ROOT, 'improvement-outcome-installed-'));
    const dir = mkdtempSync(join(TMP_ROOT, 'improvement-outcome-installed-work-'));
    try {
        await bundleConfig(join(packageRoot, 'config'), { sourceRoot: REPO_ROOT });
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(adapter),
            trials: new EvolutionTrialDao(adapter),
        });
        const proposalId = (await evolution.ingestProposals([PROPOSAL], { now: NOW })).inserted[0]?.id as string;
        await evolution.recordTrial({
            proposalId,
            outcome: 'error',
            measuredDelta: {},
            proposalStatus: 'evaluating',
            rootCause: 'fixture: proposal moved into evaluating',
            now: NOW,
        });
        const updatedAt = String((await evolution.listProposals({})).find((row) => row.id === proposalId)?.updated_at);
        const write = (name: string, raw: unknown): string => {
            const path = join(dir, name);
            writeFileSync(path, JSON.stringify(raw));
            return path;
        };
        const good = write(
            'good.json',
            evidence(proposalId, { proposalSnapshot: { status: 'evaluating', updatedAt } }),
        );
        const bad = write(
            'bad.json',
            evidence(proposalId, {
                proposalSnapshot: { status: 'evaluating', updatedAt },
                finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 1.19 },
            }),
        );
        const ctx = {
            cwd: dir,
            getDb: async () => adapter,
            agentService: () => ({ runTraced: async () => ({ exitCode: 0, stdout: '' }) }),
            ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }),
            hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            events: () => ({ emit: async () => undefined }),
        } as unknown as WorkflowAppServiceContext;
        const engine = await new WorkflowEngineFactory(ctx).createEngineService();
        const bundled = join(packageRoot, 'config', 'workflows', 'measured-improvement.yaml');
        const definition = parse(readFileSync(bundled, 'utf8')) as StateMachineWorkflowDef;
        const run = (runId: string, outcomeEvidencePath: string) =>
            engine.run(definition, { runId, workdir: dir, vars: { __runId: runId, outcomeEvidencePath } });

        expect((await run('installed-refused', bad)).finalState).toBe('failed');
        expect((await run('installed-record', good)).finalState).toBe('done');
        expect((await run('installed-replay', good)).finalState).toBe('done');
        const memory = await evolution.lookupMemory({
            findingKey: PROPOSAL.findingKey,
            targetPath: PROPOSAL.targetPath,
        });
        expect(memory.positiveTrials.length).toBe(1);
        const proposal = (await evolution.listProposals({})).find((row) => row.id === proposalId);
        expect(proposal?.status).toBe('promoted');
    } finally {
        await adapter.close();
        rmSync(dir, { recursive: true, force: true });
        rmSync(packageRoot, { recursive: true, force: true });
    }
});
