import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildGepaSkillPrompt,
    type GepaEvalRequest,
    optimizeSkill,
    resolveSkillEvalPluginArgs,
} from '../../src/evolution/gepa-skill-optimizer';
import { type RatchetEvalReport, type RatchetProposal, runRatchetTrial } from '../../src/evolution/ratchet-runner';
import { compareParetoMetrics, type ParetoMetricSet } from '../../src/workflow/promotion-evaluation';

function metrics(verifiedWithoutCorrectionRate: number): ParetoMetricSet {
    return {
        verifiedWithoutCorrectionRate,
        p50WallClockMs: 1000,
        p50TokenCostUsd: 1,
        agentRunCount: 3,
    };
}

function report(rate: number): RatchetEvalReport {
    return { metrics: metrics(rate), raw: { verifiedWithoutCorrectionRate: rate } };
}

const SKILL_PROPOSAL: RatchetProposal = {
    id: 'evp-skill-1',
    findingKey: 'sig-123',
    targetSurface: 'skill',
    targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
    hypothesis: 'Clarify scoped probe guidance in code-implementation skill',
};

const LANE = { path: '/tmp/lane-1498', branch: 'sp/run-evp-skill-1-1' };

describe('gepa-skill-optimizer (1498)', () => {
    test('AC3: rejects registry project name and >40 net lines with overfit-guard before eval, and structural fail with pre-gate-failed', async () => {
        let evalCalls = 0;

        const nameLeak = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: ['probe failed'] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'claude', canLoadPluginDir: true },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            registryNames: ['SecretClientRepo'],
            caps: { maxCandidates: 1 },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async () => {
                evalCalls += 1;
                return report(0.8);
            },
            runCmd: async (_cwd, _cmd, args) => {
                if (args[0] === 'diff') {
                    return { exitCode: 0, stdout: '+Use SecretClientRepo conventions\n', stderr: '' };
                }
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(nameLeak.winner).toBeUndefined();
        expect(nameLeak.rejected).toEqual([
            {
                candidate: 1,
                rootCause: 'overfit-guard',
                detail: 'added line contains registry project name "SecretClientRepo"',
            },
        ]);
        expect(evalCalls).toBe(0);

        const bigDiff = Array.from({ length: 42 }, (_, i) => `+line ${i}`).join('\n');
        const tooBig = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: [] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'claude', canLoadPluginDir: true },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            caps: { maxCandidates: 1 },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async () => {
                evalCalls += 1;
                return report(0.8);
            },
            runCmd: async (_cwd, _cmd, args) => {
                if (args[0] === 'diff') return { exitCode: 0, stdout: bigDiff, stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(tooBig.rejected[0]?.rootCause).toBe('overfit-guard');
        expect(evalCalls).toBe(0);

        const brokenFrontmatter = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: [] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'claude', canLoadPluginDir: true },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            caps: { maxCandidates: 1 },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async () => {
                evalCalls += 1;
                return report(0.8);
            },
            runCmd: async (_cwd, cmd, args) => {
                if (cmd === 'git' && args[0] === 'diff') return { exitCode: 0, stdout: '+minimal tip\n', stderr: '' };
                if (cmd === 'bun' && args[1] === 'plugins/sp/tests/skill-structure.test.ts') {
                    return { exitCode: 1, stdout: '', stderr: 'invalid frontmatter' };
                }
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(brokenFrontmatter.rejected[0]?.rootCause).toBe('pre-gate-failed');
        expect(evalCalls).toBe(0);
    });

    test('AC4: fails closed with skill-eval-unsupported when executor lacks canLoadPluginDir, and passes SPUR_EVAL_PLUGIN_DIR when capable', async () => {
        expect(
            resolveSkillEvalPluginArgs(
                { agent: 'codex', canLoadPluginDir: false },
                { SPUR_EVAL_PLUGIN_DIR: '/lane/plugins/sp' },
            ),
        ).toEqual({ ok: false, rootCause: 'skill-eval-unsupported' });

        expect(
            resolveSkillEvalPluginArgs(
                { agent: 'claude', canLoadPluginDir: true },
                { SPUR_EVAL_PLUGIN_DIR: '/lane/plugins/sp' },
            ),
        ).toEqual({ ok: true, args: ['--plugin-dir', '/lane/plugins/sp'], pluginDir: '/lane/plugins/sp' });

        const unsupported = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: ['err'] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'codex', canLoadPluginDir: false },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async () => report(0.9),
            runCmd: async (_cwd, cmd, args) => {
                if (cmd === 'git' && args[0] === 'diff') return { exitCode: 0, stdout: '+small fix\n', stderr: '' };
                if (cmd === 'git' && args[0] === 'rev-parse') return { exitCode: 0, stdout: 'deadbeef\n', stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(unsupported.winner).toBeUndefined();
        expect(unsupported.rejected).toEqual([
            { candidate: 1, rootCause: 'skill-eval-unsupported', detail: 'executor codex lacks canLoadPluginDir' },
        ]);

        const evalRequests: GepaEvalRequest[] = [];
        const capable = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: ['err'] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'claude', canLoadPluginDir: true },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            caps: { maxCandidates: 1 },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async (req) => {
                evalRequests.push(req);
                return report(0.8);
            },
            runCmd: async (_cwd, cmd, args) => {
                if (cmd === 'git' && args[0] === 'diff') return { exitCode: 0, stdout: '+small fix\n', stderr: '' };
                if (cmd === 'git' && args[0] === 'rev-parse') return { exitCode: 0, stdout: 'abc1234\n', stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(capable.winner?.commit).toBe('abc1234');
        expect(evalRequests).toHaveLength(2);
        expect(evalRequests[0]?.split).toBe('tuning');
        expect(evalRequests[0]?.env.SPUR_EVAL_PLUGIN_DIR).toBe(join(LANE.path, 'plugins', 'sp'));
        expect(evalRequests[1]?.split).toBe('holdout');
        expect(evalRequests[1]?.env.SPUR_EVAL_PLUGIN_DIR).toBe(join(LANE.path, 'plugins', 'sp'));
    });

    test('AC5 & R6: includes prior rejected hypotheses in negative-memory prompt block and dispatches winner via runRatchetTrial', async () => {
        const prompt = buildGepaSkillPrompt(
            SKILL_PROPOSAL,
            { excerpts: ['redacted trace'] },
            { negativeHypotheses: ['Add 100-line checklist to SKILL.md'] },
        );
        expect(prompt).toContain('Prior rejected hypotheses (do NOT repeat these edits):');
        expect(prompt).toContain('Add 100-line checklist to SKILL.md');

        const repoRoot = mkdtempSync(join(tmpdir(), 'gepa-ratchet-'));
        try {
            const comparison = compareParetoMetrics(metrics(0.5), metrics(0.8));
            const recorded: Array<{ outcome: string; rootCause?: string }> = [];
            const result = await runRatchetTrial(SKILL_PROPOSAL, {
                repoRoot,
                caps: {
                    maxCostUsdPerCycle: 2,
                    maxTrialsPerCycle: 3,
                    maxWallClockMsPerCycle: 1200000,
                    cooldownHours: 72,
                    canaryWindowRuns: 5,
                    canaryWindowHours: 48,
                    tier2Pr: false,
                },
                lane: {
                    open: async () => LANE,
                    retain: async () => {},
                    dispose: async () => {},
                },
                priorAttempts: 0,
                lookupMemory: async () => ({ cooldownActive: false, cooldownUntil: null }),
                mutate: async () => {},
                changedPaths: async () => [SKILL_PROPOSAL.targetPath],
                commitLane: async () => 'abc1234',
                replay: async () => ({ ok: true }),
                evalSplit: async () => report(0.8),
                baseline: { tuning: report(0.5), holdout: report(0.5) },
                recordTrial: async (input) => {
                    recorded.push({ outcome: input.outcome, rootCause: input.rootCause });
                },
                deliverTask: async () => ({ wbs: '1599' }),
                optimizeSkill: async () => ({
                    winner: {
                        candidate: 1,
                        commit: 'abc1234',
                        tuningReport: report(0.8),
                        holdoutReport: report(0.8),
                        comparison,
                        holdoutComparison: comparison,
                    },
                    rejected: [],
                }),
                now: () => new Date('2026-11-29T20:00:00.000Z'),
            });

            expect(result.outcome).toBe('pr-opened');
            expect(recorded).toEqual([{ outcome: 'pr-opened', rootCause: undefined }]);
        } finally {
            rmSync(repoRoot, { recursive: true, force: true });
        }
    });

    test('AC2: runs strictly locally with injected runners and zero network egress', async () => {
        const res = await optimizeSkill({
            proposal: SKILL_PROPOSAL,
            lane: LANE,
            signal: { excerpts: [] },
            memory: { negativeHypotheses: [] },
            executor: { agent: 'claude', canLoadPluginDir: true },
            baseline: { tuning: report(0.5), holdout: report(0.5) },
            caps: { maxCandidates: 1 },
            runAgent: async () => ({ exitCode: 0 }),
            runEval: async () => report(0.8),
            runCmd: async (_cwd, cmd, args) => {
                if (cmd === 'git' && args[0] === 'diff') return { exitCode: 0, stdout: '+local tip\n', stderr: '' };
                if (cmd === 'git' && args[0] === 'rev-parse') return { exitCode: 0, stdout: '1112223\n', stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            },
        });
        expect(res.winner?.commit).toBe('1112223');
    });

    test('AC4 (1509): prior promoted patterns render bounded, with measured deltas, and empty stays valid', () => {
        const positives = Array.from({ length: 7 }, (_, i) => ({
            hypothesis: `promoted hypothesis ${i + 1}`,
            measuredDeltaJson: `{"verifiedWithoutCorrectionRate":0.0${i + 1}}`,
            targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
        }));
        const prompt = buildGepaSkillPrompt(
            SKILL_PROPOSAL,
            { excerpts: ['redacted trace'] },
            { negativeHypotheses: ['Add 100-line checklist to SKILL.md'], positiveTrials: positives },
        );

        expect(prompt).toContain('Prior promoted patterns for this target (measured wins');
        expect(prompt).toContain('1. promoted hypothesis 1 (measured delta: {"verifiedWithoutCorrectionRate":0.01})');
        // Bounded at 5: the last two recalled rows never reach the prompt.
        expect(prompt).toContain('promoted hypothesis 5');
        expect(prompt).not.toContain('promoted hypothesis 6');
        expect(prompt).not.toContain('promoted hypothesis 7');
        // The negative-memory contract does not move when positives are present.
        expect(prompt).toContain('Prior rejected hypotheses (do NOT repeat these edits):');
        expect(prompt).toContain('Add 100-line checklist to SKILL.md');

        const bare = buildGepaSkillPrompt(SKILL_PROPOSAL, { excerpts: [] }, { negativeHypotheses: [] });
        expect(bare).toContain('Prior promoted patterns for this target (measured wins');
        expect(bare).toContain('(none)');
        expect(bare).toContain('- Net added lines must be <= 40.');
    });
});
