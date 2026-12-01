import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RatchetDeps, type RatchetProposal, runRatchetTrial } from '../../src/evolution/ratchet-runner';
import { listWatches } from '../../src/evolution/snapshot';
import type { ParetoMetricSet } from '../../src/workflow/promotion-evaluation';

/**
 * Ratchet trial order (feature I623 R1/R2/R4/R7/R8, AC4/AC7/AC8).
 *
 * Failure modes first — each would break isolation or the evidence trail:
 *   - a Tier-3 or skill-target proposal that still creates a lane
 *   - a mutation that edits a file other than the declared target and is not caught
 *   - an uncommitted candidate that reaches the eval harness (which reads HEAD)
 *   - a rejected trial with no recorded root cause, or a promoted trial with no receipt/cost
 *   - a lane left behind on any non-Tier-2 exit
 */

const p = (...parts: readonly string[]): string => parts.join('/');

const metrics = (over: Partial<ParetoMetricSet> = {}): ParetoMetricSet => ({
    verifiedWithoutCorrectionRate: 0.8,
    p50WallClockMs: 1000,
    p50TokenCostUsd: 1,
    agentRunCount: 3,
    ...over,
});

interface Harness {
    dir: string;
    deps: RatchetDeps;
    events: string[];
    trials: { outcome: string; rootCause?: string; cooldownHours?: number; proposalStatus?: string }[];
    disposed: string[];
    retained: string[];
    lanePath: string;
}

/** A fake lane in a temp dir plus recorded collaborators; the live tree is a real temp dir. */
function harness(
    over: Partial<RatchetDeps> = {},
    behaviour: {
        /** The trial's target, so a fake scope report matches it by default. */
        target?: string;
        changedPaths?: string[];
        replayOk?: boolean;
        tuning?: Partial<ParetoMetricSet>;
        holdout?: Partial<ParetoMetricSet>;
        dirty?: boolean;
    } = {},
): Harness {
    const dir = mkdtempSync(join(tmpdir(), 'rsi-ratchet-'));
    const lanePath = join(dir, '.lane');
    mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
    mkdirSync(join(dir, 'config', 'workflows'), { recursive: true });
    writeFileSync(join(dir, '.spur', 'context', p('learnings.md')), 'original\n', 'utf-8');
    writeFileSync(join(dir, 'config', 'workflows', 'task-pipeline.yaml'), 'name: task-pipeline\n', 'utf-8');
    mkdirSync(join(lanePath, '.spur', 'context'), { recursive: true });
    mkdirSync(join(lanePath, 'config', 'workflows'), { recursive: true });

    const events: string[] = [];
    const trials: Harness['trials'] = [];
    const disposed: string[] = [];
    const retained: string[] = [];

    const deps: RatchetDeps = {
        repoRoot: dir,
        caps: {
            maxCostUsdPerCycle: 2,
            maxTrialsPerCycle: 4,
            maxWallClockMsPerCycle: 1_200_000,
            cooldownHours: 72,
            canaryWindowRuns: 5,
            canaryWindowHours: 48,
            tier2Pr: false,
        },
        priorAttempts: 0,
        lane: {
            open: async () => {
                events.push('lane.open');
                return { path: lanePath, branch: 'sp/run-rsi-pr1-1' };
            },
            retain: async () => {
                events.push('lane.retain');
                retained.push('1');
            },
            dispose: async () => {
                events.push('lane.dispose');
                disposed.push('1');
            },
        },
        lookupMemory: async () => ({ cooldownActive: false, cooldownUntil: null }),
        mutate: async (lane, proposal) => {
            events.push('mutate');
            writeFileSync(join(lane.path, proposal.targetPath), 'candidate\n', 'utf-8');
        },
        changedPaths: async () => behaviour.changedPaths ?? [behaviour.target ?? TARGET_PROPOSAL.targetPath],
        commitLane: async () => {
            events.push('commit');
            return 'deadbeef';
        },
        replay: async () => {
            events.push('replay');
            return { ok: behaviour.replayOk ?? true };
        },
        evalSplit: async (_lane, split) => {
            events.push(`eval.${split}`);
            // A default candidate wins on the p50 wall axis, so an unmodified harness promotes.
            const winning = { p50WallClockMs: 800 };
            return {
                metrics: metrics(
                    split === 'tuning' ? { ...winning, ...behaviour.tuning } : { ...winning, ...behaviour.holdout },
                ),
            };
        },
        baseline: { tuning: { metrics: metrics() }, holdout: { metrics: metrics() } },
        recordTrial: async (input) => {
            trials.push({
                outcome: input.outcome,
                ...(input.rootCause !== undefined ? { rootCause: input.rootCause } : {}),
                ...(input.cooldownHours !== undefined ? { cooldownHours: input.cooldownHours } : {}),
                ...(input.proposalStatus !== undefined ? { proposalStatus: input.proposalStatus } : {}),
            });
        },
        deliverTask: async () => ({ wbs: '9640' }),
        now: () => new Date('2026-11-29T00:00:00.000Z'),
        measureCostUsd: () => 0.5,
        ...(behaviour.dirty !== undefined ? { isDirty: () => behaviour.dirty as boolean } : {}),
        ...over,
    };
    return { dir, deps, events, trials, disposed, retained, lanePath };
}

const TARGET_PROPOSAL: RatchetProposal = {
    id: 'pr1',
    findingKey: 'wrapup:xyz',
    targetSurface: 'workflow',
    targetPath: p('config', 'workflows', 'task-pipeline.yaml'),
    hypothesis: 'drop one redundant hop',
};

const TIER1_PROPOSAL: RatchetProposal = {
    ...TARGET_PROPOSAL,
    id: 'pr2',
    targetSurface: 'code',
    targetPath: p('.spur', 'context', 'learnings.md'),
};

describe('trial order (I623 R4/R8/AC8)', () => {
    test('a winning trial commits before replay and eval, then promotes', async () => {
        const h = harness({}, {});
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result.outcome).toBe('pr-opened');
            // R8: the commit precedes replay and every eval, so the harness sees HEAD.
            expect(h.events).toEqual([
                'lane.open',
                'mutate',
                'commit',
                'replay',
                'eval.tuning',
                'eval.holdout',
                'lane.retain',
            ]);
            expect(result.receiptPath).toBe(p('.spur', 'evolution', 'receipts', 'pr1-1.json'));
            expect(readFileSync(join(h.dir, result.receiptPath), 'utf-8')).toContain('comparison');
            expect(h.trials).toEqual([{ outcome: 'pr-opened' }]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('the eval runner receives a lane whose HEAD carries the candidate commit', async () => {
        const h = harness({}, {});
        try {
            await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            // The commit ran before either eval, which is the only ordering that makes the lane's
            // worktree at HEAD contain the candidate.
            const commitIndex = h.events.indexOf('commit');
            expect(commitIndex).toBeGreaterThan(-1);
            expect(h.events.indexOf('eval.tuning')).toBeGreaterThan(commitIndex);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a Tier-1 winner writes the live target, snapshots it and opens a watch', async () => {
        const h = harness({}, { target: TIER1_PROPOSAL.targetPath });
        try {
            const result = await runRatchetTrial(TIER1_PROPOSAL, h.deps);
            expect(result.outcome).toBe('promoted');
            expect(readFileSync(join(h.dir, TIER1_PROPOSAL.targetPath), 'utf-8')).toBe('candidate\n');
            const watches = listWatches(h.dir);
            expect(watches).toHaveLength(1);
            expect(watches[0]?.targetPath).toBe(TIER1_PROPOSAL.targetPath);
            // A Tier-1 trial disposes its lane; only Tier 2 retains one.
            expect(h.disposed).toEqual(['1']);
            expect(h.retained).toEqual([]);
            expect(h.trials).toEqual([{ outcome: 'promoted', proposalStatus: 'evaluating' }]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });
});

describe('refusals before a lane (I623 AC7)', () => {
    test('a Tier-3 target is rejected before any lane opens', async () => {
        const h = harness({}, {});
        try {
            const result = await runRatchetTrial(
                { ...TARGET_PROPOSAL, targetPath: p('packages', 'config', 'src', 'index.ts') },
                h.deps,
            );
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'tier-3-protected' });
            expect(h.events).toEqual([]);
            expect(h.trials[0]).toMatchObject({
                outcome: 'rejected',
                rootCause: 'tier-3-protected',
                cooldownHours: 72,
            });
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a symlink-escaped target is refused before any lane opens', async () => {
        const h = harness({}, {});
        try {
            const result = await runRatchetTrial({ ...TARGET_PROPOSAL, targetPath: '../outside/x.yaml' }, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'tier-3-protected' });
            expect(h.events).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a skill target without the 1498 optimizer records skill-eval-unsupported (AC8)', async () => {
        const h = harness({}, {});
        try {
            const result = await runRatchetTrial({ ...TARGET_PROPOSAL, targetSurface: 'skill' }, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'skill-eval-unsupported' });
            expect(h.events).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a live SIM cooldown rejects without a lane or a token', async () => {
        const h = harness({
            lookupMemory: async () => ({ cooldownActive: true, cooldownUntil: '2026-12-02T00:00:00.000Z' }),
        });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'sim-cooldown' });
            expect(h.events).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('Tier 0 is classified but has no handler yet (deferred by Q&A)', async () => {
        const h = harness({}, {});
        try {
            const result = await runRatchetTrial(
                { ...TARGET_PROPOSAL, targetPath: p('config', 'pipeline-budgets.json') },
                h.deps,
            );
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'tier-0-unhandled' });
            expect(h.events).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('missing HEAD baseline fails closed before opening a lane or mutating', async () => {
        const h = harness({ baseline: { tuning: null, holdout: null } }, {});
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'error', rootCause: 'baseline-eval-missing', costUsd: 0 });
            expect(h.events).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });
});

describe('rejections after a lane (I623 AC4)', () => {
    test('an out-of-scope edit is rejected and the lane disposed, leaving the live tree unchanged', async () => {
        const h = harness({}, { changedPaths: [TARGET_PROPOSAL.targetPath, p('config', 'workflows', 'other.yaml')] });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'scope-violation' });
            expect(h.events).toEqual(['lane.open', 'mutate', 'lane.dispose']);
            expect(h.disposed).toEqual(['1']);
            expect(readFileSync(join(h.dir, 'config', 'workflows', 'task-pipeline.yaml'), 'utf-8')).toBe(
                'name: task-pipeline\n',
            );
            expect(existsSync(join(h.dir, '.spur', 'evolution', 'snapshots'))).toBe(false);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a failed replay is rejected with its root cause and a cooldown', async () => {
        const h = harness({ replay: async () => ({ ok: false, rootCause: 'workflow-invalid', detail: 'bad guard' }) });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'workflow-invalid' });
            expect(h.trials[0]).toMatchObject({
                outcome: 'rejected',
                rootCause: 'workflow-invalid',
                cooldownHours: 72,
            });
            // The replay stub replaces the harness one, so it records no event; the commit still
            // precedes it and the lane is still disposed after the rejection.
            expect(h.events).toEqual(['lane.open', 'mutate', 'commit', 'lane.dispose']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a Pareto regression is rejected and the breakdown lands in the receipt', async () => {
        const h = harness({}, { tuning: { p50WallClockMs: 5000 } });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'pareto-not-better' });
            const receipt = readFileSync(join(h.dir, result.receiptPath), 'utf-8');
            expect(receipt).toContain('p50WallClockMs');
            expect(receipt).toContain('worse');
            // Cost discipline: a tuning failure must not pay for holdout.
            expect(h.events).toEqual(['lane.open', 'mutate', 'commit', 'replay', 'eval.tuning', 'lane.dispose']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('an unreported cost is charged one cycle share, never zero (R7)', async () => {
        const h = harness({ measureCostUsd: () => null });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result.costUsd).toBe(0.5); // maxCostUsdPerCycle 2 / maxTrialsPerCycle 4
            // 1505 R5: the receipt still states what is known — nothing here.
            const receipt = JSON.parse(readFileSync(join(h.dir, result.receiptPath), 'utf-8')) as {
                measuredCost: unknown;
            };
            expect(receipt.measuredCost).toEqual({ basis: 'unavailable', evalUsd: null, mutateUsd: null });
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a fully priced trial charges measured spend and records it (1505 R5)', async () => {
        const h = harness({
            measureCostEvidence: () => ({ basis: 'measured', evalUsd: 0.3, mutateUsd: 0.1 }),
        });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result.costUsd).toBeCloseTo(0.4);
            const receipt = JSON.parse(readFileSync(join(h.dir, result.receiptPath), 'utf-8')) as {
                measuredCost: unknown;
                costUsd: number;
            };
            expect(receipt.measuredCost).toEqual({ basis: 'measured', evalUsd: 0.3, mutateUsd: 0.1 });
            expect(receipt.costUsd).toBeCloseTo(0.4);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a partial measurement is evidence only: the charge keeps the 1494 R7 fallback (1505 R5)', async () => {
        const h = harness({
            measureCostEvidence: () => ({ basis: 'partial', evalUsd: 0.3, mutateUsd: null }),
        });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result.costUsd).toBe(0.5);
            const receipt = JSON.parse(readFileSync(join(h.dir, result.receiptPath), 'utf-8')) as {
                measuredCost: unknown;
                costUsd: number;
            };
            expect(receipt.measuredCost).toEqual({ basis: 'partial', evalUsd: 0.3, mutateUsd: null });
            expect(receipt.costUsd).toBe(0.5);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a throwing collaborator becomes a recorded error, not a crash', async () => {
        const h = harness({
            mutate: async () => {
                throw new Error('agent exploded');
            },
        });
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'error', rootCause: 'trial-threw' });
            expect(h.trials[0]?.outcome).toBe('error');
            // No cooldown on an error: nothing was learned about the mutation.
            expect(h.trials[0]?.cooldownHours).toBeUndefined();
            expect(h.disposed).toEqual(['1']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a dirty live Tier-1 target refuses with live-target-changed', async () => {
        const h = harness({}, { dirty: true, target: TIER1_PROPOSAL.targetPath });
        try {
            const result = await runRatchetTrial(TIER1_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'error', rootCause: 'live-target-changed' });
            expect(readFileSync(join(h.dir, TIER1_PROPOSAL.targetPath), 'utf-8')).toBe('original\n');
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a clean concurrent live edit still fails the trial-start hash guard', async () => {
        const h = harness({ isDirty: () => false }, { target: TIER1_PROPOSAL.targetPath });
        const evalSplit = h.deps.evalSplit;
        h.deps.evalSplit = async (lane, split) => {
            if (split === 'tuning') {
                // A committed operator edit is clean in git, but it is not the bytes the trial read.
                writeFileSync(join(h.dir, TIER1_PROPOSAL.targetPath), 'operator edit during eval\n');
            }
            return evalSplit(lane, split);
        };
        try {
            const result = await runRatchetTrial(TIER1_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'error', rootCause: 'live-target-changed' });
            expect(readFileSync(join(h.dir, TIER1_PROPOSAL.targetPath), 'utf-8')).toBe('operator edit during eval\n');
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a deleted Tier-1 candidate rejects instead of promoting an empty file', async () => {
        const h = harness({ mutate: async () => {} }, { target: TIER1_PROPOSAL.targetPath });
        try {
            const result = await runRatchetTrial(TIER1_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'no-change' });
            expect(readFileSync(join(h.dir, TIER1_PROPOSAL.targetPath), 'utf-8')).toBe('original\n');
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a failed Tier-2 retain records an error and still disposes the lane', async () => {
        const h = harness();
        h.deps.lane.retain = async () => {
            throw new Error('retain failed');
        };
        try {
            const result = await runRatchetTrial(TARGET_PROPOSAL, h.deps);
            expect(result).toMatchObject({ outcome: 'error', rootCause: 'trial-threw' });
            expect(h.disposed).toEqual(['1']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });
});
