import type {
    HistoryFilter,
    HistoryInsightsResponse,
    HistorySessionsResponse,
    HistorySourcesResponse,
    HistorySummaryResponse,
    HistoryTimelineResponse,
    HistoryToolSequenceResponse,
    HistoryToolStatusFilter,
} from '@gobing-ai/spur-contracts';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ModuleIcon from '../../components/ModuleIcon';
import { ModuleHeader, ModuleShell, ModuleTabs } from '../../components/module-kit';
import { api } from '../../lib/rpc-client';
import { isBucketAllowedForRange } from './charts';
import type { HistoryFilterOption } from './HistoryFilters';
import HistoryFilters from './HistoryFilters';
import InsightsTab from './InsightsTab';
import SessionsTab from './SessionsTab';
import SourcesTab from './SourcesTab';
import SummaryTab from './SummaryTab';
import TimelineTab from './TimelineTab';
import ToolUsingTab from './ToolUsingTab';
import { HISTORY_TABS } from './tabs';

interface TimelineRosterEntry {
    id: string;
    source: string;
    model: string;
    start: string;
    tokenLoad: number;
}

interface SelectedSession {
    source: string;
    id: string;
}

const unionOptions = (
    loaded: HistoryFilterOption[],
    selected: readonly string[] | undefined,
): HistoryFilterOption[] => {
    const map = new Map<string, HistoryFilterOption>();
    for (const option of loaded) map.set(option.id, option);
    for (const id of selected ?? []) {
        if (!map.has(id)) map.set(id, { id, label: id });
    }
    return [...map.values()];
};

const rangeLabelFor = (filter: HistoryFilter): string => {
    if (filter.range === '1h') return 'Last 1h';
    if (filter.range === '4h') return 'Last 4h';
    if (filter.range === '24h') return 'Last 24h';
    if (filter.range === '7d') return 'Last 7d';
    if (filter.range === '30d') return 'Last 30d';
    if (filter.range === 'all') return 'All time';
    return `${filter.from?.slice(0, 10) ?? '…'} → ${filter.to?.slice(0, 10) ?? '…'}`;
};

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export const HistoryShell: React.FC = () => {
    const [activeTab, setActiveTab] = useState<string>('summary');
    const [filter, setFilter] = useState<HistoryFilter>({
        range: '4h',
        bucket: 'auto',
        dimension: 'model',
    });

    // Timeline mode & selected session
    const [timelineMode, setTimelineMode] = useState<'session' | 'consolidated'>('session');
    const [selectedSession, setSelectedSession] = useState<SelectedSession | null>(null);
    const [timelineCorrelationScope, setTimelineCorrelationScope] = useState({ taskWbs: '', runId: '' });

    // Tool Using tab state
    const [toolMode, setToolMode] = useState<'session' | 'consolidated'>('session');
    const [toolNameFilter, setToolNameFilter] = useState<string[]>([]);
    const [toolStatusFilter, setToolStatusFilter] = useState<HistoryToolStatusFilter>('all');
    const [toolSearch, setToolSearch] = useState<string>('');
    const [toolSearchDebounced, setToolSearchDebounced] = useState<string>('');

    // Sessions tab query state
    const [sessionsPage, setSessionsPage] = useState<number>(1);
    const [sessionsSortBy, setSessionsSortBy] = useState<
        'start' | 'duration' | 'messages' | 'toolCalls' | 'billedTokens' | 'cacheRead' | 'freshInput'
    >('start');
    const [sessionsSortDir, setSessionsSortDir] = useState<'asc' | 'desc'>('desc');

    // Data states
    const [summaryData, setSummaryData] = useState<HistorySummaryResponse['data'] | undefined>(undefined);
    const [timelineData, setTimelineData] = useState<HistoryTimelineResponse['data'] | undefined>(undefined);
    const [toolSequenceData, setToolSequenceData] = useState<HistoryToolSequenceResponse['data'] | undefined>(
        undefined,
    );
    const [sessionsData, setSessionsData] = useState<HistorySessionsResponse['data'] | undefined>(undefined);
    const [insightsData, setInsightsData] = useState<HistoryInsightsResponse['data'] | undefined>(undefined);
    const [sourcesData, setSourcesData] = useState<HistorySourcesResponse['data'] | undefined>(undefined);

    // 100-row start-desc roster powering Timeline / Tool Using Previous/Next traversal.
    const [timelineRoster, setTimelineRoster] = useState<TimelineRosterEntry[]>([]);

    // Per-dataset request states so badges and tabs report honest status.
    const [summaryLoading, setSummaryLoading] = useState<boolean>(true);
    const [summaryError, setSummaryError] = useState<string | null>(null);
    const [insightsLoading, setInsightsLoading] = useState<boolean>(true);
    const [insightsError, setInsightsError] = useState<string | null>(null);
    const [sourcesLoading, setSourcesLoading] = useState<boolean>(true);
    const [sourcesError, setSourcesError] = useState<string | null>(null);
    const [sessionsLoading, setSessionsLoading] = useState<boolean>(false);
    const [sessionsError, setSessionsError] = useState<string | null>(null);
    const [timelineLoading, setTimelineLoading] = useState<boolean>(false);
    const [timelineError, setTimelineError] = useState<string | null>(null);
    const [toolSequenceLoading, setToolSequenceLoading] = useState<boolean>(false);
    const [toolSequenceError, setToolSequenceError] = useState<string | null>(null);

    // Insights do not depend on bucket or dimension — changing either must not refetch Insights.
    const insightsFilter = useMemo<HistoryFilter>(
        () => ({
            range: filter.range,
            from: filter.from,
            to: filter.to,
            sources: filter.sources,
            models: filter.models,
            tools: filter.tools,
            skills: filter.skills,
        }),
        [filter.range, filter.from, filter.to, filter.sources, filter.models, filter.tools, filter.skills],
    );

    const handleFilterChange = useCallback((next: HistoryFilter) => {
        const range = next.range ?? '4h';
        if (next.bucket && !isBucketAllowedForRange(next.bucket, range)) {
            setFilter({ ...next, bucket: 'auto' });
            return;
        }
        setFilter(next);
    }, []);

    const handleDimensionChange = useCallback((dimension: NonNullable<HistoryFilter['dimension']>) => {
        setFilter((current) => ({ ...current, dimension }));
    }, []);

    const handleBucketChange = useCallback((bucket: NonNullable<HistoryFilter['bucket']>) => {
        setFilter((current) => ({
            ...current,
            bucket: isBucketAllowedForRange(bucket, current.range ?? '4h') ? bucket : 'auto',
        }));
    }, []);

    // Filter-coupled Summary load (badges stay available on every tab).
    useEffect(() => {
        let mounted = true;
        const controller = new AbortController();
        setSummaryLoading(true);
        setSummaryError(null);

        api.history
            .getSummary(filter, { signal: controller.signal })
            .then((res) => {
                if (!mounted) return;
                if (res?.data) {
                    setSummaryData(res.data);
                } else {
                    setSummaryError('Failed to load summary');
                }
            })
            .catch((err) => {
                if (mounted && !controller.signal.aborted) {
                    setSummaryError(errorMessage(err));
                }
            })
            .finally(() => {
                if (mounted && !controller.signal.aborted) {
                    setSummaryLoading(false);
                }
            });

        return () => {
            mounted = false;
            controller.abort();
        };
    }, [filter]);

    // Insights load decoupled from bucket/dimension changes.
    useEffect(() => {
        let mounted = true;
        const controller = new AbortController();
        setInsightsLoading(true);
        setInsightsError(null);

        api.history
            .getInsights(insightsFilter, { signal: controller.signal })
            .then((res) => {
                if (!mounted) return;
                if (res?.data) {
                    setInsightsData(res.data);
                } else {
                    setInsightsError('Failed to load insights');
                }
            })
            .catch((err) => {
                if (mounted && !controller.signal.aborted) {
                    setInsightsError(errorMessage(err));
                }
            })
            .finally(() => {
                if (mounted && !controller.signal.aborted) {
                    setInsightsLoading(false);
                }
            });

        return () => {
            mounted = false;
            controller.abort();
        };
    }, [insightsFilter]);

    // One all-time Sources load: registry cards, heatmap data, and the header livechip.
    useEffect(() => {
        let mounted = true;
        const controller = new AbortController();
        setSourcesLoading(true);
        setSourcesError(null);
        (async () => {
            try {
                const res = await api.history.getSources(undefined, { signal: controller.signal });
                if (!mounted) return;
                if (res?.data) {
                    setSourcesData(res.data);
                } else {
                    setSourcesError('Failed to load sources');
                }
            } catch (err) {
                if (mounted && !controller.signal.aborted) setSourcesError(errorMessage(err));
            } finally {
                if (mounted && !controller.signal.aborted) setSourcesLoading(false);
            }
        })();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, []);

    // Timeline & Tool Using roster: single 100-row start-desc fetch per filter change.
    useEffect(() => {
        if (activeTab !== 'timeline' && activeTab !== 'tool-using') return;
        let mounted = true;
        const controller = new AbortController();
        (async () => {
            try {
                const res = await api.history.getSessions(
                    {
                        filter,
                        page: 1,
                        pageSize: 100,
                        sortBy: 'start',
                        sortDir: 'desc',
                    },
                    { signal: controller.signal },
                );
                if (!mounted || controller.signal.aborted) return;
                const items = (res?.data?.items ?? []).map((s) => ({
                    id: s.id,
                    source: s.source,
                    model: s.model,
                    start: s.start,
                    tokenLoad: s.freshInputTokens + s.cacheReadTokens + s.outputTokens,
                }));
                setTimelineRoster(items);
                const firstItem = items[0];
                if (firstItem) {
                    setSelectedSession((prev) => prev ?? { source: firstItem.source, id: firstItem.id });
                }
            } catch {
                if (mounted && !controller.signal.aborted) setTimelineRoster([]);
            }
        })();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, [activeTab, filter]);

    // Sessions tab rows follow pagination/sort state.
    useEffect(() => {
        if (activeTab !== 'sessions') return;
        let mounted = true;
        const controller = new AbortController();
        setSessionsLoading(true);
        setSessionsError(null);
        (async () => {
            try {
                const res = await api.history.getSessions(
                    {
                        filter,
                        page: sessionsPage,
                        pageSize: 20,
                        sortBy: sessionsSortBy,
                        sortDir: sessionsSortDir,
                    },
                    { signal: controller.signal },
                );
                if (!mounted || controller.signal.aborted) return;
                if (res?.data) {
                    setSessionsData(res.data);
                } else {
                    setSessionsError('Failed to load sessions');
                }
            } catch (err) {
                if (mounted && !controller.signal.aborted) setSessionsError(errorMessage(err));
            } finally {
                if (mounted && !controller.signal.aborted) setSessionsLoading(false);
            }
        })();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, [activeTab, filter, sessionsPage, sessionsSortBy, sessionsSortDir]);

    // Timeline query follows mode and selected session.
    useEffect(() => {
        if (activeTab !== 'timeline') return;
        if (timelineMode === 'session' && !selectedSession) return;

        let mounted = true;
        const controller = new AbortController();
        setTimelineLoading(true);
        setTimelineError(null);
        (async () => {
            try {
                const res =
                    timelineMode === 'session' && selectedSession
                        ? await api.history.getTimeline(
                              {
                                  mode: 'session',
                                  source: selectedSession.source,
                                  sessionId: selectedSession.id,
                              },
                              { signal: controller.signal },
                          )
                        : await api.history.getTimeline(
                              {
                                  mode: 'consolidated',
                                  filter,
                                  ...(timelineCorrelationScope.taskWbs
                                      ? { taskWbs: timelineCorrelationScope.taskWbs }
                                      : {}),
                                  ...(timelineCorrelationScope.runId ? { runId: timelineCorrelationScope.runId } : {}),
                              },
                              { signal: controller.signal },
                          );
                if (!mounted || controller.signal.aborted) return;
                if (res?.data) {
                    setTimelineData(res.data);
                } else {
                    setTimelineError('Failed to load timeline');
                }
            } catch (err) {
                if (mounted && !controller.signal.aborted) setTimelineError(errorMessage(err));
            } finally {
                if (mounted && !controller.signal.aborted) setTimelineLoading(false);
            }
        })();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, [activeTab, timelineMode, selectedSession, filter, timelineCorrelationScope]);

    // 250ms search debounce for tool using tab.
    useEffect(() => {
        const timer = setTimeout(() => {
            setToolSearchDebounced(toolSearch);
        }, 250);
        return () => clearTimeout(timer);
    }, [toolSearch]);

    // Tool sequence query follows mode, selected session, and active filters.
    useEffect(() => {
        if (activeTab !== 'tool-using') return;
        if (toolMode === 'session' && !selectedSession) return;

        let mounted = true;
        const controller = new AbortController();
        setToolSequenceLoading(true);
        setToolSequenceError(null);
        (async () => {
            try {
                const input =
                    toolMode === 'session' && selectedSession
                        ? {
                              mode: 'session' as const,
                              source: selectedSession.source,
                              sessionId: selectedSession.id,
                              toolNames: toolNameFilter.length > 0 ? toolNameFilter : undefined,
                              status: toolStatusFilter,
                              search: toolSearchDebounced || undefined,
                          }
                        : {
                              mode: 'consolidated' as const,
                              filter,
                              toolNames: toolNameFilter.length > 0 ? toolNameFilter : undefined,
                              status: toolStatusFilter,
                              search: toolSearchDebounced || undefined,
                          };
                const res = await api.history.getToolSequence(input, { signal: controller.signal });
                if (!mounted || controller.signal.aborted) return;
                if (res?.data) {
                    setToolSequenceData(res.data);
                } else {
                    setToolSequenceError('Failed to load tool sequence');
                }
            } catch (err) {
                if (mounted && !controller.signal.aborted) setToolSequenceError(errorMessage(err));
            } finally {
                if (mounted && !controller.signal.aborted) setToolSequenceLoading(false);
            }
        })();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, [activeTab, toolMode, selectedSession, filter, toolNameFilter, toolStatusFilter, toolSearchDebounced]);

    const selectTimelineSession = useCallback((source: string, id: string) => {
        setSelectedSession({ source, id });
        setTimelineMode('session');
        setActiveTab('timeline');
    }, []);

    const selectToolSession = useCallback((source: string, id: string) => {
        setSelectedSession({ source, id });
        setToolMode('session');
    }, []);

    const handleSelectSessionFromList = useCallback(
        (sessionId: string, source?: string) => {
            const found = source
                ? { source, id: sessionId }
                : (sessionsData?.items.find((session) => session.id === sessionId) ??
                  timelineRoster.find((session) => session.id === sessionId));
            if (found) selectTimelineSession(found.source, found.id);
        },
        [sessionsData?.items, timelineRoster, selectTimelineSession],
    );

    const handleTriggerImport = useCallback(async (mode: 'full' | 'incremental') => {
        const response = await api.history.triggerImport({ mode });
        return response.data;
    }, []);

    const sessionsBadge = summaryError
        ? '—'
        : summaryLoading || summaryData === undefined
          ? '…'
          : String(summaryData.kpis.sessionsCount);
    const toolUsingBadge = toolSequenceError
        ? '—'
        : toolSequenceLoading || toolSequenceData === undefined
          ? '…'
          : String(toolSequenceData.scope.totalCalls);
    const insightsBadge = insightsError
        ? '—'
        : insightsLoading || insightsData === undefined
          ? '…'
          : String(insightsData.loops.length);
    const sourcesBadge = sourcesError
        ? '—'
        : sourcesLoading || sourcesData === undefined
          ? '…'
          : String(sourcesData.agents.length);
    // The kit strip renders the badge; the tab list stays the single source of ids and labels.
    const tabsWithBadges = useMemo(() => {
        const badgeFor: Record<string, string | null> = {
            summary: null,
            timeline: null,
            'tool-using': toolUsingBadge,
            sessions: sessionsBadge,
            insights: insightsBadge,
            sources: sourcesBadge,
        };
        return HISTORY_TABS.map((tab) => ({ ...tab, badge: badgeFor[tab.id] ?? null }));
    }, [toolUsingBadge, sessionsBadge, insightsBadge, sourcesBadge]);

    const lastImportChip = sourcesError
        ? '—'
        : sourcesLoading
          ? '…'
          : sourcesData?.overview.lastImportedAt
            ? new Date(sourcesData.overview.lastImportedAt).toLocaleString()
            : 'never imported';

    const loopSummary = useMemo(
        () =>
            insightsData
                ? {
                      count: insightsData.loops.length,
                      redundantCalls: insightsData.loops.reduce((acc, loop) => acc + Math.max(0, loop.repeats - 1), 0),
                      wastedTokens: insightsData.loops.reduce((acc, loop) => acc + loop.wastedTokens, 0),
                  }
                : undefined,
        [insightsData],
    );

    // Option catalogs: loaded API values union currently selected IDs, so applying a
    // filter never removes its own checkbox.
    const sourceOptions = useMemo(
        () =>
            unionOptions(
                sourcesData?.agents.map((agent) => ({ id: agent.id, label: agent.name, color: agent.color })) ?? [],
                filter.sources,
            ),
        [sourcesData?.agents, filter.sources],
    );
    const modelOptions = useMemo(
        () =>
            unionOptions(
                summaryData?.topModels.map((m) => ({ id: m.id, label: m.label, color: m.color })) ?? [],
                filter.models,
            ),
        [summaryData?.topModels, filter.models],
    );
    const toolOptions = useMemo(
        () =>
            unionOptions(
                summaryData?.topTools.map((t) => {
                    const id = t.id && t.id.trim() !== '' ? t.id.trim() : 'unknown';
                    return { id, label: id };
                }) ?? [],
                filter.tools?.map((t) => (t && t.trim() !== '' ? t.trim() : 'unknown')),
            ),
        [summaryData?.topTools, filter.tools],
    );
    const skillOptions = useMemo(
        () =>
            unionOptions(
                summaryData?.skillsUsed
                    .filter((s) => s.id && s.id.trim() !== '' && s.id !== 'unknown')
                    .map((s) => ({ id: s.id, label: s.label, color: s.color })) ?? [],
                filter.skills?.filter((s) => s && s.trim() !== '' && s !== 'unknown'),
            ),
        [summaryData?.skillsUsed, filter.skills],
    );

    const scope = useMemo(
        () => ({
            rangeLabel: rangeLabelFor(filter),
            sessionCount: summaryError
                ? null
                : summaryLoading && summaryData === undefined
                  ? undefined
                  : summaryData?.kpis.sessionsCount,
            sourceCount: filter.sources?.length ?? sourcesData?.agents.length,
        }),
        [filter, summaryError, summaryLoading, summaryData, sourcesData?.agents.length],
    );

    return (
        <ModuleShell className="history" data-history-shell>
            <ModuleHeader
                icon={<ModuleIcon id="history" size="lg" className="h-7 w-7 text-spur-accent" aria-hidden="true" />}
                title="Histories"
                subtitle="Transcript telemetry, session traces, and prompt cache analytics"
                status={
                    <p
                        className="livechip mt-1 inline-flex items-center gap-1.5 rounded-full border border-base-content/10 px-2 py-0.5 text-xs text-base-content/60 font-mono"
                        data-testid="history-last-import"
                        role="status"
                    >
                        <span
                            className={`h-1.5 w-1.5 rounded-full ${sourcesError ? 'bg-error' : 'bg-emerald-400 animate-pulse'}`}
                            aria-hidden="true"
                        />
                        last import {lastImportChip}
                    </p>
                }
                tabs={
                    <ModuleTabs
                        tabs={tabsWithBadges}
                        value={activeTab}
                        onChange={(id) => setActiveTab(id as typeof activeTab)}
                        label="History tabs"
                        idPrefix="history"
                    />
                }
            />

            {/* Global Filter Bar (Hidden on Sources Tab) */}
            {activeTab !== 'sources' && (
                <HistoryFilters
                    filter={filter}
                    onChange={handleFilterChange}
                    sourceOptions={sourceOptions}
                    modelOptions={modelOptions}
                    toolOptions={toolOptions}
                    skillOptions={skillOptions}
                    scope={scope}
                />
            )}

            {/* Tab Views */}
            <div
                className="mt-2"
                role="tabpanel"
                id={`history-panel-${activeTab}`}
                aria-labelledby={`history-${activeTab}`}
            >
                {activeTab === 'summary' && (
                    <SummaryTab
                        data={summaryData}
                        loading={summaryLoading}
                        error={summaryError}
                        range={filter.range}
                        dimension={filter.dimension ?? 'model'}
                        onDimensionChange={handleDimensionChange}
                        bucket={filter.bucket ?? 'auto'}
                        onBucketChange={handleBucketChange}
                        loopSummary={loopSummary}
                    />
                )}
                {activeTab === 'timeline' && (
                    <TimelineTab
                        data={timelineData}
                        loading={timelineLoading}
                        error={timelineError}
                        mode={timelineMode}
                        sessionId={selectedSession?.id}
                        sessionSource={selectedSession?.source}
                        availableSessions={timelineRoster}
                        onSelectSession={selectTimelineSession}
                        onModeChange={setTimelineMode}
                        consolidatedTaskWbs={timelineCorrelationScope.taskWbs}
                        consolidatedRunId={timelineCorrelationScope.runId}
                        onConsolidatedScopeSubmit={setTimelineCorrelationScope}
                    />
                )}
                {activeTab === 'tool-using' && (
                    <ToolUsingTab
                        data={toolSequenceData}
                        loading={toolSequenceLoading}
                        error={toolSequenceError}
                        mode={toolMode}
                        onModeChange={setToolMode}
                        sessionId={selectedSession?.id}
                        sessionSource={selectedSession?.source}
                        availableSessions={timelineRoster}
                        onSelectSession={selectToolSession}
                        toolNames={toolNameFilter}
                        onToolNamesChange={setToolNameFilter}
                        status={toolStatusFilter}
                        onStatusChange={setToolStatusFilter}
                        search={toolSearch}
                        onSearchChange={setToolSearch}
                    />
                )}
                {activeTab === 'sessions' && (
                    <SessionsTab
                        data={sessionsData}
                        loading={sessionsLoading}
                        error={sessionsError}
                        sortBy={sessionsSortBy}
                        sortDir={sessionsSortDir}
                        page={sessionsPage}
                        pageSize={20}
                        onSortChange={(f) => {
                            if (sessionsSortBy === f) {
                                setSessionsSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                            } else {
                                setSessionsSortBy(f);
                                setSessionsSortDir('desc');
                            }
                        }}
                        onPageChange={setSessionsPage}
                        onSelectSession={selectTimelineSession}
                    />
                )}
                {activeTab === 'insights' && (
                    <InsightsTab
                        data={insightsData}
                        loading={insightsLoading}
                        error={insightsError}
                        cacheHitTrend={summaryData?.kpiTrend ?? []}
                        onSelectSession={handleSelectSessionFromList}
                    />
                )}
                {activeTab === 'sources' && (
                    <SourcesTab
                        data={sourcesData}
                        loading={sourcesLoading}
                        error={sourcesError}
                        onTriggerImport={handleTriggerImport}
                    />
                )}
            </div>
        </ModuleShell>
    );
};
export default HistoryShell;
