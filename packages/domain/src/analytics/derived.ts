/**
 * Derived variables computed from raw forensic queries (task 0554).
 *
 * The registry pattern lets each metric be a pure function of the query rows and the
 * results accumulated so far. Metrics run in registration order; later metrics read
 * results left by earlier ones (bottlenecks reads timeDecomposition). This keeps the
 * dependency chain explicit and testable without a DI graph.
 */

import type { ArtifactSelector, ArtifactWarning } from './artifact';

// ---------------------------------------------------------------------------
// Result types — the DerivedVariables attached to the artifact
// ---------------------------------------------------------------------------

/** A single lifecycle phase extracted from todo-tool calls.
 *
 * A boundary that was never observed in the todo signal is `null` (0677): absent, not
 * fabricated from an unrelated timestamp. Phases with any null boundary carry no
 * elapsed duration; phases with both boundaries observed but out of order are
 * excluded and counted in `PhaseResult.invalidPhaseCount` (0677 R1).
 */
export interface Phase {
    name: string;
    startedAt: string | null;
    endedAt: string | null;
    /** Always `'todo'` for now — todo-tool args are the only phase signal source. */
    source: 'todo';
}

/** Phase support + extracted phases. */
export interface PhaseResult {
    /** `'supported'` if any todo-tool calls with args_raw exist; `'unsupported'` otherwise. */
    phaseSupport: 'supported' | 'unsupported';
    phases: Phase[];
    /** Phases excluded because both observed boundaries are out of order (0677 R1). */
    invalidPhaseCount: number;
}

/** Per-session / aggregate time decomposition (ms). */
export interface TimeDecomposition {
    /** Sum of assistant `duration_ms`. Null when no assistant duration was measured (0677 R3) —
     * absent, never a fabricated zero. */
    llmMs: number | null;
    /** Sum of tool `duration_ms`. Same absent-not-zero rule as `llmMs` (0677 R3). */
    toolMs: number | null;
    /** Wall-clock idle (remainder when all durations measured). */
    idleMs: number;
    /** Remainder when some durations were NULL/unmeasured. */
    unattributedMs: number;
    /** Total wall-clock span across sessions: MAX(ts) - MIN(ts). */
    spanMs: number;
    /** Sessions excluded from the span math (sentinel-only or non-ISO timestamps). */
    spanExcludedSessions: number;
    bySource?: Record<
        string,
        {
            assistantDurationUnmeasured: number;
            toolDurationUnmeasured: number;
            spanExcludedSessions: number;
            unattributedMs: number;
        }
    >;
    /**
     * Measured llm+tool duration on sessions excluded from the span math (additive, task 1660).
     * An accounting residual — never clipped from the cumulative measurements.
     */
    excludedMeasuredMs?: number;
    /**
     * Measured llm+tool duration in a valid span exceeding that span (additive, task 1660).
     * An accounting residual (overlap, clipped boundary, or imperfect measurement hypothesis),
     * never a proven physical-overlap attribution.
     */
    validSpanExcessMs?: number;
}

/** Ranked bottleneck entry. */
export interface Bottleneck {
    label: string;
    ms: number;
    /** `ms / spanMs`, clamped to [0, 1] — legacy nonexclusive wall-ratio. */
    share: number;
    /** `ms / sum(component durations)` (0 when the denominator is empty) — additive task 1660. */
    accountedShare?: number;
}

/** Derived variables block attached to the artifact. */
export interface DerivedVariables {
    phases: PhaseResult;
    timeDecomposition: TimeDecomposition;
    bottlenecks: Bottleneck[];
}

// ---------------------------------------------------------------------------
// Query row types — shapes returned by forensic-query.ts
// ---------------------------------------------------------------------------

/** Per-session timing span (MIN/MAX ts + assistant duration sums). */
export interface SessionSpanRow {
    sessionId: string;
    source: string;
    firstTs: string | null;
    lastTs: string | null;
    assistantDurationMs: number | null;
    assistantDurationUnmeasured: number;
}

/** Per-session tool duration sums. */
export interface SessionToolDurationRow {
    sessionId: string;
    source: string;
    toolDurationMs: number | null;
    toolDurationUnmeasured: number;
}

/** A todo-tool call row with args_raw + message timestamp. */
export interface TodoToolCallRow {
    sessionId: string;
    source: string;
    ts: string;
    toolName: string;
    argsRaw: string;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** Inputs shared by every metric function. */
export interface MetricContext {
    readonly sessionSpans: readonly SessionSpanRow[];
    readonly sessionTools: readonly SessionToolDurationRow[];
    readonly todoCalls: readonly TodoToolCallRow[];
    /** Mutable results — later metrics read earlier metrics' output. */
    readonly results: DerivedVariables;
}

/** A metric computes into `ctx.results`; no return value. */
export type MetricFn = (ctx: MetricContext) => void;

/**
 * Ordered registry of metric functions. Metrics run in registration order; the
 * `compute()` entry point seeds fresh results then folds each metric over them.
 */
export class MetricRegistry {
    private readonly fns: MetricFn[] = [];

    register(name: string, fn: MetricFn): this {
        // Name is for debuggability / future introspection; not used for dispatch.
        void name;
        this.fns.push(fn);
        return this;
    }

    compute(
        sessionSpans: readonly SessionSpanRow[],
        sessionTools: readonly SessionToolDurationRow[],
        todoCalls: readonly TodoToolCallRow[],
    ): DerivedVariables {
        const ctx: MetricContext = {
            sessionSpans,
            sessionTools,
            todoCalls,
            results: emptyDerived(),
        };
        for (const fn of this.fns) {
            fn(ctx);
        }
        return ctx.results;
    }
}

/** Factory for the default-empty derived block. */
export function emptyDerived(): DerivedVariables {
    return {
        phases: { phaseSupport: 'unsupported', phases: [], invalidPhaseCount: 0 },
        timeDecomposition: {
            llmMs: null,
            toolMs: null,
            idleMs: 0,
            unattributedMs: 0,
            spanMs: 0,
            spanExcludedSessions: 0,
        },
        bottlenecks: [],
    };
}

// ---------------------------------------------------------------------------
// Phase extraction
// ---------------------------------------------------------------------------

/** A todo item — content + status — extracted from a tool call's args. */
interface TodoItem {
    content: string;
    status: string;
}

/**
 * Parse todo items from `args_raw` JSON. Shapes per source (task 0578 R3):
 * - Claude / OMP todo_write / Grok / OpenCode: `{ todos: [{ content, status }] }`
 * - Codex: `{ plan: [{ step, status }] }`
 * - Pi: `{ todoList: [{ title, status }] }` (statuses use hyphens: `in-progress`)
 * - OMP `todo`: `{ ops: [...] }` — `start`/`done` carry `task`; `init`/`append`
 *   introduce items via `list:[{phase,items}]` / `items`.
 */
export function parseTodoItems(source: string, argsRaw: string): TodoItem[] {
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(argsRaw) as Record<string, unknown>;
    } catch {
        return [];
    }

    if (source === 'codex') return itemsFromList(parsed.plan, 'step');
    if (source === 'pi') return itemsFromList(parsed.todoList, 'title');
    if (source === 'omp' && Array.isArray(parsed.ops)) return itemsFromOps(parsed.ops);
    return itemsFromList(parsed.todos, 'content');
}

/** Normalize a `todos`/`plan`/`todoList` array; `in-progress` → `in_progress` for Pi. */
function itemsFromList(list: unknown, nameKey: string): TodoItem[] {
    const items: TodoItem[] = [];
    if (!Array.isArray(list)) return items;
    for (const entry of list) {
        if (typeof entry !== 'object' || entry === null) continue;
        const rec = entry as Record<string, unknown>;
        const content = rec[nameKey];
        if (typeof content !== 'string' || content.length === 0) continue;
        const status = typeof rec.status === 'string' ? rec.status.replaceAll('-', '_') : '';
        items.push({ content, status });
    }
    return items;
}

/** Flatten OMP `todo` ops into items: `start`/`done` mutate one task, `init`/`append` introduce. */
function itemsFromOps(ops: readonly unknown[]): TodoItem[] {
    const items: TodoItem[] = [];
    const push = (content: unknown, status: string): void => {
        if (typeof content === 'string' && content.length > 0) items.push({ content, status });
    };
    const pushAll = (list: unknown): void => {
        if (Array.isArray(list)) for (const item of list) push(item, 'pending');
    };
    for (const op of ops) {
        if (typeof op !== 'object' || op === null) continue;
        const rec = op as Record<string, unknown>;
        if (rec.op === 'start') push(rec.task, 'in_progress');
        else if (rec.op === 'done') push(rec.task, 'completed');
        else if (rec.op === 'init' || rec.op === 'append') {
            if (Array.isArray(rec.list)) {
                for (const phase of rec.list) {
                    if (typeof phase === 'object' && phase !== null) {
                        pushAll((phase as Record<string, unknown>).items);
                    }
                }
            }
            pushAll(rec.items);
        }
    }
    return items;
}

/**
 * Extract lifecycle phases from todo-tool calls. Process chronologically per session;
 * for each distinct content string, track the first `in_progress` timestamp (startedAt)
 * and the first `completed` timestamp (endedAt). An unobserved boundary is `null` —
 * the old `lastCallTs` substitution fabricated reversals (0677 R2): an item that
 * completed without ever being `in_progress` got a LATE start from the session's last
 * todo-call and an EARLY end from its own completion.
 *
 * Returns invalidPhaseCount alongside: a phase whose two OBSERVED boundaries are still
 * out of order is a genuinely anomalous source record — excluded (never a positive
 * interval) and counted rather than silently dropped or emitted (0677 R1).
 */
export function extractPhases(todoCalls: readonly TodoToolCallRow[]): { phases: Phase[]; invalidPhaseCount: number } {
    // Group by session, already ordered by session_id, ts from the query.
    const sessions = new Map<string, TodoToolCallRow[]>();
    for (const call of todoCalls) {
        let arr = sessions.get(call.sessionId);
        if (!arr) {
            arr = [];
            sessions.set(call.sessionId, arr);
        }
        arr.push(call);
    }

    const phases: Phase[] = [];
    let invalidPhaseCount = 0;

    for (const [, calls] of sessions) {
        // Track per-content first-seen timestamps.
        const started = new Map<string, string>(); // content → first in_progress ts
        const ended = new Map<string, string>(); // content → first completed ts
        const seen = new Set<string>(); // all contents seen in this session

        for (const call of calls) {
            const items = parseTodoItems(call.source, call.argsRaw);
            for (const item of items) {
                seen.add(item.content);
                if (item.status === 'in_progress' && !started.has(item.content)) {
                    started.set(item.content, call.ts);
                }
                if (item.status === 'completed' && !ended.has(item.content)) {
                    ended.set(item.content, call.ts);
                }
            }
        }

        for (const content of seen) {
            const s = started.get(content) ?? null;
            const e = ended.get(content) ?? null;
            if (s !== null && e !== null && Date.parse(e) < Date.parse(s)) {
                invalidPhaseCount += 1;
                continue;
            }
            phases.push({ name: content, startedAt: s, endedAt: e, source: 'todo' });
        }
    }

    return { phases, invalidPhaseCount };
}

// ---------------------------------------------------------------------------
// Metric implementations
// ---------------------------------------------------------------------------

/** Metric: phase support + phase extraction from todo-tool calls. */
function phasesMetric(ctx: MetricContext): void {
    if (ctx.todoCalls.length === 0) {
        ctx.results.phases = { phaseSupport: 'unsupported', phases: [], invalidPhaseCount: 0 };
        return;
    }
    const { phases, invalidPhaseCount } = extractPhases(ctx.todoCalls);
    const phaseSupport = phases.length > 0 || invalidPhaseCount > 0 ? 'supported' : 'unsupported';
    ctx.results.phases = { phaseSupport, phases, invalidPhaseCount };
}

/** Metric: per-session time decomposition, aggregated across sessions. */
function decompositionMetric(ctx: MetricContext): void {
    // Build a lookup from sessionTools keyed by sessionId+source for fast join.
    const toolMap = new Map<string, SessionToolDurationRow>();
    for (const row of ctx.sessionTools) {
        toolMap.set(`${row.sessionId}\0${row.source}`, row);
    }

    let llmMs: number | null = null;
    let toolMs: number | null = null;
    let idleMs = 0;
    let unattributedMs = 0;
    let spanMs = 0;
    let excludedMeasuredMs = 0;
    let validSpanExcessMs = 0;

    let spanExcludedSessions = 0;
    const bySource: NonNullable<TimeDecomposition['bySource']> = Object.create(null);

    for (const span of ctx.sessionSpans) {
        const ms = new Date(span.lastTs ?? NaN).getTime() - new Date(span.firstTs ?? NaN).getTime();

        const llm = span.assistantDurationMs; // null = no measured assistant duration in this session
        const llmUnmeasured = span.assistantDurationUnmeasured;
        const key = `${span.sessionId}\0${span.source}`;
        const toolRow = toolMap.get(key);
        const tool = toolRow?.toolDurationMs ?? null; // null = no measured tool duration
        const toolUnmeasured = toolRow?.toolDurationUnmeasured ?? 0;
        const coverage = bySource[span.source] ?? {
            assistantDurationUnmeasured: 0,
            toolDurationUnmeasured: 0,
            spanExcludedSessions: 0,
            unattributedMs: 0,
        };
        bySource[span.source] = coverage;
        coverage.assistantDurationUnmeasured += llmUnmeasured;
        coverage.toolDurationUnmeasured += toolUnmeasured;

        // Measured durations survive a broken span — only the span-derived remainder is dropped.
        // Absence stays null (0677 R3): a session whose assistant/tool rows carry no measured
        // duration contributes absence, never a fabricated zero, to the component sum.
        if (llm !== null) llmMs = (llmMs ?? 0) + llm;
        if (tool !== null) toolMs = (toolMs ?? 0) + tool;
        const measured = (llm ?? 0) + (tool ?? 0);

        // Null bounds (sentinel-only session) or a non-finite/non-positive span (NaN <= 0 is false,
        // so the old guard let it through): exclude from the span math, count it, move on.
        // Measured durations survive the exclusion as an explicit accounting residual (task 1660).
        if (!Number.isFinite(ms) || ms <= 0) {
            excludedMeasuredMs += measured;
            spanExcludedSessions++;
            coverage.spanExcludedSessions++;
            continue;
        }
        spanMs += ms;
        if (measured > ms) validSpanExcessMs += measured - ms;

        const remainder = Math.max(0, ms - measured);
        if (llmUnmeasured > 0 || toolUnmeasured > 0) {
            unattributedMs += remainder;
            coverage.unattributedMs += remainder;
        } else {
            idleMs += remainder;
        }
    }

    ctx.results.timeDecomposition = {
        llmMs,
        toolMs,
        idleMs,
        unattributedMs,
        spanMs,
        spanExcludedSessions,
        bySource,
        excludedMeasuredMs,
        validSpanExcessMs,
    };
}

/** Metric: rank bottlenecks by ms descending, computed from timeDecomposition. */
function bottlenecksMetric(ctx: MetricContext): void {
    const { llmMs, toolMs, idleMs, unattributedMs, spanMs } = ctx.results.timeDecomposition;
    const entries: Array<{ label: string; ms: number }> = [
        ...(llmMs !== null ? [{ label: 'llm', ms: llmMs }] : []),
        ...(toolMs !== null ? [{ label: 'tool', ms: toolMs }] : []),
        { label: 'idle', ms: idleMs },
        { label: 'unattributed', ms: unattributedMs },
    ];
    const accountedTotal = (llmMs ?? 0) + (toolMs ?? 0) + idleMs + unattributedMs;

    ctx.results.bottlenecks = entries
        .filter((e) => e.ms > 0)
        .sort((a, b) => b.ms - a.ms)
        .map((e) => ({
            label: e.label,
            ms: e.ms,
            share: spanMs > 0 ? Math.min(1, e.ms / spanMs) : 0,
            accountedShare: accountedTotal > 0 ? e.ms / accountedTotal : 0,
        }));
}

// ---------------------------------------------------------------------------
// Default registry factory
// ---------------------------------------------------------------------------

/**
 * The default metric set. Order matters: phases and decomposition are independent,
 * but bottlenecks reads decomposition results.
 */
export function createDefaultRegistry(): MetricRegistry {
    return new MetricRegistry()
        .register('phases', phasesMetric)
        .register('decomposition', decompositionMetric)
        .register('bottlenecks', bottlenecksMetric);
}

// ---------------------------------------------------------------------------
// Artifact integration
// ---------------------------------------------------------------------------

/**
 * Compute derived variables and any associated warnings from the raw query rows.
 * Called by `history-service.analyze()` alongside the existing fold pipeline.
 */
export function computeDerived(
    sessionSpans: readonly SessionSpanRow[],
    sessionTools: readonly SessionToolDurationRow[],
    todoCalls: readonly TodoToolCallRow[],
): DerivedVariables {
    return createDefaultRegistry().compute(sessionSpans, sessionTools, todoCalls);
}

/**
 * Produce warnings for the derived block. Currently only flags unmeasured durations
 * that inflated `unattributedMs` — the signal that the source lacks per-tool timing.
 */
/**
 * Produce warnings for the derived block. Currently only flags unmeasured durations
 * that inflated `unattributedMs` — the signal that the source lacks per-tool timing.
 * The detail names `stepSupport` (0677 R5): an instrumentation gap must be readable
 * as one, not as a workload category.
 */
export function derivedWarnings(derived: DerivedVariables): ArtifactWarning[] {
    const warnings: ArtifactWarning[] = [];
    if (derived.timeDecomposition.unattributedMs > 0) {
        warnings.push({
            code: 'derived-unattributed-time',
            detail: `${derived.timeDecomposition.unattributedMs}ms could not be attributed to llm/tool/idle because some durations were unmeasured. Check the stepSupport matrix for per-source coverage before treating this as workload.`,
        });
    }
    return warnings;
}

// Re-export the selector type for callers that import from this module.
export type { ArtifactSelector };
