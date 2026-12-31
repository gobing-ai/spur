import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { type AgentConfig, getEnvVars } from '@gobing-ai/spur-config';
import type { DbAdapter, EngineeringFailureCluster } from '@gobing-ai/spur-domain';
import {
    type ArtifactSelector,
    type ArtifactWarning,
    type AttributionScope,
    assertArtifactVersion,
    buildWatermarkFilter,
    bySession,
    byTool,
    type CoverageEntry,
    cacheWasteAggregate,
    collectFailureClusters,
    computeDerived,
    countCheckpointsBySource,
    countToolCallsSince,
    type DatabaseMaintenanceOptions,
    type DatabaseMaintenanceResult,
    type DriftRow,
    dataWindow,
    derivedWarnings,
    deriveMissingAssistantDurations,
    drift,
    emptyAttributionSummary,
    type ForensicTotals,
    HISTORY_ARTIFACT_SCHEMA_VERSION,
    type HistoryArtifact,
    type HistoryResetResult,
    historyBoardDailyLoopFindings,
    historyBoardDailyToolTotals,
    historyHealthSchemaPresent,
    type LadderEntry,
    listAttributionSessions,
    loops,
    type MessageAccountingRow,
    type MessageRollupRow,
    maintainDatabase,
    materializeWatermarkExclude,
    messageAccounting,
    messageRollup,
    narrowArtifact,
    openExistingDb,
    pairingSummary,
    protocolUsageSummary,
    type RetentionResult,
    RunSessionDao,
    renderMarkdown,
    resetHistoryTables,
    resolveReportMode,
    runRetention,
    type SessionState,
    type SourceSummaryRow,
    selectionPopulation,
    selectorDigest,
    sessionMatchLookup,
    sessionSpans,
    sessionToolDurations,
    sessionWatermarks,
    sourceSummary,
    stepSupport,
    surfaceUsageSummary,
    type TaskAttributionSummary,
    type ToolRollupRow,
    todoToolCalls,
    toolRollup,
    topCacheWasteSteps,
    topStepsByDuration,
    topStepsByTokens,
    trimMetaContent,
} from '@gobing-ai/spur-domain';
import {
    type CapabilityOrigin,
    getSourceDefinition,
    type ImportIssue,
    type ImportMode,
    type ImportResult,
    type LlmJsonlSource,
    runJsonlImport,
    runOpenCodeImport,
} from '@gobing-ai/ts-llm-jsonl-importer';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';
import type { TimeoutPolicyMs } from './execution-policy';
import { getExecutorTier } from './executor-tier';
import { refreshHistoryRollups } from './history-analysis-service';
import { runStoragePaths } from './run-storage';
import { findPluginsSpCommandsDir } from './slash-commands-service';
import { attributeSessions } from './task-attribution';
import { deriveVerifiedOutcome } from './verified-outcome';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type { DatabaseMaintenanceOptions, DatabaseMaintenanceResult } from '@gobing-ai/spur-domain';

/**
 * Pre-start scope estimate for one source's resolved import inputs (task 1144 R1):
 * the ≈ jsonl file count and their summed byte size. Labelled approximate
 * because the importer applies its own discovery filters on top of the walk.
 */
export interface ImportScopeEstimate {
    files: number;
    bytes: number;
}

/**
 * Result of a history import operation — the importer result extended additively
 * with the bounded task-attribution outcome (task 0722 R6). `attribution` is null
 * when the pass was skipped (no task locator in the service context); it is
 * present (with preview counts) in dry-run mode too. `attributionError` is set
 * only when the attribution pass failed — reported per source, never a failed import.
 */
export type HistoryImportResult = ImportResult & {
    attribution?: TaskAttributionSummary | null;
    attributionError?: string;
    /**
     * Scope of the inputs this source was about to import, resolved before the importer
     * ran (task 1144 R1, additive). Absent when the attempt failed before returning.
     */
    scope?: ImportScopeEstimate;
};

/** Result of a history analyze operation — the versioned JSON artifact (0464 R2). */
export type HistoryAnalyzeResult = HistoryArtifact;

/** Per-source import error samples used to populate `coverage[]` (R6-bounded by the writer). */
export interface CoverageErrorsInput {
    [source: string]: { parseErrors: string[]; validationErrors: string[] };
}

/** Options for {@link HistoryService.analyze}. */
export interface AnalyzeOptions {
    /** Leaderboard depth for `byTool` / `bySession` (default 20). Not part of the selector digest. */
    top?: number;
    /** Spur CLI version stamped into the artifact. */
    spurVersion?: string;
    /** Custom artifact path (`--out`); sidecar derived beside it. */
    out?: string;
    /** Project root used for the default `.spur/reports/history/<date>/` path. */
    cwd?: string;
    /** Optional per-source import error samples merged into `coverage[]`. */
    coverageErrors?: CoverageErrorsInput;
    /**
     * Import-time per-source coverage entries (task 0470). When provided, these are the
     * authoritative base; SQL `sourceSummary` enriches only `'ok'` entries with accurate
     * message/tool/unknown counts and `lastImportedAt`. `'empty'` / `'failed'` entries
     * keep their import-time data untouched.
     */
    importCoverage?: readonly CoverageEntry[];
    /** Advisory warnings merged from the import layer (e.g. failed sources, was-non-empty). */
    extraWarnings?: HistoryArtifact['warnings'];
    /** Skip the post-analyze rollup refresh when the caller already refreshed rollups in this run. */
    skipRollupRefresh?: boolean;
}

/** Result of {@link HistoryService.importAll} — the fan-out outcome (task 0470). */
export interface FanOutResult {
    /** One {@link CoverageEntry} per attempted source, in `SOURCES` order. */
    entries: CoverageEntry[];
    /**
     * Aggregate task↔session attribution counters across the fan-out (task 0722 R6).
     * Zeros when no source produced evidence; dry-run previews what would be created.
     */
    attribution: TaskAttributionSummary;
    /** `0` all ok/empty, `1` all failed, `2` mixed. */
    exitCode: 0 | 1 | 2;
    /** Per-source warnings: failed sources carry `source-failed`; was-non-empty carry `source-was-nonempty`. */
    warnings: ArtifactWarning[];
    /**
     * Rollup-refresh outcome (task 0806 R2, additive): measured duration and failure
     * surface for the post-import rollup pass. Absent on dry-run or explicit skip.
     */
    rollupRefresh?: { status: 'ok' | 'failed'; durationMs: number; error?: string };
}

/** Options for {@link HistoryService.importAll}. */
export interface ImportAllOptions {
    /** Sources to attempt; defaults to all ten. A single source is the n=1 case of the same contract. */
    sources?: readonly string[];
    /** Import mode (defaults to `incremental` for fan-out, `force-file` when `file` is given). */
    mode?: string;
    /** Import one JSONL file instead of scanning a root (single-source only). */
    file?: string;
    /** History root override (testing). */
    root?: string;
    /** Scan without persisting. */
    dryRun?: boolean;
    /**
     * Per-source execution policy: a finite deadline in ms, or `null` for explicit
     * unlimited (task 0813 R2 — no hidden timer is armed). Default
     * {@link DEFAULT_SOURCE_TIMEOUT_MS}.
     */
    sourceTimeout?: TimeoutPolicyMs;
    /** Skip incremental rollup refresh at the end of import (testing / batch callers). */
    skipRollupRefresh?: boolean;
    /**
     * Pre-start scope sink (task 1144 R1): receives one rendered line per source before
     * that source's import starts. The CLI routes it to stderr, so `--json` stdout stays
     * pure JSON and the line precedes any import progress.
     */
    onScope?: (line: string) => void;
}

/** Options for {@link HistoryService.daily}. */
export interface DailyOptions {
    /** Import mode for the refresh fan-out; manual board refreshes may request full reconciliation. */
    importMode?: 'full' | 'incremental';
    /** Inclusive lower bound on message timestamp for the analyze step only (never the import). */
    since?: string;
    /** Inclusive upper bound on message timestamp for the analyze step only. */
    until?: string;
    /**
     * Per-source import execution policy: a finite deadline in ms, or `null` for
     * explicit unlimited (task 0813 R2). Default {@link DEFAULT_SOURCE_TIMEOUT_MS}.
     */
    sourceTimeout?: TimeoutPolicyMs;
    /** Spur CLI version stamped into the artifact. */
    spurVersion?: string;
    /** Project root. */
    cwd?: string;
    /** Emit the daily result as JSON. */
    json?: boolean;
    /** Sources filter (testing override; default: all). */
    sources?: readonly string[];
    /** History root override (testing). */
    root?: string;
    /**
     * Report mode pass-through (0555 R4): when set, a `.md` sidecar of the artifact rendered
     * in this mode is written next to it. Validated up front so an unknown mode fails before
     * the import fan-out runs. Absent → no sidecar; daily's composition is otherwise untouched.
     */
    mode?: string;
}

/**
 * Honest refresh coverage (task 0550, R3/R4): which sources were refreshed, which were
 * skipped as unsupported, and the data window covered. Carried on the refresh result so a
 * reader never mistakes a refresh for full capture of every source.
 */
export interface RefreshCoverage {
    /** Full-fidelity sources this refresh imported (non-failed fan-out entries). */
    refreshed: string[];
    /** Sources without full-fidelity support, skipped by operator ruling (feature E1 § Out of scope). */
    skipped: string[];
    /** MIN/MAX message `ts` the analyze covered (recency without touching the DB). */
    window: { since: string | null; until: string | null };
}

/** Result of {@link HistoryService.daily}. */
export interface DailyResult {
    /** The fan-out import outcome. */
    fanOut: FanOutResult;
    /** The written analyze artifact. */
    artifact: HistoryArtifact;
    /** Pruned report directory names (`YYYY-MM-DD`), oldest first. */
    pruned: string[];
    /**
     * Data-plane retention outcome (task 0622 R8): rows and backup files reclaimed by
     * the pass that ran beside the report prune. Always present — zero counts mean
     * nothing was past its window (or the store was unavailable, best-effort).
     */
    retained: RetentionResult;
    /**
     * Honest coverage report (task 0550, R3/R4): refreshed + skipped sources and the
     * covered window. Always present — a refresh reports its coverage, never bare success.
     */
    coverage: RefreshCoverage;
    /** Path of the mode-rendered `.md` sidecar (present only when `mode` was passed, 0555 R4). */
    reportPath?: string;
}

/** One execution-loop finding read from the history rollups for the daily report (task 1178 R3). */
export interface HistoryHealthLoopFinding {
    toolName: string;
    /** Digest of the repeated call's arguments, for grouping (never the raw args). */
    argsDigest: string;
    repeats: number;
    sessionId: string;
    firstSeq: number;
    lastSeq: number;
    startedAt: string | null;
}

/**
 * The day's measured history health (task 1178 R3). An empty table produces this with
 * zeros — a genuine measured zero — whereas a missing database or required table yields
 * `null` (`unavailable`); the caller must never collapse the two.
 */
export interface HistoryHealthReading {
    toolCalls: number;
    toolErrors: number;
    errorRatePct: number;
    loops: HistoryHealthLoopFinding[];
}

/** Explicit inputs for the daily history-health read: one calendar day and its database. */
export interface ReadHistoryHealthInput {
    /** Local calendar day (`YYYY-MM-DD`); matches rollup timestamps by prefix. */
    date: string;
    /** Already-open project database handle. */
    db: DbAdapter;
}

/**
 * First `@gobing-ai/ts-llm-jsonl-importer` release that retains `history_tool_call.args_raw`
 * on pi imports (ts-libs commit 96762d5). Every full pi import below this version silently
 * reduces todo-tool calls to their first line, destroying bash-command evidence (0726 R1).
 */
export const MIN_SAFE_PI_BASH_IMPORTER_VERSION = '0.4.49';

/**
 * Parses a strict `MAJOR.MINOR.PATCH` triple.
 *
 * Returns `null` for unknown, malformed, and prerelease versions — every non-triple is
 * unsafe by definition, because prerelease builds of the fixed commit cannot be trusted
 * as a floor without a published release boundary (0726 R1).
 */
export function parseImporterVersion(version: string | undefined): [number, number, number] | null {
    if (version === undefined) {
        return null;
    }
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
    if (match === null) {
        return null;
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Numeric lexicographic comparison of parsed semver triples. */
function compareVersionTriples(a: [number, number, number], b: [number, number, number]): number {
    for (let i = 0; i < 3; i++) {
        const ai = a[i] as number;
        const bi = b[i] as number;
        if (ai !== bi) {
            return ai < bi ? -1 : 1;
        }
    }
    return 0;
}

/**
 * Thrown before any database access when a full pi history import would run a
 * known-destructive importer (0726 R1). Carries the structured `unsafe-history-importer`
 * error code for CLI output.
 */
export class UnsafeHistoryImporterError extends Error {
    readonly code = 'unsafe-history-importer' as const;

    constructor(
        message: string,
        readonly installedVersion: string,
        readonly minSafeVersion: string = MIN_SAFE_PI_BASH_IMPORTER_VERSION,
    ) {
        super(message);
        this.name = 'UnsafeHistoryImporterError';
    }
}

/**
 * Shared provenance assertion for pi bash-command preservation (0726 R1).
 *
 * Rejects non-dry-run **full** imports that include the `pi` source unless the injected
 * `importerVersion` parses as a semver triple at or above
 * {@link MIN_SAFE_PI_BASH_IMPORTER_VERSION}. Unknown, malformed, and prerelease versions
 * are unsafe. Callers must invoke this before the first `getDb()` so a rejected import
 * never opens the database.
 */
export function assertPiImporterSafe(input: {
    importerVersion: string | undefined;
    mode: string;
    dryRun: boolean;
    sources: readonly string[];
}): void {
    if (input.dryRun || input.mode !== 'full' || !input.sources.includes('pi')) {
        return;
    }
    const minSafe = parseImporterVersion(MIN_SAFE_PI_BASH_IMPORTER_VERSION);
    const installed = parseImporterVersion(input.importerVersion);
    if (minSafe !== null && installed !== null && compareVersionTriples(installed, minSafe) >= 0) {
        return;
    }
    throw new UnsafeHistoryImporterError(
        `refusing full pi history import — installed @gobing-ai/ts-llm-jsonl-importer version ` +
            `${input.importerVersion ?? 'unknown'} destroys history_tool_call.args_raw on pi imports ` +
            `(todo-tool arguments collapse to their first line; bash commands are lost). ` +
            `Minimum safe version: ${MIN_SAFE_PI_BASH_IMPORTER_VERSION}. ` +
            `Remedy: upgrade or relink @gobing-ai/ts-libs to a release containing ts-libs commit 96762d5, ` +
            `or preview the import with --dry-run.`,
        input.importerVersion ?? 'unknown',
    );
}

/** Context injected into HistoryService. */
export interface HistoryServiceContext {
    /**
     * Resolved `@gobing-ai/ts-llm-jsonl-importer` version provenance (0726 R1). The CLI
     * resolves this before service construction; unknown/malformed versions fail the
     * full-pi-import guard closed.
     */
    importerVersion?: string;
    /**
     * Operator-declared capability origins (E93 task 1029). Forwarded to
     * `runJsonlImport`, which validates them before any write and threads them into
     * skill-call classification; omitting them keeps classification source-native
     * only (design history-capability-detection §8.4: Spur never synthesizes origins).
     */
    capabilityOrigins?: readonly CapabilityOrigin[];
    getDb(): Promise<DbAdapter>;
    /** Override OpenCode's SQLite path for hermetic composition/tests. */
    openCodeSourceDatabase?: string;
    /**
     * Validated `agent` config block from the project config (feature J8 R2).
     * When present, analyze embeds its executor ladder as `ladderSnapshot`;
     * absent (no `agent.executors`), the ladder is an empty array.
     */
    agentConfig?: AgentConfig;
    /**
     * Home dir for default session roots (0624 R5). Defaults to the real
     * `homedir()`; tests inject an empty temp dir so augmented discovery stays
     * hermetic.
     */
    historyHome?: string;
    /** Working dir whose `.spur/run/<run-id>/agent-sessions/` augment import discovery (0624 R5). */
    cwd?: string;
    /**
     * Task-corpus locator for the verified-outcome fold (0712). When present,
     * `analyze` embeds the additive `verifiedOutcome` block; absent, the block
     * is omitted (consumers treat absence as unknown).
     */
    taskLocator?: { findByWbs(wbs: string): Promise<{ filePath: string } | null> };
    /** Filesystem for verdict/task-file reads feeding the verified-outcome fold (0712). */
    fs?: FileSystem;
}

// ---------------------------------------------------------------------------
// Private constants
// ---------------------------------------------------------------------------

const SOURCES: readonly LlmJsonlSource[] = [
    'pi',
    'claude',
    'codex',
    'gemini',
    'opencode',
    'antigravity',
    'openclaw',
    'omp',
    'grok',
    'agy',
    // dsh (feature E11 R1): the importer ships the source, so this is the enrolment that makes
    // `spur history import` read ~/.dsh/sessions at all.
    'deepseek',
];

/**
 * Sources with full-fidelity import support (feature E1 § In). The coverage report
 * (task 0550 R3) enumerates these as refreshed and the unsupported set as skipped.
 */
const FULL_FIDELITY_SOURCES: readonly string[] = ['claude', 'codex', 'pi', 'omp', 'agy', 'grok', 'deepseek'];

/**
 * Sources deferred from full-fidelity import — operator ruling 2026-08-06 (feature E1
 * § Out of scope). Named in the coverage report so a refresh never reads as if it
 * captured every source. Keys must match {@link SOURCES}; a source that still imports
 * records (gemini, opencode) keeps its import-derived status — deferral is a label,
 * never a gate (task 0624 R4).
 */
const DEFERRED_SOURCES: readonly string[] = ['gemini', 'opencode', 'antigravity', 'openclaw', 'hermes'];

const SOURCE_DEFAULT_ROOT_OVERRIDES: Partial<Record<LlmJsonlSource, readonly string[]>> = {
    // Upstream ts-llm-jsonl-importer@0.8.4 scans all of ~/.openclaw, picking up
    // non-session audit logs like ~/.openclaw/logs/config-audit.jsonl and degrading
    // the fan-out to exit code 2. OpenClaw stores agent transcripts under ~/.openclaw/agents/.
    openclaw: ['.openclaw/agents'],
};

/**
 * Build the honest coverage report (task 0550 R3/R4) from the import fan-out and the
 * analyze selector. `refreshed` = full-fidelity sources whose fan-out entry did not
 * fail; `skipped` = the unsupported set; `window` = the MIN/MAX message `ts` the
 * analyze covered (recency without touching the DB).
 */
/**
 * Caller-side finite-deadline race for one source import (task 0806 R2, task 0813 R2).
 * Resolves `'timeout'` when the import is still running at `timeoutMs` — the losing
 * import promise stays subscribed, so a post-timeout rejection is observed and cannot
 * escape as an unhandled rejection — resolves `'completed'` when the import settles
 * first, and rethrows non-timeout rejections unchanged.
 *
 * The deadline is the native primitive (`AbortSignal.timeout`, 0815 residual 1): one
 * abort source, no hand-rolled controller + `setTimeout` pair, so there is no
 * double-kill window between timer fire and abort dispatch and no timer to leak or
 * clear. Note (unchanged semantics): the race still cannot truly cancel an in-flight
 * import — the importer owns real cancellation when it grows a native deadline.
 */
async function raceSourceImport(
    importPromise: Promise<HistoryImportResult>,
    source: string,
    timeoutMs: number,
): Promise<'timeout' | 'completed'> {
    const signal = AbortSignal.timeout(timeoutMs);
    const deadline = new Promise<never>((_, reject) => {
        signal.addEventListener(
            'abort',
            () => reject(new Error(`source '${source}' exceeded ${timeoutMs}ms timeout`, { cause: signal.reason })),
            { once: true },
        );
    });
    try {
        await Promise.race([importPromise, deadline]);
        return 'completed';
    } catch (e) {
        if (signal.aborted) return 'timeout';
        throw e;
    }
}

async function buildRefreshCoverage(
    db: DbAdapter,
    selector: ArtifactSelector,
    fanOut: FanOutResult,
): Promise<RefreshCoverage> {
    const statusBySource = new Map(fanOut.entries.map((e) => [e.source, e.status]));
    const refreshed = FULL_FIDELITY_SOURCES.filter((s) => statusBySource.has(s) && statusBySource.get(s) !== 'failed');
    const { since, until } = await dataWindow(db, selector);
    return { refreshed, skipped: [...DEFERRED_SOURCES], window: { since, until } };
}
const MODES: readonly ImportMode[] = ['full', 'incremental', 'force-file'];
const MAX_ERROR_SAMPLES = 20;
/**
 * Per-source import deadline default (10 minutes, task 0470 R5). Spur's application
 * default (task 0813 R3) — an explicit `null` policy overrides it, and it is never
 * silently restored for a scope that resolved to unlimited.
 */
export const DEFAULT_SOURCE_TIMEOUT_MS = 600_000;

/** Max derived assistant duration; mirrors DERIVED_DURATION_CEILING_MS upstream (0702 R2). */
export const DERIVED_DURATION_CEILING_MS = 30 * 60 * 1000;
/**
 * Task 0803 R3: after this many CONSECUTIVE busy-classified source failures, `importAll`
 * aborts the remaining sources and throws instead of letting each one burn its own
 * 30s `busy_timeout` against a locked writer — the daily path fails fast and the
 * next refresh tick is the natural retry.
 */
const HISTORY_BUSY_ABORT_THRESHOLD = 2;
/** Matches the per-source failure detail of a SQLite write-lock timeout (task 0803 R3). */
const HISTORY_BUSY_ERROR_PATTERN = /database is locked|SQLITE_BUSY/i;
/** Report retention window for the daily prune (task 0470 R6). */
const REPORT_RETENTION_DAYS = 90;

/**
 * R5 (task 0624): run-dispatched agent sessions are written under
 * `<cwd>/.spur/run/<runId>/agent-sessions/<agent>/` (agent dir = source or
 * `<source>-<flavor>` or a workflow role such as `coder`), never to the agent's live session root — so default
 * discovery never sees them and even exact run→session mappings joined zero
 * imported messages. Augment the registry defaults (resolved home-relative,
 * matching the importer's own default-root semantics) with the run session
 * dirs. One discovery set, so full-mode reconciliation cannot retire
 * run-session rows on a later full import. Explicit `--file`/`--root` skip
 * this entirely (the caller directed the scan).
 */
interface RunSessionScanCache {
    sourcesByRun: Map<string, Set<string>>;
    /** Pre-scanned `(runId, agent, realpath)` triples across durable + scratch run dirs. */
    agentDirs: Array<{ runId: string; agent: string; root: string }>;
}

/**
 * Scan `.spur/memory/runs/<id>/agent-sessions/` and `.spur/run/<id>/agent-sessions/` ONCE
 * (skipping flat files via `withFileTypes: true` so large `.spur/run/` folders pay zero
 * per-file `existsSync` syscalls) and cache `dao.listRunSources()` across all sources in a fan-out.
 */
async function scanRunSessionDirs(cwd: string, dao: RunSessionDao): Promise<RunSessionScanCache> {
    const sourcesByRun = new Map<string, Set<string>>();
    for (const row of await dao.listRunSources()) {
        const sources = sourcesByRun.get(row.run_id) ?? new Set<string>();
        sources.add(row.source);
        sourcesByRun.set(row.run_id, sources);
    }
    const runBases = [runStoragePaths(cwd).recordsDir, join(cwd, '.spur', 'run')];
    const agentDirs: Array<{ runId: string; agent: string; root: string }> = [];
    for (const runBase of runBases) {
        if (!existsSync(runBase)) continue;
        for (const entry of readdirSync(runBase, { withFileTypes: true })) {
            if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
            const runId = entry.name;
            const sessionsRoot = join(runBase, runId, 'agent-sessions');
            if (!existsSync(sessionsRoot)) continue;
            for (const agent of readdirSync(sessionsRoot)) {
                try {
                    const root = realpathSync(join(sessionsRoot, agent));
                    agentDirs.push({ runId, agent, root });
                } catch {
                    // Skip broken symlinks or vanished dirs.
                }
            }
        }
    }
    return { sourcesByRun, agentDirs };
}

async function runSessionAugmentedRoots(
    source: LlmJsonlSource,
    home: string,
    cwd: string,
    dao: RunSessionDao,
    scanCache?: RunSessionScanCache,
): Promise<{ roots: string[]; runRoots: Array<{ runId: string; root: string }> }> {
    const defaultRoots = SOURCE_DEFAULT_ROOT_OVERRIDES[source] ?? getSourceDefinition(source).defaultRoots;
    const roots = defaultRoots.map((root) => resolve(home, root));
    const runRoots: Array<{ runId: string; root: string }> = [];
    const { sourcesByRun, agentDirs } = scanCache ?? (await scanRunSessionDirs(cwd, dao));
    const seen = new Set<string>();
    const seenRunAgents = new Set<string>();
    for (const { runId, agent, root } of agentDirs) {
        const mappedSources = sourcesByRun.get(runId);
        const directMatch = agent === source || agent.startsWith(`${source}-`);
        const soleMappedSource = mappedSources?.size === 1 && mappedSources.has(source);
        if (!directMatch && !soleMappedSource) continue;
        const identity = `${runId}\0${agent}`;
        if (seenRunAgents.has(identity) || seen.has(root)) continue;
        seen.add(root);
        seenRunAgents.add(identity);
        roots.push(root);
        runRoots.push({ runId, root });
    }
    return { roots, runRoots };
}

/**
 * Task 1144 R1: pre-start scope estimate over the resolved inputs — the `--file` path,
 * the `--root`, or the discovered roots (for opencode, the source database file).
 * `Bun.Glob` does not follow symlinked directories, so a symlink loop cannot make the
 * walk diverge. Missing inputs count as 0 rather than failing the import.
 */
async function estimateImportScope(input: { file?: string; roots: readonly string[] }): Promise<ImportScopeEstimate> {
    if (input.file !== undefined && input.file.length > 0) {
        const bytes = await fileSizeBytes(input.file);
        return bytes === null ? { files: 0, bytes: 0 } : { files: 1, bytes };
    }
    const paths: string[] = [];
    const glob = new Bun.Glob('**/*.jsonl');
    for (const root of input.roots) {
        if (!existsSync(root)) continue;
        for await (const path of glob.scan({ cwd: root, absolute: true })) {
            paths.push(path);
        }
    }
    let files = 0;
    let bytes = 0;
    const CONCURRENCY = 32;
    for (let i = 0; i < paths.length; i += CONCURRENCY) {
        const sizes = await Promise.all(paths.slice(i, i + CONCURRENCY).map((p) => fileSizeBytes(p)));
        for (const size of sizes) {
            if (size === null) continue;
            files += 1;
            bytes += size;
        }
    }
    return { files, bytes };
}

/** `Bun.file` size, or null when the path is absent/unreadable (counts as 0, never fails the walk). */
async function fileSizeBytes(path: string): Promise<number | null> {
    try {
        const file = Bun.file(path);
        if (!(await file.exists())) return null;
        return file.size;
    } catch {
        return null;
    }
}

/**
 * Task 1144 R1: one rendered scope line, `history import: <source> scope ≈ <n> files,
 * <MB> MB (mode <mode>, budget <ms|none>)`. Shared by the service (which knows the
 * inputs and the budget) and its tests; the CLI only chooses the stream.
 */
function formatImportScopeLine(input: {
    source: string;
    mode: string;
    budgetMs: number | null;
    scope: ImportScopeEstimate;
}): string {
    const mb = (input.scope.bytes / (1024 * 1024)).toFixed(1);
    const budget = input.budgetMs === null ? 'none' : String(input.budgetMs);
    return `history import: ${input.source} scope ≈ ${input.scope.files} files, ${mb} MB (mode ${input.mode}, budget ${budget})`;
}

/**
 * Task 1144 R2: the single shared remedy appended to a per-source budget-abort text.
 * `--file` is the proportionate form for one session's evidence, `--root` narrows a
 * corpus scan, and `--source-timeout none` opts into a deliberate full replay.
 */
function sourceTimeoutRemedy(source: string): string {
    return (
        `; for one session use --source ${source} --file <path>; narrow with --root <dir>; ` +
        'for a deliberate full replay pass --source-timeout none'
    );
}

/**
 * Task 1144 R2: the per-source budget-abort detail, shared by the `source-timeout`
 * warning and the fan-out abort so the remedy is appended once and both texts carry it.
 */
function sourceTimeoutDetail(source: string, timeoutMs: number, elapsedMs: number): string {
    return (
        `source '${source}' exceeded its ${timeoutMs}ms budget ` +
        `(elapsed ${elapsedMs}ms); import attempt was abandoned mid-flight and may still hold the write lock until the process exits` +
        sourceTimeoutRemedy(source)
    );
}

// ---------------------------------------------------------------------------
// HistoryService
// ---------------------------------------------------------------------------

/** Application-layer orchestration for `spur history` commands. */
export class HistoryService {
    private readonly ctx: HistoryServiceContext;

    constructor(ctx: HistoryServiceContext) {
        this.ctx = ctx;
    }

    /** Import JSONL history from a source into the database. */
    async import(
        source: string,
        opts: {
            file?: string;
            root?: string;
            mode?: string;
            dryRun?: boolean;
            onScope?: (line: string) => void;
            /** Per-source budget in ms, or null for explicit unlimited (`--source-timeout none`). */
            budgetMs?: number | null;
            /** Pre-scanned run-session directory cache reused across an `importAll` fan-out. */
            runSessionScanCache?: RunSessionScanCache;
        } = {},
    ): Promise<HistoryImportResult> {
        const parsedSource = parseSource(source);
        const mode = parseMode(opts.mode ?? (opts.file !== undefined ? 'force-file' : 'incremental'));
        const dryRun = opts.dryRun ?? false;
        // Provenance guard precedes the first getDb() so a rejected full pi import never
        // opens the database or imports a destructive importer run (0726 R1).
        assertPiImporterSafe({ importerVersion: this.ctx.importerVersion, mode, dryRun, sources: [parsedSource] });
        const startedAt = new Date().toISOString();
        const db = await this.ctx.getDb();
        const dao = new RunSessionDao(db);
        const discovery =
            parsedSource !== 'opencode' && opts.file === undefined && opts.root === undefined
                ? await runSessionAugmentedRoots(
                      parsedSource,
                      this.ctx.historyHome ?? homedir(),
                      this.ctx.cwd ?? process.cwd(),
                      dao,
                      opts.runSessionScanCache,
                  )
                : undefined;

        // Task 1144 R1: report the scope of the resolved inputs BEFORE the importer runs
        // (the budget check only fires after the time is spent). For opencode the source
        // is a database file, so its size is the scope; otherwise the `--file` path,
        // the `--root`, or the discovered roots.
        const scope = await estimateImportScope(
            parsedSource === 'opencode' && opts.file === undefined && opts.root === undefined
                ? {
                      file:
                          this.ctx.openCodeSourceDatabase ??
                          join(this.ctx.historyHome ?? homedir(), '.local/share/opencode/opencode.db'),
                      roots: [],
                  }
                : {
                      ...(opts.file !== undefined && opts.file.length > 0 ? { file: opts.file } : {}),
                      roots:
                          opts.file !== undefined && opts.file.length > 0
                              ? []
                              : opts.root !== undefined && opts.root.length > 0
                                ? [opts.root]
                                : (discovery?.roots ?? []),
                  },
        );
        opts.onScope?.(formatImportScopeLine({ source: parsedSource, mode, budgetMs: opts.budgetMs ?? null, scope }));

        const result =
            parsedSource === 'opencode' && opts.file === undefined && opts.root === undefined
                ? await runOpenCodeImport({
                      db,
                      sourceDatabase: this.ctx.openCodeSourceDatabase,
                      mode,
                      dryRun,
                  })
                : await runJsonlImport(parsedSource, {
                      db,
                      mode,
                      ...(opts.file !== undefined && opts.file.length > 0
                          ? { files: [opts.file] }
                          : opts.root !== undefined && opts.root.length > 0
                            ? { roots: [opts.root] }
                            : { roots: discovery?.roots ?? [] }),
                      // E93 1029: operator-declared capability origins feed skill-call
                      // classification; absent means source-native classification only.
                      ...(this.ctx.capabilityOrigins ? { capabilityOrigins: this.ctx.capabilityOrigins } : {}),
                      dryRun,
                  });

        // R5 (task 0559): provenance is launch provenance. The mapper cannot know
        // whether a session was spur-launched (the cwd substring heuristic was deleted
        // upstream), so the mapping table — populated by the run path (task 0557) and
        // retro-correlation (task 0558) — is the authority: a (source, session_id)
        // present in `history_run_session` is spur-run, anything else is ambient. The
        // two-way alignment also self-heals rows imported by the old heuristic.
        // Post-import provenance alignment and duration derivation: expensive full-table
        // scans (~1.8 M rows) that are only worthwhile when this import actually added
        // records. Skipping them on no-op ticks turns a periodic cron miss from minutes
        // of heavy I/O into milliseconds.
        if (!dryRun && result.importedRecords > 0) {
            for (const runRoot of discovery?.runRoots ?? []) {
                const sourceFilePrefix = runRoot.root.endsWith(sep) ? runRoot.root : `${runRoot.root}${sep}`;
                await dao.observeImportedSessions({
                    runId: runRoot.runId,
                    source: parsedSource,
                    sourceFilePrefix,
                    resolvedAt: new Date().toISOString(),
                    // Incremental ticks scope the promotion to the rows THIS import wrote.
                    // The prefix predicate alone is unindexable, so every run root scanned
                    // the source's whole row set — 229 run roots × 1.39 M pi rows ≈ 100 s of
                    // the ~140 s tick measured on 2026-12-11, and the reason the fan-out kept
                    // overrunning its budget. A session already promoted by the import that
                    // first saw it needs no second visit; full mode keeps the unscoped sweep
                    // (still gated on this import having added records) as the repair path.
                    ...(mode === 'full' ? {} : { since: startedAt }),
                });
            }
            await dao.alignMessageProvenance(startedAt);
            // 0702 R2: fill assistant-step `duration_ms` the sources never wrote. Set-based
            // domain replacement for the upstream per-row loop (deriveAssistantDurations):
            // ~167k awaited single-row UPDATEs ≈ 15+ min on a 2M-row DB, which alone blew
            // the 600s job budget every run (the Sep 8+ timeout loop).
            // Scoped to this import's rows: the unscoped pass revisited all 4.34M messages
            // every tick (invariant over the corpus, ~4.2 GiB of pages), which is the other
            // half of that 600s loop on the grown dogfood database.
            await deriveMissingAssistantDurations(db, DERIVED_DURATION_CEILING_MS, startedAt);
            // R5 (redundant-payload audit): `disposition = 'meta'` text is excluded by every
            // analytic (watermark, board rollups, latency denominators), so persisting it only
            // grows the table — 0.42 GiB on the dogfood corpus. Trimmed scoped to this import's
            // rows: the legacy text is a one-off backfill, not a per-tick table scan.
            await trimMetaContent(db, startedAt);
        }

        // Task↔session attribution (task 0722 R4): runs after the source import
        // succeeded, in write and dry-run mode alike. Full mode (and dry-run
        // preview) evaluates every discovered session of the source — so an
        // ordinary source-local full re-import repairs already-consolidated
        // history; incremental evaluates only the sessions this import touched.
        // A failure here degrades the source's report (attributionError) and
        // never fails the import itself.
        const attribution = await this.attributeSource({
            source: parsedSource,
            mode: mode === 'full' || dryRun ? 'all' : 'changed',
            changedSince: startedAt,
            dryRun,
        });
        return {
            ...result,
            attribution: attribution.summary,
            ...(attribution.error !== null ? { attributionError: attribution.error } : {}),
            scope,
        };
    }

    /**
     * Attribute the imported sessions of one source to task WBS values (task 0722).
     * Pure classifier + idempotent DAO writes; requires a task locator for candidate
     * validation — without one the pass is skipped (`attribution: null`), never guessed.
     */
    private async attributeSource(input: {
        source: LlmJsonlSource;
        mode: AttributionScope;
        changedSince: string;
        dryRun: boolean;
    }): Promise<{ summary: TaskAttributionSummary | null; error: string | null }> {
        const locator = this.ctx.taskLocator;
        if (locator === undefined) return { summary: null, error: null };
        try {
            const db = await this.ctx.getDb();
            const sessionIds = await listAttributionSessions(db, input.source, {
                scope: input.mode === 'all' ? 'all' : 'changed',
                changedSince: input.changedSince,
            });
            const summary = await attributeSessions({
                db,
                source: input.source,
                sessionIds,
                isKnownWbs: async (wbs) => (await locator.findByWbs(wbs)) !== null,
                resolvedAt: new Date().toISOString(),
                dryRun: input.dryRun,
                // R4 reconcile: a full-mode write pass re-derives the source's links
                // from current evidence, dropping stale rows a prior pass wrote.
                reconcile: input.mode === 'all' && !input.dryRun,
            });
            return { summary, error: null };
        } catch (e) {
            return { summary: null, error: (e as Error).message };
        }
    }

    /**
     * Analyze forensic history with SQL aggregation (task 0474). Resolves the six
     * composable selectors, runs the Q1–Q10 query set over `history_message` /
     * `history_tool_call` (never materializing the corpus), assembles the versioned
     * artifact, and writes it (plus the bounded-errors sidecar) to disk. Returns the
     * artifact.
     */
    /**
     * Wipe every history_* table (import output + derived analytics) in one atomic batch.
     * A full `spur history import` + `analyze` rebuilds everything afterwards.
     */
    async resetHistory(): Promise<HistoryResetResult> {
        const db = await this.ctx.getDb();
        return resetHistoryTables(db);
    }

    /**
     * Run database maintenance: PRAGMA optimize, PRAGMA wal_checkpoint(TRUNCATE),
     * and optional VACUUM defragmentation.
     */
    async maintain(opts: DatabaseMaintenanceOptions = {}): Promise<DatabaseMaintenanceResult> {
        const db = await this.ctx.getDb();
        const dbPath = this.ctx.cwd ? join(this.ctx.cwd, '.spur', 'spur.db') : undefined;
        return maintainDatabase(db, {
            ...opts,
            ...(dbPath && opts.dbPath === undefined ? { dbPath } : {}),
        });
    }

    async analyze(selector: ArtifactSelector, opts: AnalyzeOptions = {}): Promise<HistoryAnalyzeResult> {
        const top = opts.top ?? 20;
        const db = await this.ctx.getDb();

        // Task 0550 watermark (R1/R2): compute each session's last-complete-turn boundary,
        // then exclude the trailing partial turn of in-progress sessions from every query.
        // Complete sessions contribute no filter — their data is untouched.
        const watermarks = await sessionWatermarks(db, selector);
        const wm = buildWatermarkFilter(watermarks);
        const queryOpts = wm.sql === '' ? undefined : { watermark: wm };
        // Materialize the in-progress exclusion set into a temp table before the batch and
        // drop it after: buildWatermarkFilter emits a NOT EXISTS anti-join against it. A
        // per-session OR chain would grow SQLite expression depth ~1 per in-progress
        // session and blow SQLITE_MAX_EXPRESSION_DEPTH (1000) — pi has 176k in-progress
        // sessions (task 0550), which crashed every message query. A crashed mid-batch
        // run self-heals: the next materialize resets via CREATE IF NOT EXISTS + DELETE.
        const dropWatermarkExclude = await materializeWatermarkExclude(db, watermarks);
        let mRows: Awaited<ReturnType<typeof messageRollup>>;
        let tRows: Awaited<ReturnType<typeof toolRollup>>;
        let toolRows: Awaited<ReturnType<typeof byTool>>;
        let sessionRows: Awaited<ReturnType<typeof bySession>>;
        let loopRows: Awaited<ReturnType<typeof loops>>;
        let driftRows: Awaited<ReturnType<typeof drift>>;
        let sourceRows: Awaited<ReturnType<typeof sourceSummary>>;
        let accountingRows: MessageAccountingRow[];
        let spanRows: Awaited<ReturnType<typeof sessionSpans>>;
        let toolDurRows: Awaited<ReturnType<typeof sessionToolDurations>>;
        let todoRows: Awaited<ReturnType<typeof todoToolCalls>>;
        let pairings: Awaited<ReturnType<typeof pairingSummary>>;
        let protocolUsage: Awaited<ReturnType<typeof protocolUsageSummary>>;
        let surfaceUsage: Awaited<ReturnType<typeof surfaceUsageSummary>>;
        let stepTokenRows: Awaited<ReturnType<typeof topStepsByTokens>>;
        let stepDurationRows: Awaited<ReturnType<typeof topStepsByDuration>>;
        let cacheWasteAggRow: Awaited<ReturnType<typeof cacheWasteAggregate>>;
        let cacheWasteRows: Awaited<ReturnType<typeof topCacheWasteSteps>>;
        let stepSupportRows: Awaited<ReturnType<typeof stepSupport>>;
        let population: Awaited<ReturnType<typeof selectionPopulation>>;
        try {
            mRows = await messageRollup(db, selector, queryOpts);
            tRows = await toolRollup(db, selector, queryOpts);
            toolRows = await byTool(db, selector, top, queryOpts);
            sessionRows = await bySession(db, selector, top, queryOpts);
            loopRows = await loops(db, selector, queryOpts);
            driftRows = await drift(db, selector, queryOpts);
            // sourceSummary is import coverage - not watermarked, stays import-faithful.
            sourceRows = await sourceSummary(db, selector);
            // Task 1660 R4: raw-to-folded reconciliation over the same selector + watermark snapshot.
            accountingRows = await messageAccounting(db, selector, queryOpts);
            spanRows = await sessionSpans(db, selector, queryOpts);
            toolDurRows = await sessionToolDurations(db, selector, queryOpts);
            todoRows = await todoToolCalls(db, selector, undefined, queryOpts);
            // feature J8 R1: per-(executor, role) pairing stats over the same selector window
            // (system_events plane, not the message plane).
            pairings = await pairingSummary(db, {
                since: selector.since ?? undefined,
                until: selector.until ?? undefined,
            });
            // task 1398: protocol usage (mcp/a2a/auth) over the same window, same plane.
            protocolUsage = await protocolUsageSummary(db, {
                since: selector.since ?? undefined,
                until: selector.until ?? undefined,
            });
            // task 1399: authored-surface usage over the same window; the inventory is ours to build.
            surfaceUsage = await surfaceUsageSummary(db, {
                since: selector.since ?? undefined,
                until: selector.until ?? undefined,
                inventory: surfaceInventory(),
            });
            // task 0581: per-step rankings + support verdicts, all LIMIT-bounded (R2).
            stepTokenRows = await topStepsByTokens(db, selector, top, queryOpts);
            stepDurationRows = await topStepsByDuration(db, selector, top, queryOpts);
            cacheWasteAggRow = await cacheWasteAggregate(db, selector, queryOpts);
            cacheWasteRows = await topCacheWasteSteps(db, selector, top, queryOpts);
            stepSupportRows = await stepSupport(db, selector, queryOpts);
            population = await selectionPopulation(db, selector, queryOpts);
        } finally {
            await dropWatermarkExclude();
        }

        const totals = foldTotals(mRows, tRows);
        // Task 1661 R3: compose the byModel unknown bucket by source from the SAME watermarked /
        // deduplicated message rollup (no second raw query, no subtraction assumption).
        const unknownModelRecordsBySource: Record<string, number> = {};
        const unknownModelReasonsBySource: NonNullable<HistoryArtifact['unknownModelReasonsBySource']> =
            Object.create(null);
        for (const row of mRows) {
            if (row.model === 'unknown') {
                unknownModelRecordsBySource[row.source] = (unknownModelRecordsBySource[row.source] ?? 0) + row.messages;
                const reasons = unknownModelReasonsBySource[row.source] ?? {
                    missingWithUsage: 0,
                    missingWithoutUsage: 0,
                };
                unknownModelReasonsBySource[row.source] = reasons;
                reasons.missingWithUsage += row.recordsWithUsage;
                reasons.missingWithoutUsage += row.messages - row.recordsWithUsage;
            }
        }
        const unknownByModelRecords =
            foldGrouped(
                mRows,
                tRows,
                (m) => m.model ?? 'unknown',
                (t) => t.model ?? 'unknown',
            ).unknown?.records ?? 0;
        const unknownModelSum = Object.values(unknownModelRecordsBySource).reduce((sum, n) => sum + n, 0);
        if (unknownModelSum !== unknownByModelRecords) {
            throw new Error(
                `unknown model composition failed: per-source sum ${unknownModelSum} != byModel.unknown.records ${unknownByModelRecords}`,
            );
        }
        const bySource = foldGrouped(
            mRows,
            tRows,
            (m) => m.source,
            (t) => t.source,
        );
        const byModel = foldGrouped(
            mRows,
            tRows,
            (m) => m.model ?? 'unknown',
            (t) => t.model ?? 'unknown',
        );
        const byDay = foldGrouped(
            mRows,
            tRows,
            (m) => m.day ?? '',
            (t) => t.day ?? '',
        );

        const daily = Object.entries(byDay)
            .map(([date, totals]) => ({ date, ...totals }))
            .sort((a, b) => a.date.localeCompare(b.date));

        // 1622 R1-R3: deterministic engineering failure fold over the workflow/rule/tool planes.
        // Only a plain window selector can be honored by every producer plane; a narrowed selector
        // (session/tool/source/model/…) omits the fold with an explicit warning instead of widening.
        const narrowed = Boolean(
            selector.sources ||
                selector.models ||
                selector.tools ||
                selector.skills ||
                selector.sessionId ||
                selector.runId ||
                selector.taskWbs,
        );
        let failureClusters: EngineeringFailureCluster[] | undefined;
        const failureClusterWarnings: string[] = [];
        // A windowless selector (no since/until) has no fold scope at all — omit it silently.
        if (selector.since !== null && selector.until !== null) {
            try {
                const secrets = configuredSecretValues(getEnvVars());
                const fold = await collectFailureClusters(
                    db,
                    {
                        since: selector.since,
                        until: selector.until,
                        narrowed,
                    },
                    { redactError: (value) => redactAndBound(value, secrets, 16000) },
                );
                failureClusterWarnings.push(...fold.warnings);
                if (!narrowed) failureClusters = fold.failureClusters;
            } catch (error) {
                // An unexpected SQL error is visible as a warning and never fails analyze.
                failureClusterWarnings.push(
                    `failure-clusters-error:${error instanceof Error ? error.message : String(error)}`,
                );
            }
        }
        const messageAccountingEntries = accountingRows.map((row) => ({
            source: row.source,
            raw: row.raw,
            watermarkExcluded: row.watermarkExcluded,
            requestDedupExcluded: row.requestDedupExcluded,
            folded: row.folded,
        }));
        // Task 1660 R4: the per-source and table-total identity must hold before persisting.
        for (const row of messageAccountingEntries) {
            const sum = row.watermarkExcluded + row.requestDedupExcluded + row.folded;
            if (row.raw !== sum) {
                throw new Error(
                    `message accounting identity failed for ${row.source}: raw ${row.raw} != watermark ${row.watermarkExcluded} + dedup ${row.requestDedupExcluded} + folded ${row.folded}`,
                );
            }
        }
        const foldedMessageTotal = messageAccountingEntries.reduce((sum, row) => sum + row.folded, 0);
        if (messageAccountingEntries.length > 0 && foldedMessageTotal !== totals.messages) {
            throw new Error(
                `message accounting table total failed: folded ${foldedMessageTotal} != analytics messages ${totals.messages}`,
            );
        }
        const coverage = buildCoverage(sourceRows, tRows, driftRows, opts.coverageErrors, opts.importCoverage);
        const derived = computeDerived(spanRows, toolDurRows, todoRows);
        const warnings = [
            ...buildWarnings(driftRows, coverage),
            ...derivedWarnings(derived),
            ...(await sessionNotFoundWarnings(db, selector)),
            ...failureClusterWarnings.map((detail) => ({ code: 'failure-clusters', source: 'analyze', detail })),
            ...(opts.extraWarnings ?? []),
        ];

        // R2: mark each session's completeness state so consumers can exclude in-progress
        // sessions (task 0547). Analyze always writes it; the field stays additive.
        const stateByKey = new Map<string, SessionState>();
        for (const w of watermarks) stateByKey.set(`${w.sessionId}\0${w.source}`, w.state);

        // feature J8 R2: snapshot the executor ladder from project config (executor
        // name, resolved tier, array index as order). The report renderers are pure
        // (no I/O), so the ladder is embedded at analyze time — never read at render.
        const ladderSnapshot = buildLadderSnapshot(this.ctx.agentConfig);

        const artifact: HistoryArtifact = {
            schemaVersion: HISTORY_ARTIFACT_SCHEMA_VERSION,
            generatedAt: new Date().toISOString(),
            spurVersion: opts.spurVersion ?? '',
            selector: { ...selector, sources: selector.sources ? [...selector.sources] : null },
            coverage,
            messageAccounting: messageAccountingEntries,
            unknownModelRecordsBySource,
            unknownModelReasonsBySource,
            totals,
            bySource,
            byModel,
            daily,
            byTool: toolRows.map((r) => ({
                toolName: r.toolName,
                calls: r.calls,
                errors: r.errors,
                durationMsTotal: r.durationMsTotal ?? 0,
                durationMsMean: r.durationMsMean ?? 0,
                durationMsMax: r.durationMsMax ?? 0,
                durationUnmeasured: r.durationUnmeasured,
                resultBytes: r.resultBytes,
                resultBytesMeasured: r.resultBytesMeasured,
            })),
            bySession: sessionRows.map((r) => ({
                sessionId: r.sessionId,
                source: r.source,
                startedAt: r.startedAt,
                messages: r.messages,
                toolCalls: r.toolCalls,
                tokens: r.tokens ?? 0,
                costUsd: r.costUsd ?? 0,
                topTool: r.topTool,
                assistantDurationMs: r.assistantDurationMs ?? 0,
                assistantDurationUnmeasured: r.assistantDurationUnmeasured,
                sessionState: stateByKey.get(`${r.sessionId}\0${r.source}`) ?? 'complete',
            })),
            loops: loopRows,
            warnings,
            ...(failureClusters !== undefined ? { failureClusters } : {}),
            pairings,
            protocolUsage,
            surfaceUsage,
            ladderSnapshot,
            derived,
            topStepsByTokens: stepTokenRows,
            topStepsByDuration: stepDurationRows,
            cacheWaste: {
                steps: cacheWasteAggRow?.steps ?? 0,
                inputTokens: cacheWasteAggRow?.inputTokens ?? 0,
                topSteps: cacheWasteRows,
            },
            stepSupport: stepSupportRows,
            // HA-S1 (ADR-080): the true selection population behind the bounded
            // leaderboards — never the array lengths. loops/warnings are the full
            // sets (unbounded queries), so their counts equal the array lengths.
            population: {
                sessions: population.sessions,
                tools: population.tools,
                loops: loopRows.length,
                warnings: warnings.length,
                appliedTop: top,
            },
        };

        if (opts.skipRollupRefresh !== true) {
            await refreshHistoryRollups(db);
        }

        // Verified-outcome fold (0712) — additive; absent without a task locator or
        // on derivation failure (consumers treat absence as unknown, never fabricate).
        if (this.ctx.taskLocator !== undefined && this.ctx.fs !== undefined) {
            try {
                const verifiedOutcome = await deriveVerifiedOutcome(
                    { db, cwd: opts.cwd ?? process.cwd(), locator: this.ctx.taskLocator, fs: this.ctx.fs },
                    { since: selector.since ?? null, until: selector.until ?? null },
                );
                if (verifiedOutcome !== null) artifact.verifiedOutcome = verifiedOutcome;
            } catch {
                // Best-effort: the projection must never fail the analyze batch.
            }
        }

        if (opts.out !== undefined || opts.cwd !== undefined) {
            writeArtifact(artifact, { out: opts.out, cwd: opts.cwd ?? process.cwd() });
        }

        return artifact;
    }

    /**
     * Fan out import across sources with per-source isolation (task 0470 R1/R2/R5). Each source
     * runs in its own `try`, bounded by its own timeout; a throw or timeout records that source
     * `failed` and the loop continues. Each source commits its own transaction inside
     * {@link import} / `runJsonlImport`, so a sibling is never rolled back. Single-source import
     * is the n=1 case of this same contract — callers pass `sources: [source]`.
     */
    async importAll(opts: ImportAllOptions = {}): Promise<FanOutResult> {
        const sources = (opts.sources ?? SOURCES).map((s) => parseSource(s));
        // Same provenance guard as import(), hoisted above the fan-out so a rejected full
        // pi source short-circuits before any per-source database work (0726 R1).
        assertPiImporterSafe({
            importerVersion: this.ctx.importerVersion,
            mode: opts.mode ?? (opts.file !== undefined && opts.file.length > 0 ? 'force-file' : 'incremental'),
            dryRun: opts.dryRun === true,
            sources,
        });
        // Task 0813 R2: ABSENT (undefined) falls back to the ten-minute application
        // default; EXPLICIT UNLIMITED (null) must survive — `??` would silently
        // restore the hidden ten-minute timer the operator turned off.
        const timeoutMs: TimeoutPolicyMs =
            opts.sourceTimeout !== undefined ? opts.sourceTimeout : DEFAULT_SOURCE_TIMEOUT_MS;

        const entries: CoverageEntry[] = [];
        const warnings: ArtifactWarning[] = [];
        const attribution = emptyAttributionSummary();
        // Task 0803 R3: consecutive busy-classified source failures (see loop below).
        let consecutiveBusySources = 0;
        // Task 0806 R2: rollup-refresh outcome marker (absent when skipped/dry-run).
        let rollupRefresh: FanOutResult['rollupRefresh'];
        // F9: stamp the run start so per-source tool-call counts reflect only rows this
        // run imported (existing rows from prior runs never inflate the count). Dry-run
        // writes nothing, so its counts stay legitimately 0.
        const runStartedAt = new Date().toISOString();
        const needsRunScan =
            opts.file === undefined && opts.root === undefined && sources.some((src) => src !== 'opencode');
        const runSessionScanCache = needsRunScan
            ? await scanRunSessionDirs(this.ctx.cwd ?? process.cwd(), new RunSessionDao(await this.ctx.getDb()))
            : undefined;

        for (const source of sources) {
            const startedAt = Date.now();
            const { coverageEntry, sourceWarnings, sourceAttribution } = await this.importOneIsolated(
                source,
                opts,
                timeoutMs,
                runStartedAt,
                runSessionScanCache,
            );
            const timedEntry: CoverageEntry =
                coverageEntry.durationMs === undefined && sourceWarnings.every((w) => w.code !== 'source-timeout')
                    ? { ...coverageEntry, durationMs: Date.now() - startedAt }
                    : coverageEntry;
            entries.push(timedEntry);
            warnings.push(...sourceWarnings);
            if (sourceAttribution !== null) {
                attribution.sessionsEvaluated += sourceAttribution.sessionsEvaluated;
                attribution.linksCreated += sourceAttribution.linksCreated;
                attribution.linksAlreadyPresent += sourceAttribution.linksAlreadyPresent;
                attribution.skippedEvidence += sourceAttribution.skippedEvidence;
                attribution.ambiguousEvidence += sourceAttribution.ambiguousEvidence;
            }
            // Task 0806 R2: a per-source budget kill halts the fan-out. The importer cannot
            // be interrupted cooperatively (no AbortSignal in ImportOptions), so a timed-out
            // source may still hold the write lock and finishing the remaining sources only
            // queues more failed attempts behind it. Surface the timeout as its own warning
            // code (distinguishable from generic `source-failed`) and stop before the next
            // source starts — the queue run fails and the next scheduled run resumes from
            // the checkpoint (R7).
            const timeoutWarning = sourceWarnings.find((w) => w.code === 'source-timeout');
            if (timeoutWarning !== undefined) {
                // Task 1144 R2: reuse the per-source detail (which already carries the
                // remedy) instead of re-deriving the text, so both the `source-timeout`
                // warning and the abort name the budget, the elapsed time and the
                // proportionate forms exactly once.
                throw new Error(`history import aborted: ${timeoutWarning.detail}; remaining sources not started`);
            }
            // Task 0803 R3: bounded BUSY tolerance. Two consecutive busy-classified failures
            // mean a live writer holds the WAL write lock — continuing only queues more 30s
            // waits behind it, so abort the remaining sources and fail the run fast. Any
            // non-busy outcome (success, empty, non-lock failure) resets the counter.
            if (
                timedEntry.status === 'failed' &&
                sourceWarnings.some((w) => w.code === 'source-failed' && HISTORY_BUSY_ERROR_PATTERN.test(w.detail))
            ) {
                consecutiveBusySources += 1;
                if (consecutiveBusySources >= HISTORY_BUSY_ABORT_THRESHOLD) {
                    throw new Error(
                        `history import aborted: sustained SQLITE_BUSY contention (${consecutiveBusySources} consecutive sources)`,
                    );
                }
            } else {
                consecutiveBusySources = 0;
            }
        }

        // Incrementally refresh board rollups so newly imported rows do not leave rollups
        // stale and degrade web queries to raw table scans (Watermark Granularity).
        // Task 0806 R2: the outcome is surfaced, not swallowed — a failed rollup refresh
        // becomes a `rollup-refresh-failed` warning plus the fan-out marker, so a silent
        // degraded web view cannot masquerade as a healthy run. The import itself still
        // succeeded, so this stays a warning: the fan-out exit code is data-plane truth.
        if (opts.dryRun !== true && opts.skipRollupRefresh !== true) {
            const db = await this.ctx.getDb();
            const rollupStartedAt = Date.now();
            try {
                await refreshHistoryRollups(db);
                rollupRefresh = { status: 'ok', durationMs: Date.now() - rollupStartedAt };
            } catch (e) {
                rollupRefresh = {
                    status: 'failed',
                    durationMs: Date.now() - rollupStartedAt,
                    error: (e as Error).message,
                };
                warnings.push({
                    code: 'rollup-refresh-failed',
                    detail: `board rollup refresh failed after import: ${(e as Error).message}`,
                });
            }
        }

        return {
            entries,
            exitCode: computeExitCode(entries),
            warnings,
            attribution,
            ...(rollupRefresh !== undefined ? { rollupRefresh } : {}),
        };
    }

    /**
     * Run-once daily pipeline (task 0470 R6): import-all → analyze → write artifact → prune old
     * reports beyond {@link REPORT_RETENTION_DAYS} → data-plane retention (0622 R8: reclaim
     * stale `rule_eval_runs` / `queue_jobs` / import-ledger rows and `.spur/backups` files).
     * Exits when done; never stays resident. The import step takes no date window — it relies
     * on checkpoint resume (R7), so a missed night self-heals on the next run with no gap and
     * no double-count. Only the analyze step scopes the report via `since`/`until`. `opts.mode`
     * (0555 R4) is a pure pass-through: it only adds a `.md` sidecar next to the artifact and
     * never alters this pipeline's steps.
     */
    async daily(opts: DailyOptions = {}): Promise<DailyResult> {
        const cwd = opts.cwd ?? process.cwd();
        // Fail fast on an unknown mode — before a potentially long import fan-out.
        const renderer = opts.mode !== undefined ? resolveReportMode(opts.mode) : null;
        const db = await this.ctx.getDb();
        const fanOut = await this.importAll({
            sources: opts.sources,
            sourceTimeout: opts.sourceTimeout,
            root: opts.root,
            mode: opts.importMode,
        });

        const selector: ArtifactSelector = {
            since: opts.since ?? null,
            until: opts.until ?? null,
            sources: null,
            sessionId: null,
            runId: null,
            taskWbs: null,
        };

        const artifact = await this.analyze(selector, {
            spurVersion: opts.spurVersion,
            cwd,
            importCoverage: fanOut.entries,
            extraWarnings: fanOut.warnings,
            skipRollupRefresh: fanOut.rollupRefresh?.status === 'ok',
        });

        let reportPath: string | undefined;
        if (renderer !== null) {
            reportPath = resolveArtifactPaths(artifact, { cwd }).artifactPath.replace(/\.json$/, '.md');
            writeFileSync(reportPath, renderMarkdown(artifact, opts.mode));
        }

        const pruned = pruneReports(cwd, REPORT_RETENTION_DAYS);
        // R8: data-plane retention beside the report prune — same choke point the
        // queue-consumer refresh job flows through, so reclamation needs no operator.
        const retained = await runRetention(db, cwd);

        const coverage = await buildRefreshCoverage(db, selector, fanOut);

        return { fanOut, artifact, pruned, retained, coverage, ...(reportPath !== undefined ? { reportPath } : {}) };
    }

    /**
     * Read the day's history health from the existing rollups (task 1178 R3). Explicit
     * database/date inputs — no pinned project root — so the daily-summary adapter can
     * compose it through the generated entry rather than opening SQLite itself. Returns
     * `null` when a required table is absent (unavailable), never a fabricated zero.
     */
    async readHistoryHealth(input: ReadHistoryHealthInput): Promise<HistoryHealthReading | null> {
        if (!(await historyHealthSchemaPresent(input.db))) {
            return null;
        }
        const [loops, totals] = await Promise.all([
            historyBoardDailyLoopFindings(input.db, input.date, 20),
            historyBoardDailyToolTotals(input.db, input.date),
        ]);
        return {
            toolCalls: totals.calls,
            toolErrors: totals.errors,
            errorRatePct: totals.calls > 0 ? (totals.errors / totals.calls) * 100 : 0,
            loops,
        };
    }

    /**
     * Isolated per-source import wrapper (task 0470 R2/R4/R5). Checks whether the source was
     * non-empty on a previous run (checkpoint rows exist), runs {@link import} under the
     * resolved execution policy (unlimited when `null` — no timer is armed, task 0813 R2),
     * builds the {@link CoverageEntry} from the result, and catches throw/timeout into
     * a `failed` entry plus a `source-failed` warning.
     */
    private async importOneIsolated(
        source: LlmJsonlSource,
        opts: ImportAllOptions,
        timeoutMs: TimeoutPolicyMs,
        runStartedAt: string,
        runSessionScanCache?: RunSessionScanCache,
    ): Promise<{
        coverageEntry: CoverageEntry;
        sourceWarnings: ArtifactWarning[];
        sourceAttribution: TaskAttributionSummary | null;
    }> {
        const db = await this.ctx.getDb();
        const sourceWarnings: ArtifactWarning[] = [];
        // Task 0806 R2: per-source spend measurement starts at the attempt boundary.
        const attemptStartedAt = Date.now();

        // R4 - was-non-empty detection via checkpoint rows (no artifact chaining).
        const checkpointCount = await countCheckpointsBySource(db, source);
        const wasNonEmpty = checkpointCount > 0;

        try {
            const importPromise = this.import(source, {
                file: opts.file,
                root: opts.root,
                mode: opts.mode ?? (opts.file !== undefined && opts.file.length > 0 ? 'force-file' : 'incremental'),
                dryRun: opts.dryRun,
                // Task 1144 R1/R2: the scope line is rendered inside `import` (which owns
                // the resolved inputs) and the budget is known only here at the fan-out.
                ...(opts.onScope ? { onScope: opts.onScope } : {}),
                budgetMs: timeoutMs,
                ...(runSessionScanCache !== undefined ? { runSessionScanCache } : {}),
            });

            let result: HistoryImportResult;
            if (timeoutMs === null) {
                // Task 0813 R2: explicit unlimited — no timer is armed and no hidden
                // ten-minute default is restored; the import runs to completion however
                // long it takes. The promise is still awaited, so a late rejection is
                // observed here and cannot escape as an unhandled rejection.
                result = await importPromise;
            } else {
                // Task 0806 R2 / 0813: finite deadline — caller-side race (the importer has
                // no AbortSignal; native containment stays deferred on the unreleased
                // importer `signal` contract, task 0811). The losing importPromise may
                // still finish later; the race subscribes to it, so a post-timeout
                // rejection is observed and cannot escape as an unhandled rejection. Its
                // rows are checkpointed and a later run resumes safely (R7).
                if ((await raceSourceImport(importPromise, source, timeoutMs)) === 'timeout') {
                    const elapsedMs = Date.now() - attemptStartedAt;
                    const detail = sourceTimeoutDetail(source, timeoutMs, elapsedMs);
                    sourceWarnings.push({ code: 'source-timeout', source, detail });
                    return {
                        coverageEntry: {
                            source,
                            status: 'failed',
                            files: 0,
                            messages: 0,
                            toolCalls: 0,
                            unknownRecords: 0,
                            lastImportedAt: null,
                            parseErrors: 0,
                            validationErrors: 0,
                            parseErrorSamples: [],
                            validationErrorSamples: [],
                            durationMs: elapsedMs,
                        },
                        sourceWarnings,
                        sourceAttribution: null,
                    };
                }
                // Untimed winner (see raceSourceImport): the race already settled the
                // promise, so this await returns immediately.
                result = await importPromise;
            }

            // R2 (task 0504): a source that imported records while skipping malformed or
            // schema-invalid ones is `degraded`, never clean `ok` — automated consumers must
            // not treat a partial import as healthy. `degraded` implies scannedFiles > 0.
            // R4 (task 0624): a deferred-set source that scanned 0 files imports as
            // `deferred`, not `empty` — deferral is a deliberate operator ruling, not drift.
            // A deferred source that scans files keeps its import-derived status below.
            const hasDegradedInput = result.parseErrors.length > 0 || result.validationErrors.length > 0;
            const status =
                result.scannedFiles === 0
                    ? DEFERRED_SOURCES.includes(source)
                        ? 'deferred'
                        : 'empty'
                    : hasDegradedInput
                      ? 'degraded'
                      : 'ok';
            if (hasDegradedInput) {
                sourceWarnings.push({
                    code: 'source-degraded',
                    source,
                    detail:
                        `source '${source}' imported ${result.importedRecords} records but skipped ` +
                        `${result.parseErrors.length} parse and ${result.validationErrors.length} ` +
                        'validation error(s); samples are bounded in the artifact and streamed to the sidecar',
                });
            }
            if (status === 'empty' && wasNonEmpty) {
                sourceWarnings.push({
                    code: 'source-was-nonempty',
                    source,
                    detail: `source '${source}' previously had checkpoint rows but discovered 0 files`,
                });
            }

            // R6 (task 0722): a failed attribution pass degrades this source's report —
            // the import itself still succeeded and must not read as clean silence.
            if (result.attributionError != null) {
                sourceWarnings.push({
                    code: 'attribution-failed',
                    source,
                    detail: `task attribution failed: ${result.attributionError}`,
                });
            }

            // F9: real count of tool calls this run imported for this source — rows with
            // imported_at >= run start. Replaces the hardcoded 0 that made standalone
            // `history import` look tool-less. Dry-run writes nothing, so it stays 0.
            const toolCalls = opts.dryRun ? 0 : await countToolCallsSince(db, source, runStartedAt);

            const coverageEntry: CoverageEntry = {
                source,
                status,
                files: result.scannedFiles,
                messages: result.importedRecords,
                toolCalls,
                unknownRecords: result.unknownRecords,
                lastImportedAt: null,
                parseErrors: result.parseErrors.length,
                validationErrors: result.validationErrors.length,
                parseErrorSamples: result.parseErrors.slice(0, MAX_ERROR_SAMPLES).map(formatIssue),
                validationErrorSamples: result.validationErrors.slice(0, MAX_ERROR_SAMPLES).map(formatIssue),
                // 0505 R1: preserve the importer's full-mode reconciliation summary so
                // `history import --json` can report stale-row preview/applied counts.
                ...(result.reconciliation ? { reconciliation: result.reconciliation } : {}),
                // 1144 R1: the pre-start scope estimate travels with the coverage entry so
                // `--json` consumers see the same data as the stderr scope line.
                ...(result.scope !== undefined ? { scope: result.scope } : {}),
                durationMs: Date.now() - attemptStartedAt,
            };

            return { coverageEntry, sourceWarnings, sourceAttribution: result.attribution ?? null };
        } catch (e) {
            const detail = (e as Error).message;
            sourceWarnings.push({ code: 'source-failed', source, detail });
            return {
                coverageEntry: {
                    source,
                    status: 'failed',
                    files: 0,
                    messages: 0,
                    toolCalls: 0,
                    unknownRecords: 0,
                    lastImportedAt: null,
                    parseErrors: 0,
                    validationErrors: 0,
                    parseErrorSamples: [],
                    validationErrorSamples: [],
                    durationMs: Date.now() - attemptStartedAt,
                },
                sourceWarnings,
                sourceAttribution: null,
            };
        }
    }
}

// ---------------------------------------------------------------------------
// Artifact assembly (fold bounded rollup rows — R2, R5)
// ---------------------------------------------------------------------------

/** A zeroed {@link ForensicTotals} accumulator. */
function emptyTotals(): ForensicTotals {
    return {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        records: 0,
        recordsWithUsage: 0,
        messages: 0,
        toolCalls: 0,
        durationMs: 0,
        durationUnmeasured: 0,
        assistantDurationMs: 0,
        assistantDurationUnmeasured: 0,
    };
}

/** Fold one message-rollup row into a bucket. */
function foldMessage(bucket: ForensicTotals, row: MessageRollupRow): void {
    bucket.messages += row.messages;
    bucket.records += row.messages;
    // The typed `input_tokens` column is cache-exclusive (fresh only); the
    // TokenTotals.inputTokens contract is the billed total — cache reads and
    // writes included — so add them back here. F7's 7,567,843.0% cache-hit
    // rendered because this fold fed the cache-excl column straight through.
    bucket.inputTokens += (row.inputTokens ?? 0) + (row.cacheReadTokens ?? 0) + (row.cacheWriteTokens ?? 0);
    bucket.outputTokens += row.outputTokens ?? 0;
    bucket.cacheReadTokens += row.cacheReadTokens ?? 0;
    bucket.cacheWriteTokens += row.cacheWriteTokens ?? 0;
    bucket.costUsd += row.costUsd ?? 0;
    bucket.recordsWithUsage += row.recordsWithUsage;
    bucket.assistantDurationMs += row.assistantDurationMs ?? 0;
    bucket.assistantDurationUnmeasured += row.assistantDurationUnmeasured;
}

/** Fold one tool-rollup row into a bucket. */
function foldTool(bucket: ForensicTotals, row: ToolRollupRow): void {
    bucket.toolCalls += row.toolCalls;
    bucket.durationMs += row.durationMs ?? 0;
    bucket.durationUnmeasured += row.durationUnmeasured;
}

/**
 * Fold the bounded rollup rows into buckets. The rows are bounded by
 * (sources × models × days), never corpus-sized, so this fold is R2-compliant —
 * no array whose length grows with the row count is materialized.
 */
function foldTotals(mRows: readonly MessageRollupRow[], tRows: readonly ToolRollupRow[]): ForensicTotals {
    const totals = emptyTotals();
    for (const row of mRows) foldMessage(totals, row);
    for (const row of tRows) foldTool(totals, row);
    return totals;
}

/** Fold rollup rows into per-key buckets (source, model, or day). */
function foldGrouped(
    mRows: readonly MessageRollupRow[],
    tRows: readonly ToolRollupRow[],
    mKey: (m: MessageRollupRow) => string,
    tKey: (t: ToolRollupRow) => string,
): Record<string, ForensicTotals> {
    const map: Record<string, ForensicTotals> = {};
    for (const row of mRows) {
        const key = mKey(row);
        const bucket = map[key] ?? emptyTotals();
        map[key] = bucket;
        foldMessage(bucket, row);
    }
    for (const row of tRows) {
        const key = tKey(row);
        const bucket = map[key] ?? emptyTotals();
        map[key] = bucket;
        foldTool(bucket, row);
    }
    return map;
}

// ---------------------------------------------------------------------------
// Coverage + warnings
// ---------------------------------------------------------------------------

/**
 * Build per-source coverage entries. Two modes (task 0470):
 *
 * 1. **SQL-only** (default): map {@link SourceSummaryRow} → {@link CoverageEntry}. Only sources
 *    with `history_message` rows appear — absent / failed sources are missing. Used by
 *    standalone `analyze` without an import step.
 * 2. **Merged** (`importCoverage` provided): the import entries are the authoritative base and
 *    carry the import-time `status` (`ok` / `empty` / `failed`). SQL counts (messages, toolCalls,
 *    unknownRecords, lastImportedAt) enrich only `'ok'` entries. `'empty'` / `'failed'` entries
 *    keep their import-time data (zeros). Used by `daily` after `importAll`.
 */
function buildCoverage(
    sourceRows: readonly SourceSummaryRow[],
    tRows: readonly ToolRollupRow[],
    driftRows: readonly DriftRow[],
    coverageErrors: CoverageErrorsInput | undefined,
    importCoverage?: readonly CoverageEntry[],
): CoverageEntry[] {
    if (importCoverage !== undefined) {
        const toolCounts: Record<string, number> = {};
        for (const row of tRows) toolCounts[row.source] = (toolCounts[row.source] ?? 0) + row.toolCalls;
        const unknownCounts: Record<string, number> = {};
        for (const row of driftRows) unknownCounts[row.source] = (unknownCounts[row.source] ?? 0) + row.n;
        const sqlBySource = new Map<string, SourceSummaryRow>();
        for (const row of sourceRows) sqlBySource.set(row.source, row);

        return importCoverage.map((imp) => {
            if (imp.status === 'ok' || imp.status === 'degraded') {
                const sql = sqlBySource.get(imp.source);
                return {
                    source: imp.source,
                    status: imp.status,
                    files: sql?.files ?? imp.files,
                    messages: sql?.messages ?? imp.messages,
                    toolCalls: toolCounts[imp.source] ?? 0,
                    unknownRecords: unknownCounts[imp.source] ?? 0,
                    lastImportedAt: sql?.lastImportedAt ?? null,
                    parseErrors: imp.parseErrors,
                    validationErrors: imp.validationErrors,
                    parseErrorSamples: imp.parseErrorSamples,
                    validationErrorSamples: imp.validationErrorSamples,
                    ...(imp.reconciliation ? { reconciliation: imp.reconciliation } : {}),
                };
            }
            return imp;
        });
    }

    const toolCounts: Record<string, number> = {};
    for (const row of tRows) toolCounts[row.source] = (toolCounts[row.source] ?? 0) + row.toolCalls;
    const unknownCounts: Record<string, number> = {};
    for (const row of driftRows) unknownCounts[row.source] = (unknownCounts[row.source] ?? 0) + row.n;

    return sourceRows.map((s) => {
        const err = coverageErrors?.[s.source] ?? { parseErrors: [], validationErrors: [] };
        // R2 (task 0504): SQL-only coverage is degraded when the import step reported
        // parse/validation errors for the source — never a clean `ok` with skipped records.
        const hasErrors = err.parseErrors.length > 0 || err.validationErrors.length > 0;
        return {
            source: s.source,
            status: s.messages > 0 ? (hasErrors ? 'degraded' : 'ok') : 'empty',
            files: s.files,
            messages: s.messages,
            toolCalls: toolCounts[s.source] ?? 0,
            unknownRecords: unknownCounts[s.source] ?? 0,
            lastImportedAt: s.lastImportedAt,
            parseErrors: err.parseErrors.length,
            validationErrors: err.validationErrors.length,
            parseErrorSamples: err.parseErrors,
            validationErrorSamples: err.validationErrors,
        };
    });
}

/**
 * Task 1131 R4: a `--session` selector that matches zero `history_message` rows is almost
 * always a truncated id (pi stores sessions as `<file-stem>_<uuid>` and operators pass the
 * bare uuid tail), so the run must be loud instead of silently returning an empty artifact.
 * Suggests up to 3 stored ids containing the given value; absent when the id matched or no
 * stored id contains it.
 */
async function sessionNotFoundWarnings(db: DbAdapter, selector: ArtifactSelector): Promise<ArtifactWarning[]> {
    if (selector.sessionId === null) return [];
    const lookup = await sessionMatchLookup(db, selector.sessionId);
    if (lookup.matched > 0) return [];
    const suggestion = lookup.similar.length > 0 ? ` Did you mean: ${lookup.similar.join(', ')}?` : '';
    return [
        {
            code: 'session-not-found',
            detail: `no history_message rows match session '${selector.sessionId}'${suggestion}`,
        },
    ];
}

/** Advisory warnings from the drift alarm (Q10) and empty sources. */
function buildWarnings(
    driftRows: readonly DriftRow[],
    coverage: readonly CoverageEntry[],
): HistoryArtifact['warnings'] {
    const warnings: HistoryArtifact['warnings'] = [];
    const driftBySource = new Map<string, number>();
    for (const row of driftRows) driftBySource.set(row.source, (driftBySource.get(row.source) ?? 0) + row.n);
    for (const [source, n] of driftBySource) {
        warnings.push({ code: 'unknown-drift', source, detail: `${n} records with unknown disposition` });
    }
    for (const entry of coverage) {
        // R4 (task 0624): `deferred` entries intentionally do NOT warn — deferral is a
        // deliberate operator ruling, not drift; only `empty` is a source-empty signal.
        if (entry.status === 'empty') {
            warnings.push({ code: 'source-empty', source: entry.source, detail: '0 messages discovered' });
        }
        if (entry.status === 'degraded') {
            warnings.push({
                code: 'source-degraded',
                source: entry.source,
                detail:
                    `${entry.parseErrors} parse and ${entry.validationErrors} validation error(s) — ` +
                    'source imported with skipped records (task 0504 R2)',
            });
        }
    }
    return warnings;
}

/**
 * Snapshot the executor capability ladder from the project's agent config
 * (feature J8 R2). Each configured executor yields `{ name, tier, order }` with
 * the resolved capability tier (declared or inferred — the same resolution the
 * dispatch path uses) and the executor's array index as `order`. No `executors`
 * block → an empty ladder (the pairings renderer degrades to absence, never a
 * fabricated row).
 */
function buildLadderSnapshot(agentConfig: AgentConfig | undefined): LadderEntry[] {
    const executors = agentConfig?.executors;
    if (executors === undefined || executors.length === 0) return [];
    return executors.map((executor, order) => ({
        name: executor.name,
        tier: getExecutorTier(executor),
        order,
    }));
}

/**
 * Packaged entry the daily-summary adapter calls through the generated inline bundle (task 1178
 * R3): open the history database at `dbPath` and read the day's health. A missing file or a
 * required table absent returns `null` (unavailable) — never a fabricated zero; an existing but
 * empty table returns a measured-zero {@link HistoryHealthReading}. The plugin adapter never
 * opens SQLite itself.
 */
export async function readHistoryHealth(input: { date: string; dbPath: string }): Promise<HistoryHealthReading | null> {
    if (!existsSync(input.dbPath)) {
        return null;
    }
    const db = await openExistingDb(input.dbPath);
    try {
        return await new HistoryService({ getDb: async () => db }).readHistoryHealth({ date: input.date, db });
    } catch {
        return null;
    } finally {
        db.close();
    }
}

// ---------------------------------------------------------------------------
// Artifact writer (R4, R6)
// ---------------------------------------------------------------------------

/** Result of {@link writeArtifact}. */
export interface WriteArtifactResult {
    artifactPath: string;
    sidecarPath: string;
}

/**
 * Write the versioned artifact JSON, stream unbounded error detail to the `.errors.jsonl`
 * sidecar (R6: at most {@link MAX_ERROR_SAMPLES} samples per source stay in the artifact),
 * and refresh the `latest.json` pointer. `--out` overrides the default
 * `.spur/reports/history/<YYYY-MM-DD>/analyze-<digest>.json` path.
 */
export function writeArtifact(artifact: HistoryArtifact, opts: { out?: string; cwd: string }): WriteArtifactResult {
    const { artifactPath, sidecarPath } = resolveArtifactPaths(artifact, opts);
    const { bounded, overflow } = boundCoverage(artifact.coverage);

    mkdirSync(dirname(artifactPath), { recursive: true });
    writeFileSync(artifactPath, JSON.stringify({ ...artifact, coverage: bounded }, null, 2));

    if (overflow.length > 0) {
        mkdirSync(dirname(sidecarPath), { recursive: true });
        writeFileSync(sidecarPath, `${overflow.map((line) => JSON.stringify(line)).join('\n')}\n`);
    }

    if (opts.out === undefined) {
        updateLatestPointer(opts, artifactPath);
    }

    return { artifactPath, sidecarPath };
}

/** Resolve the artifact and sidecar file paths from the selector digest or `--out`. */
function resolveArtifactPaths(
    artifact: HistoryArtifact,
    opts: { out?: string; cwd: string },
): { artifactPath: string; sidecarPath: string } {
    if (opts.out !== undefined) {
        const out = resolve(opts.out);
        return { artifactPath: out, sidecarPath: `${out.replace(/\.json$/, '')}.errors.jsonl` };
    }
    const base = resolve(opts.cwd, '.spur', 'reports', 'history');
    const dateDir = join(base, artifact.generatedAt.slice(0, 10));
    const name = `analyze-${selectorDigest(artifact.selector)}`;
    return { artifactPath: join(dateDir, `${name}.json`), sidecarPath: join(dateDir, `${name}.errors.jsonl`) };
}

/** Cap per-source error samples at {@link MAX_ERROR_SAMPLES}, returning overflow for the sidecar. */
function boundCoverage(coverage: readonly CoverageEntry[]): { bounded: CoverageEntry[]; overflow: unknown[] } {
    const overflow: unknown[] = [];
    const bounded = coverage.map((entry) => {
        const pe = entry.parseErrorSamples;
        const ve = entry.validationErrorSamples;
        for (const sample of pe.slice(MAX_ERROR_SAMPLES)) {
            overflow.push({ source: entry.source, kind: 'parse', sample });
        }
        for (const sample of ve.slice(MAX_ERROR_SAMPLES)) {
            overflow.push({ source: entry.source, kind: 'validation', sample });
        }
        return {
            ...entry,
            parseErrorSamples: pe.slice(0, MAX_ERROR_SAMPLES),
            validationErrorSamples: ve.slice(0, MAX_ERROR_SAMPLES),
        };
    });
    return { bounded, overflow };
}

/** Point `latest.json` at the newest artifact (a symlink, per 0464 R2). */
function updateLatestPointer(opts: { cwd: string }, artifactPath: string): void {
    const base = resolve(opts.cwd, '.spur', 'reports', 'history');
    const latest = join(base, 'latest.json');
    mkdirSync(base, { recursive: true });
    if (existsSync(latest)) unlinkSync(latest);
    symlinkSync(artifactPath, latest);
}

// ---------------------------------------------------------------------------
// Report rendering seam (task 0469)
// ---------------------------------------------------------------------------

/** Where the artifact came from — drives the staleness banner (R7). */
export type ArtifactResolution = 'explicit' | 'pointer';

/** Resolved artifact location + how it was found. */
export interface ResolvedArtifact {
    path: string;
    resolution: ArtifactResolution;
}

/**
 * Resolve the artifact to render. An explicit path wins (R6); otherwise follow
 * the `.spur/reports/history/latest.json` symlink. Returns the resolution so the
 * caller can decide whether to print the staleness banner — the banner is
 * suppressed when the operator named a file (R7).
 */
export function resolveArtifactPath(explicitPath: string | undefined, cwd: string): ResolvedArtifact {
    if (explicitPath !== undefined && explicitPath.length > 0) {
        return { path: resolve(explicitPath), resolution: 'explicit' };
    }
    const latest = resolve(cwd, '.spur', 'reports', 'history', 'latest.json');
    if (!existsSync(latest)) {
        throw new Error(
            `No artifact path given and no latest pointer at ${latest}. ` +
                'Run `spur history analyze` first, or pass an explicit artifact path.',
        );
    }
    // `latest.json` is a symlink to the artifact JSON (0464 R2). Resolve through it.
    const target = readlinkSync(latest);
    const resolved = isAbsolute(target) ? target : resolve(dirname(latest), target);
    if (!existsSync(resolved)) {
        throw new Error(`Latest pointer ${latest} → ${resolved}, but the target does not exist.`);
    }
    return { path: resolved, resolution: 'pointer' };
}

/** Result of {@link runHistoryReport}. */
export interface RunHistoryReportResult {
    /** Rendered stdout report (spend rollup + forensic sections). */
    report: string;
    /** Absolute path of the artifact that was rendered. */
    artifactPath: string;
    /** How the path was resolved — `pointer` enables the staleness banner (R7). */
    resolution: ArtifactResolution;
    /** Path of the `.md` sidecar written next to the artifact (R8). */
    markdownPath: string;
    /** Parsed artifact (for `--json` consumers). */
    artifact: HistoryArtifact;
    /**
     * One banner line naming the applied narrowing and the artifact (task 0564 R3).
     * Null when no narrowing was requested.
     */
    banner: string | null;
}

/**
 * Read, validate, and render a history artifact into a stdout report + `.md`
 * sidecar. This is the FS seam: it never opens the database (R1). Rendering is
 * delegated through the domain report-mode registry (`resolveReportMode`,
 * 0555 R1) — `default` reproduces the legacy {@link renderReport} output; this
 * function owns file resolution, version assertion (R4), sidecar
 * persistence (R8), and render-time narrowing (0564 R3).
 */
export function runHistoryReport(opts: {
    path?: string;
    cwd: string;
    now?: Date;
    mode?: string;
    /** Render-time task narrowing (mirrors `analyze --task`; 0564 R3). */
    task?: string;
    /** Render-time leaderboard depth (mirrors `analyze --top`; 0564 R3). */
    top?: number;
}): RunHistoryReportResult {
    const { path: artifactPath, resolution } = resolveArtifactPath(opts.path, opts.cwd);

    const raw = readFileSync(artifactPath, 'utf8');
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        throw new Error(`Artifact ${artifactPath} is not valid JSON: ${(e as Error).message}`);
    }

    const artifact = parsed as HistoryArtifact;
    assertArtifactVersion(artifact.schemaVersion ?? -1, artifactPath);

    // R3 (0564): narrowing is client-side over the already-loaded artifact — never a
    // database query. A narrowing the artifact cannot answer throws ArtifactNarrowError
    // (exit 1 naming the artifact and the missing dimension), never a silent unfiltered
    // render.
    const narrowed = narrowArtifact(artifact, { task: opts.task, top: opts.top }, artifactPath);
    const banner = narrowed.banner === null ? null : `Narrowed report — ${narrowed.banner} (artifact: ${artifactPath})`;

    const renderer = resolveReportMode(opts.mode ?? 'default');
    const report = renderer(narrowed.artifact);
    const markdown = renderMarkdown(narrowed.artifact, opts.mode);
    // Same basename, `.md` extension (R8) — an extensionless explicit path must
    // yield `<path>.md`, never clobber the artifact itself.
    const markdownPath = artifactPath.endsWith('.json') ? artifactPath.replace(/\.json$/, '.md') : `${artifactPath}.md`;
    writeFileSync(markdownPath, markdown);

    return { report, artifactPath, resolution, markdownPath, artifact: narrowed.artifact, banner };
}
// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function parseSource(value: string): LlmJsonlSource {
    if (SOURCES.includes(value as LlmJsonlSource)) {
        return value as LlmJsonlSource;
    }
    throw new Error(`Invalid history source "${value}". Expected one of: ${SOURCES.join(', ')}`);
}

function parseMode(value: string): ImportMode {
    if (MODES.includes(value as ImportMode)) {
        return value as ImportMode;
    }
    throw new Error(`Invalid history import mode "${value}". Expected one of: ${MODES.join(', ')}`);
}

// ---------------------------------------------------------------------------
// Task 0470 helpers — fan-out exit codes, issue formatting, report pruning
// ---------------------------------------------------------------------------

/**
 * Compute the fan-out exit code (task 0470 R3; degraded semantics task 0504 R2).
 *
 * - `0` — every source clean (ok or empty; no skipped records, no failures).
 * - `1` — every source failed.
 * - `2` — mixed, or any source `degraded` (imported with skipped parse/validation
 *   errors — a partial import must not read as success).
 */
export function computeExitCode(entries: readonly CoverageEntry[]): 0 | 1 | 2 {
    const failed = entries.filter((e) => e.status === 'failed').length;
    const degraded = entries.filter((e) => e.status === 'degraded').length;
    if (failed === 0 && degraded === 0) return 0;
    if (failed === entries.length) return 1;
    return 2;
}

/** Render an {@link ImportIssue} as a compact `sourceFile:sourceLine: reason` sample. */
export function formatIssue(issue: ImportIssue): string {
    return `${issue.sourceFile}:${issue.sourceLine}: ${issue.reason}`;
}

/**
 * Prune history report directories older than `retentionDays` (task 0470 R6). Scans
 * `.spur/reports/history/` for `YYYY-MM-DD` directory names, deletes those whose date is
 * before the cutoff, and returns the pruned names (oldest first). Non-date entries are
 * skipped silently. Never throws — a failed `rmSync` is ignored (best-effort cleanup).
 *
 * @param cwd project root containing `.spur/reports/history/`.
 * @param retentionDays number of days to retain (default {@link REPORT_RETENTION_DAYS}).
 * @param now injection point for tests.
 */
export function pruneReports(
    cwd: string,
    retentionDays: number = REPORT_RETENTION_DAYS,
    now: Date = new Date(),
): string[] {
    const dir = join(cwd, '.spur', 'reports', 'history');
    let entries: string[];
    try {
        entries = readdirSync(dir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .map((e) => e.name);
    } catch {
        return []; // dir absent — nothing to prune
    }

    const cutoff = new Date(now);
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - retentionDays);

    const pruned: string[] = [];
    for (const name of entries) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue;
        const entryDate = new Date(`${name}T00:00:00`);
        if (entryDate >= cutoff) continue;
        try {
            rmSync(join(dir, name), { recursive: true, force: true });
            pruned.push(name);
        } catch {
            // best-effort: a stuck prune must not abort the daily run
        }
    }
    return pruned.sort((a, b) => a.localeCompare(b));
}

/**
 * The authored-surface inventory for the artifact (task 1399 R2): plugin commands and skills named
 * as E93 records them (`sp:<name>`). Absent plugin dirs yield an empty inventory, never a throw —
 * a project without the plugin has no authored surfaces to measure.
 */
function surfaceInventory(): Array<{ kind: 'command' | 'skill'; name: string }> {
    const commandsDir = findPluginsSpCommandsDir();
    if (commandsDir === null) return [];
    const items: Array<{ kind: 'command' | 'skill'; name: string }> = [];
    try {
        for (const entry of readdirSync(commandsDir, { withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
            items.push({ kind: 'command', name: `sp:${entry.name.slice(0, -'.md'.length)}` });
        }
        const skillsDir = join(dirname(commandsDir), 'skills');
        for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            items.push({ kind: 'skill', name: `sp:${entry.name}` });
        }
    } catch {
        // A partially readable plugin dir yields what was read; the report states the gap.
        return items;
    }
    return items;
}
