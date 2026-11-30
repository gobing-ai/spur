import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    type CanaryCohort,
    type CanaryWatchDeps,
    createCanarySettlement,
    readSettlement,
    settleCanaries,
    tripwireRegressed,
    verifiedRateRegressed,
    windowComplete,
} from '../../src/evolution/canary-watch';
import { capture, openWatch, type WatchRecord } from '../../src/evolution/snapshot';

/**
 * Canary Watch settlement (feature I623 R4/R6, AC5/AC6).
 *
 * Failure modes first — each would either roll back a healthy promotion or lock a broken one:
 *   - a null verifiedRate read as a regression
 *   - a zero-run expiry rolled back on no evidence
 *   - a second settle pass reverting again, or emitting twice
 *   - a rollback that records the trial before restoring the live bytes
 */

const p = (...parts: readonly string[]): string => parts.join('/');
const TARGET = p('.spur', 'context', 'learnings.md');

interface Fixture {
    dir: string;
    deps: CanaryWatchDeps;
    trials: { outcome: string; rootCause?: string; cooldownHours?: number }[];
    events: { event: string; payload: Record<string, unknown> }[];
}

/** A project with one promoted Tier-1 override and its watch record. */
function fixture(
    behaviour: { cohort: CanaryCohort; baseline?: Record<string, number | null>; nowIso?: string },
    watchOver: Partial<WatchRecord> = {},
): Fixture {
    const dir = mkdtempSync(join(tmpdir(), 'rsi-canary-'));
    mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
    writeFileSync(join(dir, TARGET), 'original bytes\n', 'utf-8');
    // Capture the pre-promotion state, as 1494's promoteTier1 would have.
    capture({ projectRoot: dir, trialId: 't1', proposalId: 'pr1', targetPath: TARGET });
    writeFileSync(join(dir, TARGET), 'promoted bytes\n', 'utf-8');
    const watch: WatchRecord = {
        proposalId: 'pr1',
        trialId: 't1',
        targetPath: TARGET,
        baselineMetrics: { verifiedRate: 0.9, tripwireRate: 0, ...behaviour.baseline },
        windowRuns: 5,
        windowExpiresAt: '2026-11-30T00:00:00.000Z',
        promotedAt: '2026-11-29T00:00:00.000Z',
        ...watchOver,
    };
    const watchPath = openWatch(dir, 't1', watch);
    void watchPath;
    const trials: Fixture['trials'] = [];
    const events: Fixture['events'] = [];
    const deps: CanaryWatchDeps = {
        projectRoot: dir,
        nowIso: behaviour.nowIso ?? '2026-11-29T06:00:00.000Z',
        cooldownHours: 72,
        measureCohort: async () => behaviour.cohort,
        recordTrial: async (input) => {
            trials.push({
                outcome: input.outcome,
                ...(input.rootCause !== undefined ? { rootCause: input.rootCause } : {}),
                ...(input.cooldownHours !== undefined ? { cooldownHours: input.cooldownHours } : {}),
            });
        },
        emit: async (event, payload) => {
            events.push({ event, payload });
        },
    };
    return { dir, deps, trials, events };
}

describe('settlement rules (I623 R6)', () => {
    test('a null verifiedRate on either side is never a regression', () => {
        expect(verifiedRateRegressed({ runs: 9, verifiedRate: null, tripwireRate: null }, 0.9)).toBe(false);
        expect(verifiedRateRegressed({ runs: 9, verifiedRate: 0.1, tripwireRate: null }, null)).toBe(false);
        expect(verifiedRateRegressed({ runs: 9, verifiedRate: 0.5, tripwireRate: null }, 0.9)).toBe(true);
    });

    test('the tripwire rule is 2x the baseline, or two fired runs when the baseline is zero', () => {
        expect(tripwireRegressed({ runs: 10, verifiedRate: null, tripwireRate: 0.1 }, 0.1)).toBe(false);
        expect(tripwireRegressed({ runs: 10, verifiedRate: null, tripwireRate: 0.2 }, 0.1)).toBe(true);
        expect(tripwireRegressed({ runs: 10, verifiedRate: null, tripwireRate: 0.1 }, 0)).toBe(false);
        expect(tripwireRegressed({ runs: 10, verifiedRate: null, tripwireRate: 0.2 }, 0)).toBe(true);
        expect(tripwireRegressed({ runs: 10, verifiedRate: null, tripwireRate: null }, 0)).toBe(false);
    });

    test('a window completes on run count or on expiry', () => {
        const watch = { windowRuns: 5, windowExpiresAt: '2026-11-30T00:00:00.000Z' } as WatchRecord;
        expect(windowComplete(watch, { runs: 5, verifiedRate: 1, tripwireRate: 0 }, '2026-11-29T00:00:00.000Z')).toBe(
            true,
        );
        expect(windowComplete(watch, { runs: 1, verifiedRate: 1, tripwireRate: 0 }, '2026-11-29T00:00:00.000Z')).toBe(
            false,
        );
        expect(windowComplete(watch, { runs: 1, verifiedRate: 1, tripwireRate: 0 }, '2026-12-01T00:00:00.000Z')).toBe(
            true,
        );
    });
});

describe('settleCanaries (I623 AC5/AC6)', () => {
    test('a verified-rate regression restores the snapshot, records a reverted trial and emits rollback', async () => {
        const h = fixture({ cohort: { runs: 3, verifiedRate: 0.5, tripwireRate: 0 } });
        try {
            const outcomes = await settleCanaries(h.deps);
            expect(outcomes).toHaveLength(1);
            expect(outcomes[0]?.record).toMatchObject({
                settlement: 'reverted',
                regressedMetric: 'verifiedRate',
                inconclusive: false,
            });
            // The live bytes are the pre-promotion snapshot again.
            expect(readFileSync(join(h.dir, TARGET), 'utf-8')).toBe('original bytes\n');
            expect(h.trials).toEqual([
                { outcome: 'reverted', rootCause: 'canary-regression:verifiedRate', cooldownHours: 72 },
            ]);
            expect(h.events.map((entry) => entry.event)).toEqual(['evolution.rollback']);
            expect(h.events[0]?.payload.targetPath).toBe(TARGET);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a second settle pass is a no-op: no second revert, no second event', async () => {
        const h = fixture({ cohort: { runs: 3, verifiedRate: 0.5, tripwireRate: 0 } });
        try {
            await settleCanaries(h.deps);
            const second = await settleCanaries(h.deps);
            expect(second).toEqual([]);
            expect(h.trials).toHaveLength(1);
            expect(h.events).toHaveLength(1);
            expect(readSettlement(h.dir, 't1')?.settlement).toBe('reverted');
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a healthy cohort of windowRuns locks the promotion without touching the live file', async () => {
        const h = fixture({ cohort: { runs: 5, verifiedRate: 0.95, tripwireRate: 0 } });
        try {
            const outcomes = await settleCanaries(h.deps);
            expect(outcomes[0]?.record).toMatchObject({ settlement: 'promoted', inconclusive: false });
            expect(outcomes[0]?.restored).toBe(false);
            expect(readFileSync(join(h.dir, TARGET), 'utf-8')).toBe('promoted bytes\n');
            expect(h.trials).toEqual([{ outcome: 'promoted' }]);
            expect(h.events.map((entry) => entry.event)).toEqual(['evolution.promoted']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('an expiry with zero runs locks the promotion as inconclusive, never rolls back', async () => {
        const h = fixture({
            cohort: { runs: 0, verifiedRate: null, tripwireRate: null },
            nowIso: '2026-12-02T00:00:00.000Z',
        });
        try {
            const outcomes = await settleCanaries(h.deps);
            expect(outcomes[0]?.record).toMatchObject({ settlement: 'promoted', inconclusive: true });
            expect(readFileSync(join(h.dir, TARGET), 'utf-8')).toBe('promoted bytes\n');
            expect(h.events[0]?.payload.metrics).toMatchObject({ inconclusive: true });
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('an open window inside its bounds settles nothing at all', async () => {
        const h = fixture({ cohort: { runs: 2, verifiedRate: 0.95, tripwireRate: 0 } });
        try {
            expect(await settleCanaries(h.deps)).toEqual([]);
            expect(h.trials).toEqual([]);
            expect(h.events).toEqual([]);
            expect(readSettlement(h.dir, 't1')).toBeNull();
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a tripwire spike alone rolls back and names that metric', async () => {
        const h = fixture({
            cohort: { runs: 4, verifiedRate: 0.95, tripwireRate: 0.5 },
            baseline: { tripwireRate: 0.1 },
        });
        try {
            const outcomes = await settleCanaries(h.deps);
            expect(outcomes[0]?.record).toMatchObject({
                settlement: 'reverted',
                regressedMetric: 'tripwireRate',
            });
            expect(h.trials[0]?.rootCause).toBe('canary-regression:tripwireRate');
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('missing watch baseline keys fall back to the pre-promotion cohort', async () => {
        const h = fixture({
            cohort: { runs: 3, verifiedRate: 0.5, tripwireRate: 0.5 },
            baseline: { verifiedRate: null, tripwireRate: null },
        });
        h.deps.measureBaselineCohort = async ({ sinceIso, untilIso }) => {
            expect(Date.parse(sinceIso)).toBe(Date.parse('2026-11-28T00:00:00.000Z'));
            expect(untilIso).toBe('2026-11-29T00:00:00.000Z');
            return { runs: 4, verifiedRate: 0.9, tripwireRate: 0.1 };
        };
        try {
            const outcomes = await settleCanaries(h.deps);
            expect(outcomes[0]?.record).toMatchObject({ settlement: 'reverted', regressedMetric: 'verifiedRate' });
            expect(readFileSync(join(h.dir, TARGET), 'utf-8')).toBe('original bytes\n');
            expect(h.events.map((entry) => entry.event)).toEqual(['evolution.rollback']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });
});

describe('createCanarySettlement (I623 R4 wiring)', () => {
    test('builds a settle pass over the project DB and reports through the injected seams', async () => {
        // A migrated in-memory ledger with one promoted watch and no cohort runs after it.
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dir = mkdtempSync(join(tmpdir(), 'rsi-canary-wired-'));
        try {
            mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
            writeFileSync(join(dir, TARGET), 'promoted\n', 'utf-8');
            capture({ projectRoot: dir, trialId: 'w1', proposalId: 'pr1', targetPath: TARGET });
            openWatch(dir, 'w1', {
                proposalId: 'pr1',
                trialId: 'w1',
                targetPath: TARGET,
                baselineMetrics: { verifiedRate: 0.9, tripwireRate: 0 },
                windowRuns: 5,
                windowExpiresAt: '2026-11-29T01:00:00.000Z',
                promotedAt: '2026-11-29T00:00:00.000Z',
            });
            const trials: string[] = [];
            const events: string[] = [];
            const settle = createCanarySettlement({
                db: adapter,
                projectRoot: dir,
                nowIso: '2026-11-29T02:00:00.000Z',
                cooldownHours: 72,
                recordTrial: async (input) => {
                    trials.push(input.outcome);
                },
                emit: async (event) => {
                    events.push(event);
                },
            });
            const outcomes = await settle();
            // No cohort runs and an expired window: locked as inconclusive, never rolled back.
            expect(outcomes).toHaveLength(1);
            expect(outcomes[0]?.record).toMatchObject({ settlement: 'promoted', inconclusive: true });
            expect(trials).toEqual(['promoted']);
            expect(events).toEqual(['evolution.promoted']);
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('promoted\n');
        } finally {
            await adapter.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
