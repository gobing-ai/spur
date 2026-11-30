import {
    type DbAdapter,
    openExistingDb,
    readAgentRunHistoryRows,
    readWorkflowRuns,
    type WorkflowRunRow,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { deriveVerifiedOutcome } from '../services/verified-outcome';
import { foldWorkflow, perRunCostMedian } from './run-measurements';

/**
 * Workflow-candidate evaluation (A93 1356 R1/R2), moved out of
 * `scripts/commands/workflow-promotion.ts` so the measurement and the ADR-076 verdict have one app
 * owner instead of a repository-script implementation.
 *
 * What stayed in the repository: the candidate catalogue (load/save/validate), the deadline and
 * parallel-definition policy, the retirement ledger, the check/evaluate/resolve grammar and its
 * output. What moved: reading recorded `agent.run` history, summarizing it, and turning that into a
 * verdict — pure functions over domain-owned query rows, with no repository-path defaults.
 *
 * Semantics preserved exactly:
 *  - zero recorded real runs can never promote (the gate refuses unmeasured evidence);
 *  - a candidate is promoted only when it projects strictly FEWER `agent.run` actions than the
 *    incumbent, and `delta.baselineAgentRunCount` pins that incumbent when present;
 *  - duration folds only runs that recorded an `agent.run` action, so an unmeasured duration stays
 *    `null`, never 0;
 *  - the verdict's `evaluatedAt` is the caller's clock, not read here.
 */

/** The candidate's projected graph change, as a resolved-facts delta. */
export interface WorkflowCandidateDelta {
    /** The candidate's projected number of `agent.run` actions per run. */
    agentRunCount: number;
    /**
     * The incumbent's declared `agent.run` count at registration (0921). The ADR-076 bar compares
     * the projection against this baseline, so a candidate whose canonical change has already
     * landed (live count == projection) still evaluates against what it replaces. Absent, the
     * live canonical count stays the comparator (pre-0921 records).
     */
    baselineAgentRunCount?: number;
    note?: string;
}

/** Recorded real-run inputs the shadow-run replays. */
export interface WorkflowCandidateMeasurement {
    /** Workflow whose recorded runs are the replay inputs. */
    workflow: string;
    /** Optional recorded run ids to replay; absent = every terminal non-dry run. */
    runIds?: string[];
    /** Cohort boundary (ISO-8601); absent = `createdAt` at 00:00Z (1487 R6). */
    cutoverAt?: string;
    /** Require holdout evidence even when no eval report is attached (1487 R9). */
    requireHoldout?: boolean;
}

/** A summarized measured quantity (median etc.) over a run population. */
export interface AgentRunStat {
    /** Number of runs the statistic folds. */
    runs: number;
    mean: number | null;
    median: number | null;
    min: number | null;
    max: number | null;
}

/** The shadow-run verdict: cites `agent.run` count and duration measured from run history. */
export interface WorkflowCandidateVerdict {
    decision: 'promote' | 'delete';
    evaluatedAt: string;
    /** Measured per-run `agent.run` action count (from `action_runs`). */
    agentRunCount: AgentRunStat;
    /** Measured per-run summed `agent.run` duration in ms (from `action_runs`). */
    agentRunDurationMs: AgentRunStat;
    /** The candidate's projected `agent.run` count (the comparison surface). */
    candidateAgentRunCount: number;
    /** The canonical definition's declared `agent.run` action count (the ADR-076 bar). */
    canonicalAgentRunCount: number;
    reason: string;
    /** Hard zero-regression invariants, each with its observed/baseline value (1487 R1). */
    invariants: ParetoInvariantResult[];
    /** Pareto dominance over the target axes (1487 R2). */
    axes: ParetoAxisDelta[];
    /** Named gaps that block promotion — never silently treated as zero (1487 R1/R3). */
    missingEvidence: string[];
    /** The cohort split the evaluation used, for audit (1487 R6). */
    cohorts: { cutover: string; baselineRuns: number; candidateRuns: number };
}

/** One hard invariant: a condition promotion cannot survive failing. */
export interface ParetoInvariantResult {
    id: 'baseline-cohort' | 'candidate-cohort' | 'verified-rate' | 'holdout-pass-rate' | 'rule-errors';
    /** `not-applicable` is an explicit answer for a structurally meaningless check, never a pass. */
    status: 'pass' | 'fail' | 'not-applicable';
    observed: number | null;
    baseline: number | null;
    detail: string;
}

/** A target axis: `up` is better, `down` is better. */
export type ParetoAxisId = 'verifiedWithoutCorrectionRate' | 'p50WallClockMs' | 'p50TokenCostUsd' | 'agentRunCount';

/** One axis's dominance reading against its baseline. */
export interface ParetoAxisDelta {
    id: ParetoAxisId;
    direction: 'up' | 'down';
    status: 'improved' | 'regressed' | 'unchanged' | 'unmeasured';
    baseline: number | null;
    candidate: number | null;
    /** Relative change as a fraction (0.05 = +5%), `null` when it cannot be computed. */
    delta: number | null;
}

/** One cohort's measured evidence (1487 R6/R8). */
export interface ParetoCohort {
    /** Terminal non-dry runs in the cohort. */
    runs: number;
    agentRunCountMedian: number | null;
    wallClockMsP50: number | null;
    tokenCostUsdP50: number | null;
    /** Share of linked tasks that verified; `null` when the cohort has no task links. */
    verifiedRate: number | null;
    verifiedWithoutCorrectionRate: number | null;
    /** Tasks carrying a pipeline run-link in the cohort — the rate denominators. */
    linkedTasks: number;
}

/** Holdout evidence from the two attached eval reports (1487 R9). */
export interface ParetoHoldoutReading {
    /** Required iff a report was attached or `measurement.requireHoldout` is set. */
    required: boolean;
    baseline: number | null;
    candidate: number | null;
    /** Why a required side is absent, named for `missingEvidence[]`. */
    missing: string[];
}

/** Everything the Pareto evaluator reads; assembled by {@link collectParetoEvidence}. */
export interface ParetoEvidence {
    baseline: ParetoCohort;
    candidate: ParetoCohort;
    holdout: ParetoHoldoutReading;
    /** Error count from validating the canonical definition; `null` = not validated (a gap, not a pass). */
    ruleErrors: number | null;
}

/** Noise tolerance and strict-improvement margin (1487 R2 defaults: 3% / 5%). */
export interface ParetoOptions {
    tolerance?: number;
    margin?: number;
}

const DEFAULT_TOLERANCE = 0.03;
const DEFAULT_MARGIN = 0.05;

/** Per-run `agent.run` action count and summed duration over terminal non-dry runs. */
interface AgentRunPerRun {
    runId: string;
    count: number;
    durationMs: number | null;
}

/**
 * Read the recorded real-run inputs for a workflow: per terminal non-dry run, the number of
 * `agent.run` actions and their summed `duration_ms`. A run with no `agent.run` rows counts as zero
 * actions with an unmeasured duration (null, never 0 — the 0284 invariant). `runIds` narrows the
 * replay to specific recorded runs. The adapter is opened here because the caller supplies the
 * database path; the rows come from the domain query owner.
 */
/** One registered candidate. The catalogue's load/save/validate policy stays in the repository. */
export interface WorkflowCandidate {
    id: string;
    /** Canonical workflow name (basename without `.yaml`). */
    canonical: string;
    /** Named at creation — the candidate is promoted or deleted by this date (YYYY-MM-DD). */
    deadline: string;
    createdAt: string;
    rationale: string;
    measurement: WorkflowCandidateMeasurement;
    delta: WorkflowCandidateDelta;
    /** null = pending; filled by `evaluate`. */
    verdict: WorkflowCandidateVerdict | null;
}

/**
 * Read the recorded real-run inputs for a workflow: per terminal non-dry run, the number of
 * `agent.run` actions and their summed `duration_ms`. A run with no `agent.run` rows counts as zero
 * actions with an unmeasured duration (null, never 0 — the 0284 invariant). `runIds` narrows the
 * replay to specific recorded runs. The caller supplies the database path; the rows come from the
 * domain query owner.
 */
export async function readAgentRunHistory(
    dbPath: string,
    workflow: string,
    runIds?: string[],
): Promise<AgentRunPerRun[]> {
    const db = await openExistingDb(dbPath);
    try {
        return await readAgentRunHistoryRows(db, workflow, runIds);
    } finally {
        db.close();
    }
}

function median(values: number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const lower = sorted[mid - 1] ?? sorted[mid] ?? 0;
    const upper = sorted[mid] ?? 0;
    return sorted.length % 2 === 0 ? (lower + upper) / 2 : upper;
}

function stat(values: number[], runs: number): AgentRunStat {
    if (values.length === 0) return { runs, mean: null, median: null, min: null, max: null };
    return {
        runs,
        mean: values.reduce((a, b) => a + b, 0) / values.length,
        median: median(values),
        min: Math.min(...values),
        max: Math.max(...values),
    };
}

/** Measured `agent.run` count and duration for a workflow, summarized over terminal non-dry runs. */
export interface AgentRunMeasurement {
    workflow: string;
    agentRunCount: AgentRunStat;
    agentRunDurationMs: AgentRunStat;
}

/**
 * Summarize the recorded `agent.run` count and duration over the workflow's terminal non-dry
 * runs. Count folds every such run (zero-`agent.run` runs included as 0); duration folds only
 * runs that recorded at least one `agent.run` action (unmeasured stays null).
 */
export async function measureAgentRunHistory(
    dbPath: string,
    workflow: string,
    runIds?: string[],
): Promise<AgentRunMeasurement> {
    const rows = await readAgentRunHistory(dbPath, workflow, runIds);
    const durations = rows.map((r) => r.durationMs).filter((d): d is number => d !== null);
    return {
        workflow,
        agentRunCount: stat(
            rows.map((r) => r.count),
            rows.length,
        ),
        agentRunDurationMs: stat(durations, durations.length),
    };
}

/** A cohort read from run rows: medians over terminal non-dry runs, null when unmeasured. */
function cohortFrom(workflow: string, rows: WorkflowRunRow[], verified: VerifiedRateReading): ParetoCohort {
    const folded = foldWorkflow(workflow, rows);
    return {
        runs: folded.terminalRuns,
        agentRunCountMedian: folded.agentRunCountMedian,
        wallClockMsP50: folded.wallMsP50,
        tokenCostUsdP50: perRunCostMedian(rows),
        verifiedRate: verified.rate,
        verifiedWithoutCorrectionRate: verified.withoutCorrectionRate,
        linkedTasks: verified.tasks,
    };
}

/** The verified-rate reading one window produced. */
interface VerifiedRateReading {
    rate: number | null;
    withoutCorrectionRate: number | null;
    tasks: number;
}

/** The cohort boundary: `measurement.cutoverAt`, else `createdAt` at 00:00Z (1487 R6). */
export function resolveCutover(candidate: WorkflowCandidate): string {
    return candidate.measurement.cutoverAt ?? `${candidate.createdAt}T00:00:00.000Z`;
}

/** Parse a `spur workflow eval --json` report's holdout pass rate; anything unusable is a named gap. */
export async function readEvalHoldoutPassRate(path: string): Promise<{ rate: number | null; missing: string | null }> {
    try {
        const raw = JSON.parse(await createNodeFileSystem().readFile(path)) as {
            report?: { holdoutPassRate?: unknown };
        };
        const rate = raw.report?.holdoutPassRate;
        if (typeof rate !== 'number' || !Number.isFinite(rate)) {
            return { rate: null, missing: `${path} carries no numeric holdoutPassRate` };
        }
        return { rate, missing: null };
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { rate: null, missing: `${path} is not a readable eval report (${detail})` };
    }
}

/** Inputs for {@link collectParetoEvidence} — every external read is injected or explicit. */
export interface ParetoEvidenceInput {
    /** Open project database (the caller owns its lifetime). */
    db: DbAdapter;
    /** Project root, used to resolve durable verdict evidence for the verified rates. */
    projectRoot: string;
    candidate: WorkflowCandidate;
    nowIso: string;
    /** Parsed `--eval-report` reading, when the flag was passed (1487 R4/R9). */
    evalReport?: { path: string; rate: number | null; missing: string | null };
    /** Parsed `--baseline-eval-report` reading, when the flag was passed. */
    baselineEvalReport?: { path: string; rate: number | null; missing: string | null };
    /** Validator error count for the canonical definition; omitted = not validated. */
    ruleErrors?: number | null;
}

/**
 * Assemble both cohorts, their verified rates and the holdout evidence (1487 Design amendment).
 * The evaluator stays pure over the result; this function owns the reads. A cohort keeps every
 * unmeasured field as `null` — nothing is substituted with 0 on the way in.
 */
export async function collectParetoEvidence(input: ParetoEvidenceInput): Promise<ParetoEvidence> {
    const { candidate, projectRoot, nowIso, db } = input;
    const cutover = resolveCutover(candidate);
    const rows = await readWorkflowRuns(db, [candidate.measurement.workflow]);
    const narrowed =
        candidate.measurement.runIds === undefined
            ? rows
            : rows.filter((row) => candidate.measurement.runIds?.includes(row.runId) === true);
    const baselineRows = narrowed.filter((row) => row.startedAt < cutover);
    const candidateRows = narrowed.filter((row) => row.startedAt >= cutover && row.startedAt <= nowIso);
    const deps = { fs: createNodeFileSystem(), db, cwd: projectRoot };
    const readVerified = async (window: { since?: string; until?: string }): Promise<VerifiedRateReading> => {
        const stat = await deriveVerifiedOutcome(deps, {
            ...window,
            workflow: candidate.measurement.workflow,
            runIds: candidate.measurement.runIds,
        });
        if (stat === null) return { rate: null, withoutCorrectionRate: null, tasks: 0 };
        return {
            rate: stat.verifiedRate,
            withoutCorrectionRate: stat.verifiedWithoutCorrectionRate,
            tasks: stat.taskDenominator,
        };
    };
    const [baselineVerified, candidateVerified] = [
        // Verified windows include `until`; the baseline must exclude the cutover millisecond.
        await readVerified({ until: new Date(Date.parse(cutover) - 1).toISOString() }),
        await readVerified({ since: cutover, until: nowIso }),
    ];
    const required =
        candidate.measurement.requireHoldout === true ||
        input.evalReport !== undefined ||
        input.baselineEvalReport !== undefined;
    const missing: string[] = [];
    if (input.evalReport?.missing !== undefined && input.evalReport.missing !== null)
        missing.push(input.evalReport.missing);
    if (input.baselineEvalReport?.missing !== undefined && input.baselineEvalReport.missing !== null) {
        missing.push(input.baselineEvalReport.missing);
    }
    return {
        baseline: cohortFrom(candidate.measurement.workflow, baselineRows, baselineVerified),
        candidate: cohortFrom(candidate.measurement.workflow, candidateRows, candidateVerified),
        holdout: {
            required,
            baseline: input.baselineEvalReport?.rate ?? null,
            candidate: input.evalReport?.rate ?? null,
            missing,
        },
        ruleErrors: input.ruleErrors ?? null,
    };
}

/** Relative improvement fraction for one axis; positive is always better. */
function axisDelta(id: ParetoAxisId, baseline: number | null, candidate: number | null): ParetoAxisDelta {
    const direction: 'up' | 'down' = id === 'verifiedWithoutCorrectionRate' ? 'up' : 'down';
    if (baseline === null || candidate === null) {
        return { id, direction, status: 'unmeasured', baseline, candidate, delta: null };
    }
    // Integer hop counts: a fractional tolerance on a count is meaningless, so dominance is
    // "strictly fewer / more" exactly, which is also the ADR-076 "at least one fewer" rule.
    if (id === 'agentRunCount') {
        const delta = baseline === 0 ? null : (baseline - candidate) / baseline;
        if (candidate < baseline) return { id, direction, status: 'improved', baseline, candidate, delta };
        if (candidate > baseline) return { id, direction, status: 'regressed', baseline, candidate, delta };
        return { id, direction, status: 'unchanged', baseline, candidate, delta };
    }
    const delta = baseline === 0 ? null : (direction === 'up' ? candidate - baseline : baseline - candidate) / baseline;
    if (baseline === 0) {
        // A zero baseline has no relative frame; any non-zero movement is judged absolutely.
        if (candidate === 0) return { id, direction, status: 'unchanged', baseline, candidate, delta: 0 };
        return { id, direction, status: direction === 'up' ? 'improved' : 'regressed', baseline, candidate, delta };
    }
    return { id, direction, status: 'unchanged', baseline, candidate, delta };
}

/** Classify one axis against the tolerance/margin pair (1487 R2). */
function classifyAxis(axis: ParetoAxisDelta, tolerance: number, margin: number): ParetoAxisDelta {
    if (axis.status === 'unmeasured' || axis.delta === null) return axis;
    if (axis.id === 'agentRunCount') return axis;
    if (axis.delta >= margin) return { ...axis, status: 'improved' };
    if (axis.delta <= -tolerance) return { ...axis, status: 'regressed' };
    return { ...axis, status: 'unchanged' };
}

/** Metric inputs for {@link compareParetoMetrics} — one value per target axis. */
export interface ParetoMetricSet {
    verifiedWithoutCorrectionRate: number | null;
    p50WallClockMs: number | null;
    p50TokenCostUsd: number | null;
    agentRunCount: number | null;
}

/** Report-level comparison result (1487's axes, applied to any metric pair). */
export interface ParetoComparison {
    axes: ParetoAxisDelta[];
    /** `better` needs a strict improvement and no regression; `worse` carries at least one regression. */
    verdict: 'better' | 'worse' | 'equal';
    improved: ParetoAxisId[];
    regressed: ParetoAxisId[];
    unmeasured: ParetoAxisId[];
}

/**
 * Compare two metric sets with 1487's dominance rules, without a candidate record or a live cohort.
 *
 * Extracted for I623's pre-promotion gate: a lane candidate has eval reports, not run history, so
 * the ratchet must judge "is this better?" by the same definition the live gate uses. One
 * implementation of dominance keeps both gates from drifting.
 */
export function compareParetoMetrics(
    baseline: ParetoMetricSet,
    candidate: ParetoMetricSet,
    options: ParetoOptions = {},
): ParetoComparison {
    const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
    const margin = options.margin ?? DEFAULT_MARGIN;
    const axes = (
        [
            axisDelta(
                'verifiedWithoutCorrectionRate',
                baseline.verifiedWithoutCorrectionRate,
                candidate.verifiedWithoutCorrectionRate,
            ),
            axisDelta('p50WallClockMs', baseline.p50WallClockMs, candidate.p50WallClockMs),
            axisDelta('p50TokenCostUsd', baseline.p50TokenCostUsd, candidate.p50TokenCostUsd),
            axisDelta('agentRunCount', baseline.agentRunCount, candidate.agentRunCount),
        ] as ParetoAxisDelta[]
    ).map((axis) => classifyAxis(axis, tolerance, margin));
    const improved = axes.filter((axis) => axis.status === 'improved').map((axis) => axis.id);
    const regressed = axes.filter((axis) => axis.status === 'regressed').map((axis) => axis.id);
    const unmeasured = axes.filter((axis) => axis.status === 'unmeasured').map((axis) => axis.id);
    const verdict: ParetoComparison['verdict'] =
        regressed.length > 0 ? 'worse' : improved.length > 0 ? 'better' : 'equal';
    return { axes, verdict, improved, regressed, unmeasured };
}

/**
 * Emit the Pareto promotion verdict (1487 R1/R2/R3). The decision is `promote` only when every
 * hard invariant passed, nothing required is missing, no axis regressed beyond tolerance and at
 * least one axis improved beyond the margin — otherwise `delete` with the failing reason named.
 *
 * The `agent.run` projection and its measured citation are kept from the pre-1487 verdict: they
 * still describe the graph change under evaluation and the drift/resolve guards read them.
 */
export function evaluateCandidate(
    candidate: WorkflowCandidate,
    measured: AgentRunMeasurement,
    canonicalAgentRunCount: number,
    nowIso: string,
    evidence: ParetoEvidence,
    options: ParetoOptions = {},
): WorkflowCandidateVerdict {
    const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
    const margin = options.margin ?? DEFAULT_MARGIN;
    const missingEvidence: string[] = [];

    const invariants: ParetoInvariantResult[] = [
        {
            id: 'baseline-cohort',
            status: evidence.baseline.runs > 0 ? 'pass' : 'fail',
            observed: evidence.baseline.runs,
            baseline: null,
            detail:
                evidence.baseline.runs > 0
                    ? `${evidence.baseline.runs} baseline run(s) before the cutover`
                    : 'no baseline runs before the cutover — nothing to compare against',
        },
        {
            id: 'candidate-cohort',
            status: evidence.candidate.runs > 0 ? 'pass' : 'fail',
            observed: evidence.candidate.runs,
            baseline: null,
            detail:
                evidence.candidate.runs > 0
                    ? `${evidence.candidate.runs} candidate run(s) at or after the cutover`
                    : 'no candidate runs after the cutover — the change is unmeasured',
        },
    ];
    if (evidence.baseline.runs === 0) missingEvidence.push('baseline-cohort');
    if (evidence.candidate.runs === 0) missingEvidence.push('candidate-cohort');

    // Verified rate: structurally inapplicable when NEITHER cohort has a task link, missing
    // evidence when exactly one side has none (1487 R7).
    const baselineLinks = evidence.baseline.linkedTasks;
    const candidateLinks = evidence.candidate.linkedTasks;
    if (baselineLinks === 0 && candidateLinks === 0) {
        invariants.push({
            id: 'verified-rate',
            status: 'not-applicable',
            observed: null,
            baseline: null,
            detail: 'neither cohort has a task-linked run — the workflow records no verified outcomes',
        });
    } else if (baselineLinks === 0 || candidateLinks === 0) {
        const absent = baselineLinks === 0 ? 'baseline' : 'candidate';
        invariants.push({
            id: 'verified-rate',
            status: 'fail',
            observed: evidence.candidate.verifiedRate,
            baseline: evidence.baseline.verifiedRate,
            detail: `the ${absent} cohort has no task-linked run, so verifiedRate is unmeasurable on that side`,
        });
        missingEvidence.push(`verified-rate:${absent}-links`);
    } else {
        const baselineRate = evidence.baseline.verifiedRate;
        const candidateRate = evidence.candidate.verifiedRate;
        const passed = baselineRate === null || candidateRate === null ? false : candidateRate >= baselineRate;
        invariants.push({
            id: 'verified-rate',
            status: passed ? 'pass' : 'fail',
            observed: candidateRate,
            baseline: baselineRate,
            detail:
                baselineRate === null || candidateRate === null
                    ? 'a cohort reports a null verifiedRate despite having links'
                    : `verifiedRate ${candidateRate} vs baseline ${baselineRate} (zero-regression)`,
        });
        if (baselineRate === null || candidateRate === null) missingEvidence.push('verified-rate');
    }

    // Holdout: required by an attached report or `requireHoldout`; both sides then required.
    if (!evidence.holdout.required) {
        invariants.push({
            id: 'holdout-pass-rate',
            status: 'not-applicable',
            observed: null,
            baseline: null,
            detail: 'no eval report attached and holdout is not required',
        });
    } else if (evidence.holdout.missing.length > 0) {
        invariants.push({
            id: 'holdout-pass-rate',
            status: 'fail',
            observed: evidence.holdout.candidate,
            baseline: evidence.holdout.baseline,
            detail: evidence.holdout.missing.join('; '),
        });
        missingEvidence.push('holdout-pass-rate');
    } else if (evidence.holdout.candidate === null || evidence.holdout.baseline === null) {
        const absent = evidence.holdout.candidate === null ? 'candidate' : 'baseline';
        invariants.push({
            id: 'holdout-pass-rate',
            status: 'fail',
            observed: evidence.holdout.candidate,
            baseline: evidence.holdout.baseline,
            detail: `the ${absent} eval report carries no holdoutPassRate`,
        });
        missingEvidence.push(`holdout-pass-rate:${absent}`);
    } else {
        const passed = evidence.holdout.candidate >= evidence.holdout.baseline;
        invariants.push({
            id: 'holdout-pass-rate',
            status: passed ? 'pass' : 'fail',
            observed: evidence.holdout.candidate,
            baseline: evidence.holdout.baseline,
            detail: `holdoutPassRate ${evidence.holdout.candidate} vs baseline ${evidence.holdout.baseline} (zero-regression)`,
        });
    }

    // Rule errors: an unvalidated definition is a gap, not a pass.
    if (evidence.ruleErrors === null) {
        invariants.push({
            id: 'rule-errors',
            status: 'fail',
            observed: null,
            baseline: null,
            detail: 'the canonical definition was not validated, so rule errors are unknown',
        });
        missingEvidence.push('rule-errors');
    } else {
        invariants.push({
            id: 'rule-errors',
            status: evidence.ruleErrors === 0 ? 'pass' : 'fail',
            observed: evidence.ruleErrors,
            baseline: 0,
            detail:
                evidence.ruleErrors === 0
                    ? 'the canonical definition validates with zero errors'
                    : `${evidence.ruleErrors} validation error(s) on the canonical definition`,
        });
    }

    const axes = (
        [
            axisDelta(
                'verifiedWithoutCorrectionRate',
                evidence.baseline.verifiedWithoutCorrectionRate,
                evidence.candidate.verifiedWithoutCorrectionRate,
            ),
            axisDelta('p50WallClockMs', evidence.baseline.wallClockMsP50, evidence.candidate.wallClockMsP50),
            axisDelta('p50TokenCostUsd', evidence.baseline.tokenCostUsdP50, evidence.candidate.tokenCostUsdP50),
            axisDelta('agentRunCount', evidence.baseline.agentRunCountMedian, evidence.candidate.agentRunCountMedian),
        ] as ParetoAxisDelta[]
    ).map((axis) => classifyAxis(axis, tolerance, margin));

    const failedInvariant = invariants.find((invariant) => invariant.status === 'fail');
    const regressed = axes.filter((axis) => axis.status === 'regressed');
    const improved = axes.filter((axis) => axis.status === 'improved');
    const uniqueMissing = [...new Set(missingEvidence)];
    const decision: 'promote' | 'delete' =
        failedInvariant === undefined && uniqueMissing.length === 0 && regressed.length === 0 && improved.length > 0
            ? 'promote'
            : 'delete';

    const candidateCount = candidate.delta.agentRunCount;
    const baselineCount = candidate.delta.baselineAgentRunCount ?? canonicalAgentRunCount;
    const measuredCitation =
        measured.agentRunCount.runs === 0
            ? 'no measured real-run history'
            : `${measured.agentRunCount.runs} real run(s), median ${measured.agentRunCount.median ?? 'n/a'} ` +
              `agent.run action(s)/run, median ${measured.agentRunDurationMs.median ?? 'n/a'} ms/run`;
    const cohortCitation =
        `baseline n=${evidence.baseline.runs} (cutover ${resolveCutover(candidate)}), ` +
        `candidate n=${evidence.candidate.runs}`;
    let reason: string;
    if (failedInvariant !== undefined) {
        reason = `invariant ${failedInvariant.id} failed: ${failedInvariant.detail} (${cohortCitation})`;
    } else if (uniqueMissing.length > 0) {
        reason = `missing evidence: ${uniqueMissing.join(', ')} (${cohortCitation})`;
    } else if (regressed.length > 0) {
        reason = `axis regression beyond tolerance: ${regressed.map((axis) => axis.id).join(', ')} (${cohortCitation})`;
    } else if (improved.length === 0) {
        reason = `no axis improved beyond the ${margin} margin — the change is not measurably better (${cohortCitation})`;
    } else {
        reason =
            `candidate projects ${candidateCount} agent.run action(s) against ${baselineCount}; ` +
            `improved ${improved.map((axis) => axis.id).join(', ')}, no axis regressed (${cohortCitation}; ${measuredCitation})`;
    }
    return {
        decision,
        evaluatedAt: nowIso,
        agentRunCount: measured.agentRunCount,
        agentRunDurationMs: measured.agentRunDurationMs,
        candidateAgentRunCount: candidateCount,
        canonicalAgentRunCount,
        reason,
        invariants,
        axes,
        missingEvidence: uniqueMissing,
        cohorts: {
            cutover: resolveCutover(candidate),
            baselineRuns: evidence.baseline.runs,
            candidateRuns: evidence.candidate.runs,
        },
    };
}
