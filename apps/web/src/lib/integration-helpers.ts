import type { IntegrationsOutboundMember, IntegrationsStatus } from '@gobing-ai/spur-contracts';
import { withBase } from './base-path';

/** Display state for a protocol listener and its credential policy. */
export type SurfaceState = 'off' | 'on' | 'on · token unset';

/**
 * `off` when the surface is disabled; `on · token unset` when it is enabled but neither a bearer
 * token nor the unauthenticated policy is in force (an error the operator must see); otherwise `on`.
 */
export function surfaceState(surface: {
    enabled: boolean;
    auth: { tokenPresent: boolean; allowUnauthenticated?: boolean };
}): SurfaceState {
    if (!surface.enabled) return 'off';
    return surface.auth.tokenPresent || surface.auth.allowUnauthenticated === true ? 'on' : 'on · token unset';
}

/** A URL quoted only when it carries shell-significant characters. */
function shellQuote(value: string): string {
    return /^[A-Za-z0-9_@%+=:,./~-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The project's own stdio example: `spur mcp --url <project endpoint>` (1438 R2). Null when the
 * surface is off — there is no endpoint to point a client at.
 */
export function projectMcpCommand(status: IntegrationsStatus): string | null {
    if (status.mcp.url === null) return null;
    return `spur mcp --url ${shellQuote(status.mcp.url)}`;
}

/** Direction of an active table sort. */
export type SortDirection = 'asc' | 'desc';

/** Active sort state: the column key and its direction. */
export interface TableSort<K extends string = string> {
    column: K;
    dir: SortDirection;
}

/** A value a table column may sort on; `null`/`undefined` sort last. */
export type SortValue = string | number | null | undefined;

/** Select a new ascending column or reverse the active column. */
export function toggleTableSort<K extends string>(prev: TableSort<K> | null, column: K): TableSort<K> {
    if (prev?.column === column) {
        return { column, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
    }
    return { column, dir: 'asc' };
}

function isMissingSortValue(value: SortValue): value is null | undefined | '' {
    return (
        value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))
    );
}

function compareSortValues(a: SortValue, b: SortValue, dir: SortDirection): number {
    const missingA = isMissingSortValue(a);
    const missingB = isMissingSortValue(b);
    if (missingA && missingB) return 0;
    if (missingA) return 1;
    if (missingB) return -1;
    if (typeof a === 'number' && typeof b === 'number') {
        return dir === 'asc' ? a - b : b - a;
    }
    const cmp = String(a).localeCompare(String(b));
    return dir === 'asc' ? cmp : -cmp;
}

/**
 * Sort rows by an arbitrary column selector with deterministic tie-breaking.
 * Missing values (`null`, `undefined`, `''`, `NaN`) always sort after populated rows.
 */
export function sortRowsBy<T, K extends string>(
    rows: readonly T[],
    sort: TableSort<K> | null,
    getValue: (row: T, column: K) => SortValue,
    tieBreaker: (row: T) => string,
): T[] {
    if (sort === null) return [...rows];
    const { column, dir } = sort;
    return [...rows].sort((a, b) => {
        const cmp = compareSortValues(getValue(a, column), getValue(b, column), dir);
        if (cmp !== 0) return cmp;
        return tieBreaker(a).localeCompare(tieBreaker(b));
    });
}

/** Localized first and last occurrence of a failure cluster. */
export function clusterRange(cluster: { firstAt: string; lastAt: string }): string {
    const at = (value: string): string => {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString();
    };
    return `${at(cluster.firstAt)} → ${at(cluster.lastAt)}`;
}

/** One inbox request row as the A2A tab lists it. */
export interface InboxRequestRow {
    messageId: string;
    requestKey: string | null;
    status: string;
    runId: string | null;
    runStatus?: string | null;
    taskId: string | null;
    outcome: string | null;
    /** The remote refs this receipt's own run persisted (1440 R2); absent when it has none. */
    remoteTaskId?: string | null;
    remoteContextId?: string | null;
    remoteBranch?: string | null;
}

/** The A2A sequence link for one message (E722 1690): thread + own time bound + focus id. */
export function messageLink(message: { id: string; threadId: string | null; createdAt: string | null }): string | null {
    if (message.id === '') return null;
    const params = new URLSearchParams({ tab: 'a2a' });
    if (message.threadId !== null && message.threadId !== '') params.set('a2a.threadId', message.threadId);
    // `since` is inclusive, so the message's own time puts it on the first page.
    if (message.createdAt !== null && message.createdAt !== '') params.set('a2a.since', message.createdAt);
    params.set('a2a.messageId', message.id);
    return withBase(`/board/observability?${params.toString()}`);
}

/**
 * The Observability › Trace deep link for one exact local run (1440 R3). Only a UUID can be a run id
 * here, so a receipt without one gets no link instead of a dead end.
 */
export function traceLink(runId: string | null | undefined): string | null {
    if (runId === null || runId === undefined) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId)) return null;
    return withBase(`/board/observability?${new URLSearchParams({ tab: 'trace', runId }).toString()}`);
}

/**
 * The copyable `a2a` CLI examples for one inbound member (1440 R1). Both name the card and, when the
 * member declares a credential, the credential-helper option — never a token value.
 */
export function a2aExamples(cardUrl: string, authEnv: string): { card: string; send: string } {
    const quoted = /^[A-Za-z0-9_@%+=:,./~-]+$/.test(cardUrl) ? cardUrl : `'${cardUrl.replace(/'/g, `'\\''`)}'`;
    const credential = authEnv === '' ? '' : ' --credential-helper .spur/run/a2a-credential-helper';
    const payload =
        `'{"message":{"messageId":"<uuid>","role":"user","parts":[{"text":"<text>"}]},` +
        `"configuration":{"returnImmediately":true}}'`;
    return {
        card: `a2a card get -o json -a ${quoted}${credential}`,
        send: `a2a send -o json --request-payload ${payload} -a ${quoted}${credential}`,
    };
}

/** Only rows the A2A listener created: its request keys are the `a2a:` family. */
export function a2aRequests(rows: InboxRequestRow[]): InboxRequestRow[] {
    return rows.filter((row) => (row.requestKey ?? '').startsWith('a2a:'));
}

/** The A2A task state to render: the receipt's run status when it exists, else the delivery status. */
export function requestState(row: InboxRequestRow): string {
    return row.runStatus ?? row.status;
}

/** The Projects › Inbox deep link (the tab is a path segment, not a query). */
export function inboxLink(): string {
    return withBase('/board/projects/inbox');
}

/** The Observability › System Events deep link for one event row. */
export function systemEventLink(eventName: string, runId?: string | null): string {
    const params = new URLSearchParams({ tab: 'system-events', eventName });
    if (runId !== undefined && runId !== null && runId !== '') params.set('runId', runId);
    return withBase(`/board/observability?${params.toString()}`);
}

/** One history row as the module renders it (the fields the two activity lists need). */
export interface ProtocolEventRow {
    id: string;
    eventName: string;
    occurredAt: string;
    runId?: string | null;
    durationMs?: number | null;
    outcome?: string | null;
    errorCode?: string | null;
    tool?: string | null;
}

/**
 * Project one `/api/events/history` row into the module's shape. The catalog envelope carries the
 * presentation fields; a row without them keeps its raw event name rather than inventing a label.
 */
export function projectProtocolEvent(row: unknown): ProtocolEventRow | null {
    if (row === null || typeof row !== 'object') return null;
    const value = row as Record<string, unknown>;
    if (typeof value.id !== 'string' || typeof value.eventName !== 'string') return null;
    const envelope = value.payload as
        | { data?: Record<string, unknown>; presentation?: { fields?: Array<{ label: string; value: string }> } }
        | undefined;
    const data = envelope?.data ?? {};
    const field = (label: string): string | null => {
        const found = envelope?.presentation?.fields?.find((entry) => entry.label.toLowerCase() === label);
        return found?.value ?? null;
    };
    const numeric = (candidate: unknown): number | null =>
        typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
    return {
        id: value.id,
        eventName: value.eventName,
        occurredAt: typeof value.occurredAt === 'string' ? value.occurredAt : '',
        runId: typeof value.runId === 'string' ? value.runId : null,
        durationMs: numeric(data.durationMs),
        outcome: typeof data.outcome === 'string' ? data.outcome : field('outcome'),
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : field('error code'),
        tool: typeof data.tool === 'string' ? data.tool : field('tool'),
    };
}

/**
 * True when the gateway's own MCP entry is on while this project's is off (1449 R1). The gateway
 * forwards `tools/call` to each project's loopback `/mcp`, so this state looks configured and fails
 * on the first call — the Board says so instead of leaving the operator to find out.
 */
export function gatewayWithoutProjectMcp(status: IntegrationsStatus): boolean {
    return status.gateway?.served === true && status.gateway.mcp?.enabled === true && !status.mcp.enabled;
}

/** The peers this project calls: the outbound rows of the one A2A member list (K44 1451). */
export function outboundMembers(status: IntegrationsStatus): IntegrationsOutboundMember[] {
    return status.a2a.members.filter((member): member is IntegrationsOutboundMember => member.direction === 'outbound');
}
