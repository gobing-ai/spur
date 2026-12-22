import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse } from 'yaml';
import { bundleConfig } from '../../src/builder/bundle-config';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';
import { type ImprovementProfileDefinition, loadImprovementCatalog } from '../../src/workflow/improvement/contract';
import { type ImprovementProfileRequest, prepareImprovement } from '../../src/workflow/improvement/prepare';

/**
 * Task 1535 (feature I65) — code-peak-rss profile execution, failure cases first (design §4.1).
 *
 * What this suite proves, and what it does not:
 * - The bundled descriptor and the bundled `.mjs` adapter are the shipped artifacts: every run below
 *   prepares through task 1531's application API against the repository `config/` tree and executes
 *   the materialized contract through the EXISTING measured-improvement engine.
 * - Peak RSS is a real `resourceUsage().maxRSS` of real fresh child processes. No sample, median or
 *   spread value is mocked or hard-coded, and no claim is made about a workload other than these
 *   controlled single-process fixtures.
 * - Correctness, control sensitivity and noise refusal are exercised on their failing side; a wrong
 *   candidate keeps its real measured score instead of a fabricated zero, and an unmeasurable one
 *   yields no score at all.
 * - Trust limit (declared, §4.1): the adapter cannot sandbox arbitrary code. The metric is
 *   parent-read and therefore not forgeable; the correctness envelope is worker-attested.
 */

/** Repo root: packages/app/tests/workflow -> repo. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** POSIX `/tmp` keeps Bun startup cheap; Windows keeps the OS temp dir. */
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
const BUNDLED_ASSETS_ROOT = join(REPO_ROOT, 'config');
const ADAPTER_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'evaluators', 'code-peak-rss.mjs');
const WORKFLOW_PATH = join(BUNDLED_ASSETS_ROOT, 'workflows', 'measured-improvement.yaml');
const PROFILE_ID = 'code-peak-rss';

setDefaultTimeout(180_000);

const TARGET = 'src/workload.mjs';
const TUNING_CASES = 'cases/rss.tuning.json';
const FINAL_CASES = 'cases/rss.final.json';
const CONTROL_LOW = 'src/control-low.mjs';
const CONTROL_HIGH = 'src/control-high.mjs';
const CONTROL_WRONG = 'src/control-wrong.mjs';

/** A ~32 MB allocation is far above the runtime's own start-up footprint noise. */
const BASELINE_ELEMENTS = 4_000_000;
/** A regression allocates three times the baseline, so the sign of the delta survives host noise. */
const HEAVY_ELEMENTS = 12_000_000;
/** The high control allocates ~128 MB against the low control's zero, so separation is unambiguous. */
const HIGH_CONTROL_ELEMENTS = 16_000_000;
const MIN_SEPARATION_BYTES = 40_000_000;
/** Absolute byte delta a candidate must clear (§4.1 aggregates in bytes, not as a ratio). */
const FIXTURE_MIN_GAIN_BYTES = 1_000_000;
const FIXTURE_SAMPLES = 3;
const FIXTURE_ITERATIONS = 2;

const allocate = (elements: number): string => `    const scratch = [];
    for (let index = 0; index < ${elements}; index += 1) scratch.push(index);
    const weight = scratch[1000] % 97;`;
const noAllocation = '    const weight = 30;';

const source = (allocation: string, totalExpression = 'total'): string => `export default function summarize(input) {
${allocation}
    let total = 0;
    for (const value of input.values) total += value;
    return { total: ${totalExpression}, weight };
}
`;

/** Baseline: correct answer, ~8 MB of avoidable work. */
const BASELINE_SOURCE = source(allocate(BASELINE_ELEMENTS));
/** Winner: identical answer, no allocation. */
const WINNER_SOURCE = source(noAllocation);
/** Regression: allocates twice the baseline. */
const HEAVY_SOURCE = source(allocate(HEAVY_ELEMENTS));
/** Wrong output with a low allocation: hard correctness must fail while the score stays real. */
const WRONG_SOURCE = source(noAllocation, 'total + 1');
/** A module that cannot even load: a crash is a failure, never an improvement. */
const CRASH_SOURCE = "throw new Error('fixture crash');\n";
/** Allocates only in the first sample's process: identical real peaks would make a noise test pass or fail by luck. */
const NOISY_SOURCE = `import { existsSync, writeFileSync } from 'node:fs';
const marker = new URL('./noisy.marker', import.meta.url);
const elements = existsSync(marker) ? 1001 : ${HIGH_CONTROL_ELEMENTS};
writeFileSync(marker, '');
${source(allocate(HIGH_CONTROL_ELEMENTS).replace(String(HIGH_CONTROL_ELEMENTS), 'elements'))}`;
const CONTROL_LOW_SOURCE = source(noAllocation);
const CONTROL_HIGH_SOURCE = source(allocate(HIGH_CONTROL_ELEMENTS));
const CONTROL_WRONG_SOURCE = source(noAllocation, 'total - 1');

const TUNING_CASES_DOCUMENT = [
    { id: 'small', input: { values: [1, 2, 3] }, expected: { total: 6, weight: 30 } },
    {
        id: 'range',
        input: { values: Array.from({ length: 64 }, (_, index) => index) },
        expected: { total: 2016, weight: 30 },
    },
];
const FINAL_CASES_DOCUMENT = [
    { id: 'final-only', input: { values: [10, 20, 30, 40] }, expected: { total: 100, weight: 30 } },
];

interface Project {
    root: string;
}

function writeFile(root: string, path: string, text: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, 'utf8');
}

function createProject(name: string): Project {
    const root = mkdtempSync(join(TMP_ROOT, `code-peak-rss-${name}-`));
    writeFile(root, TARGET, BASELINE_SOURCE);
    writeFile(root, CONTROL_LOW, CONTROL_LOW_SOURCE);
    writeFile(root, CONTROL_HIGH, CONTROL_HIGH_SOURCE);
    writeFile(root, CONTROL_WRONG, CONTROL_WRONG_SOURCE);
    writeFile(root, TUNING_CASES, JSON.stringify(TUNING_CASES_DOCUMENT));
    writeFile(root, FINAL_CASES, JSON.stringify(FINAL_CASES_DOCUMENT));
    return { root };
}

function fixtureBindings(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        targetPath: TARGET,
        workloadMode: 'single-process',
        tuningCases: TUNING_CASES,
        finalCases: FINAL_CASES,
        controlPaths: { low: CONTROL_LOW, high: CONTROL_HIGH, wrong: CONTROL_WRONG },
        minControlSeparationBytes: MIN_SEPARATION_BYTES,
        samples: FIXTURE_SAMPLES,
        iterations: FIXTURE_ITERATIONS,
        // A shared host is never calm enough for the shipped 0.25 default on a 40-90 MB measurement;
        // this project declares a wider acceptance tolerance and asserts the shipped default separately.
        maxRelativeSpread: 0.6,
        ...overrides,
    };
}

function defaultTunables(): NonNullable<ImprovementProfileEntry['defaults']> {
    return {
        minGain: FIXTURE_MIN_GAIN_BYTES,
        repetitions: 1,
        maxAttempts: 1,
        maxWallClockMs: 600_000,
        evaluationTimeoutMs: 120_000,
        maxConsecutiveMisses: 1,
    };
}

function improvementConfig(
    bindings: Record<string, unknown> = fixtureBindings(),
    defaults: NonNullable<ImprovementProfileEntry['defaults']> = defaultTunables(),
): ImprovementConfig {
    return { profiles: { [PROFILE_ID]: { version: 1, defaults, bindings } } };
}

function profileRequest(runId: string): ImprovementProfileRequest {
    return { mode: 'profile', runId, profileId: PROFILE_ID, targetPaths: [TARGET] };
}

async function prepare(project: Project, runId: string, config: ImprovementConfig = improvementConfig()) {
    return prepareImprovement(profileRequest(runId), {
        projectRoot: project.root,
        assetsRoot: BUNDLED_ASSETS_ROOT,
        improvement: config,
        fileSystem: createNodeFileSystem(project.root),
    });
}

interface Measurement {
    score: number;
    passed: boolean;
    costUsd: number | null;
}

interface AttemptRecord {
    attempt: number;
    outcome: 'accepted' | 'rejected' | 'interrupted' | 'blocked';
    reason: string;
    measurement: Measurement | null;
}

interface ImprovementRunReceipt {
    status: string;
    calibration: string;
    baseline: Measurement;
    attempts: AttemptRecord[];
    finalValidation: { verdict: 'pending' | 'pass' | 'fail'; baseline: Measurement | null; winner: Measurement | null };
}

function readRunReceipt(root: string, runId: string): ImprovementRunReceipt {
    return JSON.parse(
        readFileSync(join(root, '.spur', 'run', `${runId}-measured-improvement`, 'state.json'), 'utf8'),
    ) as ImprovementRunReceipt;
}

const workflowDefinition = parse(readFileSync(WORKFLOW_PATH, 'utf8')) as StateMachineWorkflowDef;

interface ExperimentOptions {
    project: Project;
    runId: string;
    contractPath: string;
    negative: string;
    candidates: string[];
}

/**
 * Run the bundled measured-improvement workflow with real evaluator processes.
 *
 * Only the two `agent.run` edit steps are stubbed (agent edit quality is not this scenario's
 * subject); the measured-improvement builtin, the shell guard, the process executor and the bundled
 * adapter are the production implementations.
 */
async function runExperiment(
    options: ExperimentOptions,
): Promise<{ finalState: string | undefined; state: ImprovementRunReceipt }> {
    const host = createDefaultWorkflowEngineHost();
    const executor = new NodeProcessExecutor();
    host.registerAction(new MeasuredImprovementActionRunner(executor), 'builtin');
    host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
    let edits = 0;
    host.registerAction(
        {
            kind: 'agent.run',
            async execute(actionOptions, context) {
                const negative = context.stateOrNodeId === 'negative-control';
                const snapshotDir = String(negative ? context.vars.__negativeDir : context.vars.__candidateDir);
                const written = negative
                    ? options.negative
                    : (options.candidates[Math.min(edits, options.candidates.length - 1)] ?? options.negative);
                if (!negative) edits += 1;
                writeFileSync(join(snapshotDir, TARGET), written);
                writeFileSync(String(actionOptions.expectFile), JSON.stringify({ hypothesis: 'fixture variant' }));
                return { ok: true };
            },
        },
        'builtin',
    );
    const result = await new StateMachineDriver({ host, persistence: new MemoryWorkflowPersistenceAdapter() }).run(
        workflowDefinition,
        {
            runId: options.runId,
            workdir: options.project.root,
            vars: { __runId: options.runId, contractPath: options.contractPath },
        },
    );
    return { finalState: result.finalState, state: readRunReceipt(options.project.root, options.runId) };
}

/** Invoke the bundled adapter exactly as the engine does: `bun <adapter> <bindings> <cases>`, cwd = candidate. */
function runAdapter(project: Project, bindings: Record<string, unknown>, casesPath: string) {
    writeFileSync(join(project.root, 'bindings.adapter.json'), JSON.stringify(bindings));
    const result = Bun.spawnSync({
        cmd: [process.execPath, ADAPTER_PATH, 'bindings.adapter.json', casesPath],
        cwd: project.root,
    });
    return {
        exitCode: result.exitCode ?? 1,
        envelope: JSON.parse(result.stdout.toString().trim()) as Record<string, unknown>,
        stderr: result.stderr.toString(),
    };
}

describe('code-peak-rss profile (task 1535)', () => {
    test('ships a bundled descriptor whose unit, metric and worker semantics match the design', async () => {
        const catalog = await loadImprovementCatalog(createNodeFileSystem(BUNDLED_ASSETS_ROOT), BUNDLED_ASSETS_ROOT);
        const descriptor = catalog.get(PROFILE_ID) as ImprovementProfileDefinition | undefined;
        expect(descriptor).toBeDefined();
        expect(descriptor?.kind).toBe('code-peak-rss');
        expect(descriptor?.version).toBe(1);
        expect(descriptor?.unit).toBe('bytes');
        expect(descriptor?.metric).toBe('minimize');
        expect(descriptor?.aggregation).toBe('median');
        expect(descriptor?.evaluatorAsset).toBe('improvement/evaluators/code-peak-rss.mjs');
        expect(descriptor?.defaults.repetitions).toBe(3);
    });

    test('prepares the profile, freezing case and control evidence with the documented binding defaults', async () => {
        const project = createProject('prepare');
        try {
            const prepared = await prepare(project, 'prepare-run');
            expect(prepared.status).toBe('ready');
            expect(prepared.reasonCode).toBe('ready');
            const artifactRoot = join(project.root, '.spur', 'run', 'prepare-run-improvement-preparation');
            const bindings = JSON.parse(readFileSync(join(artifactRoot, 'bindings.json'), 'utf8')) as Record<
                string,
                unknown
            >;
            expect(bindings.samples).toBe(FIXTURE_SAMPLES);
            expect(bindings.iterations).toBe(FIXTURE_ITERATIONS);
            expect(bindings.workloadMode).toBe('single-process');
            expect(bindings.exportName).toBe('default');
            expect(bindings.controlPaths).toEqual({ low: CONTROL_LOW, high: CONTROL_HIGH, wrong: CONTROL_WRONG });
            const resolution = JSON.parse(readFileSync(join(artifactRoot, 'resolution.json'), 'utf8')) as {
                outputFiles: Array<{ name: string }>;
            };
            const names = resolution.outputFiles.map((file) => file.name);
            expect(names).toContain(CONTROL_LOW);
            expect(names).toContain(CONTROL_HIGH);
            expect(names).toContain(CONTROL_WRONG);
            // Preparation performs file/schema checks only: no process was spawned and no score exists.
            expect(readFileSync(join(artifactRoot, 'effective-contract.json'), 'utf8')).toContain(
                '"metric": "minimize"',
            );
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a same-run request that changes only the control policy as artifact drift', async () => {
        const project = createProject('drift');
        try {
            expect((await prepare(project, 'drift-run')).status).toBe('ready');
            const reshaped = await prepare(
                project,
                'drift-run',
                improvementConfig(fixtureBindings({ minControlSeparationBytes: MIN_SEPARATION_BYTES * 2 })),
            );
            expect(reshaped.status).toBe('invalid');
            expect(reshaped.reasonCode).toBe('artifact-drift');
            expect(reshaped.warnings.join(' ')).toContain('use a new run');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses control slots that name identical content', async () => {
        const project = createProject('controls');
        try {
            writeFile(project.root, 'src/control-high-copy.mjs', CONTROL_LOW_SOURCE);
            const result = await prepare(
                project,
                'controls-run',
                improvementConfig(
                    fixtureBindings({
                        controlPaths: { low: CONTROL_LOW, high: 'src/control-high-copy.mjs', wrong: CONTROL_WRONG },
                    }),
                ),
            );
            expect(result.status).toBe('invalid');
            expect(result.reasonCode).toBe('invalid-bindings');
            expect(result.warnings.join(' ')).toContain('different content');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('measures a real byte reduction and accepts it through the existing engine', async () => {
        const project = createProject('winner');
        try {
            const prepared = await prepare(project, 'winner-run');
            expect(prepared.contractPath).toBeDefined();
            const { finalState, state } = await runExperiment({
                project,
                runId: 'winner-run',
                contractPath: String(prepared.contractPath),
                negative: HEAVY_SOURCE,
                candidates: [WINNER_SOURCE],
            });
            expect(state.calibration).toBe('pass');
            expect(state.baseline.passed).toBe(true);
            expect(state.baseline.score).toBeGreaterThan(MIN_SEPARATION_BYTES);
            expect(state.attempts[0]?.outcome).toBe('accepted');
            const accepted = state.attempts[0]?.measurement;
            expect(accepted?.score).toBeLessThan(state.baseline.score - FIXTURE_MIN_GAIN_BYTES);
            expect(finalState).toBe('done');
            expect(state.finalValidation.verdict).toBe('pass');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('keeps the incumbent when a candidate allocates more', async () => {
        const project = createProject('heavy');
        try {
            const prepared = await prepare(project, 'heavy-run');
            const { state } = await runExperiment({
                project,
                runId: 'heavy-run',
                contractPath: String(prepared.contractPath),
                negative: HEAVY_SOURCE,
                candidates: [HEAVY_SOURCE],
            });
            expect(state.attempts[0]?.outcome).toBe('rejected');
            expect(state.attempts[0]?.reason).toBe('candidate did not clear the minimum gain');
            // The incumbent is retained: final validation re-measures the baseline, not the rejected edit.
            const winner = state.finalValidation.winner;
            expect(winner).not.toBeNull();
            expect(Math.abs((winner?.score ?? 0) - state.baseline.score)).toBeLessThan(state.baseline.score * 0.5);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('rejects a wrong-output candidate but keeps its real measured score', async () => {
        const project = createProject('wrong');
        try {
            const prepared = await prepare(project, 'wrong-run');
            const { state } = await runExperiment({
                project,
                runId: 'wrong-run',
                contractPath: String(prepared.contractPath),
                negative: HEAVY_SOURCE,
                candidates: [WRONG_SOURCE],
            });
            expect(state.attempts[0]?.outcome).toBe('rejected');
            expect(state.attempts[0]?.reason).toBe('candidate failed hard correctness');
            const measurement = state.attempts[0]?.measurement;
            expect(measurement?.passed).toBe(false);
            expect(measurement?.score).toBeGreaterThan(0);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('discovers the bundled asset and runs from an installed layout outside the checkout', async () => {
        const packageRoot = mkdtempSync(join(TMP_ROOT, 'code-peak-rss-install-'));
        const project = createProject('installed');
        try {
            // The published package carries the bundled config tree; the checkout's `config/` is not
            // on the resolution path here, so a descriptor/adapter that only works in-repo would fail.
            await bundleConfig(join(packageRoot, 'config'), { sourceRoot: REPO_ROOT });
            const prepared = await prepareImprovement(profileRequest('installed-run'), {
                projectRoot: project.root,
                assetsRoot: join(packageRoot, 'config'),
                improvement: improvementConfig(),
                fileSystem: createNodeFileSystem(project.root),
            });
            expect(prepared.status).toBe('ready');
            const artifactRoot = join(project.root, '.spur', 'run', 'installed-run-improvement-preparation');
            const contract = JSON.parse(readFileSync(join(artifactRoot, 'effective-contract.json'), 'utf8')) as {
                evaluator: { command: string; args: string[] };
            };
            const run = Bun.spawnSync({
                cmd: [contract.evaluator.command, ...contract.evaluator.args],
                cwd: project.root,
            });
            const envelope = JSON.parse(run.stdout.toString().trim()) as { score: number; passed: boolean };
            expect(run.exitCode).toBe(0);
            expect(envelope.passed).toBe(true);
            expect(envelope.score).toBeGreaterThan(MIN_SEPARATION_BYTES);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
            rmSync(packageRoot, { recursive: true, force: true });
        }
    });

    test('refuses a noisy measurement instead of reporting a stable gain', async () => {
        const project = createProject('noisy');
        try {
            writeFile(project.root, 'src/noisy.mjs', NOISY_SOURCE);
            const result = runAdapter(project, fixtureBindings({ targetPath: 'src/noisy.mjs' }), TUNING_CASES);
            expect(result.exitCode).toBe(1);
            expect(result.envelope.error).toBe('unavailable-measurement');
            expect(result.envelope.reason).toBe('relative-spread-exceeded');
            expect(result.envelope.score).toBeUndefined();
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('fails closed when the worker cannot load the candidate', async () => {
        const project = createProject('crash');
        try {
            writeFile(project.root, 'src/crashing.mjs', CRASH_SOURCE);
            const result = runAdapter(project, fixtureBindings({ targetPath: 'src/crashing.mjs' }), TUNING_CASES);
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('worker-failed');
            expect(result.envelope.score).toBeUndefined();
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses calibration when the declared separation is not reproducible', async () => {
        const project = createProject('separation');
        try {
            // The high slot is a distinct file with the LOW allocation: controls are valid files but
            // cannot demonstrate sensitivity, so qualification must stop before any candidate sample.
            writeFile(
                project.root,
                'src/control-high-quiet.mjs',
                `${CONTROL_LOW_SOURCE}// high slot, low allocation\n`,
            );
            const result = runAdapter(
                project,
                fixtureBindings({
                    controlPaths: { low: CONTROL_LOW, high: 'src/control-high-quiet.mjs', wrong: CONTROL_WRONG },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('control-separation-insufficient');
            expect(result.envelope.score).toBeUndefined();
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });
});
