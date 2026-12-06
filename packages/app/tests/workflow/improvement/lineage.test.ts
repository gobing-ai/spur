import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { type HitlResponder, WorkflowEngineHost } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { bundleConfig } from '../../../src/builder/bundle-config';
import type { AgentService } from '../../../src/services/agent-service';
import { EvolutionService } from '../../../src/services/evolution-service';
import type { RuleService } from '../../../src/services/rule-service';
import { MeasuredImprovementActionRunner } from '../../../src/workflow/actions/measured-improvement';
import { registerSpurBuiltins } from '../../../src/workflow/builtins';
import {
    bindImprovementLineage,
    createEvolutionLineageReader,
    type EvolutionMemoryRowShape,
    type ImprovementLineageInputs,
    measurementContextKey,
} from '../../../src/workflow/improvement/lineage';
import { type ImprovementProfileRequest, prepareImprovement } from '../../../src/workflow/improvement/prepare';

/**
 * Task 1537 (feature I66) — proposal binding and qualified SIM recall (design §4).
 *
 * What this suite proves: the binding rules and the recall partition are enforced, and the sealed
 * snapshot is frozen into the run so resume cannot re-read live history. The reader is stubbed, so
 * this is seam-level evidence; it does not claim a live proposal queue was consulted.
 *
 * What it does NOT prove: transactional recording (task 1538) or an installed-package run.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
const BUNDLED_ASSETS_ROOT = join(REPO_ROOT, 'config');
const PROFILE_ID = 'code-latency';

setDefaultTimeout(60_000);

const TARGET = 'src/hot-path.ts';
const TUNING_CASES = 'cases/tuning.json';
const FINAL_CASES = 'cases/final.json';
const TARGET_SOURCE =
    'export default function summarize(input: { values: number[] }): number {\n    return input.values.length;\n}\n';
const CASES = [{ id: 'small', input: { values: [1, 2, 3] }, expected: 3 }];

function writeFile(root: string, path: string, text: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, 'utf8');
}

function createProject(): string {
    const root = mkdtempSync(join(TMP_ROOT, 'improvement-lineage-'));
    writeFile(root, TARGET, TARGET_SOURCE);
    writeFile(root, TUNING_CASES, JSON.stringify(CASES));
    writeFile(root, FINAL_CASES, JSON.stringify(CASES));
    return root;
}

function improvementConfig(): ImprovementConfig {
    const defaults: NonNullable<ImprovementProfileEntry['defaults']> = {
        minGain: 0.05,
        repetitions: 2,
        maxAttempts: 2,
        maxWallClockMs: 600_000,
        evaluationTimeoutMs: 60_000,
        maxConsecutiveMisses: 2,
    };
    return {
        profiles: {
            [PROFILE_ID]: {
                version: 1,
                defaults,
                bindings: { targetPath: TARGET, tuningCases: TUNING_CASES, finalCases: FINAL_CASES },
            },
        },
    };
}

function measurementContext(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        metric: 'latency_ms_per_call',
        direction: 'minimize',
        unit: 'ms/call',
        aggregation: 'median',
        profile: { id: PROFILE_ID, version: 1 },
        evaluatorIdentity: 'code-latency.mjs@sha256:fixture',
        inputs: [{ path: TUNING_CASES, hash: 'sha256:tuning' }],
        ...overrides,
    };
}

function proposalRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'prop-1',
        findingKey: 'hot-path-fold',
        targetSurface: 'code',
        targetPath: TARGET,
        hypothesis: 'fold the loop once',
        autonomyTier: 'assisted',
        status: 'queued',
        updatedAt: '2026-12-04T00:00:00.000Z',
        ...overrides,
    };
}

function memoryRow(
    overrides: Partial<EvolutionMemoryRowShape> & { measured_delta_json?: string } = {},
): EvolutionMemoryRowShape {
    return {
        id: 'trial-1',
        proposal_id: 'prop-2',
        finding_key: 'hot-path-fold',
        target_path: TARGET,
        hypothesis: 'previous winner',
        measured_delta_json: JSON.stringify({ schemaVersion: 1 }),
        outcome: 'promoted',
        created_at: '2026-12-01T00:00:00.000Z',
        ...overrides,
    };
}

function lineageInputs(overrides: Partial<ImprovementLineageInputs> = {}): ImprovementLineageInputs {
    return {
        proposal: proposalRow(),
        positiveTrials: [],
        negativeTrials: [],
        cooldownActive: false,
        ...overrides,
    };
}

/** The resolved-experiment shape `bindImprovementLineage` validates a declared context against. */
const resolved = {
    metric: 'minimize' as const,
    unit: 'ms/call',
    aggregation: 'median',
    contract: {
        targetPaths: [TARGET],
        inputPaths: [TUNING_CASES, FINAL_CASES],
        evaluatorPaths: [],
        evaluator: { command: 'bun', args: [] },
        metric: 'minimize' as const,
        minGain: 0.05,
        repetitions: 2,
        maxAttempts: 2,
        maxWallClockMs: 600_000,
        evaluationTimeoutMs: 60_000,
        maxConsecutiveMisses: 2,
    },
};

function bind(overrides: Partial<Parameters<typeof bindImprovementLineage>[0]> = {}) {
    return bindImprovementLineage({
        proposalId: 'prop-1',
        measurementContext: measurementContext(),
        targets: [TARGET],
        resolved,
        inputs: lineageInputs(),
        ...overrides,
    });
}

describe('proposal binding (task 1537)', () => {
    test('binds a queued proposal whose target matches the declared set', () => {
        const binding = bind();
        expect(binding.status).toBe('ready');
        expect(binding.snapshot?.proposal.id).toBe('prop-1');
        expect(binding.snapshot?.recall.limit).toBe(200);
        expect(binding.snapshot?.recall.bounded).toBe(true);
    });

    test('accepts a directory proposal target that contains the whole declared set', () => {
        const binding = bind({ inputs: lineageInputs({ proposal: proposalRow({ targetPath: 'src' }) }) });
        expect(binding.status).toBe('ready');
    });

    test('refuses an unknown proposal and a proposal about a different surface', () => {
        expect(bind({ inputs: lineageInputs({ proposal: null }) }).reasonCode).toBe('unknown-proposal');
        expect(
            bind({ inputs: lineageInputs({ proposal: proposalRow({ targetPath: 'src/other.ts' }) }) }).reasonCode,
        ).toBe('proposal-target-mismatch');
    });

    test('refuses terminal, cooled-down and missing-context bindings', () => {
        expect(bind({ inputs: lineageInputs({ proposal: proposalRow({ status: 'promoted' }) }) }).reasonCode).toBe(
            'proposal-not-bindable',
        );
        expect(bind({ inputs: lineageInputs({ cooldownActive: true }) }).reasonCode).toBe('proposal-cooled-down');
        expect(bind({ measurementContext: undefined }).reasonCode).toBe('missing-measurement-context');
    });

    test('refuses a measurement context that conflicts with the resolved experiment', () => {
        const binding = bind({ measurementContext: measurementContext({ unit: 'bytes' }) });
        expect(binding.status).toBe('invalid');
        expect(binding.reasonCode).toBe('invalid-measurement-context');
        expect(binding.warnings.join(' ')).toContain('conflict');
    });

    test('partitions recall into compatible, advisory and invalid-context without mixing deltas', () => {
        const key = measurementContextKey(measurementContext() as never);
        const compatibleRow = memoryRow({
            outcome: 'promoted',
            measured_delta_json: JSON.stringify({
                schemaVersion: 1,
                comparisonKey: key,
                metric: 'latency_ms_per_call',
                unit: 'ms/call',
                verifiedAdoption: true,
                delta: -0.4,
            }),
        });
        const legacyRow = memoryRow({ id: 'trial-2', measured_delta_json: JSON.stringify({ delta: -1 }) });
        const differentContextRow = memoryRow({
            id: 'trial-3',
            measured_delta_json: JSON.stringify({
                schemaVersion: 1,
                comparisonKey: 'another-experiment',
                metric: 'latency_ms_per_call',
                unit: 'ms/call',
            }),
        });
        const openedRow = memoryRow({
            id: 'trial-4',
            outcome: 'pr-opened',
            measured_delta_json: JSON.stringify({
                schemaVersion: 1,
                comparisonKey: key,
                metric: 'latency_ms_per_call',
                unit: 'ms/call',
            }),
        });
        const binding = bind({
            inputs: lineageInputs({
                positiveTrials: [compatibleRow, openedRow],
                negativeTrials: [legacyRow, differentContextRow],
            }),
        });
        expect(binding.status).toBe('ready');
        const recall = binding.snapshot?.recall;
        expect(recall?.compatible.map((row) => row.proposalId)).toEqual(['prop-2']);
        expect(recall?.compatible[0]?.measuredDelta).toBe(-0.4);
        expect(recall?.invalidContext.map((row) => row.proposalId)).toEqual(['prop-2']);
        // A pr-opened prior success and a legacy row are visible, but never comparable.
        expect(recall?.advisory.map((row) => row.outcome).sort()).toEqual(['pr-opened', 'promoted']);
        for (const row of recall?.advisory ?? []) expect(row.measuredDelta).toBeUndefined();
    });

    test('keeps an unreadable measured delta visible as advisory instead of dropping it', () => {
        const binding = bind({
            inputs: lineageInputs({ negativeTrials: [memoryRow({ measured_delta_json: '{not json' })] }),
        });
        expect(binding.status).toBe('ready');
        expect(binding.snapshot?.recall.advisory[0]?.reason).toContain('not readable JSON');
    });

    test('refuses a missing proposal id before reading any context', () => {
        expect(bind({ proposalId: '  ' }).reasonCode).toBe('missing-proposal');
    });

    test('refuses each malformed measurement context with the label that is wrong', () => {
        const cases: Array<[unknown, string]> = [
            [[], 'must be an object'],
            [measurementContext({ schemaVersion: 2 }), 'schemaVersion must be 1'],
            [
                measurementContext({ unit: ' ', evaluatorIdentity: undefined }),
                'missing labels: unit, evaluatorIdentity',
            ],
            [measurementContext({ direction: 'sideways' }), 'direction must be maximize or minimize'],
            [measurementContext({ inputs: [] }), 'inputs must list'],
            [measurementContext({ inputs: [{ path: TUNING_CASES }] }), 'inputs must list'],
            [measurementContext({ profile: undefined }), 'profile{id,version} or mark contract:"explicit"'],
            [measurementContext({ direction: 'maximize' }), 'direction maximize conflicts with the resolved minimize'],
        ];
        for (const [context, warning] of cases) {
            const binding = bind({ measurementContext: context as Record<string, unknown> });
            expect(binding.reasonCode).toBe('invalid-measurement-context');
            expect(binding.warnings.join(' ')).toContain(warning);
        }
    });

    test('freezes an explicit-contract context with its settings and runtime identity', () => {
        const binding = bind({
            measurementContext: measurementContext({
                profile: undefined,
                contract: 'explicit',
                settings: { temperature: 0 },
                runtime: { runtime: 'bun' },
            }),
        });
        expect(binding.status).toBe('ready');
        const context = binding.snapshot?.measurementContext;
        expect(context?.contract).toBe('explicit');
        expect(context?.profile).toBeUndefined();
        expect(context?.settings).toEqual({ temperature: 0 });
        expect(context?.runtime).toEqual({ runtime: 'bun', identity: null });
        // Settings and runtime are part of the comparison identity, so they change the key.
        expect(measurementContextKey(context as never)).not.toBe(
            measurementContextKey({ ...(context as object), runtime: undefined } as never),
        );
    });
});

describe('prepare seals the lineage snapshot (task 1537)', () => {
    function reader(inputs: ImprovementLineageInputs | null) {
        return async () => inputs;
    }

    async function prepare(
        root: string,
        runId: string,
        lineageReader: (id: string) => Promise<ImprovementLineageInputs | null>,
    ) {
        const request: ImprovementProfileRequest = {
            mode: 'profile',
            runId,
            profileId: PROFILE_ID,
            targetPaths: [TARGET],
            lineage: { proposalId: 'prop-1', measurementContext: measurementContext() },
        };
        return prepareImprovement(request, {
            projectRoot: root,
            assetsRoot: BUNDLED_ASSETS_ROOT,
            improvement: improvementConfig(),
            fileSystem: createNodeFileSystem(root),
            lineageReader,
        });
    }

    test('publishes lineage.json and memory.json as frozen protected inputs', async () => {
        const root = createProject();
        try {
            const result = await prepare(root, 'lineage-run', reader(lineageInputs()));
            expect(result.status).toBe('ready');
            const artifactRoot = join(root, '.spur', 'run', 'lineage-run-improvement-preparation');
            const resolution = JSON.parse(readFileSync(join(artifactRoot, 'resolution.json'), 'utf8')) as {
                outputFiles: Array<{ name: string }>;
                semanticInput: { lineage?: { proposalId: string; comparisonKey: string } };
                effectiveContractHash: string;
            };
            const names = resolution.outputFiles.map((file) => file.name);
            expect(names).toContain('lineage.json');
            expect(names).toContain('memory.json');
            const contract = JSON.parse(readFileSync(join(artifactRoot, 'effective-contract.json'), 'utf8')) as {
                inputPaths: string[];
            };
            expect(contract.inputPaths).toContain(
                resolution.semanticInput.lineage === undefined
                    ? ''
                    : `${'.spur/run/lineage-run-improvement-preparation'}/lineage.json`,
            );
            expect(resolution.semanticInput.lineage?.proposalId).toBe('prop-1');
            expect(resolution.semanticInput.lineage?.comparisonKey).toMatch(/^[0-9a-f]{64}$/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('refuses a resumed run whose recall snapshot changed', async () => {
        const root = createProject();
        try {
            expect((await prepare(root, 'lineage-drift', reader(lineageInputs()))).status).toBe('ready');
            const changed = await prepare(
                root,
                'lineage-drift',
                reader(
                    lineageInputs({
                        proposal: proposalRow({ hypothesis: 'a different hypothesis' }),
                    }),
                ),
            );
            expect(changed.status).toBe('invalid');
            expect(changed.reasonCode).toBe('artifact-drift');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('fails closed when the installation cannot read proposals', async () => {
        const root = createProject();
        try {
            const request: ImprovementProfileRequest = {
                mode: 'profile',
                runId: 'lineage-noreader',
                profileId: PROFILE_ID,
                targetPaths: [TARGET],
                lineage: { proposalId: 'prop-1', measurementContext: measurementContext() },
            };
            const result = await prepareImprovement(request, {
                projectRoot: root,
                assetsRoot: BUNDLED_ASSETS_ROOT,
                improvement: improvementConfig(),
                fileSystem: createNodeFileSystem(root),
            });
            expect(result.status).not.toBe('ready');
            expect(result.warnings.join(' ')).toContain('lineage');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

/**
 * Service-level wiring: the reader the composition root injects runs against the real
 * EvolutionService/DAOs, so the "through EvolutionService" requirement is exercised rather than
 * assumed. In-memory SQLite keeps it hermetic.
 */
describe('EvolutionService lineage reader (task 1537)', () => {
    async function withService(run: (service: EvolutionService) => Promise<void>): Promise<void> {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(adapter);
            await run(
                new EvolutionService({
                    proposals: new EvolutionProposalDao(adapter),
                    trials: new EvolutionTrialDao(adapter),
                }),
            );
        } finally {
            adapter.close();
        }
    }

    const proposal = () => ({
        source: 'history-anatomy',
        findingKey: 'latency:hot-path',
        targetSurface: 'workflow',
        targetPath: TARGET,
        autonomyTier: 1,
        hypothesis: 'fold the loop once',
        expectedDelta: { latencyMsPerCall: -0.2 },
        evidenceRef: 'docs/report/2026-12-04-history-anatomy.md',
    });

    test('reads a queued proposal and its bounded recall, and reports an unknown id as null', async () => {
        await withService(async (service) => {
            const reader = createEvolutionLineageReader(service);
            expect(await reader('missing-proposal')).toBeNull();
            const ingested = await service.ingestProposals([proposal()], { now: new Date('2026-12-04T00:00:00.000Z') });
            const inputs = await reader(ingested.inserted[0]?.id as string);
            expect(inputs?.proposal?.targetPath).toBe(TARGET);
            expect(inputs?.proposal?.status).toBe('queued');
            expect(inputs?.cooldownActive).toBe(false);
            expect(inputs?.positiveTrials).toEqual([]);
        });
    });

    test('carries negative memory into the binder as a bounded, uncomparable advisory row', async () => {
        await withService(async (service) => {
            const reader = createEvolutionLineageReader(service);
            const now = new Date('2026-12-04T00:00:00.000Z');
            const ingested = await service.ingestProposals([proposal()], { now });
            const proposalId = ingested.inserted[0]?.id as string;
            await service.recordTrial({
                proposalId,
                outcome: 'rejected',
                measuredDelta: { latencyMsPerCall: 0.3 },
                rootCause: 'no measurable delta',
                now,
            });
            const inputs = await reader(proposalId);
            expect(inputs?.negativeTrials.length).toBeGreaterThan(0);
            const binding = bindImprovementLineage({
                proposalId,
                measurementContext: measurementContext(),
                targets: [TARGET],
                resolved,
                // A rejected trial has already moved the proposal to a terminal status.
                inputs,
            });
            expect(binding.reasonCode).toBe('proposal-not-bindable');
        });
    });
});

/**
 * Entry-level + installed-layout evidence: the builtin's own `prepare` operation runs against a
 * BUNDLED config tree (the shape a published package carries) with the injected reader, so the
 * lineage seam is exercised through the production action rather than the library API alone.
 */
describe('builtin prepare under an installed config layout (task 1537)', () => {
    test('the registered action binds a real queued proposal through the evolution database', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const root = createProject();
        try {
            await applyCliMigrations(adapter);
            const service = new EvolutionService({
                proposals: new EvolutionProposalDao(adapter),
                trials: new EvolutionTrialDao(adapter),
            });
            const ingested = await service.ingestProposals(
                [
                    {
                        source: 'history-anatomy',
                        findingKey: 'latency:hot-path',
                        targetSurface: 'workflow',
                        targetPath: TARGET,
                        autonomyTier: 1,
                        hypothesis: 'fold the loop once',
                        expectedDelta: { latencyMsPerCall: -0.2 },
                        evidenceRef: 'docs/report/2026-12-04-history-anatomy.md',
                    },
                ],
                { now: new Date('2026-12-04T00:00:00.000Z') },
            );
            const proposalId = ingested.inserted[0]?.id as string;
            // The product path: builtins open the evolution service lazily from `evolution.getDb`.
            const host = new WorkflowEngineHost();
            registerSpurBuiltins(host, {
                agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
                ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
                hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
                improvement: improvementConfig(),
                improvementAssetsRoot: BUNDLED_ASSETS_ROOT,
                evolution: { getDb: async () => adapter, maxWallClockMsPerCycle: () => 60_000 },
            });
            const prepare = (runId: string, id: string) =>
                host.runAction(
                    'measured-improvement',
                    {
                        operation: 'prepare',
                        preparationRequest: JSON.stringify({
                            mode: 'profile',
                            profileId: PROFILE_ID,
                            targetPaths: [TARGET],
                            lineage: { proposalId: id, measurementContext: measurementContext() },
                        }),
                    },
                    { runId, stateOrNodeId: 'prepare', workdir: root, vars: {}, env: {} },
                );
            const bound = await prepare('builtin-lineage', proposalId);
            expect((bound as { data?: { status?: string } }).data?.status).toBe('ready');
            const sealed = JSON.parse(
                readFileSync(
                    join(root, '.spur', 'run', 'builtin-lineage-improvement-preparation', 'lineage.json'),
                    'utf8',
                ),
            ) as { proposal: { id: string; status: string } };
            expect(sealed.proposal).toMatchObject({ id: proposalId, status: 'queued' });
            const unknown = await prepare('builtin-lineage-unknown', 'no-such-proposal');
            expect((unknown as { data?: { status?: string } }).data?.status).not.toBe('ready');
            expect(JSON.stringify(unknown)).toContain('unknown-proposal');
        } finally {
            rmSync(root, { recursive: true, force: true });
            adapter.close();
        }
    });

    test('seals lineage and memory from the action with bundled assets', async () => {
        const packageRoot = mkdtempSync(join(TMP_ROOT, 'lineage-installed-'));
        const root = createProject();
        try {
            await bundleConfig(join(packageRoot, 'config'), { sourceRoot: REPO_ROOT });
            const runner = new MeasuredImprovementActionRunner(new NodeProcessExecutor(), createNodeFileSystem(root), {
                assetsRoot: join(packageRoot, 'config'),
                improvement: improvementConfig(),
                lineageReader: async () => lineageInputs(),
            });
            const result = await runner.execute(
                {
                    operation: 'prepare',
                    preparationRequest: JSON.stringify({
                        mode: 'profile',
                        profileId: PROFILE_ID,
                        targetPaths: [TARGET],
                        lineage: { proposalId: 'prop-1', measurementContext: measurementContext() },
                    }),
                },
                {
                    runId: 'installed-lineage',
                    stateOrNodeId: 'prepare',
                    workdir: root,
                    vars: {},
                    env: {},
                },
            );
            expect(result.ok).toBe(true);
            const data = (result as { data?: { status?: string } }).data;
            expect(data?.status).toBe('ready');
            const artifactRoot = join(root, '.spur', 'run', 'installed-lineage-improvement-preparation');
            const sealed = JSON.parse(readFileSync(join(artifactRoot, 'lineage.json'), 'utf8')) as {
                proposal: { id: string };
                comparisonKey: string;
            };
            expect(sealed.proposal.id).toBe('prop-1');
            expect(sealed.comparisonKey).toMatch(/^[0-9a-f]{64}$/);
            const memory = JSON.parse(readFileSync(join(artifactRoot, 'memory.json'), 'utf8')) as {
                compatible: unknown[];
                advisory: unknown[];
                limit: number;
            };
            expect(memory.limit).toBe(200);
            expect(memory.compatible).toEqual([]);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(packageRoot, { recursive: true, force: true });
        }
    });
});

/**
 * Read-only proof (R3): the reader is handed a service whose every WRITE path throws. Binding must
 * still succeed, so preparation/candidate acceptance cannot have touched proposal or trial state.
 */
test('binding never writes proposal or trial state', async () => {
    const writes: string[] = [];
    const service = {
        listProposals: async () => [
            {
                id: 'prop-1',
                finding_key: 'hot-path-fold',
                target_surface: 'code',
                target_path: TARGET,
                autonomy_tier: 1,
                hypothesis: 'fold the loop once',
                status: 'queued',
                cooldown_until: null,
                updated_at: '2026-12-04T00:00:00.000Z',
            },
        ],
        lookupMemory: async () => ({ positiveTrials: [], negativeTrials: [], cooldownActive: false }),
        ingestProposals: async () => {
            writes.push('ingestProposals');
            throw new Error('write attempted');
        },
        recordTrial: async () => {
            writes.push('recordTrial');
            throw new Error('write attempted');
        },
        updateProposalStatus: async () => {
            writes.push('updateProposalStatus');
            throw new Error('write attempted');
        },
    };
    const reader = createEvolutionLineageReader(service);
    const inputs = await reader('prop-1');
    const binding = bindImprovementLineage({
        proposalId: 'prop-1',
        measurementContext: measurementContext(),
        targets: [TARGET],
        resolved,
        inputs,
    });
    expect(binding.status).toBe('ready');
    expect(writes).toEqual([]);
});
