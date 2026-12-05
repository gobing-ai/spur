import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
    type WorkflowRunResult,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse, stringify } from 'yaml';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';
import type { ImprovementProfileRequest } from '../../src/workflow/improvement/prepare';

/**
 * Task 1534 (feature I64) — goal/profile entry, written before the workflow/action wiring.
 *
 * Goal interpretation is host work, not a deterministic NLP parser. These tests therefore start at
 * the typed profile request the command's skill submits, then exercise the real action, workflow,
 * adapters and child processes. Only candidate/negative edit actions are fixture drivers.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
// Real evaluator processes must not start inside a pathological per-user temp directory: on a host
// with tens of thousands of entries there, Bun's own startup exceeded the evaluator deadline.
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
const ASSETS_ROOT = join(REPO_ROOT, 'config');
const WORKFLOW_PATH = join(ASSETS_ROOT, 'workflows', 'measured-improvement.yaml');
const COMMAND_PATH = join(REPO_ROOT, 'plugins/sp/commands/dev-improve.md');
const SKILL_PATH = join(REPO_ROOT, 'plugins/sp/skills/measured-improvement/SKILL.md');

setDefaultTimeout(120_000);

const CODE_TARGET = 'src/hot-path.ts';
const CODE_TUNING = 'cases/code.tuning.json';
const CODE_FINAL = 'cases/code.final.json';
const PROMPT_TARGET = 'prompts/system.md';
const PROMPT_TUNING = 'cases/prompt.tuning.json';
const PROMPT_FINAL = 'cases/prompt.final.json';
const PROMPT_BRIDGE = 'bridges/model.mjs';

interface Project {
    root: string;
    dispose(): void;
}

interface RunOutcome {
    result: WorkflowRunResult;
    persistence: MemoryWorkflowPersistenceAdapter;
}

function write(root: string, path: string, content: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
}

function project(): Project {
    const root = mkdtempSync(join(TMP_ROOT, 'spur-goal-entry-'));
    return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

function definition(): StateMachineWorkflowDef {
    return parse(readFileSync(WORKFLOW_PATH, 'utf8')) as StateMachineWorkflowDef;
}

function expected(values: number[]): { total: number; weight: number } {
    let total = 0;
    let weight = 1;
    for (const value of values) {
        total += value;
        weight = (weight * 31 + (value & 0xffff)) % 1_000_003;
    }
    return { total, weight };
}

function codeCases(prefix: string, lengths: number[]): string {
    return JSON.stringify(
        lengths.map((length, index) => {
            const values = Array.from({ length }, (_unused, position) => (position * 7 + index * 13) % 97);
            return { id: `${prefix}-${index + 1}`, input: { values }, expected: expected(values) };
        }),
    );
}

const CODE_BASELINE = `export default async function summarize(input: { values: number[] }) {
    await Bun.sleep(2);
    let total = 0;
    let first = 1;
    let second = 1;
    for (const value of input.values) {
        total += value;
        first = (first * 31 + (value & 0xffff)) % 1000003;
    }
    await Bun.sleep(2);
    for (const value of input.values) second = (second * 31 + (value & 0xffff)) % 1000003;
    return { total, weight: (first + second) / 2 };
}
`;

const CODE_WINNER = `export default async function summarize(input: { values: number[] }) {
    await Bun.sleep(2);
    let total = 0;
    let weight = 1;
    for (const value of input.values) {
        total += value;
        weight = (weight * 31 + (value & 0xffff)) % 1000003;
    }
    return { total, weight };
}
`;

const CODE_WRONG = CODE_WINNER.replace('return { total, weight };', 'return { total: total + 1, weight };');
const CODE_NEGATIVE = CODE_WRONG;

function populateCode(root: string, target = CODE_BASELINE): void {
    write(root, CODE_TARGET, target);
    write(root, CODE_TUNING, codeCases('t', [4, 5, 6]));
    write(root, CODE_FINAL, codeCases('f', [7, 8]));
}

const PROMPT_BASELINE = 'Return a JSON object with the scaled answer.\nSCALE=3\n';
const PROMPT_WINNER = 'Return a JSON object with the scaled answer.\nSCALE=2\n';
const PROMPT_NEGATIVE = `${PROMPT_WINNER}MALFORMED\n`;

function promptCases(prefix: string, values: number[]): string {
    return JSON.stringify(
        values.map((value, index) => ({
            id: `${prefix}-${index + 1}`,
            input: { value },
            expected: { answer: value * 2 },
        })),
    );
}

const BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
const request = JSON.parse(readFileSync(0, 'utf8'));
const match = /SCALE=(-?\\d+)/.exec(String(request.prompt));
const scale = match === null ? 1 : Number(match[1]);
const value = Number(request.input.value);
if (String(request.prompt).includes('MALFORMED')) {
    process.stdout.write(JSON.stringify({ output: 'not-an-object' }) + '\\n');
} else {
    process.stdout.write(JSON.stringify({ output: { answer: value * scale } }) + '\\n');
}
`;

const FAILING_BRIDGE_SOURCE = `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
process.stderr.write('fixture bridge unavailable\\n');
process.exitCode = 7;
`;

function populatePrompt(root: string, prompt = PROMPT_BASELINE, bridge = BRIDGE_SOURCE): void {
    write(root, PROMPT_TARGET, prompt);
    write(root, PROMPT_BRIDGE, bridge);
    write(root, PROMPT_TUNING, promptCases('t', [3, 7, 11]));
    write(root, PROMPT_FINAL, promptCases('f', [61, 71]));
}

function defaults(overrides: Partial<NonNullable<ImprovementProfileEntry['defaults']>> = {}) {
    return {
        minGain: 0,
        repetitions: 1,
        maxAttempts: 1,
        maxWallClockMs: 120_000,
        evaluationTimeoutMs: 20_000,
        maxConsecutiveMisses: 1,
        ...overrides,
    };
}

function codeBindings(): Record<string, unknown> {
    return {
        targetPath: CODE_TARGET,
        tuningCases: CODE_TUNING,
        finalCases: CODE_FINAL,
        inputPaths: [],
        warmupIterations: 1,
        iterationsPerSample: 4,
        sampleCount: 3,
        maxRelativeSpread: 1,
    };
}

function promptBindings(bridge = PROMPT_BRIDGE): Record<string, unknown> {
    return {
        targetPath: PROMPT_TARGET,
        tuningCases: PROMPT_TUNING,
        finalCases: PROMPT_FINAL,
        inputPaths: [PROMPT_BRIDGE],
        execution: { command: process.execPath, args: [bridge], identity: 'goal-entry-fixture@1' },
        maxCases: 10,
    };
}

function configFor(kind: 'code-latency' | 'structured-prompt'): ImprovementConfig {
    return {
        profiles: {
            [kind]: {
                version: 1,
                defaults: defaults(
                    kind === 'structured-prompt'
                        ? { minGain: 0.1, maxWallClockMs: 240_000, evaluationTimeoutMs: 60_000 }
                        : {},
                ),
                bindings: kind === 'code-latency' ? codeBindings() : promptBindings(),
            },
        },
    };
}

function profileRequest(kind: 'code-latency' | 'structured-prompt'): Omit<ImprovementProfileRequest, 'runId'> {
    return {
        mode: 'profile',
        profileId: kind,
        targetPaths: [kind === 'code-latency' ? CODE_TARGET : PROMPT_TARGET],
    };
}

function runner(
    root: string,
    improvement: ImprovementConfig,
    processExecutor: ProcessExecutor = new NodeProcessExecutor(),
) {
    return new MeasuredImprovementActionRunner(processExecutor, createNodeFileSystem(root), {
        assetsRoot: ASSETS_ROOT,
        improvement,
    });
}

function context(root: string, runId: string) {
    return { runId, stateOrNodeId: 'prepare', workdir: root, vars: {}, env: {} };
}

interface EditFixture {
    kind: 'code-latency' | 'structured-prompt' | 'custom';
    negative: string;
    candidates: string[];
    pauseAtNegative?: boolean;
}

async function runWorkflow(
    root: string,
    runId: string,
    improvement: ImprovementConfig,
    edits: EditFixture,
    vars: Record<string, string>,
    dryRun = false,
): Promise<RunOutcome> {
    const host = createDefaultWorkflowEngineHost();
    const executor = new NodeProcessExecutor();
    host.registerAction(runner(root, improvement, executor), 'builtin');
    host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
    let candidate = 0;
    host.registerAction(
        {
            kind: 'agent.run',
            async execute(options, actionContext) {
                if (edits.pauseAtNegative === true && actionContext.stateOrNodeId === 'negative-control') {
                    return { ok: true, pause: true };
                }
                const negative = actionContext.stateOrNodeId === 'negative-control';
                const directory = String(
                    negative ? actionContext.vars.__negativeDir : actionContext.vars.__candidateDir,
                );
                const target =
                    edits.kind === 'code-latency'
                        ? CODE_TARGET
                        : edits.kind === 'structured-prompt'
                          ? PROMPT_TARGET
                          : 'target.txt';
                const source = negative
                    ? edits.negative
                    : (edits.candidates[Math.min(candidate, edits.candidates.length - 1)] ?? edits.negative);
                if (!negative) candidate += 1;
                writeFileSync(join(directory, target), source);
                writeFileSync(String(options.expectFile), JSON.stringify({ hypothesis: 'goal-entry fixture edit' }));
                return { ok: true };
            },
        },
        'builtin',
    );
    const persistence = new MemoryWorkflowPersistenceAdapter();
    const result = await new StateMachineDriver({ host, persistence }).run(definition(), {
        runId,
        workdir: root,
        vars: { __runId: runId, ...vars },
        dryRun,
    });
    return { result, persistence };
}

function receipt(root: string, runId: string) {
    return JSON.parse(readFileSync(join(root, '.spur/run', `${runId}-measured-improvement`, 'state.json'), 'utf8')) as {
        calibration: string;
        attempts: Array<{ outcome: string }>;
        finalValidation: { verdict: string };
        paths: { incumbent: string };
    };
}

describe('goal/profile command contract', () => {
    test('freezes every mode, semantic conflict, resume boundary and nonrecursive private edit route', () => {
        const command = readFileSync(COMMAND_PATH, 'utf8');
        const skill = readFileSync(SKILL_PATH, 'utf8');
        for (const flag of ['--target <file>', '--profile <id>', '--overrides <json-object>']) {
            expect(command).toContain(flag);
        }
        expect(command).toMatch(/argument-hint:.*\[goal\]/);
        expect(command).toContain('repeatable');
        expect(command).toContain('{defaults?,bindings?}');
        expect(command).toMatch(/--contract[^\n]+rejects|rejects[^\n]+--contract/);
        expect(command).toMatch(/--resume[^\n]+semantic|semantic[^\n]+--resume/);
        expect(skill).toContain('preparationRequest');
        expect(skill).toContain('profileId');
        expect(skill).toContain('__improvementPreparationStatus');
        expect(skill).toContain('__improvementPreparationReason');
        expect(skill).toContain('repair-required');
        expect(skill).toContain('baseline-unavailable');
        expect(skill).toMatch(/No deterministic|no deterministic/);
        expect(skill).toMatch(/zero routine confirmations|no routine (yes\/no )?confirmation/i);
        expect(skill).toContain('call-bound');
        expect(skill).toMatch(/--edit[^\n]+never|never[^\n]+--edit/);
    });
});

describe('deterministic preparation operation', () => {
    test('injects context run id, materializes a profile and refuses conflicting identities before effects', async () => {
        const fixture = project();
        populateCode(fixture.root);
        try {
            const action = runner(fixture.root, configFor('code-latency'));
            const request = profileRequest('code-latency');
            const ready = await action.execute(
                { operation: 'prepare', preparationRequest: JSON.stringify(request), profileId: 'code-latency' },
                context(fixture.root, 'goal-ready'),
            );
            expect(ready.ok).toBe(true);
            expect(ready.data).toMatchObject({ operation: 'prepare', status: 'ready', reasonCode: 'ready' });
            expect(ready.setVars).toMatchObject({
                contractPath: '.spur/run/goal-ready-improvement-preparation/effective-contract.json',
                __improvementPreparationStatus: 'ready',
                __improvementPreparationReason: 'ready',
            });
            expect(existsSync(join(fixture.root, String(ready.setVars?.contractPath)))).toBe(true);

            for (const conflict of [
                {
                    options: {
                        operation: 'prepare',
                        preparationRequest: JSON.stringify({ ...request, runId: 'someone-else' }),
                    },
                    runId: 'run-conflict',
                },
                {
                    options: {
                        operation: 'prepare',
                        preparationRequest: JSON.stringify(request),
                        profileId: 'structured-prompt',
                    },
                    runId: 'profile-conflict',
                },
                {
                    options: {
                        operation: 'prepare',
                        preparationRequest: JSON.stringify(request),
                        contractPath: 'authored.json',
                    },
                    runId: 'mode-conflict',
                },
                {
                    options: { operation: 'prepare', preparationRequest: '', profileId: 'code-latency' },
                    runId: 'empty-conflict',
                },
            ]) {
                const rejected = await action.execute(conflict.options, context(fixture.root, conflict.runId));
                expect(rejected.ok).toBe(true);
                expect(rejected.data).toMatchObject({ status: 'invalid', reasonCode: 'invalid-request' });
                expect(rejected.setVars?.__improvementPreparationStatus).toBe('invalid');
                expect(existsSync(join(fixture.root, `.spur/run/${conflict.runId}-improvement-preparation`))).toBe(
                    false,
                );
            }
        } finally {
            fixture.dispose();
        }
    });

    test('returns needs-input/unavailable and strict override errors without a hidden preparation process', async () => {
        const fixture = project();
        populateCode(fixture.root);
        let processCalls = 0;
        const noProcesses: ProcessExecutor = {
            run: async () => {
                processCalls += 1;
                throw new Error('preparation spawned a process');
            },
            runStreaming: () => {
                processCalls += 1;
                throw new Error('preparation spawned a streaming process');
            },
        };
        try {
            const incomplete = configFor('code-latency');
            const entry = incomplete.profiles?.['code-latency'];
            expect(entry).toBeDefined();
            if (entry !== undefined) {
                entry.defaults = { ...entry.defaults, minGain: undefined };
                entry.bindings = { targetPath: CODE_TARGET };
            }
            const action = runner(fixture.root, incomplete, noProcesses);
            const missing = await action.execute(
                { operation: 'prepare', preparationRequest: JSON.stringify(profileRequest('code-latency')) },
                context(fixture.root, 'needs-input'),
            );
            expect(missing.data).toMatchObject({ status: 'needs-input', reasonCode: 'missing-binding' });
            expect(missing.data?.missingBindings).toEqual(['minGain']);

            const missingCasesConfig = configFor('code-latency');
            const missingCasesEntry = missingCasesConfig.profiles?.['code-latency'];
            if (missingCasesEntry !== undefined) missingCasesEntry.bindings = { targetPath: CODE_TARGET };
            const missingCases = await runner(fixture.root, missingCasesConfig, noProcesses).execute(
                { operation: 'prepare', preparationRequest: JSON.stringify(profileRequest('code-latency')) },
                context(fixture.root, 'needs-cases'),
            );
            expect(missingCases.data).toMatchObject({ status: 'needs-input', reasonCode: 'missing-binding' });
            expect(missingCases.data?.missingBindings).toEqual(['finalCases', 'tuningCases']);

            const wrongType = await action.execute(
                {
                    operation: 'prepare',
                    preparationRequest: JSON.stringify({
                        ...profileRequest('code-latency'),
                        overrides: { defaults: { maxAttempts: '2' } },
                    }),
                },
                context(fixture.root, 'wrong-type'),
            );
            expect(wrongType.data).toMatchObject({ status: 'invalid', reasonCode: 'invalid-config' });

            const assets = mkdtempSync(join(TMP_ROOT, 'spur-goal-assets-'));
            try {
                write(
                    assets,
                    'improvement/profiles/code-latency.json',
                    readFileSync(join(ASSETS_ROOT, 'improvement/profiles/code-latency.json'), 'utf8'),
                );
                const unavailable = await new MeasuredImprovementActionRunner(
                    noProcesses,
                    createNodeFileSystem(fixture.root),
                    { assetsRoot: assets, improvement: configFor('code-latency') },
                ).execute(
                    { operation: 'prepare', preparationRequest: JSON.stringify(profileRequest('code-latency')) },
                    context(fixture.root, 'asset-unavailable'),
                );
                expect(unavailable.data).toMatchObject({
                    status: 'unavailable',
                    reasonCode: 'missing-evaluator-asset',
                });
            } finally {
                rmSync(assets, { recursive: true, force: true });
            }
            expect(processCalls).toBe(0);
        } finally {
            fixture.dispose();
        }
    });

    test('dry-run preserves the existing no-action route without preparation artifacts', async () => {
        const fixture = project();
        populateCode(fixture.root);
        try {
            const outcome = await runWorkflow(
                fixture.root,
                'dry-goal',
                configFor('code-latency'),
                { kind: 'code-latency', negative: CODE_NEGATIVE, candidates: [CODE_WINNER] },
                {
                    preparationRequest: JSON.stringify(profileRequest('code-latency')),
                    profileId: 'code-latency',
                },
                true,
            );
            // Dry-run executes no actions; as on the pre-existing graph it reaches the first skipped
            // agent edit and reports failed-agent. The preparation-specific guarantee is that no
            // preparation artifacts or evaluator state are created on the way there.
            expect(outcome.result.status).toBe('failed');
            expect(outcome.result.reason).toBe('failed-agent');
            expect(outcome.persistence.actionRuns).toHaveLength(0);
            expect(existsSync(join(fixture.root, '.spur/run/dry-goal-improvement-preparation'))).toBe(false);
            expect(existsSync(join(fixture.root, '.spur/run/dry-goal-measured-improvement'))).toBe(false);
        } finally {
            fixture.dispose();
        }
    });
});

describe('visible baseline qualification and diagnostics', () => {
    test('hard-incorrect profile baselines are repair-required; explicit callers retain the old failure shape', async () => {
        const fixture = project();
        populateCode(fixture.root, CODE_WRONG);
        try {
            const action = runner(fixture.root, configFor('code-latency'));
            const request = profileRequest('code-latency');
            const prepared = await action.execute(
                { operation: 'prepare', preparationRequest: JSON.stringify(request), profileId: 'code-latency' },
                context(fixture.root, 'incorrect-profile'),
            );
            expect(prepared.data?.status).toBe('ready');
            const initialized = await action.execute(
                {
                    operation: 'initialize',
                    contractPath: prepared.setVars?.contractPath,
                    profileId: 'code-latency',
                },
                context(fixture.root, 'incorrect-profile'),
            );
            expect(initialized.ok).toBe(false);
            expect(initialized.data).toMatchObject({ reasonCode: 'repair-required', status: 'repair-required' });
            expect(initialized.error).toContain('baseline evaluation failed:');

            write(fixture.root, 'custom-grader.mjs', 'console.log(JSON.stringify({score: 0, passed: false}));\n');
            write(fixture.root, 'target.txt', 'baseline');
            const contract = {
                targetPaths: ['target.txt'],
                inputPaths: [],
                evaluatorPaths: ['custom-grader.mjs'],
                evaluator: { command: process.execPath, args: ['custom-grader.mjs'] },
                metric: 'maximize',
                ...defaults(),
            };
            write(fixture.root, 'explicit.json', JSON.stringify(contract));
            const explicit = await new MeasuredImprovementActionRunner().execute(
                { operation: 'initialize', contractPath: 'explicit.json' },
                context(fixture.root, 'incorrect-explicit'),
            );
            expect(explicit.ok).toBe(false);
            expect(explicit.data).toBeUndefined();
            expect(explicit.error).toContain('baseline evaluation failed: hard correctness failed');
        } finally {
            fixture.dispose();
        }
    });

    test('unavailable profile measurement is not repair-required and admits no negative/candidate stage', async () => {
        const fixture = project();
        populatePrompt(fixture.root, PROMPT_BASELINE, FAILING_BRIDGE_SOURCE);
        try {
            const action = runner(fixture.root, configFor('structured-prompt'));
            const prepared = await action.execute(
                {
                    operation: 'prepare',
                    preparationRequest: JSON.stringify(profileRequest('structured-prompt')),
                    profileId: 'structured-prompt',
                },
                context(fixture.root, 'unavailable-baseline'),
            );
            expect(prepared.data?.status).toBe('ready');
            const initialized = await action.execute(
                {
                    operation: 'initialize',
                    contractPath: prepared.setVars?.contractPath,
                    profileId: 'structured-prompt',
                },
                context(fixture.root, 'unavailable-baseline'),
            );
            expect(initialized.ok).toBe(false);
            expect(initialized.data).toMatchObject({ reasonCode: 'baseline-unavailable', status: 'unavailable' });
            expect(initialized.data?.reasonCode).not.toBe('repair-required');
            expect(
                existsSync(join(fixture.root, '.spur/run/unavailable-baseline-measured-improvement/state.json')),
            ).toBe(false);
        } finally {
            fixture.dispose();
        }
    });
});

describe('real prepared engine/process flows', () => {
    test('code goal request prepares, visibly qualifies and executes the real code-latency adapter', async () => {
        const fixture = project();
        populateCode(fixture.root);
        const original = readFileSync(join(fixture.root, CODE_TARGET), 'utf8');
        try {
            const outcome = await runWorkflow(
                fixture.root,
                'code-goal',
                configFor('code-latency'),
                { kind: 'code-latency', negative: CODE_NEGATIVE, candidates: [CODE_WINNER] },
                {
                    preparationRequest: JSON.stringify(profileRequest('code-latency')),
                    profileId: 'code-latency',
                },
            );
            expect(outcome.result.status, JSON.stringify(outcome.result)).toBe('done');
            expect(outcome.result.finalState).toBe('done');
            const state = receipt(fixture.root, 'code-goal');
            expect(state.calibration).toBe('pass');
            expect(state.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(state.finalValidation.verdict).toBe('pass');
            expect(readFileSync(join(state.paths.incumbent, CODE_TARGET), 'utf8')).toBe(CODE_WINNER);
            expect(readFileSync(join(fixture.root, CODE_TARGET), 'utf8')).toBe(original);
            const operations = outcome.persistence.actionRuns.map((row) => row.node);
            expect(operations[0]).toBe('prepare');
            expect(operations.filter((node) => node === 'start')).toHaveLength(1);
            expect(operations.filter((node) => node === 'calibrate')).toHaveLength(1);
            const resolution = JSON.parse(
                readFileSync(join(fixture.root, '.spur/run/code-goal-improvement-preparation/resolution.json'), 'utf8'),
            ) as { profileSnapshot: { unit: string; aggregation: string }; resolutionIdentity: string };
            expect(resolution.profileSnapshot).toMatchObject({ unit: 'ms/call', aggregation: 'median' });
            expect(resolution.resolutionIdentity).toMatch(/^[a-f0-9]{64}$/);
        } finally {
            fixture.dispose();
        }
    });

    test('prompt profile request prepares, visibly qualifies and executes real adapter/bridge processes', async () => {
        const fixture = project();
        populatePrompt(fixture.root);
        const original = readFileSync(join(fixture.root, PROMPT_TARGET), 'utf8');
        try {
            const outcome = await runWorkflow(
                fixture.root,
                'prompt-profile',
                configFor('structured-prompt'),
                { kind: 'structured-prompt', negative: PROMPT_NEGATIVE, candidates: [PROMPT_WINNER] },
                {
                    preparationRequest: JSON.stringify(profileRequest('structured-prompt')),
                    profileId: 'structured-prompt',
                },
            );
            expect(outcome.result.status, JSON.stringify(outcome.result)).toBe('done');
            expect(outcome.result.finalState).toBe('done');
            const state = receipt(fixture.root, 'prompt-profile');
            expect(state.calibration).toBe('pass');
            expect(state.attempts.map((attempt) => attempt.outcome)).toEqual(['accepted']);
            expect(state.finalValidation.verdict).toBe('pass');
            expect(readFileSync(join(state.paths.incumbent, PROMPT_TARGET), 'utf8')).toBe(PROMPT_WINNER);
            expect(readFileSync(join(fixture.root, PROMPT_TARGET), 'utf8')).toBe(original);
            const resolution = JSON.parse(
                readFileSync(
                    join(fixture.root, '.spur/run/prompt-profile-improvement-preparation/resolution.json'),
                    'utf8',
                ),
            ) as {
                callBound: {
                    maximumCalls: number;
                    tuningCases: number;
                    finalCases: number;
                    formula: string;
                    repetitions: number;
                    maxAttempts: number;
                };
            };
            expect(resolution.callBound).toEqual({
                formula: 'repetitions*((2+maxAttempts)*tuningCases+2*finalCases)',
                repetitions: 1,
                maxAttempts: 1,
                tuningCases: 3,
                finalCases: 2,
                maximumCalls: 13,
            });
        } finally {
            fixture.dispose();
        }
    });

    test('empty preparationRequest preserves explicit JSON/YAML custom-argv workflows', async () => {
        for (const format of ['json', 'yaml'] as const) {
            const fixture = project();
            write(fixture.root, 'target.txt', '1');
            write(
                fixture.root,
                'grader.mjs',
                `import { readFileSync } from 'node:fs';
const value = readFileSync('target.txt', 'utf8');
const score = value.includes('2') ? 2 : value.includes('0') ? 0 : 1;
console.log(JSON.stringify({ score, passed: score > 0 }));
`,
            );
            const contract = {
                targetPaths: ['target.txt'],
                inputPaths: [],
                evaluatorPaths: ['grader.mjs'],
                evaluator: { command: process.execPath, args: ['grader.mjs'] },
                metric: 'maximize',
                ...defaults({ minGain: 0.1, maxAttempts: 1 }),
            };
            const contractPath = `contract.${format}`;
            write(fixture.root, contractPath, format === 'json' ? JSON.stringify(contract) : stringify(contract));
            try {
                const outcome = await runWorkflow(
                    fixture.root,
                    `explicit-${format}`,
                    { profiles: {} },
                    { kind: 'custom', negative: '0', candidates: ['2'] },
                    { contractPath, preparationRequest: '' },
                );
                expect(outcome.result.status, JSON.stringify(outcome.result)).toBe('done');
                expect(outcome.result.finalState).toBe('done');
                expect(receipt(fixture.root, `explicit-${format}`).attempts[0]?.outcome).toBe('accepted');
                expect(readFileSync(join(fixture.root, 'target.txt'), 'utf8')).toBe('1');
                expect(existsSync(join(fixture.root, `.spur/run/explicit-${format}-improvement-preparation`))).toBe(
                    false,
                );
            } finally {
                fixture.dispose();
            }
        }
    });

    test('unsafe interrupted-entry replay is refused rather than preparing or editing again', async () => {
        const fixture = project();
        populateCode(fixture.root);
        try {
            const host = createDefaultWorkflowEngineHost();
            const executor = new NodeProcessExecutor();
            host.registerAction(runner(fixture.root, configFor('code-latency'), executor), 'builtin');
            host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
            host.registerAction(
                {
                    kind: 'agent.run',
                    execute: async () => ({ ok: true, pause: true }),
                },
                'builtin',
            );
            const persistence = new MemoryWorkflowPersistenceAdapter();
            const driver = new StateMachineDriver({ host, persistence });
            const runId = 'unsafe-resume';
            const paused = await driver.run(definition(), {
                runId,
                workdir: fixture.root,
                vars: {
                    __runId: runId,
                    preparationRequest: JSON.stringify(profileRequest('code-latency')),
                    profileId: 'code-latency',
                },
            });
            expect(paused.status).toBe('paused');
            const run = persistence.runs.get(runId);
            expect(run).toBeDefined();
            if (run !== undefined) persistence.runs.set(runId, { ...run, status: 'interrupted' });
            const before = persistence.actionRuns.length;
            await expect(
                driver.resume(definition(), runId, 'negative-control', undefined, { resumeMode: 'rerun-enter' }),
            ).rejects.toThrow('Cannot rerun-resume into state "negative-control"');
            expect(persistence.actionRuns.length).toBe(before);
        } finally {
            fixture.dispose();
        }
    });
});
