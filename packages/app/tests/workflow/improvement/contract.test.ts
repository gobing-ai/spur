import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    allPaths,
    assertNoNulls,
    canonicalJson,
    IMPROVEMENT_ENGINE_LIMITS,
    loadImprovementCatalog,
    MeasuredImprovementError,
    mergeImprovementRecords,
    missingImprovementBindings,
    normalizeImprovementBindings,
    normalizeImprovementDefaults,
    normalizeMeasuredImprovementContract,
    parseImprovementProfileDefinition,
    sha256,
    UNBOUNDED_COST_REFUSAL,
} from '../../../src/workflow/improvement/contract';

/**
 * The shared contract seam (feature I64, task 1531).
 *
 * The runtime action and the preparation service must agree on ONE normalizer, ONE merge rule and
 * ONE descriptor shape; these cases pin the frozen behavior so a future adapter task cannot quietly
 * fork it.
 */

function contract(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        targetPaths: ['src/target.ts'],
        inputPaths: ['cases/tuning.json'],
        evaluatorPaths: ['eval.mjs'],
        evaluator: { command: 'fake-evaluator', args: ['{candidateDir}'] },
        metric: 'minimize',
        minGain: 0.1,
        repetitions: 1,
        maxAttempts: 2,
        maxWallClockMs: 60_000,
        evaluationTimeoutMs: 1_000,
        maxConsecutiveMisses: 2,
        ...overrides,
    };
}

function descriptor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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

describe('canonicalJson', () => {
    test('sorts object keys and preserves array order so equivalent input hashes identically', () => {
        expect(canonicalJson({ b: 1, a: [2, 1] })).toBe('{"a":[2,1],"b":1}');
        expect(canonicalJson({ a: [2, 1], b: 1 })).toBe(canonicalJson({ b: 1, a: [2, 1] }));
        expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
    });

    test('drops undefined members rather than inventing nulls', () => {
        expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
        expect(sha256('a')).toMatch(/^[a-f0-9]{64}$/);
    });
});

describe('normalizeMeasuredImprovementContract', () => {
    test('materializes evaluator argv and keeps declared paths', () => {
        const normalized = normalizeMeasuredImprovementContract(contract({ evaluator: { command: 'fake-evaluator' } }));
        expect(normalized.evaluator).toEqual({ command: 'fake-evaluator', args: [] });
        expect(allPaths(normalized)).toEqual(['src/target.ts', 'cases/tuning.json', 'eval.mjs']);
    });

    test('still ignores narrative keys on an authored contract (frozen behavior)', () => {
        expect(() => normalizeMeasuredImprovementContract(contract({ narrative: 'why this matters' }))).not.toThrow();
    });

    test('refuses protected/target overlap, unknown metrics and duplicated paths', () => {
        expect(() => normalizeMeasuredImprovementContract(contract({ inputPaths: ['src/target.ts'] }))).toThrow(
            MeasuredImprovementError,
        );
        expect(() => normalizeMeasuredImprovementContract(contract({ metric: 'sideways' }))).toThrow(
            /maximize or minimize/,
        );
        expect(() => normalizeMeasuredImprovementContract(contract({ targetPaths: ['a.ts', 'a.ts'] }))).toThrow(
            /duplicates/,
        );
        expect(() => normalizeMeasuredImprovementContract(contract({ evaluator: { command: ' ' } }))).toThrow(
            /contract.evaluator.command must be a non-empty string/,
        );
        expect(() =>
            normalizeMeasuredImprovementContract(contract({ finalEvaluator: { command: 'eval', args: [1] } })),
        ).toThrow(/contract.finalEvaluator.args must be an array of strings/);
    });

    test('enforces the existing engine ceilings instead of clamping', () => {
        expect(() => normalizeMeasuredImprovementContract(contract({ maxAttempts: 16 }))).toThrow(/no greater than 15/);
        expect(() => normalizeMeasuredImprovementContract(contract({ repetitions: 21 }))).toThrow(/no greater than 20/);
        expect(IMPROVEMENT_ENGINE_LIMITS).toEqual({
            repetitions: 20,
            attempts: 15,
            wallClockMs: 86_400_000,
            evaluationTimeoutMs: 600_000,
        });
    });

    test('parses maxCostUsd but leaves the refusal to the execution seam', () => {
        const normalized = normalizeMeasuredImprovementContract(contract({ maxCostUsd: 5 }));
        expect(normalized.maxCostUsd).toBe(5);
        expect(UNBOUNDED_COST_REFUSAL).toContain('maxCostUsd is refused');
    });
});

describe('parseImprovementProfileDefinition', () => {
    test('accepts a bundled descriptor and defaults its tunables', () => {
        const parsed = parseImprovementProfileDefinition(descriptor(), 'code-latency');
        expect(parsed.kind).toBe('code-latency');
        expect(parsed.version).toBe(2);
        expect(parsed.defaults.repetitions).toBe(1);
        expect(parsed.evaluatorAsset).toBe('improvement/evaluators/code-latency.mjs');
    });

    test('refuses unknown fields, ids, kinds and escaping assets', () => {
        expect(() => parseImprovementProfileDefinition(descriptor({ extra: 1 }), 'code-latency')).toThrow(
            /not a descriptor field/,
        );
        expect(() => parseImprovementProfileDefinition(descriptor({ id: 'other' }), 'code-latency')).toThrow(
            /file stem/,
        );
        expect(() =>
            parseImprovementProfileDefinition(descriptor({ kind: 'regression-hunt' }), 'code-latency'),
        ).toThrow(/kind must be one of/);
        expect(() =>
            parseImprovementProfileDefinition(descriptor({ evaluatorAsset: '../escape.mjs' }), 'code-latency'),
        ).toThrow(/relative improvement\/evaluators/);
        expect(() =>
            parseImprovementProfileDefinition(descriptor({ requiredBindings: ['nonsense'] }), 'code-latency'),
        ).toThrow(/unknown binding/);
        expect(() => parseImprovementProfileDefinition(descriptor({ metric: 'fastest' }), 'code-latency')).toThrow(
            /metric must be maximize or minimize/,
        );
        expect(() => parseImprovementProfileDefinition(descriptor({ unit: '' }), 'code-latency')).toThrow(
            /unit must be a non-empty string/,
        );
    });
});

describe('loadImprovementCatalog', () => {
    test('loads injected fixture descriptors and tolerates an absent directory', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-catalog-'));
        try {
            const fs = createNodeFileSystem(root);
            expect((await loadImprovementCatalog(fs, root)).size).toBe(0);
            const profileDir = join(root, 'improvement/profiles');
            mkdirSync(profileDir, { recursive: true });
            writeFileSync(join(profileDir, 'code-latency.json'), JSON.stringify(descriptor()));
            const catalog = await loadImprovementCatalog(fs, root);
            expect([...catalog.keys()]).toEqual(['code-latency']);
            expect(catalog.get('code-latency')?.version).toBe(2);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('reports an unparsable descriptor instead of skipping it silently', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-catalog-'));
        try {
            const profileDir = join(root, 'improvement/profiles');
            mkdirSync(profileDir, { recursive: true });
            const badPath = join(profileDir, 'code-latency.json');
            writeFileSync(badPath, '{ not json');
            await expect(loadImprovementCatalog(createNodeFileSystem(root), root)).rejects.toThrow(/not valid JSON/);
            mkdirSync(dirname(badPath), { recursive: true });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('merge + bindings helpers', () => {
    test('replaces arrays and merges defined object members recursively', () => {
        const merged = mergeImprovementRecords(
            { inputPaths: ['a', 'b'], execution: { command: 'bridge', args: ['--a'], identity: 'v1' } },
            { inputPaths: ['b'], execution: { args: ['--b'] } },
        );
        expect(merged.inputPaths).toEqual(['b']);
        expect(merged.execution).toEqual({ command: 'bridge', args: ['--b'], identity: 'v1' });
    });

    test('refuses null at any depth', () => {
        expect(() => assertNoNulls({ a: { b: null } }, 'bindings')).toThrow(/bindings.a.b must not be null/);
        expect(() => assertNoNulls({ a: [{ b: null }] }, 'bindings')).toThrow(/bindings.a\[0\].b/);
    });

    test('reports missing bindings by dotted name', () => {
        expect(missingImprovementBindings(['targetPath', 'execution'], { targetPath: 'src/target.ts' })).toEqual([
            'execution',
        ]);
        expect(missingImprovementBindings(['execution'], { execution: { command: 'bridge' } })).toEqual([
            'execution.args',
            'execution.identity',
        ]);
        expect(missingImprovementBindings(['inputPaths'], { inputPaths: [] })).toEqual(['inputPaths']);
    });

    test('defaults optional binding members and validates declared ranges', () => {
        const latency = normalizeImprovementBindings('code-latency', {
            targetPath: 'src/target.ts',
            tuningCases: 'cases/tuning.json',
            finalCases: 'cases/final.json',
        });
        expect(latency.exportName).toBe('default');
        expect(latency.warmupIterations).toBe(5);
        expect(latency.iterationsPerSample).toBe(10);
        expect(latency.sampleCount).toBe(5);
        expect(latency.maxRelativeSpread).toBe(0.25);
        expect(() =>
            normalizeImprovementBindings('code-latency', {
                targetPath: 'src/target.ts',
                tuningCases: 'cases/tuning.json',
                finalCases: 'cases/final.json',
                sampleCount: 2,
            }),
        ).toThrow(/sampleCount must be an integer from 3 to 21/);
        expect(() =>
            normalizeImprovementBindings('code-latency', {
                targetPath: 'src/target.ts',
                tuningCases: 'cases/tuning.json',
                finalCases: 'cases/final.json',
                maxCases: 5,
            }),
        ).toThrow(/not a binding field/);
    });

    test('freezes code-peak-rss calibration controls and refuses a malformed workload', () => {
        const base = {
            targetPath: 'src\\target.ts',
            tuningCases: 'cases/tuning.json',
            finalCases: 'cases/final.json',
            controlPaths: { low: 'controls\\low.ts', high: 'controls/high.ts', wrong: 'controls/wrong.ts' },
            minControlSeparationBytes: 1_000_000,
        };
        const rss = normalizeImprovementBindings('code-peak-rss', base);
        expect(rss.targetPath).toBe('src/target.ts');
        expect(rss.exportName).toBe('default');
        expect(rss.workloadMode).toBe('single-process');
        expect(rss.controlPaths).toEqual({
            low: 'controls/low.ts',
            high: 'controls/high.ts',
            wrong: 'controls/wrong.ts',
        });
        const tuned = normalizeImprovementBindings('code-peak-rss', {
            ...base,
            exportName: 'run',
            samples: 7,
            iterations: 3,
            maxRelativeSpread: 0.1,
        });
        expect([tuned.exportName, tuned.samples, tuned.iterations, tuned.maxRelativeSpread]).toEqual([
            'run',
            7,
            3,
            0.1,
        ]);
        const refusals: Array<[Record<string, unknown>, RegExp]> = [
            [{ workloadMode: 'process-tree' }, /workloadMode must be single-process/],
            [{ samples: 2 }, /samples must be an integer from 3 to 21/],
            [{ maxRelativeSpread: 2 }, /maxRelativeSpread must be a number from 0 to 1/],
            [{ controlPaths: { ...base.controlPaths, extra: 'x.ts' } }, /controlPaths.extra is not a control slot/],
            [{ controlPaths: { low: 'a.ts', high: 'b.ts' } }, /controlPaths.wrong must be a non-empty string/],
            [{ minControlSeparationBytes: undefined }, /minControlSeparationBytes must be an integer/],
        ];
        for (const [override, message] of refusals) {
            expect(() => normalizeImprovementBindings('code-peak-rss', { ...base, ...override })).toThrow(message);
        }
    });

    test('normalizeImprovementDefaults refuses unknown keys, nulls and wrong types', () => {
        expect(normalizeImprovementDefaults({}, 'defaults')).toEqual({});
        expect(normalizeImprovementDefaults({ minGain: 0.2, repetitions: 3 }, 'defaults')).toEqual({
            minGain: 0.2,
            repetitions: 3,
        });
        expect(() => normalizeImprovementDefaults({ minGaiin: 0.2 }, 'defaults')).toThrow(/not a profile default/);
        expect(() => normalizeImprovementDefaults({ minGain: null }, 'defaults')).toThrow(MeasuredImprovementError);
        expect(() => normalizeImprovementDefaults({ repetitions: 2.5 }, 'defaults')).toThrow(/positive integer/);
    });
});
