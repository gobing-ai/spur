import type { DecisionLogDetail, DecisionLogRow } from '@gobing-ai/spur-contracts';
import { Activity, AlertTriangle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, CopyValueButton, DetailDrawer } from '@/ui';
import { formatDuration, formatLocalTime } from '../../lib/format';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { formatJsonPretty, JsonCodeBlock } from './JsonCodeBlock';
import type { ObservabilityNavIntent } from './tabs';

export interface DecisionDetailDrawerProps {
    /** List row that opened the drawer; null closes it. */
    row: DecisionLogRow | null;
    /** Optional catalog description resolved by the list endpoint. */
    description?: string;
    onClose: () => void;
    /** Shell navigation sink; when present a run-linked row offers "View run events" (task 1100 R7). */
    onNavigate?: (intent: ObservabilityNavIntent) => void;
}

export function outcomeBadgeVariant(outcome: string): 'success' | 'warning' | 'error' {
    switch (outcome) {
        case 'accepted':
            return 'success';
        case 'fallback':
            return 'warning';
        default:
            return 'error';
    }
}

export function decisionTypeBadgeProps(type: string): {
    variant: 'outline';
    className: string;
} {
    const base = 'font-mono text-[10px] font-medium uppercase tracking-wider border whitespace-nowrap';
    switch (type) {
        case 'choice':
            return { variant: 'outline', className: `${base} text-info border-info/35 bg-info/10` };
        case 'noul':
            return { variant: 'outline', className: `${base} text-primary border-primary/35 bg-primary/10` };
        case 'score':
            return { variant: 'outline', className: `${base} text-accent border-accent/35 bg-accent/10` };
        default:
            return { variant: 'outline', className: `${base} text-base-content/70 border-base-content/20` };
    }
}

function confidenceBadgeProps(level: DecisionLogRow['confidenceLevel']): { variant: 'outline'; className: string } {
    const base = 'font-mono text-[10px] font-medium border whitespace-nowrap';
    switch (level) {
        case 'HIGH':
            return { variant: 'outline', className: `${base} text-success border-success/35 bg-success/10` };
        case 'MEDIUM':
            return { variant: 'outline', className: `${base} text-warning border-warning/35 bg-warning/10` };
        default:
            return { variant: 'outline', className: `${base} text-error border-error/35 bg-error/10` };
    }
}

const PHASE_BAR_CLASSES: Record<string, string> = {
    resolve: 'bg-info',
    evidence: 'bg-accent',
    maker: 'bg-primary',
    serve: 'bg-success',
};

function formatValue(value: string | null): string {
    if (value === null || value === '') return '—';
    try {
        return JSON.stringify(JSON.parse(value));
    } catch {
        return value;
    }
}

function parseJsonValue(raw: string | null): unknown {
    if (raw === null) return null;
    if (raw === '') return '';
    try {
        return JSON.parse(raw);
    } catch {
        return raw;
    }
}

function isTruncatedInput(parsed: unknown): boolean {
    return (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        (parsed as Record<string, unknown>).truncated === true
    );
}

/**
 * Structured JSON representation of a decision invocation's output,
 * rendered with JSON syntax highlighting in the drawer immediately after Input.
 */
export function buildDecisionOutput(view: DecisionLogDetail): Record<string, unknown> {
    return {
        outcome: view.outcome,
        value: parseJsonValue(view.value),
        source: view.source,
        reason: view.reason,
        confidence: view.confidence,
        confidenceLevel: view.confidenceLevel,
        ...(view.minConfidence !== null ? { minConfidence: view.minConfidence } : {}),
        ...(view.fallbackValue !== null ? { fallbackValue: parseJsonValue(view.fallbackValue) } : {}),
        ...(view.servedModel !== null ? { servedModel: view.servedModel } : {}),
        ...(view.error !== null ? { error: view.error } : {}),
    };
}

/**
 * DESIGN.md § Product UI — Decisions: the Confidence field leads with the derived level
 * (HIGH/MEDIUM/LOW), so a row whose maker never answered reads `LOW` instead of an empty `—`,
 * then the raw confidence and the catalog bar it had to clear.
 */
export function formatConfidence(
    row: Pick<DecisionLogRow, 'confidence' | 'confidenceLevel' | 'minConfidence'>,
): string {
    if (row.confidence === null) return row.confidenceLevel;
    const bar = row.minConfidence !== null ? ` (min ${row.minConfidence})` : '';
    return `${row.confidenceLevel} · ${row.confidence}${bar}`;
}

function shortDigest(digest: string): string {
    return digest.length > 18 ? `${digest.slice(0, 12)}…${digest.slice(-6)}` : digest;
}

/**
 * Detail drawer for one decision invocation (task 1100 §3.6): fetches the full
 * row (redacted input, question, phase timings, catalog description) by id on open
 * and degrades gracefully to the list row when the fetch fails.
 */
export default function DecisionDetailDrawer({ row, description, onClose, onNavigate }: DecisionDetailDrawerProps) {
    const [detail, setDetail] = useState<DecisionLogDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const fetchIdRef = useRef(0);

    useEffect(() => {
        if (!row) {
            setDetail(null);
            setError(null);
            return;
        }
        const controller = new AbortController();
        const fetchId = ++fetchIdRef.current;
        setDetail(null);
        setError(null);
        (async () => {
            try {
                const res = await fetchWithTimeout(
                    new Request(`${resolveApiUrl()}/observability/decisions/${encodeURIComponent(row.id)}`, {
                        signal: controller.signal,
                    }),
                );
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = (await res.json()) as DecisionLogDetail;
                if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                setDetail(data);
            } catch (err) {
                if (controller.signal.aborted || fetchId !== fetchIdRef.current) return;
                setError(err instanceof Error ? err.message : String(err));
            }
        })();

        return () => {
            controller.abort();
        };
    }, [row]);

    // The list row is the rendering floor; the detail payload upgrades it in place.
    const view: DecisionLogDetail | null = row
        ? (detail ?? { ...row, question: null, inputJson: null, phases: [] })
        : null;

    const outputObject = useMemo(() => (view ? buildDecisionOutput(view) : null), [view]);
    const prettyOutput = useMemo(() => (outputObject ? JSON.stringify(outputObject, null, 2) : ''), [outputObject]);
    const formattedInput = useMemo(() => (view ? formatJsonPretty(view.inputJson) : null), [view]);

    if (!row || !view || !outputObject || !formattedInput) return null;

    const runId = view.runId;
    const rawValueText = formatValue(view.value);
    const catalogDescription = detail?.description ?? description ?? null;
    const descriptionText = catalogDescription ?? view.question ?? null;
    const usingInlineQuestionAsDescription = catalogDescription === null && view.question !== null;
    const showDistinctQuestion =
        catalogDescription !== null && view.question !== null && view.question.trim() !== catalogDescription.trim();
    const inputTruncated = formattedInput.isJson && isTruncatedInput(formattedInput.parsed);
    const hasCorrelation =
        view.runId !== null ||
        view.workflowName !== null ||
        view.nodeId !== null ||
        view.wbs !== null ||
        view.evidenceDigest !== null;
    const phaseTotalMs = view.phases.reduce((sum, p) => sum + Math.max(0, p.durationMs), 0);
    const scaleMs = Math.max(view.durationMs, phaseTotalMs, 1);

    return (
        <DetailDrawer
            ariaLabel={`Decision details for ${view.id}`}
            testId="decision-detail-drawer"
            closeTestId="close-decision-drawer"
            widthClass="max-w-2xl"
            onClose={onClose}
            headerLeft={
                <>
                    {view.decisionType && (
                        <Badge
                            size="xs"
                            {...decisionTypeBadgeProps(view.decisionType)}
                            data-testid="drawer-decision-type-tag"
                        >
                            {view.decisionType}
                        </Badge>
                    )}
                    <span
                        className="font-mono text-sm font-semibold text-base-content truncate"
                        title={view.decisionId}
                    >
                        {view.decisionId}
                    </span>
                    <Badge variant={outcomeBadgeVariant(view.outcome)} size="sm" className="shrink-0">
                        {view.outcome}
                    </Badge>
                </>
            }
            headerActions={
                onNavigate &&
                runId !== null && (
                    <Button
                        variant="outline"
                        size="xs"
                        data-testid="navigate-decision-run-events-btn"
                        onClick={() => onNavigate({ tab: 'system-events', runId })}
                    >
                        <Activity className="size-3.5" aria-hidden="true" />
                        View run events
                    </Button>
                )
            }
        >
            {error && (
                <div
                    className="p-3 rounded-lg bg-warning/10 border border-warning/20 text-xs text-warning"
                    role="alert"
                >
                    Detail fetch failed ({error}); showing list data.
                </div>
            )}

            {/* Hero Outcome Summary Card */}
            <section
                className="rounded-xl border border-base-content/10 bg-base-200/50 overflow-hidden"
                aria-label="Outcome summary"
            >
                <div className="p-3.5 flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 block">
                            Answer / Value
                        </span>
                        <div className="mt-1 flex items-center gap-1.5 min-w-0">
                            <span
                                className="font-mono text-base font-semibold text-base-content break-all"
                                data-testid="decision-detail-value"
                            >
                                {rawValueText}
                            </span>
                            {view.value !== null && view.value !== '' && (
                                <CopyValueButton value={rawValueText} label="decision value" />
                            )}
                        </div>
                    </div>
                    <Badge size="sm" {...confidenceBadgeProps(view.confidenceLevel)}>
                        {formatConfidence(view)}
                    </Badge>
                </div>

                <div className="grid grid-cols-3 border-t border-base-content/10 divide-x divide-base-content/10 bg-base-200/30">
                    <div className="px-3.5 py-2">
                        <span className="text-[10px] uppercase tracking-wider text-base-content/50 block">
                            Duration
                        </span>
                        <span
                            className="font-mono text-xs font-medium text-base-content tabular-nums"
                            title={`${Math.round(view.durationMs)} ms`}
                        >
                            {formatDuration(view.durationMs) ?? '—'}
                        </span>
                    </div>
                    <div className="px-3.5 py-2">
                        <span className="text-[10px] uppercase tracking-wider text-base-content/50 block">Source</span>
                        <span className="font-mono text-xs font-medium text-base-content">{view.source ?? '—'}</span>
                    </div>
                    <div className="px-3.5 py-2 min-w-0">
                        <span className="text-[10px] uppercase tracking-wider text-base-content/50 block">Reason</span>
                        <span
                            className="font-mono text-xs font-medium text-base-content truncate block"
                            title={view.reason ?? undefined}
                        >
                            {view.reason ?? '—'}
                        </span>
                    </div>
                </div>

                {view.fallbackValue !== null && (
                    <div className="px-3.5 py-2 border-t border-base-content/10 text-xs text-base-content/70 flex items-center gap-1.5">
                        <span className="text-[10px] uppercase tracking-wider text-base-content/50">Fallback</span>
                        <span className="font-mono text-base-content break-all">{formatValue(view.fallbackValue)}</span>
                    </div>
                )}
            </section>

            {/* Error Alert */}
            {view.error && (
                <div
                    className="p-3 rounded-lg bg-error/10 border border-error/25 text-xs font-mono text-error break-words flex items-start gap-2"
                    role="alert"
                >
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0">{view.error}</span>
                </div>
            )}

            {/* Execution & Attribution Card */}
            <section className="space-y-2" aria-label="Execution and attribution">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                    Execution &amp; Attribution
                </h4>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-base-200/40 p-3.5 rounded-lg border border-base-content/10 text-xs">
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Invocation ID</dt>
                        <dd className="mt-0.5 flex items-center gap-1 font-mono font-medium text-base-content min-w-0">
                            <span className="truncate" title={view.id}>
                                {view.id}
                            </span>
                            <CopyValueButton value={view.id} label="invocation id" />
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Started At</dt>
                        <dd className="mt-0.5 font-mono font-medium text-base-content tabular-nums">
                            {formatLocalTime(view.startedAt)}
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Caller</dt>
                        <dd className="mt-0.5">
                            <Badge variant="outline" size="xs" className="font-mono text-[10px]">
                                {view.caller}
                            </Badge>
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Maker</dt>
                        <dd className="mt-0.5 font-mono font-medium text-base-content break-words">
                            {view.makerName ? `${view.makerName} (${view.makerSource ?? '?'})` : '—'}
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Catalog layer</dt>
                        <dd className="mt-0.5 font-mono font-medium text-base-content">{view.catalogLayer ?? '—'}</dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Catalog source</dt>
                        <dd className="mt-0.5 flex items-center gap-1 font-mono font-medium text-base-content min-w-0">
                            <span className="truncate" title={view.catalogSource ?? undefined}>
                                {view.catalogSource ?? '—'}
                            </span>
                            {view.catalogSource && (
                                <CopyValueButton value={view.catalogSource} label="catalog source" />
                            )}
                        </dd>
                    </div>
                    {/* D96112 R3: the served model is optional evidence, so the row exists only when a backend reported one. */}
                    {view.servedModel !== null && (
                        <div className="min-w-0 sm:col-span-2">
                            <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Served model</dt>
                            <dd className="mt-0.5 font-mono font-medium text-base-content break-words">
                                {view.servedModel}
                            </dd>
                        </div>
                    )}
                </dl>
            </section>

            {/* Correlation Card */}
            {hasCorrelation && (
                <section className="space-y-2" aria-label="Correlation">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Correlation</h4>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-base-200/40 p-3.5 rounded-lg border border-base-content/10 text-xs">
                        {view.runId !== null && (
                            <div className="min-w-0">
                                <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Run ID</dt>
                                <dd className="mt-0.5 flex items-center gap-1 font-mono font-medium text-base-content min-w-0">
                                    <span className="truncate" title={view.runId}>
                                        {view.runId}
                                    </span>
                                    <CopyValueButton value={view.runId} label="run id" />
                                </dd>
                            </div>
                        )}
                        {view.workflowName !== null && (
                            <div className="min-w-0">
                                <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Workflow</dt>
                                <dd className="mt-0.5 font-mono font-medium text-base-content break-words">
                                    {view.workflowName}
                                </dd>
                            </div>
                        )}
                        {view.nodeId !== null && (
                            <div className="min-w-0">
                                <dt className="text-[10px] uppercase tracking-wider text-base-content/50">Node</dt>
                                <dd className="mt-0.5 font-mono font-medium text-base-content break-words">
                                    {view.nodeId}
                                </dd>
                            </div>
                        )}
                        {view.wbs !== null && (
                            <div className="min-w-0">
                                <dt className="text-[10px] uppercase tracking-wider text-base-content/50">WBS</dt>
                                <dd className="mt-0.5 font-mono font-medium text-base-content">{view.wbs}</dd>
                            </div>
                        )}
                        {view.evidenceDigest !== null && (
                            <div className="min-w-0 sm:col-span-2">
                                <dt className="text-[10px] uppercase tracking-wider text-base-content/50">
                                    Evidence digest
                                </dt>
                                <dd className="mt-0.5 flex items-center gap-1 font-mono font-medium text-base-content min-w-0">
                                    <span className="truncate" title={view.evidenceDigest}>
                                        {shortDigest(view.evidenceDigest)}
                                    </span>
                                    <CopyValueButton value={view.evidenceDigest} label="evidence digest" />
                                </dd>
                            </div>
                        )}
                    </dl>
                </section>
            )}

            {/* Description Section (immediately before Input) */}
            <section className="space-y-2" data-testid="decision-detail-description">
                <div className="flex items-center gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Description</h4>
                    {usingInlineQuestionAsDescription && (
                        <Badge variant="outline" size="xs" className="font-mono text-[10px] text-base-content/60">
                            inline question
                        </Badge>
                    )}
                </div>
                {descriptionText !== null ? (
                    <p className="text-sm text-base-content/90 leading-relaxed bg-base-200/40 border border-base-content/10 rounded-lg p-3">
                        {descriptionText}
                    </p>
                ) : (
                    <p className="text-xs text-base-content/50 bg-base-200/20 border border-base-content/10 rounded-lg p-3">
                        No catalog description available for this decision.
                    </p>
                )}
                {showDistinctQuestion && (
                    <div className="space-y-1.5 pt-1">
                        <h5 className="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
                            Question
                        </h5>
                        <p className="text-sm text-base-content/90 leading-relaxed bg-base-200/40 border border-base-content/10 rounded-lg p-3">
                            {view.question}
                        </p>
                    </div>
                )}
            </section>

            {/* Redacted + bounded input (never the raw evidence text) */}
            <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
                            Input {view.inputJson === null ? '(metadata mode)' : '(redacted)'}
                        </h4>
                        {view.inputKeys.length > 0 && (
                            <ul className="inline-flex items-center gap-1 flex-wrap" aria-label="Input keys">
                                {view.inputKeys.map((key) => (
                                    <li key={key} className="inline-flex">
                                        <Badge
                                            variant="outline"
                                            size="xs"
                                            className="font-mono text-[10px] text-base-content/60 border-base-content/15"
                                        >
                                            {key}
                                        </Badge>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    {view.inputJson !== null && <CopyValueButton value={formattedInput.text} label="input JSON" />}
                </div>
                {inputTruncated && (
                    <p className="text-[11px] text-warning bg-warning/10 border border-warning/20 rounded-md px-2.5 py-1.5">
                        Input was truncated to fit the 16 KiB decision log limit.
                    </p>
                )}
                {view.inputJson === null ? (
                    <p className="text-xs text-base-content/50 bg-base-200/20 border border-base-content/10 rounded-lg p-3">
                        Input not recorded — decision log metadata mode.
                    </p>
                ) : (
                    <JsonCodeBlock value={view.inputJson} testId="decision-detail-input" />
                )}
            </section>

            {/* Structured Output JSON (immediately after Input) */}
            <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Output</h4>
                        <Badge
                            variant="outline"
                            size="xs"
                            className="font-mono text-[10px] text-base-content/60 border-base-content/15"
                        >
                            JSON
                        </Badge>
                    </div>
                    <CopyValueButton value={prettyOutput} label="output JSON" />
                </div>
                <JsonCodeBlock value={outputObject} testId="decision-detail-output" />
            </section>

            {/* Caller-observed phase timings */}
            <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Phases</h4>
                {view.phases.length === 0 ? (
                    <p className="text-xs text-base-content/50 bg-base-200/20 border border-base-content/10 rounded-lg p-3">
                        No phase timings recorded.
                    </p>
                ) : (
                    <ul
                        className="space-y-2 bg-base-200/40 border border-base-content/10 rounded-lg p-3"
                        data-testid="decision-detail-phases"
                    >
                        {view.phases.map((p) => {
                            const widthPct = Math.max(2, Math.min(100, (Math.max(0, p.durationMs) / scaleMs) * 100));
                            const sharePct = Math.round((Math.max(0, p.durationMs) / scaleMs) * 100);
                            const barClass = PHASE_BAR_CLASSES[p.phase] ?? 'bg-primary';
                            return (
                                <li key={`${p.phase}-${p.startedAt}-${p.durationMs}`} className="space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-xs font-mono">
                                        <span className="font-semibold text-base-content">{p.phase}</span>
                                        <span className="text-base-content/60 tabular-nums">
                                            {formatDuration(p.durationMs) ?? `${p.durationMs}ms`} ({sharePct}%)
                                        </span>
                                    </div>
                                    <div className="h-2 w-full rounded-full bg-base-300/70 overflow-hidden">
                                        <div
                                            className={`h-full rounded-full ${barClass} transition-[width] duration-200`}
                                            style={{ width: `${widthPct}%` }}
                                            aria-hidden="true"
                                        />
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>
        </DetailDrawer>
    );
}
