/**
 * CLI EventBus → `system_events` ledger bridge (task 0370).
 *
 * Task 0249 closed the CLI gap for `task.*` / `feature.*` by wiring a durable
 * {@link SystemEventEmitter} (direct DAO write) into the planning mutation path.
 * Workflow and agent execution emit on a process-local {@link EventBus} instead,
 * so the dual of that pattern is {@link registerSystemEventTap} against the same
 * shared {@link SystemEventDao} — one canonical serialization (normalize + actor
 * + correlation), failure isolation (log + swallow), and diagnostic-tier gating.
 *
 * Wired on CLI execution verbs (`spur workflow run` / `continue`,
 * `spur agent run`) and `spur task update --assignee` (task 0371). Read-only verbs never open the ledger path here; the
 * planning emitter remains separately lazy for task/feature mutations.
 */

import {
    configuredSecretValues,
    createSystemEventCatchAllSink,
    type GatewayMcpCallFailure,
    installSystemEventCatchAll,
    type PlanningEvent,
    registerSystemEventTap,
    type SystemEventBus,
    type SystemEventCatchAll,
    SystemEventEmitter,
    type SystemEventTap,
    systemEventProjectContext,
} from '@gobing-ai/spur-app';
import { SystemEventDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { type CliContext, createMigratedDbAdapter, resolveDatabaseUrl } from './context';
import { errorMessage } from './errors';

/** Handle returned by {@link attachSystemEventLedger}. */
export interface CliSystemEventLedger {
    /** Detach every catalog handler; safe to call more than once. */
    unsubscribe: () => void;
    /** Await in-flight inserts so tests / shutdown never race the process exit. */
    flush: () => Promise<void>;
}

/** Structural subset of {@link CliContext} the ledger bridge needs (task 0549). */
export type SystemEventLedgerContext = Pick<CliContext, 'cwd' | 'env' | 'getDb' | 'output'>;

/**
 * Attach a durable system-event tap to a CLI-local bus.
 *
 * Opens the shared SQLite ledger via {@link SystemEventLedgerContext.getDb}, registers the
 * catalog tap (default tier always; diagnostic tier only when
 * `diagnosticEnabled` is true), and routes sink failures to the CLI error
 * stream without throwing — a ledger outage must never abort a workflow or
 * agent run (R5).
 *
 * DB open failures are also logged and swallowed: the returned handle is a
 * no-op so the caller can still `flush`/`unsubscribe` in a `finally` without
 * branching on attach success.
 */
export async function attachSystemEventLedger(
    bus: SystemEventBus,
    context: SystemEventLedgerContext,
    options: { diagnosticEnabled?: boolean } = {},
): Promise<CliSystemEventLedger> {
    // CLI has no debug sink; cast so we only implement `warn` (persist failures
    // already go through warn). Same pattern as the planning emitter.
    const logger = {
        warn: (msg: string, data?: Record<string, unknown>): void => {
            context.output.error(`${msg}${data ? ` ${JSON.stringify(data)}` : ''}`);
        },
    } as {
        warn: (msg: string, data?: Record<string, unknown>) => void;
        debug: (msg: string, data?: Record<string, unknown>) => void;
    };

    let tap: SystemEventTap | undefined;
    let catchAll: SystemEventCatchAll | undefined;
    try {
        const dao = new SystemEventDao(await context.getDb());
        tap = registerSystemEventTap(bus, dao, logger, {
            diagnosticEnabled: options.diagnosticEnabled === true,
            secretValues: configuredSecretValues(context.env ?? {}),
            projectContext: systemEventProjectContext(context.cwd),
        });
        // Catalog-open ingestion (task 0794 R6): uncataloged names persist
        // beside the cataloged tap; cataloged names stay tap-owned, so no
        // duplicate row. Installed once per process (idempotent wrapper, Q4).
        catchAll = installSystemEventCatchAll(
            bus,
            createSystemEventCatchAllSink({
                dao,
                logger,
                secretValues: configuredSecretValues(context.env ?? {}),
                projectContext: systemEventProjectContext(context.cwd),
            }),
        );
    } catch (error) {
        // Unmigrated workspace / locked DB / missing table: log + continue.
        // Producers still emit on the in-process bus (human progress, trace
        // writer); only the durable ledger path is absent.
        context.output.error(`system_events ledger attach: ${error instanceof Error ? error.message : String(error)}`);
        return {
            unsubscribe: () => {},
            flush: async () => {},
        };
    }

    return {
        unsubscribe: () => {
            tap?.unsubscribe();
            tap = undefined;
        },
        flush: async () => {
            await tap?.flush();
            // Catch-all persists are detached from the tap's in-flight set;
            // drain them so a process exit cannot drop uncataloged rows (R6).
            await catchAll?.flush();
        },
    };
}

/** Policy refusals; every other gateway reason is a fault. Mirrors the project dispatcher's split. */
const REFUSAL_REASONS = new Set([
    'unsafe-exposure',
    'missing-caller-credential',
    'missing-token',
    'upstream-unauthorized',
    // B94 1716: a gateway pre-warm manifest scope/project denial is an audit refusal.
    'forbidden_scope',
]);

/**
 * Write a gateway-side MCP failure into the ledger of the project it was addressed to, so that
 * project's Board counts it. Best effort: the caller already has its answer. A project without a
 * database is skipped — creating one here would resurrect a deleted project directory.
 */
export async function recordGatewayMcpFailure(
    failure: GatewayMcpCallFailure,
    env: Record<string, string | undefined>,
    onError: (message: string) => void,
): Promise<void> {
    const { entry, tool, argKeys, durationMs, reason, message, actor } = failure;
    try {
        const url = resolveDatabaseUrl(entry.path, env);
        if (!(await createNodeFileSystem().exists(url))) return;
        const db = await createMigratedDbAdapter(entry.path, env, url);
        try {
            await new SystemEventEmitter(
                new SystemEventDao(db),
                { warn: (msg, data) => onError(`${msg}${data ? ` ${JSON.stringify(data)}` : ''}`) },
                {},
                configuredSecretValues(env),
                systemEventProjectContext(entry.path),
            ).emit({
                event: 'mcp.tool.failed',
                at: new Date().toISOString(),
                tool,
                argKeys,
                durationMs,
                outcome: REFUSAL_REASONS.has(reason) ? 'refused' : 'error',
                errorCode: reason,
                error: message,
                via: 'gateway',
                ...(actor !== null ? { actor } : {}),
                // The emitter persists any cataloged event; only its parameter type is planning-specific.
            } as unknown as PlanningEvent);
        } finally {
            await db.close();
        }
    } catch (error) {
        onError(`gateway MCP failure for "${entry.name}" was not recorded: ${errorMessage(error)}`);
    }
}
