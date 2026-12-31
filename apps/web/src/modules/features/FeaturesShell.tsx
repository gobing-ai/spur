import { Filter, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMatch, useNavigate } from 'react-router';
import { Button } from '@/ui';
import ModuleIcon from '../../components/ModuleIcon';
import { ModuleHeader, ModuleShell } from '../../components/module-kit';
import { loadFeatures } from '../../lib/feature-client';
import type { FeatureSummary } from '../../lib/feature-types';
import { subscribePlanningEvents } from '../../lib/planning-events';
import FeatureDetail from './FeatureDetail';
import FeatureTree, { groupFeaturesByParent } from './FeatureTree';
import NewFeaturePanel from './NewFeaturePanel';
import { isFeaturesSseEvent } from './sse-helpers';
import { FEATURE_STATUSES, FeatureStatusIcon, featureStatusLabel } from './status-icons';

interface FeatureLoadScope {
    controller: AbortController;
    active: Promise<void> | null;
    pending: boolean;
    refreshDetail: boolean;
}

function matchesFeatureQuery(feature: FeatureSummary, normalizedQuery: string): boolean {
    const id = feature.id.toLowerCase();
    const name = feature.name.toLowerCase();
    if (id.includes(normalizedQuery) || name.includes(normalizedQuery)) return true;
    const slug = `${id}_${name.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    return slug.includes(normalizedQuery);
}

/**
 * Shell for the features board module (task 0194 / 0326).
 *
 * Full-width detail panel when a feature is selected (FeatureDetail), with the
 * ID-derived tree (status badges + filter menu, FeatureTree) as a floating
 * overlay in the work area below the module header — anchored to the left margin
 * with its right edge clear of the body (no overlap), so the body keeps the full
 * header width. The detail's metadata panel is its floating mirror on the RIGHT
 * margin (no overlap either), portaled into the same body area via
 * `bodyAreaRef`. SSE subscription to `feature.*` events keeps the tree + selected
 * detail live without refresh.
 */
export default function FeaturesShell() {
    const [features, setFeatures] = useState<FeatureSummary[] | null>(null);
    const navigate = useNavigate();
    const requestedId = useMatch('/board/features/:id')?.params.id;
    const selectedId = features?.find((feature) => feature.id === requestedId)?.id ?? null;
    const selectFeature = (id: string | null) => {
        navigate(id ? `/board/features/${id}` : '/board/features', { replace: true });
    };
    const [showNewRootPanel, setShowNewRootPanel] = useState(false);
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [isTreeOpen, setIsTreeOpen] = useState(true);
    const [showFilterMenu, setShowFilterMenu] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Bumped to make the detail panel re-fetch the already-selected feature. */
    const [detailRefreshKey, setDetailRefreshKey] = useState(0);
    const filterMenuRef = useRef<HTMLDivElement | null>(null);
    const treeScrollRef = useRef<HTMLDivElement | null>(null);
    /** Body area container — the metadata panel portals here as the tree's mirror. */
    const bodyAreaRef = useRef<HTMLDivElement | null>(null);

    /**
     * ID-prefix children of every feature, derived once from the UNFILTERED list so
     * the detail panel can navigate to real children even when the tree's status
     * filter hides them (task 0525 R5).
     */
    const childrenByParent = useMemo(() => groupFeaturesByParent(features ?? []), [features]);
    const statusCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const f of features ?? []) {
            const key = f.status.toLowerCase();
            counts[key] = (counts[key] ?? 0) + 1;
        }
        return counts;
    }, [features]);
    const trimmedQuery = searchQuery.trim();
    const filterKey = statusFilter === 'all' && !trimmedQuery ? null : `${statusFilter}::${trimmedQuery.toLowerCase()}`;
    const { filteredFeatures, matchedIds } = useMemo(() => {
        const allFeatures = features ?? [];
        if (statusFilter === 'all' && !trimmedQuery) {
            return { filteredFeatures: allFeatures, matchedIds: null as ReadonlySet<string> | null };
        }
        const normStatus = statusFilter !== 'all' ? statusFilter.toLowerCase() : null;
        const normQuery = trimmedQuery ? trimmedQuery.toLowerCase() : null;
        const directMatches = new Set<string>();
        const visibleIds = new Set<string>();

        for (const f of allFeatures) {
            const statusOk = normStatus === null || f.status.toLowerCase() === normStatus;
            const queryOk = normQuery === null || matchesFeatureQuery(f, normQuery);
            if (statusOk && queryOk) {
                directMatches.add(f.id);
                visibleIds.add(f.id);
                let currentId = f.id;
                while (currentId.length > 1) {
                    currentId = currentId.slice(0, -1);
                    visibleIds.add(currentId);
                }
            }
        }

        return {
            filteredFeatures: allFeatures.filter((f) => visibleIds.has(f.id)),
            matchedIds: directMatches as ReadonlySet<string>,
        };
    }, [features, statusFilter, trimmedQuery]);
    useEffect(() => {
        if (filterKey !== undefined && treeScrollRef.current) {
            treeScrollRef.current.scrollTop = 0;
        }
    }, [filterKey]);
    const selectedIdRef = useRef(selectedId);
    useEffect(() => {
        selectedIdRef.current = selectedId;
    }, [selectedId]);

    const loadScope = useRef<FeatureLoadScope | null>(null);
    const load = useCallback((): Promise<void> => {
        const scope = loadScope.current;
        if (!scope) return Promise.resolve();
        if (scope.active) {
            scope.pending = true;
            return scope.active;
        }
        // Keep one request in flight and one trailing refresh in this mounted generation.
        scope.active = (async () => {
            do {
                scope.pending = false;
                try {
                    const data = await loadFeatures(scope.controller.signal);
                    if (loadScope.current !== scope) return;
                    setFeatures(data);
                    setError(null);
                } catch (err) {
                    if (loadScope.current !== scope || scope.controller.signal.aborted) return;
                    setError(err instanceof Error ? err.message : String(err));
                }
            } while (scope.pending);
            // Detail is refreshed once after the final list read, not once per frame.
            if (scope.refreshDetail) {
                scope.refreshDetail = false;
                setDetailRefreshKey((n) => n + 1);
            }
        })().finally(() => {
            scope.active = null;
        });
        return scope.active;
    }, []);

    // Initial load.
    useEffect(() => {
        const scope: FeatureLoadScope = {
            controller: new AbortController(),
            active: null,
            pending: false,
            refreshDetail: false,
        };
        loadScope.current = scope;
        void load();
        return () => {
            loadScope.current = null;
            scope.controller.abort();
        };
    }, [load]);

    // Dismiss the status-filter menu on outside click or Escape.
    useEffect(() => {
        if (!showFilterMenu) return;
        const onMouseDown = (event: MouseEvent) => {
            if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
                setShowFilterMenu(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setShowFilterMenu(false);
        };
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [showFilterMenu]);

    // Live tail: SSE-driven refetch on feature.* and queue.job.* events.
    useEffect(() => {
        return subscribePlanningEvents(({ eventName: name }) => {
            if (!isFeaturesSseEvent(name)) return;
            // Also refresh the detail if a feature is selected and its data may have
            // changed. `featureId` is unchanged in that case, so the panel needs an
            // explicit nudge — fetching here instead would just discard the result.
            // FeaturesShell keeps these three planning-event refresh paths intact (F841 R6)
            if (
                selectedIdRef.current &&
                (name === 'feature.updated' || name === 'feature.transitioned' || name === 'queue.job.completed')
            ) {
                const scope = loadScope.current;
                if (scope) scope.refreshDetail = true;
            }
            void load();
        });
    }, [load]);

    if (error) {
        return (
            <ModuleShell className="relative h-full max-w-none overflow-hidden" data-features-shell>
                <ModuleHeader
                    icon={
                        <ModuleIcon id="features" size="lg" className="h-7 w-7 text-spur-accent" aria-hidden="true" />
                    }
                    title="Features"
                    subtitle="Hierarchical feature roadmap, acceptance criteria, and lifecycle progression"
                />
                <div className="p-4 text-sm text-error" role="alert">
                    Failed to load features: {error}
                </div>
            </ModuleShell>
        );
    }

    if (features === null) {
        return (
            <ModuleShell className="relative h-full max-w-none overflow-hidden" data-features-shell>
                <ModuleHeader
                    icon={
                        <ModuleIcon id="features" size="lg" className="h-7 w-7 text-spur-accent" aria-hidden="true" />
                    }
                    title="Features"
                    subtitle="Hierarchical feature roadmap, acceptance criteria, and lifecycle progression"
                />
                <div className="flex items-center justify-center p-8 text-spur-text-muted text-sm">
                    Loading features…
                </div>
            </ModuleShell>
        );
    }

    const handleRootFeatureCreated = () => {
        setShowNewRootPanel(false);
        // Reload the feature list
        void load();
    };

    const selectedChildren = selectedId ? (childrenByParent.get(selectedId) ?? []) : [];

    return (
        <>
            <ModuleShell className="relative h-full max-w-none overflow-hidden" data-features-shell>
                {/* Central Container — contains the module header AND the full-width body. In larger screens (3xl+), it constraints so the header and main body area share the exact same width, while tree and metadata float outside in the left and right margins. In laptop screens (<3xl), it uses the 3-zone in-flow flex layout. */}
                <div
                    className="flex flex-col h-full w-full max-w-full 3xl:max-w-[1200px] 4xl:max-w-[1600px] mx-auto gap-3"
                    data-features-workspace
                >
                    {/* Module header — R1/R2 */}
                    <ModuleHeader
                        icon={
                            <ModuleIcon
                                id="features"
                                size="lg"
                                className="h-7 w-7 text-spur-accent"
                                aria-hidden="true"
                            />
                        }
                        title="Features"
                        subtitle="Hierarchical feature roadmap, acceptance criteria, and lifecycle progression"
                        filters={
                            <div className="flex items-center gap-1" data-features-actions>
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    className="text-spur-text-muted hover:text-spur-accent"
                                    onClick={() =>
                                        setIsTreeOpen((prev) => {
                                            if (prev) setShowFilterMenu(false);
                                            return !prev;
                                        })
                                    }
                                    aria-label={isTreeOpen ? 'Collapse feature tree' : 'Expand feature tree'}
                                    aria-expanded={isTreeOpen}
                                    aria-controls="feature-tree-dock"
                                    title={isTreeOpen ? 'Collapse feature tree' : 'Expand feature tree'}
                                >
                                    {isTreeOpen ? '◧' : '▶'}
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    className="text-spur-text-muted hover:text-spur-accent"
                                    onClick={() => setShowNewRootPanel(true)}
                                    aria-label="Add root feature"
                                    title="Add root feature"
                                >
                                    +
                                </Button>
                            </div>
                        }
                    />

                    {/* Body area — in laptop screens (<3xl), 3-zone in-flow flex layout. In larger screens (3xl+), relative container where the body is w-full (matching the header width) and docks float outside in the margins */}
                    <div
                        className="flex-1 min-h-0 flex items-stretch gap-3 overflow-hidden 3xl:relative 3xl:block 3xl:overflow-visible"
                        ref={bodyAreaRef}
                    >
                        <div
                            id="feature-tree-dock"
                            hidden={!isTreeOpen}
                            className={`${
                                isTreeOpen ? 'flex' : 'hidden'
                            } w-64 lg:w-72 shrink-0 flex-col overflow-hidden rounded-lg border border-spur-border bg-base-200 shadow-xs 3xl:absolute 3xl:right-[calc(100%_+_12px)] 3xl:top-0 3xl:bottom-0 3xl:z-20 3xl:w-72 4xl:w-80 3xl:shadow-xl`}
                        >
                            <div className="flex items-center justify-between px-3 py-2 border-b border-spur-border bg-base-300/60 shrink-0">
                                <span className="text-xs font-semibold text-spur-text flex items-center gap-1.5">
                                    <span>🌳</span> Feature Tree
                                </span>
                                <div className="relative" ref={filterMenuRef}>
                                    <Button
                                        variant="ghost"
                                        size="xs"
                                        className={`relative flex items-center gap-1 ${
                                            statusFilter !== 'all'
                                                ? 'text-spur-accent bg-spur-accent/10 font-semibold'
                                                : 'text-spur-text-muted hover:text-spur-accent'
                                        }`}
                                        onClick={() => setShowFilterMenu((prev) => !prev)}
                                        aria-label="Filter features by status"
                                        aria-haspopup="menu"
                                        aria-expanded={showFilterMenu}
                                        title={
                                            statusFilter === 'all'
                                                ? 'Filter features by status'
                                                : `Filter features by status (${featureStatusLabel(statusFilter)})`
                                        }
                                    >
                                        <Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                        {statusFilter !== 'all' && (
                                            <span
                                                className="w-1.5 h-1.5 rounded-full bg-spur-accent shrink-0"
                                                aria-hidden="true"
                                            />
                                        )}
                                    </Button>
                                    {showFilterMenu && (
                                        <div
                                            className="absolute right-0 top-full mt-1 z-30 w-44 max-h-[calc(100vh-12rem)] overflow-y-auto rounded-md shadow-lg bg-base-100 border border-spur-border py-1 text-xs"
                                            data-filter-menu
                                        >
                                            <div className="px-2.5 py-1 font-semibold text-spur-text-muted border-b border-spur-border flex items-center justify-between">
                                                <span>Filter by Status</span>
                                                {statusFilter !== 'all' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setStatusFilter('all');
                                                            setShowFilterMenu(false);
                                                        }}
                                                        className="text-[10px] text-spur-accent hover:underline"
                                                    >
                                                        Reset
                                                    </button>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setStatusFilter('all');
                                                    setShowFilterMenu(false);
                                                }}
                                                className={`w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-base-200 ${
                                                    statusFilter === 'all'
                                                        ? 'font-semibold text-spur-accent bg-spur-accent/10'
                                                        : 'text-spur-text'
                                                }`}
                                            >
                                                <span className="flex-1">All</span>
                                                <span className="text-[10px] font-mono text-spur-text-muted">
                                                    {features.length}
                                                </span>
                                                {statusFilter === 'all' && <span>✓</span>}
                                            </button>
                                            {FEATURE_STATUSES.map((st) => (
                                                <button
                                                    key={st}
                                                    type="button"
                                                    onClick={() => {
                                                        setStatusFilter(st);
                                                        setShowFilterMenu(false);
                                                    }}
                                                    className={`w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-base-200 ${
                                                        statusFilter === st
                                                            ? 'font-semibold text-spur-accent bg-spur-accent/10'
                                                            : 'text-spur-text'
                                                    }`}
                                                >
                                                    <FeatureStatusIcon status={st} />
                                                    <span className="flex-1">{featureStatusLabel(st)}</span>
                                                    <span className="text-[10px] font-mono text-spur-text-muted">
                                                        {statusCounts[st] ?? 0}
                                                    </span>
                                                    {statusFilter === st && <span>✓</span>}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="p-2 border-b border-spur-border bg-base-100/50 shrink-0">
                                <div className="relative">
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder="Filter features..."
                                        className="w-full text-xs px-2.5 py-1.5 pl-7 pr-7 rounded border border-spur-border bg-base-100 text-spur-text placeholder:text-spur-text-muted/60 focus:outline-none focus:border-spur-accent"
                                        aria-label="Filter features"
                                    />
                                    <Search
                                        className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-spur-text-muted pointer-events-none"
                                        aria-hidden="true"
                                    />
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchQuery('')}
                                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-spur-text-muted hover:text-spur-text p-0.5 rounded"
                                            aria-label="Clear filter"
                                        >
                                            <X className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                    )}
                                </div>
                            </div>
                            {statusFilter !== 'all' && (
                                <div
                                    className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-spur-border bg-spur-accent/10 text-xs shrink-0"
                                    data-active-status-filter
                                >
                                    <span className="flex items-center gap-1.5 min-w-0">
                                        <FeatureStatusIcon status={statusFilter} />
                                        <span className="font-medium text-spur-accent truncate">
                                            {featureStatusLabel(statusFilter)}
                                        </span>
                                        <span className="text-[10px] font-mono text-spur-text-muted">
                                            ({statusCounts[statusFilter.toLowerCase()] ?? 0})
                                        </span>
                                    </span>
                                    <Button
                                        variant="ghost"
                                        size="xs"
                                        className="h-5 min-h-0 px-1 text-spur-text-muted hover:text-spur-text"
                                        onClick={() => setStatusFilter('all')}
                                        aria-label="Clear status filter"
                                        title="Clear status filter"
                                    >
                                        <X className="w-3 h-3" aria-hidden="true" />
                                    </Button>
                                </div>
                            )}
                            <div ref={treeScrollRef} className="flex-1 overflow-y-auto p-1">
                                {features.length === 0 ? (
                                    <div className="p-3 text-xs text-spur-text-muted italic">No features found.</div>
                                ) : filteredFeatures.length === 0 ? (
                                    <div className="p-3 text-xs text-spur-text-muted italic">
                                        {trimmedQuery && statusFilter !== 'all' ? (
                                            <>
                                                <div>
                                                    No features match "{trimmedQuery}" with status "{statusFilter}".
                                                </div>
                                                <Button
                                                    variant="ghost"
                                                    size="xs"
                                                    className="mt-2 text-spur-accent"
                                                    onClick={() => {
                                                        setSearchQuery('');
                                                        setStatusFilter('all');
                                                    }}
                                                >
                                                    Clear filters
                                                </Button>
                                            </>
                                        ) : trimmedQuery ? (
                                            <>
                                                <div>No features match "{trimmedQuery}".</div>
                                                <Button
                                                    variant="ghost"
                                                    size="xs"
                                                    className="mt-2 text-spur-accent"
                                                    onClick={() => setSearchQuery('')}
                                                >
                                                    Clear filter
                                                </Button>
                                            </>
                                        ) : (
                                            <>
                                                <div>No features match status filter "{statusFilter}".</div>
                                                <Button
                                                    variant="ghost"
                                                    size="xs"
                                                    className="mt-2 text-spur-accent"
                                                    onClick={() => setStatusFilter('all')}
                                                >
                                                    Show all
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                ) : (
                                    <FeatureTree
                                        features={filteredFeatures}
                                        selectedId={selectedId}
                                        onSelect={selectFeature}
                                        matchedIds={matchedIds}
                                        filterKey={filterKey}
                                    />
                                )}
                            </div>
                        </div>
                        <div
                            className="flex-1 min-w-0 h-full overflow-hidden rounded-lg border border-spur-border bg-base-100 relative 3xl:w-full 3xl:flex-none"
                            data-testid="detail-workspace"
                        >
                            <div className="w-full h-full overflow-y-auto">
                                {selectedId ? (
                                    <FeatureDetail
                                        featureId={selectedId}
                                        refreshKey={detailRefreshKey}
                                        onClose={() => selectFeature(null)}
                                        childFeatures={selectedChildren}
                                        onSelectFeature={selectFeature}
                                        metadataDockRef={bodyAreaRef}
                                    />
                                ) : (
                                    <div className="flex items-center justify-center h-full text-sm text-spur-text-muted italic">
                                        Select a feature to view details
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </ModuleShell>

            <NewFeaturePanel
                open={showNewRootPanel}
                parentId=""
                onClose={() => setShowNewRootPanel(false)}
                onCreated={handleRootFeatureCreated}
            />
        </>
    );
}
