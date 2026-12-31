import type { SearchHit, SearchResponse, SearchStatus } from '@gobing-ai/spur-contracts';
import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Checkbox, Input, Loading, Modal, Select } from '@/ui';
import { api } from '../../lib/rpc-client';
import { CodeBlock } from './CodeBlock';

/**
 * Shared Board search modal (feature A341, design
 * `docs/design/hybrid-search.md` §4 Board). Data flows only through the typed
 * `api.search.*` oRPC client; a degraded backend renders inline as the skipped
 * reason + hint, never an error state. The dialog owns initial input focus and
 * returns focus to the element that opened it on close/Escape/backdrop.
 */

const MODES = ['auto', 'exact', 'fuzzy'] as const;
const SCOPES = ['all', 'docs', 'code'] as const;

const MODE_LABELS: Record<(typeof MODES)[number], string> = {
    auto: 'Auto',
    exact: 'Exact',
    fuzzy: 'Fuzzy',
};

const SCOPE_LABELS: Record<(typeof SCOPES)[number], string> = {
    all: 'All',
    docs: 'Docs',
    code: 'Code',
};

/** Resolve a Board deep link when a hit points to a task or feature markdown file. */
function resolveBoardHref(filePath: string): { href: string; label: string } | null {
    const taskMatch = filePath.match(/(?:^|\/)docs\/tasks[^/]*\/(\d{4})_[^/]+\.md$/);
    if (taskMatch?.[1]) return { href: `/board/tasks/${taskMatch[1]}`, label: `Task ${taskMatch[1]}` };
    const featureMatch = filePath.match(/(?:^|\/)docs\/features\/([A-Z][1-9]*)_[^/]+\.md$/);
    if (featureMatch?.[1]) return { href: `/board/features/${featureMatch[1]}`, label: featureMatch[1] };
    return null;
}

/** One backend group header + its hits. Exported for dialog tests. */
export function HitGroup(props: {
    label: string;
    hits: readonly SearchHit[] | null;
    skip: { reason: string; hint?: string } | null;
    onSelect: (path: string) => void;
}) {
    const { label, hits, skip, onSelect } = props;
    if (hits === null) {
        if (skip === null) return null;
        return (
            <section
                aria-label={`${label} group`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-base-content/10 bg-base-200/50 px-4 py-2.5 text-xs text-base-content/60"
            >
                <span className="font-medium text-base-content/70">{label}</span>
                <span>
                    skipped: {skip.reason}
                    {skip.hint !== undefined ? ` — ${skip.hint}` : ''}
                </span>
            </section>
        );
    }
    return (
        <section
            aria-label={`${label} group`}
            className="bg-base-200 rounded-xl border border-base-content/10 p-4 flex flex-col gap-3"
        >
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-base-content/70">
                    {label} ({hits.length})
                </h3>
            </div>
            {hits.length === 0 ? <p className="text-xs text-base-content/60">no matches</p> : null}
            {hits.length > 0 ? (
                <ol className="flex flex-col gap-2">
                    {hits.map((hit) => (
                        <HitRow key={`${hit.path}:${hit.startLine}`} hit={hit} onSelect={onSelect} />
                    ))}
                </ol>
            ) : null}
        </section>
    );
}

/** `path:start-end` heading with split dir/filename, Board link when applicable, and highlighted code. */
function HitRow(props: { hit: SearchHit; onSelect: (path: string) => void }) {
    const { hit, onSelect } = props;
    const range = hit.startLine === hit.endLine ? `${hit.startLine}` : `${hit.startLine}-${hit.endLine}`;
    const lastSlash = hit.path.lastIndexOf('/');
    const dir = lastSlash >= 0 ? hit.path.slice(0, lastSlash + 1) : '';
    const file = lastSlash >= 0 ? hit.path.slice(lastSlash + 1) : hit.path;
    const boardLink = resolveBoardHref(hit.path);
    const lines = hit.lines?.length ? hit.lines : undefined;
    // Terminate the context window so its final blank source line retains its gutter row.
    const content = lines ? `${lines.map((line) => line.text).join('\n')}\n` : hit.snippet;
    const startLine = lines?.[0]?.n ?? hit.startLine;
    const matchLines = lines
        ? new Set(lines.filter((line) => line.match).map((line) => line.n))
        : new Set(
              Array.from(
                  { length: Math.min(hit.snippet.split('\n').length, hit.endLine - hit.startLine + 1) },
                  (_, index) => hit.startLine + index,
              ),
          );

    return (
        <li className="bg-base-100 rounded-lg border border-base-content/10 p-3 text-sm transition-colors hover:border-base-content/25">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <button
                    type="button"
                    data-testid="search-hit"
                    className="text-left font-mono text-xs break-all cursor-pointer"
                    title={`Open ${hit.path}`}
                    onClick={() => onSelect(hit.path)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            onSelect(hit.path);
                        }
                    }}
                >
                    {dir ? <span className="text-base-content/50">{dir}</span> : null}
                    <span className="font-semibold text-base-content">{file}</span>
                    <span className="text-base-content/50">:{range}</span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                    {hit.matchedBy.length > 1 ? <Badge variant="info">{hit.matchedBy.join('+')}</Badge> : null}
                    {boardLink ? (
                        <Link to={boardLink.href} className="text-xs font-medium text-primary hover:underline">
                            Open {boardLink.label} →
                        </Link>
                    ) : null}
                </div>
            </div>
            <div className="overflow-hidden rounded-md border border-base-content/5">
                <CodeBlock path={hit.path} content={content} startLine={startLine} matchLines={matchLines} />
            </div>
        </li>
    );
}

export interface SearchDialogProps {
    open: boolean;
    onClose: () => void;
    onSelect: (path: string) => void;
}

/** Board search dialog: query controls, grouped highlighted hits, and degraded hints. */
export function SearchDialog({ open, onClose, onSelect }: SearchDialogProps) {
    const [query, setQuery] = useState('');
    const [mode, setMode] = useState<(typeof MODES)[number]>('auto');
    const [scope, setScope] = useState<(typeof SCOPES)[number]>('all');
    const [regex, setRegex] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [response, setResponse] = useState<SearchResponse | null>(null);
    const [status, setStatus] = useState<SearchStatus | null>(null);
    const triggerRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!open) return;
        triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        let frame: number | undefined;
        let attempts = 0;
        const focusQuery = () => {
            const input = document.getElementById('search-query') as HTMLInputElement | null;
            if (!input) return;
            input.focus();
            if (document.activeElement === input) return;
            // daisyUI's modal opens through a visibility transition: focus() is a no-op while
            // hidden, so retry on animation frames (bounded) until the input is focusable.
            if (attempts++ < 30) frame = requestAnimationFrame(focusQuery);
        };
        focusQuery();
        const controller = new AbortController();
        api.search
            .status(undefined, { signal: controller.signal })
            .then((res) => {
                if (res?.data) setStatus(res.data);
            })
            .catch(() => {
                // Status is advisory; the query path carries the authoritative hints.
            });
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            controller.abort();
            triggerRef.current?.focus();
        };
    }, [open]);

    const runSearch = () => {
        const trimmed = query.trim();
        if (trimmed.length === 0 || pending) return;
        setPending(true);
        setError(null);
        api.search
            .query({ query: trimmed, mode, scope, limit: 20, ...(regex ? { regex: true } : {}) })
            .then((res) => {
                setResponse(res?.data ?? null);
            })
            .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'search failed');
            })
            .finally(() => {
                setPending(false);
            });
    };

    const exactSkip = response?.skipped.find((s) => s.route === 'exact') ?? null;
    const fuzzySkip = response?.skipped.find((s) => s.route === 'fuzzy') ?? null;

    const statusSummary = status
        ? !status.rg.available
            ? 'Exact search (rg) unavailable'
            : !status.zg.available || status.zg.index !== 'ready'
              ? `Semantic index: ${status.zg.index}`
              : null
        : null;

    return (
        <Modal
            open={open}
            aria-label="Search project files"
            onClose={onClose}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    if (!event.nativeEvent.isComposing) onClose();
                }
            }}
            className="max-w-4xl w-[min(960px,94vw)]"
        >
            <div data-testid="search-dialog" className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-sm font-semibold">
                        <Search className="w-4 h-4 shrink-0 text-spur-accent" aria-hidden="true" />
                        Search
                    </h2>
                    <div className="flex items-center gap-2">
                        {statusSummary === null ? null : (
                            <span role="status" className="text-xs text-base-content/50 font-mono">
                                {statusSummary}
                            </span>
                        )}
                        <Button
                            variant="ghost"
                            size="xs"
                            onClick={onClose}
                            aria-label="Close search"
                            title="Close search"
                        >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                    </div>
                </div>

                <form
                    className="bg-base-200 rounded-xl border border-base-content/10 p-3 flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        runSearch();
                    }}
                >
                    <div className="relative flex-1 min-w-[260px] flex items-center">
                        <Search
                            className="w-4 h-4 text-base-content/40 absolute left-3 pointer-events-none"
                            aria-hidden="true"
                        />
                        <label className="sr-only" htmlFor="search-query">
                            Search query
                        </label>
                        <Input
                            id="search-query"
                            type="text"
                            placeholder="Search docs, tasks, features, and code…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            className="w-full pl-9 pr-8"
                        />
                        {query.length > 0 ? (
                            <button
                                type="button"
                                aria-label="Clear search"
                                onClick={() => {
                                    setQuery('');
                                    setResponse(null);
                                    setError(null);
                                }}
                                className="absolute right-2.5 text-xs text-base-content/40 hover:text-base-content"
                            >
                                ✕
                            </button>
                        ) : null}
                    </div>
                    <label className="sr-only" htmlFor="search-mode">
                        Search mode
                    </label>
                    <Select
                        id="search-mode"
                        value={mode}
                        onChange={(e) => setMode(e.target.value as (typeof MODES)[number])}
                        className="w-auto"
                    >
                        {MODES.map((m) => (
                            <option key={m} value={m}>
                                {MODE_LABELS[m]}
                            </option>
                        ))}
                    </Select>
                    <label className="sr-only" htmlFor="search-scope">
                        Search scope
                    </label>
                    <Select
                        id="search-scope"
                        value={scope}
                        onChange={(e) => setScope(e.target.value as (typeof SCOPES)[number])}
                        className="w-auto"
                    >
                        {SCOPES.map((s) => (
                            <option key={s} value={s}>
                                {SCOPE_LABELS[s]}
                            </option>
                        ))}
                    </Select>
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <Checkbox
                            id="search-regex"
                            size="xs"
                            checked={regex}
                            onChange={(e) => setRegex(e.target.checked)}
                        />
                        <label htmlFor="search-regex" className="text-xs text-base-content/70">
                            Regex
                        </label>
                    </div>
                    <Button type="submit" variant="primary" disabled={pending || query.trim().length === 0}>
                        {pending ? 'Searching…' : 'Search'}
                    </Button>
                </form>

                {error !== null ? (
                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-4 text-sm text-error">
                        {error}
                    </div>
                ) : null}

                {pending && response === null ? (
                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-10 flex justify-center">
                        <Loading />
                    </div>
                ) : null}

                {!pending && response === null && error === null ? (
                    <div className="bg-base-200 rounded-xl border border-base-content/10 p-10 flex flex-col items-center justify-center gap-2 text-center">
                        <p className="text-sm font-medium text-base-content/80">Search repository docs and code</p>
                        <p className="text-xs text-base-content/55 max-w-md">
                            Use <span className="font-mono">Exact</span> for literal strings or regex,{' '}
                            <span className="font-mono">Fuzzy</span> for semantic matches, or{' '}
                            <span className="font-mono">Auto</span> to combine both.
                        </p>
                    </div>
                ) : null}

                {response !== null ? (
                    <div className="flex flex-col gap-3 max-h-[60vh] overflow-y-auto">
                        <HitGroup label="Exact" hits={response.groups.exact} skip={exactSkip} onSelect={onSelect} />
                        <HitGroup label="Fuzzy" hits={response.groups.fuzzy} skip={fuzzySkip} onSelect={onSelect} />
                        {response.groups.exact !== null &&
                        response.groups.fuzzy !== null &&
                        response.groups.exact.length === 0 &&
                        response.groups.fuzzy.length === 0 ? (
                            <div className="bg-base-200 rounded-xl border border-base-content/10 p-6 text-center text-xs text-base-content/60">
                                no matches
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
