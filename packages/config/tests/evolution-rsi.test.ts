import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVOLUTION_RSI_DEFAULTS, evolutionRsiConfigSchema, removeEnvVar, setEnvVar, spurConfigSchema } from '../src';
import { loadSpurConfig } from '../src/loader';

/**
 * `evolution.rsi` caps (feature I623 R3/R5/R6, AC3).
 *
 * The loop's bounds must exist without a project declaring them (an absent block resolves the
 * documented defaults) and a nonsensical cap must fail config load naming its full key path —
 * a silent fallback would let autonomy run unbounded.
 */
describe('evolution.rsi defaults (I623 AC3)', () => {
    test('an absent evolution block resolves the documented defaults', () => {
        const parsed = spurConfigSchema.parse({});
        expect(parsed.evolution?.rsi).toEqual({
            maxTrialsPerCycle: 3,
            maxCostUsdPerCycle: 2,
            maxWallClockMsPerCycle: 1_200_000,
            cooldownHours: 72,
            canaryWindowRuns: 5,
            canaryWindowHours: 48,
            tier2Pr: false,
            crossProject: false,
        });
        // The published default object and the schema cannot drift.
        expect(parsed.evolution?.rsi).toEqual({ ...EVOLUTION_RSI_DEFAULTS });
    });

    test('a partial block keeps the defaults for the keys it omits', () => {
        const parsed = spurConfigSchema.parse({ evolution: { rsi: { maxTrialsPerCycle: 1 } } });
        expect(parsed.evolution?.rsi.maxTrialsPerCycle).toBe(1);
        expect(parsed.evolution?.rsi.cooldownHours).toBe(72);
        expect(parsed.evolution?.rsi.tier2Pr).toBe(false);
    });

    test('the switches are booleans, not strings', () => {
        expect(evolutionRsiConfigSchema.safeParse({ tier2Pr: 'true' }).success).toBe(false);
        expect(evolutionRsiConfigSchema.safeParse({ crossProject: 'yes' }).success).toBe(false);
        expect(evolutionRsiConfigSchema.safeParse({ tier2Pr: true, crossProject: true }).success).toBe(true);
    });
});

describe('evolution.rsi validation (I623 AC3)', () => {
    test('a non-positive or non-numeric cap fails naming the key, never silently defaulted', () => {
        for (const [key, value] of [
            ['maxTrialsPerCycle', -1],
            ['maxTrialsPerCycle', 0],
            ['maxTrialsPerCycle', 2.5],
            ['maxCostUsdPerCycle', -0.5],
            ['maxWallClockMsPerCycle', 0],
            ['cooldownHours', -2],
            ['canaryWindowRuns', 0],
            ['canaryWindowHours', -48],
        ] as const) {
            const result = spurConfigSchema.safeParse({ evolution: { rsi: { [key]: value } } });
            expect([key, value, result.success]).toEqual([key, value, false]);
            if (!result.success) {
                expect(result.error.issues[0]?.path).toEqual(['evolution', 'rsi', key]);
            }
        }
    });

    test('a project config file with a negative cap fails load naming evolution.rsi.<key>', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'evolution-rsi-'));
        try {
            mkdirSync(join(dir, '.spur'), { recursive: true });
            writeFileSync(
                join(dir, '.spur', 'config.yaml'),
                'name: fixture\nevolution:\n  rsi:\n    maxCostUsdPerCycle: -3\n',
                'utf-8',
            );
            // Deterministic layering: read the fixture project only, never the operator's global file.
            setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
            try {
                await expect(loadSpurConfig(dir)).rejects.toThrow(/evolution\.rsi\.maxCostUsdPerCycle/);
            } finally {
                removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
