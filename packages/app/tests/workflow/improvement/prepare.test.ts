import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImprovementConfig } from '@gobing-ai/spur-config';
import {
    type EvaluatorCommand,
    isReceiptEvaluator,
    type NormalizedMeasuredImprovementContract,
    parseImprovementProfileDefinition,
} from '../../../src/workflow/improvement/contract';

/** Legacy profiles resolve a process evaluator; fail loudly if a plan ever carries the receipt kind. */
function processEvaluator(contract: NormalizedMeasuredImprovementContract): EvaluatorCommand & { args: string[] } {
    if (isReceiptEvaluator(contract.evaluator)) throw new Error('expected a process evaluator');
    return contract.evaluator;
}

import {
    type ImprovementProfileRequest,
    prepareImprovement,
    resolveImprovement,
} from '../../../src/workflow/improvement/prepare';

/**
 * The pure resolver half of task 1531 (feature I64, design §8.1–8.2).
 *
 * Resolution must be reproducible from its inputs: bundled -> merged-config -> run-override
 * precedence with per-key provenance, engine ceilings refused (never clamped), and typed
 * needs-input/unavailable/invalid outcomes. No filesystem is involved unless a case says so.
 */

const PROJECT_ROOT = '/repo';

function descriptor(overrides: Record<string, unknown> = {}) {
    return parseImprovementProfileDefinition(
        {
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
        },
        'code-latency',
    );
}

function catalog(overrides: Record<string, unknown> = {}) {
    const profile = descriptor(overrides);
    return new Map([[profile.id, profile]]);
}

function config(entry: Record<string, unknown> = {}): ImprovementConfig {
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

function request(overrides: Partial<ImprovementProfileRequest> = {}): ImprovementProfileRequest {
    return { mode: 'profile', runId: 'run-1', profileId: 'code-latency', targetPaths: ['src/target.ts'], ...overrides };
}

function resolve(
    overrides: Partial<ImprovementProfileRequest> = {},
    improvement: ImprovementConfig | undefined = config(),
) {
    return resolveImprovement(request(overrides), { projectRoot: PROJECT_ROOT, catalog: catalog(), improvement });
}

/** Run `build` while the process reports `execPath` as its runtime binary (another host). */
function withProcessExecPath<T>(execPath: string, build: () => T): T {
    const original = Object.getOwnPropertyDescriptor(process, 'execPath');
    Object.defineProperty(process, 'execPath', { value: execPath, configurable: true, writable: true });
    try {
        return build();
    } finally {
        if (original !== undefined) Object.defineProperty(process, 'execPath', original);
    }
}

describe('resolveImprovement precedence', () => {
    test('bundled defaults supply every tunable the project leaves alone', () => {
        const resolution = resolve();
        expect(resolution.status).toBe('ready');
        if (resolution.plan?.mode !== 'profile') throw new Error('expected a profile plan');
        expect(resolution.plan.valueSources).toEqual({
            minGain: 'merged-config',
            repetitions: 'bundled',
            maxAttempts: 'bundled',
            maxWallClockMs: 'bundled',
            evaluationTimeoutMs: 'bundled',
            maxConsecutiveMisses: 'bundled',
        });
        expect(resolution.plan.effectiveValues.repetitions).toBe(1);
    });

    test('run overrides beat merged config, which beats the bundled profile', () => {
        const resolution = resolve(
            { overrides: { defaults: { repetitions: 3 } } },
            config({ defaults: { minGain: 0.05, repetitions: 2, maxAttempts: 4 } }),
        );
        expect(resolution.status).toBe('ready');
        if (resolution.plan?.mode !== 'profile') throw new Error('expected a profile plan');
        expect(resolution.plan.valueSources).toEqual({
            minGain: 'merged-config',
            repetitions: 'run-override',
            maxAttempts: 'merged-config',
            maxWallClockMs: 'bundled',
            evaluationTimeoutMs: 'bundled',
            maxConsecutiveMisses: 'bundled',
        });
        expect(resolution.plan.effectiveValues).toEqual({
            minGain: 0.05,
            repetitions: 3,
            maxAttempts: 4,
            maxWallClockMs: 60_000,
            evaluationTimeoutMs: 1_000,
            maxConsecutiveMisses: 2,
        });
    });

    test('a resolved contract is accepted by the one runtime normalizer and stays run-scoped', () => {
        const resolution = resolve();
        if (resolution.plan?.mode !== 'profile') throw new Error('expected a profile plan');
        expect(processEvaluator(resolution.plan.contract).args[0]).toBe(
            '.spur/run/run-1-improvement-preparation/adapter.mjs',
        );
        expect(resolution.plan.contract.inputPaths).toContain(
            '.spur/run/run-1-improvement-preparation/resolution.json',
        );
        expect(resolution.plan.contract.minGain).toBe(0.05);
    });
});

describe('resolveImprovement typed refusals', () => {
    test('reports an unbound gain threshold as needs-input, not invalid', () => {
        const resolution = resolve({}, { profiles: { 'code-latency': { version: 2 } } });
        expect(resolution.status).toBe('needs-input');
        expect(resolution.reasonCode).toBe('missing-binding');
        expect(resolution.missingBindings).toEqual(['minGain']);
    });

    test('refuses engine caps after merging instead of clamping them', () => {
        for (const defaults of [{ maxAttempts: 16 }, { repetitions: 21 }, { maxConsecutiveMisses: 3 }]) {
            const resolution = resolve({ overrides: { defaults } });
            expect(resolution.status).toBe('invalid');
            expect(resolution.reasonCode).toBe('cap-exceeded');
            expect(resolution.plan).toBeUndefined();
        }
    });

    test('rejects unknown profile ids and versions', () => {
        const unknown = resolve({ profileId: 'absent-profile' });
        expect(unknown.status).toBe('invalid');
        expect(unknown.reasonCode).toBe('unknown-profile');

        const version = resolve({ profileVersion: 1 });
        expect(version.status).toBe('invalid');
        expect(version.reasonCode).toBe('unknown-profile-version');

        const configured = resolve({}, config({ version: 3 }));
        expect(configured.reasonCode).toBe('unknown-profile-version');
    });

    test('rejects unsafe run ids, paths and globs before any filesystem effect', () => {
        expect(resolve({ runId: '../escape' }).reasonCode).toBe('invalid-request');
        expect(resolve({ targetPaths: [] }).reasonCode).toBe('invalid-request');
        expect(resolve({ targetPaths: ['../escape.ts'] }).reasonCode).toBe('unsafe-path');
        expect(resolve({ targetPaths: ['src/**'] }).reasonCode).toBe('unsafe-path');
        expect(resolve({ overrides: { bindings: { tuningCases: '/abs/cases.json' } } }).reasonCode).toBe('unsafe-path');
    });

    test('rejects a binding target outside the declared target set', () => {
        const resolution = resolve({ targetPaths: ['src/other.ts'] });
        expect(resolution.status).toBe('invalid');
        expect(resolution.reasonCode).toBe('invalid-bindings');
    });

    test('reports a missing required binding by name', () => {
        const resolution = resolve(
            {},
            config({ bindings: { targetPath: 'src/target.ts', tuningCases: 'cases/tuning.json' } }),
        );
        expect(resolution.status).toBe('needs-input');
        expect(resolution.missingBindings).toEqual(['finalCases']);
    });
});

describe('resolveImprovement host independence', () => {
    test('resolves identically whatever runtime binary the host runs on', () => {
        const bunHost = withProcessExecPath('/opt/bun/bin/bun', () => resolve());
        const nodeHost = withProcessExecPath('C:/node/node.exe', () => resolve());
        expect(nodeHost).toEqual(bunHost);
        if (bunHost.plan?.mode !== 'profile') throw new Error('expected a profile plan');
        // The declared engine runtime, not the host binary: materialization injects the real one.
        expect(processEvaluator(bunHost.plan.contract).command).toBe('bun');
        expect(bunHost.plan.contract.finalEvaluator?.command).toBe('bun');
    });

    test('uses an injected runtime command verbatim in the generated evaluator argv', () => {
        const resolution = resolveImprovement(request(), {
            projectRoot: PROJECT_ROOT,
            catalog: catalog(),
            improvement: config(),
            runtimeCommand: '/opt/bun/bin/bun',
        });
        if (resolution.plan?.mode !== 'profile') throw new Error('expected a profile plan');
        expect(processEvaluator(resolution.plan.contract).command).toBe('/opt/bun/bin/bun');
        expect(processEvaluator(resolution.plan.contract).args).toEqual([
            '.spur/run/run-1-improvement-preparation/adapter.mjs',
            '.spur/run/run-1-improvement-preparation/bindings.json',
            'cases/tuning.json',
        ]);
    });
});

describe('prepareImprovement contract mode', () => {
    test('leaves content validation to preparation and guards the path in the resolver', () => {
        const resolution = resolveImprovement(
            { mode: 'contract', runId: 'run-1', contractPath: 'contract.yaml' },
            { projectRoot: PROJECT_ROOT, catalog: new Map() },
        );
        expect(resolution.status).toBe('ready');
        expect(resolution.plan?.mode).toBe('contract');

        const unsafe = resolveImprovement(
            { mode: 'contract', runId: 'run-1', contractPath: '../contract.yaml' },
            { projectRoot: PROJECT_ROOT, catalog: new Map() },
        );
        expect(unsafe.status).toBe('invalid');
        expect(unsafe.reasonCode).toBe('unsafe-path');
    });

    test('reports a missing authored contract as needs-input', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-contract-'));
        try {
            mkdirSync(join(root, 'cases'), { recursive: true });
            const result = await prepareImprovement(
                { mode: 'contract', runId: 'run-1', contractPath: 'cases/absent.json' },
                { projectRoot: root, assetsRoot: root },
            );
            expect(result.status).toBe('needs-input');
            expect(result.reasonCode).toBe('missing-evidence');
            expect(result.missingBindings).toEqual(['cases/absent.json']);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('reports an unknown profile id as invalid when the injected catalog is empty', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-catalog-'));
        try {
            writeFileSync(join(root, 'target.ts'), 'export default 1;\n');
            const result = await prepareImprovement(request(), { projectRoot: root, assetsRoot: root });
            expect(result.status).toBe('invalid');
            expect(result.reasonCode).toBe('unknown-profile');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
