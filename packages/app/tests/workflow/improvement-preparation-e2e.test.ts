import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ImprovementConfig } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parseImprovementProfileDefinition } from '../../src/workflow/improvement/contract';
import {
    type ImprovementOverrides,
    type ImprovementPreparationRecord,
    type ImprovementProfileRequest,
    prepareImprovement,
    resolveImprovement,
} from '../../src/workflow/improvement/prepare';

/**
 * Task 1531 (feature I64) — qualified improvement preparation, filesystem E2E.
 *
 * Profile mode resolves bundled -> merged-config -> run-override settings into one atomic,
 * idempotent managed contract; explicit JSON/YAML mode keeps its original identity and receives
 * nothing. Nothing here may execute an evaluator: the fixture adapter writes a marker file when
 * it runs, so the marker's absence is direct proof that preparation spawns no subprocess.
 */

const ARTIFACT_DIR = '.spur/run/run-1-improvement-preparation';

const LATENCY_ADAPTER = [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync(new URL('./executed.marker', import.meta.url), 'preparation must not run the adapter');",
    'export default {};',
    '',
].join('\n');

const PROMPT_ADAPTER = 'export default {};\n';

interface Fixture {
    projectRoot: string;
    assetsRoot: string;
    dispose(): void;
}

interface WrittenContract {
    targetPaths: string[];
    inputPaths: string[];
    evaluatorPaths: string[];
    evaluator: { command: string; args: string[] };
    finalEvaluator?: { command: string; args: string[] };
    metric: string;
    minGain: number;
    repetitions: number;
    maxAttempts: number;
    maxWallClockMs: number;
    evaluationTimeoutMs: number;
    maxConsecutiveMisses: number;
}

interface WrittenBindings {
    targetPath: string;
    tuningCases: string;
    finalCases: string;
    inputPaths: string[];
    execution: { command: string; args: string[]; identity: string };
}

function writeFile(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
}

function latencyDescriptor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        id: 'code-latency',
        version: 2,
        kind: 'code-latency',
        evaluatorAsset: 'improvement/evaluators/code-latency.mjs',
        metric: 'minimize',
        unit: 'ms/call',
        aggregation: 'median',
        defaults: {
            repetitions: 1,
            maxAttempts: 2,
            maxWallClockMs: 60_000,
            evaluationTimeoutMs: 1_000,
            maxConsecutiveMisses: 2,
        },
        requiredBindings: ['targetPath', 'tuningCases', 'finalCases'],
        ...overrides,
    };
}

function promptDescriptor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        id: 'structured-prompt',
        version: 1,
        kind: 'structured-prompt',
        evaluatorAsset: 'improvement/evaluators/structured-prompt.mjs',
        metric: 'maximize',
        unit: 'fraction-correct',
        aggregation: 'fraction',
        defaults: {
            minGain: 0.05,
            repetitions: 1,
            maxAttempts: 2,
            maxWallClockMs: 60_000,
            evaluationTimeoutMs: 1_000,
            maxConsecutiveMisses: 2,
        },
        requiredBindings: ['targetPath', 'tuningCases', 'finalCases', 'execution'],
        ...overrides,
    };
}

function fixture(options: { descriptors?: Record<string, unknown>[]; adapters?: boolean } = {}): Fixture {
    const projectRoot = mkdtempSync(join(tmpdir(), 'spur-improvement-project-'));
    const assetsRoot = mkdtempSync(join(tmpdir(), 'spur-improvement-assets-'));
    writeFile(join(projectRoot, 'src/target.ts'), 'export default (input: number) => input;\n');
    writeFile(join(projectRoot, 'src/other.ts'), 'export default (input: number) => input + 1;\n');
    writeFile(join(projectRoot, 'cases/tuning.json'), '[{"id":"t1","input":1,"expected":1}]\n');
    writeFile(join(projectRoot, 'cases/final.json'), '[{"id":"f1","input":2,"expected":2}]\n');
    writeFile(join(projectRoot, 'prompts/prompt.md'), 'answer the question\n');
    writeFile(join(projectRoot, 'prompts/settings.json'), '{"temperature":0}\n');
    writeFile(join(projectRoot, 'prompts/context.md'), 'reference context\n');
    for (const descriptor of options.descriptors ?? [latencyDescriptor(), promptDescriptor()]) {
        writeFile(
            join(assetsRoot, 'improvement/profiles', `${String(descriptor.id)}.json`),
            `${JSON.stringify(descriptor, null, 4)}\n`,
        );
    }
    if (options.adapters !== false) {
        writeFile(join(assetsRoot, 'improvement/evaluators/code-latency.mjs'), LATENCY_ADAPTER);
        writeFile(join(assetsRoot, 'improvement/evaluators/structured-prompt.mjs'), PROMPT_ADAPTER);
    }
    return {
        projectRoot,
        assetsRoot,
        dispose: () => {
            rmSync(projectRoot, { recursive: true, force: true });
            rmSync(assetsRoot, { recursive: true, force: true });
        },
    };
}

function latencyConfig(entry: Record<string, unknown> = {}): ImprovementConfig {
    return {
        profiles: {
            'code-latency': {
                version: 2,
                defaults: { minGain: 0.05 },
                bindings: {
                    targetPath: 'src/target.ts',
                    tuningCases: 'cases/tuning.json',
                    finalCases: 'cases/final.json',
                },
                ...entry,
            },
        },
    };
}

function promptConfig(entry: Record<string, unknown> = {}): ImprovementConfig {
    return {
        profiles: {
            'structured-prompt': {
                version: 1,
                bindings: {
                    targetPath: 'prompts/prompt.md',
                    tuningCases: 'cases/tuning.json',
                    finalCases: 'cases/final.json',
                    inputPaths: ['prompts/settings.json', 'prompts/context.md'],
                    execution: { command: 'bridge', args: ['--mode', 'json'], identity: 'bridge@1' },
                },
                ...entry,
            },
        },
    };
}

function latencyRequest(overrides: Partial<ImprovementProfileRequest> = {}): ImprovementProfileRequest {
    return { mode: 'profile', runId: 'run-1', profileId: 'code-latency', targetPaths: ['src/target.ts'], ...overrides };
}

function readJson<T>(path: string): T {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Run `build` while the process reports `execPath` as its runtime binary (another host). */
async function withProcessExecPath<T>(execPath: string, build: () => Promise<T>): Promise<T> {
    const original = Object.getOwnPropertyDescriptor(process, 'execPath');
    Object.defineProperty(process, 'execPath', { value: execPath, configurable: true, writable: true });
    try {
        return await build();
    } finally {
        if (original !== undefined) Object.defineProperty(process, 'execPath', original);
    }
}

describe('prepareImprovement — profile mode', () => {
    test('materializes one versioned contract plus resolution record without running the adapter', async () => {
        const f = fixture();
        try {
            const result = await prepareImprovement(latencyRequest(), {
                projectRoot: f.projectRoot,
                assetsRoot: f.assetsRoot,
                improvement: latencyConfig(),
                fileSystem: createNodeFileSystem(f.projectRoot),
            });
            expect(result.status).toBe('ready');
            expect(result.reasonCode).toBe('ready');
            expect(result.missingBindings).toEqual([]);
            expect(result.contractPath).toBe(`${ARTIFACT_DIR}/effective-contract.json`);
            expect(result.resolutionPath).toBe(`${ARTIFACT_DIR}/resolution.json`);
            expect(result.resolutionIdentity).toMatch(/^[a-f0-9]{64}$/);

            const contract = readJson<WrittenContract>(join(f.projectRoot, String(result.contractPath)));
            expect(contract.targetPaths).toEqual(['src/target.ts']);
            expect(contract.metric).toBe('minimize');
            expect(contract.minGain).toBe(0.05);
            expect(contract.repetitions).toBe(1);
            expect(contract.maxAttempts).toBe(2);
            expect(contract.maxConsecutiveMisses).toBe(2);
            expect(contract.evaluator.command).toBe(process.execPath);
            expect(contract.evaluator.args).toEqual([
                `${ARTIFACT_DIR}/adapter.mjs`,
                `${ARTIFACT_DIR}/bindings.json`,
                'cases/tuning.json',
            ]);
            expect(contract.finalEvaluator?.args).toEqual([
                `${ARTIFACT_DIR}/adapter.mjs`,
                `${ARTIFACT_DIR}/bindings.json`,
                'cases/final.json',
            ]);
            expect(contract.evaluatorPaths).toEqual([`${ARTIFACT_DIR}/adapter.mjs`, `${ARTIFACT_DIR}/bindings.json`]);
            for (const path of [
                'cases/tuning.json',
                'cases/final.json',
                `${ARTIFACT_DIR}/bindings.json`,
                `${ARTIFACT_DIR}/resolution.json`,
            ]) {
                expect(contract.inputPaths).toContain(path);
            }
            expect(contract.inputPaths).not.toContain('src/target.ts');

            const record = readJson<ImprovementPreparationRecord>(join(f.projectRoot, String(result.resolutionPath)));
            expect(record.schemaVersion).toBe(1);
            expect(record.mode).toBe('profile');
            expect(record.resolutionIdentity).toBe(String(result.resolutionIdentity));
            expect(record.profileSnapshot?.id).toBe('code-latency');
            expect(record.profileSnapshot?.version).toBe(2);
            expect(record.valueSources).toEqual({
                minGain: 'merged-config',
                repetitions: 'bundled',
                maxAttempts: 'bundled',
                maxWallClockMs: 'bundled',
                evaluationTimeoutMs: 'bundled',
                maxConsecutiveMisses: 'bundled',
            });
            expect(record.effectiveContractHash).toMatch(/^[a-f0-9]{64}$/);
            expect(record.outputFiles.map((file) => `${file.kind}:${file.name}`)).toEqual([
                'generated:adapter.mjs',
                'generated:bindings.json',
                'generated:effective-contract.json',
                'project:cases/final.json',
                'project:cases/tuning.json',
                'project:src/target.ts',
            ]);
            expect(record.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

            // The adapter is copied, never executed: the fixture writes a marker when it runs.
            expect(readFileSync(join(f.projectRoot, ARTIFACT_DIR, 'adapter.mjs'), 'utf8')).toBe(LATENCY_ADAPTER);
            expect(existsSync(join(f.projectRoot, ARTIFACT_DIR, 'executed.marker'))).toBe(false);
        } finally {
            f.dispose();
        }
    });

    test('keeps the semantic identity stable across run ids while materialized paths differ', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const first = await prepareImprovement(latencyRequest({ runId: 'run-1' }), context);
            const second = await prepareImprovement(latencyRequest({ runId: 'run-2' }), context);
            expect(first.status).toBe('ready');
            expect(second.status).toBe('ready');
            expect(first.resolutionIdentity).toBe(String(second.resolutionIdentity));
            expect(first.contractPath).not.toBe(String(second.contractPath));

            const firstContract = readFileSync(join(f.projectRoot, String(first.contractPath)), 'utf8');
            const secondContract = readFileSync(join(f.projectRoot, String(second.contractPath)), 'utf8');
            // Path-bearing engine identity is run-specific; the semantic identity above is not.
            expect(firstContract).not.toBe(secondContract);
            expect(firstContract).toContain('run-1-improvement-preparation');
            expect(secondContract).toContain('run-2-improvement-preparation');
        } finally {
            f.dispose();
        }
    });

    test('reuses validated artifacts for an identical repeat and refuses changed frozen evidence', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const first = await prepareImprovement(latencyRequest(), context);
            const recordPath = join(f.projectRoot, ARTIFACT_DIR, 'resolution.json');
            const firstRecord = readJson<ImprovementPreparationRecord>(recordPath);

            const repeat = await prepareImprovement(latencyRequest(), context);
            expect(repeat).toEqual(first);
            expect(readJson<ImprovementPreparationRecord>(recordPath).createdAt).toBe(firstRecord.createdAt);

            writeFileSync(join(f.projectRoot, 'cases/tuning.json'), '[{"id":"t1","input":9,"expected":9}]\n');
            const drifted = await prepareImprovement(latencyRequest(), context);
            expect(drifted.status).toBe('invalid');
            expect(drifted.reasonCode).toBe('artifact-drift');
        } finally {
            f.dispose();
        }
    });

    test('keeps the semantic identity host-independent while materializing the host runtime command', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const bunHost = '/opt/bun/bin/bun';
            const nodeHost = 'C:/node/node.exe';
            const first = await withProcessExecPath(bunHost, () =>
                prepareImprovement(latencyRequest({ runId: 'run-1' }), context),
            );
            const second = await withProcessExecPath(nodeHost, () =>
                prepareImprovement(latencyRequest({ runId: 'run-2' }), context),
            );
            expect(first.status).toBe('ready');
            expect(second.status).toBe('ready');
            expect(first.resolutionIdentity).toBe(String(second.resolutionIdentity));
            // The host binary stays a materialized artifact detail; the semantic identity has no host.
            expect(readJson<WrittenContract>(join(f.projectRoot, String(first.contractPath))).evaluator.command).toBe(
                bunHost,
            );
            expect(readJson<WrittenContract>(join(f.projectRoot, String(second.contractPath))).evaluator.command).toBe(
                nodeHost,
            );
        } finally {
            f.dispose();
        }
    });

    test('refuses a same-run request that changes only binding policy instead of reusing stale artifacts', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const baseline = await prepareImprovement(latencyRequest(), context);
            expect(baseline.status).toBe('ready');
            const frozen = readJson<Record<string, unknown>>(join(f.projectRoot, ARTIFACT_DIR, 'bindings.json'));
            expect(frozen).toMatchObject({ exportName: 'default', warmupIterations: 5, sampleCount: 5 });

            // An identical repeat still reuses the validated artifact set.
            expect(await prepareImprovement(latencyRequest(), context)).toEqual(baseline);

            // Tunable binding policy is request-visible: changing only it must fail closed.
            for (const bindings of [
                { exportName: 'run' },
                { warmupIterations: 99 },
                { iterationsPerSample: 20 },
                { sampleCount: 21 },
                { maxRelativeSpread: 0.5 },
            ]) {
                const drifted = await prepareImprovement(latencyRequest({ overrides: { bindings } }), context);
                expect(drifted.status).toBe('invalid');
                expect(drifted.reasonCode).toBe('artifact-drift');
                expect(readJson<Record<string, unknown>>(join(f.projectRoot, ARTIFACT_DIR, 'bindings.json'))).toEqual(
                    frozen,
                );
            }
        } finally {
            f.dispose();
        }

        const prompts = fixture();
        try {
            const promptArtifacts = '.spur/run/run-2-improvement-preparation';
            const context = {
                projectRoot: prompts.projectRoot,
                assetsRoot: prompts.assetsRoot,
                improvement: promptConfig(),
            };
            const promptRequest = (overrides: Partial<ImprovementProfileRequest> = {}): ImprovementProfileRequest => ({
                mode: 'profile',
                runId: 'run-2',
                profileId: 'structured-prompt',
                targetPaths: ['prompts/prompt.md'],
                ...overrides,
            });
            const baseline = await prepareImprovement(promptRequest(), context);
            expect(baseline.status).toBe('ready');
            const frozen = readJson<Record<string, unknown>>(
                join(prompts.projectRoot, promptArtifacts, 'bindings.json'),
            );
            expect(frozen).toMatchObject({ maxCases: 10, execution: { command: 'bridge', args: ['--mode', 'json'] } });

            // Declared execution argv and the case limit are binding policy too.
            for (const bindings of [
                { execution: { command: 'other-bridge' } },
                { execution: { args: ['--mode', 'yaml'] } },
                { maxCases: 1 },
            ]) {
                const drifted = await prepareImprovement(promptRequest({ overrides: { bindings } }), context);
                expect(drifted.status).toBe('invalid');
                expect(drifted.reasonCode).toBe('artifact-drift');
                expect(
                    readJson<Record<string, unknown>>(join(prompts.projectRoot, promptArtifacts, 'bindings.json')),
                ).toEqual(frozen);
            }
        } finally {
            prompts.dispose();
        }
    });

    test('refuses a different request, a partial artifact set or a tampered adapter in the same run', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            expect((await prepareImprovement(latencyRequest(), context)).status).toBe('ready');

            const widened = await prepareImprovement(
                latencyRequest({ targetPaths: ['src/target.ts', 'src/other.ts'] }),
                context,
            );
            expect(widened.status).toBe('invalid');
            expect(widened.reasonCode).toBe('artifact-drift');

            writeFileSync(join(f.projectRoot, ARTIFACT_DIR, 'adapter.mjs'), 'tampered\n');
            const tampered = await prepareImprovement(latencyRequest(), context);
            expect(tampered.status).toBe('invalid');
            expect(tampered.reasonCode).toBe('artifact-drift');
        } finally {
            f.dispose();
        }

        const partial = fixture();
        try {
            writeFile(join(partial.projectRoot, ARTIFACT_DIR, 'effective-contract.json'), '{}\n');
            const partialResult = await prepareImprovement(latencyRequest(), {
                projectRoot: partial.projectRoot,
                assetsRoot: partial.assetsRoot,
                improvement: latencyConfig(),
            });
            expect(partialResult.status).toBe('invalid');
            expect(partialResult.reasonCode).toBe('artifact-drift');
        } finally {
            partial.dispose();
        }
    });

    test('returns needs-input for unbound semantic values instead of inventing a default', async () => {
        const f = fixture();
        try {
            const base = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot };
            const noFinalCases = await prepareImprovement(latencyRequest(), {
                ...base,
                improvement: latencyConfig({
                    bindings: { targetPath: 'src/target.ts', tuningCases: 'cases/tuning.json' },
                }),
            });
            expect(noFinalCases.status).toBe('needs-input');
            expect(noFinalCases.reasonCode).toBe('missing-binding');
            expect(noFinalCases.missingBindings).toEqual(['finalCases']);

            // No universal minGain: bundled defaults cannot certify a gain threshold.
            const noGain = await prepareImprovement(latencyRequest(), {
                ...base,
                improvement: latencyConfig({ defaults: {} }),
            });
            expect(noGain.status).toBe('needs-input');
            expect(noGain.missingBindings).toEqual(['minGain']);

            const missingEvidence = await prepareImprovement(latencyRequest(), {
                ...base,
                improvement: latencyConfig({
                    bindings: {
                        targetPath: 'src/target.ts',
                        tuningCases: 'cases/absent.json',
                        finalCases: 'cases/final.json',
                    },
                }),
            });
            expect(missingEvidence.status).toBe('needs-input');
            expect(missingEvidence.reasonCode).toBe('missing-evidence');
            expect(missingEvidence.missingBindings).toEqual(['cases/absent.json']);
        } finally {
            f.dispose();
        }
    });

    test('rejects malformed override values without coercing transport strings', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const coerced = await prepareImprovement(
                latencyRequest({ overrides: { defaults: { minGain: '0.1' } } as unknown as ImprovementOverrides }),
                context,
            );
            expect(coerced.status).toBe('invalid');
            expect(coerced.reasonCode).toBe('invalid-config');

            const unknownOverride = await prepareImprovement(
                latencyRequest({ overrides: { metric: 'maximize' } as unknown as ImprovementOverrides }),
                context,
            );
            expect(unknownOverride.status).toBe('invalid');
            expect(unknownOverride.reasonCode).toBe('invalid-request');

            const mistypedConfig = await prepareImprovement(latencyRequest(), {
                ...context,
                improvement: latencyConfig({ defaults: { minGain: 0.05, repetition: 3 } }),
            });
            expect(mistypedConfig.status).toBe('invalid');
            expect(mistypedConfig.reasonCode).toBe('invalid-config');

            const wrongVersion = await prepareImprovement(latencyRequest({ profileVersion: 1 }), context);
            expect(wrongVersion.status).toBe('invalid');
            expect(wrongVersion.reasonCode).toBe('unknown-profile-version');

            const unknownProfile = await prepareImprovement(latencyRequest({ profileId: 'absent-profile' }), context);
            expect(unknownProfile.status).toBe('invalid');
            expect(unknownProfile.reasonCode).toBe('unknown-profile');
        } finally {
            f.dispose();
        }
    });

    test('enforces engine caps after merging instead of clamping silently', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            const tooManyAttempts = await prepareImprovement(
                latencyRequest({ overrides: { defaults: { maxAttempts: 16 } } }),
                context,
            );
            expect(tooManyAttempts.status).toBe('invalid');
            expect(tooManyAttempts.reasonCode).toBe('cap-exceeded');

            const tooManyRepetitions = await prepareImprovement(
                latencyRequest({ overrides: { defaults: { repetitions: 21 } } }),
                context,
            );
            expect(tooManyRepetitions.status).toBe('invalid');
            expect(tooManyRepetitions.reasonCode).toBe('cap-exceeded');

            const missesBeyondAttempts = await prepareImprovement(
                latencyRequest({ overrides: { defaults: { maxAttempts: 2, maxConsecutiveMisses: 3 } } }),
                context,
            );
            expect(missesBeyondAttempts.status).toBe('invalid');
            expect(missesBeyondAttempts.reasonCode).toBe('cap-exceeded');
        } finally {
            f.dispose();
        }
    });

    test('rejects unsafe paths, globs and conflicting target bindings', async () => {
        const f = fixture();
        try {
            const context = { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() };
            for (const targetPaths of [['../escape.ts'], ['/abs/target.ts'], ['src/**']]) {
                const result = await prepareImprovement(latencyRequest({ targetPaths }), context);
                expect(result.status).toBe('invalid');
                expect(result.reasonCode).toBe('unsafe-path');
            }

            // A directory is never silently expanded into its contents.
            const directory = await prepareImprovement(
                latencyRequest({ targetPaths: ['src', 'src/target.ts'] }),
                context,
            );
            expect(directory.status).toBe('invalid');
            expect(directory.reasonCode).toBe('unsafe-path');

            const conflicting = await prepareImprovement(latencyRequest({ targetPaths: ['src/other.ts'] }), context);
            expect(conflicting.status).toBe('invalid');
            expect(conflicting.reasonCode).toBe('invalid-bindings');

            const escapedOverride = await prepareImprovement(
                latencyRequest({ overrides: { bindings: { tuningCases: '../cases/tuning.json' } } }),
                context,
            );
            expect(escapedOverride.status).toBe('invalid');
            expect(escapedOverride.reasonCode).toBe('unsafe-path');
        } finally {
            f.dispose();
        }
    });

    test('reports a missing bundled asset as unavailable and a malformed descriptor as invalid', async () => {
        const noAsset = fixture({ adapters: false });
        try {
            const result = await prepareImprovement(latencyRequest(), {
                projectRoot: noAsset.projectRoot,
                assetsRoot: noAsset.assetsRoot,
                improvement: latencyConfig(),
            });
            expect(result.status).toBe('unavailable');
            expect(result.reasonCode).toBe('missing-evaluator-asset');
        } finally {
            noAsset.dispose();
        }

        const wrongKind = fixture({ descriptors: [latencyDescriptor({ kind: 'regression-hunt' })] });
        try {
            const result = await prepareImprovement(latencyRequest(), {
                projectRoot: wrongKind.projectRoot,
                assetsRoot: wrongKind.assetsRoot,
                improvement: latencyConfig(),
            });
            expect(result.status).toBe('invalid');
            expect(result.reasonCode).toBe('invalid-profile');
        } finally {
            wrongKind.dispose();
        }

        const escapingAsset = fixture({ descriptors: [latencyDescriptor({ evaluatorAsset: '../escape.mjs' })] });
        try {
            const result = await prepareImprovement(latencyRequest(), {
                projectRoot: escapingAsset.projectRoot,
                assetsRoot: escapingAsset.assetsRoot,
                improvement: latencyConfig(),
            });
            expect(result.status).toBe('invalid');
            expect(result.reasonCode).toBe('invalid-profile');
        } finally {
            escapingAsset.dispose();
        }
    });

    test('replaces arrays and deep-merges object members in binding precedence', async () => {
        const f = fixture();
        try {
            const result = await prepareImprovement(
                {
                    mode: 'profile',
                    runId: 'run-1',
                    profileId: 'structured-prompt',
                    targetPaths: ['prompts/prompt.md'],
                    overrides: {
                        bindings: { inputPaths: ['prompts/settings.json'], execution: { args: ['--mode', 'jsonl'] } },
                    },
                },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: promptConfig() },
            );
            expect(result.status).toBe('ready');
            const bindings = readJson<WrittenBindings>(join(f.projectRoot, ARTIFACT_DIR, 'bindings.json'));
            expect(bindings.inputPaths).toEqual(['prompts/settings.json']);
            expect(bindings.execution).toEqual({ command: 'bridge', args: ['--mode', 'jsonl'], identity: 'bridge@1' });
            const contract = readJson<WrittenContract>(join(f.projectRoot, String(result.contractPath)));
            expect(contract.metric).toBe('maximize');
            expect(contract.inputPaths).not.toContain('prompts/context.md');
            expect(contract.inputPaths).toContain('prompts/settings.json');
        } finally {
            f.dispose();
        }
    });

    test('resolves purely from an injected catalog with no filesystem or process access', () => {
        const descriptor = parseImprovementProfileDefinition(latencyDescriptor(), 'code-latency');
        const resolution = resolveImprovement(latencyRequest(), {
            projectRoot: '/nonexistent/project',
            catalog: new Map([[descriptor.id, descriptor]]),
            improvement: latencyConfig(),
        });
        expect(resolution.status).toBe('ready');
        expect(resolution.reasonCode).toBe('ready');
        const plan = resolution.plan;
        expect(plan?.mode).toBe('profile');
        if (plan?.mode !== 'profile') throw new Error('expected a profile plan');
        expect(plan.effectiveValues.minGain).toBe(0.05);
        expect(plan.contract.targetPaths).toEqual(['src/target.ts']);

        const missing = resolveImprovement(latencyRequest({ profileId: 'absent-profile' }), {
            projectRoot: '/nonexistent/project',
            catalog: new Map([[descriptor.id, descriptor]]),
            improvement: latencyConfig(),
        });
        expect(missing.status).toBe('invalid');
        expect(missing.reasonCode).toBe('unknown-profile');
    });
});

describe('prepareImprovement — explicit contract mode', () => {
    const YAML_CONTRACT = [
        'targetPaths: [src/target.ts]',
        'inputPaths: [cases/tuning.json]',
        'evaluatorPaths: [eval.mjs]',
        "evaluator: {command: fake-evaluator, args: ['{candidateDir}']}",
        'metric: minimize',
        'minGain: 0.1',
        'repetitions: 1',
        'maxAttempts: 2',
        'maxWallClockMs: 60000',
        'evaluationTimeoutMs: 1000',
        'maxConsecutiveMisses: 2',
        '',
    ].join('\n');

    test('keeps the original contract path and bytes and injects no profile artifacts', async () => {
        const f = fixture();
        try {
            writeFile(join(f.projectRoot, 'contract.yaml'), YAML_CONTRACT);
            writeFile(join(f.projectRoot, 'eval.mjs'), 'export default {};\n');
            const result = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'contract.yaml' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot, improvement: latencyConfig() },
            );
            expect(result.status).toBe('ready');
            expect(result.contractPath).toBe('contract.yaml');
            expect(result.resolutionPath).toBe(`${ARTIFACT_DIR}/resolution.json`);
            expect(readFileSync(join(f.projectRoot, 'contract.yaml'), 'utf8')).toBe(YAML_CONTRACT);
            expect(readdirSync(join(f.projectRoot, ARTIFACT_DIR))).toEqual(['resolution.json']);

            const record = readJson<ImprovementPreparationRecord>(join(f.projectRoot, String(result.resolutionPath)));
            expect(record.mode).toBe('contract');
            expect(record.profileSnapshot).toBeUndefined();
            expect(record.valueSources).toEqual({});
            expect(record.outputFiles.map((file) => `${file.kind}:${file.name}`)).toEqual(['project:contract.yaml']);

            // A repeat is diagnostic-only too: same identity, no rewrite, still no injected files.
            const repeat = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'contract.yaml' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot },
            );
            expect(repeat).toEqual(result);
            expect(readdirSync(join(f.projectRoot, ARTIFACT_DIR))).toEqual(['resolution.json']);
        } finally {
            f.dispose();
        }
    });

    test('keeps JSON contracts working and still refuses a monetary cap', async () => {
        const f = fixture();
        try {
            writeFile(
                join(f.projectRoot, 'contract.json'),
                `${JSON.stringify({
                    targetPaths: ['src/target.ts'],
                    evaluatorPaths: ['eval.mjs'],
                    evaluator: { command: 'fake-evaluator' },
                    metric: 'minimize',
                    minGain: 0.1,
                    repetitions: 1,
                    maxAttempts: 2,
                    maxWallClockMs: 60_000,
                    evaluationTimeoutMs: 1_000,
                    maxConsecutiveMisses: 2,
                    maxCostUsd: 5,
                })}\n`,
            );
            const result = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'contract.json' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot },
            );
            expect(result.status).toBe('invalid');
            expect(result.reasonCode).toBe('unbounded-cost-required');
            expect(result.warnings.join(' ')).toContain('maxCostUsd is refused');
            expect(existsSync(join(f.projectRoot, ARTIFACT_DIR))).toBe(false);
        } finally {
            f.dispose();
        }
    });

    test('rejects an unsafe contract path and a malformed explicit contract', async () => {
        const f = fixture();
        try {
            writeFile(join(f.projectRoot, 'contract.yaml'), YAML_CONTRACT);
            const unsafe = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: '../contract.yaml' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot },
            );
            expect(unsafe.status).toBe('invalid');
            expect(unsafe.reasonCode).toBe('unsafe-path');

            writeFile(
                join(f.projectRoot, 'broken.yaml'),
                YAML_CONTRACT.replace('metric: minimize', 'metric: sideways'),
            );
            const malformed = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'broken.yaml' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot },
            );
            expect(malformed.status).toBe('invalid');
            expect(malformed.reasonCode).toBe('invalid-config');

            const missing = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'absent.yaml' },
                { projectRoot: f.projectRoot, assetsRoot: f.assetsRoot },
            );
            expect(missing.status).toBe('needs-input');
            expect(missing.reasonCode).toBe('missing-evidence');
        } finally {
            f.dispose();
        }
    });
});
