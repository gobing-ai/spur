import { describe, expect, test } from 'bun:test';
import {
    IMPROVEMENT_DEFAULT_KEYS,
    IMPROVEMENT_PROFILE_KINDS,
    type ImprovementConfig,
    improvementConfigSchema,
    improvementDefaultsSchema,
    improvementProfileEntrySchema,
    spurConfigSchema,
} from '../src/index';

/**
 * `improvement.profiles` project config (feature I64, task 1531; design §8.1).
 *
 * The block is additive and opt-in: an absent `improvement` root must leave today's config
 * behavior untouched, while a declared entry pins a catalog profile version plus the six engine
 * tunables it may override. Bounds themselves are enforced by the resolver after merging (never
 * clamped here), so this layer only owns shape, strictness and type identity.
 */

function latencyEntry(): Record<string, unknown> {
    return {
        version: 2,
        defaults: { minGain: 0.05, repetitions: 2, maxAttempts: 3 },
        bindings: {
            targetPath: 'src/target.ts',
            tuningCases: 'cases/tuning.json',
            finalCases: 'cases/final.json',
        },
    };
}

describe('IMPROVEMENT_DEFAULT_KEYS', () => {
    test('frozen to the six contract tunables a profile may override', () => {
        expect([...IMPROVEMENT_DEFAULT_KEYS]).toEqual([
            'minGain',
            'repetitions',
            'maxAttempts',
            'maxWallClockMs',
            'evaluationTimeoutMs',
            'maxConsecutiveMisses',
        ]);
    });

    // Extended by I65 tasks 1535 (code-peak-rss) and 1536 (loaded-skill-behavior); the design admits
    // a new kind per vertical profile.
    test('admits the frozen profile kinds', () => {
        expect([...IMPROVEMENT_PROFILE_KINDS]).toEqual([
            'code-latency',
            'structured-prompt',
            'code-peak-rss',
            'loaded-skill-behavior',
            'workflow-eval',
        ]);
    });
});

describe('improvementDefaultsSchema', () => {
    test('accepts a partial set of contract tunables', () => {
        const parsed = improvementDefaultsSchema.parse({ minGain: 0.25, repetitions: 3 });
        expect(parsed).toEqual({ minGain: 0.25, repetitions: 3 });
    });

    test('accepts an empty object (every tunable stays bundled)', () => {
        expect(improvementDefaultsSchema.parse({})).toEqual({});
    });

    test('rejects a monetary-cap or metric override key', () => {
        expect(improvementDefaultsSchema.safeParse({ maxCostUsd: 1 }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ metric: 'maximize' }).success).toBe(false);
    });

    test('rejects unknown keys instead of silently ignoring them', () => {
        expect(improvementDefaultsSchema.safeParse({ repetitions: 2, repetition: 3 }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ minGaiin: 0.1 }).success).toBe(false);
    });

    test('rejects null, non-finite and non-numeric values', () => {
        expect(improvementDefaultsSchema.safeParse({ minGain: null }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ minGain: Number.POSITIVE_INFINITY }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ minGain: Number.NaN }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ minGain: '0.1' }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ repetitions: 2.5 }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ repetitions: 0 }).success).toBe(false);
        expect(improvementDefaultsSchema.safeParse({ minGain: -0.1 }).success).toBe(false);
    });
});

describe('improvementProfileEntrySchema', () => {
    test('requires a pinned profile version and keeps defaults/bindings optional', () => {
        expect(improvementProfileEntrySchema.parse({ version: 1 })).toEqual({ version: 1 });
        expect(improvementProfileEntrySchema.safeParse({}).success).toBe(false);
        expect(improvementProfileEntrySchema.safeParse({ version: '1' }).success).toBe(false);
        expect(improvementProfileEntrySchema.safeParse({ version: 1.5 }).success).toBe(false);
        expect(improvementProfileEntrySchema.safeParse({ version: -1 }).success).toBe(false);
    });

    test('keeps kind-specific bindings as opaque project data', () => {
        const parsed = improvementProfileEntrySchema.parse({
            version: 1,
            bindings: { targetPath: 'src/target.ts', warmupIterations: 5, inputPaths: ['a.ts'] },
        });
        expect(parsed.bindings).toEqual({ targetPath: 'src/target.ts', warmupIterations: 5, inputPaths: ['a.ts'] });
    });

    test('rejects an unknown entry key', () => {
        expect(improvementProfileEntrySchema.safeParse({ version: 1, kind: 'code-latency' }).success).toBe(false);
        expect(improvementProfileEntrySchema.safeParse({ version: 1, overrides: {} }).success).toBe(false);
    });

    test('rejects a null defaults or bindings value', () => {
        expect(improvementProfileEntrySchema.safeParse({ version: 1, defaults: null }).success).toBe(false);
        expect(improvementProfileEntrySchema.safeParse({ version: 1, bindings: null }).success).toBe(false);
    });
});

describe('improvementConfigSchema', () => {
    test('defaults the profiles map when the block is declared empty', () => {
        expect(improvementConfigSchema.parse({})).toEqual({ profiles: {} });
    });

    test('parses a declared catalog entry', () => {
        const parsed = improvementConfigSchema.parse({ profiles: { 'code-latency': latencyEntry() } });
        const entry = parsed.profiles['code-latency'];
        expect(entry?.version).toBe(2);
        expect(entry?.defaults?.minGain).toBe(0.05);
        expect(entry?.bindings?.targetPath).toBe('src/target.ts');
    });
});

describe('spurConfigSchema improvement root (task 1531 R3)', () => {
    test('an absent improvement root keeps today’s config behavior', () => {
        const parsed = spurConfigSchema.parse({ version: '1.2', name: 'demo' });
        expect(parsed.improvement).toBeUndefined();
    });

    test('a declared improvement root is typed and reachable from the merged config', () => {
        const parsed = spurConfigSchema.parse({ improvement: { profiles: { 'code-latency': latencyEntry() } } });
        const improvement: ImprovementConfig | undefined = parsed.improvement;
        expect(improvement?.profiles?.['code-latency']?.version).toBe(2);
    });

    test('a malformed profiles entry fails the merged config load', () => {
        expect(
            spurConfigSchema.safeParse({ improvement: { profiles: { 'code-latency': { version: 2, deny: 1 } } } })
                .success,
        ).toBe(false);
        expect(spurConfigSchema.safeParse({ improvement: { profiles: { 'code-latency': {} } } }).success).toBe(false);
        expect(spurConfigSchema.safeParse({ improvement: { profiles: [] } }).success).toBe(false);
    });
});
