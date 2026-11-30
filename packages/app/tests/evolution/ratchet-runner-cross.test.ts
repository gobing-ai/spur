import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RatchetDeps, type RatchetProposal, runRatchetTrial } from '../../src/evolution/ratchet-runner';
import { compareParetoMetrics, type ParetoMetricSet } from '../../src/workflow/promotion-evaluation';

const TARGET = 'plugins/sp/skills/code-implementation/SKILL.md';
const metrics = (wallClockMs: number): ParetoMetricSet => ({
    verifiedWithoutCorrectionRate: 0.8,
    p50WallClockMs: wallClockMs,
    p50TokenCostUsd: 1,
    agentRunCount: 3,
});
const report = (wallClockMs: number) => ({ metrics: metrics(wallClockMs), raw: { wallClockMs } });

interface Harness {
    dir: string;
    deps: RatchetDeps;
    disposed: string[];
    retained: string[];
    trials: { outcome: string; rootCause?: string }[];
}

function harness(options: { sourceName: string; withRunCmd: boolean }): Harness {
    const dir = mkdtempSync(join(tmpdir(), 'ratchet-cross-'));
    const lanePath = join(dir, '.lane');
    mkdirSync(join(dir, '.spur', 'signals'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), `{"name":"${options.sourceName}"}\n`);
    writeFileSync(
        join(dir, '.spur', 'signals', 'x.json'),
        JSON.stringify({
            signatureKey: 'sig-x',
            category: 'proposal',
            artifactId: 'cross-x',
            crossProject: true,
            projectCount: 2,
            excerpts: [],
        }),
    );
    const baseline = compareParetoMetrics(metrics(1000), metrics(800));
    const disposed: string[] = [];
    const retained: string[] = [];
    const trials: Harness['trials'] = [];
    const deps: RatchetDeps = {
        repoRoot: dir,
        caps: {
            maxCostUsdPerCycle: 2,
            maxTrialsPerCycle: 3,
            maxWallClockMsPerCycle: 1_200_000,
            cooldownHours: 72,
            canaryWindowRuns: 5,
            canaryWindowHours: 48,
            tier2Pr: true,
        },
        lane: {
            open: async () => ({ path: lanePath, branch: 'sp/run-cross-x-1' }),
            retain: async () => {
                retained.push('1');
            },
            dispose: async () => {
                disposed.push('1');
            },
        },
        priorAttempts: 0,
        lookupMemory: async () => ({ cooldownActive: false, cooldownUntil: null }),
        mutate: async () => {},
        changedPaths: async () => [TARGET],
        commitLane: async () => 'abc123',
        replay: async () => ({ ok: true }),
        evalSplit: async () => report(800),
        baseline: { tuning: report(1000), holdout: report(1000) },
        recordTrial: async (input) => {
            trials.push({
                outcome: input.outcome,
                ...(input.rootCause !== undefined ? { rootCause: input.rootCause } : {}),
            });
        },
        deliverTask: async () => ({ wbs: '0001' }),
        openPullRequest: async () => ({ url: 'https://example.invalid/pr/cross' }),
        now: () => new Date('2026-11-29T00:00:00.000Z'),
        measureCostUsd: () => 0.5,
        optimizeSkill: async () => ({
            winner: {
                candidate: 1,
                commit: 'abc123',
                tuningReport: report(800),
                holdoutReport: report(800),
                comparison: baseline,
                holdoutComparison: baseline,
            },
            rejected: [],
        }),
        isDirty: () => false,
        ...(options.withRunCmd
            ? {
                  runCmd: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
              }
            : {}),
    };
    return { dir, deps, disposed, retained, trials };
}

function proposal(): RatchetProposal {
    return {
        id: 'cross-x',
        findingKey: 'sig-x',
        targetSurface: 'skill',
        targetPath: TARGET,
        hypothesis: 'improve skill',
        evidenceRef: '.spur/signals/x.json',
    };
}

describe('runRatchetTrial cross-project delivery', () => {
    test('uses the fallback opener when runCmd is absent', async () => {
        const h = harness({ sourceName: '@gobing-ai/spur', withRunCmd: false });
        try {
            const result = await runRatchetTrial(proposal(), h.deps);
            expect(result).toMatchObject({ outcome: 'pr-opened', laneBranch: 'sp/run-cross-x-1' });
            expect(h.retained).toEqual(['1']);
            expect(h.disposed).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a non-source repo rejects with disposal and no retained lane', async () => {
        const h = harness({ sourceName: 'other-project', withRunCmd: true });
        try {
            const result = await runRatchetTrial(proposal(), h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'not-source-repo' });
            expect(h.retained).toEqual([]);
            expect(h.disposed).toEqual(['1']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a prior negative hypothesis stored raw still blocks the repeat publish', async () => {
        const h = harness({ sourceName: '@gobing-ai/spur', withRunCmd: false });
        try {
            // Production lookupMemory returns stored (trim-only) hypotheses, not normalized ones.
            h.deps.lookupMemory = async () => ({
                cooldownActive: false,
                cooldownUntil: null,
                negativeHypotheses: ['Improve   Skill'],
            });
            const result = await runRatchetTrial(proposal(), h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'sim-repeat-negative' });
            expect(h.retained).toEqual([]);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });

    test('a missing sidecar is rejected before publish', async () => {
        const h = harness({ sourceName: '@gobing-ai/spur', withRunCmd: false });
        try {
            rmSync(join(h.dir, '.spur', 'signals', 'x.json'));
            const result = await runRatchetTrial(proposal(), h.deps);
            expect(result).toMatchObject({ outcome: 'rejected', rootCause: 'cross-project-evidence-missing' });
            expect(h.disposed).toEqual(['1']);
        } finally {
            rmSync(h.dir, { recursive: true, force: true });
        }
    });
});
