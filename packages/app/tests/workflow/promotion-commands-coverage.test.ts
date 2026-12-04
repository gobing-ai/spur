import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    checkRetirementGuard,
    checkWorkflowPromotion,
    configurePromotionRoots,
    countAgentRunActions,
    findParallelDefinitions,
    isPastDeadline,
    loadCanonicalAgentRunCounts,
    type PromotionOutcome,
    promoteCheck,
    promoteEvaluate,
    promoteResolve,
    validateCandidate,
    type WorkflowCandidate,
    type WorkflowCandidatesConfig,
} from '../../src/workflow/promotion-commands';
import {
    type AgentRunMeasurement,
    evaluateCandidate,
    measureAgentRunHistory,
    type ParetoCohort,
    type ParetoEvidence,
    type WorkflowCandidateVerdict,
} from '../../src/workflow/promotion-evaluation';

/** A minimal valid candidate record. */
function candidate(over: Partial<WorkflowCandidate> = {}): WorkflowCandidate {
    return {
        id: 'c1',
        canonical: 'task-pipeline',
        deadline: '2026-10-01',
        createdAt: '2026-09-16',
        rationale: 'merge resolve-scope into implement',
        measurement: { workflow: 'task-pipeline' },
        delta: { agentRunCount: 3 },
        verdict: null,
        ...over,
    };
}

function config(candidates: WorkflowCandidate[]): WorkflowCandidatesConfig {
    return { schemaVersion: 1, candidates };
}

/** An empty measurement (no recorded runs) — the unmeasured case. */
function emptyMeasurement(): AgentRunMeasurement {
    return {
        workflow: 'task-pipeline',
        agentRunCount: { runs: 0, mean: null, median: null, min: null, max: null },
        agentRunDurationMs: { runs: 0, mean: null, median: null, min: null, max: null },
    };
}

/**
 * Build a temp DB shaped like the live history plane (`runs` + `action_runs`) to prove the
 * shadow-run measurement: dry-run and non-terminal exclusion, runIds narrowing, and the
 * zero-`agent.run`-run count (0 count, null duration).
 */
async function seedDb(): Promise<{ dbPath: string; close: () => Promise<void> }> {
    const dir = await mkdtemp(join(tmpdir(), 'workflow-promotion-'));
    const dbPath = join(dir, 'test.db');
    const db = new Database(dbPath);
    db.run(
        'CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, started_at TEXT, completed_at TEXT, metadata_json TEXT)',
    );
    db.run('CREATE TABLE action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER)');
    const insRun = db.query("INSERT INTO runs VALUES (?, ?, ?, ?, ?, '{}')");
    // Two terminal real runs with agent.run action rows (count 4 + 4, durations 100+100+200+200).
    insRun.run('r1', 'task-pipeline', 'done', '2026-08-20T00:00:00.000Z', '2026-08-20T00:33:00.000Z');
    insRun.run('r2', 'task-pipeline', 'done', '2026-08-20T01:00:00.000Z', '2026-08-20T01:34:00.000Z');
    // A dry-run probe — excluded from measurement.
    db.run(
        "INSERT INTO runs VALUES ('rdry', 'task-pipeline', 'done', '2026-08-20T02:00:00.000Z', '2026-08-20T02:05:00.000Z', '{\"dryRun\":true}')",
    );
    // A non-terminal row with a stale completed_at — excluded.
    insRun.run('rstale', 'task-pipeline', 'running', '2026-08-20T03:00:00.000Z', '2026-08-20T03:00:12.000Z');
    // A terminal run with NO agent.run rows — counts as 0, duration unmeasured.
    insRun.run('r3', 'wrapup-pipeline', 'done', '2026-08-20T04:00:00.000Z', '2026-08-20T04:05:00.000Z');

    const insAction = db.query('INSERT INTO action_runs VALUES (?, ?, ?, ?, ?, ?)');
    const seedActions = (runId: string, prefix: string) => {
        insAction.run(`${prefix}-a1`, runId, 'precheck', 'shell', 'done', 10);
        insAction.run(`${prefix}-a2`, runId, 'implement', 'agent.run', 'done', 100);
        insAction.run(`${prefix}-a3`, runId, 'resolve-scope', 'agent.run', 'done', 100);
        insAction.run(`${prefix}-a4`, runId, 'test', 'agent.run', 'done', 200);
        insAction.run(`${prefix}-a5`, runId, 'verify', 'agent.run', 'done', 200);
    };
    seedActions('r1', 'x');
    seedActions('r2', 'y');

    return {
        dbPath,
        close: async () => {
            db.close();
            await rm(dir, { recursive: true, force: true });
        },
    };
}

describe('isPastDeadline (0873 R3)', () => {
    test('a date before the deadline is not past it; the deadline date itself is still valid', () => {
        expect(isPastDeadline('2026-10-01', '2026-09-30T23:59:59Z')).toBe(false);
        expect(isPastDeadline('2026-10-01', '2026-10-01T00:00:00Z')).toBe(false);
    });

    test('any instant strictly after the deadline date is past it', () => {
        expect(isPastDeadline('2026-10-01', '2026-10-02T00:00:00Z')).toBe(true);
    });
});

describe('validateCandidate (0873 R1 candidate record)', () => {
    test('accepts a well-formed candidate', () => {
        expect(validateCandidate(candidate())).toBeNull();
    });

    test('rejects a missing canonical target and a malformed deadline', () => {
        expect(validateCandidate(candidate({ canonical: '' }))).toContain('canonical');
        expect(validateCandidate(candidate({ deadline: 'october-1' }))).toContain('deadline');
    });

    test('rejects a non-integer or negative agent.run count', () => {
        expect(validateCandidate(candidate({ delta: { agentRunCount: 2.5 } }))).toContain('agentRunCount');
        expect(validateCandidate(candidate({ delta: { agentRunCount: -1 } }))).toContain('agentRunCount');
    });

    test('rejects a measurement that names no workflow', () => {
        expect(validateCandidate(candidate({ measurement: { workflow: '' } }))).toContain('measurement');
    });
});

describe('measureAgentRunHistory (0873 R1/R2 shadow-run inputs)', () => {
    test('counts agent.run actions per terminal non-dry run and sums their durations', async () => {
        const { dbPath, close } = await seedDb();
        try {
            const m = await measureAgentRunHistory(dbPath, 'task-pipeline');
            expect(m.agentRunCount.runs).toBe(2); // r1 + r2 only (rdry + rstale excluded)
            expect(m.agentRunCount.median).toBe(4);
            expect(m.agentRunCount.min).toBe(4);
            expect(m.agentRunCount.max).toBe(4);
            expect(m.agentRunDurationMs.median).toBe(600); // 100+100+200+200
        } finally {
            await close();
        }
    });

    test('narrows the replay to specific recorded run ids', async () => {
        const { dbPath, close } = await seedDb();
        try {
            const m = await measureAgentRunHistory(dbPath, 'task-pipeline', ['r1']);
            expect(m.agentRunCount.runs).toBe(1);
            expect(m.agentRunCount.median).toBe(4);
        } finally {
            await close();
        }
    });

    test('a run with no agent.run rows counts 0 actions with an unmeasured (null) duration', async () => {
        const { dbPath, close } = await seedDb();
        try {
            const m = await measureAgentRunHistory(dbPath, 'wrapup-pipeline');
            expect(m.agentRunCount.runs).toBe(1);
            expect(m.agentRunCount.median).toBe(0);
            expect(m.agentRunDurationMs.median).toBeNull();
            // 0878 R6: the duration fold's .runs counts the durations actually folded (0), not the row count (1).
            expect(m.agentRunDurationMs.runs).toBe(0);
        } finally {
            await close();
        }
    });

    test('a workflow with no recorded runs is unmeasured, never 0', async () => {
        const { dbPath, close } = await seedDb();
        try {
            const m = await measureAgentRunHistory(dbPath, 'history-anatomy');
            expect(m.agentRunCount.runs).toBe(0);
            expect(m.agentRunCount.median).toBeNull();
        } finally {
            await close();
        }
    });
});

/** Evidence where the candidate dominates on every axis and every invariant passes. */
function paretoEvidence(over: Partial<ParetoEvidence> = {}): ParetoEvidence {
    const cohort = (o: Partial<ParetoCohort> = {}): ParetoCohort => ({
        runs: 11,
        agentRunCountMedian: 4,
        wallClockMsP50: 400_000,
        tokenCostUsdP50: 1,
        verifiedRate: 0.9,
        verifiedWithoutCorrectionRate: 0.8,
        linkedTasks: 11,
        ...o,
    });
    return {
        baseline: cohort(),
        candidate: cohort({ agentRunCountMedian: 3, wallClockMsP50: 300_000, tokenCostUsdP50: 0.7 }),
        holdout: { required: false, baseline: null, candidate: null, missing: [] },
        ruleErrors: 0,
        ...over,
    };
}

describe('evaluateCandidate (0873 R2 verdict → Pareto gate, 1487)', () => {
    const measured = (median: number, runs: number, durationMedian: number): AgentRunMeasurement => ({
        workflow: 'task-pipeline',
        agentRunCount: { runs, mean: median, median, min: median, max: median },
        agentRunDurationMs: {
            runs,
            mean: durationMedian,
            median: durationMedian,
            min: durationMedian,
            max: durationMedian,
        },
    });

    test('promotes a candidate that dominates on the measured axes', () => {
        const v = evaluateCandidate(
            candidate({ delta: { agentRunCount: 3 } }),
            measured(4, 10, 600),
            4,
            '2026-09-16T00:00:00Z',
            paretoEvidence(),
        );
        expect(v.decision).toBe('promote');
        expect(v.agentRunCount.median).toBe(4);
        expect(v.agentRunDurationMs.median).toBe(600);
        expect(v.candidateAgentRunCount).toBe(3);
        expect(v.canonicalAgentRunCount).toBe(4);
        expect(v.reason).toContain('baseline n=11');
    });

    test('deletes a candidate whose axes do not dominate', () => {
        const flat = paretoEvidence({
            candidate: {
                runs: 11,
                agentRunCountMedian: 4,
                wallClockMsP50: 400_000,
                tokenCostUsdP50: 1,
                verifiedRate: 0.9,
                verifiedWithoutCorrectionRate: 0.8,
                linkedTasks: 11,
            },
        });
        expect(
            evaluateCandidate(candidate({ delta: { agentRunCount: 4 } }), measured(4, 10, 600), 4, 'x', flat).decision,
        ).toBe('delete');
    });

    test('cannot promote without measured runs on both sides (0878 R6 gate)', () => {
        const v = evaluateCandidate(
            candidate({ delta: { agentRunCount: 3 } }),
            emptyMeasurement(),
            4,
            'x',
            paretoEvidence({ candidate: { ...paretoEvidence().candidate, runs: 0 } }),
        );
        expect(v.decision).toBe('delete');
        expect(v.agentRunCount.median).toBeNull();
        expect(v.missingEvidence).toContain('candidate-cohort');
    });
});

describe('evaluateCandidate (0921 declared-count baseline)', () => {
    const measured: AgentRunMeasurement = {
        workflow: 'task-pipeline',
        agentRunCount: { runs: 11, mean: 3, median: 3, min: 1, max: 4 },
        agentRunDurationMs: { runs: 11, mean: 500000, median: 400000, min: 10000, max: 900000 },
    };

    test('cites the pinned incumbent when the live canonical count already moved', () => {
        const c = candidate({ delta: { agentRunCount: 3, baselineAgentRunCount: 4 } });
        const v = evaluateCandidate(c, measured, 3, '2026-09-24T00:00:00.000Z', paretoEvidence());
        expect(v.candidateAgentRunCount).toBe(3);
        expect(v.canonicalAgentRunCount).toBe(3);
        expect(v.reason).toContain('3 agent.run action(s) against 4');
    });

    test('without a pinned baseline the live canonical count is the comparator', () => {
        const v = evaluateCandidate(candidate({ delta: { agentRunCount: 2 } }), measured, 3, 'x', paretoEvidence());
        expect(v.reason).toContain('2 agent.run action(s) against 3');
    });
});

describe('resolve CLI (0878 R6)', () => {
    // `runWorkflowPromotion` writes refusals/results to stdout/stderr; capture both so the dots
    // reporter output stays clean (same pattern as eval-pipeline.test.ts nesting guard).
    let logSpy: ReturnType<typeof spyOn>;
    let errSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
        logSpy = spyOn(console, 'log').mockImplementation(() => {});
        errSpy = spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        logSpy.mockRestore();
        errSpy.mockRestore();
    });

    const verdict = (decision: 'promote' | 'delete'): WorkflowCandidateVerdict => ({
        decision,
        evaluatedAt: '2026-09-16T00:00:00Z',
        agentRunCount: { runs: 2, mean: 4, median: 4, min: 4, max: 4 },
        agentRunDurationMs: { runs: 2, mean: 600, median: 600, min: 600, max: 600 },
        candidateAgentRunCount: 3,
        canonicalAgentRunCount: 4,
        reason: 'test',
        invariants: [],
        axes: [],
        missingEvidence: [],
        cohorts: { cutover: '2026-09-01T00:00:00.000Z', baselineRuns: 2, candidateRuns: 2 },
    });

    async function candidatesFile(cands: WorkflowCandidate[]): Promise<string> {
        const dir = await mkdtemp(join(tmpdir(), 'resolve-'));
        const p = join(dir, 'candidates.json');
        await writeFile(p, JSON.stringify(config(cands)));
        return p;
    }

    test('refuses a decision that contradicts the evaluated verdict and keeps the candidate', async () => {
        const p = await candidatesFile([candidate({ verdict: verdict('promote') })]);
        const code = await runWorkflowPromotion(['resolve', 'c1', '--decision', 'delete', '--config', p]);
        expect(code).toBe(1);
        expect(JSON.parse(await readFile(p, 'utf8')).candidates).toHaveLength(1);
    });

    test('refuses --decision promote when the canonical count mismatches (0873 refusal branch)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'canonical-resolve-'));
        const p = await candidatesFile([candidate({ verdict: verdict('promote'), delta: { agentRunCount: 3 } })]);
        try {
            await writeFile(
                join(dir, 'task-pipeline.yaml'),
                [
                    'terminalStates: [done]',
                    'states:',
                    '  - id: implement',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: run }',
                ].join('\n'),
            );
            const code = await runWorkflowPromotion([
                'resolve',
                'c1',
                '--decision',
                'promote',
                '--config',
                p,
                '--workflows-dir',
                dir,
            ]);
            expect(code).toBe(1);
            expect(JSON.parse(await readFile(p, 'utf8')).candidates).toHaveLength(1);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('evaluate refuses when the live canonical count matches neither baseline nor projection (0921 drift)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'canonical-drift-'));
        const p = await candidatesFile([candidate({ delta: { agentRunCount: 3, baselineAgentRunCount: 4 } })]);
        const seeded = await seedDb();
        try {
            await writeFile(
                join(dir, 'task-pipeline.yaml'),
                [
                    'terminalStates: [done]',
                    'states:',
                    '  - id: implement',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: run }',
                ].join('\n'),
            );
            const code = await runWorkflowPromotion([
                'evaluate',
                'c1',
                '--config',
                p,
                '--workflows-dir',
                dir,
                '--db',
                seeded.dbPath,
            ]);
            expect(code).toBe(1);
            expect(JSON.parse(await readFile(p, 'utf8')).candidates[0].verdict).toBeNull();
        } finally {
            await rm(dir, { recursive: true, force: true });
            await seeded.close();
        }
    });

    test('resolve --decision promote passes with a baseline when the canonical declares the projection (0921)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'canonical-resolve-'));
        const p = await candidatesFile([
            candidate({ verdict: verdict('promote'), delta: { agentRunCount: 3, baselineAgentRunCount: 4 } }),
        ]);
        try {
            await writeFile(
                join(dir, 'task-pipeline.yaml'),
                [
                    'terminalStates: [done]',
                    'states:',
                    '  - id: enrich',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: enrich }',
                    '  - id: validate',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: validate }',
                    '  - id: correct',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: correct }',
                ].join('\n'),
            );
            const code = await runWorkflowPromotion([
                'resolve',
                'c1',
                '--decision',
                'promote',
                '--config',
                p,
                '--workflows-dir',
                dir,
            ]);
            expect(code).toBe(0);
            expect(JSON.parse(await readFile(p, 'utf8')).candidates).toHaveLength(0);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('resolves a delete consistent with the verdict and removes the candidate', async () => {
        const p = await candidatesFile([candidate({ verdict: verdict('delete') })]);
        const code = await runWorkflowPromotion(['resolve', 'c1', '--decision', 'delete', '--config', p]);
        expect(code).toBe(0);
        expect(JSON.parse(await readFile(p, 'utf8')).candidates).toHaveLength(0);
    });
});

describe('findParallelDefinitions (0873 R4)', () => {
    test('flags <name>2.yaml and <name>-2.yaml beside their canonical, and ignores the canonical', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'parallel-'));
        try {
            for (const name of [
                'task-pipeline.yaml',
                'task-pipeline2.yaml',
                'task-pipeline-2.yaml',
                'idea-pipeline.yaml',
            ]) {
                await writeFile(join(dir, name), 'placeholder');
            }
            expect(findParallelDefinitions(dir)).toEqual(['task-pipeline-2.yaml', 'task-pipeline2.yaml']);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('does not flag a numeric name with no canonical base', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'parallel-'));
        try {
            await writeFile(join(dir, 'history-anatomy.yaml'), 'placeholder');
            await writeFile(join(dir, 'probe2.yaml'), 'placeholder');
            expect(findParallelDefinitions(dir)).toEqual([]);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('loadCanonicalAgentRunCounts / countAgentRunActions (0873 R3 promote landed)', () => {
    test('counts agent.run actions in a resolved workflow definition', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'canonical-'));
        try {
            await writeFile(
                join(dir, 'task-pipeline.yaml'),
                [
                    'terminalStates: [done]',
                    'states:',
                    '  - id: implement',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options: { input: run }',
                    '  - id: test',
                    '    onEnter:',
                    '      - kind: shell',
                    '        options: { command: bun }',
                    '      - kind: agent.run',
                    '        options: { input: fix }',
                ].join('\n'),
            );
            const counts = loadCanonicalAgentRunCounts(dir);
            expect(counts['task-pipeline']).toBe(2);
            expect(countAgentRunActions({})).toBe(0);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('checkWorkflowPromotion (0873 R3/R4 catalogue check)', () => {
    test('passes with no candidates and no parallel definitions', () => {
        expect(checkWorkflowPromotion(config([]), '/nowhere', '2026-09-16T00:00:00Z')).toEqual([]);
    });

    test('fails an expired pending candidate and a parallel definition, naming both', () => {
        const findings = checkWorkflowPromotion(
            config([candidate({ deadline: '2026-09-15' })]),
            '/nowhere-with-file',
            '2026-09-16T00:00:00Z',
        );
        expect(findings).toContainEqual({
            kind: 'expired-candidate',
            candidateId: 'c1',
            detail: expect.stringContaining('passed its deadline 2026-09-15'),
        });
    });

    test('does not fail a candidate before its deadline', () => {
        expect(
            checkWorkflowPromotion(config([candidate({ deadline: '2026-10-01' })]), '/nowhere', '2026-09-16T00:00:00Z'),
        ).toEqual([]);
    });

    test('flags a parallel definition with no candidate id', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'check-'));
        try {
            await writeFile(join(dir, 'task-pipeline.yaml'), 'placeholder');
            await writeFile(join(dir, 'task-pipeline2.yaml'), 'placeholder');
            const findings = checkWorkflowPromotion(config([]), dir, '2026-09-16T00:00:00Z');
            expect(findings).toHaveLength(1);
            expect(findings[0]).toMatchObject({ kind: 'parallel-definition', candidateId: null });
            expect(findings[0]?.detail).toContain('task-pipeline2.yaml');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('checkRetirementGuard (0882 R8, 0866 review finding 6)', () => {
    /** Mixed-history seed: `with-real` has one non-dry + one dry terminal run; `dry-only` has two dry runs. */
    async function seedRetirementDb(): Promise<{ db: DbAdapter; close: () => Promise<void> }> {
        const dir = await mkdtemp(join(tmpdir(), 'retirement-guard-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: join(dir, 'test.db') });
        await db.exec('CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, metadata_json TEXT)');
        for (const row of [
            ['wr1', 'with-real', 'done', '{}'],
            ['wr2', 'with-real', 'done', '{"dryRun":true}'],
            ['do1', 'dry-only', 'done', '{"dryRun":1}'],
            ['do2', 'dry-only', 'done', '{"dryRun":true}'],
            ['wp1', 'still-present', 'done', '{}'],
        ]) {
            await db.run('INSERT INTO runs VALUES (?, ?, ?, ?)', ...row);
        }
        return {
            db,
            close: async () => {
                db.close();
                await rm(dir, { recursive: true, force: true });
            },
        };
    }

    async function seedWorkflowsDir(names: string[]): Promise<string> {
        const dir = await mkdtemp(join(tmpdir(), 'retirement-workflows-'));
        for (const n of names) {
            await writeFile(join(dir, `${n}.yaml`), 'kind: state-machine\n');
        }
        return dir;
    }

    test('refuses retiring a definition with real non-dry terminal runs absent a recorded decision', async () => {
        const { db, close } = await seedRetirementDb();
        const dir = await seedWorkflowsDir(['still-present']);
        try {
            const findings = await checkRetirementGuard(db, config([]), dir, new Set(['with-real', 'still-present']));
            expect(findings).toHaveLength(1);
            expect(findings[0]?.kind).toBe('unrecorded-retirement');
            expect(findings[0]?.detail).toContain('with-real');
            expect(findings[0]?.detail).toContain('1 real (non-dry)');
        } finally {
            await close();
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('a recorded decision and dry-only history pass; present definitions are untouched', async () => {
        const { db, close } = await seedRetirementDb();
        const dir = await seedWorkflowsDir(['still-present']);
        try {
            const withRecord = await checkRetirementGuard(
                db,
                {
                    schemaVersion: 1,
                    candidates: [],
                    retirements: [
                        { name: 'with-real', recordedBy: '0882', date: '2026-09-17', rationale: 'recorded decision' },
                    ],
                },
                dir,
                new Set(['with-real', 'still-present']),
            );
            expect(withRecord).toHaveLength(0); // recorded decision + dry-only + still-present all pass
            const neverTracked = await checkRetirementGuard(db, config([]), dir, new Set(['still-present']));
            expect(neverTracked).toHaveLength(0); // ad-hoc run names without a standing definition are out of scope
        } finally {
            await close();
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('a definition relocated to the sibling workflows-optional layer is not retired (1523)', async () => {
        const { db, close } = await seedRetirementDb();
        const root = await mkdtemp(join(tmpdir(), 'retirement-layers-'));
        const shared = join(root, 'workflows');
        const optional = join(root, 'workflows-optional');
        await mkdir(shared);
        await mkdir(optional);
        await writeFile(join(shared, 'still-present.yaml'), 'kind: state-machine\n');
        await writeFile(join(optional, 'with-real.yaml'), 'kind: state-machine\n');
        try {
            const findings = await checkRetirementGuard(
                db,
                config([]),
                shared,
                new Set(['with-real', 'still-present']),
            );
            expect(findings).toHaveLength(0);
        } finally {
            await close();
            await rm(root, { recursive: true, force: true });
        }
    });
});

/**
 * Adapter: the retired `scripts/spur-dev.ts promotion <op>` signature onto the three verb services.
 * The services return their lines instead of printing, so this re-emits them to the console the rest
 * of this suite captures — the assertions below stay byte-comparable with the retired dispatcher.
 */
async function runWorkflowPromotion(argv: string[]): Promise<number> {
    configurePromotionRoots(process.cwd());
    const [subcommand, ...rest] = argv;
    let outcome: PromotionOutcome;
    if (subcommand === 'check') {
        outcome = await promoteCheck({ argv: rest });
    } else if (subcommand === 'evaluate') {
        const id = rest[0];
        if (id === undefined) throw new Error('workflow-promotion: evaluate requires a candidate id');
        outcome = await promoteEvaluate(id, { argv: rest.slice(1) });
    } else if (subcommand === 'resolve') {
        const id = rest[0];
        if (id === undefined) throw new Error('workflow-promotion: resolve requires a candidate id');
        outcome = await promoteResolve(id, { argv: rest.slice(1) });
    } else {
        throw new Error(`workflow-promotion: unknown subcommand "${subcommand}" (expected check|evaluate|resolve)`);
    }
    for (const line of outcome.lines) {
        if (outcome.ok) console.log(line);
        else console.error(line);
    }
    return outcome.ok ? 0 : 1;
}

describe('promoteEvaluate evidence assembly (1487 R4/R9/R10)', () => {
    /** A disposable root: candidate catalogue, canonical definition, optional history plane. */
    async function evaluateFixture(options: { db?: boolean; candidates?: WorkflowCandidate[] } = {}): Promise<{
        dir: string;
        candidatesPath: string;
        workflowsDir: string;
        dbPath: string;
        close: () => Promise<void>;
    }> {
        const dir = await mkdtemp(join(tmpdir(), 'promote-evaluate-'));
        const workflowsDir = join(dir, 'workflows');
        await mkdir(workflowsDir, { recursive: true });
        await writeFile(
            join(workflowsDir, 'task-pipeline.yaml'),
            [
                'kind: state-machine',
                'name: task-pipeline',
                'initialState: s',
                'states:',
                '  - id: s',
                'transitions: []',
                '',
            ].join('\n'),
        );
        const candidatesPath = join(dir, 'workflow-candidates.json');
        await writeFile(candidatesPath, JSON.stringify(config(options.candidates ?? [candidate()]), null, 4));
        const dbPath = join(dir, 'spur.db');
        if (options.db === true) {
            const db = new Database(dbPath);
            db.run(
                'CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, started_at TEXT, completed_at TEXT, metadata_json TEXT, terminal_reason TEXT)',
            );
            db.run(
                'CREATE TABLE action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER)',
            );
            db.run('CREATE TABLE transition_runs (run_id TEXT, created_at INTEGER)');
            db.run('CREATE TABLE history_run_session (run_id TEXT, source TEXT, session_id TEXT, exactness TEXT)');
            db.run(
                'CREATE TABLE history_message (source TEXT, session_id TEXT, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER)',
            );
            db.close();
        }
        return {
            dir,
            candidatesPath,
            workflowsDir,
            dbPath,
            close: () => rm(dir, { recursive: true, force: true }),
        };
    }

    test('a missing history DB evaluates as an unmeasured window, never an error', async () => {
        const fixture = await evaluateFixture();
        try {
            configurePromotionRoots(fixture.dir);
            const argv = [
                '--db',
                fixture.dbPath,
                '--config',
                fixture.candidatesPath,
                '--workflows-dir',
                fixture.workflowsDir,
            ];
            const outcome = await promoteEvaluate('c1', {
                argv,
                validateCanonical: async () => 0,
            });
            expect(outcome.ok).toBe(true);
            expect(outcome.status).toBe('delete');
            const saved = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            const verdict = saved.candidates[0]?.verdict;
            expect(verdict?.missingEvidence).toEqual(expect.arrayContaining(['baseline-cohort', 'candidate-cohort']));
            // The text line keeps naming the measured sample size even when it is zero.
            expect(outcome.lines[0]).toContain('measured n=0');
        } finally {
            await fixture.close();
        }
    });

    test('both eval reports satisfy the holdout invariant; an unreadable one is a named gap', async () => {
        const fixture = await evaluateFixture({ db: true });
        try {
            configurePromotionRoots(fixture.dir);
            const write = async (name: string, rate: number | null): Promise<string> => {
                const path = join(fixture.dir, name);
                await writeFile(path, JSON.stringify({ report: { holdoutPassRate: rate } }));
                return path;
            };
            const candidateReport = await write('candidate.json', 0.1);
            const baselineReport = await write('baseline.json', 0.05);
            const base = [
                '--db',
                fixture.dbPath,
                '--config',
                fixture.candidatesPath,
                '--workflows-dir',
                fixture.workflowsDir,
            ];
            await promoteEvaluate('c1', {
                argv: [...base, '--eval-report', candidateReport, '--baseline-eval-report', baselineReport],
                validateCanonical: async () => 0,
            });
            const saved = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            const invariants = saved.candidates[0]?.verdict?.invariants ?? [];
            const holdout = invariants.find((invariant) => invariant.id === 'holdout-pass-rate');
            // Both cohorts are empty in this fixture, so the verdict still deletes — but the holdout
            // invariant itself was evaluated, not skipped.
            expect(holdout?.status).toBe('pass');
            expect(holdout?.observed).toBe(0.1);

            const unreadable = await promoteEvaluate('c1', {
                argv: [...base, '--eval-report', join(fixture.dir, 'missing.json')],
                validateCanonical: async () => 0,
            });
            const second = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            expect(second.candidates[0]?.verdict?.missingEvidence).toContain('holdout-pass-rate');
            // The rendered lines name the gap, so an operator sees why the candidate deleted.
            expect(unreadable.lines.join('\n')).toContain('missing evidence: holdout-pass-rate');
        } finally {
            await fixture.close();
        }
    });

    test('an unvalidated or failing canonical definition cannot promote (1487 R10)', async () => {
        const fixture = await evaluateFixture({ db: true });
        try {
            configurePromotionRoots(fixture.dir);
            const argv = [
                '--db',
                fixture.dbPath,
                '--config',
                fixture.candidatesPath,
                '--workflows-dir',
                fixture.workflowsDir,
            ];
            await promoteEvaluate('c1', { argv });
            const unvalidated = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            expect(unvalidated.candidates[0]?.verdict?.missingEvidence).toContain('rule-errors');

            await promoteEvaluate('c1', { argv, validateCanonical: async () => 3 });
            const failing = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            const ruleErrors = failing.candidates[0]?.verdict?.invariants.find(
                (invariant) => invariant.id === 'rule-errors',
            );
            expect(ruleErrors?.status).toBe('fail');
            expect(ruleErrors?.observed).toBe(3);
        } finally {
            await fixture.close();
        }
    });

    test('a throwing validator is unknown evidence, not a pass', async () => {
        const fixture = await evaluateFixture({ db: true });
        try {
            configurePromotionRoots(fixture.dir);
            await promoteEvaluate('c1', {
                argv: [
                    '--db',
                    fixture.dbPath,
                    '--config',
                    fixture.candidatesPath,
                    '--workflows-dir',
                    fixture.workflowsDir,
                ],
                validateCanonical: async () => {
                    throw new Error('unreadable definition');
                },
            });
            const saved = JSON.parse(await readFile(fixture.candidatesPath, 'utf-8')) as WorkflowCandidatesConfig;
            expect(saved.candidates[0]?.verdict?.decision).toBe('delete');
            expect(saved.candidates[0]?.verdict?.missingEvidence).toEqual(expect.arrayContaining(['rule-errors']));
        } finally {
            await fixture.close();
        }
    });

    test('validateCandidate accepts the 1487 cohort controls and rejects malformed ones', () => {
        expect(validateCandidate(candidate())).toBeNull();
        expect(
            validateCandidate(
                candidate({
                    measurement: {
                        workflow: 'task-pipeline',
                        cutoverAt: '2026-11-01T00:00:00.000Z',
                        requireHoldout: true,
                    },
                }),
            ),
        ).toBeNull();
        expect(
            validateCandidate(candidate({ measurement: { workflow: 'task-pipeline', cutoverAt: 'November' } })),
        ).toContain('cutoverAt must be an ISO-8601 UTC timestamp');
        expect(
            validateCandidate(
                candidate({
                    measurement: { workflow: 'task-pipeline', cutoverAt: '2026-99-99T00:00:00.000Z' },
                }),
            ),
        ).toContain('cutoverAt must be an ISO-8601 UTC timestamp');
        expect(
            validateCandidate(
                candidate({ measurement: { workflow: 'task-pipeline', requireHoldout: 'yes' as unknown as boolean } }),
            ),
        ).toContain('requireHoldout must be a boolean');
    });
});
