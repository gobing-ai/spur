import type { NounStatus, StatusResponse } from '@gobing-ai/spur-contracts';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, CardBody, Loading } from '@/ui';
import { api } from '../../lib/rpc-client';
import SettingsDialog from './SettingsDialog';

const ATTENTION_STATES = new Set<NounStatus['state']>(['degraded', 'missing', 'error']);

const STATE_VARIANTS: Record<NounStatus['state'], 'success' | 'warning' | 'error' | 'ghost'> = {
    ready: 'success',
    degraded: 'warning',
    missing: 'error',
    error: 'error',
    unavailable: 'ghost',
    'not-applicable': 'ghost',
};

/** Count of cards that need operator attention (degraded | missing | error). */
export function attentionCount(cards: readonly NounStatus[]): number {
    return cards.filter((card) => ATTENTION_STATES.has(card.state)).length;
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
    request.then(clear, clear);
    return request;
}

function copy(value: string): void {
    void navigator.clipboard?.writeText(value);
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
                {card.summary !== '' && <p className="text-xs text-spur-text-muted">{card.summary}</p>}
                {card.metrics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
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
        const all = data?.cards ?? [];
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
