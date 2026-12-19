import type { CatalogFile, DecisionReliabilityResponse, DecisionsResponse } from '@gobing-ai/spur-contracts';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Input, Loading } from '@/ui';
import { api } from '../../lib/rpc-client';
import SettingsDialog from './SettingsDialog';
import YamlViewer from './YamlViewer';

type CatalogDecision = CatalogFile['decisions'][number];

function ReliabilityPanel({ id }: { id: string }) {
    const [reliability, setReliability] = useState<DecisionReliabilityResponse | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setReliability(null);
        setError(null);
        void api.settings
            .decisionReliability({ id })
            .then((response) => {
                if (!cancelled) setReliability(response);
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            });
        return () => {
            cancelled = true;
        };
    }, [id]);

    return (
        <section className="space-y-2" aria-label="Maker reliability" data-reliability>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Maker reliability</h3>
            {error !== null ? (
                <p className="text-xs text-rose-400">{error}</p>
            ) : reliability === null ? (
                <p className="text-xs text-spur-text-muted">Loading reliability…</p>
            ) : reliability.samples === 0 ? (
                <p className="text-xs text-spur-text-muted" data-reliability-empty>
                    No outcomes recorded for this decision yet.
                </p>
            ) : (
                <div className="flex flex-wrap gap-2" data-reliability-kpis>
                    <Badge variant="outline" className="font-mono">
                        samples: {reliability.samples}
                    </Badge>
                    <Badge variant="outline" className="font-mono">
                        accepted: {((reliability.acceptedRate ?? 0) * 100).toFixed(1)}%
                    </Badge>
                    <Badge variant="outline" className="font-mono">
                        fallback: {((reliability.fallbackRate ?? 0) * 100).toFixed(1)}%
                    </Badge>
                    <Badge variant="outline" className="font-mono">
                        p50: {reliability.p50Ms == null ? '—' : `${reliability.p50Ms} ms`}
                    </Badge>
                </div>
            )}
        </section>
    );
}

export default function DecisionsView() {
    const [data, setData] = useState<DecisionsResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState('');
    const [selected, setSelected] = useState<{ decision: CatalogDecision; file: CatalogFile } | null>(null);
    const [showYaml, setShowYaml] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const response = await api.settings.decisions();
            setData(response);
            setSelected((current) => {
                if (current === null) return null;
                const file = response.files.find((candidate) => candidate.path === current.file.path);
                const decision = file?.decisions.find((candidate) => candidate.id === current.decision.id);
                return file && decision ? { file, decision } : null;
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const groups = useMemo(() => {
        const query = filter.trim().toLowerCase();
        return (data?.files ?? [])
            .map((file) => ({
                file,
                decisions: file.decisions.filter(
                    (decision) =>
                        query === '' ||
                        decision.id.toLowerCase().includes(query) ||
                        decision.question.toLowerCase().includes(query),
                ),
            }))
            .filter((group) => group.decisions.length > 0);
    }, [data, filter]);

    const warnings = data?.loadErrors ?? [];
    const duplicates = data?.duplicateIds ?? [];

    return (
        <div className="flex flex-col h-full gap-4 overflow-y-auto pr-1" data-decisions-view>
            <div className="flex items-center justify-between gap-3 border-b border-spur-border/60 pb-3 shrink-0">
                <Input
                    type="search"
                    size="sm"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder="Filter decisions by id or question"
                    className="w-72"
                    data-decisions-filter
                />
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

            {error !== null && (
                <p className="text-xs text-rose-400" data-error-banner>
                    {error}
                </p>
            )}

            {(warnings.length > 0 || duplicates.length > 0) && (
                <div
                    className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs space-y-1"
                    data-catalog-warnings
                >
                    {warnings.map((warning) => (
                        <div key={`${warning.path}-${warning.message}`}>
                            ⚠ {warning.layer}: {warning.path} — {warning.message}
                        </div>
                    ))}
                    {duplicates.map((duplicate) => (
                        <div key={duplicate.id}>
                            ⚠ duplicate decision id {duplicate.id}: {duplicate.sources.join(', ')}
                        </div>
                    ))}
                </div>
            )}

            {loading && data === null && (
                <div className="p-8 flex items-center justify-center gap-2 text-xs text-spur-text-muted">
                    <Loading size="sm" /> Loading decision catalog…
                </div>
            )}

            <div className="flex gap-4 min-h-0 flex-1">
                <nav
                    className="w-72 shrink-0 overflow-y-auto space-y-4 border-r border-spur-border/60 pr-3"
                    aria-label="Decision catalog"
                    data-decisions-list
                >
                    {(['project', 'registered', 'shared'] as const).map((layer) => {
                        const items = groups.filter(({ file }) => file.layer === layer);
                        if (items.length === 0) return null;
                        return (
                            <section key={layer} data-decision-layer={layer} className="space-y-1">
                                <h3 className="px-2 py-1 text-xs font-semibold capitalize text-spur-text-muted">
                                    {layer}{' '}
                                    <span className="font-normal">
                                        ({items.reduce((count, item) => count + item.decisions.length, 0)})
                                    </span>
                                </h3>
                                <ul className="space-y-1">
                                    {items.flatMap(({ file, decisions }) =>
                                        decisions.map((decision) => {
                                            const active =
                                                selected?.decision.id === decision.id &&
                                                selected.file.path === file.path;
                                            return (
                                                <li key={`${file.path}-${decision.id}`}>
                                                    <button
                                                        type="button"
                                                        title={file.file}
                                                        onClick={() => {
                                                            setSelected({ decision, file });
                                                            setShowYaml(false);
                                                        }}
                                                        aria-pressed={active}
                                                        className={`w-full text-left px-3 py-2 rounded-lg text-xs border cursor-pointer ${
                                                            active
                                                                ? 'border-spur-accent text-spur-accent bg-spur-surface-2'
                                                                : 'border-transparent text-spur-text hover:bg-spur-surface-2'
                                                        }`}
                                                        data-decision-item={decision.id}
                                                    >
                                                        <div className="font-mono font-medium break-all">
                                                            {decision.id}
                                                        </div>
                                                        <div className="mt-0.5 text-spur-text-muted line-clamp-2">
                                                            {decision.question}
                                                        </div>
                                                    </button>
                                                </li>
                                            );
                                        }),
                                    )}
                                </ul>
                            </section>
                        );
                    })}
                </nav>

                <div className="flex-1 min-w-0 overflow-y-auto space-y-4" data-decision-detail>
                    {selected === null ? (
                        <p className="text-xs text-spur-text-muted p-6" data-decisions-empty>
                            Select a decision to inspect its question, answers and reliability.
                        </p>
                    ) : (
                        <>
                            <div className="rounded-xl border border-spur-border/60 bg-spur-surface-2 p-4 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-sm font-semibold font-mono text-spur-text">
                                        {selected.decision.id}
                                    </h2>
                                    <Badge size="sm" variant="outline">
                                        {selected.decision.type}
                                    </Badge>
                                    {selected.decision.minConfidence !== null && (
                                        <span className="text-[11px] text-spur-text-muted font-mono">
                                            minConfidence {selected.decision.minConfidence}
                                        </span>
                                    )}
                                </div>
                                <p className="text-sm leading-relaxed text-spur-text">{selected.decision.question}</p>
                            </div>

                            <section className="space-y-2" aria-label="Answers">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">
                                    Answers
                                </h3>
                                <table className="w-full text-xs border border-spur-border/60" data-answers-table>
                                    <thead className="bg-spur-surface-2 text-left text-spur-text-muted">
                                        <tr>
                                            <th className="px-3 py-2">Answer</th>
                                            <th className="px-3 py-2">Criteria</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {selected.decision.answers.map((answer) => (
                                            <tr key={answer.value} className="border-t border-spur-border/40">
                                                <td className="px-3 py-2 font-mono text-spur-accent align-top">
                                                    {answer.value}
                                                    {answer.fallback && (
                                                        <span
                                                            className="ml-1.5 px-1 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px]"
                                                            data-fallback-marker
                                                        >
                                                            fallback
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2 text-spur-text-muted leading-relaxed">
                                                    {answer.criteria ?? '—'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </section>

                            <section className="space-y-2" aria-label="Parameters">
                                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">
                                    Parameters
                                </h3>
                                <pre className="text-[11px] font-mono bg-spur-surface-2 border border-spur-border rounded-lg p-2 overflow-x-auto">
                                    {JSON.stringify(selected.decision.parameters, null, 2)}
                                </pre>
                            </section>

                            {selected.decision.makerInstructions !== null && (
                                <details className="rounded-xl border border-spur-border/60" data-maker-instructions>
                                    <summary className="px-3 py-1.5 text-xs font-medium text-spur-text-muted cursor-pointer">
                                        Maker instructions
                                    </summary>
                                    <pre className="text-[11px] font-mono p-3 whitespace-pre-wrap">
                                        {selected.decision.makerInstructions}
                                    </pre>
                                </details>
                            )}

                            <section className="space-y-2">
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="xs"
                                        variant="outline"
                                        onClick={() => setShowYaml(true)}
                                        data-raw-yaml-toggle
                                    >
                                        Raw YAML
                                    </Button>
                                    <a
                                        href={`/board/observability?tab=decisions&decision=${encodeURIComponent(selected.decision.id)}`}
                                        className="text-[11px] text-spur-accent underline"
                                        data-view-invocations
                                    >
                                        View invocations
                                    </a>
                                </div>
                                <SettingsDialog
                                    title={`Raw YAML — ${selected.file.file}`}
                                    open={showYaml}
                                    onClose={() => setShowYaml(false)}
                                >
                                    <div data-raw-yaml-dialog>
                                        <YamlViewer
                                            code={selected.file.rawYaml}
                                            filePath={selected.file.file}
                                            maxHeight="360px"
                                        />
                                    </div>
                                </SettingsDialog>
                            </section>

                            <ReliabilityPanel
                                key={`${selected.decision.id}-${data?.files.length ?? 0}-${loading}`}
                                id={selected.decision.id}
                            />
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
