import type { InboxMessage, UnresolvedDelivery } from '@gobing-ai/spur-app';
import { FleetService, InboxService, normalizeProjectPath } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';

/** Default sender used for operator-originated messages. */
export const DEFAULT_FROM = 'operator';

/** Default poll interval for `spur message watch` (ms). */
export const DEFAULT_WATCH_INTERVAL_MS = 2000;

/** The inbox plane this command talks to (G11 R5: every `message` verb calls InboxService). */
export function inboxOf(context: CliContext): InboxService {
    return new InboxService({ getDb: () => context.getDb() });
}

/** The project's orchestrator member address, or null when none is bound (never a guessed id). */
export async function resolveOrchestratorAddress(context: CliContext): Promise<string | null> {
    let fleet: FleetService;
    try {
        fleet = new FleetService({
            fs: context.fs,
            spurConfig: await context.loadAgentConfig(context.cwd),
            roles: context.agentRoles,
            openDb: () => context.getDb(),
        });
    } catch (error) {
        // A config the loader rejects is a real fault, not "no orchestrator": say so instead of
        // pretending the project simply has none.
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`message send could not load the project config: ${message}`);
    }
    const { state, instanceId } = await fleet.resolveOrchestrator(normalizeProjectPath(context.cwd));
    if (state === 'missing' || state === 'unresolvable') return null;
    return typeof instanceId === 'string' && instanceId !== '' ? instanceId : null;
}

/** Format a single inbox row for plain-text listing (body truncated). */
export function formatInboxLine(entry: InboxMessage): string {
    const from = entry.fromId || DEFAULT_FROM;
    const body = entry.body.length > 60 ? `${entry.body.slice(0, 57)}...` : entry.body;
    return `${entry.id}\t${entry.status}\t${from}\t${body}\t${new Date(entry.createdAt).toISOString()}`;
}

/** Widen one inbox row with the 0834 fields: attempts, last error, hold reason, run correlation. */
export function widenInboxRow(
    entry: InboxMessage,
    hold?: UnresolvedDelivery,
): InboxMessage & {
    injectAttempts: number;
    injectError: string | null;
    reason?: string;
    runId?: string;
    taskId?: string | null;
    runStatus?: string;
    artifacts: UnresolvedDelivery['artifacts'];
} {
    return {
        ...entry,
        injectAttempts: entry.attempts,
        injectError: entry.error ?? null,
        ...(hold?.reason !== undefined ? { reason: hold.reason } : {}),
        ...(hold?.runId !== undefined ? { runId: hold.runId } : {}),
        taskId: hold?.taskId ?? null,
        ...(hold?.runStatus !== undefined ? { runStatus: hold.runStatus } : {}),
        artifacts: hold?.artifacts ?? [],
    };
}

/** Parse a positive integer millisecond interval, or null when the value is not one. */
export function parseInterval(raw: string): number | null {
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
}

/** Parse a positive millisecond timeout, or undefined when absent; throws on a bad value. */
export function parseTimeout(raw: string | boolean | undefined): number | undefined {
    if (raw === undefined || typeof raw === 'boolean') return undefined;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`invalid --timeout "${raw}" (expected a positive integer ms)`);
    }
    return n;
}
