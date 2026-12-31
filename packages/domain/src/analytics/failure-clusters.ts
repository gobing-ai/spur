/**
 * Bounded engineering failure-cluster fold over the project SQLite planes (feature I628, task 1622
 * R1/R2).
 *
 * Four independent producers contribute observations for one finite `[since, until]` window:
 * `runs`+`task_run_links` (workflow runs), `action_runs` (workflow action trace), `rule_eval_runs`
 * + `rule_runs` (native rule runs) and `history_message.ts`+`history_tool_call` (tool calls).
 * Events are deduplicated by their native row identity before folding; the cluster key is stable
 * across runs and never carries secret material — a redacted, bounded error signature plus the
 * producer's owner surface and tool/stage. Every source degrades independently: a missing optional
 * table is a typed warning, never an error and never a fabricated zero claim.
 */
import { createHash } from 'node:crypto';
import type { DbAdapter } from '@gobing-ai/ts-db';

/** A typed evidence reference — a workflow run, a native rule run or a tool call row. */
export interface FailureClusterRef {
    kind: 'workflow-run' | 'rule-run' | 'tool-call';
    id: string;
    /** Failed workflow runs only: the reason recorded on the run, redacted and bounded (task 1725). */
    reason?: string;
}

/** One stable engineering failure cluster (additive `HistoryArtifact.failureClusters` entry). */
export interface EngineeringFailureCluster {
    key: string;
    category: 'workflow' | 'rule' | 'telemetry';
    errorSignature: string;
    ownerSurface: string;
    toolOrStage: string;
    count: number;
    failingRunIds: string[];
    passingRunIds: string[];
    failureRefs: FailureClusterRef[];
    passingRefs: FailureClusterRef[];
    firstSeen: string;
    lastSeen: string;
    truncated: boolean;
}

/** Result of {@link collectFailureClusters}. */
export interface FailureClusterResult {
    failureClusters: EngineeringFailureCluster[];
    warnings: string[];
    truncated: boolean;
}

/** Window selector for the fold. Absent bounds are not eligible — the caller omits the fold. */
export interface FailureClusterSelector {
    since?: string | null;
    until?: string | null;
    /** True when the caller applied a filter a producer plane cannot honor (session/tool/…). */
    narrowed?: boolean;
}

/** Bounds and caps for {@link collectFailureClusters}. */
export interface FailureClusterOptions {
    /** Per-producer row cap; a cap hit sets `truncated` and emits `producer-truncated:<name>`. */
    maxPerProducer?: number;
    /** Clusters returned, ordered count DESC then key ASC. Default 20. */
    maxClusters?: number;
    /** Minimum distinct failure events for a cluster to surface. Default 2. */
    minEvents?: number;
    /** Unique refs kept per side (failing / passing). Default 3. */
    maxRefs?: number;
    redactError?: (value: string) => string;
}

const MAX_WINDOW_DAYS = 31;
const DAY_MS = 86_400_000;
const DEFAULT_MAX_PER_PRODUCER = 10_000;

const SECRET_RE = /(?:\bsk-[a-z0-9_-]{8,}|(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+|\bbearer\s+\S+)/gi;
const MAX_REASON_CHARS = 300;

/** Normalize one failure label: bounded, first line, volatile ids/numbers collapsed. */
export function normalizeFailureSignature(raw: string): string {
    const line = (raw.split('\n')[0] ?? '').replace(SECRET_RE, '[REDACTED]').replace(/\s+/g, ' ').trim();
    const collapsed = line
        .replace(/[0-9a-f]{8,}/gi, '<id>')
        .replace(/\d+/g, '<n>')
        .replace(/[A-Za-z0-9+/=]{40,}/g, '<token>');
    return collapsed.slice(0, 120) || 'unspecified-failure';
}

function slug(value: string): string {
    const clean = value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return clean === '' ? 'unknown' : clean.slice(0, 48);
}

function signatureDigest(signature: string): string {
    return createHash('sha256').update(signature).digest('hex').slice(0, 10);
}

function toMs(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Date.parse(value);
        return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
}

function dayKey(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function isMissingSource(error: unknown): boolean {
    const message = errorText(error);
    return message.includes('no such table:') || message.includes('no such column:');
}

interface ProducerEvent {
    producer: 'runs' | 'actions' | 'rules' | 'tools';
    ref: FailureClusterRef;
    category: 'workflow' | 'rule' | 'telemetry';
    ownerSurface: string;
    toolOrStage: string;
    signature: string;
    outcome: 'fail' | 'pass';
    ts: string;
}

interface RawFailureRow {
    producer: ProducerEvent['producer'];
    dedupeKey: string;
    ref: FailureClusterRef;
    category: ProducerEvent['category'];
    ownerSurface: string;
    toolOrStage: string;
    signature: string;
    outcome: 'fail' | 'pass';
    ts: string;
}

/** Extract a bounded failure label from an action result JSON string without trusting its shape. */
function actionErrorLabel(resultJson: string | null, status: string): string {
    if (resultJson !== null && resultJson.trim() !== '' && resultJson.length <= 16_000) {
        try {
            const parsed = JSON.parse(resultJson) as Record<string, unknown>;
            const candidate = parsed.error ?? parsed.reason ?? parsed.message;
            if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
        } catch {
            // Malformed result_json never becomes a failure label — the stable status stands in.
        }
    }
    return `action-${status}`;
}

/**
 * Collect the bounded engineering failure clusters over the four producers (task 1622 R1/R2).
 * Never throws for a missing optional source table — that source reports a typed warning and the
 * remaining producers still fold.
 */
export async function collectFailureClusters(
    db: DbAdapter,
    selector: FailureClusterSelector,
    options: FailureClusterOptions = {},
): Promise<FailureClusterResult> {
    const warnings: string[] = [];
    if (selector.narrowed === true) {
        return { failureClusters: [], warnings: ['omitted-narrowed-selector'], truncated: false };
    }
    const sinceMs = toMs(selector.since ?? null);
    const untilMs = toMs(selector.until ?? null);
    if (sinceMs === null || untilMs === null || untilMs <= sinceMs) {
        return { failureClusters: [], warnings: ['window-invalid'], truncated: false };
    }
    if (untilMs - sinceMs > MAX_WINDOW_DAYS * DAY_MS) {
        return { failureClusters: [], warnings: ['window-exceeds-31d'], truncated: false };
    }
    const cap = Math.max(1, options.maxPerProducer ?? DEFAULT_MAX_PER_PRODUCER);
    const maxClusters = Math.max(1, options.maxClusters ?? 20);
    const minEvents = Math.max(1, options.minEvents ?? 2);
    const maxRefs = Math.max(1, options.maxRefs ?? 3);
    const dayFrom = dayKey(sinceMs - DAY_MS);
    const dayTo = dayKey(untilMs + DAY_MS);
    const inWindow = (value: unknown): number | null => {
        const ms = toMs(value);
        return ms !== null && ms >= sinceMs && ms <= untilMs ? ms : null;
    };

    const signature = (value: string) => normalizeFailureSignature(options.redactError?.(value) ?? value);
    const recordedReason = (value: unknown): string | undefined => {
        if (typeof value !== 'string' || value.trim() === '') return undefined;
        const clean = (options.redactError?.(value) ?? value)
            .replace(SECRET_RE, '[REDACTED]')
            .replace(/\s+/g, ' ')
            .trim();
        return clean.length <= MAX_REASON_CHARS ? clean : `${clean.slice(0, MAX_REASON_CHARS)}…`;
    };
    const collected: RawFailureRow[] = [];
    let truncated = false;

    function cappedRows<T>(producer: string, rows: T[]): T[] {
        if (rows.length <= cap) return rows;
        truncated = true;
        warnings.push(`producer-truncated:${producer}`);
        warnings.push(`producer-coverage:${producer}:cap=${cap}:matchedAtLeast=${rows.length}`);
        return rows.slice(0, cap);
    }

    /** Run one producer query; a missing table/column skips that source with a warning. */
    const runProducer = async (producer: string, query: () => Promise<RawFailureRow[]>): Promise<void> => {
        try {
            collected.push(...(await query()));
        } catch (error) {
            if (isMissingSource(error)) {
                warnings.push(`missing-source:${producer}`);
                return;
            }
            throw error;
        }
    };

    // ── Producer 1: workflow runs joined to task-run links ─────────────────────────────────────
    await runProducer('runs', async () => {
        const rows = await db.queryAll<{
            run_id: string;
            workflow_name: string | null;
            link_kind: string;
            status: string;
            completed_at: unknown;
            terminal_reason: string | null;
            failure_reason: unknown;
        }>(
            `SELECT DISTINCT r.id AS run_id, r.workflow_name AS workflow_name, t.kind AS link_kind, r.status AS status,
                    r.completed_at AS completed_at, r.terminal_reason AS terminal_reason,
                    CASE WHEN json_valid(r.metadata_json) THEN json_extract(r.metadata_json, '$.failureReason') END AS failure_reason
             FROM runs r JOIN task_run_links t ON t.run_id = r.id
             WHERE r.status IN ('failed', 'done') AND r.completed_at IS NOT NULL
               AND ((typeof(r.completed_at) = 'integer' AND r.completed_at >= ? AND r.completed_at <= ?)
                 OR (typeof(r.completed_at) = 'text' AND substr(r.completed_at, 1, 10) >= ? AND substr(r.completed_at, 1, 10) <= ?))
             ORDER BY r.completed_at, r.id, t.kind
             LIMIT ?`,
            sinceMs,
            untilMs,
            dayFrom,
            dayTo,
            cap + 1,
        );
        const seen = new Set<string>();
        const out: RawFailureRow[] = [];
        for (const row of cappedRows('runs', rows)) {
            const ms = inWindow(row.completed_at);
            if (ms === null) continue;
            const dedupe = `runs|${row.run_id}|${row.link_kind}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            const failed = row.status === 'failed';
            const reason = failed ? recordedReason(row.failure_reason) : undefined;
            out.push({
                producer: 'runs',
                dedupeKey: dedupe,
                ref: { kind: 'workflow-run', id: row.run_id, ...(reason !== undefined ? { reason } : {}) },
                category: 'workflow',
                ownerSurface: row.workflow_name ?? 'workflow-unknown',
                toolOrStage: row.link_kind ?? 'run',
                signature: failed ? signature(row.terminal_reason ?? 'run-failed') : 'run-done',
                outcome: failed ? 'fail' : 'pass',
                ts: new Date(ms).toISOString(),
            });
        }
        return out;
    });

    // ── Producer 2: action runs joined to their owning workflow run ────────────────────────────
    await runProducer('actions', async () => {
        const rows = await db.queryAll<{
            action_id: string;
            run_id: string;
            node: string | null;
            kind: string | null;
            status: string;
            ok: number | null;
            result_json: string | null;
            completed_at: unknown;
            workflow_name: string | null;
        }>(
            `SELECT a.id AS action_id, a.run_id AS run_id, a.node AS node, a.kind AS kind, a.status AS status,
                    a.ok AS ok, a.result_json AS result_json, a.completed_at AS completed_at,
                    r.workflow_name AS workflow_name
             FROM action_runs a JOIN runs r ON r.id = a.run_id
             WHERE a.completed_at IS NOT NULL AND a.completed_at >= ? AND a.completed_at <= ?
               AND (a.status IN ('failed', 'done') OR a.ok IN (0, 1))
             ORDER BY a.completed_at, a.id
             LIMIT ?`,
            dayFrom,
            dayTo,
            cap + 1,
        );
        const seen = new Set<string>();
        const out: RawFailureRow[] = [];
        for (const row of cappedRows('actions', rows)) {
            const ms = inWindow(row.completed_at);
            if (ms === null) continue;
            const dedupe = `actions|${row.action_id}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            // Only a definite outcome becomes learnable evidence: failed → fail; done/ok=1 → pass.
            // Pending/blocked/unknown rows are neither.
            const failed = row.status === 'failed' || row.ok === 0;
            const passed = row.status === 'done' && row.ok === 1;
            if (!failed && !passed) continue;
            const stage = `${row.node ?? 'node'}:${row.kind ?? 'action'}`;
            out.push({
                producer: 'actions',
                dedupeKey: dedupe,
                ref: { kind: 'workflow-run', id: row.run_id },
                category: 'workflow',
                ownerSurface: row.workflow_name ?? 'workflow-unknown',
                toolOrStage: stage,
                signature: failed ? signature(actionErrorLabel(row.result_json, row.status)) : 'action-done',
                outcome: failed ? 'fail' : 'pass',
                ts: new Date(ms).toISOString(),
            });
        }
        return out;
    });

    // ── Producer 3: native rule evaluations joined to their rule run ───────────────────────────
    await runProducer('rules', async () => {
        const rows = await db.queryAll<{
            eval_id: string;
            run_id: string;
            rule_id: string;
            evaluator: string | null;
            status: string;
            error: string | null;
            started_at: unknown;
        }>(
            `SELECT e.id AS eval_id, e.run_id AS run_id, e.rule_id AS rule_id, e.evaluator AS evaluator,
                    e.status AS status, e.error AS error, COALESCE(e.started_at, e.created_at) AS started_at
             FROM rule_eval_runs e JOIN rule_runs rr ON rr.id = e.run_id
             WHERE e.status IN ('failed', 'done')
               AND substr(COALESCE(e.started_at, e.created_at), 1, 10) >= ? AND substr(COALESCE(e.started_at, e.created_at), 1, 10) <= ?
             ORDER BY started_at, e.id
             LIMIT ?`,
            dayFrom,
            dayTo,
            cap + 1,
        );
        const seen = new Set<string>();
        const out: RawFailureRow[] = [];
        for (const row of cappedRows('rules', rows)) {
            const ms = inWindow(row.started_at);
            if (ms === null) continue;
            const dedupe = `rules|${row.eval_id}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            const failed = row.status === 'failed';
            out.push({
                producer: 'rules',
                dedupeKey: dedupe,
                ref: { kind: 'rule-run', id: row.run_id },
                category: 'rule',
                ownerSurface: row.rule_id,
                toolOrStage: row.evaluator ?? 'rule-eval',
                signature: failed ? signature(row.error ?? `rule-${row.status}`) : 'rule-done',
                outcome: failed ? 'fail' : 'pass',
                ts: new Date(ms).toISOString(),
            });
        }
        return out;
    });

    // ── Producer 4: imported tool calls joined to their message ────────────────────────────────
    await runProducer('tools', async () => {
        const rows = await db.queryAll<{
            record_hash: string;
            tool_name: string | null;
            effective_tool_name: string | null;
            status: string;
            error_text: string | null;
            ts: unknown;
        }>(
            `SELECT tc.record_hash AS record_hash,
                    COALESCE(NULLIF(tc.effective_tool_name, ''), NULLIF(tc.tool_name, ''), 'unknown') AS effective_tool_name,
                    tc.tool_name AS tool_name, tc.status AS status, tc.error_text AS error_text,
                    hm.ts AS ts
             FROM history_tool_call tc JOIN history_message hm ON hm.record_hash = tc.message_hash
             WHERE tc.status IN ('error', 'failed', 'ok', 'completed')
               AND hm.ts IS NOT NULL
               AND ((typeof(hm.ts) = 'integer' AND hm.ts >= ? AND hm.ts <= ?)
                 OR (typeof(hm.ts) = 'text' AND substr(hm.ts, 1, 10) >= ? AND substr(hm.ts, 1, 10) <= ?))
             ORDER BY hm.ts, tc.record_hash
             LIMIT ?`,
            sinceMs,
            untilMs,
            dayFrom,
            dayTo,
            cap + 1,
        );
        const seen = new Set<string>();
        const out: RawFailureRow[] = [];
        for (const row of cappedRows('tools', rows)) {
            const ms = inWindow(row.ts);
            if (ms === null) continue;
            const dedupe = `tools|${row.record_hash}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            const failed = row.status === 'error' || row.status === 'failed';
            const passed = row.status === 'ok' || row.status === 'completed';
            if (!failed && !passed) continue;
            const tool = row.effective_tool_name ?? row.tool_name ?? 'unknown';
            out.push({
                producer: 'tools',
                dedupeKey: dedupe,
                ref: { kind: 'tool-call', id: row.record_hash },
                category: 'telemetry',
                ownerSurface: tool,
                toolOrStage: tool,
                signature: failed ? signature(row.error_text ?? `tool-${row.status}`) : 'tool-ok',
                outcome: failed ? 'fail' : 'pass',
                ts: new Date(ms).toISOString(),
            });
        }
        return out;
    });

    // ── Fold: dedupe by native identity, group failures, attach contrastive passes ────────────
    const unique = new Map<string, RawFailureRow>();
    for (const row of collected) if (!unique.has(row.dedupeKey)) unique.set(row.dedupeKey, row);
    const events: ProducerEvent[] = [...unique.values()].map((row) => ({
        producer: row.producer,
        ref: row.ref,
        category: row.category,
        ownerSurface: row.ownerSurface,
        toolOrStage: row.toolOrStage,
        signature: row.signature,
        outcome: row.outcome,
        ts: row.ts,
    }));

    interface Bucket {
        row: RawFailureRow;
        refs: Map<string, FailureClusterRef>;
        count: number;
        first: number;
        last: number;
    }
    const buckets = new Map<string, Bucket>();
    const passesByContext = new Map<string, Set<string>>();
    for (const event of events) {
        const context = `${event.producer}|${event.ownerSurface}|${event.toolOrStage}`;
        if (event.outcome === 'pass') {
            const set = passesByContext.get(context) ?? new Set<string>();
            set.add(event.ref.id);
            passesByContext.set(context, set);
            continue;
        }
        const key = `${event.category}:${slug(event.ownerSurface)}:${slug(event.toolOrStage)}:${signatureDigest(event.signature)}`;
        const ms = Date.parse(event.ts);
        const bucket = buckets.get(key);
        const refKey = `${event.ref.kind}:${event.ref.id}`;
        if (bucket === undefined) {
            buckets.set(key, {
                row: {
                    producer: event.producer,
                    dedupeKey: '',
                    ref: event.ref,
                    category: event.category,
                    ownerSurface: event.ownerSurface,
                    toolOrStage: event.toolOrStage,
                    signature: event.signature,
                    outcome: 'fail',
                    ts: event.ts,
                },
                refs: new Map([[refKey, event.ref]]),
                count: 1,
                first: ms,
                last: ms,
            });
            continue;
        }
        if (!bucket.refs.has(refKey)) bucket.refs.set(refKey, event.ref);
        bucket.count += 1;
        bucket.first = Math.min(bucket.first, ms);
        bucket.last = Math.max(bucket.last, ms);
    }

    const clusters: EngineeringFailureCluster[] = [];
    for (const [key, bucket] of buckets) {
        if (bucket.count < minEvents) continue;
        const context = `${bucket.row.producer}|${bucket.row.ownerSurface}|${bucket.row.toolOrStage}`;
        const refs = [...bucket.refs.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
        const failedIds = new Set(refs.map((ref) => ref.id));
        const passIds = [...(passesByContext.get(context) ?? new Set<string>())]
            .filter((id) => !failedIds.has(id))
            .sort();
        const failingRunIds = refs
            .filter((ref) => ref.kind === 'workflow-run')
            .map((ref) => ref.id)
            .slice(0, maxRefs);
        const passingRefs: FailureClusterRef[] = passIds.slice(0, maxRefs).map((id) => ({
            kind:
                bucket.row.category === 'rule'
                    ? 'rule-run'
                    : bucket.row.category === 'telemetry'
                      ? 'tool-call'
                      : 'workflow-run',
            id,
        }));
        const passingRunIds = passingRefs.filter((ref) => ref.kind === 'workflow-run').map((ref) => ref.id);
        clusters.push({
            key,
            category: bucket.row.category,
            errorSignature: bucket.row.signature,
            ownerSurface: bucket.row.ownerSurface,
            toolOrStage: bucket.row.toolOrStage,
            count: bucket.count,
            failingRunIds,
            passingRunIds,
            failureRefs: refs.slice(0, maxRefs),
            passingRefs,
            firstSeen: new Date(bucket.first).toISOString(),
            lastSeen: new Date(bucket.last).toISOString(),
            truncated: warnings.some((w) => w.startsWith('producer-truncated:')),
        });
    }
    clusters.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    if (clusters.length > maxClusters) {
        truncated = true;
        warnings.push('cluster-truncated');
        for (const cluster of clusters) cluster.truncated = true;
    }
    return { failureClusters: clusters.slice(0, maxClusters), warnings, truncated };
}
