import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { bundleConfig } from '../../src/builder/bundle-config';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import {
    fileHash,
    type ImprovementProfileDefinition,
    loadImprovementCatalog,
    sha256,
} from '../../src/workflow/improvement/contract';
import { type ImprovementProfileRequest, prepareImprovement } from '../../src/workflow/improvement/prepare';

/**
 * Task 1533 (feature I64) — structured-prompt profile execution, behaviour cases first (design §8.4).
 *
 * What this suite proves, and what it does NOT:
 * - The bundled descriptor and the bundled `.mjs` adapter are the shipped artifacts: every run below
 *   prepares through task 1531's application API against the repository `config/` tree and then
 *   executes the materialized contract through the EXISTING measured-improvement engine.
 * - The measured subject is the candidate prompt BYTES. The fixture bridge reads them from the
 *   request it receives, so editing the prompt changes the measured answers. It is a real child
 *   process speaking the frozen one-shot stdio-JSON protocol — real transport, real exit codes, real
 *   stderr.
 * - A FIXTURE bridge is protocol evidence, never model-quality evidence: no fixture here claims any
 *   model accuracy, latency or cost. The live-binding availability of a real bridge on this host is
 *   recorded as unavailable unless someone declares one; nothing is fetched or installed.
 * - Accuracy is a fraction over the case document with hard output-shape and `mustPass` correctness
 *   kept separate; a malformed protocol or a transport failure is NO measurement (never a zero).
 * - The adapter adds no watchdog: the ProcessExecutor deadline is the only outer timer, and its
 *   process-group cleanup is proven against a real hanging descendant on this Unix host. Other
 *   platforms are not claimed.
 */

/** Repo root: packages/app/tests/workflow -> repo. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** POSIX `/tmp` avoids pathological per-user temp directories where Bun startup alone can exceed the
 * evaluator deadline; Windows keeps the OS temp dir. Paths are resolved for CLI identity checks. */
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
/** The bundled asset root the composition root injects (design §8.1). */
const BUNDLED_ASSETS_ROOT = join(REPO_ROOT, 'config');
const ADAPTER_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'evaluators', 'structured-prompt.mjs');
const PROFILE_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'profiles', 'structured-prompt.json');
const PROFILE_ID = 'structured-prompt';

/** Every case below spawns real bridge processes, so the default 5 s budget is far too small. */
setDefaultTimeout(120_000);

const PROMPT = 'prompts/system.md';
const SETTINGS = 'prompts/settings.json';
const BRIDGE = 'bridges/model.mjs';
const DEPENDENCY = 'bridges/prompt-utils.mjs';
const TUNING_CASES = 'cases/tuning.json';
const FINAL_CASES = 'cases/final.json';

/** Qualified gain for the acceptance runs: project evidence, never a bundled universal threshold. */
const FIXTURE_MIN_GAIN = 0.1;

/** The baseline prompt answers with the wrong multiplier but a correct shape. */
const BASELINE_PROMPT = `You answer every question with a value and a label.
SCALE=3
`;
/** The candidate prompt only corrects the multiplier: same shape, exact answers. */
const WINNER_PROMPT = `You answer every question with a value and a label.
SCALE=2
`;
/** The negative control drops a declared output key, so it is hard-incorrect rather than merely wrong. */
const NEGATIVE_PROMPT = `You answer every question with a value and a label.
SCALE=2
DROP_LABEL
`;
/** Correct on the tuning corpus only: final validation must catch the drift. */
const FINAL_DRIFT_PROMPT = `${WINNER_PROMPT}SMALL_ONLY
`;

const PROMPT_UTILS_SOURCE = `export function scaleFrom(prompt) {
    const found = /SCALE=(-?\\d+)/.exec(String(prompt));
    return found === null ? 1 : Number(found[1]);
}
`;

/**
 * The fixture bridge: a real one-shot stdio-JSON process.
 *
 * It reads exactly one request object from stdin, records argv + request to a log OUTSIDE any
 * snapshot (so the evidence cannot be mistaken for candidate metadata), and answers exactly one
 * envelope. Behaviour is driven by the candidate prompt bytes it receives, which is what makes the
 * prompt the measured subject.
 */
function modelBridgeSource(logPath: string, options: { metadata?: boolean } = {}): string {
    return `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { scaleFrom } from './prompt-utils.mjs';

const request = JSON.parse(readFileSync(0, 'utf8'));
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ argv: process.argv.slice(1), request }) + '\\n');
const prompt = String(request.prompt);
const value = Number(request.input === undefined ? 0 : request.input.value);
let scale = scaleFrom(prompt);
if (prompt.includes('SMALL_ONLY') && !(value < 50)) scale = 9;
const output = { answer: value * scale };
if (!prompt.includes('DROP_LABEL')) {
    output.label = String(request.settings === undefined ? '' : request.settings.label);
}
${options.metadata === true ? "writeFileSync('candidate-notes.json', JSON.stringify({ note: 'metadata write' }));\n" : ''}const envelope = { output };
const cost = request.settings === undefined ? undefined : request.settings.costUsd;
if (cost !== undefined) envelope.costUsd = Number(cost);
process.stdout.write(JSON.stringify(envelope) + '\\n');
`;
}

/** Writes two JSON objects to stdout: not one strict envelope. */
const MALFORMED_BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
process.stdout.write('{"output":{"answer":6}} trailing noise\\n');
`;

/** A well-formed answer with an unsupported envelope field: still a protocol violation. */
const EXTRA_FIELD_BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
process.stdout.write(JSON.stringify({ output: { answer: 6, label: 'a' }, transcript: 'agent chatter' }) + '\\n');
`;

/** Negative cost is not a finite non-negative evaluator cost. */
const BAD_COST_BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
process.stdout.write(JSON.stringify({ output: { answer: 6, label: 'a' }, costUsd: -1 }) + '\\n');
`;

/** Exits without answering: a transport failure, not a wrong model answer. */
const FAILING_BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
process.stderr.write('bridge could not reach its configured endpoint\\n');
process.exitCode = 3;
`;

/**
 * Starts a real descendant that never exits, then hangs. Only the executor's deadline and its
 * process-group cleanup can end this evaluation.
 */
function hangingBridgeSource(pidFile: string): string {
    return `import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

// Record both pids BEFORE waiting for stdin: the evidence must exist even when the harness kills the
// group at its deadline before a request is delivered.
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ bridge: process.pid, child: child.pid }));
readFileSync(0, 'utf8');
setInterval(() => {}, 1000);
`;
}

interface Project {
    root: string;
    log: string;
    dispose(): void;
}

interface ProjectOptions {
    prompt?: string;
    bridge?: string;
    dependency?: string;
    settings?: Record<string, unknown>;
    tuning?: Array<Record<string, unknown>>;
    final?: Array<Record<string, unknown>>;
}

function write(root: string, relativePath: string, content: string): void {
    mkdirSync(dirname(join(root, relativePath)), { recursive: true });
    writeFileSync(join(root, relativePath), content);
}

/** Tuning cases stay below the SMALL_ONLY threshold; final cases are above it. */
function tuningCases(): Array<Record<string, unknown>> {
    return [
        { id: 't1', input: { value: 3 }, expected: { answer: 6, label: 'a' } },
        { id: 't2', input: { value: 7 }, expected: { answer: 14, label: 'a' } },
        { id: 't3', input: { value: 11 }, expected: { answer: 22, label: 'a' } },
    ];
}

function finalCases(): Array<Record<string, unknown>> {
    return [
        { id: 'f1', input: { value: 61 }, expected: { answer: 122, label: 'a' } },
        { id: 'f2', input: { value: 71 }, expected: { answer: 142, label: 'a' } },
    ];
}

/**
 * A final corpus the BASELINE answers exactly (SCALE=3) while the winner's `SMALL_ONLY` rule answers
 * wrongly: the only way the final verdict can distinguish a tuning-only improvement.
 */
function driftFinalCases(): Array<Record<string, unknown>> {
    return [
        { id: 'f1', input: { value: 61 }, expected: { answer: 183, label: 'a' } },
        { id: 'f2', input: { value: 71 }, expected: { answer: 213, label: 'a' } },
    ];
}

function createProject(options: ProjectOptions = {}): Project {
    const root = mkdtempSync(join(TMP_ROOT, 'spur-structured-prompt-'));
    const log = join(root, 'bridge-calls.jsonl');
    write(root, PROMPT, options.prompt ?? BASELINE_PROMPT);
    write(root, SETTINGS, JSON.stringify(options.settings ?? { label: 'a' }));
    write(root, DEPENDENCY, options.dependency ?? PROMPT_UTILS_SOURCE);
    write(root, BRIDGE, options.bridge ?? modelBridgeSource(log));
    write(root, TUNING_CASES, JSON.stringify(options.tuning ?? tuningCases()));
    write(root, FINAL_CASES, JSON.stringify(options.final ?? finalCases()));
    return { root, log, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

/** The frozen §8.4 binding set this project declares; the bridge argv is literal data. */
function projectBindings(): Record<string, unknown> {
    return {
        targetPath: PROMPT,
        tuningCases: TUNING_CASES,
        finalCases: FINAL_CASES,
        inputPaths: [BRIDGE, DEPENDENCY],
        settingsPath: SETTINGS,
        execution: { command: process.execPath, args: [BRIDGE], identity: 'fixture-bridge@1' },
        maxCases: 10,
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

function improvementConfig(
    overrides: Partial<ImprovementProfileEntry> = {},
    defaults: NonNullable<ImprovementProfileEntry['defaults']> = defaultTunables(),
): ImprovementConfig {
    return { profiles: { [PROFILE_ID]: { version: 1, defaults, bindings: projectBindings(), ...overrides } } };
}

function profileRequest(runId: string): ImprovementProfileRequest {
    return { mode: 'profile', runId, profileId: PROFILE_ID, targetPaths: [PROMPT] };
}

async function prepare(project: Project, runId: string, config: ImprovementConfig = improvementConfig()) {
    return prepareImprovement(profileRequest(runId), {
        projectRoot: project.root,
        assetsRoot: BUNDLED_ASSETS_ROOT,
        improvement: config,
        fileSystem: createNodeFileSystem(project.root),
    });
}

async function prepareContract(project: Project, runId: string, config: ImprovementConfig = improvementConfig()) {
    const prepared = await prepare(project, runId, config);
    expect(prepared.status, prepared.warnings.join('; ')).toBe('ready');
    expect(prepared.reasonCode).toBe('ready');
    return String(prepared.contractPath);
}

interface AdapterBindings {
    [key: string]: unknown;
}

/** Invoke the bundled adapter exactly as the engine does: `bun <adapter> <bindings> <cases>`, cwd = candidate. */
function runAdapter(project: Project, bindings: AdapterBindings = {}, casesPath = TUNING_CASES) {
    const frozen = { ...projectBindings(), ...bindings };
    writeFileSync(join(project.root, 'bindings.json'), JSON.stringify(frozen));
    const result = Bun.spawnSync({
        cmd: [process.execPath, ADAPTER_PATH, 'bindings.json', casesPath],
        cwd: project.root,
    });
    return { exitCode: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

interface BridgeCall {
    argv: string[];
    request: {
        schemaVersion: number;
        caseId: string;
        prompt: string;
        input: unknown;
        settings: unknown;
    };
}

function bridgeCalls(project: Project): BridgeCall[] {
    if (!existsSync(project.log)) return [];
    const text = readFileSync(project.log, 'utf8');
    return text
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as BridgeCall);
}

interface Measurement {
    score: number;
    passed: boolean;
    costUsd: number | null;
    samples: Array<{ stdout: string; stderr: string; exitCode: number | null }>;
}

interface RunReceipt {
    status: string;
    calibration: string;
    baseline: Measurement;
    attempts: Array<{ outcome: string; reason: string; measurement: Measurement | null }>;
    finalValidation: { verdict: string; baseline: Measurement | null; winner: Measurement | null };
    paths: { root: string; candidate: string; negative: string; incumbent: string };
}

function readRunReceipt(root: string, runId: string): RunReceipt {
    return JSON.parse(
        readFileSync(join(root, '.spur', 'run', `${runId}-measured-improvement`, 'state.json'), 'utf8'),
    ) as RunReceipt;
}

function adapterPayload(stdout: string): Record<string, unknown> {
    return JSON.parse(stdout.trim()) as Record<string, unknown>;
}

/** The declared adapter must stay a self-contained stdlib asset (no checkout surface). */
function assertStandalone(adapterPath: string): string {
    const source = readFileSync(adapterPath, 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] as string);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
        expect(specifier.startsWith('node:')).toBe(true);
    }
    expect(source).not.toContain('@gobing-ai/');
    // No competing watchdog: the ProcessExecutor deadline is the only outer bound.
    expect(source).not.toMatch(/setTimeout|setInterval|AbortController|AbortSignal|setImmediate/);
    return source;
}

/**
 * Drive the existing engine's operations directly: initialize -> calibrate -> edit snapshot ->
 * evaluate -> finalize. The edit is the fixture's own prompt change, exactly what an agent step
 * would write into the candidate snapshot.
 */
interface RunOptions {
    project: Project;
    runId: string;
    contractPath: string;
    candidatePrompt?: string;
    negativePrompt?: string;
    finalize?: boolean;
}

async function driveRun(options: RunOptions) {
    const runner = new MeasuredImprovementActionRunner(new NodeProcessExecutor());
    const context = { runId: options.runId, stateOrNodeId: 'start', workdir: options.project.root, vars: {}, env: {} };
    const initialize = await runner.execute({ operation: 'initialize', contractPath: options.contractPath }, context);
    if (!initialize.ok) return { initialize, receipt: null };
    const initialized = readRunReceipt(options.project.root, options.runId);
    // The negative control is the run's own negative snapshot; the candidate edit happens after the
    // engine admits the attempt, exactly where an agent's edit step would write.
    writeFileSync(join(initialized.paths.negative, PROMPT), options.negativePrompt ?? NEGATIVE_PROMPT);
    const calibrate = await runner.execute({ operation: 'calibrate' }, context);
    const restore = await runner.execute({ operation: 'restore' }, context);
    writeFileSync(join(initialized.paths.candidate, PROMPT), options.candidatePrompt ?? WINNER_PROMPT);
    const evaluate = await runner.execute({ operation: 'evaluate' }, context);
    const finalize = options.finalize === false ? null : await runner.execute({ operation: 'finalize' }, context);
    return {
        initialize,
        calibrate,
        restore,
        evaluate,
        finalize,
        receipt: readRunReceipt(options.project.root, options.runId),
    };
}

describe('bundled structured-prompt profile', () => {
    test('ships one versioned descriptor scoring fraction-correct accuracy, maximized', async () => {
        const catalog = await loadImprovementCatalog(createNodeFileSystem(BUNDLED_ASSETS_ROOT), BUNDLED_ASSETS_ROOT);
        const descriptor = catalog.get(PROFILE_ID) as ImprovementProfileDefinition | undefined;
        expect(descriptor).toBeDefined();
        expect(descriptor?.schemaVersion).toBe(1);
        expect(descriptor?.id).toBe(PROFILE_ID);
        expect(descriptor?.version).toBe(1);
        expect(descriptor?.kind).toBe('structured-prompt');
        expect(descriptor?.metric).toBe('maximize');
        expect(descriptor?.unit).toBe('fraction-correct');
        expect(descriptor?.evaluatorAsset).toBe('improvement/evaluators/structured-prompt.mjs');
        expect(descriptor?.requiredBindings).toEqual(['targetPath', 'tuningCases', 'finalCases', 'execution']);
        // The frozen §8.4 starter budgets; no bundled universal minGain.
        expect(descriptor?.defaults).toEqual({
            repetitions: 1,
            maxAttempts: 5,
            maxWallClockMs: 1_200_000,
            evaluationTimeoutMs: 120_000,
            maxConsecutiveMisses: 3,
        });
        expect(descriptor?.defaults.minGain).toBeUndefined();
        expect(readFileSync(PROFILE_PATH, 'utf8')).not.toContain('minGain');
        assertStandalone(ADAPTER_PATH);
    });

    test('freezes the bridge declaration, protected bridge files and case policy into the run', async () => {
        const project = createProject();
        try {
            const needsInput = await prepare(project, 'needs-gain', improvementConfig({ defaults: {} }));
            expect(needsInput.status).toBe('needs-input');
            expect(needsInput.missingBindings).toEqual(['minGain']);

            const ready = await prepare(project, 'frozen');
            expect(ready.status).toBe('ready');
            const artifactRoot = '.spur/run/frozen-improvement-preparation';
            const contract = JSON.parse(readFileSync(join(project.root, String(ready.contractPath)), 'utf8')) as {
                metric: string;
                minGain: number;
                evaluator: { command: string; args: string[] };
                finalEvaluator: { command: string; args: string[] };
                inputPaths: string[];
                targetPaths: string[];
            };
            expect(contract.metric).toBe('maximize');
            expect(contract.minGain).toBe(FIXTURE_MIN_GAIN);
            expect(contract.targetPaths).toEqual([PROMPT]);
            // Task 1531's frozen argv contract: [adapter, bindings, cases], tune then final.
            expect(contract.evaluator.args.slice(1)).toEqual([`${artifactRoot}/bindings.json`, TUNING_CASES]);
            expect(contract.finalEvaluator.args.slice(1)).toEqual([`${artifactRoot}/bindings.json`, FINAL_CASES]);
            // Bridge scripts, their imported module, settings and cases are protected inputs; the
            // candidate prompt stays a target, never a protected input.
            expect(contract.inputPaths).toEqual(
                expect.arrayContaining([BRIDGE, DEPENDENCY, SETTINGS, TUNING_CASES, FINAL_CASES]),
            );
            expect(contract.inputPaths).not.toContain(PROMPT);

            const frozen = JSON.parse(
                readFileSync(join(project.root, artifactRoot, 'bindings.json'), 'utf8'),
            ) as Record<string, unknown>;
            expect(frozen).toMatchObject({
                maxCases: 10,
                execution: { args: [BRIDGE], identity: 'fixture-bridge@1' },
            });
            // The bridge command is CALLER-declared config (never host-derived); the frozen policy
            // carries exactly the binding field set and no host materialization detail beyond it.
            expect(frozen.execution).toEqual(projectBindings().execution);
            expect(Object.keys(frozen).sort()).toEqual(
                [
                    'execution',
                    'finalCases',
                    'inputPaths',
                    'maxCases',
                    'settingsPath',
                    'targetPath',
                    'tuningCases',
                ].sort(),
            );

            const record = JSON.parse(readFileSync(join(project.root, artifactRoot, 'resolution.json'), 'utf8')) as {
                outputFiles: Array<{ kind: 'generated' | 'project'; name: string; hash: string }>;
                semanticInput: { execution?: { identity: string | null }; bindings?: { maxCases?: number } };
            };
            const names = record.outputFiles.map((file) => file.name).sort();
            expect(names).toEqual(
                [
                    'adapter.mjs',
                    'bindings.json',
                    'effective-contract.json',
                    BRIDGE,
                    DEPENDENCY,
                    PROMPT,
                    SETTINGS,
                    TUNING_CASES,
                    FINAL_CASES,
                ].sort(),
            );
            // Declared bridge scripts/modules are hashed WITHOUT being executed or import-scanned.
            const fs = createNodeFileSystem(project.root);
            for (const file of record.outputFiles) {
                const path = join(project.root, file.kind === 'generated' ? artifactRoot : '', file.name);
                expect(await fileHash(fs, path)).toBe(file.hash);
            }
            expect(record.semanticInput.execution?.identity).toBe('fixture-bridge@1');
            expect(record.semanticInput.bindings?.maxCases).toBe(10);
        } finally {
            project.dispose();
        }
    });
});

describe('bundled structured-prompt adapter protocol', () => {
    test('sends the frozen request with the actual candidate prompt bytes into one serial bridge call per case', () => {
        const project = createProject({ prompt: WINNER_PROMPT });
        try {
            const result = runAdapter(project);
            expect(result.exitCode, result.stderr).toBe(0);
            const payload = adapterPayload(result.stdout);
            expect(payload.passed).toBe(true);
            expect(payload.score).toBe(1);
            expect(payload.unit).toBe('fraction-correct');
            expect(payload.metric).toBe('maximize');
            const diagnostics = payload.diagnostics as Record<string, unknown>;
            expect(diagnostics.caseCount).toBe(3);
            expect(diagnostics.exactCount).toBe(3);
            expect(diagnostics.mustPassCount).toBe(0);
            expect(diagnostics.shapeViolations).toBe(0);
            expect(diagnostics.scoringPolicy).toContain('mustPass');
            // Exactly one call per case, serial, no repeats inside the adapter.
            expect(diagnostics.bridgeCalls).toBe(3);
            expect(diagnostics.callBudget).toEqual({ caseCount: 3, callsPerInvocation: 3, maxCases: 10 });

            const promptBytes = readFileSync(join(project.root, PROMPT), 'utf8');
            expect(diagnostics.candidatePromptSha256).toBe(sha256(promptBytes));
            expect(diagnostics.candidatePromptBytes).toBe(promptBytes.length);

            const calls = bridgeCalls(project);
            expect(calls).toHaveLength(3);
            expect(calls.map((call) => call.request.caseId)).toEqual(['t1', 't2', 't3']);
            const settings = JSON.parse(readFileSync(join(project.root, SETTINGS), 'utf8')) as Record<string, unknown>;
            for (const call of calls) {
                // The frozen §8.4 request shape, nothing more.
                expect(Object.keys(call.request).sort()).toEqual([
                    'caseId',
                    'input',
                    'prompt',
                    'schemaVersion',
                    'settings',
                ]);
                expect(call.request.schemaVersion).toBe(1);
                // The prompt is the verbatim candidate file, not a transcript and not a rewrite.
                expect(call.request.prompt).toBe(promptBytes);
                expect(call.request.settings).toEqual(settings);
                // Literal argv from the bindings only: never built from prompt or case text.
                expect(call.argv).toEqual([join(project.root, BRIDGE)]);
                expect(call.argv.join(' ')).not.toContain('SCALE=');
            }
            expect(calls[0]?.request.input).toEqual({ value: 3 });
        } finally {
            project.dispose();
        }
    });

    test('scores the exact-match fraction and keeps hard shape, ordinary wrongness and mustPass separate', () => {
        const wrongValues = createProject({ prompt: BASELINE_PROMPT });
        const droppedKey = createProject({ prompt: NEGATIVE_PROMPT });
        const mustPassMiss = createProject({
            prompt: BASELINE_PROMPT,
            tuning: [
                { id: 't1', input: { value: 3 }, expected: { answer: 6, label: 'a' }, mustPass: true },
                { id: 't2', input: { value: 7 }, expected: { answer: 21, label: 'a' } },
                { id: 't3', input: { value: 11 }, expected: { answer: 33, label: 'a' } },
            ],
        });
        try {
            // Wrong ordinary values: a real measurement with a lowered score and passed=true.
            const wrong = adapterPayload(runAdapter(wrongValues).stdout);
            expect(wrong.passed).toBe(true);
            expect(wrong.score).toBe(0);
            const wrongDiagnostics = wrong.diagnostics as Record<string, unknown>;
            expect(wrongDiagnostics.shapeViolations).toBe(0);
            expect(wrongDiagnostics.perCase as Array<Record<string, unknown>>).toHaveLength(3);
            expect((wrongDiagnostics.perCase as Array<Record<string, unknown>>)[0]).toMatchObject({
                caseId: 't1',
                shape: 'ok',
                exact: false,
            });

            // Missing output key: hard structure, passed=false, no credit for that case.
            const dropped = adapterPayload(runAdapter(droppedKey).stdout);
            expect(dropped.passed).toBe(false);
            expect(dropped.score).toBe(0);
            const droppedDiagnostics = dropped.diagnostics as Record<string, unknown>;
            expect(droppedDiagnostics.shapeViolations).toBe(3);
            const mismatch = (droppedDiagnostics.perCase as Array<Record<string, unknown>>)[0] as {
                mismatches: Array<Record<string, unknown>>;
            };
            expect(mismatch.mismatches[0]).toMatchObject({ key: 'label', reason: 'missing-key' });

            // A failed mustPass case sets passed=false while accuracy stays a real fraction.
            const mustPass = adapterPayload(runAdapter(mustPassMiss).stdout);
            expect(mustPass.passed).toBe(false);
            expect(mustPass.score).toBeCloseTo(2 / 3, 10);
            const mustPassDiagnostics = mustPass.diagnostics as Record<string, unknown>;
            expect(mustPassDiagnostics.mustPassCount).toBe(1);
            expect(mustPassDiagnostics.mustPassFailures).toBe(1);
            expect(mustPassDiagnostics.shapeViolations).toBe(0);
        } finally {
            wrongValues.dispose();
            droppedKey.dispose();
            mustPassMiss.dispose();
        }
    });

    test('treats a malformed bridge envelope as no measurement, never as a zero score', () => {
        const malformed = createProject({ bridge: MALFORMED_BRIDGE_SOURCE });
        const extraField = createProject({ bridge: EXTRA_FIELD_BRIDGE_SOURCE });
        const badCost = createProject({ bridge: BAD_COST_BRIDGE_SOURCE });
        try {
            for (const [project, reason] of [
                [malformed, 'bridge-protocol'],
                [extraField, 'bridge-protocol'],
                [badCost, 'bridge-protocol'],
            ] as Array<[Project, string]>) {
                const result = runAdapter(project);
                expect(result.exitCode).toBe(1);
                const payload = adapterPayload(result.stdout);
                expect(payload.error).toBe('unavailable-measurement');
                expect(payload.reason).toBe(reason);
                expect(payload.score).toBeUndefined();
                expect(result.stderr).toContain('structured-prompt');
            }
        } finally {
            malformed.dispose();
            extraField.dispose();
            badCost.dispose();
        }
    });

    test('reports a bridge transport failure as no measurement instead of a fabricated zero', () => {
        const project = createProject({ bridge: FAILING_BRIDGE_SOURCE });
        try {
            const result = runAdapter(project);
            expect(result.exitCode).toBe(1);
            const payload = adapterPayload(result.stdout);
            expect(payload.reason).toBe('bridge-transport');
            expect(payload.score).toBeUndefined();
            expect(String(payload.detail)).toContain('exited 3');
        } finally {
            project.dispose();
        }
    });

    test('enforces the declared maxCases without truncating an oversized case document', () => {
        const project = createProject({
            tuning: [
                ...tuningCases(),
                { id: 't4', input: { value: 13 }, expected: { answer: 26, label: 'a' } },
                { id: 't5', input: { value: 17 }, expected: { answer: 34, label: 'a' } },
            ],
        });
        try {
            const result = runAdapter(project, { maxCases: 3 });
            expect(result.exitCode).toBe(1);
            const payload = adapterPayload(result.stdout);
            expect(payload.reason).toBe('max-cases-exceeded');
            expect(String(payload.detail)).toContain('maxCases is 3');
            expect(payload.score).toBeUndefined();
            // Nothing was measured: a silent truncation would have run three calls.
            expect(bridgeCalls(project)).toHaveLength(0);
        } finally {
            project.dispose();
        }
    });

    test('refuses an undeclared bridge script and a missing declared bridge input', () => {
        const undeclared = createProject();
        const missing = createProject();
        try {
            const undeclaredResult = runAdapter(undeclared, { inputPaths: [DEPENDENCY] });
            expect(undeclaredResult.exitCode).toBe(1);
            const undeclaredPayload = adapterPayload(undeclaredResult.stdout);
            expect(undeclaredPayload.reason).toBe('undeclared-bridge-file');
            expect(String(undeclaredPayload.detail)).toContain(BRIDGE);
            // The bridge was never executed: an undeclared script cannot be measured.
            expect(bridgeCalls(undeclared)).toHaveLength(0);

            const missingResult = runAdapter(missing, { inputPaths: [BRIDGE, DEPENDENCY, 'bridges/absent.mjs'] });
            expect(missingResult.exitCode).toBe(1);
            expect(adapterPayload(missingResult.stdout).reason).toBe('missing-file');
        } finally {
            undeclared.dispose();
            missing.dispose();
        }
    });

    test('requires a declared execution identity and keeps unknown per-call cost unknown', () => {
        const identity = createProject({ prompt: WINNER_PROMPT });
        const known = createProject({ prompt: WINNER_PROMPT, settings: { label: 'a', costUsd: 0.002 } });
        const unknown = createProject({ prompt: WINNER_PROMPT });
        try {
            const missingIdentity = runAdapter(identity, {
                execution: { command: process.execPath, args: [BRIDGE], identity: '  ' },
            });
            expect(missingIdentity.exitCode).toBe(1);
            expect(adapterPayload(missingIdentity.stdout).reason).toBe('invalid-bindings');

            // Every call reports a cost: the adapter sums them.
            const knownPayload = adapterPayload(runAdapter(known).stdout);
            expect(knownPayload.costUsd).toBeCloseTo(0.006, 10);
            // One unreported call keeps the total unknown: the engine must retain null, not a guess.
            const unknownPayload = adapterPayload(runAdapter(unknown).stdout);
            expect(Object.hasOwn(unknownPayload, 'costUsd')).toBe(false);
            expect((unknownPayload.diagnostics as Record<string, unknown>).costKnown).toBe(false);
        } finally {
            identity.dispose();
            known.dispose();
            unknown.dispose();
        }
    });

    test('refuses an invalid case document before calling the bridge', () => {
        const nonScalar = createProject({
            tuning: [{ id: 't1', input: { value: 3 }, expected: { answer: { nested: 6 }, label: 'a' } }],
        });
        const duplicates = createProject({
            tuning: [tuningCases()[0] as Record<string, unknown>, tuningCases()[0] as Record<string, unknown>],
        });
        const badMustPass = createProject({
            tuning: [{ id: 't1', input: { value: 3 }, expected: { answer: 6, label: 'a' }, mustPass: 'yes' }],
        });
        try {
            for (const project of [nonScalar, duplicates, badMustPass]) {
                const result = runAdapter(project);
                expect(result.exitCode).toBe(1);
                expect(adapterPayload(result.stdout).reason).toBe('invalid-cases');
                expect(bridgeCalls(project)).toHaveLength(0);
            }
        } finally {
            nonScalar.dispose();
            duplicates.dispose();
            badMustPass.dispose();
        }
    });
});

describe('structured-prompt experiment through the existing engine', () => {
    test('accepts a candidate prompt only after a measured accuracy gain and preserves every frozen byte', async () => {
        const project = createProject();
        const runId = 'prompt-accepted';
        try {
            const promptBytes = readFileSync(join(project.root, PROMPT), 'utf8');
            const tuningBytes = readFileSync(join(project.root, TUNING_CASES), 'utf8');
            const bridgeBytes = readFileSync(join(project.root, BRIDGE), 'utf8');
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({
                project,
                runId,
                contractPath,
                candidatePrompt: WINNER_PROMPT,
            });

            expect(outcome.initialize.ok).toBe(true);
            expect(outcome.calibrate?.ok).toBe(true);
            expect(outcome.evaluate?.ok).toBe(true);
            expect(outcome.finalize?.ok).toBe(true);
            const receipt = outcome.receipt as RunReceipt;
            expect(receipt.calibration).toBe('pass');
            expect(receipt.status).toBe('done');
            expect(receipt.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(receipt.attempts[0]?.reason).toBe('candidate passed correctness and minimum gain');

            // The imperfect baseline was MEASURED and passed hard correctness: no perfect-accuracy wall.
            expect(receipt.baseline.score).toBe(0);
            expect(receipt.baseline.passed).toBe(true);
            expect(receipt.baseline.costUsd).toBeNull();
            const measurement = receipt.attempts[0]?.measurement as Measurement;
            expect(measurement.passed).toBe(true);
            expect(measurement.score).toBe(1);
            const diagnostics = adapterPayload(measurement.samples[0]?.stdout ?? '').diagnostics as Record<
                string,
                unknown
            >;
            expect(diagnostics.unit).toBe('fraction-correct');
            expect(diagnostics.caseCount).toBe(3);
            expect(diagnostics.bridgeCalls).toBe(3);
            expect(receipt.finalValidation.verdict).toBe('pass');
            expect((receipt.finalValidation.winner as Measurement).score).toBe(1);
            expect((receipt.finalValidation.baseline as Measurement).score).toBe(0);

            // Candidate identity: the measured prompt bytes are the winner's, the project file is untouched.
            expect(readFileSync(join(project.root, PROMPT), 'utf8')).toBe(promptBytes);
            expect(readFileSync(join(project.root, TUNING_CASES), 'utf8')).toBe(tuningBytes);
            expect(readFileSync(join(project.root, BRIDGE), 'utf8')).toBe(bridgeBytes);
            expect(readFileSync(join(receipt.paths.incumbent, PROMPT), 'utf8')).toBe(WINNER_PROMPT);
            // The receipt names the exact candidate bytes that were measured on each call.
            expect(diagnostics.candidatePromptSha256).toBe(sha256(WINNER_PROMPT));
            expect(diagnostics.bridgeIdentity).toBe('fixture-bridge@1');
            // Declared repeated-case upper bound, exposed by the frozen preparation manifest.
            const callUpperBound = 1 * ((2 + 2) * 3 + 2 * 2);
            const resolution = JSON.parse(
                readFileSync(
                    join(project.root, '.spur', 'run', `${runId}-improvement-preparation`, 'resolution.json'),
                    'utf8',
                ),
            ) as { callBound?: { maximumCalls: number; repetitions: number; maxAttempts: number } };
            expect(resolution.callBound?.maximumCalls).toBe(callUpperBound);
            expect(resolution.callBound?.repetitions).toBe(1);
            expect(resolution.callBound?.maxAttempts).toBe(2);
            const calls = bridgeCalls(project).length;
            expect(calls).toBeGreaterThan(0);
            expect(calls).toBeLessThanOrEqual(callUpperBound);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('sums evaluator cost only when every bridge call reports it', async () => {
        const project = createProject({ settings: { label: 'a', costUsd: 0.002 } });
        const runId = 'prompt-cost';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({ project, runId, contractPath, finalize: false });
            const measurement = (outcome.receipt as RunReceipt).attempts[0]?.measurement as Measurement;
            expect(measurement.passed).toBe(true);
            // Three tuning cases at 0.002 each, one repetition.
            expect(measurement.costUsd).toBeCloseTo(0.006, 10);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('rejects a hard-incorrect candidate prompt without adopting it', async () => {
        const project = createProject();
        const runId = 'prompt-hard-incorrect';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({ project, runId, contractPath, candidatePrompt: NEGATIVE_PROMPT });
            const attempt = (outcome.receipt as RunReceipt).attempts[0];
            expect(attempt?.outcome).toBe('rejected');
            expect(attempt?.reason).toBe('candidate failed hard correctness');
            // A measured wrong structure keeps its real (zero) accuracy; it is not "no measurement".
            const failedMeasurement = (attempt as { measurement: Measurement }).measurement;
            expect(failedMeasurement.passed).toBe(false);
            expect(failedMeasurement.score).toBe(0);
            expect(readFileSync(join(project.root, PROMPT), 'utf8')).toBe(BASELINE_PROMPT);
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('fails final validation when a candidate only improves the tuning corpus', async () => {
        const project = createProject({ final: driftFinalCases() });
        const runId = 'prompt-final-drift';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({ project, runId, contractPath, candidatePrompt: FINAL_DRIFT_PROMPT });
            expect((outcome.receipt as RunReceipt).attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            // The baseline is exact on the final corpus; the winner regresses there.
            expect(((outcome.receipt as RunReceipt).finalValidation.baseline as Measurement).score).toBe(1);
            expect(((outcome.receipt as RunReceipt).finalValidation.winner as Measurement).score).toBe(0);
            expect((outcome.receipt as RunReceipt).finalValidation.verdict).toBe('fail');
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('keeps a malformed bridge protocol as no measurement instead of a baseline score', async () => {
        const project = createProject({ bridge: MALFORMED_BRIDGE_SOURCE });
        const runId = 'prompt-protocol';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({ project, runId, contractPath });
            expect(outcome.initialize.ok).toBe(false);
            expect(String(outcome.initialize.error)).toContain('baseline evaluation failed');
            // The engine keeps the adapter's nonzero exit as NO measurement; the bounded protocol
            // reason itself is asserted at the adapter level above.
            expect(String(outcome.initialize.error)).toContain('evaluator process failed');
            // No run state was published: an unavailable measurement never becomes a baseline score.
            expect(outcome.receipt).toBeNull();
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('refuses a bridge that writes candidate metadata into the snapshot', async () => {
        const project = createProject({
            bridge: modelBridgeSource(join(TMP_ROOT, 'unused-log.jsonl'), { metadata: true }),
        });
        const runId = 'prompt-metadata';
        try {
            const contractPath = await prepareContract(project, runId);
            const outcome = await driveRun({ project, runId, contractPath });
            expect(outcome.initialize.ok).toBe(false);
            expect(String(outcome.initialize.error)).toContain('baseline evaluation failed');
            expect(String(outcome.initialize.error)).toContain('candidate-notes.json');
            expect(outcome.receipt).toBeNull();
        } finally {
            project.dispose();
        }
    }, 180_000);

    test('leaves the ProcessExecutor deadline as the only watchdog', async () => {
        const pidFile = join(TMP_ROOT, `spur-structured-prompt-pids-${String(Date.now())}.json`);
        const project = createProject({ bridge: hangingBridgeSource(pidFile) });
        const runId = 'prompt-deadline';
        try {
            const contractPath = await prepareContract(
                project,
                runId,
                improvementConfig({
                    defaults: {
                        ...defaultTunables(),
                        maxAttempts: 1,
                        maxConsecutiveMisses: 1,
                        evaluationTimeoutMs: 15_000,
                    },
                }),
            );
            const runner = new MeasuredImprovementActionRunner(new NodeProcessExecutor());
            const startedAt = Date.now();
            const result = await runner.execute(
                { operation: 'initialize', contractPath },
                { runId, stateOrNodeId: 'start', workdir: project.root, vars: {}, env: {} },
            );
            const elapsed = Date.now() - startedAt;
            // The adapter adds no timer: the deadline is the engine's own, and it lands within its bound.
            expect(result.ok).toBe(false);
            expect(String(result.error)).toContain('baseline evaluation failed');
            expect(String(result.error)).toContain('evaluator process failed (timeout)');
            expect(elapsed).toBeLessThan(15_000 + 15_000);
            // A timed-out baseline publishes no run state and no scalar score.
            expect(existsSync(join(project.root, '.spur', 'run', `${runId}-measured-improvement`, 'state.json'))).toBe(
                false,
            );

            // No hanging descendant survives the group kill: the bridge records both pids before it blocks.
            const pids = JSON.parse(readFileSync(pidFile, 'utf8')) as { bridge: number; child: number };
            const alive = (pid: number): boolean => {
                try {
                    process.kill(pid, 0);
                    return true;
                } catch {
                    return false;
                }
            };
            const deadline = Date.now() + 10_000;
            while (Date.now() < deadline && (alive(pids.bridge) || alive(pids.child))) await Bun.sleep(100);
            expect(alive(pids.bridge)).toBe(false);
            expect(alive(pids.child)).toBe(false);
        } finally {
            project.dispose();
            rmSync(pidFile, { force: true });
        }
    }, 180_000);
});

describe('packaged asset discovery and execution', () => {
    test('executes the profile and adapter shipped in the bundled install layout', async () => {
        const installRoot = mkdtempSync(join(TMP_ROOT, 'spur-prompt-install-'));
        const packageRoot = join(installRoot, 'node_modules', '@gobing-ai', 'spur');
        const project = createProject();
        try {
            // 1. The published layout: bundled `config/` beside the CLI, resolved from the package root.
            mkdirSync(packageRoot, { recursive: true });
            await bundleConfig(join(packageRoot, 'config'), { sourceRoot: REPO_ROOT });
            const packagedAssets = join(packageRoot, 'config');
            const packagedAdapter = join(packagedAssets, 'improvement', 'evaluators', 'structured-prompt.mjs');
            expect(readFileSync(packagedAdapter, 'utf8')).toBe(readFileSync(ADAPTER_PATH, 'utf8'));
            assertStandalone(packagedAdapter);

            const packagedCatalog = await loadImprovementCatalog(createNodeFileSystem(packageRoot), packagedAssets);
            expect(packagedCatalog.get(PROFILE_ID)?.version).toBe(1);
            expect(packagedCatalog.get(PROFILE_ID)?.evaluatorAsset).toBe(
                'improvement/evaluators/structured-prompt.mjs',
            );

            // 2. Prepare through task 1531's application API against the PACKAGED asset root.
            const runId = 'installed-proof';
            const prepared = await prepareImprovement(profileRequest(runId), {
                projectRoot: project.root,
                assetsRoot: packagedAssets,
                improvement: improvementConfig(),
                fileSystem: createNodeFileSystem(project.root),
            });
            expect(prepared.status, prepared.warnings.join('; ')).toBe('ready');
            const artifactRoot = `.spur/run/${runId}-improvement-preparation`;
            expect(
                await fileHash(createNodeFileSystem(project.root), join(project.root, artifactRoot, 'adapter.mjs')),
            ).toBe(await fileHash(createNodeFileSystem(packageRoot), packagedAdapter));

            // 3. Execute the installed contract through the existing engine contract route.
            const outcome = await driveRun({ project, runId, contractPath: String(prepared.contractPath) });
            const receipt = outcome.receipt as RunReceipt;
            expect(receipt.calibration).toBe('pass');
            expect(receipt.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(receipt.finalValidation.verdict).toBe('pass');
            const recorded = (receipt.attempts[0] as { measurement: Measurement }).measurement.samples;
            const diagnostics = adapterPayload(recorded[0] === undefined ? '' : recorded[0].stdout)
                .diagnostics as Record<string, unknown>;
            expect(diagnostics.unit).toBe('fraction-correct');
            expect(diagnostics.bridgeCalls).toBe(3);
            // The packaged run measures the project's candidate bytes, never the checkout's.
            expect(readFileSync(join(project.root, PROMPT), 'utf8')).toBe(BASELINE_PROMPT);
            expect(readFileSync(join(receipt.paths.incumbent, PROMPT), 'utf8')).toBe(WINNER_PROMPT);
        } finally {
            project.dispose();
            rmSync(installRoot, { recursive: true, force: true });
        }
    }, 300_000);
});
