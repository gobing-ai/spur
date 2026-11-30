import { describe, expect, test } from 'bun:test';
import {
    checkOverfitGuard,
    type OptimizeSkillInput,
    optimizeSkill,
    resolveSkillEvalPluginArgs,
} from '../../src/evolution/gepa-skill-optimizer';
import type { RatchetEvalReport, RatchetProposal } from '../../src/evolution/ratchet-runner';
import type { ParetoMetricSet } from '../../src/workflow/promotion-evaluation';

const PROPOSAL: RatchetProposal = {
    id: 'evp-gepa-branches',
    findingKey: 'sig-branches',
    targetSurface: 'skill',
    targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
    hypothesis: 'keep a minimal local edit',
};
const LANE = { path: '/tmp/gepa-branches-lane', branch: 'sp/run-gepa-branches-1' };

function metrics(rate: number): ParetoMetricSet {
    return { verifiedWithoutCorrectionRate: rate, p50WallClockMs: 1000, p50TokenCostUsd: 1, agentRunCount: 3 };
}
function report(rate: number): RatchetEvalReport {
    return { metrics: metrics(rate), raw: { rate } };
}
function input(over: Partial<OptimizeSkillInput>): OptimizeSkillInput {
    return {
        proposal: PROPOSAL,
        lane: LANE,
        signal: { excerpts: [] },
        memory: { negativeHypotheses: [] },
        executor: { agent: 'claude', canLoadPluginDir: true },
        baseline: { tuning: report(0.5), holdout: report(0.5) },
        runAgent: async () => ({ exitCode: 0 }),
        runEval: async () => report(0.8),
        runCmd: async (_cwd, _cmd, args) => {
            if (args[0] === 'diff') return { exitCode: 0, stdout: '+minimal\n', stderr: '' };
            if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'deadbeef\n', stderr: '' };
            return { exitCode: 0, stdout: '', stderr: '' };
        },
        ...over,
    };
}

describe('GEPA optimizer failure branches', () => {
    test('plugin args use the fallback flag and no environment override is a no-op', () => {
        expect(resolveSkillEvalPluginArgs({ agent: 'pi', canLoadPluginDir: true }, {})).toEqual({ ok: true, args: [] });
        expect(
            resolveSkillEvalPluginArgs(
                { agent: 'pi', canLoadPluginDir: true },
                { SPUR_EVAL_PLUGIN_DIR: '/lane/plugins/sp' },
            ),
        ).toEqual({ ok: true, args: ['--plugin-dir', '/lane/plugins/sp'], pluginDir: '/lane/plugins/sp' });
    });

    test('overfit guard handles home paths, absolute paths and net-negative diffs', () => {
        expect(checkOverfitGuard('-remove an old line\n', { maxNetAddedLines: 0 })).toEqual({ ok: true });
        expect(checkOverfitGuard('+ /tmp/absolute/path\n', { homeDir: '/home/robin' })).toEqual({
            ok: false,
            detail: 'added line contains absolute path',
        });
        expect(checkOverfitGuard('+ /home/robin/private\n', { homeDir: '/home/robin' })).toEqual({
            ok: false,
            detail: 'added line contains home directory path',
        });
    });

    test('agent and commit failures reject both candidates without evaluating', async () => {
        let agentCalls = 0;
        let evalCalls = 0;
        const commands: string[] = [];
        const result = await optimizeSkill(
            input({
                caps: { maxCandidates: 2 },
                runAgent: async () => {
                    agentCalls += 1;
                    return { exitCode: agentCalls === 1 ? 1 : 0 };
                },
                runEval: async () => {
                    evalCalls += 1;
                    return report(0.9);
                },
                runCmd: async (_cwd, cmd, args) => {
                    commands.push([cmd, ...args].join(' '));
                    if (args[0] === 'diff') return { exitCode: 0, stdout: '+minimal\n', stderr: '' };
                    if (args[0] === 'commit') return { exitCode: 1, stdout: '', stderr: 'commit refused' };
                    if (args[0] === 'rev-parse') return { exitCode: 0, stdout: 'deadbeef\n', stderr: '' };
                    return { exitCode: 0, stdout: '', stderr: '' };
                },
            }),
        );
        expect(result.winner).toBeUndefined();
        expect(result.rejected.map((row) => row.rootCause)).toEqual(['pre-gate-failed', 'pre-gate-failed']);
        expect(result.rejected[0]?.detail).toBe('agent exited 1');
        expect(result.rejected[1]?.detail).toBe('git commit failed');
        expect(commands).toContain('git reset --hard HEAD');
        expect(commands).toContain('git clean -fd');
        expect(evalCalls).toBe(0);
    });

    test('a missing structural tool stops as pre-gate-unavailable', async () => {
        const result = await optimizeSkill(
            input({
                runCmd: async (_cwd, cmd, args) => {
                    if (args[0] === 'diff') return { exitCode: 0, stdout: '+minimal\n', stderr: '' };
                    if (cmd === 'bun' && args[0] === 'run') {
                        return { exitCode: 127, stdout: 'superskill: command not found', stderr: '' };
                    }
                    return { exitCode: 0, stdout: '', stderr: '' };
                },
            }),
        );
        expect(result.rejected).toEqual([
            {
                candidate: 1,
                rootCause: 'pre-gate-unavailable',
                detail: 'superskill not available on PATH for plugin-smoke',
            },
        ]);
    });

    test('best tuning selection reaches holdout, then reports missing and regressed holdouts', async () => {
        let tuningCalls = 0;
        const missing = await optimizeSkill(
            input({
                caps: { maxCandidates: 2 },
                runEval: async (req) => {
                    if (req.split === 'tuning') {
                        tuningCalls += 1;
                        return report(tuningCalls === 1 ? 0.6 : 0.9);
                    }
                    return null;
                },
            }),
        );
        expect(missing.winner).toBeUndefined();
        expect(missing.rejected.at(-1)).toMatchObject({ candidate: 2, rootCause: 'holdout-failed' });

        const regressed = await optimizeSkill(
            input({
                runEval: async (req) => (req.split === 'tuning' ? report(0.9) : report(0.4)),
            }),
        );
        expect(regressed.winner).toBeUndefined();
        expect(regressed.rejected.at(-1)).toMatchObject({ candidate: 1, rootCause: 'holdout-failed' });

        const missingTuning = await optimizeSkill(
            input({
                runEval: async (req) => (req.split === 'tuning' ? null : report(0.9)),
            }),
        );
        expect(missingTuning.rejected.at(-1)).toMatchObject({ candidate: 2, rootCause: 'tuning-dominated' });
    });
});
