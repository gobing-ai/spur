import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openExistingDb } from '@gobing-ai/spur-domain';
import {
    type AgentRunMeasurement,
    collectParetoEvidence,
    compareParetoMetrics,
    evaluateCandidate,
    measureAgentRunHistory,
    type ParetoCohort,
    type ParetoEvidence,
    readAgentRunHistory,
    readEvalHoldoutPassRate,
    resolveCutover,
    type WorkflowCandidate,
    type WorkflowCandidateDelta,
} from '../../src/workflow/promotion-evaluation';

/**
 * ADR-076 promotion verdict (A93 1356 R2). The decision rules that must not drift while the
 * implementation moves to the app:
 *
 *   - zero recorded real runs never promotes (unmeasured evidence is refused, not assumed);
 *   - promotion needs STRICTLY fewer `agent.run` actions than the incumbent;
 *   - `delta.baselineAgentRunCount` pins the incumbent, so an already-applied change still compares
 *     against its origin;
 *   - a run with no `agent.run` action has an unmeasured duration (null), never 0;
 *   - the evaluation timestamp is the caller's clock.
 */
function candidate(delta: WorkflowCandidateDelta, over: Partial<WorkflowCandidate> = {}): WorkflowCandidate {
    return {
        id: 'c1',
        canonical: 'task-pipeline',
        deadline: '2026-12-01',
        createdAt: '2026-11-01',
        rationale: 'fixture',
        measurement: { workflow: 'task-pipeline' },
        delta,
        verdict: null,
        ...over,
    };
}

const stat = (runs: number, median: number | null) => ({
    runs,
    mean: median,
    median,
    min: median,
    max: median,
});

function measured(runs: number, median: number | null): AgentRunMeasurement {
    return {
        workflow: 'task-pipeline',
        agentRunCount: stat(runs, median),
        agentRunDurationMs: stat(median === null ? 0 : runs, median === null ? null : 1000),
    };
}

const NOW = '2026-11-16T12:00:00.000Z';

/** A cohort with every field measured; override only what a case is about. */
function cohort(over: Partial<ParetoCohort> = {}): ParetoCohort {
    return {
        runs: 5,
        agentRunCountMedian: 4,
        wallClockMsP50: 600_000,
        tokenCostUsdP50: 1.0,
        verifiedRate: 0.8,
        verifiedWithoutCorrectionRate: 0.6,
        linkedTasks: 5,
        ...over,
    };
}

/** Evidence where the candidate is strictly better on every axis and every invariant passes. */
function evidence(over: Partial<ParetoEvidence> = {}): ParetoEvidence {
    return {
        baseline: cohort(),
        candidate: cohort({ agentRunCountMedian: 3, wallClockMsP50: 480_000, tokenCostUsdP50: 0.8 }),
        holdout: { required: false, baseline: null, candidate: null, missing: [] },
        ruleErrors: 0,
        ...over,
    };
}

describe('evaluateCandidate — Pareto dominance (1487 R1/R2)', () => {
    test('a strict multi-objective win promotes and cites both cohorts', () => {
        const verdict = evaluateCandidate(candidate({ agentRunCount: 3 }), measured(5, 4), 4, NOW, evidence());
        expect(verdict.decision).toBe('promote');
        expect(verdict.evaluatedAt).toBe(NOW);
        expect(verdict.invariants.every((invariant) => invariant.status !== 'fail')).toBe(true);
        expect(verdict.axes.filter((axis) => axis.status === 'improved').map((axis) => axis.id)).toEqual([
            'p50WallClockMs',
            'p50TokenCostUsd',
            'agentRunCount',
        ]);
        expect(verdict.reason).toContain('baseline n=5');
        expect(verdict.reason).toContain('candidate n=5');
    });

    test('an equal projection with a wall-clock win still promotes (dominance, not one axis)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 4 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ wallClockMsP50: 480_000 }) }),
        );
        expect(verdict.decision).toBe('promote');
        expect(verdict.axes.find((axis) => axis.id === 'agentRunCount')?.status).toBe('unchanged');
        expect(verdict.axes.find((axis) => axis.id === 'p50WallClockMs')?.status).toBe('improved');
    });

    test('a cost win with a verifiedRate regression deletes and names the failing invariant (AC4)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 2 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ verifiedRate: 0.6, tokenCostUsdP50: 0.5 }) }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.invariants.find((invariant) => invariant.id === 'verified-rate')?.status).toBe('fail');
        expect(verdict.reason).toContain('invariant verified-rate failed');
    });

    test('a regression inside the 3% noise tolerance is unchanged, beyond it is a regression', () => {
        const within = evaluateCandidate(
            candidate({ agentRunCount: 4 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ wallClockMsP50: 612_000 }) }),
        );
        expect(within.axes.find((axis) => axis.id === 'p50WallClockMs')?.status).toBe('unchanged');
        const beyond = evaluateCandidate(
            candidate({ agentRunCount: 4 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ wallClockMsP50: 900_000 }) }),
        );
        expect(beyond.decision).toBe('delete');
        expect(beyond.reason).toContain('axis regression beyond tolerance: p50WallClockMs');
    });

    test('no axis improving beyond the margin cannot promote', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 4 }),
            measured(5, 4),
            4,
            NOW,
            // +2% wall improvement is inside the tolerance band, so it is not a strict improvement.
            evidence({ candidate: cohort({ wallClockMsP50: 588_000 }) }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.reason).toContain('no axis improved beyond the 0.05 margin');
    });

    test('an unmeasured axis stays unmeasured — null is never read as 0 or as a regression', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 4 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ wallClockMsP50: 480_000, tokenCostUsdP50: null }) }),
        );
        expect(verdict.axes.find((axis) => axis.id === 'p50TokenCostUsd')?.status).toBe('unmeasured');
        expect(verdict.decision).toBe('promote');
    });
});

describe('evaluateCandidate — incomplete evidence never promotes (1487 R1/R3/AC2)', () => {
    test('a zero-run candidate cohort deletes with missingEvidence naming it (AC6)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(0, null),
            4,
            NOW,
            evidence({ candidate: cohort({ runs: 0 }) }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('candidate-cohort');
        expect(verdict.invariants.find((invariant) => invariant.id === 'candidate-cohort')?.status).toBe('fail');
    });

    test('a zero-run baseline cohort deletes naming the baseline gap', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(0, null),
            4,
            NOW,
            evidence({ baseline: cohort({ runs: 0 }) }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('baseline-cohort');
        expect(verdict.reason).toContain('invariant baseline-cohort failed');
    });

    test('an unvalidated canonical definition is a gap, not a pass (1487 R10)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ ruleErrors: null }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('rule-errors');
        const withErrors = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ ruleErrors: 2 }),
        );
        expect(withErrors.decision).toBe('delete');
        expect(withErrors.invariants.find((invariant) => invariant.id === 'rule-errors')?.observed).toBe(2);
    });

    test('both cohorts linkless makes the verified rate not-applicable (AC7)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({
                baseline: cohort({ verifiedRate: null, verifiedWithoutCorrectionRate: null, linkedTasks: 0 }),
                candidate: cohort({
                    agentRunCountMedian: 3,
                    verifiedRate: null,
                    verifiedWithoutCorrectionRate: null,
                    linkedTasks: 0,
                }),
            }),
        );
        expect(verdict.invariants.find((invariant) => invariant.id === 'verified-rate')?.status).toBe('not-applicable');
        expect(verdict.decision).toBe('promote');
    });

    test('links on one side only is missing evidence, not not-applicable (AC7)', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ candidate: cohort({ agentRunCountMedian: 3, linkedTasks: 0, verifiedRate: null }) }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('verified-rate:candidate-links');
    });
});

describe('evaluateCandidate — holdout evidence (1487 R9/AC8)', () => {
    test('no report and no requireHoldout is not-applicable', () => {
        const verdict = evaluateCandidate(candidate({ agentRunCount: 3 }), measured(5, 4), 4, NOW, evidence());
        expect(verdict.invariants.find((invariant) => invariant.id === 'holdout-pass-rate')?.status).toBe(
            'not-applicable',
        );
    });

    test('a required holdout with the baseline side absent deletes naming the missing side', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ holdout: { required: true, baseline: null, candidate: 0.9, missing: [] } }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('holdout-pass-rate:baseline');
    });

    test('a holdout regression beyond the tolerance deletes; a win passes the invariant', () => {
        const regressed = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ holdout: { required: true, baseline: 0.9, candidate: 0.89, missing: [] } }),
        );
        expect(regressed.invariants.find((invariant) => invariant.id === 'holdout-pass-rate')?.status).toBe('fail');
        const improved = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({ holdout: { required: true, baseline: 0.8, candidate: 0.9, missing: [] } }),
        );
        expect(improved.decision).toBe('promote');
    });

    test('an unreadable report is a named gap, never a silent pass', () => {
        const verdict = evaluateCandidate(
            candidate({ agentRunCount: 3 }),
            measured(5, 4),
            4,
            NOW,
            evidence({
                holdout: { required: true, baseline: 0.9, candidate: null, missing: ['nope.json is not readable'] },
            }),
        );
        expect(verdict.decision).toBe('delete');
        expect(verdict.missingEvidence).toContain('holdout-pass-rate');
        expect(verdict.reason).toContain('nope.json is not readable');
    });
});

describe('cohort split and evidence assembly (1487 R6/R8/AC6)', () => {
    test('the cutover defaults to createdAt at 00:00Z unless the candidate declares one', () => {
        expect(resolveCutover(candidate({ agentRunCount: 1 }))).toBe('2026-11-01T00:00:00.000Z');
        const declared = candidate(
            { agentRunCount: 1 },
            { measurement: { workflow: 'task-pipeline', cutoverAt: '2026-11-05T06:00:00.000Z' } },
        );
        expect(resolveCutover(declared)).toBe('2026-11-05T06:00:00.000Z');
    });

    test('cohorts split exactly at the cutover and a candidate with no post-cutover run is empty', async () => {
        const fixture = await seedCohortDb();
        try {
            const db = await openExistingDb(fixture.dbPath);
            try {
                const split = await collectParetoEvidence({
                    db,
                    projectRoot: fixture.dir,
                    candidate: candidate(
                        { agentRunCount: 2 },
                        {
                            createdAt: '2026-08-20',
                            measurement: { workflow: 'task-pipeline', cutoverAt: '2026-08-20T00:30:00.000Z' },
                        },
                    ),
                    nowIso: '2026-08-21T00:00:00.000Z',
                    ruleErrors: 0,
                });
                expect(split.baseline.runs).toBe(1);
                expect(split.candidate.runs).toBe(1);
                expect(split.baseline.agentRunCountMedian).toBe(4);
                // No task links in this fixture → structurally inapplicable, not a fabricated 0.
                expect(split.baseline.linkedTasks).toBe(0);
                expect(split.baseline.verifiedRate).toBeNull();

                const noCandidate = await collectParetoEvidence({
                    db,
                    projectRoot: fixture.dir,
                    candidate: candidate(
                        { agentRunCount: 2 },
                        {
                            createdAt: '2026-08-20',
                            measurement: { workflow: 'task-pipeline', cutoverAt: '2026-08-22T00:00:00.000Z' },
                        },
                    ),
                    nowIso: '2026-08-23T00:00:00.000Z',
                    ruleErrors: 0,
                });
                expect(noCandidate.candidate.runs).toBe(0);
                expect(noCandidate.candidate.wallClockMsP50).toBeNull();
            } finally {
                db.close();
            }
        } finally {
            await fixture.close();
        }
    });

    test('readEvalHoldoutPassRate tolerates a null rate and an unreadable file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'promotion-report-'));
        try {
            const good = join(dir, 'good.json');
            await writeFile(good, JSON.stringify({ report: { holdoutPassRate: 0.75 } }));
            expect(await readEvalHoldoutPassRate(good)).toEqual({ rate: 0.75, missing: null });
            const nullRate = join(dir, 'null.json');
            await writeFile(nullRate, JSON.stringify({ report: { holdoutPassRate: null } }));
            const nullReading = await readEvalHoldoutPassRate(nullRate);
            expect(nullReading.rate).toBeNull();
            expect(nullReading.missing).toContain('no numeric holdoutPassRate');
            const missing = await readEvalHoldoutPassRate(join(dir, 'nope.json'));
            expect(missing.rate).toBeNull();
            expect(missing.missing).toContain('not a readable eval report');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

/**
 * A DB shaped like the run plane with two terminal runs either side of a cutover, plus the empty
 * tables `readWorkflowRuns` and the verified-outcome fold join against.
 */
async function seedCohortDb(): Promise<{ dir: string; dbPath: string; close: () => Promise<void> }> {
    const dir = await mkdtemp(join(tmpdir(), 'promotion-cohort-'));
    const dbPath = join(dir, 'test.db');
    const db = new Database(dbPath);
    db.run(
        'CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, started_at TEXT, completed_at TEXT, metadata_json TEXT, terminal_reason TEXT)',
    );
    db.run('CREATE TABLE action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER)');
    db.run('CREATE TABLE transition_runs (run_id TEXT, created_at INTEGER)');
    db.run('CREATE TABLE history_run_session (run_id TEXT, source TEXT, session_id TEXT, exactness TEXT)');
    db.run(
        'CREATE TABLE history_message (source TEXT, session_id TEXT, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER)',
    );
    db.run(
        "INSERT INTO runs VALUES ('before', 'task-pipeline', 'done', '2026-08-20T00:00:00.000Z', '2026-08-20T00:10:00.000Z', '{}', 'done')",
    );
    db.run(
        "INSERT INTO runs VALUES ('after', 'task-pipeline', 'done', '2026-08-20T01:00:00.000Z', '2026-08-20T01:08:00.000Z', '{}', 'done')",
    );
    const action = db.query('INSERT INTO action_runs VALUES (?, ?, ?, ?, ?, ?)');
    for (const runId of ['before', 'after']) {
        for (let i = 0; i < 4; i++) action.run(`${runId}-${i}`, runId, 'implement', 'agent.run', 'done', 100);
    }
    db.close();
    return { dir, dbPath, close: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * History reading/summarizing against a temp DB shaped like the live history plane. Rows are created
 * through raw SQL on the same schema the domain queries read (fixture setup, never live data).
 */
async function seedDb(): Promise<{ dbPath: string; close: () => Promise<void> }> {
    const dir = await mkdtemp(join(tmpdir(), 'promotion-evaluation-'));
    const dbPath = join(dir, 'test.db');
    const db = new Database(dbPath);
    db.run(
        'CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, started_at TEXT, completed_at TEXT, metadata_json TEXT)',
    );
    db.run('CREATE TABLE action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER)');
    const insRun = db.query("INSERT INTO runs VALUES (?, ?, ?, ?, ?, '{}')");
    insRun.run('r1', 'task-pipeline', 'done', '2026-08-20T00:00:00.000Z', '2026-08-20T00:33:00.000Z');
    insRun.run('r2', 'task-pipeline', 'done', '2026-08-20T01:00:00.000Z', '2026-08-20T01:34:00.000Z');
    db.run(
        "INSERT INTO runs VALUES ('rdry', 'task-pipeline', 'done', '2026-08-20T02:00:00.000Z', '2026-08-20T02:05:00.000Z', '{\"dryRun\":true}')",
    );
    insRun.run('rstale', 'task-pipeline', 'running', '2026-08-20T03:00:00.000Z', '2026-08-20T03:00:12.000Z');
    // Terminal run with NO agent.run rows: counts as 0 actions, duration unmeasured.
    insRun.run('r3', 'wrapup-pipeline', 'done', '2026-08-20T04:00:00.000Z', '2026-08-20T04:05:00.000Z');
    const insAction = db.query('INSERT INTO action_runs VALUES (?, ?, ?, ?, ?, ?)');
    for (const [runId, prefix] of [
        ['r1', 'x'],
        ['r2', 'y'],
    ] as const) {
        insAction.run(`${prefix}-a1`, runId, 'precheck', 'shell', 'done', 10);
        insAction.run(`${prefix}-a2`, runId, 'implement', 'agent.run', 'done', 100);
        insAction.run(`${prefix}-a3`, runId, 'resolve-scope', 'agent.run', 'done', 100);
        insAction.run(`${prefix}-a4`, runId, 'test', 'agent.run', 'done', 200);
        insAction.run(`${prefix}-a5`, runId, 'verify', 'agent.run', 'done', 200);
    }
    db.close();
    return { dbPath, close: () => rm(dir, { recursive: true, force: true }) };
}

describe('readAgentRunHistory and measureAgentRunHistory', () => {
    test('a dry run, a non-terminal row and another workflow are all excluded', async () => {
        const fixture = await seedDb();
        try {
            const rows = await readAgentRunHistory(fixture.dbPath, 'task-pipeline');
            expect(rows.map((row) => row.runId).sort()).toEqual(['r1', 'r2']);
            expect(rows.every((row) => row.count === 4)).toBe(true);
            expect(rows.map((row) => row.durationMs)).toEqual([600, 600]);
        } finally {
            await fixture.close();
        }
    });

    test('runIds narrows the replay to the recorded runs the caller names', async () => {
        const fixture = await seedDb();
        try {
            const rows = await readAgentRunHistory(fixture.dbPath, 'task-pipeline', ['r2']);
            expect(rows.map((row) => row.runId)).toEqual(['r2']);
        } finally {
            await fixture.close();
        }
    });

    test('a terminal run with no agent.run rows counts 0 actions with an unmeasured duration', async () => {
        const fixture = await seedDb();
        try {
            const measurement = await measureAgentRunHistory(fixture.dbPath, 'wrapup-pipeline');
            expect(measurement.agentRunCount.runs).toBe(1);
            expect(measurement.agentRunCount.median).toBe(0);
            // Duration folds only runs that recorded an agent.run action, so it stays null, never 0.
            expect(measurement.agentRunDurationMs.runs).toBe(0);
            expect(measurement.agentRunDurationMs.median).toBeNull();
        } finally {
            await fixture.close();
        }
    });

    test('the summary carries median/min/max over the measured runs', async () => {
        const fixture = await seedDb();
        try {
            const measurement = await measureAgentRunHistory(fixture.dbPath, 'task-pipeline');
            expect(measurement.agentRunCount).toEqual({ runs: 2, mean: 4, median: 4, min: 4, max: 4 });
            expect(measurement.agentRunDurationMs).toEqual({ runs: 2, mean: 600, median: 600, min: 600, max: 600 });
        } finally {
            await fixture.close();
        }
    });

    test('an empty history is zero runs, not an error', async () => {
        const fixture = await seedDb();
        try {
            const measurement = await measureAgentRunHistory(fixture.dbPath, 'no-such-workflow');
            expect(measurement.agentRunCount).toEqual({ runs: 0, mean: null, median: null, min: null, max: null });
        } finally {
            await fixture.close();
        }
    });
});

describe('compareParetoMetrics (I623 1494 extraction)', () => {
    const base = {
        verifiedWithoutCorrectionRate: 0.8,
        p50WallClockMs: 1000,
        p50TokenCostUsd: 1,
        agentRunCount: 3,
    };

    test('a strict win on one axis with nothing regressing is better', () => {
        const comparison = compareParetoMetrics(base, { ...base, p50WallClockMs: 800 });
        expect(comparison.verdict).toBe('better');
        expect(comparison.improved).toEqual(['p50WallClockMs']);
        expect(comparison.regressed).toEqual([]);
    });

    test('a regression dominates any improvement, and a null axis is unmeasured not better', () => {
        const worse = compareParetoMetrics(base, { ...base, p50WallClockMs: 800, agentRunCount: 5 });
        expect(worse.verdict).toBe('worse');
        expect(worse.regressed).toEqual(['agentRunCount']);
        const unmeasured = compareParetoMetrics(base, { ...base, p50TokenCostUsd: null });
        expect(unmeasured.unmeasured).toEqual(['p50TokenCostUsd']);
        expect(unmeasured.verdict).toBe('equal');
    });
});
