import { type NounStatus, PUBLIC_STATUS_NOUNS, type StatusResponse } from '@gobing-ai/spur-contracts';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, CardBody, Loading } from '@/ui';
import { api } from '../../lib/rpc-client';
import SettingsDialog from './SettingsDialog';

const ATTENTION_STATES = new Set<NounStatus['state']>(['degraded', 'missing', 'error', 'unavailable']);

const STATE_VARIANTS: Record<NounStatus['state'], 'success' | 'warning' | 'error' | 'ghost'> = {
    ready: 'success',
    degraded: 'warning',
    missing: 'error',
    error: 'error',
    unavailable: 'ghost',
    'not-applicable': 'ghost',
};

/** Count of cards that need operator attention (degraded | missing | error | unavailable). */
export function attentionCount(cards: readonly NounStatus[]): number {
    return cards.filter((card) => ATTENTION_STATES.has(card.state)).length;
}

type StatusListener = (response: StatusResponse) => void;
const listeners = new Set<StatusListener>();

/** Subscribe to every settled status response so the shell badge updates from the same payload. */
export function subscribeSettingsStatus(listener: StatusListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function publishStatus(response: StatusResponse): void {
    for (const listener of [...listeners]) listener(response);
}

let inflight: Promise<StatusResponse> | null = null;

/**
 * Fetch `/settings/status`, sharing one in-flight request between concurrent callers: the shell's
 * attention badge and the Status tab mount together, and each collection probes every noun.
 * Settled results are not cached, so a later call (Reload) always re-collects.
 */
export function loadSettingsStatus(): Promise<StatusResponse> {
    if (inflight) return inflight;
    const request = api.settings.status();
    inflight = request;
    const clear = () => {
        if (inflight === request) inflight = null;
    };
    request.then((response) => {
        publishStatus(response);
        clear();
    }, clear);
    return request;
}

function copy(value: string): void {
    void navigator.clipboard?.writeText(value);
}

function Fact({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-baseline gap-1.5 text-[11px]" data-noun-fact={label}>
            <span className="text-spur-text-muted">{label}</span>
            <span className="font-mono text-spur-text">{value}</span>
        </div>
    );
}

function EmptyDetails({ noun }: { noun: string }) {
    return <p className="text-[11px] text-spur-text-muted italic">No noun-specific details returned ({noun}).</p>;
}

/** Noun-specific detail sections — one explicit renderer per public noun (no generic fallback). */
function NounDetails({ card }: { card: NounStatus }) {
    const details = card.details;
    if (details === undefined) return <EmptyDetails noun={card.noun} />;
    switch (card.noun) {
        case 'agent': {
            if (details.kind !== 'agent') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-agent-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="declared" value={String(details.declared)} />
                        <Fact label="running" value={String(details.running)} />
                        <Fact label="stopped" value={String(details.stopped)} />
                        <Fact label="observed" value={details.observed} />
                    </div>
                    {details.agents.length > 0 && (
                        <div className="space-y-1" data-agent-rows>
                            {details.agents.map((row) => (
                                <div key={row.id} className="flex items-center gap-1.5 text-[11px]">
                                    <span className="font-mono text-spur-text">{row.id}</span>
                                    <Badge size="sm" variant={row.status === 'running' ? 'success' : 'ghost'}>
                                        {row.status}
                                    </Badge>
                                    {row.pid !== null && (
                                        <span className="font-mono text-spur-text-muted">pid {row.pid}</span>
                                    )}
                                    {row.session !== null && (
                                        <span className="font-mono text-spur-text-muted">
                                            session {row.session.mode}
                                            {row.session.id === undefined ? '' : `:${row.session.id}`}
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            );
        }
        case 'builder': {
            if (details.kind !== 'builder') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="grid grid-cols-2 gap-1" data-builder-details>
                    <Fact label="branch" value={details.branch ?? '—'} />
                    <Fact label="dirty" value={details.dirty === null ? 'unknown' : String(details.dirty)} />
                    <Fact label="package" value={details.packageName ?? '—'} />
                    <Fact label="version" value={details.version ?? '—'} />
                    <Fact
                        label="tagged at HEAD"
                        value={details.taggedAtHead === null ? 'unknown' : String(details.taggedAtHead)}
                    />
                    <Fact label="ahead" value={details.ahead === null ? '—' : String(details.ahead)} />
                    <Fact label="behind" value={details.behind === null ? '—' : String(details.behind)} />
                    <Fact label="release readiness" value={details.releaseReadiness} />
                </div>
            );
        }
        case 'decision': {
            if (details.kind !== 'decision') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-decision-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="decisions" value={details.decisions === null ? '—' : String(details.decisions)} />
                        <Fact label="makers" value={details.makers === null ? '—' : String(details.makers)} />
                        <Fact
                            label="configured"
                            value={details.configuredMakers === null ? '—' : String(details.configuredMakers)}
                        />
                        <Fact
                            label="active"
                            value={details.assignedMakers == null ? '—' : String(details.assignedMakers)}
                        />
                        <Fact label="evidence" value={details.evidenceState} />
                    </div>
                    <div className="flex flex-wrap gap-1.5" data-decision-layers>
                        <Badge size="sm" variant="outline">
                            project {details.catalogLayers.project}
                        </Badge>
                        <Badge size="sm" variant="outline">
                            registered {details.catalogLayers.registered}
                        </Badge>
                        <Badge size="sm" variant="outline">
                            shared {details.catalogLayers.shared}
                        </Badge>
                    </div>
                    {details.makerRows.length > 0 && (
                        <div className="space-y-1" data-decision-maker-rows>
                            {details.makerRows.map((row) => {
                                const active = row.serves.length > 0;
                                const missingRequirements = !row.configured && (row.requirements?.length ?? 0) > 0;
                                const assignedTitle =
                                    row.configuredBy && row.configuredBy.length > 0
                                        ? row.configuredBy.join(', ')
                                        : active
                                          ? 'implicit default'
                                          : undefined;
                                return (
                                    <div
                                        key={row.name}
                                        data-decision-maker={row.name}
                                        className="flex flex-wrap items-center gap-1.5 text-[11px]"
                                    >
                                        <span className="font-mono text-spur-text">{row.name}</span>
                                        <Badge
                                            size="sm"
                                            variant={row.configured ? 'success' : active ? 'warning' : 'ghost'}
                                            title={
                                                missingRequirements
                                                    ? `Needs ${row.requirements?.join(', ')}`
                                                    : undefined
                                            }
                                        >
                                            {row.configured ? 'configured' : 'unconfigured'}
                                        </Badge>
                                        {active && (
                                            <Badge
                                                size="sm"
                                                variant="outline"
                                                className="font-mono"
                                                title={assignedTitle}
                                            >
                                                serves {row.serves.length}
                                            </Badge>
                                        )}
                                        <span className="font-mono text-spur-text-muted">
                                            samples {row.samples === null ? '—' : row.samples}
                                        </span>
                                        {row.acceptedRate !== null && (
                                            <span className="font-mono text-spur-text-muted">
                                                accepted {row.acceptedRate.toFixed(2)}
                                            </span>
                                        )}
                                        {row.fallbackRate !== null && (
                                            <span className="font-mono text-spur-text-muted">
                                                fallback {row.fallbackRate.toFixed(2)}
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {details.decisionRows.length > 0 && (
                        <div className="flex flex-wrap gap-1.5" data-decision-rows>
                            {details.decisionRows.map((row) => (
                                <Badge key={row.id} size="sm" variant="outline" className="font-mono">
                                    {row.id} · {row.maker}
                                    {row.evidence === null
                                        ? ' · evidence unavailable'
                                        : ` · ${row.evidence.recorded} recorded`}
                                </Badge>
                            ))}
                        </div>
                    )}
                </div>
            );
        }
        case 'feature': {
            if (details.kind !== 'feature') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-feature-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="total" value={String(details.total)} />
                        <Fact label="active" value={String(details.active)} />
                        <Fact label="verifying" value={String(details.verifying)} />
                        <Fact label="blocked" value={String(details.blocked)} />
                    </div>
                    <div className="flex flex-wrap gap-1.5" data-feature-status>
                        {Object.entries(details.byStatus).map(([status, count]) => (
                            <Badge key={status} size="sm" variant="outline" className="font-mono">
                                {status}: {count}
                            </Badge>
                        ))}
                    </div>
                </div>
            );
        }
        case 'history': {
            if (details.kind !== 'history') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-history-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="evidence" value={details.evidenceState} />
                        <Fact label="last import" value={details.lastImportedAt ?? '—'} />
                    </div>
                    {details.sources.length > 0 ? (
                        <div className="space-y-1" data-history-sources>
                            {details.sources.map((source) => (
                                <div key={source.id} className="flex items-center gap-1.5 text-[11px]">
                                    <span className="font-mono text-spur-text">{source.id}</span>
                                    <span className="font-mono text-spur-text-muted">
                                        imported files {source.importedFiles === null ? '—' : source.importedFiles}
                                    </span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-[11px] text-spur-text-muted">No imported history sources.</p>
                    )}
                </div>
            );
        }
        case 'projects': {
            if (details.kind !== 'projects') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-projects-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact
                            label="registered"
                            value={details.registered === null ? '—' : String(details.registered)}
                        />
                        <Fact label="local" value={details.local === null ? '—' : String(details.local)} />
                        <Fact label="remote" value={details.remote === null ? '—' : String(details.remote)} />
                        <Fact label="running" value={details.running === null ? '—' : String(details.running)} />
                        <Fact label="gateway" value={details.gateway} />
                    </div>
                    {details.selected !== null && (
                        <div className="text-[11px] flex flex-wrap items-center gap-1.5" data-projects-selected>
                            <span className="font-mono text-spur-text">{details.selected.name}</span>
                            <Badge size="sm" variant={details.selected.state === 'running' ? 'success' : 'warning'}>
                                {details.selected.state}
                            </Badge>
                            {details.selected.prefix !== null && (
                                <span className="font-mono text-spur-text-muted">/{details.selected.prefix}</span>
                            )}
                            {details.selected.port !== null && (
                                <span className="font-mono text-spur-text-muted">:{details.selected.port}</span>
                            )}
                        </div>
                    )}
                </div>
            );
        }
        case 'rule': {
            if (details.kind !== 'rule') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-rule-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="rule files" value={String(details.ruleFiles)} />
                        <Fact label="presets" value={String(details.presets)} />
                        <Fact label="enabled rules" value={String(details.enabledRules)} />
                        <Fact label="evidence" value={details.evidenceState} />
                    </div>
                    {details.latestRun !== null && (
                        <div className="text-[11px] flex flex-wrap items-center gap-1.5" data-rule-latest-run>
                            <Badge size="sm" variant={details.latestRun.status === 'done' ? 'success' : 'warning'}>
                                {details.latestRun.status}
                            </Badge>
                            <span className="font-mono text-spur-text-muted">
                                {details.latestRun.findingCount} finding(s)
                            </span>
                            {details.latestRun.timestamp !== null && (
                                <span className="font-mono text-spur-text-muted">{details.latestRun.timestamp}</span>
                            )}
                        </div>
                    )}
                </div>
            );
        }
        case 'self': {
            if (details.kind !== 'self') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-self-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="overall" value={details.overallState} />
                        <Fact
                            label="git"
                            value={`${details.git.branch ?? '—'}${details.git.root === null ? ' (no repository)' : details.git.dirty ? ' dirty' : ' clean'}`}
                        />
                    </div>
                    <div className="space-y-1" data-self-sections>
                        {details.sections.map((section) => (
                            <div key={section.key} className="flex items-start gap-1.5 text-[11px]">
                                <Badge size="sm" variant={STATE_VARIANTS[section.state]}>
                                    {section.state}
                                </Badge>
                                <span className="font-mono text-spur-text">{section.key}</span>
                                <span className="text-spur-text-muted">{section.scope}</span>
                                {section.message !== '' && (
                                    <span className="text-spur-text-muted truncate" title={section.message}>
                                        {section.message}
                                    </span>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            );
        }
        case 'task': {
            if (details.kind !== 'task') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-task-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="total" value={String(details.total)} />
                        <Fact label="ready" value={String(details.ready)} />
                        <Fact label="blocked" value={String(details.blocked)} />
                    </div>
                    <div className="flex flex-wrap gap-1.5" data-task-status>
                        {Object.entries(details.byStatus).map(([status, count]) => (
                            <Badge key={status} size="sm" variant="outline" className="font-mono">
                                {status}: {count}
                            </Badge>
                        ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5" data-task-folders>
                        {details.folders.map((folder) => (
                            <Badge key={folder.label} size="sm" variant="outline" className="font-mono">
                                {folder.label}: {folder.count}
                            </Badge>
                        ))}
                    </div>
                </div>
            );
        }
        case 'workflow': {
            if (details.kind !== 'workflow') return <EmptyDetails noun={card.noun} />;
            return (
                <div className="space-y-1.5" data-workflow-details>
                    <div className="grid grid-cols-2 gap-1">
                        <Fact label="total" value={String(details.total)} />
                        <Fact label="valid" value={String(details.valid)} />
                        <Fact label="invalid" value={String(details.invalid)} />
                        <Fact label="evidence" value={details.evidenceState} />
                    </div>
                    <div className="flex flex-wrap gap-1.5" data-workflow-layers>
                        {Object.entries(details.byLayer).map(([layer, count]) => (
                            <Badge key={layer} size="sm" variant="outline" className="font-mono">
                                {layer}: {count}
                            </Badge>
                        ))}
                    </div>
                    {details.latestRun !== null && (
                        <div className="text-[11px] flex flex-wrap items-center gap-1.5" data-workflow-latest-run>
                            <span className="font-mono text-spur-text">{details.latestRun.name}</span>
                            <Badge size="sm" variant={details.latestRun.state === 'done' ? 'success' : 'warning'}>
                                {details.latestRun.state}
                            </Badge>
                            {details.latestRun.time !== null && (
                                <span className="font-mono text-spur-text-muted">{details.latestRun.time}</span>
                            )}
                        </div>
                    )}
                </div>
            );
        }
        default:
            return <EmptyDetails noun={card.noun} />;
    }
}

function StatusCard({ card }: { card: NounStatus }) {
    const [inspect, setInspect] = useState(false);
    return (
        <Card className="border border-spur-border/60 bg-spur-surface-2" data-status-card={card.noun}>
            <CardBody className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-spur-text">{card.title}</div>
                    <Badge size="sm" variant={STATE_VARIANTS[card.state]}>
                        {card.state}
                    </Badge>
                </div>
                <div className="text-[11px] text-spur-text-muted font-mono" data-noun-scope={card.noun}>
                    scope: {card.scope}
                </div>
                {card.summary !== '' && <p className="text-xs text-spur-text-muted">{card.summary}</p>}
                <NounDetails card={card} />
                {card.metrics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5" data-noun-metrics={card.noun}>
                        {card.metrics.map((metric) => (
                            <Badge
                                key={`${card.noun}-${metric.label}`}
                                size="sm"
                                variant="outline"
                                className="font-mono"
                            >
                                {metric.label}: {metric.value}
                            </Badge>
                        ))}
                    </div>
                )}
                {card.remedy && (
                    <div className="flex items-center gap-1.5">
                        <code className="text-[11px] font-mono text-spur-accent break-all">{card.remedy.command}</code>
                        <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => copy(card.remedy?.command ?? '')}
                            data-copy-remedy={card.noun}
                        >
                            copy
                        </Button>
                    </div>
                )}
                <div className="flex items-center gap-2 flex-wrap">
                    {card.link && (
                        <a
                            href={card.link}
                            className="text-[11px] text-spur-accent underline"
                            data-status-link={card.noun}
                        >
                            Open {card.link}
                        </a>
                    )}
                    <Button size="xs" variant="outline" onClick={() => setInspect(true)} data-inspect={card.noun}>
                        Inspect JSON
                    </Button>
                    <span className="text-[11px] text-spur-text-muted font-mono">
                        {card.command}
                        {card.durationMs !== null ? ` · ${card.durationMs}ms` : ''}
                    </span>
                </div>
                <SettingsDialog title={`JSON — ${card.noun}`} open={inspect} onClose={() => setInspect(false)}>
                    <div className="space-y-2" data-json-dialog={card.noun}>
                        <pre className="text-[11px] font-mono bg-spur-surface border border-spur-border rounded-lg p-2 overflow-x-auto">
                            {JSON.stringify(card, null, 2)}
                        </pre>
                        <Button
                            size="xs"
                            variant="outline"
                            onClick={() => copy(JSON.stringify(card, null, 2))}
                            data-copy-json={card.noun}
                        >
                            Copy JSON
                        </Button>
                    </div>
                </SettingsDialog>
            </CardBody>
        </Card>
    );
}

/** Order cards in CLI-help noun order, keeping only the ten public nouns. */
function orderedCards(response: StatusResponse | null): NounStatus[] {
    if (response === null) return [];
    const byNoun = new Map(
        response.cards.filter((card) => !card.noun.startsWith('self.')).map((card) => [card.noun, card]),
    );
    return PUBLIC_STATUS_NOUNS.map((noun) => byNoun.get(noun)).filter((card): card is NounStatus => card !== undefined);
}

export default function StatusView() {
    const [data, setData] = useState<StatusResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [needsAttention, setNeedsAttention] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setData(await loadSettingsStatus());
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const chips = useMemo(() => {
        const counts = new Map<string, number>();
        for (const card of data?.cards ?? []) counts.set(card.state, (counts.get(card.state) ?? 0) + 1);
        return [...counts.entries()];
    }, [data]);

    const cards = useMemo(() => {
        const all = orderedCards(data);
        return needsAttention ? all.filter((card) => ATTENTION_STATES.has(card.state)) : all;
    }, [data, needsAttention]);

    return (
        <div className="flex flex-col h-full gap-4 overflow-y-auto pr-1" data-status-view>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-spur-border/60 pb-3 shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                    {chips.map(([state, count]) => (
                        <Badge
                            key={state}
                            size="sm"
                            variant={STATE_VARIANTS[state as NounStatus['state']] ?? 'ghost'}
                            data-state-chip={state}
                        >
                            {state}: {count}
                        </Badge>
                    ))}
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        size="sm"
                        variant={needsAttention ? 'ghost' : 'primary'}
                        onClick={() => setNeedsAttention(false)}
                        data-filter-all
                    >
                        All
                    </Button>
                    <Button
                        size="sm"
                        variant={needsAttention ? 'primary' : 'ghost'}
                        onClick={() => setNeedsAttention(true)}
                        data-filter-attention
                    >
                        Needs attention
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={loading}
                        aria-busy={loading}
                        onClick={() => void load()}
                        aria-label="Refresh"
                        title="Refresh"
                        data-reload-button
                    >
                        <RotateCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
                    </Button>
                </div>
            </div>

            {error !== null && (
                <p className="text-xs text-rose-400" data-error-banner>
                    {error}
                </p>
            )}

            {loading && data === null && (
                <div className="p-8 flex items-center justify-center gap-2 text-xs text-spur-text-muted">
                    <Loading size="sm" /> Loading readiness cards…
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-status-cards>
                {cards.map((card) => (
                    <StatusCard key={card.noun} card={card} />
                ))}
            </div>
        </div>
    );
}
