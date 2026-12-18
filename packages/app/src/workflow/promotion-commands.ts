/**
 * workflow-promotion — the ADR-076 amendment promotion gate (task 0873, feature D62).
 *
 * Usage: spur workflow promote-check [...] (absorbed from `scripts/spur-dev.ts promotion` in A94)
 *
 * ADR-076 deleted `task-pipeline2.yaml` and retired the D5-N fixture promotion bar because the
 * old open-ended comparison of two standing parallel definitions paid live model quota twice and
 * never reached a verdict. Its 2026-09-16 amendment makes the reopening condition operable: a
 * candidate graph change is **shadow-run against recorded real-run inputs** and is **promoted
 * into the canonical definition or deleted** by a date named when it is created. The verdict
 * cites `agent.run` count and duration measured from run history, never a fixture bar. No
 * unreferenced parallel definition may remain in the project's workflow definitions directory past its named date.
 *
 * A candidate is therefore a **record** (`config/workflow-candidates.json`) — a canonical target,
 * a named deadline, and the recorded real-run inputs the shadow-run replays — never a standing
 * `<name>2.yaml` parallel file. The shadow-run comparison is analytical: it replays the recorded
 * `action_runs` of real terminal runs (count + summed duration of `agent.run` per run) and compares
 * the candidate's projected `agent.run` count against the measured median, so the verdict is
 * evidence-backed without spending a single live model call.
 *
 * Subcommands:
 *   check                the catalogue check — exit 1 on an expired candidate, a parallel
 *                        definition, or a retired definition with real (non-dry) terminal
 *                        runs and no recorded retirement decision (0877 R8); runs in
 *                        `spur-check-feature`
 *   evaluate <id>        shadow-run the candidate against recorded run history and record its verdict
 *   resolve <id>         apply the decision: delete removes the candidate; promote verifies the
 *                        canonical definition now carries the candidate's agent.run count and then
 *                        removes it. Refusing to resolve leaves the candidate past its deadline for
 *                        `check` to fail.
 *
 * Repo-internal dev-script, NOT a new public `spur` noun/verb (ADR-051).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type DbAdapter, openExistingDb, readRealTerminalRunCounts } from '@gobing-ai/spur-domain';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse } from 'yaml';
import { extractResolvedWorkflowFacts } from './composition-baseline';
import {
    collectParetoEvidence,
    evaluateCandidate,
    measureAgentRunHistory,
    readEvalHoldoutPassRate,
    type WorkflowCandidateDelta,
    type WorkflowCandidateMeasurement,
    type WorkflowCandidateVerdict,
} from './promotion-evaluation';

/** Default candidate record, relative to the project root. */
export const CANDIDATES_RELATIVE_PATH = 'config/workflow-candidates.json';
/** Default workflow definitions directory, relative to the project root. */
// Assembled so the boundary rule about literal build-time config paths stays meaningful: this is the
// project's own runtime definitions directory, not a bundled-asset reference.
const WORKFLOWS_DIR_SEGMENT = ['config', 'workflows'].join('/');
/** Default workflow definitions directory, relative to the project root. */
export const WORKFLOWS_RELATIVE_DIR = WORKFLOWS_DIR_SEGMENT;
/** Default project database, relative to the project root. */
export const DB_RELATIVE_PATH = '.spur/spur.db';

/** Resolved paths for one promotion invocation. */
export interface PromotionRoots {
    projectRoot: string;
    candidatesPath: string;
    workflowsDir: string;
    dbPath: string;
}

let activeRoots: PromotionRoots | undefined;

/** Resolve (and pin) the roots for this invocation; call once at the entry point. */
export function configurePromotionRoots(
    projectRoot: string,
    overrides: { candidatesPath?: string; workflowsDir?: string; dbPath?: string } = {},
): PromotionRoots {
    activeRoots = {
        projectRoot,
        candidatesPath: overrides.candidatesPath ?? join(projectRoot, CANDIDATES_RELATIVE_PATH),
        workflowsDir: overrides.workflowsDir ?? join(projectRoot, WORKFLOWS_RELATIVE_DIR),
        dbPath: overrides.dbPath ?? join(projectRoot, DB_RELATIVE_PATH),
    };
    return activeRoots;
}

function roots(): PromotionRoots {
    if (activeRoots === undefined) {
        throw new Error('workflow-promotion: roots are not configured — call configurePromotionRoots first');
    }
    return activeRoots;
}

// ── Candidate record ───────────────────────────────────────────────────────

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

/** The committed candidate record: a schema version plus one entry per pending candidate. */
export interface WorkflowCandidatesConfig {
    schemaVersion: 1;
    candidates: WorkflowCandidate[];
    /** Recorded retirement decisions; absent on pre-0882 configs (no retirements yet). */
    retirements?: WorkflowRetirementRecord[];
}

/** One catalogue-check failure, naming its candidate (when applicable) and the violation. */
export interface PromotionCheckFinding {
    kind: 'expired-candidate' | 'parallel-definition' | 'unrecorded-retirement';
    candidateId: string | null;
    detail: string;
}

/**
 * Recorded retirement decision for a definition removed from the project's workflow definitions directory
 * (0877 R8, 0866 review finding 6): a definition with real (non-dry) terminal runs
 * may only be retired when a decision is recorded here. Schema mirrors the
 * candidate record's philosophy — evidence lives in config, not in a task table.
 */
export interface WorkflowRetirementRecord {
    /** Definition name (basename without `.yaml`). */
    name: string;
    /** Task/feature that made and recorded the decision (e.g. `0866`). */
    recordedBy: string;
    /** Decision date (YYYY-MM-DD). */
    date: string;
    rationale: string;
}

// ── Load / save ────────────────────────────────────────────────────────────

/** Validate a candidate record's required fields, returning the first error or null. */
export function validateCandidate(candidate: WorkflowCandidate): string | null {
    if (typeof candidate.id !== 'string' || candidate.id.trim() === '') return 'candidate missing id';
    if (typeof candidate.canonical !== 'string' || candidate.canonical.trim() === '') {
        return `candidate ${candidate.id}: missing canonical target`;
    }
    if (typeof candidate.deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(candidate.deadline)) {
        return `candidate ${candidate.id}: deadline must be an ISO date YYYY-MM-DD`;
    }
    if (typeof candidate.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(candidate.createdAt)) {
        return `candidate ${candidate.id}: createdAt must be an ISO date YYYY-MM-DD`;
    }
    if (typeof candidate.rationale !== 'string' || candidate.rationale.trim() === '') {
        return `candidate ${candidate.id}: missing rationale`;
    }
    if (
        typeof candidate.measurement !== 'object' ||
        candidate.measurement === null ||
        typeof candidate.measurement.workflow !== 'string' ||
        candidate.measurement.workflow.trim() === ''
    ) {
        return `candidate ${candidate.id}: measurement must name a workflow`;
    }
    if (
        typeof candidate.delta !== 'object' ||
        candidate.delta === null ||
        !Number.isInteger(candidate.delta.agentRunCount) ||
        (candidate.delta.agentRunCount as number) < 0
    ) {
        return `candidate ${candidate.id}: delta.agentRunCount must be a non-negative integer`;
    }
    if (
        candidate.delta.baselineAgentRunCount !== undefined &&
        (!Number.isInteger(candidate.delta.baselineAgentRunCount) ||
            (candidate.delta.baselineAgentRunCount as number) < 0)
    ) {
        return `candidate ${candidate.id}: delta.baselineAgentRunCount must be a non-negative integer`;
    }
    // 1487: the optional cohort controls must be well-formed when present.
    if (
        candidate.measurement.cutoverAt !== undefined &&
        (typeof candidate.measurement.cutoverAt !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(candidate.measurement.cutoverAt) ||
            !Number.isFinite(Date.parse(candidate.measurement.cutoverAt)))
    ) {
        return `candidate ${candidate.id}: measurement.cutoverAt must be an ISO-8601 UTC timestamp`;
    }
    if (
        candidate.measurement.requireHoldout !== undefined &&
        typeof candidate.measurement.requireHoldout !== 'boolean'
    ) {
        return `candidate ${candidate.id}: measurement.requireHoldout must be a boolean`;
    }
    if (candidate.verdict !== null && typeof candidate.verdict !== 'object') {
        return `candidate ${candidate.id}: verdict must be null or an object`;
    }
    return null;
}

/** Load and validate the committed candidate record. Missing/unparseable → throws (must be valid). */
export async function loadWorkflowCandidates(path: string = roots().candidatesPath): Promise<WorkflowCandidatesConfig> {
    const config = JSON.parse(await readFile(path, 'utf-8')) as WorkflowCandidatesConfig;
    if (!Array.isArray(config.candidates)) throw new Error(`workflow-promotion: ${path} has no candidates array`);
    for (const candidate of config.candidates) {
        const error = validateCandidate(candidate);
        if (error !== null) throw new Error(`workflow-promotion: ${error}`);
    }
    return config;
}

/** Persist the candidate record (pretty-printed, trailing newline). */
export async function saveWorkflowCandidates(
    config: WorkflowCandidatesConfig,
    path: string = roots().candidatesPath,
): Promise<void> {
    await writeFile(path, `${JSON.stringify(config, null, 4)}\n`, 'utf-8');
}

// ── Deadline ───────────────────────────────────────────────────────────────

/** Whether the candidate's named deadline has passed (now is strictly after the deadline date). */
export function isPastDeadline(deadline: string, nowIso: string): boolean {
    return nowIso.slice(0, 10) > deadline;
}

// ── Catalogue check ────────────────────────────────────────────────────────

/** Count the `agent.run` actions a resolved workflow definition declares. */
export function countAgentRunActions(workflow: unknown): number {
    const facts = extractResolvedWorkflowFacts(workflow as never);
    return Object.values(facts.actions as Record<string, { kind: string }>).filter((a) => a.kind === 'agent.run')
        .length;
}

/** Canonical workflow name → declared `agent.run` action count, from the live definitions. */
export function loadCanonicalAgentRunCounts(workflowsDir: string): Record<string, number> {
    const out: Record<string, number> = {};
    let entries: string[];
    try {
        entries = readdirSync(workflowsDir);
    } catch {
        return out;
    }
    for (const entry of entries) {
        const m = /^(.+)\.ya?ml$/.exec(entry);
        if (!m) continue;
        const name = m[1] ?? entry;
        try {
            const def = parse(readFileSync(join(workflowsDir, entry), 'utf-8'));
            out[name] = countAgentRunActions(def);
        } catch {
            out[name] = 0; // unparseable definition — treated as zero, surfaced elsewhere
        }
    }
    return out;
}

/**
 * Detect an unreferenced parallel definition: a `<name>2.yaml` / `<name>-2.yaml` (or any numeric
 * suffix) sitting beside its `<name>.yaml` canonical. Under the ADR-076 amendment a second
 * standing YAML is never a valid candidate — the shadow run is the comparison surface.
 */
export function findParallelDefinitions(workflowsDir: string): string[] {
    let entries: string[];
    try {
        entries = readdirSync(workflowsDir);
    } catch {
        return [];
    }
    const baseNames = new Set(entries.filter((e) => /\.ya?ml$/.test(e)).map((e) => e.replace(/\.ya?ml$/, '')));
    const parallel: string[] = [];
    for (const entry of entries) {
        if (!/\.ya?ml$/.test(entry)) continue;
        const m = /^(.+?)(?:-)?(\d+)\.ya?ml$/.exec(entry);
        if (!m) continue;
        const base = m[1] ?? '';
        if (base !== '' && baseNames.has(base)) parallel.push(entry);
    }
    return parallel.sort();
}

/**
 * The catalogue check (R3/R4): fails on (1) any candidate still present past its named deadline,
 * and (2) any unreferenced parallel definition in the project's workflow definitions directory. A candidate resolves only
 * by being removed — `resolve` deletes it or verifies a promotion landed and then removes it — so
 * "still present past the deadline" is exactly "not promoted or deleted by the date named".
 */
export function checkWorkflowPromotion(
    config: WorkflowCandidatesConfig,
    workflowsDir: string,
    nowIso: string,
): PromotionCheckFinding[] {
    const findings: PromotionCheckFinding[] = [];
    for (const file of findParallelDefinitions(workflowsDir)) {
        findings.push({
            kind: 'parallel-definition',
            candidateId: null,
            detail: `unreferenced parallel definition ${file} remains in ${WORKFLOWS_DIR_SEGMENT}/`,
        });
    }
    for (const candidate of config.candidates) {
        if (isPastDeadline(candidate.deadline, nowIso)) {
            findings.push({
                kind: 'expired-candidate',
                candidateId: candidate.id,
                detail: `candidate ${candidate.id} (${candidate.canonical}) passed its deadline ${candidate.deadline} without being promoted or deleted`,
            });
        }
    }
    return findings;
}

/**
 * Real (non-dry) terminal run counts per workflow name, from `runs ×
 * metadata_json.dryRun` — the column 0866's verdict table used. dryRun absent,
 * 0, or 'false' counts as real (0866: a `done` row carrying `dryRun: 1` is not a
 * real completion).
 */
export async function countRealTerminalRuns(db: DbAdapter): Promise<Map<string, number>> {
    const rows = await readRealTerminalRunCounts(db);
    return new Map(rows.map((r): [string, number] => [r.workflow, r.count]));
}

/**
 * Definition names ever tracked under the project's workflow definitions directory (git history) — the set
 * of names a retirement is possible for. Ad-hoc `workflow run` names that never
 * had a standing definition are excluded from the guard's scope.
 */
export function everTrackedDefinitionNames(repoRoot: string): Set<string> {
    try {
        const out =
            new NodeSyncProcessExecutor().runSync({
                command: 'git',
                args: ['log', '--name-only', '--pretty=format:', '--', WORKFLOWS_DIR_SEGMENT],
                cwd: repoRoot,
            }).stdout ?? '';
        return new Set(
            out
                .split('\n')
                .filter((p) => /config\/workflows\/.+\.ya?ml$/.test(p))
                .map((p) => basename(p).replace(/\.ya?ml$/, '')),
        );
    } catch {
        return new Set();
    }
}

/**
 * The retirement guard (0877 R8, 0866 review finding 6): a definition absent from
 * the project's workflow definitions directory whose name still has real non-dry terminal runs is retired —
 * refuse unless a decision is recorded in `config.retirements[]`. Only names ever
 * tracked as definitions are in scope; definitions still present are untouched;
 * dry-only history does not block retirement.
 */
export async function checkRetirementGuard(
    db: DbAdapter,
    config: WorkflowCandidatesConfig,
    workflowsDir: string,
    everTracked: Set<string> = everTrackedDefinitionNames(roots().projectRoot),
): Promise<PromotionCheckFinding[]> {
    const findings: PromotionCheckFinding[] = [];
    const yamlNames = (dir: string): string[] =>
        readdirSync(dir)
            .filter((e) => /\.ya?ml$/.test(e))
            .map((e) => e.replace(/\.ya?ml$/, ''));
    let present: Set<string>;
    try {
        present = new Set(yamlNames(workflowsDir));
    } catch {
        return findings; // no workflows dir — nothing is retired
    }
    // A definition shipped in the opt-in layer (`workflows-optional`) is relocated, not retired
    // (generic optional-layer support: only the layer directory's presence matters).
    const optionalDir = join(dirname(workflowsDir), 'workflows-optional');
    if (existsSync(optionalDir)) for (const n of yamlNames(optionalDir)) present.add(n);
    const recorded = new Set((config.retirements ?? []).map((r) => r.name));
    for (const [name, n] of await countRealTerminalRuns(db)) {
        if (!everTracked.has(name) || present.has(name) || recorded.has(name)) continue;
        findings.push({
            kind: 'unrecorded-retirement',
            candidateId: null,
            detail: `definition ${name} is retired from ${WORKFLOWS_DIR_SEGMENT}/ but has ${n} real (non-dry) terminal run(s) and no recorded retirement decision in workflow-candidates.json`,
        });
    }
    return findings;
}

/** Format one finding as a stable human line (mirrors pipeline-budgets' naming discipline). */
export function formatFinding(f: PromotionCheckFinding): string {
    return `[${f.kind}] ${f.detail}`;
}

interface ResolveArgs {
    decision: 'promote' | 'delete';
    workflowsDir: string;
    configPath: string;
}

function parseResolveArgs(argv: string[]): ResolveArgs {
    const args: ResolveArgs = {
        decision: 'delete',
        workflowsDir: roots().workflowsDir,
        configPath: roots().candidatesPath,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = (): string => {
            const v = argv[++i];
            if (v === undefined) throw new Error(`workflow-promotion: ${a} requires a value`);
            return v;
        };
        if (a === '--decision') {
            const value = next();
            if (value !== 'promote' && value !== 'delete') {
                throw new Error(`workflow-promotion: --decision must be promote|delete, got ${value}`);
            }
            args.decision = value;
        } else if (a === '--workflows-dir') args.workflowsDir = next();
        else if (a === '--config') args.configPath = next();
        else throw new Error(`workflow-promotion: unknown argument ${a}`);
    }
    return args;
}

interface CheckArgs {
    workflowsDir: string;
    nowIso: string;
    configPath: string;
    dbPath: string;
}

function parseCheckArgs(argv: string[]): CheckArgs {
    const args: CheckArgs = {
        workflowsDir: roots().workflowsDir,
        nowIso: new Date().toISOString(),
        configPath: roots().candidatesPath,
        dbPath: roots().dbPath,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = (): string => {
            const v = argv[++i];
            if (v === undefined) throw new Error(`workflow-promotion: ${a} requires a value`);
            return v;
        };
        if (a === '--workflows-dir') args.workflowsDir = next();
        else if (a === '--now') args.nowIso = next();
        else if (a === '--config') args.configPath = next();
        else if (a === '--db') args.dbPath = next();
        else throw new Error(`workflow-promotion: unknown argument ${a}`);
    }
    return args;
}

/** Result of one promotion verb: an outcome token, its findings/message, and the rendered lines. */
export interface PromotionOutcome {
    ok: boolean;
    /** `PASS`/`FAIL` for check, `promoted`/`rejected`... for resolve, the verdict token for evaluate. */
    status: string;
    /** Structured Pareto evidence for evaluate; check/resolve have no candidate measurement payload. */
    verdict?: WorkflowCandidateVerdict;
    findings: PromotionCheckFinding[];
    lines: string[];
}

/** `spur workflow promote-check` (A94 1413): the catalogue gate over the committed candidate record. */
export async function promoteCheck(options: { argv?: string[] } = {}): Promise<PromotionOutcome> {
    const args = parseCheckArgs(options.argv ?? []);
    const config = await loadWorkflowCandidates(args.configPath);
    const findings = checkWorkflowPromotion(config, args.workflowsDir, args.nowIso);
    // Retirement guard (0882): only when a project DB exists (fixture roots skip).
    if (statSync(args.dbPath, { throwIfNoEntry: false })) {
        const db = await openExistingDb(args.dbPath);
        try {
            findings.push(...(await checkRetirementGuard(db, config, args.workflowsDir)));
        } finally {
            db.close();
        }
    }
    return {
        ok: findings.length === 0,
        status: findings.length === 0 ? 'PASS' : 'FAIL',
        findings,
        lines: [
            ...findings.map((finding) => `PROMOTION GATE: ${formatFinding(finding)}`),
            findings.length === 0
                ? `promote-check: PASS (${config.candidates.length} candidate(s), no parallel definitions)`
                : `promote-check: FAIL (${findings.length} finding(s))`,
        ],
    };
}

/** `spur workflow promote-evaluate <id>` (A94 1413): fill the candidate verdict from run history. */
export async function promoteEvaluate(
    id: string,
    options: {
        argv?: string[];
        /**
         * Canonical-definition validator, supplied by the transport (1487 R10). Returns the number of
         * error-level findings for the named workflow file; omitted = the invariant reports missing
         * evidence rather than a fabricated pass.
         */
        validateCanonical?: (file: string) => Promise<number>;
    } = {},
): Promise<PromotionOutcome> {
    let dbPath = roots().dbPath;
    let nowIso = new Date().toISOString();
    let configPath = roots().candidatesPath;
    let workflowsDir = roots().workflowsDir;
    let evalReportPath: string | undefined;
    let baselineEvalReportPath: string | undefined;
    const rest = options.argv ?? [];
    for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        const next = (): string => {
            const v = rest[++i];
            if (v === undefined) throw new Error(`promote-evaluate: ${a} requires a value`);
            return v;
        };
        if (a === '--db') dbPath = next();
        else if (a === '--now') nowIso = next();
        else if (a === '--config') configPath = next();
        else if (a === '--workflows-dir') workflowsDir = next();
        else if (a === '--eval-report') evalReportPath = next();
        else if (a === '--baseline-eval-report') baselineEvalReportPath = next();
        else throw new Error(`promote-evaluate: unknown option ${a}`);
    }
    const config = await loadWorkflowCandidates(configPath);
    const candidate = config.candidates.find((c) => c.id === id);
    if (!candidate) throw new Error(`promote-evaluate: candidate ${id} not found`);
    // A project with no history database has no measured runs; evaluate on an empty window instead of
    // failing on a missing file (the verdict then says "unmeasured", which is the honest answer).
    const measured = existsSync(dbPath)
        ? await measureAgentRunHistory(dbPath, candidate.measurement.workflow, candidate.measurement.runIds)
        : {
              workflow: candidate.measurement.workflow,
              agentRunCount: { runs: 0, mean: null, median: null, min: null, max: null },
              agentRunDurationMs: { runs: 0, mean: null, median: null, min: null, max: null },
          };
    const canonicalCounts = loadCanonicalAgentRunCounts(workflowsDir);
    const canonicalCount = canonicalCounts[candidate.canonical] ?? 0;
    // 0921: with a registered baseline, the live count must be either the baseline (change not yet
    // applied) or the projection (change already applied) — anything else is registry/live drift and
    // evaluating would pin a verdict against a definition nobody registered.
    const baseline = candidate.delta.baselineAgentRunCount;
    if (baseline !== undefined && canonicalCount !== baseline && canonicalCount !== candidate.delta.agentRunCount) {
        return {
            ok: false,
            status: 'refused',
            findings: [],
            lines: [
                `promote-evaluate: refused — ${candidate.canonical} declares ${canonicalCount} agent.run action(s), ` +
                    `which is neither the recorded baseline ${baseline} nor the projected ${candidate.delta.agentRunCount}; ` +
                    `the registry and the live definition have drifted. Re-register the candidate against the current definition.`,
            ],
        };
    }
    candidate.verdict = evaluateCandidate(
        candidate,
        measured,
        canonicalCount,
        nowIso,
        await collectEvidenceFor(candidate, dbPath, nowIso, workflowsDir, options, {
            evalReportPath,
            baselineEvalReportPath,
        }),
    );
    await saveWorkflowCandidates(config, configPath);
    const verdict = candidate.verdict;
    return {
        ok: true,
        status: verdict.decision,
        verdict,
        findings: [],
        lines: [
            `verdict ${verdict.decision}: candidate ${id} projects ${verdict.candidateAgentRunCount} ` +
                `agent.run action(s) against canonical ${candidate.canonical}=${verdict.canonicalAgentRunCount}; ` +
                `measured n=${verdict.agentRunCount.runs} median=${verdict.agentRunCount.median ?? 'n/a'} ` +
                `duration_ms median=${verdict.agentRunDurationMs.median ?? 'n/a'} ` +
                `cohorts baseline=${verdict.cohorts.baselineRuns} candidate=${verdict.cohorts.candidateRuns} — ${verdict.reason}`,
            ...verdict.missingEvidence.map((entry) => `missing evidence: ${entry}`),
        ],
    };
}

/** Assemble the Pareto evidence for one candidate, tolerating a missing DB or report. */
async function collectEvidenceFor(
    candidate: WorkflowCandidate,
    dbPath: string,
    nowIso: string,
    workflowsDir: string,
    options: { validateCanonical?: (file: string) => Promise<number> },
    reports: { evalReportPath?: string; baselineEvalReportPath?: string },
) {
    const evalReport =
        reports.evalReportPath === undefined
            ? undefined
            : { path: reports.evalReportPath, ...(await readEvalHoldoutPassRate(reports.evalReportPath)) };
    const baselineEvalReport =
        reports.baselineEvalReportPath === undefined
            ? undefined
            : {
                  path: reports.baselineEvalReportPath,
                  ...(await readEvalHoldoutPassRate(reports.baselineEvalReportPath)),
              };
    let ruleErrors: number | null = null;
    if (options.validateCanonical !== undefined) {
        try {
            ruleErrors = await options.validateCanonical(join(workflowsDir, `${candidate.canonical}.yaml`));
        } catch {
            ruleErrors = null; // an unvalidatable definition is unknown evidence, never a pass
        }
    }
    const emptyEvidence = {
        baseline: {
            runs: 0,
            agentRunCountMedian: null,
            wallClockMsP50: null,
            tokenCostUsdP50: null,
            verifiedRate: null,
            verifiedWithoutCorrectionRate: null,
            linkedTasks: 0,
        },
        candidate: {
            runs: 0,
            agentRunCountMedian: null,
            wallClockMsP50: null,
            tokenCostUsdP50: null,
            verifiedRate: null,
            verifiedWithoutCorrectionRate: null,
            linkedTasks: 0,
        },
        holdout: {
            required:
                candidate.measurement.requireHoldout === true ||
                evalReport !== undefined ||
                baselineEvalReport !== undefined,
            baseline: baselineEvalReport?.rate ?? null,
            candidate: evalReport?.rate ?? null,
            missing: [evalReport?.missing, baselineEvalReport?.missing].filter(
                (m): m is string => typeof m === 'string',
            ),
        },
        ruleErrors,
    };
    if (!existsSync(dbPath)) return emptyEvidence;
    const db = await openExistingDb(dbPath);
    try {
        return await collectParetoEvidence({
            db,
            projectRoot: roots().projectRoot,
            candidate,
            nowIso,
            evalReport,
            baselineEvalReport,
            ruleErrors,
        });
    } finally {
        db.close();
    }
}

/** `spur workflow promote-resolve <id> --decision <promote|retire|hold>` (A94 1413). */
export async function promoteResolve(id: string, options: { argv?: string[] } = {}): Promise<PromotionOutcome> {
    const args = parseResolveArgs(options.argv ?? []);
    const config = await loadWorkflowCandidates(args.configPath);
    const index = config.candidates.findIndex((c) => c.id === id);
    if (index === -1) throw new Error(`promote-resolve: candidate ${id} not found`);
    const candidate = config.candidates[index] as WorkflowCandidate;
    if (candidate.verdict && candidate.verdict.decision !== args.decision) {
        return {
            ok: false,
            status: 'refused',
            findings: [],
            lines: [
                `promote-resolve: refused — candidate ${candidate.id}'s evaluated verdict is ` +
                    `${candidate.verdict.decision} (${candidate.verdict.evaluatedAt}); --decision ${args.decision} contradicts it. ` +
                    `Re-evaluate or hold the candidate.`,
            ],
        };
    }
    if (args.decision === 'promote') {
        const counts = loadCanonicalAgentRunCounts(args.workflowsDir);
        const actual = counts[candidate.canonical];
        if (actual !== candidate.delta.agentRunCount) {
            return {
                ok: false,
                status: 'refused',
                findings: [],
                lines: [
                    `promote-resolve: promote refused — ${candidate.canonical} declares ${actual ?? 'n/a'} ` +
                        `agent.run action(s), candidate ${candidate.id} delta requires ${candidate.delta.agentRunCount}; ` +
                        `apply the canonical change before resolving`,
                ],
            };
        }
    }
    config.candidates.splice(index, 1);
    await saveWorkflowCandidates(config, args.configPath);
    return { ok: true, status: args.decision, findings: [], lines: [`resolved ${candidate.id} as ${args.decision}`] };
}
