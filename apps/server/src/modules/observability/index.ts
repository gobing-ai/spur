import {
    collectDecisionCatalog,
    configuredSecretValues,
    DecisionLogQueryService,
    type DecisionLogQuerySpec,
    InvalidWorkflowRunIdError,
    OperationTraceService,
    readUnattributedMcpFailures,
    registeredDecisionPaths,
    resolveRetentionQuotas,
    summarizeProjectOutcome,
    type ToolUseEvent,
} from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type {
    ObservabilityRetention,
    ObservabilitySummaryResponse,
    UnattributedMcpFailure,
} from '@gobing-ai/spur-contracts';
import {
    CoordinationRunDao,
    DECISION_LOG_RETENTION_ROWS,
    DecisionLogDao,
    operationalA2aSummary,
    operationalMcpSummary,
    operationalWorkflowSummary,
    queueJobKpis,
    type RoutingSummaryQuery,
    RunDao,
    roleTokenSummary,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import type { Context, Hono } from 'hono';
import type { ServerContext } from '../../context';
import { isApiStreamStillAuthorized as stillAuthorized } from '../../middleware/api-auth';
import { eventRetentionConfig } from '../../server-config';
import { buildOpDoneDeps } from '../a2a';
import { systemEventCatalogEntry } from '../events/event-names';
import { enqueueSseFrame, sendSseKeepalive, sseKeepaliveIntervalMs } from '../sse/stream-helpers';
import type { ServerModule } from '../types';

/** Process-local ledger watcher (lazy, shared across SSE clients). */
interface LedgerWatcher {
    stop(): void;
    start(): void;
    subscribe(listener: (event: Omit<ToolUseEvent, 'seq'>) => void): () => void;
    pollNewBytes(): void;
}

let ledgerWatcher: LedgerWatcher | undefined;
let ledgerWatcherLoad: Promise<LedgerWatcher> | undefined;
let watcherPath: string | undefined;
let ledgerWatcherFactoryForTests: ((path: string) => Promise<LedgerWatcher>) | undefined;

/**
 * Lazy shared watcher for the ledger path (tests may call
 * {@link TokenLedgerWatcher.pollNewBytes} on the returned instance).
 */
export async function getLedgerWatcher(path: string): Promise<LedgerWatcher> {
    if (watcherPath === path) {
        if (ledgerWatcher) return ledgerWatcher;
        if (ledgerWatcherLoad) return ledgerWatcherLoad;
    }

    ledgerWatcher?.stop();
    ledgerWatcher = undefined;
    watcherPath = path;

    // Node-only implementation: defer loading node:fs until a local server
    // actually opens the ledger SSE route. Worker bootstrap never loads it.
    const load = ledgerWatcherFactoryForTests
        ? ledgerWatcherFactoryForTests(path)
        : import('@gobing-ai/spur-app').then(({ TokenLedgerWatcher }) => {
              const watcher = new TokenLedgerWatcher({ ledgerPath: path });
              watcher.start();
              return watcher;
          });
    ledgerWatcherLoad = load;

    const watcher = await load;
    if (watcherPath === path && ledgerWatcherLoad === load) {
        ledgerWatcher = watcher;
        ledgerWatcherLoad = undefined;
    } else {
        watcher.stop();
    }
    return watcher;
}

/** Test helper: override watcher creation so race tests do not contend on OS fs.watch teardown. */
export function setLedgerWatcherFactoryForTests(factory?: (path: string) => Promise<LedgerWatcher>): void {
    ledgerWatcherFactoryForTests = factory;
}

/** Test helper: drop the process-local watcher so the next stream bind is clean. */
export function resetLedgerWatcherForTests(): void {
    try {
        ledgerWatcher?.stop();
    } catch {
        /* ignore */
    }
    ledgerWatcher = undefined;
    ledgerWatcherLoad = undefined;
    watcherPath = undefined;
    ledgerWatcherFactoryForTests = undefined;
}

/** SSE payload for one ledger append (pure — unit-testable). */
export function toolUseSsePayload(event: Omit<ToolUseEvent, 'seq'>): {
    type: 'tool-use';
    occurredAt: string;
    event: Omit<ToolUseEvent, 'seq'>;
} {
    return {
        type: 'tool-use',
        occurredAt: event.ts,
        event,
    };
}

function handleProcesses(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const snapshot = await ctx.processInventory().snapshot();
            return c.json(snapshot);
        } catch (err) {
            if (err instanceof Error && 'code' in err && err.code === 'UNSUPPORTED_PLATFORM') {
                return c.json({ error: err.message, code: err.code }, 501);
            }
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

function handleToolUseGet(ctx: ServerContext) {
    return (c: Context) => {
        try {
            const limitParam = c.req.query('limit');
            let limitRaw: number | undefined;
            if (limitParam !== undefined) {
                const parsed = Number.parseInt(limitParam, 10);
                if (!Number.isNaN(parsed)) limitRaw = parsed;
            }
            const before = c.req.query('before') ?? undefined;
            const limit =
                limitRaw === undefined || !Number.isFinite(limitRaw) || limitRaw <= 0 ? 200 : Math.min(limitRaw, 1000);
            const snapshot = ctx.tokenLedger().snapshot({ limit, before });
            return c.json(snapshot);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

function handleToolUseStream(ctx: ServerContext) {
    return (c: Context) => {
        const closed = { current: false };
        let heartbeatInterval: ReturnType<typeof setInterval> | undefined;
        let unsubscribe: (() => void) | undefined;
        const signal = c.req.raw.signal;
        let closeController = () => {
            /* set in start */
        };

        const teardown = () => {
            if (closed.current) return;
            closed.current = true;
            if (heartbeatInterval) clearInterval(heartbeatInterval);
            try {
                unsubscribe?.();
            } catch {
                /* ignore */
            }
            signal.removeEventListener('abort', teardown);
            closeController();
        };

        const stream = new ReadableStream({
            async start(controller) {
                const encoder = new TextEncoder();
                closeController = () => {
                    try {
                        controller.close();
                    } catch {
                        /* already closed */
                    }
                };

                if (signal.aborted) {
                    teardown();
                    return;
                }
                signal.addEventListener('abort', teardown);

                heartbeatInterval = setInterval(
                    sendSseKeepalive,
                    sseKeepaliveIntervalMs(),
                    closed,
                    controller,
                    encoder,
                    {
                        stillAuthorized: () => stillAuthorized(c),
                        onUnauthorized: teardown,
                    },
                );

                try {
                    const path = ctx.tokenLedger().path;
                    const watcher = await getLedgerWatcher(path);
                    unsubscribe = watcher.subscribe((event) => {
                        // On backpressure / closed controller, enqueue returns false — tear down.
                        if (!enqueueSseFrame(closed, controller, encoder, toolUseSsePayload(event))) teardown();
                    });
                    enqueueSseFrame(closed, controller, encoder, {
                        type: 'connected',
                        occurredAt: new Date().toISOString(),
                    });
                } catch {
                    enqueueSseFrame(closed, controller, encoder, {
                        type: 'error',
                        error: 'ledger watch unavailable',
                        occurredAt: new Date().toISOString(),
                    });
                }
            },
            cancel() {
                teardown();
            },
        });

        return c.newResponse(stream, 200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
        });
    };
}

/**
 * Routing + token aggregates for the Board (task 0552).
 *
 * Composes the two J6 queries — `SystemEventDao.routingSummary` (0546) and
 * `roleTokenSummary` (0547) — with no query of its own. `since`/`until` are
 * forwarded as-is; the domain surfaces apply their own bounded defaults, so
 * the route holds no window logic to drift.
 *
 * ADR-005 §4 type seam (mirrors `setFetchForTesting` in the web rpc-client):
 * the indirection lets the module tests stub the domain fold instead of
 * running it against a scratch DB — the fold itself is already covered by the
 * domain package's suite.
 */
let loadRoleTokenSummary: typeof roleTokenSummary = roleTokenSummary;

/** Test seam: replace the role-token fold (ADR-005 §4). */
export function setRoleTokenSummaryForTesting(fn: typeof roleTokenSummary): void {
    loadRoleTokenSummary = fn;
}

/** Resets the seam to the production domain surface. */
export function resetRoleTokenSummaryForTesting(): void {
    loadRoleTokenSummary = roleTokenSummary;
}

/** Task 1100: parse `GET /api/observability/decisions` query params; null ⇒ respond 400. */
function parseDecisionLogQuery(c: Context): DecisionLogQuerySpec | null {
    const invalid = (param: string, value: string, expected: string): string =>
        `invalid ${param}: "${value}" — expected ${expected}`;
    const spec: DecisionLogQuerySpec = {};
    const since = c.req.query('since');
    if (since !== undefined && since !== '') spec.since = since;
    const decisionId = c.req.query('decision');
    if (decisionId !== undefined && decisionId !== '') spec.decisionId = decisionId;
    const maker = c.req.query('maker');
    if (maker !== undefined && maker !== '') spec.maker = maker;
    const runId = c.req.query('run');
    if (runId !== undefined && runId !== '') spec.runId = runId;
    const reason = c.req.query('reason');
    if (reason !== undefined && reason !== '') spec.reason = reason;
    const before = c.req.query('before');
    if (before !== undefined && before !== '') spec.before = before;
    const outcome = c.req.query('outcome');
    if (outcome !== undefined && outcome !== '') {
        if (outcome !== 'accepted' && outcome !== 'fallback' && outcome !== 'rejected') {
            throw new Error(invalid('outcome', outcome, 'accepted | fallback | rejected'));
        }
        spec.outcome = outcome;
    }
    const caller = c.req.query('caller');
    if (caller !== undefined && caller !== '') {
        if (
            caller !== 'cli' &&
            caller !== 'workflow' &&
            caller !== 'gate' &&
            caller !== 'executor' &&
            caller !== 'mcp'
        ) {
            throw new Error(invalid('caller', caller, 'cli | workflow | gate | executor | mcp'));
        }
        spec.caller = caller;
    }
    const limitParam = c.req.query('limit');
    if (limitParam !== undefined && limitParam !== '') {
        const limit = Number(limitParam);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
            throw new Error(invalid('limit', limitParam, 'an integer between 1 and 200'));
        }
        spec.limit = limit;
    }
    return spec;
}

async function resolveDecisionDescriptions(ctx: ServerContext): Promise<Record<string, string>> {
    if (!ctx.cwd) return {};
    try {
        const config = (await ctx.reloadAgentConfig?.().catch(() => ctx.spurConfig)) ?? ctx.spurConfig ?? null;
        const catalog = await collectDecisionCatalog({
            cwd: ctx.cwd,
            registered: registeredDecisionPaths(config),
        });
        const descriptions: Record<string, string> = {};
        for (const file of catalog.files) {
            for (const dec of file.decisions) {
                const desc = dec.question.trim();
                if (desc !== '' && desc !== dec.id) descriptions[dec.id] = desc;
            }
        }
        return descriptions;
    } catch {
        return {};
    }
}

function handleDecisionLogs(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const spec = parseDecisionLogQuery(c);
            const service = new DecisionLogQueryService(new DecisionLogDao(await ctx.getDb()));
            const [result, descriptions] = await Promise.all([
                service.list(spec ?? {}),
                resolveDecisionDescriptions(ctx),
            ]);
            return c.json({ ...result, descriptions });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, message.startsWith('invalid ') ? 400 : 500);
        }
    };
}

function handleDecisionLogDetail(ctx: ServerContext) {
    return async (c: Context) => {
        const id = c.req.param('id');
        if (id === undefined || id === '') return c.json({ error: 'missing decision log id' }, 400);
        try {
            const service = new DecisionLogQueryService(new DecisionLogDao(await ctx.getDb()));
            const [row, descriptions] = await Promise.all([service.get(id), resolveDecisionDescriptions(ctx)]);
            if (row === null) return c.json({ error: `decision log row not found: ${id}` }, 404);
            return c.json({ ...row, description: descriptions[row.decisionId] ?? null });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

function handleRoutingSummary(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const since = c.req.query('since') ?? undefined;
            const until = c.req.query('until') ?? undefined;
            const spec: RoutingSummaryQuery = { since, until };
            const dao = await ctx.systemEventDao();
            const db = await ctx.getDb();
            const [routing, tokens] = await Promise.all([dao.routingSummary(spec), loadRoleTokenSummary(db, spec)]);
            return c.json({ routing, tokens });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

/** Shared parsed query window for the summary and operational MCP routes (task 1666 R2). */
interface ObservabilityWindowQuery {
    /** Parsed `since`, or null when the route leaves `since` omitted (domain resolves retained rows). */
    sinceMs: number | null;
    untilMs: number;
    bucketMs: number | undefined;
}

interface ObservabilityWindowError {
    error: string;
    code: 'MALFORMED_TIMESTAMP' | 'MALFORMED_RANGE';
}

function parseObservabilityWindow(
    c: Context,
    defaultSince: (untilMs: number) => number | null,
): ObservabilityWindowQuery | ObservabilityWindowError {
    const sinceParam = c.req.query('since');
    const untilParam = c.req.query('until');
    const bucketParam = c.req.query('bucket');

    let untilMs = Date.now();
    if (untilParam !== undefined && untilParam !== '') {
        untilMs = Date.parse(untilParam);
        if (Number.isNaN(untilMs)) {
            return {
                error: `malformed until: "${untilParam}" is not a valid ISO timestamp`,
                code: 'MALFORMED_TIMESTAMP',
            };
        }
    }

    let sinceMs: number | null = defaultSince(untilMs);
    if (sinceParam !== undefined && sinceParam !== '') {
        sinceMs = Date.parse(sinceParam);
        if (Number.isNaN(sinceMs)) {
            return {
                error: `malformed since: "${sinceParam}" is not a valid ISO timestamp`,
                code: 'MALFORMED_TIMESTAMP',
            };
        }
    }

    if (sinceMs !== null && untilMs < sinceMs) {
        return {
            error: 'until timestamp must not precede since timestamp',
            code: 'MALFORMED_RANGE',
        };
    }

    let bucketMs: number | undefined;
    if (bucketParam !== undefined && bucketParam !== '') {
        const parsed = Number(bucketParam);
        if (!Number.isNaN(parsed) && parsed > 0) {
            bucketMs = parsed;
        }
    }

    return { sinceMs, untilMs, bucketMs };
}

function handleObservabilitySummary(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const windowQuery = parseObservabilityWindow(c, (untilMs) => untilMs - 4 * 60 * 60_000);
            if ('error' in windowQuery) return c.json(windowQuery, 400);
            const { untilMs, bucketMs } = windowQuery;
            const sinceMs = windowQuery.sinceMs ?? untilMs;

            const since = new Date(sinceMs).toISOString();
            const until = new Date(untilMs).toISOString();

            const dao = await ctx.systemEventDao();
            const db = await ctx.getDb();

            if (c.req.query('period') === 'previous') {
                const [eventKpis, jobKpis] = await Promise.all([
                    typeof dao.eventSummaryKpis === 'function'
                        ? dao.eventSummaryKpis({ since, until })
                        : dao.eventSummary({ since, until }),
                    queueJobKpis(db, sinceMs, untilMs, { includeRecentErrors: false }),
                ]);
                const prevPayload: ObservabilitySummaryResponse = {
                    window: {
                        since,
                        until,
                        range: c.req.query('range') ?? 'custom',
                    },
                    kpis: {
                        totalEvents: eventKpis.totalEvents,
                        activeJobs: jobKpis.activeJobs,
                        completedJobs: jobKpis.completedJobs,
                        failedJobs: jobKpis.failedJobs,
                        successRatePct: jobKpis.successRatePct,
                        errorEventCount: eventKpis.errorEventCount,
                        warningEventCount: eventKpis.warningEventCount,
                    },
                    eventVolumeBuckets: [],
                    decisionVolumeBuckets: [],
                    topEventTypes: [],
                    recentErrors: [],
                };
                return c.json(prevPayload);
            }

            const decisionDao = new DecisionLogDao(db);

            const [eventSummary, jobKpis, decisionBuckets] = await Promise.all([
                dao.eventSummary({ since, until, bucketMs }),
                queueJobKpis(db, sinceMs, untilMs),
                decisionDao.volumeBuckets({ since, until, bucketMs }).catch(() => []),
            ]);

            let outcomes: ObservabilitySummaryResponse['outcomes'];
            try {
                const corpus =
                    ctx.cwd && ctx.fs
                        ? {
                              cwd: ctx.cwd,
                              fs: ctx.fs,
                              locator:
                                  typeof ctx.taskService === 'function'
                                      ? {
                                            findByWbs: async (wbs: string) => {
                                                const filePath = await ctx.taskService().getFilePath(wbs);
                                                return filePath === null ? null : { filePath };
                                            },
                                        }
                                      : undefined,
                          }
                        : {};
                outcomes = await summarizeProjectOutcome({ db, ...corpus }, { since, until });
            } catch {
                outcomes = undefined;
            }

            const failedJobIds = new Set(jobKpis.recentJobErrors.map((j) => j.id));
            const combinedErrors = [
                ...eventSummary.recentErrors
                    .filter(
                        (e) => !(e.name === 'queue.job.failed' && e.jobId !== undefined && failedJobIds.has(e.jobId)),
                    )
                    .map((e) => ({
                        id: e.id,
                        source: 'event' as const,
                        name: e.name,
                        occurredAt: e.occurredAt,
                        message: e.message,
                        ...(e.refId ? { refId: e.refId } : {}),
                    })),
                ...jobKpis.recentJobErrors.map((j) => ({
                    id: j.id,
                    source: 'job' as const,
                    name: j.name,
                    occurredAt: j.occurredAt,
                    message: j.message,
                })),
            ]
                .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
                .slice(0, 10);

            const topEventTypes = eventSummary.topEventTypes.map((row) => {
                const unknown = row.bySeverity?.unknown ?? 0;
                if (unknown <= 0) return row;
                // Match buildSystemEventEnvelope's fallback (`entry?.severity ?? 'warning'`) so
                // Event Detail severity counts always agree with Recent Runs.
                const rawFallback = systemEventCatalogEntry(row.name)?.severity;
                const fallbackSev =
                    rawFallback === 'info' || rawFallback === 'warning' || rawFallback === 'error'
                        ? rawFallback
                        : 'warning';
                const bySeverity = {
                    ...row.bySeverity,
                    [fallbackSev]: (row.bySeverity?.[fallbackSev] ?? 0) + unknown,
                    unknown: 0,
                };
                return {
                    ...row,
                    failureCount: fallbackSev === 'error' ? row.failureCount + unknown : row.failureCount,
                    bySeverity,
                };
            });

            const payload: ObservabilitySummaryResponse = {
                window: {
                    since,
                    until,
                    range: c.req.query('range') ?? 'custom',
                },
                kpis: {
                    totalEvents: eventSummary.totalEvents,
                    activeJobs: jobKpis.activeJobs,
                    completedJobs: jobKpis.completedJobs,
                    failedJobs: jobKpis.failedJobs,
                    successRatePct: jobKpis.successRatePct,
                    errorEventCount: eventSummary.errorEventCount,
                    warningEventCount: eventSummary.warningEventCount,
                },
                eventVolumeBuckets: eventSummary.eventVolumeBuckets,
                decisionVolumeBuckets: decisionBuckets,
                topEventTypes,
                recentErrors: combinedErrors,
                ...(outcomes ? { outcomes } : {}),
            };

            return c.json(payload);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

/**
 * Observability HTTP surfaces (tasks 0243, 0245–0247, 0552, 0789).
 *
 * - GET /api/observability/processes — serve-rooted process inventory
 * - GET /api/observability/tool-use — token-ledger tail (+ cursor `before`)
 * - GET /api/observability/tool-use/stream — SSE live appends (fs.watch)
 * - GET /api/observability/routing-summary — routing aggregate + per-role token totals (0552)
 * - GET /api/observability/summary — summary aggregations, KPIs, volume buckets (0789)
 * - GET /api/observability/mcp — operational MCP tool-call outcomes and latency over a retained window (1666)
 * - GET /api/observability/a2a — directional operational A2A request outcomes and latency over a retained window (1667)
 * - GET /api/observability/workflow — unique durable workflow run outcomes and latency over a window (1668)
 * - GET /api/observability/decisions — decision-log list: rows, KPI strip, facets, cursor `before` (1100)
 * - GET /api/observability/decisions/:id — one decision-log row incl. redacted input and phases (1100)
 */
/** Run ids in this store are UUIDs; anything else cannot name one, so it is refused before a read. */
const RUN_ID_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?::[A-Za-z0-9._-]+)?$/i;

/** Best-effort: an unreadable gateway log must not take down the project's own totals. */
async function unattributedMcpFailures(
    ctx: ServerContext,
    since: string | undefined,
    until: string,
): Promise<UnattributedMcpFailure[]> {
    try {
        return await readUnattributedMcpFailures({ ...(since === undefined ? {} : { since }), until, fs: ctx.fs });
    } catch (err) {
        ctx.logger?.warn('gateway event log unreadable; machine-wide MCP failures omitted', {
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

function handleObservabilityRetention(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const db = await ctx.getDb();
            const quotas = new Map(
                resolveRetentionQuotas(eventRetentionConfig(ctx.spurConfig)).map(({ prefix, quota }) => [
                    prefix,
                    quota,
                ]),
            );
            const trimmed: ObservabilityRetention['trimmed'] = [];
            for (const { prefix, count, oldestAt } of await new SystemEventDao(db).retainedByPrefix()) {
                const limit = quotas.get(prefix) ?? null;
                if (limit !== null && count >= limit) trimmed.push({ source: 'events', name: prefix, limit, oldestAt });
            }
            const decisions = await new DecisionLogDao(db).retained();
            if (decisions.count >= DECISION_LOG_RETENTION_ROWS && decisions.oldestAt !== null) {
                trimmed.push({
                    source: 'decisions',
                    name: 'decisions',
                    limit: DECISION_LOG_RETENTION_ROWS,
                    oldestAt: new Date(decisions.oldestAt).toISOString(),
                });
            }
            return c.json({ trimmed } satisfies ObservabilityRetention);
        } catch (err) {
            return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
        }
    };
}

function handleOperationalMcpSummary(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const parsed = parseObservabilityWindow(c, () => null);
            if ('error' in parsed) return c.json(parsed, 400);
            const until = new Date(parsed.untilMs).toISOString();
            const since = parsed.sinceMs === null ? undefined : new Date(parsed.sinceMs).toISOString();
            const summary = await operationalMcpSummary(await ctx.getDb(), {
                ...(since === undefined ? {} : { since }),
                until,
                ...(parsed.bucketMs === undefined ? {} : { bucketMs: parsed.bucketMs }),
            });
            return c.json({ ...summary, unattributedFailures: await unattributedMcpFailures(ctx, since, until) });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

function handleOperationalA2aSummary(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const operationsFlag = c.req.query('operations');
            if (operationsFlag !== undefined && operationsFlag !== '1') {
                return c.json({ error: 'operations must be 1', code: 'invalid-operations' }, 400);
            }
            const parsed = parseObservabilityWindow(c, () => null);
            if ('error' in parsed) return c.json(parsed, 400);
            const until = new Date(parsed.untilMs).toISOString();
            const since = parsed.sinceMs === null ? undefined : new Date(parsed.sinceMs).toISOString();
            const summary = await operationalA2aSummary(await ctx.getDb(), {
                ...(since === undefined ? {} : { since }),
                until,
                ...(parsed.bucketMs === undefined ? {} : { bucketMs: parsed.bucketMs }),
            });
            if (operationsFlag !== '1') return c.json(summary);
            // E722: the bounded operations list is a separate read (at most 100 rows, evaluated
            // Work only for the returned rows); the Summary tab without the flag stays unchanged.
            const service = new OperationTraceService({
                projectPath: ctx.cwd,
                openDb: () => ctx.getDb(),
                secrets: configuredSecretValues(getEnvVars()),
                opDoneDeps: () => buildOpDoneDeps(ctx),
                inspectRunRecord: (id) => ctx.workflowService().inspectRunRecord(id),
            });
            const operations = await service.list({
                ...(since === undefined ? {} : { since }),
                until,
                limit: 100,
            });
            return c.json({ ...summary, operations });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

function handleOperationalWorkflowSummary(ctx: ServerContext) {
    return async (c: Context) => {
        try {
            const parsed = parseObservabilityWindow(c, () => null);
            if ('error' in parsed) return c.json(parsed, 400);
            const until = new Date(parsed.untilMs).toISOString();
            const since = parsed.sinceMs === null ? undefined : new Date(parsed.sinceMs).toISOString();
            const summary = await operationalWorkflowSummary(await ctx.getDb(), {
                ...(since === undefined ? {} : { since }),
                until,
                ...(parsed.bucketMs === undefined ? {} : { bucketMs: parsed.bucketMs }),
            });
            return c.json(summary);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return c.json({ error: message }, 500);
        }
    };
}

/** The observability module: read-only process/tool-use/decision/run-record and exact-run trace routes. */
export const observabilityModule: ServerModule = {
    name: 'observability',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        if (!ctx) return;

        app.get('/api/observability/processes', handleProcesses(ctx));
        app.get('/api/observability/tool-use', handleToolUseGet(ctx));
        app.get('/api/observability/tool-use/stream', handleToolUseStream(ctx));
        app.get('/api/observability/routing-summary', handleRoutingSummary(ctx));
        // Task 1100: decision-log reads for the Board Decisions tab. Reads recorded rows
        // only — never calls a maker; identical reads tolerate a pre-migration DB via the DAO.
        app.get('/api/observability/decisions', handleDecisionLogs(ctx));
        app.get('/api/observability/decisions/:id', handleDecisionLogDetail(ctx));
        app.get('/api/observability/retention', handleObservabilityRetention(ctx));
        app.get('/api/observability/summary', handleObservabilitySummary(ctx));
        app.get('/api/observability/mcp', handleOperationalMcpSummary(ctx));
        app.get('/api/observability/a2a', handleOperationalA2aSummary(ctx));
        app.get('/api/observability/workflow', handleOperationalWorkflowSummary(ctx));
        // GET /api/observability/run-record/:runId — bounded, confined run-record
        // inspection for the Tasks run detail (0929 R1/R2). Read-only; text is
        // re-redacted and capped in the application layer before it is served.
        app.get('/api/observability/run-record/:runId', (c) => {
            const runId = c.req.param('runId');
            try {
                return c.json(ctx.workflowService().inspectRunRecord(runId));
            } catch (err) {
                // Map the typed seam error, not its message text (0948 R5). A
                // wording change must not turn this 400 into a 500.
                if (err instanceof InvalidWorkflowRunIdError) {
                    return c.json({ error: err.message, code: err.code, runId }, 400);
                }
                throw err;
            }
        });
        // GET /api/observability/agent-trace/:runId — the exact run a deep link names (1440 R3).
        // Read-only lineage over `runs`/`coordination_runs`, no remote refresh adapter: the Board must
        // open an older run without the trace layer reaching out to an A2A peer.
        app.get('/api/observability/agent-trace/:runId', async (c) => {
            const runId = c.req.param('runId');
            if (!RUN_ID_UUID.test(runId)) {
                return c.json({ error: 'runId must be a UUID', code: 'invalid-run-id', runId }, 400);
            }
            // `trace` synthesizes a placeholder node for an id it cannot find, so existence is asked
            // of the store directly — a dead link must say 404, not render an "unknown" run.
            const db = await ctx.getDb();
            const known =
                (await new CoordinationRunDao(db).getByRunId(runId)) !== null ||
                (await new RunDao(db).findById(runId)) != null;
            if (!known) {
                return c.json({ error: `no run ${runId}`, code: 'run-not-found', runId }, 404);
            }
            // E722: the operation-extended trace (same AgentTraceService tree + steps + lineage).
            const service = new OperationTraceService({
                projectPath: ctx.cwd,
                openDb: () => ctx.getDb(),
                secrets: configuredSecretValues(getEnvVars()),
                opDoneDeps: () => buildOpDoneDeps(ctx),
                inspectRunRecord: (id) => ctx.workflowService().inspectRunRecord(id),
            });
            return c.json(await service.trace(runId));
        });
    },
};
