import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listWatches, restore, sha256Of } from '../../src/evolution/snapshot';
import { promoteTier1, promoteTier2 } from '../../src/evolution/tier-promotion';

/**
 * Tier dispatch (feature I623 R5/R6, AC5/AC6).
 *
 * Failure modes first — each would publish or clobber something it must not:
 *   - a Tier-1 write over an operator's concurrent edit (dirty target or moved bytes)
 *   - a Tier-2 candidate that reaches the live tree or pushes without the durable opt-in
 *   - a promotion whose snapshot cannot restore the prior state
 */

const p = (...parts: readonly string[]): string => parts.join('/');
const TARGET = p('.spur', 'context', 'learnings.md');

function project(bytes: string | null): string {
    const dir = mkdtempSync(join(tmpdir(), 'rsi-promote-'));
    mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
    if (bytes !== null) writeFileSync(join(dir, TARGET), bytes, 'utf-8');
    return dir;
}

const baseline = { verifiedWithoutCorrectionRate: 0.8, p50WallClockMs: 1000, p50TokenCostUsd: 1, agentRunCount: 3 };

describe('promoteTier1 (I623 R5/AC5)', () => {
    test('writes the candidate, snapshots the prior bytes and opens a watch', () => {
        const dir = project('original\n');
        try {
            const result = promoteTier1({
                projectRoot: dir,
                proposalId: 'pr1',
                trialId: 't1',
                targetPath: TARGET,
                candidateBytes: 'improved\n',
                trialStartSha256: sha256Of('original\n'),
                baselineMetrics: baseline,
                windowRuns: 5,
                windowHours: 48,
                nowIso: '2026-11-29T00:00:00.000Z',
            });
            expect(result.ok).toBe(true);
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('improved\n');
            const watches = listWatches(dir);
            expect(watches).toHaveLength(1);
            expect(watches[0]).toMatchObject({
                proposalId: 'pr1',
                trialId: 't1',
                windowRuns: 5,
                windowExpiresAt: '2026-12-01T00:00:00.000Z',
            });
            // The snapshot restores what the promotion replaced.
            restore(dir, 't1');
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a dirty live target refuses with live-target-changed and writes nothing', () => {
        const dir = project('original\n');
        try {
            const result = promoteTier1({
                projectRoot: dir,
                proposalId: 'pr1',
                trialId: 't2',
                targetPath: TARGET,
                candidateBytes: 'improved\n',
                trialStartSha256: sha256Of('original\n'),
                baselineMetrics: baseline,
                windowRuns: 5,
                windowHours: 48,
                nowIso: '2026-11-29T00:00:00.000Z',
                isDirty: () => true,
            });
            expect(result).toMatchObject({ ok: false, refusal: 'live-target-changed' });
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');
            expect(listWatches(dir)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('bytes that moved since the trial started refuse instead of overwriting', () => {
        const dir = project('edited by the operator meanwhile\n');
        try {
            const result = promoteTier1({
                projectRoot: dir,
                proposalId: 'pr1',
                trialId: 't3',
                targetPath: TARGET,
                candidateBytes: 'improved\n',
                trialStartSha256: sha256Of('original\n'),
                baselineMetrics: baseline,
                windowRuns: 5,
                windowHours: 48,
                nowIso: '2026-11-29T00:00:00.000Z',
            });
            expect(result).toMatchObject({ ok: false, refusal: 'live-target-changed' });
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('edited by the operator meanwhile\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a target that did not exist before is promoted and restores by unlinking', () => {
        const dir = project(null);
        try {
            const result = promoteTier1({
                projectRoot: dir,
                proposalId: 'pr1',
                trialId: 't4',
                targetPath: TARGET,
                candidateBytes: 'brand new\n',
                trialStartSha256: null,
                baselineMetrics: baseline,
                windowRuns: 5,
                windowHours: 48,
                nowIso: '2026-11-29T00:00:00.000Z',
            });
            expect(result.ok).toBe(true);
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('brand new\n');
            restore(dir, 't4');
            expect(existsSync(join(dir, TARGET))).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('promoteTier2 (I623 R6/AC6)', () => {
    test('delivers a task citing the receipt and lane, and never pushes without the opt-in', async () => {
        const dir = project('original\n');
        try {
            const created: { title: string; body: string }[] = [];
            const result = await promoteTier2({
                projectRoot: dir,
                proposalId: 'pr2',
                trialId: 't5',
                proposalHypothesis: 'dedupe the check hop',
                targetPath: p('config', 'workflows', 'task-pipeline.yaml'),
                laneBranch: 'sp/run-rsi-pr2-1',
                receiptPath: p('.spur', 'evolution', 'receipts', 'pr2-1.json'),
                tier2Pr: false,
                createTask: async (input) => {
                    created.push(input);
                    return { wbs: '9631' };
                },
            });
            expect(result).toMatchObject({ ok: true, taskWbs: '9631', prUrl: null, prError: null, retainLane: true });
            expect(created[0]?.body).toContain('sp/run-rsi-pr2-1');
            expect(created[0]?.body).toContain('pr2-1.json');
            // The live tree is untouched by a Tier-2 delivery.
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the durable opt-in opens a PR; a failing publish still keeps the task', async () => {
        const dir = project('original\n');
        try {
            const opened: string[] = [];
            const ok = await promoteTier2({
                projectRoot: dir,
                proposalId: 'pr3',
                trialId: 't6',
                proposalHypothesis: 'h',
                targetPath: TARGET,
                laneBranch: 'sp/run-rsi-pr3-1',
                receiptPath: 'receipt.json',
                tier2Pr: true,
                createTask: async () => ({ wbs: '9632' }),
                openPullRequest: async (input) => {
                    opened.push(input.branch);
                    return { url: 'https://example.invalid/pr/1' };
                },
            });
            expect(ok.prUrl).toBe('https://example.invalid/pr/1');
            expect(opened).toEqual(['sp/run-rsi-pr3-1']);

            const failed = await promoteTier2({
                projectRoot: dir,
                proposalId: 'pr4',
                trialId: 't7',
                proposalHypothesis: 'h',
                targetPath: TARGET,
                laneBranch: 'sp/run-rsi-pr4-1',
                receiptPath: 'receipt.json',
                tier2Pr: true,
                createTask: async () => ({ wbs: '9633' }),
                openPullRequest: async () => {
                    throw new Error('gh not authenticated');
                },
            });
            expect(failed).toMatchObject({ taskWbs: '9633', prUrl: null, prError: 'gh not authenticated' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
