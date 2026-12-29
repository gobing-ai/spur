import type { SystemEventRow } from '@gobing-ai/spur-domain';
import { normalizeProjectPath } from './project-registry';
import type { DispatchHoldReason, StrategyRuntime, TickReport } from './strategy-runtime';

/**
 * The foreground fleet loop (G76 task 1343, ADR-149): `/sp:dev-run --all --schedule parallel` is a thin
 * client of the same fenced tick the fleet serves, not a second implementation of lanes, landing
 * or evidence. It ticks until the frozen set is done, the fence moves, or the idle budget runs out.
 */

/** Holds that mean work is still in progress, so a dispatchless tick is not idleness. */
const WORKING_HOLDS: ReadonlySet<DispatchHoldReason> = new Set<DispatchHoldReason>([
    'dispatch-in-flight',
    'writer-cap',
    'file-overlap',
    'awaiting-integration',
    'integration-conflict',
    'rest-after-drain',
]);

/** One tick's outcome plus the loop's own bookkeeping. */
export interface ForegroundTick {
    tick: number;
    report: TickReport;
    /** Tasks seen dispatched so far — the report names them without re-reading the corpus. */
    dispatched: string[];
}

/** How the loop runs: its fence binding, its stop conditions and its tick cadence. */
export interface ForegroundLoopOptions {
    /** Aborting stops the loop at the next boundary; the run is never cancelled mid-tick. */
    signal?: AbortSignal;
    /**
     * Stop after this many consecutive ticks that dispatched nothing. A batch client ticks a
     * fixed set, so an idle streak means the set finished or is stuck — never a reason to spin.
     */
    maxIdleTicks?: number;
    /** The orchestrator binding the fence checks (`spur agent`/`serve` owns it otherwise). */
    ownerEpoch: number;
    orchestratorId: string;
    /** Verify the orchestrator claim still belongs to this host; false ends the loop. */
    healthy?: () => Promise<boolean>;
    /** Hard bound on ticks, so a project that never settles cannot hold the client forever. */
    maxTicks?: number;
    /** Pause between ticks; 0 in tests. */
    tickIntervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
}

/** Why the loop ended — one line, never a stack trace. */
export type ForegroundLoopEnd = 'fence-lost' | 'idle' | 'aborted' | 'bounded' | 'dispatched';

/** One yielded iteration: the tick plus the loop's end reason on the final entry. */
export type ForegroundIteration = ForegroundTick & { end?: ForegroundLoopEnd };

/**
 * Tick the fenced strategy in the foreground (design §"Client loop"). Yields one entry per tick;
 * ends when the idle budget is exhausted, an abort arrives, or the fence moves to another host.
 */
export async function* runForegroundTicks(
    projectPath: string,
    runtime: Pick<StrategyRuntime, 'tick' | 'observe'>,
    options: ForegroundLoopOptions,
): AsyncIterable<ForegroundTick & { end?: ForegroundLoopEnd }> {
    const normalized = normalizeProjectPath(projectPath);
    const maxIdle = options.maxIdleTicks ?? 3;
    const maxTicks = options.maxTicks ?? 1_000;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const dispatched: string[] = [];
    let idle = 0;
    for (let tick = 1; tick <= maxTicks; tick++) {
        if (options.signal?.aborted === true) {
            yield { tick, report: { dispatched: [], holds: [] }, dispatched, end: 'aborted' };
            return;
        }
        // The fence is checked BEFORE the tick, so a host that lost it never dispatches.
        if (options.healthy !== undefined && !(await options.healthy())) {
            yield { tick, report: { dispatched: [], holds: [] }, dispatched, end: 'fence-lost' };
            return;
        }
        const report = await runtime.tick(normalized, {
            ownerEpoch: options.ownerEpoch,
            orchestratorId: options.orchestratorId,
        });
        for (const decision of report.dispatched) if (decision.taskId !== undefined) dispatched.push(decision.taskId);
        // A receipt settles the previous dispatch; observing here keeps the loop self-contained.
        await runtime.observe(normalized, { ownerEpoch: options.ownerEpoch });
        // A dispatchless tick is only idle when nothing is still working: a busy member, a lane at
        // the cap or a pending landing all dispatch nothing yet keep the batch alive, and counting
        // them as idle would end a batch client while its pipelines still run.
        const working = report.holds.some((hold) => WORKING_HOLDS.has(hold.reason));
        idle = report.dispatched.length === 0 && !working ? idle + 1 : 0;
        // The hard bound wins over a still-working set: a client must never own the process forever.
        const end = idle >= maxIdle ? 'idle' : tick >= maxTicks ? 'bounded' : undefined;
        yield { tick, report, dispatched, ...(end !== undefined ? { end } : {}) };
        if (end !== undefined) return;
        if (options.tickIntervalMs !== undefined && options.tickIntervalMs > 0) await sleep(options.tickIntervalMs);
    }
}

/**
 * The fleet-less refusal (R3). Parallel mode needs an enabled fleet with at least one coder
 * member and `maxWriters`; without one it refuses and names the fix instead of falling back to a
 * serial run or inventing ephemeral members.
 */
export function parallelRefusal(
    fleet: {
        enabled?: boolean;
        maxWriters?: number;
        members?: Array<{ role?: string }>;
    } | null,
): string | null {
    if (fleet === null || fleet.enabled !== true) {
        return 'parallel mode needs an enabled fleet (agent.fleet.enabled, agent.fleet.members); declare one, or run --mode sequential';
    }
    if ((fleet.members ?? []).filter((member) => member.role === undefined || member.role === 'coder').length === 0) {
        return 'parallel mode needs at least one coder member in agent.fleet.members; declare one, or run --mode sequential';
    }
    if (fleet.maxWriters === undefined) {
        return 'parallel mode needs agent.fleet.maxWriters (1 = one lane, 2+ = concurrent lanes); set it, or run --mode sequential';
    }
    return null;
}

/** One rendered row of the fleet batch report, projected from the event ledger. */
export interface FleetReportRow {
    at: string;
    event: string;
    wbs: string;
    detail: string;
}

/**
 * Project `fleet.*` events into the batch report's rows (R2). The ledger is the evidence: a
 * landed slice, a retained lane and a conflict all read the same way, and a dispatch that produced
 * no event cannot appear as progress.
 */
export function fleetReportRows(events: SystemEventRow[]): FleetReportRow[] {
    const rows: FleetReportRow[] = [];
    for (const event of events) {
        const payload = JSON.parse(event.payload_json ?? '{}') as {
            wbs?: unknown;
            attempt?: unknown;
            reason?: unknown;
            baseAfter?: unknown;
            path?: unknown;
        };
        if (typeof payload.wbs !== 'string') continue;
        const attempt = typeof payload.attempt === 'number' ? payload.attempt : null;
        const detail =
            event.event_name === 'fleet.task.integrated'
                ? `landed${typeof payload.baseAfter === 'string' ? ` at ${payload.baseAfter.slice(0, 7)}` : ''}`
                : typeof payload.reason === 'string'
                  ? payload.reason
                  : typeof payload.path === 'string'
                    ? payload.path
                    : '';
        rows.push({
            at: event.occurred_at,
            event: event.event_name,
            wbs: typeof attempt === 'number' ? `${payload.wbs} #${attempt}` : payload.wbs,
            detail,
        });
    }
    return rows.sort((a, b) => a.at.localeCompare(b.at) || a.wbs.localeCompare(b.wbs));
}

/** The batch report's markdown body: one line per ledger row, no prose summary of its own. */
export function renderFleetBatchReport(rows: FleetReportRow[]): string {
    if (rows.length === 0) return 'No fleet events were recorded for this batch.\n';
    const lines = rows.map(
        (row) => `- ${row.at} ${row.event} ${row.wbs}${row.detail === '' ? '' : ` — ${row.detail}`}`,
    );
    return `${lines.join('\n')}\n`;
}

/** Frozen run-local batch context (G81 1514 R1/R2); never persisted to fleet config. */
export interface ForegroundBatchContext {
    orderedTaskIds: readonly string[];
    maxWriters: number;
    executor: 'host' | 'fleet';
    batchId: string;
}

/** Terminal per-task outcome from a foreground batch dispatch. */
export interface ForegroundBatchOutcome {
    wbs: string;
    status: 'done' | 'failed' | 'skipped' | 'paused';
    reason?: string;
}

/** Minimal task row shape read from the supplied TaskService.list port. */
export interface ForegroundTaskRow {
    wbs: string;
    status: string;
    dependencies?: readonly string[];
}

/** Ports for {@link runForegroundBatch} — host or fleet dispatch without mutating fleet config. */
export interface ForegroundBatchDeps {
    listTasks: () => Promise<readonly ForegroundTaskRow[]>;
    dispatchTask: (wbs: string) => Promise<ForegroundBatchOutcome>;
    healthy?: () => Promise<boolean>;
    signal?: AbortSignal;
    keepGoing?: boolean;
}

/** Terminal outcome and per-task results returned by {@link runForegroundBatch}. */
export interface ForegroundBatchResult {
    batchId: string;
    end: 'completed' | 'halted' | 'fence-lost' | 'aborted' | 'paused';
    outcomes: ForegroundBatchOutcome[];
}

/**
 * Drive a frozen sequential/bounded batch over the foreground tick/observe contract (G81 1514).
 * Filters candidates strictly to `context.orderedTaskIds`, dispatches only tasks whose in-batch
 * prerequisites finished `done` (skipping those whose prerequisite failed or was skipped, and the
 * rest when none can become ready), fills each round up to `maxWriters` (cap=1 for sequential),
 * and supports fleet-less `executor: 'host'`.
 */
export async function runForegroundBatch(
    context: ForegroundBatchContext,
    deps: ForegroundBatchDeps,
): Promise<ForegroundBatchResult> {
    const allowed = new Set(context.orderedTaskIds);
    const pending = [...allowed];
    const outcomes: ForegroundBatchOutcome[] = [];
    const doneSet = new Set<string>();
    const failedSet = new Set<string>();
    const skippedSet = new Set<string>();
    const cap = Math.max(1, context.maxWriters);
    const rows = (await deps.listTasks()).filter((row) => allowed.has(row.wbs));
    const byWbs = new Map(rows.map((row) => [row.wbs, row]));
    // Prerequisites outside the frozen batch are batch preparation's concern, not this loop's.
    const batchDeps = (wbs: string): string[] => (byWbs.get(wbs)?.dependencies ?? []).filter((dep) => allowed.has(dep));

    while (pending.length > 0) {
        if (deps.signal?.aborted === true) {
            return { batchId: context.batchId, end: 'aborted', outcomes };
        }
        if (deps.healthy !== undefined && !(await deps.healthy())) {
            return { batchId: context.batchId, end: 'fence-lost', outcomes };
        }
        // Unmet prerequisites propagate through the batch until every reachable dependent is skipped.
        let changed = true;
        while (changed) {
            changed = false;
            for (const wbs of [...pending]) {
                const unmet = batchDeps(wbs).find((dep) => failedSet.has(dep) || skippedSet.has(dep));
                if (unmet === undefined) continue;
                pending.splice(pending.indexOf(wbs), 1);
                outcomes.push({
                    wbs,
                    status: 'skipped',
                    reason: `dependency ${unmet} ${failedSet.has(unmet) ? 'failed' : 'skipped'}`,
                });
                skippedSet.add(wbs);
                changed = true;
            }
        }
        const ready = pending.filter((wbs) => batchDeps(wbs).every((dep) => doneSet.has(dep)));
        if (ready.length === 0) {
            // Nothing can become ready (e.g. a dependency cycle): skip the rest, naming an unmet prerequisite.
            for (const wbs of pending) {
                const unmet = batchDeps(wbs).find((dep) => !doneSet.has(dep));
                if (unmet === undefined) continue;
                outcomes.push({ wbs, status: 'skipped', reason: `dependency ${unmet} not done` });
            }
            return { batchId: context.batchId, end: 'completed', outcomes };
        }
        const group = ready.slice(0, cap);
        for (const wbs of group) pending.splice(pending.indexOf(wbs), 1);
        const groupOutcomes = await Promise.all(group.map((wbs) => deps.dispatchTask(wbs)));
        for (const outcome of groupOutcomes) {
            outcomes.push(outcome);
            if (outcome.status === 'done') doneSet.add(outcome.wbs);
            if (outcome.status === 'skipped') skippedSet.add(outcome.wbs);
            if (outcome.status === 'failed') {
                failedSet.add(outcome.wbs);
                if (deps.keepGoing !== true) {
                    return { batchId: context.batchId, end: 'halted', outcomes };
                }
            }
            if (outcome.status === 'paused') {
                return { batchId: context.batchId, end: 'paused', outcomes };
            }
        }
    }
    return { batchId: context.batchId, end: 'completed', outcomes };
}
