import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { HistorySummaryResponse, HistoryToolCallItem } from '@gobing-ai/spur-contracts';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-fetch';
import HistoryShell from '../../../src/modules/history/HistoryShell';
import SummaryTab from '../../../src/modules/history/SummaryTab';
import { ToolCallTag } from '../../../src/modules/history/ToolCallDetail';
import ToolUsingTab from '../../../src/modules/history/ToolUsingTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

function makeToolItem(seq: number): HistoryToolCallItem {
    return {
        seq,
        toolSeq: seq,
        ts: '2026-12-21T10:00:00Z',
        toolName: 'Read',
        category: 'read',
        status: 'ok',
        durationMs: 12,
        durationSource: 'measured',
        resultBytes: 100,
        argsRaw: JSON.stringify({ path: `/repo/file-${seq}.ts` }),
        argsDigest: `digest-${seq}`,
        errorText: null,
        callId: `call-${seq}`,
        messageHash: `msg-${seq}`,
        sessionId: 'sess-1',
        source: 'claude',
        model: 'claude-sonnet-4',
        tokens: {
            billedTokens: 100,
            cacheSavedTokens: 50,
            cacheReadTokens: 50,
            freshInputTokens: 80,
            outputTokens: 20,
        },
    };
}

function makeSummaryWithManyModels(modelCount: number): HistorySummaryResponse['data'] {
    const series: Record<string, number> = {};
    for (let i = 1; i <= modelCount; i++) {
        series[`model-${i}`] = (modelCount - i + 1) * 100;
    }
    return {
        kpis: {
            totalBilledTokens: 10000,
            cacheSavedTokens: 5000,
            cacheSavedPercent: 33,
            sessionsCount: 5,
            toolCallsCount: 20,
            errorRate: 0,
        },
        timeSeries: [{ bucketStart: '2026-12-21', cacheHitRatio: 33, gainRatio: 10, series }],
        modelTimeSeries: [{ bucketStart: '2026-12-21', cacheHitRatio: 33, gainRatio: 10, series }],
        sourceTimeSeries: [{ bucketStart: '2026-12-21', cacheHitRatio: 33, gainRatio: 10, series: { claude: 1000 } }],
        toolTimeSeries: [{ bucketStart: '2026-12-21', cacheHitRatio: 33, gainRatio: 10, series: { Read: 1000 } }],
        skillTimeSeries: [],
        topModels: Array.from({ length: 5 }, (_, idx) => ({
            id: `model-${idx + 1}`,
            label: `model-${idx + 1}`,
            color: '#3987e5',
            tokens: (modelCount - idx) * 100,
            freshInputTokens: 50,
            cacheReadTokens: 50,
            outputTokens: 20,
            share: 20,
        })),
        topSources: [
            {
                id: 'claude',
                label: 'claude',
                color: '#3987e5',
                tokens: 1000,
                freshInputTokens: 500,
                cacheReadTokens: 500,
                outputTokens: 200,
                share: 100,
            },
        ],
        topTools: [],
        skillsUsed: [],
        cacheEfficiency: {
            hitRatio: 33,
            savedTokens: 5000,
            totalRead: 15000,
            bySource: [],
            byModel: [],
            byAgentModel: [],
        },
        kpiTrend: [],
        previousKpis: null,
        skillBreakdown: { bySkill: [], bySource: [], byInvocationKind: [], byCapability: [], trend: [], fresh: true },
    };
}

describe('History Board performance regressions', () => {
    test('ToolCallTag does not mount inspector tooltip until opened', () => {
        const view = render(createElement(ToolCallTag, { item: makeToolItem(1) }));
        expect(view.container.querySelector('[data-inspector-tooltip="true"]')).toBeNull();

        fireEvent.mouseEnter(view.getByTestId('tool-tag-1'));
        expect(view.container.querySelector('[data-inspector-tooltip="true"]')).not.toBeNull();

        fireEvent.click(view.getByTestId('tool-tag-1'));
        expect(view.container.querySelector('[data-inspector-tooltip="true"]')).not.toBeNull();

        fireEvent.keyDown(view.getByTestId('tool-tag-1'), { key: 'Escape' });
        expect(view.container.querySelector('[data-inspector-tooltip="true"]')).toBeNull();
    });

    test('SummaryTab collapses >12 series into Top 12 + Other and disables fine buckets on wide ranges', () => {
        const view = render(
            createElement(SummaryTab, {
                data: makeSummaryWithManyModels(20),
                range: 'all',
                bucket: 'auto',
            }),
        );

        const modelBlock = view.getByTestId('summary-block-model');
        expect(modelBlock.textContent).toContain('20 tracked');
        expect(modelBlock.textContent).toContain('top 12 + Other');
        expect(modelBlock.textContent).toContain('Other');

        const buttons = [...view.container.querySelectorAll('fieldset button')] as HTMLButtonElement[];
        const byLabel = new Map(buttons.map((b) => [b.textContent?.trim() ?? '', b]));
        expect(byLabel.get('1m')?.disabled).toBe(true);
        expect(byLabel.get('5m')?.disabled).toBe(true);
        expect(byLabel.get('30m')?.disabled).toBe(true);
        expect(byLabel.get('1h')?.disabled).toBe(false);
        expect(byLabel.get('1d')?.disabled).toBe(false);
    });

    test('ToolUsingTab renders at most 100 rows initially and expands on Show more', () => {
        const items = Array.from({ length: 250 }, (_, i) => makeToolItem(i + 1));
        const view = render(
            createElement(
                MemoryRouter,
                null,
                createElement(ToolUsingTab, {
                    data: {
                        mode: 'consolidated',
                        truncated: false,
                        scope: {
                            sessionId: null,
                            source: null,
                            model: 'claude-sonnet-4',
                            start: '2026-12-21T10:00:00Z',
                            end: '2026-12-21T10:10:00Z',
                            totalCalls: 250,
                            uniqueTools: 1,
                            errorCount: 0,
                            errorRate: 0,
                            totalDurationMs: 3000,
                            meanDurationMs: 12,
                            durationUnmeasured: 0,
                            sessionCount: 1,
                            tokens: {
                                billedTokens: 25000,
                                cacheSavedTokens: 12500,
                                cacheReadTokens: 12500,
                                freshInputTokens: 20000,
                                outputTokens: 5000,
                            },
                        },
                        items,
                    },
                }),
            ),
        );

        expect(view.container.querySelectorAll('[data-testid^="tool-item-"]').length).toBe(100);
        const showMore = [...view.container.querySelectorAll('button')].find((b) =>
            (b.textContent ?? '').includes('Show more (150 remaining)'),
        );
        expect(showMore).toBeDefined();

        fireEvent.click(showMore as HTMLButtonElement);
        expect(view.container.querySelectorAll('[data-testid^="tool-item-"]').length).toBe(200);
    });

    test('HistoryShell does not refetch insights on bucket change or roster on session selection', async () => {
        const calls: string[] = [];
        setFetchForTesting((async (input: RequestInfo | URL) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            const path = new URL(url, 'http://localhost:3000').pathname;
            calls.push(path);
            let data: unknown = {};
            if (path.endsWith('/history/summary')) {
                data = makeSummaryWithManyModels(2);
            } else if (path.endsWith('/history/insights')) {
                data = {
                    loops: [],
                    cacheWaste: [],
                    heavySessions: [],
                    largestTokenSteps: [],
                    slowSteps: [],
                    modelComparison: [],
                };
            } else if (path.endsWith('/history/sources')) {
                data = {
                    overview: {
                        totalFiles: 1,
                        corpusSizeBytes: 1024,
                        dateCoverage: { from: null, to: null },
                        totalSessions: 2,
                        lastImportedAt: '2026-12-21T10:00:00Z',
                    },
                    agents: [],
                    roots: [],
                };
            } else if (path.endsWith('/history/sessions')) {
                data = {
                    total: 2,
                    page: 1,
                    pageSize: 100,
                    items: [
                        {
                            id: 'sess-a',
                            source: 'claude',
                            model: 'claude-sonnet-4',
                            start: '2026-12-21T10:00:00Z',
                            durationMs: 1000,
                            messages: 2,
                            toolCalls: 1,
                            billedTokens: 100,
                            cacheReadTokens: 0,
                            freshInputTokens: 80,
                            outputTokens: 20,
                            topTool: 'Read',
                            state: 'complete',
                        },
                        {
                            id: 'sess-b',
                            source: 'claude',
                            model: 'claude-sonnet-4',
                            start: '2026-12-21T09:00:00Z',
                            durationMs: 1000,
                            messages: 2,
                            toolCalls: 1,
                            billedTokens: 100,
                            cacheReadTokens: 0,
                            freshInputTokens: 80,
                            outputTokens: 20,
                            topTool: 'Read',
                            state: 'complete',
                        },
                    ],
                };
            } else if (path.endsWith('/history/timeline')) {
                data = {
                    mode: 'session',
                    truncated: false,
                    scope: {
                        sessionId: 'sess-a',
                        source: 'claude',
                        model: 'claude-sonnet-4',
                        start: '2026-12-21T10:00:00Z',
                        end: '2026-12-21T10:01:00Z',
                        durationMs: 1000,
                        tokens: {
                            billedTokens: 100,
                            cacheSavedTokens: 0,
                            cacheReadTokens: 0,
                            freshInputTokens: 80,
                            outputTokens: 20,
                        },
                        messageCount: 1,
                        toolCallCount: 0,
                        sessionCount: 1,
                    },
                    blocks: [],
                };
            }
            return new Response(JSON.stringify({ ok: true, data }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }) as typeof fetch);

        const view = render(createElement(HistoryShell));
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });

        const countPath = (suffix: string) => calls.filter((p) => p.endsWith(suffix)).length;
        expect(countPath('/history/summary')).toBe(1);
        expect(countPath('/history/insights')).toBe(1);

        // Change bucket interval: summary refetches, insights does NOT.
        const btn5m = [...view.container.querySelectorAll('fieldset button')].find(
            (b) => b.textContent?.trim() === '5m',
        ) as HTMLButtonElement | undefined;
        expect(btn5m).toBeDefined();
        await act(async () => {
            fireEvent.click(btn5m as HTMLButtonElement);
            await new Promise((r) => setTimeout(r, 20));
        });

        expect(countPath('/history/summary')).toBe(2);
        expect(countPath('/history/insights')).toBe(1);

        // Switch to Timeline tab: roster loads once, auto-selecting sess-a does NOT trigger a 2nd roster fetch.
        const timelineTab = view.container.querySelector('#history-timeline') as HTMLButtonElement | null;
        expect(timelineTab).not.toBeNull();
        await act(async () => {
            fireEvent.click(timelineTab as HTMLButtonElement);
            await new Promise((r) => setTimeout(r, 20));
        });
        expect(countPath('/history/sessions')).toBe(1);

        // Selecting a different session in the dropdown must NOT refetch the roster.
        const select = view.getByTestId('timeline-session-select') as HTMLSelectElement;
        await act(async () => {
            fireEvent.change(select, { target: { value: JSON.stringify(['claude', 'sess-b']) } });
            await new Promise((r) => setTimeout(r, 20));
        });
        expect(countPath('/history/sessions')).toBe(1);
        expect(countPath('/history/timeline')).toBeGreaterThanOrEqual(2);
    });
});
