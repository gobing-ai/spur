import type { ObservabilitySummaryResponse } from '@gobing-ai/spur-contracts';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CopyValueButton, Loading } from '@/ui';
import { PinnableTooltip } from '../../components/ui/PinnableTooltip';
import { formatLocalTime, formatDuration as sharedFormatDuration } from '../../lib/format';
import { subscribePlanningConnection, subscribePlanningEvents } from '../../lib/planning-events';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { useMediaQuery } from '../../lib/use-media-query';
import { fmtInt } from '../history/charts';
import ColumnCustomizer, {
    ALL_COLUMNS,
    DEFAULT_VISIBLE_COLUMNS,
    type EventColumnKey,
    loadVisibleColumns,
    saveVisibleColumns,
} from './ColumnCustomizer';
import CoverageInfo, { PartialSourceLines, usePartialSources } from './CoverageInfo';
import { HISTORY_LIMIT, historyUrl } from './events-history';
import ObservabilityFilters, {
    type ObservabilityFilterValues,
    TIME_RANGE_MS,
    timeRangeSince,
} from './ObservabilityFilters';
import type { ObservabilityNavIntent, ObservabilityTabProps, ObservabilityTimeRange } from './tabs';
import { capStackedSeries, VolumeCard } from './volume-chart';

export type { ObservabilityFilterValues as FilterState };
export {
    ALL_COLUMNS,
    DEFAULT_VISIBLE_COLUMNS,
    type EventColumnKey,
    loadVisibleColumns,
    saveVisibleColumns,
    TIME_RANGE_MS,
    timeRangeSince,
};

type SystemEventSeverity = 'info' | 'warning' | 'error';

interface SystemEventDisplayField {
    label: string;
    value: string;
}

interface SystemEventDisplayAction {
    label: string;
    kind: 'command' | 'filter' | 'path';
    value: string;
}

/** Bounded semantic projection consumed by the table and event tooltip. */
export interface SystemEventView {
    severity: SystemEventSeverity;
    summary: string;
    description: string;
    fields: SystemEventDisplayField[];
    projectName: string;
    projectRoot: string;
    producer: string;
    correlation: string;
    correlationFields: SystemEventDisplayField[];
    outcome: string;
    action: SystemEventDisplayAction | null;
    actionLabel: string;
    agent: string | null;
}

/** Wire shape of a single system event row from the history endpoint. */
export interface SystemEventRow {
    id: string;
    eventName: string;
    occurredAt: string;
    actor: string | null;
    prefix?: string;
    renderer?: string;
    payload: Record<string, unknown> | null;
    /** Canonical envelope retained for expanded forensic detail. */
    envelope?: Record<string, unknown>;
    /** Parsed once at the network boundary; optional for local/test callers. */
    view?: SystemEventView;
    /** Indexed correlation columns (task 0369). Nullable - pre-migration rows are null. */
    runId?: string | null;
    entityKind?: string | null;
    entityId?: string | null;
    sequence?: number | null;
}

interface EventCatalogEntry {
    name: string;
    prefix: string;
    source: string;
    /** Optional tier - only present when the server ships it (task 0221 R5). */
    tier?: string;
    renderer: string;
}

/** Wire shape of the `/api/events/history` JSON envelope. */
export interface HistoryResponse {
    events: SystemEventRow[];
    count: number;
    catalog?: EventCatalogEntry[];
    /** Opaque keyset cursor for the next older page (null when no more). */
    nextCursor: string | null;
    /** Whether older rows exist beyond this page. */
    hasMore: boolean;
}

/** Wire shape of one SSE envelope pushed by the planning stream. */
interface SseEnvelope {
    eventName: string;
    occurredAt: string;
    actor: string | null;
    prefix?: string;
    renderer?: string;
    payload: Record<string, unknown> | null;
    envelope?: Record<string, unknown>;
    view: SystemEventView;
    runId?: string | null;
    entityKind?: string | null;
    entityId?: string | null;
    sequence?: number | null;
}

/**
 * Stable prefix -> tailwind text-color mapping (task 0223 R4). Hand-curated so
 * the color is deterministic across renders (not a hash of the event name) -
 * every operator reading the same prefix sees the same color, and the prefix
 * label is still rendered alongside so color is never the only signal (R5).
 * Unknown prefixes fall back to the neutral `text-spur-text-muted` (R6).
 */
const PREFIX_COLOR_MAP: Record<string, string> = {
    workflow: 'text-cyan-400',
    task: 'text-emerald-400',
    feature: 'text-emerald-400',
    agent: 'text-amber-400',
    rule: 'text-rose-400',
    message: 'text-sky-400',
    process: 'text-violet-400',
    queue: 'text-orange-400',
    bus: 'text-pink-400',
    api: 'text-teal-400',
    // A82 1439 R2: the three agent-protocol prefixes use the theme's semantic tokens, matching
    // the Summary chart's choice so one prefix never reads in two different colors.
    mcp: 'text-spur-info',
    a2a: 'text-spur-success',
    auth: 'text-spur-error',
};
const FALLBACK_COLOR = 'text-spur-text-muted';

/** The history URL builder, extracted for other modules (A82 1424) and re-exported here unchanged. */
export { eventsHistoryUrl, HISTORY_LIMIT, historyUrl } from './events-history';

function getPrefixColor(prefix: string | undefined): string {
    if (!prefix) return FALLBACK_COLOR;
    return PREFIX_COLOR_MAP[prefix] ?? FALLBACK_COLOR;
}

/** The text class a prefix renders in (exported for the 1439 R2 mapping assertion). */
export const prefixColorClass = getPrefixColor;
/**
 * Tri-state SSE connection status surfaced by the liveness strip (task 0222 R1).
 * `connecting` covers both initial mount before the first frame and any
 * reconnect window; `errored` is reserved for explicit source failures; `live`
 * is the steady state after at least one frame has been delivered.
 */
type SseStatus = 'connecting' | 'live' | 'errored';

/**
 * Query state machine (task 0375 R1). Replaces the client-side `filteredEvents`
 * `useMemo` over a fixed 100-row window. The server filters in SQL; the client
 * drives pagination via the opaque keyset cursor.
 */
type QueryStatus = 'idle' | 'loading' | 'loaded' | 'error';

/** Active filter params sent to the server on each page fetch. */
interface ActiveFilter {
    prefix?: string;
    names?: string;
    actor?: string;
    runId?: string;
    since?: string;
}

export const DEFAULT_FILTER: ObservabilityFilterValues = {
    selectedPrefixes: new Set(),
    searchQuery: '',
    searchScope: 'all',
    severity: 'all',
    tierFilter: 'all',
    runId: '',
};

/**
 * Trail of recent event timestamps used to compute the rolling
 * "N events / 60s" rate. We keep absolute epoch ms so the rate stays correct
 * across tab clock drift and is trivially sliceable for the trailing window.
 */
function useRollingEventRate(): { rate: number; recordEvent: (count?: number) => void } {
    const trailRef = useRef<number[]>([]);
    const [rate, setRate] = useState(0);

    // Re-tick every second so the rate reflects the *trailing* 60-second window
    // (R2). The interval is a coarse timer; the actual rate may lag a frame
    // behind the wall clock, which is fine - this is a human-facing indicator.
    useEffect(() => {
        const id = window.setInterval(() => {
            const cutoff = Date.now() - 60_000;
            const trail = trailRef.current.filter((ts) => ts >= cutoff);
            trailRef.current = trail;
            setRate((prev) => (prev === trail.length ? prev : trail.length));
        }, 1000);
        return () => window.clearInterval(id);
    }, []);

    const recordEvent = useCallback((count = 1) => {
        const now = Date.now();
        const cutoff = now - 60_000;
        const trail = trailRef.current.filter((ts) => ts >= cutoff);
        for (let i = 0; i < count; i++) trail.push(now);
        trailRef.current = trail;
        setRate((prev) => (prev === trail.length ? prev : trail.length));
    }, []);

    return { rate, recordEvent };
}

/**
 * Runtime-narrow an unknown network payload into a `HistoryResponse`, or
 * return `null` when the shape is wrong. Network input is untrusted - a
 * single bad row from the server must not crash the tab.
 */
export function parseHistoryResponse(value: unknown): HistoryResponse | null {
    if (value === null || typeof value !== 'object') return null;
    if (!('events' in value) || !('count' in value)) return null;
    const rawEvents = (value as { events: unknown }).events;
    if (!Array.isArray(rawEvents)) return null;
    const count = (value as { count: unknown }).count;
    if (typeof count !== 'number') return null;
    // nextCursor/hasMore are additive - back-compat: absent => no more pages.
    const rawNextCursor = (value as { nextCursor?: unknown }).nextCursor;
    const nextCursor = typeof rawNextCursor === 'string' ? rawNextCursor : rawNextCursor === null ? null : null;
    const rawHasMore = (value as { hasMore?: unknown }).hasMore;
    const hasMore = typeof rawHasMore === 'boolean' ? rawHasMore : false;
    const events: SystemEventRow[] = [];
    for (const raw of rawEvents) {
        const row = parseHistoryRow(raw);
        if (!row) continue; // R6: drop malformed rows without aborting the page
        events.push(row);
    }
    const rawCatalog = (value as { catalog?: unknown }).catalog;
    const catalog = Array.isArray(rawCatalog) ? parseCatalog(rawCatalog) : undefined;
    return { events, count, nextCursor, hasMore, ...(catalog ? { catalog } : {}) };
}

/** Runtime-narrow one history row. Returns null on any shape failure (R6). */
export function parseHistoryRow(value: unknown): SystemEventRow | null {
    if (value === null || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    if (typeof obj.id !== 'string') return null;
    if (typeof obj.eventName !== 'string') return null;
    if (typeof obj.occurredAt !== 'string') return null;
    const prefix = typeof obj.prefix === 'string' ? obj.prefix : undefined;
    const renderer = typeof obj.renderer === 'string' ? obj.renderer : undefined;
    const actor = obj.actor;
    if (actor !== null && typeof actor !== 'string') return null;
    const payload = obj.payload;
    // Correlation columns - optional, nullable, never required (R6: pre-0369 rows).
    const runId = typeof obj.runId === 'string' ? obj.runId : obj.runId === null ? null : undefined;
    const entityKind = typeof obj.entityKind === 'string' ? obj.entityKind : obj.entityKind === null ? null : undefined;
    const entityId = typeof obj.entityId === 'string' ? obj.entityId : obj.entityId === null ? null : undefined;
    const sequence =
        typeof obj.sequence === 'number' && Number.isFinite(obj.sequence)
            ? obj.sequence
            : obj.sequence === null
              ? null
              : undefined;
    const base = {
        id: obj.id,
        eventName: obj.eventName,
        occurredAt: obj.occurredAt,
        actor,
        ...(prefix ? { prefix } : {}),
        ...(renderer ? { renderer } : {}),
    };
    if (payload === null) {
        return {
            ...base,
            payload: null,
            view: parseSystemEventView(obj.eventName, null),
            ...optionalCorrelation(runId, entityKind, entityId, sequence),
        };
    }
    if (typeof payload !== 'object' || Array.isArray(payload)) return null;
    const rawPayload = payload as Record<string, unknown>;
    const envelope = rawPayload.schemaVersion === 2 ? rawPayload : undefined;
    return {
        ...base,
        payload: systemEventData(rawPayload),
        ...(envelope ? { envelope } : {}),
        view: parseSystemEventView(obj.eventName, rawPayload),
        ...optionalCorrelation(runId, entityKind, entityId, sequence),
    };
}

/** Spread correlation fields only when they were present on the wire. */
function optionalCorrelation(
    runId: string | null | undefined,
    entityKind: string | null | undefined,
    entityId: string | null | undefined,
    sequence: number | null | undefined,
): Partial<SystemEventRow> {
    const out: Partial<SystemEventRow> = {};
    if (runId !== undefined) out.runId = runId;
    if (entityKind !== undefined) out.entityKind = entityKind;
    if (entityId !== undefined) out.entityId = entityId;
    if (sequence !== undefined) out.sequence = sequence;
    return out;
}

function parseCatalog(values: unknown[]): EventCatalogEntry[] | undefined {
    const entries: EventCatalogEntry[] = [];
    for (const raw of values) {
        if (raw === null || typeof raw !== 'object') return undefined;
        const obj = raw as Record<string, unknown>;
        if (
            typeof obj.name !== 'string' ||
            typeof obj.prefix !== 'string' ||
            typeof obj.source !== 'string' ||
            typeof obj.renderer !== 'string'
        ) {
            return undefined;
        }
        const tier = typeof obj.tier === 'string' ? obj.tier : undefined;
        const entry: EventCatalogEntry = {
            name: obj.name,
            prefix: obj.prefix,
            source: obj.source,
            renderer: obj.renderer,
            ...(tier !== undefined ? { tier } : {}),
        };
        entries.push(entry);
    }
    return entries;
}

/**
 * Runtime-narrow an unknown SSE frame into an {@link SseEnvelope}, or return
 * `null` when the frame is malformed. Network input is untrusted - the server
 * may push a keepalive comment (`: keepalive\n\n`) that we silently drop at
 * the EventSource layer, but a hand-rolled frame must still be checked
 * before being read into the row shape.
 */
function parseSseEnvelope(value: unknown): SseEnvelope | null {
    if (value === null || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    if (typeof obj.eventName !== 'string' || obj.eventName.length === 0) return null;
    if (typeof obj.occurredAt !== 'string') return null;
    const prefix = typeof obj.prefix === 'string' ? obj.prefix : undefined;
    const renderer = typeof obj.renderer === 'string' ? obj.renderer : undefined;
    const actor = obj.actor;
    if (actor !== null && typeof actor !== 'string') return null;
    const payload = obj.payload;
    if (payload !== null && (typeof payload !== 'object' || Array.isArray(payload))) return null;
    const rawPayload = payload as Record<string, unknown> | null;
    const envelope = rawPayload?.schemaVersion === 2 ? rawPayload : undefined;
    const payloadRecord = systemEventData(rawPayload);
    const runIdValue = obj.runId ?? payloadRecord?.runId;
    const entityKindValue = obj.entityKind ?? payloadRecord?.entityKind;
    const entityIdValue = obj.entityId ?? payloadRecord?.entityId;
    const sequenceValue = obj.sequence ?? payloadRecord?.sequence;
    const runId = typeof runIdValue === 'string' ? runIdValue : runIdValue === null ? null : undefined;
    const entityKind =
        typeof entityKindValue === 'string' ? entityKindValue : entityKindValue === null ? null : undefined;
    const entityId = typeof entityIdValue === 'string' ? entityIdValue : entityIdValue === null ? null : undefined;
    const sequence =
        typeof sequenceValue === 'number' && Number.isFinite(sequenceValue)
            ? sequenceValue
            : sequenceValue === null
              ? null
              : undefined;
    return {
        eventName: obj.eventName,
        occurredAt: obj.occurredAt,
        actor,
        ...(prefix ? { prefix } : {}),
        ...(renderer ? { renderer } : {}),
        payload: payloadRecord,
        ...(envelope ? { envelope } : {}),
        view: parseSystemEventView(obj.eventName, rawPayload),
        ...optionalCorrelation(runId, entityKind, entityId, sequence),
    };
}

/** Narrow a canonical v2 envelope into bounded display semantics. */
export function parseSystemEventView(eventName: string, payload: Record<string, unknown> | null): SystemEventView {
    const fallback = unavailableSystemEventView(eventName);
    if (payload?.schemaVersion !== 2) return fallback;
    const context = asRecord(payload.context);
    const presentation = asRecord(payload.presentation);
    const project = asRecord(context?.project);
    const producer = asRecord(context?.producer);
    const correlation = asRecord(context?.correlation);
    if (!context || !presentation || !project || !producer || !correlation) return fallback;

    const severity =
        presentation.severity === 'info' || presentation.severity === 'warning' || presentation.severity === 'error'
            ? presentation.severity
            : 'warning';
    const fields = Array.isArray(presentation.fields)
        ? presentation.fields
              .flatMap((field) => {
                  const record = asRecord(field);
                  const label = boundedDisplayText(record?.label, 64);
                  const fieldValue = boundedDisplayText(record?.value, 256);
                  return label && fieldValue ? [{ label, value: fieldValue }] : [];
              })
              .slice(0, 8)
        : [];
    const correlationFields: SystemEventDisplayField[] = [];
    const addCorrelation = (label: string, value: unknown): void => {
        const text = boundedDisplayText(value, 128);
        if (text) correlationFields.push({ label, value: text });
    };
    addCorrelation('Run', correlation.runId);
    addCorrelation('Execution', correlation.executionId);
    addCorrelation('Action', correlation.actionId);
    addCorrelation('Entity', joinEntity(correlation.entityKind, correlation.entityId));
    addCorrelation('Job', correlation.jobId);
    if (typeof correlation.sequence === 'number' && Number.isFinite(correlation.sequence)) {
        correlationFields.push({ label: 'Sequence', value: String(correlation.sequence) });
    }

    const packageName = boundedDisplayText(producer.package, 128) ?? 'unavailable';
    const subsystem = boundedDisplayText(producer.subsystem, 128);
    const action = parseDisplayAction(presentation.action);
    // Table cells use server-projected keys only (ADR-073). Tooltip still gets
    // correlationFields / presentation.action, which may include raw ids.
    const actionLabel = boundedDisplayText(presentation.actionLabel, 128) ?? 'unavailable';
    const agent = boundedDisplayText(presentation.agent, 128);
    const correlators = boundedDisplayText(presentation.correlators, 512);

    return {
        severity,
        summary: boundedDisplayText(presentation.summary, 512) ?? 'unavailable',
        description: boundedDisplayText(presentation.description, 512) ?? 'Description unavailable.',
        fields,
        projectName: boundedDisplayText(project.name, 128) ?? 'unavailable',
        projectRoot: boundedDisplayText(project.root, 256) ?? 'unavailable',
        producer: subsystem ? `${packageName} / ${subsystem}` : packageName,
        correlation: correlators ?? 'unavailable',
        correlationFields,
        outcome: boundedDisplayText(presentation.outcome, 128) ?? 'unavailable',
        action,
        actionLabel,
        agent,
    };
}

function unavailableSystemEventView(eventName: string): SystemEventView {
    const safeName = boundedDisplayText(eventName, 128) ?? 'unknown';
    return {
        severity: 'warning',
        summary: 'unavailable',
        description: `Canonical context unavailable for ${safeName}.`,
        fields: [],
        projectName: 'unavailable',
        projectRoot: 'unavailable',
        producer: 'unavailable',
        correlation: 'unavailable',
        correlationFields: [],
        outcome: 'unavailable',
        action: null,
        actionLabel: 'unavailable',
        agent: null,
    };
}

function parseDisplayAction(value: unknown): SystemEventDisplayAction | null {
    const action = asRecord(value);
    if (!action || (action.kind !== 'command' && action.kind !== 'filter' && action.kind !== 'path')) return null;
    const label = boundedDisplayText(action.label, 128);
    const actionValue = boundedDisplayText(action.value, 256);
    return label && actionValue ? { label, kind: action.kind, value: actionValue } : null;
}

function boundedDisplayText(value: unknown, maxLength: number): string | null {
    if (typeof value !== 'string' || value.length === 0) return null;
    return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`;
}

function joinEntity(kind: unknown, id: unknown): string | null {
    const safeKind = boundedDisplayText(kind, 64);
    const safeId = boundedDisplayText(id, 128);
    if (safeKind && safeId) return `${safeKind}:${safeId}`;
    return safeKind ?? safeId;
}

/**
 * Correlator precedence for the tooltip title (R5, 0601): entity, run,
 * execution, action, then job identity. The persisted history-row ID is used
 * only when no semantic correlator exists — and never for a synthetic live
 * SSE row (`live-` prefix), which renders the event name alone.
 */
const CORRELATOR_PRECEDENCE = ['Entity', 'Run', 'Execution', 'Action', 'Job'] as const;

export function tooltipTitle(event: SystemEventRow, view: SystemEventView): string {
    for (const label of CORRELATOR_PRECEDENCE) {
        const field = view.correlationFields.find((f) => f.label === label);
        if (field !== undefined && field.value !== '') return `${event.eventName} · ${field.value}`;
    }
    if (event.id !== '' && !event.id.startsWith('live-')) return `${event.eventName} · ${event.id}`;
    return event.eventName;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function systemEventData(payload: Record<string, unknown> | null): Record<string, unknown> | null {
    if (payload?.schemaVersion !== 2) return payload;
    return asRecord(payload.data);
}

export const formatDuration = sharedFormatDuration;

/**
 * Board glyph for a missing or unusable projected field.
 * Parsers keep the `unavailable` sentinel; the table, tooltip, and detail render `-`.
 */
export function displayValue(value: string | null | undefined): string {
    return value && value !== 'unavailable' ? value : '-';
}

/** Serialize UI filter state into the server-side query params. */
export function serializeFilter(
    filter: Partial<ObservabilityFilterValues>,
    timeRange: ObservabilityTimeRange,
): ActiveFilter {
    const out: ActiveFilter = {};
    if (filter.selectedPrefixes && filter.selectedPrefixes.size === 1) {
        out.prefix = [...filter.selectedPrefixes][0];
    }
    const query = filter.searchQuery?.trim() ?? '';
    if (query !== '' && filter.searchScope === 'name') out.names = query;
    if (query !== '' && filter.searchScope === 'actor') out.actor = query;
    if (filter.runId && filter.runId.trim() !== '') out.runId = filter.runId.trim();

    const since = timeRangeSince(timeRange);
    if (since) out.since = since;

    return out;
}

/** Apply a System Events deep-link intent (runId and/or eventName) to a filter snapshot. */
export function applyNavIntentToFilter(
    base: ObservabilityFilterValues,
    intent: ObservabilityNavIntent | null | undefined,
): ObservabilityFilterValues {
    if (intent?.tab !== 'system-events') return base;
    const nextRunId = intent.runId !== undefined ? intent.runId : base.runId;
    const nextQuery = intent.eventName !== undefined ? intent.eventName : base.searchQuery;
    const nextScope = intent.eventName !== undefined ? 'name' : base.searchScope;
    if (base.runId === nextRunId && base.searchQuery === nextQuery && base.searchScope === nextScope) {
        return base;
    }
    return {
        ...base,
        runId: nextRunId,
        searchQuery: nextQuery,
        searchScope: nextScope,
    };
}

/**
 * Client-side post-filter predicate applied to the current page for immediate
 * UX. Also gates SSE prepend so a non-matching frame is silently dropped (R5).
 *
 * All filter dimensions are applied client-side so the UI responds instantly
 * to control changes. The debounced `serializeFilter` drives the server query
 * in parallel, which narrows the paginated result set.
 *
 * Exported for the task-0794 R7 regression test, which pins that an
 * uncataloged (undefined-tier) row stays visible under default filters.
 */
export function matchesClientFilter(
    evt: {
        eventName: string;
        occurredAt: string;
        actor: string | null;
        prefix?: string;
        payload?: Record<string, unknown> | null;
        view?: SystemEventView;
        runId?: string | null;
    },
    filter: ObservabilityFilterValues,
    tierByName: Map<string, string>,
): boolean {
    // Prefix: when any prefixes are selected, filter client-side for immediate UX.
    if (filter.selectedPrefixes.size >= 1) {
        const prefix = evt.prefix ?? evt.eventName.split('.')[0] ?? evt.eventName;
        if (!filter.selectedPrefixes.has(prefix)) return false;
    }
    if (filter.tierFilter !== 'all') {
        const entryTier = tierByName.get(evt.eventName);
        if (entryTier !== filter.tierFilter) {
            if (!(filter.tierFilter === 'default' && entryTier === undefined)) return false;
        }
    }
    if (filter.severity !== 'all') {
        const view = evt.view ?? parseSystemEventView(evt.eventName, evt.payload ?? null);
        if (view.severity !== filter.severity) return false;
    }
    // Search: client-side substring match, scoped to the selected field(s).
    if (filter.searchQuery.trim() !== '') {
        const query = filter.searchQuery.toLowerCase();
        let matches = false;
        if (filter.searchScope === 'name' || filter.searchScope === 'all') {
            matches = matches || evt.eventName.toLowerCase().includes(query);
        }
        if (filter.searchScope === 'actor' || filter.searchScope === 'all') {
            matches = matches || (evt.actor?.toLowerCase().includes(query) ?? false);
        }
        if (filter.searchScope === 'payload' && evt.payload) {
            matches = matches || JSON.stringify(evt.payload).toLowerCase().includes(query);
        }
        if (!matches) return false;
    }
    // Run ID: client-side filter for immediate UX (also sent to server).
    if (filter.runId.trim() !== '') {
        if (evt.runId !== filter.runId.trim()) return false;
    }
    return true;
}

export interface EventSortState {
    key: EventColumnKey;
    direction: 'asc' | 'desc';
}

export const DEFAULT_SORT_STATE: EventSortState = {
    key: 'time',
    direction: 'desc',
};

function severityRank(sev: SystemEventSeverity): number {
    return sev === 'info' ? 0 : sev === 'warning' ? 1 : 2;
}

export function sortEventRows(rows: SystemEventRow[], sort: EventSortState = DEFAULT_SORT_STATE): SystemEventRow[] {
    if (rows.length <= 1) return rows.slice();
    const keyed = rows.map((row, idx) => {
        let numKey = 0;
        let strKey = '';
        if (sort.key === 'time') {
            const parsed = Date.parse(row.occurredAt);
            numKey = Number.isNaN(parsed) ? -Infinity : parsed;
        } else if (sort.key === 'event') {
            strKey = row.eventName;
        } else if (
            sort.key === 'severity' ||
            sort.key === 'summary' ||
            sort.key === 'correlation' ||
            sort.key === 'agent' ||
            sort.key === 'outcome'
        ) {
            const view = row.view ?? parseSystemEventView(row.eventName, row.payload ?? null);
            switch (sort.key) {
                case 'severity':
                    numKey = severityRank(view.severity);
                    break;
                case 'summary':
                    strKey = view.summary ?? '';
                    break;
                case 'correlation':
                    strKey = view.correlation ?? '';
                    break;
                case 'agent':
                    strKey = view.agent ?? '';
                    break;
                case 'outcome':
                    strKey = view.outcome ?? '';
                    break;
            }
        }
        return { row, idx, numKey, strKey };
    });

    const dir = sort.direction === 'asc' ? 1 : -1;
    const isNumeric = sort.key === 'time' || sort.key === 'severity';
    const isString =
        sort.key === 'event' ||
        sort.key === 'summary' ||
        sort.key === 'correlation' ||
        sort.key === 'agent' ||
        sort.key === 'outcome';

    keyed.sort((a, b) => {
        let cmp = 0;
        if (isNumeric) {
            cmp = a.numKey === b.numKey ? 0 : a.numKey < b.numKey ? -1 : 1;
        } else if (isString) {
            cmp = a.strKey.localeCompare(b.strKey);
        }
        if (cmp !== 0) return cmp * dir;
        // Stable tie-breaker: keep original index
        return a.idx - b.idx;
    });

    return keyed.map((item) => item.row);
}

export { CopyValueButton };

/**
 * System Events tab (task 0189 R5, rebuilt on server-side queries in 0375).
 *
 * Initial fetch loads the most recent `HISTORY_LIMIT` rows from
 * `/api/events/history` newest-first, with server-side filter params. After
 * mount, an `EventSource` against `/api/events/planning` prepends each fired
 * event to the top of the list - but only if it passes the active filter (R5).
 * A "Load older" affordance advances the opaque keyset cursor to page backward.
 *
 * The cap-and-prune contract is server-side: this tab never assumes the
 * ledger will fit in memory. Filter changes are debounced (≥250ms) so the
 * input does not fire a request per keystroke.
 */
export default function SystemEventsTab({ onLivenessChange, timeRange, navIntent }: ObservabilityTabProps) {
    const [visibleColumns, setVisibleColumns] = useState<EventColumnKey[]>(() => loadVisibleColumns());
    const [sortState, setSortState] = useState<EventSortState>(DEFAULT_SORT_STATE);

    const handleSort = useCallback((key: EventColumnKey) => {
        setSortState((prev) => {
            if (prev.key === key) {
                return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
            }
            return { key, direction: 'asc' };
        });
    }, []);

    const [liveEnabled, setLiveEnabled] = useState(true);
    const [page, setPage] = useState<SystemEventRow[]>([]);
    const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
    const [queryStatus, setQueryStatus] = useState<QueryStatus>('idle');
    const [queryError, setQueryError] = useState<string | null>(null);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);

    // Summary chart & per-event-type rollup (mirrors WorkflowTab's Volume + Detail sections).
    const [summary, setSummary] = useState<ObservabilitySummaryResponse | null>(null);
    const [summaryLoading, setSummaryLoading] = useState(true);
    const [summaryError, setSummaryError] = useState<string | null>(null);
    const summaryFetchIdRef = useRef(0);

    const [filter, setFilter] = useState<ObservabilityFilterValues>(() =>
        applyNavIntentToFilter(DEFAULT_FILTER, navIntent),
    );
    // Debounced filter - the actual server query driver.
    const [debouncedFilter, setDebouncedFilter] = useState<ObservabilityFilterValues>(() =>
        applyNavIntentToFilter(DEFAULT_FILTER, navIntent),
    );

    // Liveness strip state (task 0222). `sseStatus` is tri-state so the
    // indicator can render connecting/live/errored distinctly.
    const [sseStatus, setSseStatus] = useState<SseStatus>('connecting');
    const { rate, recordEvent } = useRollingEventRate();

    const lastEventAt = page[0]?.occurredAt ?? null;
    // Report liveness state changes to shell (J92 R4/R6).
    useEffect(() => {
        onLivenessChange?.({
            status: !liveEnabled ? 'paused' : sseStatus,
            rate,
            lastEventAt,
        });
    }, [liveEnabled, sseStatus, rate, lastEventAt, onLivenessChange]);

    // Tier lookup map for client-side tier post-filter + SSE gate.
    const tierByName = useMemo(() => {
        const map = new Map<string, string>();
        for (const entry of catalog) {
            if (entry.tier) map.set(entry.name, entry.tier);
        }
        return map;
    }, [catalog]);

    // Debounce filter mutations (≥250ms) so the input fires one request per
    // settled change, not per keystroke.
    useEffect(() => {
        const handle = window.setTimeout(() => {
            setDebouncedFilter(filter);
        }, 250);
        return () => window.clearTimeout(handle);
    }, [filter]);

    // Cross-tab intent (E72 R6 / A82 1424 R6): a deep link in another tab sets our run-id and/or
    // event-name filter. Applied to both filter states so the server query is filtered on
    // the first fetch, not only after the debounce settles.
    useEffect(() => {
        setFilter((prev) => applyNavIntentToFilter(prev, navIntent));
        setDebouncedFilter((prev) => applyNavIntentToFilter(prev, navIntent));
    }, [navIntent]);

    const trimmedEvents = usePartialSources('events', timeRange);
    const partialEvents =
        trimmedEvents?.filter(({ name }) => filter.selectedPrefixes.size === 0 || filter.selectedPrefixes.has(name)) ??
        null;
    const activeFilter = useMemo(() => serializeFilter(debouncedFilter, timeRange), [debouncedFilter, timeRange]);

    // Fetch event volume buckets and per-event-type summary over the selected time range.
    useEffect(() => {
        const myId = ++summaryFetchIdRef.current;
        const controller = new AbortController();
        setSummaryLoading(true);
        setSummaryError(null);
        (async () => {
            try {
                const nowMs = Date.now();
                const sinceIso = timeRangeSince(timeRange, nowMs) ?? new Date(0).toISOString();
                const untilIso = new Date(nowMs).toISOString();
                const params = new URLSearchParams({ since: sinceIso, until: untilIso, range: timeRange });
                const res = await fetchWithTimeout(
                    new Request(`${resolveApiUrl()}/observability/summary?${params.toString()}`, {
                        signal: controller.signal,
                    }),
                    10_000,
                );
                if (myId !== summaryFetchIdRef.current) return;
                if (!res.ok) {
                    const errText = await res.text();
                    throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
                }
                const json = (await res.json()) as ObservabilitySummaryResponse;
                if (myId !== summaryFetchIdRef.current) return;
                setSummary(json);
                setSummaryLoading(false);
            } catch (err) {
                if (controller.signal.aborted || myId !== summaryFetchIdRef.current) return;
                setSummaryError(err instanceof Error ? err.message : String(err));
                setSummaryLoading(false);
            }
        })();
        return () => controller.abort();
    }, [timeRange]);

    const eventVolume = useMemo(
        () =>
            capStackedSeries(
                Array.isArray(summary?.eventVolumeBuckets) ? summary.eventVolumeBuckets : [],
                (b) => b.byPrefix,
            ),
        [summary?.eventVolumeBuckets],
    );
    const topEventTypes = Array.isArray(summary?.topEventTypes) ? summary.topEventTypes : [];
    const hasUnknownSeverity = topEventTypes.some((row) => (row.bySeverity?.unknown ?? 0) > 0);

    // Initial + filter-change fetch (resets the page to the newest page).
    const fetchIdRef = useRef(0);
    const loadMoreAbortRef = useRef<AbortController | null>(null);
    const liveSeqRef = useRef(0);
    useEffect(() => {
        const myId = ++fetchIdRef.current;
        loadMoreAbortRef.current?.abort();
        loadMoreAbortRef.current = null;
        // The superseded page's `finally` is fenced to its own fetch id, so clear its flag here.
        setLoadingMore(false);
        const controller = new AbortController();
        setQueryStatus('loading');
        setQueryError(null);
        (async () => {
            try {
                const res = await fetchWithTimeout(
                    new Request(historyUrl({ ...activeFilter, limit: HISTORY_LIMIT }), {
                        signal: controller.signal,
                    }),
                );
                if (!res.ok) {
                    const body: unknown = await res.json().catch(() => null);
                    const code = (body as { code?: string } | null)?.code;
                    if (code === 'UNKNOWN_PREFIX' || code === 'MALFORMED_CURSOR') {
                        throw new Error(`${code}: ${(body as { error?: string }).error ?? res.status}`);
                    }
                    throw new Error(`history fetch failed: ${res.status}`);
                }
                const raw: unknown = await res.json();
                const body = parseHistoryResponse(raw);
                if (!body) throw new Error('history response failed schema validation');
                if (myId !== fetchIdRef.current) return; // stale - a newer fetch superseded us
                setPage(body.events);
                if (body.catalog) setCatalog(body.catalog);
                setNextCursor(body.nextCursor);
                setHasMore(body.hasMore);
                setQueryStatus('loaded');
            } catch (err) {
                if (controller.signal.aborted) return;
                if (myId !== fetchIdRef.current) return;
                setQueryError(err instanceof Error ? err.message : String(err));
                setQueryStatus('error');
            }
        })();
        return () => controller.abort();
    }, [activeFilter]);

    // Load older: append the next page via the opaque cursor, fenced to active filter fetchId.
    const loadMore = useCallback(async () => {
        if (!hasMore || loadingMore || nextCursor === null) return;
        const myId = fetchIdRef.current;
        loadMoreAbortRef.current?.abort();
        const controller = new AbortController();
        loadMoreAbortRef.current = controller;
        setLoadingMore(true);
        try {
            const res = await fetchWithTimeout(
                new Request(historyUrl({ ...activeFilter, limit: HISTORY_LIMIT, cursor: nextCursor }), {
                    signal: controller.signal,
                }),
            );
            if (!res.ok) throw new Error(`history fetch failed: ${res.status}`);
            const raw: unknown = await res.json();
            const body = parseHistoryResponse(raw);
            if (!body) throw new Error('history response failed schema validation');
            if (controller.signal.aborted || myId !== fetchIdRef.current) return;
            // Append older rows; dedup by id to guard against cursor edge cases.
            setPage((prev) => {
                const seen = new Set(prev.map((e) => e.id));
                const older = body.events.filter((e) => !seen.has(e.id));
                return [...prev, ...older];
            });
            if (body.catalog) setCatalog(body.catalog);
            setNextCursor(body.nextCursor);
            setHasMore(body.hasMore);
        } catch (err) {
            if (controller.signal.aborted || myId !== fetchIdRef.current) return;
            setQueryError(err instanceof Error ? err.message : String(err));
        } finally {
            if (myId === fetchIdRef.current) setLoadingMore(false);
        }
    }, [hasMore, loadingMore, nextCursor, activeFilter]);

    // Live tail via SSE - prepends each new event to the top of the list,
    // but only if it passes the active filter (R5) and live tail is enabled (J92 R4).
    const filterRef = useRef(filter);
    filterRef.current = filter;
    const tierRef = useRef(tierByName);
    tierRef.current = tierByName;
    const pendingEventsRef = useRef<SystemEventRow[]>([]);
    const rafIdRef = useRef<number | null>(null);

    const flushPendingEvents = useCallback(() => {
        rafIdRef.current = null;
        const batch = pendingEventsRef.current;
        if (batch.length === 0) return;
        pendingEventsRef.current = [];
        const currentFilter = filterRef.current;
        const currentTier = tierRef.current;
        const matching = batch.filter((row) => matchesClientFilter(row, currentFilter, currentTier));
        if (matching.length === 0) return;
        const newestFirst = matching.reverse();
        setPage((prev) => {
            const merged = [...newestFirst, ...prev];
            return merged.length > 1000 ? merged.slice(0, 1000) : merged;
        });
        recordEvent(newestFirst.length);
    }, [recordEvent]);

    // Clear queued live frames when the server filter resets the page.
    useEffect(() => {
        void activeFilter;
        pendingEventsRef.current = [];
        if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = null;
        }
    }, [activeFilter]);

    useEffect(() => {
        if (!liveEnabled) return;
        if (typeof EventSource === 'undefined') return;
        // One shared planning stream for the whole tab (K4 R12); this pane only renders what it gets.
        setSseStatus('connecting');
        const releaseConnection = subscribePlanningConnection((connected) => {
            setSseStatus(connected ? 'live' : 'errored');
        });
        const releaseEvents = subscribePlanningEvents((event) => {
            try {
                const envelope = parseSseEnvelope(event.frame);
                if (!envelope) return; // malformed frame - drop silently
                if (envelope.eventName === 'connected') return;
                // R5: gate SSE prepend by the active filter so a non-matching
                // frame does not pollute the filtered view.
                const currentFilter = filterRef.current;
                const currentTier = tierRef.current;
                if (
                    !matchesClientFilter(
                        {
                            eventName: envelope.eventName,
                            occurredAt: envelope.occurredAt,
                            actor: envelope.actor,
                            ...(envelope.prefix ? { prefix: envelope.prefix } : {}),
                            payload: envelope.payload,
                            view: envelope.view,
                            ...(envelope.runId !== undefined ? { runId: envelope.runId } : {}),
                        },
                        currentFilter,
                        currentTier,
                    )
                ) {
                    return;
                }
                const liveKey = envelope.sequence ?? ++liveSeqRef.current;
                const row: SystemEventRow = {
                    id: `live-${envelope.occurredAt}-${envelope.eventName}-${liveKey}`,
                    eventName: envelope.eventName,
                    occurredAt: envelope.occurredAt,
                    actor: envelope.actor,
                    ...(envelope.prefix ? { prefix: envelope.prefix } : {}),
                    ...(envelope.renderer ? { renderer: envelope.renderer } : {}),
                    payload: envelope.payload,
                    ...(envelope.envelope ? { envelope: envelope.envelope } : {}),
                    view: envelope.view,
                    ...optionalCorrelation(envelope.runId, envelope.entityKind, envelope.entityId, envelope.sequence),
                };
                pendingEventsRef.current.push(row);
                if (typeof requestAnimationFrame === 'function') {
                    if (rafIdRef.current === null) {
                        rafIdRef.current = requestAnimationFrame(flushPendingEvents);
                    }
                } else {
                    flushPendingEvents();
                }
            } catch {
                // Drop malformed frames silently - a bad row must not break the live tail.
            }
        });
        return () => {
            if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = null;
            }
            pendingEventsRef.current = [];
            releaseEvents();
            releaseConnection();
        };
    }, [liveEnabled, flushPendingEvents]);

    const prefixOptions = useMemo(
        () =>
            Array.from(
                new Set([
                    ...catalog.map((entry) => entry.prefix),
                    ...page.map((evt) => evt.prefix ?? evt.eventName.split('.')[0] ?? evt.eventName),
                ]),
            ).sort(),
        [catalog, page],
    );

    const clearFilters = useCallback(() => {
        setFilter(DEFAULT_FILTER);
    }, []);

    const handleToggleLive = useCallback(() => {
        setLiveEnabled((prev) => !prev);
    }, []);

    // Client-side post-filter for immediate UX. The debounced filter drives
    // the server query; the immediate filter drives the visible rows.
    const visiblePage = useMemo(
        () => page.filter((evt) => matchesClientFilter(evt, filter, tierByName)),
        [page, filter, tierByName],
    );
    const sortedPage = useMemo(() => sortEventRows(visiblePage, sortState), [visiblePage, sortState]);

    if (queryStatus === 'error') {
        return (
            <div className="p-4 text-sm text-error" role="alert">
                Failed to load event history: {queryError}
            </div>
        );
    }
    if (queryStatus === 'idle' || queryStatus === 'loading') {
        return (
            <div className="flex items-center justify-center h-32 text-spur-text-muted text-sm">
                <Loading size="sm" /> Loading event history…
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4" data-system-events-tab>
            {/* Filter Bar (J92 R2/R3/R4) — time-range presets live in the shell (task 0793 R2) */}
            <ObservabilityFilters
                filters={filter}
                onFiltersChange={setFilter}
                onClearFilters={clearFilters}
                prefixOptions={prefixOptions}
                getPrefixColor={getPrefixColor}
                liveEnabled={liveEnabled}
                onToggleLive={handleToggleLive}
                shownCount={visiblePage.length}
                totalCount={page.length}
                coverage={
                    <CoverageInfo tab="system-events" partial={(partialEvents?.length ?? 0) > 0}>
                        <p>The newest 10,000 rows of each event type are kept unless the server config sets a limit.</p>
                        <p>MCP and A2A events have no row limit by default.</p>
                        <PartialSourceLines partial={partialEvents} />
                    </CoverageInfo>
                }
                actions={
                    <ColumnCustomizer visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} />
                }
            />

            <VolumeCard
                title="Event Volume Over Time"
                subtitle="Distribution stacked by event prefix"
                volume={eventVolume}
                loading={summaryLoading}
                error={summaryError && `Failed to load event volume: ${summaryError}`}
                emptyText="No event activity recorded in this time range."
                testIds={{
                    chart: 'system-events-volume-chart',
                    empty: 'system-events-chart-empty',
                    loading: 'system-events-volume-loading',
                    error: 'system-events-volume-error',
                }}
            />

            <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Event Detail</h3>
                {summaryLoading ? (
                    <div className="h-24 bg-base-300/60 rounded-lg animate-pulse" />
                ) : summaryError ? (
                    <div className="p-3 rounded-lg bg-error/10 border border-error/20 text-error text-xs">
                        Failed to load event summary: {summaryError}
                    </div>
                ) : topEventTypes.length === 0 ? (
                    <div className="py-6 text-center text-xs text-base-content/50">
                        No event activity recorded in this time range.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table
                            className="table table-xs w-full font-mono text-xs"
                            data-testid="system-events-detail-table"
                        >
                            <thead>
                                <tr className="border-b border-base-content/10 text-base-content/60">
                                    <th>Event Name</th>
                                    <th>Prefix</th>
                                    <th className="text-right">Count</th>
                                    <th className="text-right">Info</th>
                                    <th className="text-right">Warning</th>
                                    <th className="text-right">Error</th>
                                    {hasUnknownSeverity && <th className="text-right">Unknown</th>}
                                    <th className="text-right">Avg (ms)</th>
                                    <th className="text-right">Latest</th>
                                </tr>
                            </thead>
                            <tbody>
                                {topEventTypes.map((row) => {
                                    const sev = row.bySeverity;
                                    const errCount = sev?.error ?? row.failureCount;
                                    return (
                                        <tr key={row.name} className="hover:bg-base-300/40">
                                            <td className="font-semibold text-base-content">{row.name}</td>
                                            <td className={getPrefixColor(row.prefix)}>{row.prefix}</td>
                                            <td className="text-right text-base-content/80 tabular-nums font-semibold">
                                                {fmtInt(row.count)}
                                            </td>
                                            <td
                                                className={`text-right tabular-nums ${
                                                    (sev?.info ?? 0) > 0
                                                        ? 'text-base-content/80'
                                                        : 'text-base-content/40'
                                                }`}
                                            >
                                                {sev ? fmtInt(sev.info) : '—'}
                                            </td>
                                            <td
                                                className={`text-right tabular-nums ${
                                                    (sev?.warning ?? 0) > 0
                                                        ? 'text-warning font-semibold'
                                                        : 'text-base-content/40'
                                                }`}
                                            >
                                                {sev ? fmtInt(sev.warning) : '—'}
                                            </td>
                                            <td
                                                className={`text-right tabular-nums ${
                                                    errCount > 0 ? 'text-error font-semibold' : 'text-base-content/40'
                                                }`}
                                            >
                                                {fmtInt(errCount)}
                                            </td>
                                            {hasUnknownSeverity && (
                                                <td
                                                    className={`text-right tabular-nums ${
                                                        (sev?.unknown ?? 0) > 0
                                                            ? 'text-base-content/70'
                                                            : 'text-base-content/40'
                                                    }`}
                                                >
                                                    {sev ? fmtInt(sev.unknown) : '—'}
                                                </td>
                                            )}
                                            <td className="text-right text-base-content/80 tabular-nums">
                                                {row.avgDurationMs !== null && Number.isFinite(row.avgDurationMs)
                                                    ? Math.round(row.avgDurationMs).toLocaleString()
                                                    : '—'}
                                            </td>
                                            <td className="text-right text-base-content/50 whitespace-nowrap">
                                                {formatLocalTime(row.latestAt)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            <div className="bg-base-200 rounded-xl shadow-sm border border-base-content/10 overflow-hidden flex flex-col">
                <div className="px-4 pt-4 pb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Recent Runs</h3>
                </div>
                {sortedPage.length === 0 ? (
                    <div className="p-8 text-sm text-spur-text-muted italic text-center">
                        {page.length === 0
                            ? 'No system events yet. New events from the planning bus will appear here in real time.'
                            : 'No events match the active filters.'}
                    </div>
                ) : (
                    <SystemEventsTable
                        rows={sortedPage}
                        catalog={catalog}
                        visibleColumns={visibleColumns}
                        sortState={sortState}
                        onSortChange={handleSort}
                    />
                )}
                {/* Load older affordance - advances the opaque keyset cursor (R1). */}
                {hasMore && (
                    <div className="px-4 py-2 border-t border-base-content/10 bg-base-200/50 shrink-0 flex justify-center">
                        <button
                            type="button"
                            onClick={loadMore}
                            disabled={loadingMore}
                            data-load-older
                            className="text-[11px] text-spur-text-muted hover:text-spur-text px-3 py-1 rounded border border-spur-border/40 hover:border-spur-text/40 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-wait focus:outline-none focus:ring-2 focus:ring-spur-text/40"
                        >
                            {loadingMore ? 'Loading…' : 'Load older'}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * Responsive system events table:
 *  - On wide viewports: customizable columns with full metadata.
 *  - On narrow viewports (<640px): two-column collapse (Time + Event).
 *  - Expandable row disclosure (R3) for raw forensic details.
 */
const SystemEventsTable = memo(function SystemEventsTable({
    rows,
    catalog,
    visibleColumns = DEFAULT_VISIBLE_COLUMNS as EventColumnKey[],
    sortState = DEFAULT_SORT_STATE,
    onSortChange = () => {},
}: {
    rows: SystemEventRow[];
    catalog: EventCatalogEntry[];
    visibleColumns?: EventColumnKey[];
    sortState?: EventSortState;
    onSortChange?: (key: EventColumnKey) => void;
}) {
    const tierByName = useMemo(() => {
        const map = new Map<string, string>();
        for (const entry of catalog) {
            if (entry.tier) map.set(entry.name, entry.tier);
        }
        return map;
    }, [catalog]);

    const isCompact = useMediaQuery('(max-width: 639px)');
    const columnMap = useMemo(() => new Map(ALL_COLUMNS.map((c) => [c.key, c])), []);

    return (
        <section className="overflow-x-auto min-w-0" data-system-events-tab aria-label="System events">
            <table
                className={`w-full ${isCompact ? 'min-w-0' : 'min-w-[1000px]'} text-xs border-separate border-spacing-0 table-fixed`}
            >
                <colgroup>
                    {isCompact ? (
                        <>
                            <col className="w-24" />
                            <col className="w-full" />
                        </>
                    ) : (
                        visibleColumns.map((colKey) => (
                            <col key={colKey} className={columnMap.get(colKey)?.colWidth ?? 'w-24'} />
                        ))
                    )}
                </colgroup>
                <thead className="sticky top-0 z-10 bg-base-200">
                    <tr className="text-left text-spur-text-muted uppercase tracking-wide text-[10px]">
                        {isCompact ? (
                            <>
                                <th scope="col" className="font-semibold px-3 py-1.5 border-b border-spur-border">
                                    Time
                                </th>
                                <th scope="col" className="font-semibold px-3 py-1.5 border-b border-spur-border">
                                    Event
                                </th>
                            </>
                        ) : (
                            visibleColumns.map((colKey) => {
                                const def = columnMap.get(colKey);
                                if (!def) return null;
                                const isSorted = sortState.key === colKey;
                                const sortIcon = isSorted ? (sortState.direction === 'asc' ? ' ▲' : ' ▼') : '';
                                const ariaSort = isSorted
                                    ? sortState.direction === 'asc'
                                        ? 'ascending'
                                        : 'descending'
                                    : 'none';

                                if (def.sortable) {
                                    return (
                                        <th
                                            key={colKey}
                                            scope="col"
                                            aria-sort={ariaSort}
                                            className="font-semibold px-3 py-1.5 border-b border-spur-border select-none"
                                        >
                                            <button
                                                type="button"
                                                onClick={() => onSortChange(colKey)}
                                                className="flex items-center gap-1 uppercase tracking-wide text-[10px] font-semibold text-spur-text-muted hover:text-spur-text transition-colors cursor-pointer bg-transparent border-0 p-0 focus:outline-none focus:ring-1 focus:ring-primary/40 rounded"
                                            >
                                                <span>{def.label}</span>
                                                {sortIcon && <span aria-hidden="true">{sortIcon}</span>}
                                            </button>
                                        </th>
                                    );
                                }

                                return (
                                    <th
                                        key={colKey}
                                        scope="col"
                                        className="font-semibold px-3 py-1.5 border-b border-spur-border"
                                    >
                                        {def.label}
                                    </th>
                                );
                            })
                        )}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((evt) => (
                        <EventTableRow
                            key={evt.id}
                            event={evt}
                            tier={tierByName.get(evt.eventName) ?? 'default'}
                            compact={isCompact}
                            visibleColumns={visibleColumns}
                        />
                    ))}
                </tbody>
            </table>
        </section>
    );
});

export const SeverityLabel = memo(function SeverityLabel({ severity }: { severity: SystemEventSeverity }) {
    const config = useMemo(() => {
        switch (severity) {
            case 'error':
                return { icon: '✕', badgeClass: 'bg-error/15 text-error border-error/30' };
            case 'warning':
                return { icon: '▲', badgeClass: 'bg-warning/15 text-warning border-warning/30' };
            default:
                return { icon: '●', badgeClass: 'bg-base-content/10 text-base-content/70 border-base-content/20' };
        }
    }, [severity]);

    return (
        <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${config.badgeClass} whitespace-nowrap`}
        >
            <span aria-hidden="true">{config.icon}</span>
            <span>{severity}</span>
        </span>
    );
});

/**
 * Event table row with a persistent, keyboard-reachable detail panel (R4).
 */
const EventTableRow = memo(function EventTableRow({
    event,
    tier,
    compact,
    visibleColumns = DEFAULT_VISIBLE_COLUMNS as EventColumnKey[],
}: {
    event: SystemEventRow;
    tier: string;
    compact: boolean;
    visibleColumns?: EventColumnKey[];
}) {
    const prefix = event.prefix ?? event.eventName.split('.')[0] ?? event.eventName;
    const view = useMemo(
        () => event.view ?? parseSystemEventView(event.eventName, event.payload ?? null),
        [event.eventName, event.payload, event.view],
    );
    const colorClass = getPrefixColor(prefix);
    const [expanded, setExpanded] = useState(false);

    const actorLabel = displayValue(event.actor);

    const onToggle = useCallback(() => setExpanded((prev) => !prev), []);
    const onKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        setExpanded(false);
        e.stopPropagation();
    }, []);

    // The event-name detail surface. `PinnableTooltip` owns the interaction contract — hover,
    // keyboard focus, pin, Escape, outside activation and the single-pinned rule — so this row
    // owns only the content and the two pin guidances.
    const eventTooltip = (
        <PinnableTooltip
            trigger={event.eventName}
            triggerLabel={`Context for ${event.eventName}. Hover to preview; click to pin for select and copy.`}
            triggerTestId="system-event-name"
            triggerClassName={`font-mono font-semibold truncate block max-w-full text-left cursor-pointer bg-transparent border-0 p-0 ${colorClass}`}
            title={tooltipTitle(event, view)}
            testId="system-event-payload-tooltip"
            footer={({ pinned }) =>
                pinned ? 'Select to copy · Esc or outside click to close' : 'Click event name to lock for copy'
            }
        >
            <p className="mb-2 text-spur-text leading-relaxed" data-testid="system-event-description">
                {view.description}
            </p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 max-h-80 overflow-y-auto">
                <dt className="text-spur-text-muted">Summary</dt>
                <dd className="break-words">{displayValue(view.summary)}</dd>
                <dt className="text-spur-text-muted">Severity</dt>
                <dd>
                    <SeverityLabel severity={view.severity} />
                </dd>
                {view.fields.map((field) => (
                    <div className="contents" key={field.label + field.value}>
                        <dt className="text-spur-text-muted">{field.label}</dt>
                        <dd className="font-mono break-all">{displayValue(field.value)}</dd>
                    </div>
                ))}
                <dt className="text-spur-text-muted">Producer</dt>
                <dd className="font-mono break-all">{displayValue(view.producer)}</dd>
                {view.correlationFields.length > 0 ? (
                    view.correlationFields.map((field) => (
                        <div className="contents" key={`correlation-${field.label}`}>
                            <dt className="text-spur-text-muted">{field.label}</dt>
                            <dd className="font-mono break-all">{displayValue(field.value)}</dd>
                        </div>
                    ))
                ) : (
                    <>
                        <dt className="text-spur-text-muted">Correlation</dt>
                        <dd className="font-mono">-</dd>
                    </>
                )}
                <dt className="text-spur-text-muted">Outcome</dt>
                <dd className="font-mono break-all">{displayValue(view.outcome)}</dd>
            </dl>
            {view.action && (
                <div className="mt-2 border-t border-[#30363d] pt-2" data-testid="system-event-remediation">
                    <div className="text-spur-text-muted">{view.action.label}</div>
                    <code className="block mt-0.5 font-mono break-all select-text">{view.action.value}</code>
                </div>
            )}
        </PinnableTooltip>
    );

    const renderCell = (colKey: EventColumnKey) => {
        switch (colKey) {
            case 'time':
                return (
                    <td
                        key="time"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-spur-text-muted whitespace-nowrap align-middle"
                    >
                        {formatLocalTime(event.occurredAt)}
                    </td>
                );
            case 'severity':
                return (
                    <td key="severity" className="px-3 py-1 border-b border-spur-border/40 align-middle text-[10px]">
                        <SeverityLabel severity={view.severity} />
                    </td>
                );
            case 'event':
                return (
                    <td key="event" className="px-3 py-1 border-b border-spur-border/40 relative align-middle min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <button
                                type="button"
                                aria-expanded={expanded}
                                aria-controls={`detail-${event.id}`}
                                aria-label={`${expanded ? 'Collapse' : 'Expand'} detail for ${event.eventName}`}
                                onClick={onToggle}
                                onKeyDown={onKeyDown}
                                className="inline-flex items-center justify-center w-4 h-4 text-spur-text-muted hover:text-spur-text text-[10px] transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-spur-text/40 shrink-0"
                            >
                                {expanded ? '▾' : '▸'}
                            </button>
                            <div className="relative min-w-0 max-w-full flex items-center gap-1">
                                {eventTooltip}
                                <CopyValueButton value={event.eventName} label="event name" />
                            </div>
                        </div>
                    </td>
                );
            case 'summary':
                return (
                    <td
                        key="summary"
                        className="px-3 py-1 border-b border-spur-border/40 text-spur-text align-middle truncate"
                        title={displayValue(view.summary)}
                    >
                        {displayValue(view.summary)}
                    </td>
                );
            case 'correlation':
                return (
                    <td
                        key="correlation"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle"
                    >
                        <div className="flex items-center gap-1 min-w-0">
                            <span className="truncate" title={displayValue(view.correlation)}>
                                {displayValue(view.correlation)}
                            </span>
                            {view.correlation && view.correlation !== 'unavailable' && (
                                <CopyValueButton value={view.correlation} label="correlation" />
                            )}
                        </div>
                    </td>
                );
            case 'outcome':
                return (
                    <td
                        key="outcome"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle truncate"
                        title={displayValue(view.outcome)}
                    >
                        {displayValue(view.outcome)}
                    </td>
                );
            case 'agent':
                return (
                    <td
                        key="agent"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle truncate"
                        title={view.agent ?? ''}
                    >
                        {view.agent ?? ''}
                    </td>
                );
            case 'producer':
                return (
                    <td
                        key="producer"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle truncate"
                        title={displayValue(view.producer)}
                    >
                        {displayValue(view.producer)}
                    </td>
                );
            case 'action':
                return (
                    <td
                        key="action"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle truncate"
                        title={displayValue(view.actionLabel)}
                    >
                        {displayValue(view.actionLabel)}
                    </td>
                );
            case 'actor':
                return (
                    <td
                        key="actor"
                        className="px-3 py-1 border-b border-spur-border/40 font-mono text-[10px] text-spur-text-muted align-middle truncate"
                        title={actorLabel}
                    >
                        {actorLabel}
                    </td>
                );
        }
    };

    return (
        <>
            <tr
                className="group hover:bg-base-200/60 transition-colors"
                style={compact ? undefined : { height: 28, contentVisibility: 'auto', containIntrinsicSize: '28px' }}
            >
                {compact ? (
                    <>
                        <td className="px-3 py-1 border-b border-spur-border/40 font-mono text-spur-text-muted whitespace-nowrap align-middle">
                            {formatLocalTime(event.occurredAt)}
                        </td>
                        <td className="px-3 py-1 border-b border-spur-border/40 relative align-middle min-w-0">
                            <div className="flex flex-col gap-0.5 min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                    <button
                                        type="button"
                                        aria-expanded={expanded}
                                        aria-controls={`detail-${event.id}`}
                                        aria-label={`${expanded ? 'Collapse' : 'Expand'} detail for ${event.eventName}`}
                                        onClick={onToggle}
                                        onKeyDown={onKeyDown}
                                        className="inline-flex items-center justify-center w-4 h-4 text-spur-text-muted hover:text-spur-text text-[10px] transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-spur-text/40 shrink-0"
                                    >
                                        {expanded ? '▾' : '▸'}
                                    </button>
                                    <div className="relative min-w-0 max-w-full flex items-center gap-1">
                                        {eventTooltip}
                                        <CopyValueButton value={event.eventName} label="event name" />
                                    </div>
                                </div>
                                <div className="flex flex-col gap-0.5 text-[10px] text-spur-text-muted min-w-0">
                                    <SeverityLabel severity={view.severity} />
                                    <span className="truncate text-spur-text" title={displayValue(view.summary)}>
                                        {displayValue(view.summary)}
                                    </span>
                                    <span className="truncate" title={displayValue(view.producer)}>
                                        {displayValue(view.producer)}
                                    </span>
                                    <span className="truncate" title={displayValue(view.correlation)}>
                                        {displayValue(view.correlation)}
                                    </span>
                                    {view.agent && (
                                        <span className="truncate font-mono" title={view.agent}>
                                            agent: {view.agent}
                                        </span>
                                    )}
                                    <span className="truncate">outcome: {displayValue(view.outcome)}</span>
                                    <span className="truncate" title={displayValue(view.actionLabel)}>
                                        action: {displayValue(view.actionLabel)}
                                    </span>
                                </div>
                            </div>
                        </td>
                    </>
                ) : (
                    visibleColumns.map((colKey) => renderCell(colKey))
                )}
            </tr>
            {expanded && (
                <tr>
                    <td
                        colSpan={compact ? 2 : visibleColumns.length}
                        className="px-3 py-2 border-b border-spur-border/40 bg-base-300/40"
                    >
                        <section
                            id={`detail-${event.id}`}
                            aria-label={`Detail for ${event.eventName}`}
                            onKeyDown={onKeyDown}
                            tabIndex={-1}
                            className="flex flex-col gap-2 text-[11px] text-spur-text max-w-full"
                        >
                            {/* Context and low-value catalog metadata stay in expanded detail. */}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px]">
                                <span>
                                    <span className="text-spur-text-muted">project:</span>{' '}
                                    {displayValue(view.projectName)}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">root:</span> {displayValue(view.projectRoot)}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">producer:</span>{' '}
                                    {displayValue(view.producer)}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">correlation:</span>{' '}
                                    {displayValue(view.correlation)}
                                </span>
                                {event.runId && (
                                    <span className="inline-flex items-center gap-1">
                                        <span className="text-spur-text-muted">runId:</span> {event.runId}{' '}
                                        <CopyValueButton value={event.runId} label="run ID" />
                                    </span>
                                )}
                                <span>
                                    <span className="text-spur-text-muted">agent:</span> {view.agent || '-'}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">actor:</span> {actorLabel}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">prefix:</span> {prefix}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">tier:</span> {tier}
                                </span>
                                <span>
                                    <span className="text-spur-text-muted">outcome:</span> {displayValue(view.outcome)}
                                </span>
                            </div>
                            {view.fields.length > 0 && (
                                <dl className="space-y-0.5">
                                    {view.fields.map((field) => (
                                        <div key={field.label + field.value} className="flex gap-2">
                                            <dt className="text-spur-text-muted shrink-0">{field.label}:</dt>
                                            <dd className="font-mono break-all">{displayValue(field.value)}</dd>
                                        </div>
                                    ))}
                                </dl>
                            )}
                            {/* Full redacted envelope (raw JSON). Redaction is server-side. */}
                            <div className="border-t border-spur-border/40 pt-1">
                                <div className="text-spur-text-muted text-[10px] mb-0.5">payload (redacted):</div>
                                <pre className="font-mono text-[10px] text-spur-text-muted overflow-x-auto whitespace-pre-wrap break-all">
                                    {event.envelope ? JSON.stringify(event.envelope, null, 2) : '-'}
                                </pre>
                            </div>
                            {/* Dismiss button - Escape also works via onKeyDown above. */}
                            <button
                                type="button"
                                onClick={() => setExpanded(false)}
                                className="self-start text-[10px] text-spur-text-muted hover:text-error px-2 py-0.5 rounded border border-spur-border/40 hover:border-error/40 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-spur-text/40"
                            >
                                Close (Esc)
                            </button>
                        </section>
                    </td>
                </tr>
            )}
        </>
    );
});
