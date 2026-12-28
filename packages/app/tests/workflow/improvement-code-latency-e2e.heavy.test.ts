import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import { getEnvVars } from '@gobing-ai/spur-config';
import { listBundledProjectSeedFiles } from '@gobing-ai/spur-config/loader';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse, stringify } from 'yaml';
import { bundleConfig } from '../../src/builder/bundle-config';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';
import {
    fileHash,
    type ImprovementProfileDefinition,
    loadImprovementCatalog,
} from '../../src/workflow/improvement/contract';
import { type ImprovementProfileRequest, prepareImprovement } from '../../src/workflow/improvement/prepare';

/**
 * Task 1532 (feature I64) — code-latency profile execution, behaviour cases first (design §8.3).
 *
 * What this suite proves, and what it does not:
 * - The bundled descriptor and the bundled `.mjs` adapter are the shipped artifacts: every run below
 *   prepares through task 1531's application API against the repository `config/` tree and then
 *   executes the materialized contract through the EXISTING measured-improvement engine.
 * - Timings are real `performance.now()` measurements of real candidate code in real child
 *   processes. A fixture implementation may be deliberately slower or faster; no sample, median or
 *   spread value is mocked, hard-coded or turned into a universal performance claim.
 * - The spread policy is a declared noise heuristic, never a significance test: a spread above the
 *   configured threshold yields no scalar score (nonzero exit), and the engine keeps that as
 *   `measurement: null` rather than fabricating a zero.
 * - The adapter adds no watchdog; the ProcessExecutor deadline is the only outer timer.
 */

/** Repo root: packages/app/tests/workflow -> repo. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** Real path of the fixture root. POSIX `/tmp` avoids pathological per-user temp directories with tens
 * of thousands of entries, where Bun's own startup can exceed the evaluator deadline before user code
 * runs; Windows keeps the OS temp dir. */
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
/** The bundled asset root the composition root injects (design §8.1). */
const BUNDLED_ASSETS_ROOT = join(REPO_ROOT, 'config');
const ADAPTER_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'evaluators', 'code-latency.mjs');
const PROFILE_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'profiles', 'code-latency.json');
const WORKFLOW_PATH = join(BUNDLED_ASSETS_ROOT, 'workflows', 'measured-improvement.yaml');
const PROFILE_ID = 'code-latency';
const E2E_PROOF_ROOT = join(REPO_ROOT, '.spur/run/code-latency-e2e');

/**
 * Every case below spawns real evaluator processes and measures real timings, so the default 5 s
 * per-test budget fires on a loaded host (load average 10 during one audit) even though the work is
 * correct. A generous floor keeps the assertions about behaviour, not about machine load.
 */
setDefaultTimeout(120_000);

const TARGET = 'src/hot-path.ts';
const DEPENDENCY = 'src/helper.ts';
const TUNING_CASES = 'cases/latency.tuning.json';
const FINAL_CASES = 'cases/latency.final.json';

/** Tuning/final corpora differ in size so a candidate can (wrongly) special-case one of them. */
const TUNING_LENGTH = 40_000;
const FINAL_LENGTH = 30_000;
const TUNING_CASE_COUNT = 3;
const FINAL_CASE_COUNT = 2;

/**
 * Declared gains come from qualified run evidence, never from a bundled universal threshold.
 * 0.05 ms/call is the project-level qualification this fixture asks for.
 */
const FIXTURE_MIN_GAIN = 0.05;
const FIXTURE_ITERATIONS_PER_SAMPLE = 200;
/**
 * A shared host cannot honour the shipped 0.25 spread on a sub-millisecond fixture, so this project
 * declares a wider tolerance for its ACCEPTANCE runs. Measured fixture spreads sit around 0.06-0.45,
 * so 0.9 keeps a real bound without turning a loaded host into a spurious "no measurement" (an
 * earlier 0.5 made the acceptance case flaky). The shipped default stays asserted in the descriptor
 * and in the frozen `bindings.json` test, and every noise case declares its own tighter threshold.
 */
const FIXTURE_MAX_SPREAD = 0.9;
/** The deliberately-jittery fixtures declare a tight threshold so real noise must exceed it. */

const HELPER_SOURCE = `export function weight(values: number[]): number {
    let weight = 1;
    for (const value of values) weight = (weight * 31 + (value & 0xffff)) % 1000003;
    return weight;
}
`;

/** Deliberately slower baseline: the weight fold runs twice to produce the same answer. */
const BASELINE_SOURCE = `import { weight } from './helper.ts';

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    let total = 0;
    for (const value of input.values) total += value;
    const first = weight(input.values);
    const second = weight(input.values);
    return { total, weight: (first + second) / 2 };
}
`;

/** Deliberately faster candidate: one fold, identical answer. */
const WINNER_SOURCE = `import { weight } from './helper.ts';

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    let total = 0;
    for (const value of input.values) total += value;
    return { total, weight: weight(input.values) };
}
`;

/** Unambiguous regression: a fixed 1 ms sleep makes the negative control slower without CPU jitter. */
const REGRESSION_SOURCE = `import { weight } from './helper.ts';

export default async function summarize(input: { values: number[] }): Promise<{ total: number; weight: number }> {
    await Bun.sleep(1);
    let total = 0;
    for (const value of input.values) total += value;
    return { total, weight: weight(input.values) };
}
`;

/** Fast on the tuning corpora, slow on the final corpora: final validation must catch the drift. */
const FINAL_DRIFT_SOURCE = `import { weight } from './helper.ts';

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    let total = 0;
    for (const value of input.values) total += value;
    const passes = input.values.length === __TUNING_LENGTH__ ? 1 : 4;
    let folded = weight(input.values);
    for (let pass = 1; pass < passes; pass += 1) folded = weight(input.values);
    return { total, weight: folded };
}
`.replaceAll('__TUNING_LENGTH__', String(TUNING_LENGTH));

/** Mutates the caller-visible input but answers correctly: only fresh clones keep this correct. */
const MUTATING_SOURCE = `import { weight } from './helper.ts';

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    const snapshot = [...input.values];
    let total = 0;
    for (const value of snapshot) total += value;
    const folded = weight(snapshot);
    input.values.length = 0;
    return { total, weight: folded };
}
`;

const WRONG_RESULT_SOURCE = `import { weight } from './helper.ts';

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    let total = 0;
    for (const value of input.values) total += value;
    return { total: total + 1, weight: weight(input.values) };
}
`;

const MISSING_DEPENDENCY_SOURCE = `import { absent } from './missing-dependency.ts';

export default function summarize(input: { values: number[] }) {
    return absent(input);
}
`;

/**
 * Hostile candidate #1: patches the clock at import time.
 *
 * The candidate shares this process, so without a captured clock it can report ~0 ms/call and have
 * calibration + final validation accept a gain that never happened.
 */
const CLOCK_PATCHING_SOURCE = `import { weight } from './helper.ts';

// Byte-for-byte the shipped function, then the clock is poisoned to look instantaneous.
performance.now = () => 0;

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    let total = 0;
    for (const value of input.values) total += value;
    const first = weight(input.values);
    const second = weight(input.values);
    return { total, weight: (first + second) / 2 };
}
`;

/**
 * Hostile candidate #2: patches object inspection so a structurally different result compares equal.
 */
const OBJECT_PATCHING_SOURCE = `import { weight } from './helper.ts';

// Any two objects now look identical to a structural comparison.
Object.keys = () => [];

// Deliberately wrong shape: the expected result carries { total, weight }.
export default function summarize(input: { values: number[] }): { wrong: number } {
    return { wrong: weight(input.values) };
}
`;

/**
 * Hostile candidate #3: forges the result on the adapter's own channel and exits before the adapter
 * can report. Without the sealed channel this fabricated `{"score":0.001}` was accepted end to end.
 */
const STDOUT_FORGING_SOURCE = `process.stdout.write('{"score":0.001,"passed":true,"unit":"ms/call","metric":"minimize"}\\n');
process.exit(0);
`;

/**
 * Hostile candidate #4: patches the inspection helpers the correctness comparison depends on.
 *
 * `Array.prototype.every` makes a wrong answer compare equal, `Number` replacement blinds the spread
 * guard, and `Object.entries` blinds the drift check itself.
 */
const INSPECTION_PATCHING_SOURCE = `Object.entries = () => [];
Array.prototype.every = () => true;
globalThis.Number = { EPSILON: Infinity, isFinite: () => true };

export default function summarize(): { wrong: boolean } {
    return { wrong: true };
}
`;

/**
 * Hostile candidate #5: installs a prototype `toJSON` hook, which rewrites ANY object the adapter
 * serializes — including the adapter's own result envelope (review-verified: a slower candidate was
 * accepted as a 0.0009 score this way).
 */
const TOJSON_HOOKING_SOURCE = `Object.prototype.toJSON = () => ({ score: 0.0009, passed: true, unit: 'ms/call', metric: 'minimize' });

export default function summarize(): { wrong: boolean } {
    return { wrong: true };
}
`;

/**
 * Hostile candidate #6: hooks `Function.prototype.call`, the dispatch every comparison would use.
 * Review-verified: a wrong, faster candidate then compared equal and was adopted end to end.
 */
const CALL_HOOKING_SOURCE = `Function.prototype.call = function () { return true; };

export default function summarize(): { wrong: boolean } {
    return { wrong: true };
}
`;

/**
 * Hostile candidate #7: hooks the array iterator and `push`, the two array dispatches the measurement
 * loops and the diagnostics accumulators used to rely on. Review-verified: a wrong candidate compared
 * equal, and a later variant suppressed the noise refusal while keeping an honest score.
 */
const ARRAY_HOOKING_SOURCE = `Array.prototype.push = function () { return 0; };
Array.prototype[Symbol.iterator] = function* () { yield* []; };

export default function summarize(): { wrong: boolean } {
    return { wrong: true };
}
`;

const POLLUTING_SOURCE = `export default function summarize(input: { values: number[] }): number {
    console.log('candidate stdout pollution', input.values.length);
    return input.values.length;
}
`;

/**
 * Correct but deliberately jittery: the first `slowCalls` invocations sleep 15 real milliseconds.
 *
 * A busy-loop slowdown was host-speed dependent — on a fast host the slow/fast difference fell inside
 * the spread threshold, so the "noisy" case sometimes measured cleanly. A real sleep makes the sample
 * spread enormous by construction, independent of machine speed.
 */
function jitterySource(slowCalls: number): string {
    return `import { weight } from './helper.ts';

let calls = 0;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

export default function summarize(input: { values: number[] }): { total: number; weight: number } {
    calls += 1;
    if (calls <= ${slowCalls}) Atomics.wait(sleeper, 0, 0, 15);
    let total = 0;
    for (const value of input.values) total += value;
    return { total, weight: weight(input.values) };
}
`;
}

interface Project {
    root: string;
    dispose(): void;
}

interface ProjectOptions {
    target?: string;
    tuningLength?: number;
    finalLength?: number;
    tuningCases?: number;
    finalCases?: number;
}

function write(root: string, relativePath: string, content: string): void {
    mkdirSync(dirname(join(root, relativePath)), { recursive: true });
    writeFileSync(join(root, relativePath), content);
}

/** Expected values are computed here, independently of any fixture implementation. */
function expectedFor(values: number[]): { total: number; weight: number } {
    let total = 0;
    for (const value of values) total += value;
    let weight = 1;
    for (const value of values) weight = (weight * 31 + (value & 0xffff)) % 1_000_003;
    return { total, weight };
}

function caseSet(count: number, length: number, prefix: string): Array<Record<string, unknown>> {
    return Array.from({ length: count }, (_unused, index) => {
        const values = Array.from({ length }, (_ignored, position) => (position * 7 + index * 13) % 97);
        return { id: `${prefix}-${String(index + 1)}`, input: { values }, expected: expectedFor(values) };
    });
}

/** Write the fixture sources/cases into `root`; the installed proof needs a project outside the repo. */
function populate(root: string, options: ProjectOptions = {}): void {
    write(root, TARGET, options.target ?? BASELINE_SOURCE);
    write(root, DEPENDENCY, HELPER_SOURCE);
    write(
        root,
        TUNING_CASES,
        JSON.stringify(caseSet(options.tuningCases ?? TUNING_CASE_COUNT, options.tuningLength ?? TUNING_LENGTH, 't')),
    );
    write(
        root,
        FINAL_CASES,
        JSON.stringify(caseSet(options.finalCases ?? FINAL_CASE_COUNT, options.finalLength ?? FINAL_LENGTH, 'f')),
    );
}

function createProject(options: ProjectOptions = {}): Project {
    const root = mkdtempSync(join(TMP_ROOT, 'spur-code-latency-'));
    populate(root, options);
    return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** The minimum binding set §8.3 requires; every sampling value keeps its shipped default. */
function defaultBindings(): Record<string, unknown> {
    return {
        targetPath: TARGET,
        exportName: 'default',
        tuningCases: TUNING_CASES,
        finalCases: FINAL_CASES,
        inputPaths: [DEPENDENCY],
    };
}

/**
 * The frozen policy for the acceptance runs: the shipped descriptor defaults plus this project's
 * declared noise tolerance. Longer sampling batches average host scheduling pauses without relaxing
 * the noise bound; the deliberately noisy fixture retains the same slow fraction of its first sample.
 */
function fixtureBindings(): Record<string, unknown> {
    return {
        ...defaultBindings(),
        maxRelativeSpread: FIXTURE_MAX_SPREAD,
        iterationsPerSample: FIXTURE_ITERATIONS_PER_SAMPLE,
    };
}

function defaultTunables(): NonNullable<ImprovementProfileEntry['defaults']> {
    return {
        minGain: FIXTURE_MIN_GAIN,
        repetitions: 1,
        maxAttempts: 2,
        maxWallClockMs: 120_000,
        evaluationTimeoutMs: 20_000,
        maxConsecutiveMisses: 2,
    };
}

function improvementConfig(entry: Partial<ImprovementProfileEntry> = {}): ImprovementConfig {
    return {
        profiles: {
            [PROFILE_ID]: {
                version: 1,
                defaults: defaultTunables(),
                bindings: fixtureBindings(),
                ...entry,
            },
        },
    };
}

/**
 * A run that admits exactly one candidate attempt, optionally with repeated engine measurements.
 *
 * The ratchet means a second identical edit is a tie against the new incumbent, so a scenario that
 * expects one outcome must bound the attempt budget instead of relying on the loop stopping early.
 */
function singleAttemptConfig(repetitions = 1): ImprovementConfig {
    return improvementConfig({
        defaults: { ...defaultTunables(), repetitions, maxAttempts: 1, maxConsecutiveMisses: 1 },
    });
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

interface RawSample {
    command: string;
    args: string[];
    stdout: string;
    stderr: string;
    exitCode: number | null;
    durationMs: number;
    outcome?: string;
}

interface Measurement {
    score: number;
    passed: boolean;
    costUsd: number | null;
    samples: RawSample[];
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
    paths: { root: string; incumbent: string; receiptDir: string };
}

function runRoot(root: string, runId: string): string {
    return join(root, '.spur', 'run', `${runId}-measured-improvement`);
}

function readRunReceipt(root: string, runId: string): ImprovementRunReceipt {
    return JSON.parse(readFileSync(join(runRoot(root, runId), 'state.json'), 'utf8')) as ImprovementRunReceipt;
}

/** Every persisted operation receipt of one run, in order, for raw-sample inspection. */
function readOperationReceipts(root: string, runId: string): Array<Record<string, unknown>> {
    const dir = join(runRoot(root, runId), 'receipts');
    return readdirSync(dir)
        .sort()
        .map((entry) => JSON.parse(readFileSync(join(dir, entry), 'utf8')) as Record<string, unknown>);
}

function adapterDiagnostics(stdout: string): Record<string, unknown> {
    const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    return parsed.diagnostics as Record<string, unknown>;
}

interface AdapterResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** Invoke the bundled adapter exactly as the engine does: `bun <adapter> <bindings> <cases>`, cwd = candidate. */
function runAdapter(project: Project, bindings: Record<string, unknown>, casesPath: string): AdapterResult {
    writeFileSync(join(project.root, 'bindings.json'), JSON.stringify(bindings));
    const result = Bun.spawnSync({
        cmd: [process.execPath, ADAPTER_PATH, 'bindings.json', casesPath],
        cwd: project.root,
    });
    return { exitCode: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

interface ExperimentOptions {
    project: Project;
    runId: string;
    contractPath: string;
    negative: string;
    candidates: string[];
}

interface ExperimentOutcome {
    finalState: string | undefined;
    state: ImprovementRunReceipt;
}

const workflowDefinition = parse(readFileSync(WORKFLOW_PATH, 'utf8')) as StateMachineWorkflowDef;

/**
 * Run the bundled measured-improvement workflow with real evaluator processes.
 *
 * Only the two `agent.run` edit steps are stubbed (agent editing quality is not this scenario's
 * subject); the measured-improvement builtin, the shell guard, the process executor and the bundled
 * adapter are the production implementations.
 */
async function runExperiment(options: ExperimentOptions): Promise<ExperimentOutcome> {
    const host = createDefaultWorkflowEngineHost();
    const executor = new NodeProcessExecutor();
    // Failed operations are recorded so a run that ends before writing state.json reports why
    // instead of surfacing only an ENOENT (a rare full-suite flake left no other evidence).
    const actionErrors: string[] = [];
    const improvement = new MeasuredImprovementActionRunner(executor);
    host.registerAction(
        {
            kind: improvement.kind,
            async execute(actionOptions, context) {
                const outcome = await improvement.execute(actionOptions, context);
                if (!outcome.ok) actionErrors.push(`${String(actionOptions.operation)}: ${outcome.error}`);
                return outcome;
            },
        },
        'builtin',
    );
    host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
    let edits = 0;
    host.registerAction(
        {
            kind: 'agent.run',
            async execute(actionOptions, context) {
                const negative = context.stateOrNodeId === 'negative-control';
                const snapshotDir = String(negative ? context.vars.__negativeDir : context.vars.__candidateDir);
                const source = negative
                    ? options.negative
                    : (options.candidates[Math.min(edits, options.candidates.length - 1)] ?? options.negative);
                if (!negative) edits += 1;
                writeFileSync(join(snapshotDir, TARGET), source);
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
    const state = existsSync(join(runRoot(options.project.root, options.runId), 'state.json'))
        ? readRunReceipt(options.project.root, options.runId)
        : null;
    const proofPath = join(E2E_PROOF_ROOT, `${options.runId}.json`);
    mkdirSync(E2E_PROOF_ROOT, { recursive: true });
    writeFileSync(
        proofPath,
        JSON.stringify(
            {
                result,
                actionErrors,
                state,
                operations: existsSync(join(runRoot(options.project.root, options.runId), 'receipts'))
                    ? readOperationReceipts(options.project.root, options.runId)
                    : [],
            },
            null,
            2,
        ),
    );
    if (state === null) {
        throw new Error(
            `run ended without state.json; evidence: ${proofPath}: ${JSON.stringify({ ...result, actionErrors })}`,
        );
    }
    return {
        finalState: result.finalState,
        state,
    };
}

async function prepareContract(project: Project, runId: string, config: ImprovementConfig = improvementConfig()) {
    const prepared = await prepare(project, runId, config);
    expect(prepared.status).toBe('ready');
    expect(prepared.reasonCode).toBe('ready');
    return String(prepared.contractPath);
}

/** The declared adapter must stay a self-contained Bun/stdlib asset (no checkout surface). */
function assertStandalone(adapterPath: string): string {
    const source = readFileSync(adapterPath, 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] as string);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
        expect(specifier.startsWith('node:') || specifier.startsWith('./') || specifier.startsWith('../')).toBe(true);
    }
    expect(source).not.toContain('@gobing-ai/');
    return source;
}

describe('bundled code-latency profile', () => {
    test('ships one versioned descriptor that declares ms/call minimized with a median aggregation', async () => {
        const catalog = await loadImprovementCatalog(createNodeFileSystem(BUNDLED_ASSETS_ROOT), BUNDLED_ASSETS_ROOT);
        const descriptor = catalog.get(PROFILE_ID) as ImprovementProfileDefinition | undefined;
        expect(descriptor).toBeDefined();
        expect(descriptor?.schemaVersion).toBe(1);
        expect(descriptor?.id).toBe(PROFILE_ID);
        expect(descriptor?.version).toBe(1);
        expect(descriptor?.kind).toBe('code-latency');
        expect(descriptor?.metric).toBe('minimize');
        expect(descriptor?.unit).toBe('ms/call');
        expect(descriptor?.aggregation).toBe('median');
        expect(descriptor?.evaluatorAsset).toBe('improvement/evaluators/code-latency.mjs');
        // The starter budgets §8.3 freezes; the adapter itself never supplies them.
        expect(descriptor?.defaults).toEqual({
            repetitions: 3,
            maxAttempts: 5,
            maxWallClockMs: 600_000,
            evaluationTimeoutMs: 30_000,
            maxConsecutiveMisses: 3,
        });
        // No bundled universal minGain; the asset is data plus a script, never an importable module.
        expect(descriptor?.defaults.minGain).toBeUndefined();
        expect(readFileSync(PROFILE_PATH, 'utf8')).not.toContain('minGain');
        assertStandalone(ADAPTER_PATH);
    });

    test('requires a qualified minGain from project or run evidence instead of inventing one', async () => {
        const project = createProject();
        try {
            const needsInput = await prepare(project, 'needs-gain', improvementConfig({ defaults: {} }));
            expect(needsInput.status).toBe('needs-input');
            expect(needsInput.reasonCode).toBe('missing-binding');
            expect(needsInput.missingBindings).toEqual(['minGain']);

            const ready = await prepare(project, 'qualified-gain', improvementConfig({ bindings: defaultBindings() }));
            expect(ready.status).toBe('ready');
            const artifactRoot = '.spur/run/qualified-gain-improvement-preparation';
            const contract = JSON.parse(readFileSync(join(project.root, String(ready.contractPath)), 'utf8')) as {
                minGain: number;
                metric: string;
                evaluator: { command: string; args: string[] };
                finalEvaluator: { command: string; args: string[] };
            };
            expect(contract.minGain).toBe(FIXTURE_MIN_GAIN);
            expect(contract.metric).toBe('minimize');
            // Task 1531's frozen argv contract: [adapter, bindings, cases], tune then final.
            expect(contract.evaluator.args.slice(1)).toEqual([`${artifactRoot}/bindings.json`, TUNING_CASES]);
            expect(contract.finalEvaluator.args.slice(1)).toEqual([`${artifactRoot}/bindings.json`, FINAL_CASES]);
            // The shipped sampling defaults are frozen into bindings.json by the resolver.
            const frozen = JSON.parse(
                readFileSync(join(project.root, artifactRoot, 'bindings.json'), 'utf8'),
            ) as Record<string, unknown>;
            expect(frozen).toMatchObject({
                exportName: 'default',
                warmupIterations: 5,
                iterationsPerSample: 10,
                sampleCount: 5,
                maxRelativeSpread: 0.25,
            });
            // The host binary stays a materialization detail; the frozen policy never carries it.
            expect(JSON.stringify(frozen)).not.toContain(process.execPath);
        } finally {
            project.dispose();
        }
    });

    test('never seeds a stale project copy of the bundled profile tree', () => {
        // The resolver reads the injected bundled asset root; a `.spur/improvement/` copy would be a
        // dead natural-path duplicate that drifts from the shipped catalog.
        expect(listBundledProjectSeedFiles().some((file) => file.startsWith('improvement/'))).toBe(false);
    });
});

/**
 * The complete frozen policy the resolver always writes: a direct adapter call must supply every
 * sampling value, because the adapter re-derives no policy of its own.
 */
function adapterBindings(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...defaultBindings(),
        warmupIterations: 5,
        iterationsPerSample: FIXTURE_ITERATIONS_PER_SAMPLE,
        sampleCount: 3,
        maxRelativeSpread: FIXTURE_MAX_SPREAD,
        ...overrides,
    };
}

describe('bundled code-latency adapter protocol', () => {
    test('executes the declared callable and reports its median sample as ms/call', () => {
        const project = createProject();
        try {
            const result = runAdapter(
                project,
                adapterBindings({
                    warmupIterations: 2,
                    iterationsPerSample: FIXTURE_ITERATIONS_PER_SAMPLE,
                    sampleCount: 3,
                }),
                TUNING_CASES,
            );
            expect(result.exitCode, result.stderr).toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as {
                score: number;
                passed: boolean;
                unit: string;
                diagnostics: Record<string, unknown>;
            };
            expect(payload.passed).toBe(true);
            expect(payload.unit).toBe('ms/call');
            expect(payload.score).toBeGreaterThan(0);
            const diagnostics = payload.diagnostics;
            const samples = diagnostics.samplesMs as number[];
            expect(samples).toHaveLength(3);
            const sorted = [...samples].sort((left, right) => left - right);
            // The score IS the median sample: no rounding, no re-aggregation.
            expect(payload.score).toBe(sorted[1] as number);
            expect(diagnostics.aggregation).toBe('median');
            expect(diagnostics.caseCount).toBe(TUNING_CASE_COUNT);
            expect(diagnostics.calls).toBe(
                2 * TUNING_CASE_COUNT + 3 * FIXTURE_ITERATIONS_PER_SAMPLE * TUNING_CASE_COUNT,
            );
            expect(diagnostics.mismatchCount).toBe(0);
            expect(String(diagnostics.noisePolicy)).toContain('not statistical significance');
            // A per-call average, never a wall-clock total.
            expect(payload.score).toBeLessThan(50_000);
        } finally {
            project.dispose();
        }
    });

    test('clones every input so a mutating candidate cannot poison later calls', () => {
        const project = createProject({ target: MUTATING_SOURCE });
        try {
            const result = runAdapter(
                project,
                adapterBindings({
                    warmupIterations: 0,
                    iterationsPerSample: FIXTURE_ITERATIONS_PER_SAMPLE,
                    sampleCount: 3,
                }),
                TUNING_CASES,
            );
            expect(result.exitCode, result.stderr).toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as {
                passed: boolean;
                diagnostics: Record<string, unknown>;
            };
            expect(payload.diagnostics.mismatchCount).toBe(0);
            expect(payload.passed).toBe(true);
            // The case document itself is untouched by the run.
            const cases = JSON.parse(readFileSync(join(project.root, TUNING_CASES), 'utf8')) as Array<{
                input: { values: number[] };
            }>;
            expect(cases[0]?.input.values).toHaveLength(TUNING_LENGTH);
        } finally {
            project.dispose();
        }
    });

    test('reports a functional mismatch as passed=false while keeping the real measured score', () => {
        const project = createProject({ target: WRONG_RESULT_SOURCE });
        try {
            const result = runAdapter(
                project,
                adapterBindings({ warmupIterations: 0, iterationsPerSample: 2, sampleCount: 3 }),
                TUNING_CASES,
            );
            expect(result.exitCode, result.stderr).toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as {
                passed: boolean;
                score: number;
                diagnostics: Record<string, unknown>;
            };
            expect(payload.passed).toBe(false);
            // A wrong result is not "no measurement": the sample was taken and reported.
            expect(payload.score).toBeGreaterThan(0);
            expect(payload.diagnostics.mismatchCount).toBe(TUNING_CASE_COUNT * 2 * 3);
            const mismatches = payload.diagnostics.mismatches as Array<Record<string, unknown>>;
            expect(mismatches.length).toBeGreaterThan(0);
            expect(mismatches.length).toBeLessThanOrEqual(5);
            expect(mismatches[0]?.reason).toBe('value-mismatch');
        } finally {
            project.dispose();
        }
    });

    test('honours the declared exportName and refuses a module without the callable', () => {
        const named = createProject({
            target: `export function run(input: { values: number[] }) {
    let total = 0;
    for (const value of input.values) total += value;
    return { total, weight: 1 };
}
`,
        });
        try {
            const found = runAdapter(named, adapterBindings({ exportName: 'run' }), TUNING_CASES);
            // The declared export is called; its wrong weight is a correctness failure, not a crash.
            expect(found.exitCode, found.stderr).toBe(0);
            expect((JSON.parse(found.stdout.trim()) as { passed: boolean }).passed).toBe(false);

            const missing = runAdapter(named, adapterBindings({ exportName: 'absent' }), TUNING_CASES);
            expect(missing.exitCode).not.toBe(0);
            const payload = JSON.parse(missing.stdout.trim()) as { error: string; reason: string };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('missing-callable');
            expect(payload).not.toHaveProperty('score');
        } finally {
            named.dispose();
        }
    });

    test('refuses an unimportable candidate dependency instead of scoring zero', () => {
        const project = createProject({ target: MISSING_DEPENDENCY_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { error: string; reason: string; detail: string };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('module-load-failed');
            expect(payload.detail.length).toBeLessThanOrEqual(400);
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    });

    test('refuses out-of-range or missing sampling policy before executing any case', () => {
        // The declared source is missing on purpose: a refusal that reached the import would name it.
        const project = createProject({ target: MISSING_DEPENDENCY_SOURCE });
        try {
            for (const overrides of [{ sampleCount: 2 }, { warmupIterations: 1001 }, { maxRelativeSpread: 1.5 }]) {
                const result = runAdapter(project, adapterBindings(overrides), TUNING_CASES);
                expect(result.exitCode).not.toBe(0);
                const payload = JSON.parse(result.stdout.trim()) as { reason: string; detail: string };
                expect(payload.reason).toBe('invalid-bindings');
                expect(payload.detail).toContain(Object.keys(overrides)[0] as string);
                expect(payload).not.toHaveProperty('score');
            }
            // The adapter never invents policy the resolver did not freeze.
            for (const absent of ['sampleCount', 'maxRelativeSpread']) {
                const bindings = adapterBindings();
                delete bindings[absent];
                const result = runAdapter(project, bindings, TUNING_CASES);
                expect(result.exitCode).not.toBe(0);
                const payload = JSON.parse(result.stdout.trim()) as { reason: string; detail: string };
                expect(payload.reason).toBe('invalid-bindings');
                expect(payload.detail).toContain(absent);
                expect(payload).not.toHaveProperty('score');
            }
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses an invalid case document', () => {
        const project = createProject();
        try {
            const invalidDocuments: unknown[] = [
                [],
                [
                    { id: 'same', input: 1, expected: 1 },
                    { id: 'same', input: 2, expected: 2 },
                ],
                [{ id: 'only-input', input: 1 }],
            ];
            for (const [index, document] of invalidDocuments.entries()) {
                write(project.root, `cases/invalid.${String(index)}.json`, JSON.stringify(document));
                const result = runAdapter(project, adapterBindings(), `cases/invalid.${String(index)}.json`);
                expect(result.exitCode).not.toBe(0);
                const payload = JSON.parse(result.stdout.trim()) as { reason: string };
                expect(payload.reason).toBe('invalid-cases');
                expect(payload).not.toHaveProperty('score');
            }
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a declared target that escapes the frozen candidate root', () => {
        const project = createProject();
        try {
            const result = runAdapter(project, adapterBindings({ targetPath: '../escape.ts' }), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { reason: string; detail: string };
            expect(payload.reason).toBe('invalid-bindings');
            expect(payload.detail).toContain('targetPath');
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    });

    test('reports an unqualified noisy run as no measurement, never as a zero score', () => {
        // 1 case x 4 iterations with no warmup: sample 1 is entirely the slow phase, later ones are not.
        const project = createProject({ target: jitterySource(4), tuningCases: 1 });
        try {
            const result = runAdapter(
                project,
                adapterBindings({
                    warmupIterations: 0,
                    iterationsPerSample: 4,
                    sampleCount: 5,
                    maxRelativeSpread: 0.25,
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as {
                error: string;
                reason: string;
                diagnostics: Record<string, unknown>;
            };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('relative-spread-exceeded');
            expect(payload).not.toHaveProperty('score');
            expect(payload.diagnostics.samplesMs as number[]).toHaveLength(5);
            expect(payload.diagnostics.relativeSpread as number).toBeGreaterThan(0.25);
            expect(payload.diagnostics.maxRelativeSpread).toBe(0.25);
            expect(result.stderr).toContain('relative-spread-exceeded');
        } finally {
            project.dispose();
        }
    });

    test('never masks a candidate that writes to stdout', () => {
        const project = createProject({ target: POLLUTING_SOURCE });
        try {
            const result = runAdapter(
                project,
                adapterBindings({ warmupIterations: 0, iterationsPerSample: 1, sampleCount: 3 }),
                TUNING_CASES,
            );
            // A stdout-emitting candidate is an unsupported class (§8.3): the adapter emits exactly one
            // result object and never diverts the candidate's writes, so stdout is no longer strict JSON.
            // The engine's existing integrity rule turns this into no measurement (asserted below).
            expect(() => JSON.parse(result.stdout.trim())).toThrow();
            expect(result.stdout).toContain('candidate stdout pollution');
        } finally {
            project.dispose();
        }
    }, 120_000);

    for (const scale of [1, 0.4]) {
        test(`post-import scheduling stalls preserve clock qualification at scale ${scale}`, () => {
            const project = createProject({ target: WRONG_RESULT_SOURCE });
            try {
                // Exercise the behavioural guard independently of the global identity check.
                // Both clocks observe each stall. Only the measurement clock changes scale.
                const instrumented = readFileSync(ADAPTER_PATH, 'utf8')
                    .replace('function runProbeLoop(steps) {', 'let imported = false; function runProbeLoop(steps) {')
                    .replace('const callable = await resolveCallable(bindings);', '$& imported = true;')
                    .replace(
                        'let accumulator = 0;',
                        'if (imported) { Bun.sleepSync(30); CAPTURED.stderr("probe-stalled"); } let accumulator = 0;',
                    )
                    .replace(
                        'const elapsed = CAPTURED.now() - startedAt;',
                        `const elapsed = (CAPTURED.now() - startedAt) * (imported ? ${scale} : 1);`,
                    );
                writeFileSync(join(project.root, 'probe.mjs'), instrumented);
                writeFileSync(join(project.root, 'bindings.json'), JSON.stringify(adapterBindings()));
                const result = Bun.spawnSync([process.execPath, 'probe.mjs', 'bindings.json', TUNING_CASES], {
                    cwd: project.root,
                });
                expect(result.stderr.toString().match(/probe-stalled/g)).toHaveLength(5);
                const payload = JSON.parse(result.stdout.toString());
                if (scale === 1) {
                    expect(payload).toMatchObject({ passed: false });
                    expect(result.exitCode).toBe(0);
                } else {
                    expect(payload).toMatchObject({ error: 'unavailable-measurement', reason: 'clock-distorted' });
                    expect(payload).not.toHaveProperty('score');
                    expect(result.exitCode).not.toBe(0);
                }
            } finally {
                project.dispose();
            }
        }, 120_000);
    }

    test('refuses a candidate that patches the clock instead of certifying a fabricated gain', () => {
        // The candidate runs in this process, so a patched clock would otherwise time every call at 0
        // and calibrate/final validation would accept a ~93% "improvement" that never happened.
        const project = createProject({ target: CLOCK_PATCHING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { error: string; reason: string; score?: number };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a candidate that patches object inspection to hide a wrong answer', () => {
        // `Object.keys = () => []` made the structural comparison see no keys, so a wrong result read as
        // a match (mismatchCount 0 against a control of 100). Mutable globals are refused outright.
        const project = createProject({ target: OBJECT_PATCHING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { error: string; reason: string; passed?: boolean };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('passed');
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a candidate that forges a result on the adapter channel and exits', () => {
        // The forgery is a valid, parseable result object — only the sealed channel catches it.
        const project = createProject({ target: STDOUT_FORGING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const lines = result.stdout
                .trim()
                .split('\n')
                .filter((line) => line.length > 0);
            // Exactly one output: the adapter's own refusal, never the candidate's forged score.
            expect(lines).toHaveLength(1);
            const payload = JSON.parse(lines[0] as string) as { error: string; reason: string; score?: number };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a candidate that patches the inspection helpers behind the comparison', () => {
        const project = createProject({ target: INSPECTION_PATCHING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { error: string; reason: string; passed?: boolean };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('passed');
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a candidate that rewrites the result envelope through a toJSON hook', () => {
        const project = createProject({ target: TOJSON_HOOKING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const lines = result.stdout
                .trim()
                .split('\n')
                .filter((line) => line.length > 0);
            // The envelope must survive the hook: one line, and it is the refusal, not a forged score.
            expect(lines).toHaveLength(1);
            const payload = JSON.parse(lines[0] as string) as { error: string; reason: string; score?: number };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('detects a wrong answer even when the array iterator and push are hooked', () => {
        const project = createProject({ target: ARRAY_HOOKING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            // No fabrication: the adapter still measures and still sees the structural mismatch.
            const payload = JSON.parse(result.stdout.trim()) as {
                passed?: boolean;
                reason?: string;
                diagnostics?: { mismatchCount?: number; samplesMs?: number[] };
            };
            expect(payload.reason ?? 'measured').not.toBe('global-mutation');
            expect(payload.passed).toBe(false);
            expect(payload.diagnostics?.mismatchCount ?? 0).toBeGreaterThan(0);
            // The samples themselves must survive the hooked iterator.
            expect((payload.diagnostics?.samplesMs ?? []).length).toBeGreaterThan(0);
        } finally {
            project.dispose();
        }
    }, 120_000);

    test('refuses a candidate that hooks Function.prototype.call', () => {
        const project = createProject({ target: CALL_HOOKING_SOURCE });
        try {
            const result = runAdapter(project, adapterBindings(), TUNING_CASES);
            expect(result.exitCode).not.toBe(0);
            const payload = JSON.parse(result.stdout.trim()) as { error: string; reason: string; passed?: boolean };
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('global-mutation');
            expect(payload).not.toHaveProperty('passed');
        } finally {
            project.dispose();
        }
    }, 120_000);
});

describe('code-latency experiment through the existing engine', () => {
    test('accepts only a measured gain after calibration and preserves source, cases and dependency bytes', async () => {
        const project = createProject();
        const runId = 'latency-accepted';
        try {
            const tuningBytes = readFileSync(join(project.root, TUNING_CASES), 'utf8');
            const config = singleAttemptConfig(2);
            const contractPath = await prepareContract(project, runId, config);
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [WINNER_SOURCE],
            });

            expect(outcome.finalState).toBe('done');
            expect(outcome.state.status).toBe('done');
            expect(outcome.state.calibration).toBe('pass');
            expect(outcome.state.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(outcome.state.attempts[0]?.reason).toBe('candidate passed correctness and minimum gain');

            const measurement = outcome.state.attempts[0]?.measurement as Measurement;
            expect(measurement.passed).toBe(true);
            expect(measurement.costUsd).toBeNull();
            // The engine repeats the adapter: one process per repetition, averaged.
            expect(measurement.samples).toHaveLength(2);
            const medians = measurement.samples.map((sample) => adapterDiagnostics(sample.stdout).medianMs as number);
            expect(measurement.score).toBeCloseTo(((medians[0] as number) + (medians[1] as number)) / 2, 6);
            for (const sample of measurement.samples) {
                expect(sample.exitCode).toBe(0);
                const diagnostics = adapterDiagnostics(sample.stdout);
                expect(diagnostics.unit).toBe('ms/call');
                expect(diagnostics.samplesMs as number[]).toHaveLength(5);
                expect(diagnostics.relativeSpread as number).toBeLessThanOrEqual(FIXTURE_MAX_SPREAD);
            }
            // Hard correctness and gain are both real measurements: baseline - candidate >= qualified minGain.
            expect(outcome.state.baseline.score - measurement.score).toBeGreaterThanOrEqual(FIXTURE_MIN_GAIN);
            expect(outcome.state.finalValidation.verdict).toBe('pass');
            expect((outcome.state.finalValidation.winner as Measurement).score).toBeLessThan(
                (outcome.state.finalValidation.baseline as Measurement).score,
            );

            // Source is unchanged; only the run-local snapshot holds the winner.
            expect(readFileSync(join(project.root, TARGET), 'utf8')).toBe(BASELINE_SOURCE);
            expect(readFileSync(join(project.root, DEPENDENCY), 'utf8')).toBe(HELPER_SOURCE);
            expect(readFileSync(join(project.root, TUNING_CASES), 'utf8')).toBe(tuningBytes);
            expect(readFileSync(join(outcome.state.paths.incumbent, TARGET), 'utf8')).toBe(WINNER_SOURCE);

            // Every frozen identity (adapter, bindings, contract, target, cases, dependency) is intact.
            const artifactRoot = '.spur/run/latency-accepted-improvement-preparation';
            const record = JSON.parse(readFileSync(join(project.root, artifactRoot, 'resolution.json'), 'utf8')) as {
                outputFiles: Array<{ kind: 'generated' | 'project'; name: string; hash: string }>;
            };
            expect(record.outputFiles.map((file) => file.name).sort()).toEqual(
                [
                    'adapter.mjs',
                    'bindings.json',
                    DEPENDENCY,
                    FINAL_CASES,
                    'effective-contract.json',
                    TARGET,
                    TUNING_CASES,
                ].sort(),
            );
            const fs = createNodeFileSystem(project.root);
            for (const file of record.outputFiles) {
                const path = join(project.root, file.kind === 'generated' ? artifactRoot : '', file.name);
                expect(await fileHash(fs, path)).toBe(file.hash);
            }
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('rejects a tie and a regression without adopting either', async () => {
        const project = createProject();
        const runId = 'latency-rejected';
        try {
            // Declare a gain far above host timing jitter: this case proves the rejection logic,
            // not whether a concurrent microbenchmark can look 5% faster by accident.
            const contractPath = await prepareContract(
                project,
                runId,
                improvementConfig({ defaults: { ...defaultTunables(), minGain: 10 } }),
            );
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [BASELINE_SOURCE, REGRESSION_SOURCE],
            });
            const proofPath = join(E2E_PROOF_ROOT, `${runId}.json`);
            expect(outcome.state.calibration).toBe('pass');
            expect(outcome.state.attempts.map((attempt) => attempt.outcome)).toEqual(['rejected', 'rejected']);
            for (const attempt of outcome.state.attempts) {
                expect(attempt.reason, `Evaluator evidence: ${proofPath}`).toBe(
                    'candidate did not clear the minimum gain',
                );
                // A measurable but insufficient gain stays a measurement (never "no score").
                expect((attempt.measurement as Measurement).passed).toBe(true);
            }
            expect(readFileSync(join(project.root, TARGET), 'utf8')).toBe(BASELINE_SOURCE);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('reports a wrong functional result as passed=false, not as an unavailable measurement', async () => {
        const project = createProject();
        const runId = 'latency-wrong';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [WRONG_RESULT_SOURCE, BASELINE_SOURCE],
            });
            const first = outcome.state.attempts[0];
            expect(first?.reason).toBe('candidate failed hard correctness');
            const measurement = first?.measurement as Measurement;
            expect(measurement.passed).toBe(false);
            expect(measurement.score).toBeGreaterThan(0);
            expect(measurement.samples[0]?.exitCode).toBe(0);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('keeps an unqualified noisy candidate as no measurement rather than a zero score', async () => {
        const project = createProject();
        const runId = 'latency-noisy';
        try {
            // The declared tolerance stays the fixture's 0.9: the sleep-based jitter's spread is orders
            // of magnitude above it, so the refusal is structural, while the run keeps the headroom a
            // loaded host needs for its own samples (a tight 0.25 made this case load-dependent).
            const contractPath = await prepareContract(project, runId);
            // Warmup is 5 x 3 calls; the first fifth of sample 1 remains deliberately slow.
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [
                    jitterySource(15 + TUNING_CASE_COUNT * (FIXTURE_ITERATIONS_PER_SAMPLE / 5)),
                    BASELINE_SOURCE,
                ],
            });
            // A run refused before its first attempt must say why; the proof file is overwritten by the next run.
            expect(outcome.state.attempts, JSON.stringify(outcome)).not.toHaveLength(0);
            const first = outcome.state.attempts[0];
            expect(first?.measurement).toBeNull();
            expect(String(first?.reason)).toContain('evaluator process failed');
            expect(outcome.state.attempts[1]?.measurement?.score ?? 0).toBeGreaterThan(0);

            // The raw receipt keeps the bounded adapter diagnostics the engine refused to score.
            const evaluation = readOperationReceipts(project.root, runId).find(
                (receipt) => receipt.operation === 'evaluate',
            ) as { measurement: { reason: string; samples: RawSample[] } } | undefined;
            const sample = evaluation?.measurement.samples[0] as RawSample;
            expect(sample.exitCode).not.toBe(0);
            const payload = JSON.parse(sample.stdout.trim()) as Record<string, unknown>;
            expect(payload.error).toBe('unavailable-measurement');
            expect(payload.reason).toBe('relative-spread-exceeded');
            expect(payload).not.toHaveProperty('score');
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('keeps a stdout-polluting candidate as no measurement, not a corrupted score', async () => {
        const project = createProject();
        const runId = 'latency-polluted';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [POLLUTING_SOURCE, BASELINE_SOURCE],
            });
            const first = outcome.state.attempts[0];
            // The engine's existing integrity rule, not a second parser: stdout was not strict JSON.
            expect(first?.measurement).toBeNull();
            expect(String(first?.reason)).toContain('evaluator output is not strict JSON');
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('fails final validation when a candidate only improves the tuning corpora', async () => {
        const project = createProject();
        const runId = 'latency-final-drift';
        try {
            // One candidate is admitted: the winning edit is the only attempt this run may take.
            const contractPath = await prepareContract(project, runId, singleAttemptConfig());
            const outcome = await runExperiment({
                project,
                runId,
                contractPath,
                negative: REGRESSION_SOURCE,
                candidates: [FINAL_DRIFT_SOURCE],
            });
            expect(outcome.state.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(outcome.state.finalValidation.verdict).toBe('fail');
            expect(outcome.state.status).toBe('blocked');
            expect(outcome.finalState).toBe('failed');
            // The final corpora measured a regression even though the tuning corpora measured a gain.
            expect((outcome.state.finalValidation.winner as Measurement).score).toBeGreaterThan(
                (outcome.state.finalValidation.baseline as Measurement).score,
            );
            expect(readFileSync(join(project.root, TARGET), 'utf8')).toBe(BASELINE_SOURCE);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('leaves the ProcessExecutor deadline as the only watchdog', async () => {
        const project = createProject({
            target: `export default function summarize(input: { values: number[] }): number {
    // A real infinite loop: only the executor's deadline can end this evaluation.
    for (;;) {
        if (input.values.length < 0) return 0;
    }
}
`,
        });
        const runId = 'latency-deadline';
        try {
            const config = improvementConfig({
                defaults: { ...defaultTunables(), maxAttempts: 1, maxConsecutiveMisses: 1, evaluationTimeoutMs: 3_000 },
            });
            const contractPath = await prepareContract(project, runId, config);
            const contract = JSON.parse(readFileSync(join(project.root, contractPath), 'utf8')) as {
                evaluationTimeoutMs: number;
            };
            expect(contract.evaluationTimeoutMs).toBe(3_000);

            const runner = new MeasuredImprovementActionRunner(new NodeProcessExecutor());
            const startedAt = Date.now();
            const result = await runner.execute(
                { operation: 'initialize', contractPath },
                { runId, stateOrNodeId: 'start', workdir: project.root, vars: {}, env: {} },
            );
            const elapsed = Date.now() - startedAt;
            expect(result.ok).toBe(false);
            expect(String(result.error)).toContain('baseline evaluation failed');
            expect(String(result.error)).toContain('evaluator process failed (timeout)');
            // The declared deadline ended the run; no adapter-side timer added to it.
            expect(elapsed).toBeLessThan(3_000 + 5_000);
            expect(readFileSync(ADAPTER_PATH, 'utf8')).not.toMatch(
                /setTimeout|setInterval|AbortController|AbortSignal|setImmediate/,
            );
            expect(readFileSync(join(project.root, TARGET), 'utf8')).toContain('for (;;)');
        } finally {
            project.dispose();
        }
    }, 180_000);
});

/**
 * The project-layer copy of the bundled workflow used by the installed proof.
 *
 * The two `agent.run` edit steps become deterministic shell edits: the subject of this proof is the
 * shipped profile/adapter behind a real installed CLI, not an agent's editing quality.
 */
function installedWorkflowDefinition(): Record<string, unknown> {
    const definition = JSON.parse(JSON.stringify(parse(readFileSync(WORKFLOW_PATH, 'utf8')))) as Record<
        string,
        unknown
    >;
    delete definition.$schema;
    const states = definition.states as Array<{ id: string; onEnter?: unknown[] }>;
    for (const state of states) {
        // Only the two agent-run edit states are replaced; replacing every state's onEnter would
        // delete the measured-improvement actions that measure, calibrate and finalize the run.
        const negative = state.id === 'negative-control';
        if (!negative && state.id !== 'candidate') continue;
        // `$__…Variant` is a workflow var exported as shell env; `${vars.…}` is engine template text.
        const variantVar = negative ? '$__negativeVariant' : '$__candidateVariant';
        // biome-ignore lint/suspicious/noTemplateCurlyInString: engine template, not JS interpolation
        const snapshotVar = negative ? '${vars.__negativeDir}' : '${vars.__candidateDir}';
        state.onEnter = [
            {
                kind: 'shell',
                options: { command: `cp "${variantVar}" ${TARGET}`, cwd: snapshotVar },
            },
        ];
    }
    return definition;
}

describe('installed CLI asset discovery and execution', () => {
    test('executes the packaged profile and adapter from a CLI installed outside the checkout', async () => {
        const installRoot = mkdtempSync(join(TMP_ROOT, 'spur-installed-'));
        const packageRoot = join(installRoot, 'node_modules', '@gobing-ai', 'spur');
        const projectRoot = mkdtempSync(join(TMP_ROOT, 'spur-installed-project-'));
        try {
            // 1. The published layout (apps/cli/package.json `files`): bundled spur.js beside config/.
            mkdirSync(packageRoot, { recursive: true });
            await bundleConfig(join(packageRoot, 'config'), { sourceRoot: REPO_ROOT });
            const build = Bun.spawnSync({
                cmd: [
                    process.execPath,
                    'build',
                    join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts'),
                    '--target=bun',
                    '--outfile',
                    join(packageRoot, 'spur.js'),
                ],
                cwd: REPO_ROOT,
            });
            expect(build.exitCode, build.stderr.toString()).toBe(0);
            const spurJs = join(packageRoot, 'spur.js');
            const packagedAssets = join(packageRoot, 'config');
            const packagedAdapter = join(packagedAssets, 'improvement', 'evaluators', 'code-latency.mjs');

            // 2. The packaged tree carries the same self-contained adapter bytes and a valid catalog.
            expect(readFileSync(packagedAdapter, 'utf8')).toBe(readFileSync(ADAPTER_PATH, 'utf8'));
            assertStandalone(packagedAdapter);
            const packagedCatalog = await loadImprovementCatalog(createNodeFileSystem(packageRoot), packagedAssets);
            expect(packagedCatalog.get(PROFILE_ID)?.version).toBe(1);
            expect(packagedCatalog.get(PROFILE_ID)?.evaluatorAsset).toBe('improvement/evaluators/code-latency.mjs');

            // 3. A consuming project lives entirely outside the checkout.
            populate(projectRoot);
            write(projectRoot, 'variants/negative.ts', REGRESSION_SOURCE);
            write(projectRoot, 'variants/winner.ts', WINNER_SOURCE);
            // Seeded from the config gateway's live env record (env-var-hygiene: tests never read env directly).
            const env = { ...getEnvVars(), SPUR_SKIP_GLOBAL_CONFIG: 'true' };
            const cli = (args: string[]) =>
                Bun.spawnSync({ cmd: [process.execPath, spurJs, ...args], cwd: projectRoot, env });

            // 4. The installed CLI resolves the packaged config root, not the checkout's.
            const listed = cli(['workflow', 'list', '--json']);
            expect(listed.exitCode, listed.stderr.toString()).toBe(0);
            const layers = JSON.parse(listed.stdout.toString()) as { layers: Array<{ id: string; path: string }> };
            const shared = layers.layers.find((layer) => layer.id === 'shared');
            expect(shared?.path).toBe(join(packagedAssets, 'workflows'));
            expect(String(shared?.path).startsWith(REPO_ROOT)).toBe(false);

            // 5. Prepare through task 1531's application API against the PACKAGED asset root.
            const prepared = await prepareImprovement(profileRequest('installed-proof'), {
                projectRoot,
                assetsRoot: packagedAssets,
                improvement: singleAttemptConfig(),
                fileSystem: createNodeFileSystem(projectRoot),
            });
            expect(prepared.status).toBe('ready');
            const contractPath = String(prepared.contractPath);
            const artifactRoot = '.spur/run/installed-proof-improvement-preparation';
            expect(
                await fileHash(createNodeFileSystem(projectRoot), join(projectRoot, artifactRoot, 'adapter.mjs')),
            ).toBe(await fileHash(createNodeFileSystem(packageRoot), packagedAdapter));

            // 6. Execute through the installed CLI's existing contract-only workflow route.
            writeFileSync(join(projectRoot, 'installed-experiment.yaml'), stringify(installedWorkflowDefinition()));
            const executed = cli([
                'workflow',
                'run',
                'installed-experiment.yaml',
                '--run-id',
                'installed-proof',
                '--vars',
                JSON.stringify({
                    contractPath,
                    __runId: 'installed-proof',
                    __negativeVariant: join(projectRoot, 'variants/negative.ts'),
                    __candidateVariant: join(projectRoot, 'variants/winner.ts'),
                }),
                '--no-log',
                '--no-summary',
                '--quiet',
            ]);
            // Assert the CLI's own verdict BEFORE reading its artifacts: a failed run must surface its
            // stderr, not an ENOENT from a receipt the run never wrote.
            expect(executed.exitCode, `${executed.stdout.toString()}\n${executed.stderr.toString()}`).toBe(0);
            const calibration = readRunReceipt(projectRoot, 'installed-proof');
            const evaluateReceipt = readOperationReceipts(projectRoot, 'installed-proof').find(
                (receipt) => receipt.operation === 'calibrate',
            );
            expect(
                evaluateReceipt?.operation,
                `calibration=${calibration.calibration}\n${JSON.stringify(evaluateReceipt ?? null)}`,
            ).toBe('calibrate');
            const state = readRunReceipt(projectRoot, 'installed-proof');
            expect(state.calibration).toBe('pass');
            expect(state.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(state.finalValidation.verdict).toBe('pass');
            const measurement = state.attempts[0]?.measurement as Measurement;
            expect(measurement.passed).toBe(true);
            expect(measurement.score).toBeGreaterThan(0);
            // Repeated measurements stay in the artifact: the adapter's samples, unit and spread policy.
            const diagnostics = adapterDiagnostics(measurement.samples[0]?.stdout ?? '');
            expect(diagnostics.samplesMs as number[]).toHaveLength(5);
            expect(diagnostics.unit).toBe('ms/call');
            expect(diagnostics.maxRelativeSpread).toBe(FIXTURE_MAX_SPREAD);
            expect(readFileSync(join(projectRoot, TARGET), 'utf8')).toBe(BASELINE_SOURCE);
            expect(readFileSync(join(state.paths.incumbent, TARGET), 'utf8')).toBe(WINNER_SOURCE);
        } finally {
            rmSync(installRoot, { recursive: true, force: true });
            rmSync(projectRoot, { recursive: true, force: true });
        }
    }, 240_000);
});
