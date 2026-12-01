import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { RatchetCaps, RatchetProposal, RatchetTrialResult } from '../../src/evolution/ratchet-runner';
import {
    acquireRsiLoopLease,
    RSI_LOOP_RESOURCE,
    RsiLoopService,
    releaseRsiLoopLease,
} from '../../src/evolution/rsi-loop-service';

/**
 * The RSI loop's cycle and single-flight (feature I623 R5/R6, AC3/AC4).
 *
 * Failure modes first — each would spend money or overlap runs unattended:
 *   - a second process starting a cycle while the first holds the lease
 *   - a cap checked after the trial that exceeded it
 *   - an unrun proposal silently dropped instead of staying queued
 *   - a cycle that reports a stop reason its trials contradict
 */

const CAPS: RatchetCaps = {
    maxTrialsPerCycle: 3,
    maxCostUsdPerCycle: 2,
    maxWallClockMsPerCycle: 1_200_000,
    cooldownHours: 72,
    canaryWindowRuns: 5,
    canaryWindowHours: 48,
    tier2Pr: false,
};

const proposal = (id: string): RatchetProposal => ({
    id,
    findingKey: `finding:${id}`,
    targetSurface: 'workflow',
    targetPath: '.spur/workflows/x.yaml',
    hypothesis: 'h',
});

const trialAt = (proposalId: string, costUsd: number, wallClockMs = 1000): RatchetTrialResult => ({
    outcome: 'rejected',
    rootCause: 'pareto-not-better',
    costUsd,
    wallClockMs,
    receiptPath: `.spur/evolution/receipts/${proposalId}-1.json`,
});

/** A cycle over a fixed queue with a controllable clock. */
function cycle(
    ids: string[],
    over: {
        costs?: number[];
        walls?: number[];
        suppressed?: string[];
        excluded?: string[];
        clockStepMs?: number;
    } = {},
) {
    const dir = mkdtempSync(join(tmpdir(), 'rsi-cycle-'));
    let clock = Date.parse('2026-11-29T05:30:00.000Z');
    const step = over.clockStepMs ?? 0;
    const ran: string[] = [];
    const service = new RsiLoopService({
        projectRoot: dir,
        candidates: async () => ids.map(proposal),
        excludedTier3: async () => over.excluded ?? [],
        isSuppressed: async (candidate) => (over.suppressed ?? []).includes(candidate.id),
        runTrial: async (candidate) => {
            ran.push(candidate.id);
            const index = ran.length - 1;
            const result = trialAt(candidate.id, over.costs?.[index] ?? 0.1, over.walls?.[index] ?? 1000);
            clock += step;
            return result;
        },
        now: () => new Date(clock),
    });
    return { dir, service, ran, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('runCycle caps (I623 AC4)', () => {
    test('five queued proposals with maxTrials 3 run three trials and leave two queued', async () => {
        const h = cycle(['a', 'b', 'c', 'd', 'e']);
        try {
            const summary = await h.service.runCycle({ runId: 'run-1', caps: CAPS });
            expect(h.ran).toEqual(['a', 'b', 'c']);
            expect(summary).toMatchObject({ stopReason: 'max-trials', remaining: ['d', 'e'] });
            expect(summary.trials).toHaveLength(3);
            // The cycle record is the durable evidence.
            const record = JSON.parse(
                readFileSync(join(h.dir, '.spur', 'evolution', 'cycles', 'run-1.json'), 'utf-8'),
            ) as { stopReason: string; remaining: string[] };
            expect(record.stopReason).toBe('max-trials');
            expect(record.remaining).toEqual(['d', 'e']);
        } finally {
            h.cleanup();
        }
    });

    test('a projected cost over the cap stops before the trial that would exceed it', async () => {
        // First trial is charged 2/3; the second would project 1.333 > 1.5 only after one 0.9 run.
        const h = cycle(['a', 'b', 'c'], { costs: [0.9, 0.9, 0.9] });
        try {
            const summary = await h.service.runCycle({ runId: 'run-2', caps: { ...CAPS, maxCostUsdPerCycle: 1.5 } });
            expect(summary.stopReason).toBe('max-cost');
            expect(h.ran).toHaveLength(1);
            expect(summary.remaining).toEqual(['b', 'c']);
        } finally {
            h.cleanup();
        }
    });

    test('a projected wall-clock over the cap stops before starting another trial', async () => {
        const h = cycle(['a', 'b'], { walls: [900_000, 900_000], clockStepMs: 900_000 });
        try {
            const summary = await h.service.runCycle({ runId: 'run-3', caps: CAPS });
            expect(summary.stopReason).toBe('max-wall-clock');
            expect(h.ran).toHaveLength(1);
            expect(summary.remaining).toEqual(['b']);
        } finally {
            h.cleanup();
        }
    });

    test('an empty queue stops with queue-empty and runs nothing', async () => {
        const h = cycle([]);
        try {
            const summary = await h.service.runCycle({ runId: 'run-4', caps: CAPS });
            expect(summary).toMatchObject({ stopReason: 'queue-empty', trials: [], remaining: [] });
            expect(h.ran).toEqual([]);
        } finally {
            h.cleanup();
        }
    });

    test('tier-3 exclusions ride the cycle record instead of vanishing', async () => {
        const h = cycle(['a'], { excluded: ['tier3-x', 'tier3-y'] });
        try {
            const summary = await h.service.runCycle({ runId: 'run-6', caps: CAPS });
            expect(summary.excludedTier3).toEqual(['tier3-x', 'tier3-y']);
            // An excluded proposal is neither run nor reported as still queued.
            expect(h.ran).toEqual(['a']);
            expect(summary.remaining).toEqual([]);
            const record = JSON.parse(
                readFileSync(join(h.dir, '.spur', 'evolution', 'cycles', 'run-6.json'), 'utf-8'),
            ) as { excludedTier3: string[] };
            expect(record.excludedTier3).toEqual(['tier3-x', 'tier3-y']);
        } finally {
            h.cleanup();
        }
    });

    test('a suppressed proposal is skipped without consuming a trial slot', async () => {
        const h = cycle(['a', 'b', 'c', 'd'], { suppressed: ['a'] });
        try {
            const summary = await h.service.runCycle({ runId: 'run-5', caps: CAPS });
            expect(h.ran).toEqual(['b', 'c', 'd']);
            expect(summary.stopReason).toBe('max-trials');
            // A suppressed proposal is not "remaining": the next cycle re-evaluates its cooldown.
            expect(summary.remaining).toEqual([]);
        } finally {
            h.cleanup();
        }
    });
});

describe('single flight (I623 AC3)', () => {
    test('a second holder is refused while the lease is live, and admitted after release', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            expect(await acquireRsiLoopLease(adapter, { runId: 'run-a', wallClockMs: 60_000 })).toEqual({
                admitted: true,
            });
            const refused = await acquireRsiLoopLease(adapter, { runId: 'run-b', wallClockMs: 60_000 });
            expect(refused.admitted).toBe(false);
            expect(refused).toMatchObject({ holders: ['run-a'] });
            expect(RSI_LOOP_RESOURCE).toBe('rsi-loop');

            await releaseRsiLoopLease(adapter, 'run-a');
            expect(await acquireRsiLoopLease(adapter, { runId: 'run-b', wallClockMs: 60_000 })).toEqual({
                admitted: true,
            });
        } finally {
            await adapter.close();
        }
    });

    test('re-entrant acquire by the same holder is admitted, not treated as a conflict', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            await acquireRsiLoopLease(adapter, { runId: 'run-a', wallClockMs: 60_000 });
            expect(await acquireRsiLoopLease(adapter, { runId: 'run-a', wallClockMs: 60_000 })).toEqual({
                admitted: true,
            });
        } finally {
            await adapter.close();
        }
    });
});
