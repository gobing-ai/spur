/**
 * Observability review flow in a real browser: Summary chart cards, Workflow run drawer, job switch.
 *
 * The built Board is served with its API stubbed. Drives Summary → Workflow → run drawer → Jobs →
 * switch a job off with real clicks and writes `.spur/run/e2e/observability-*.png`.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    ObservabilitySummaryResponse,
    OperationalA2aSummary,
    OperationalMcpSummary,
    OperationalWorkflowSummary,
} from '@gobing-ai/spur-contracts';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { serveBoard } from '../test-helpers/board-server';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

const reports = join(WEB_ROOT, '../../.spur/run/e2e');
const RUN_ID = 'aa9c5f7b-e080-4f70-8fbd-e7286407525d';
const stamps = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 10, 17, 10, i * 20)).toISOString());
const window = { since: stamps[0] ?? '', until: '2026-11-17T14:00:00.000Z', bucketMs: 1_200_000 };
const measured = { avgDurationMs: 1200, p95DurationMs: 4000, durationUnmeasured: 0 };
const retention = { label: 'Retention', notes: [] };
const recordedSince = '2026-11-01T00:00:00.000Z';

const summary: ObservabilitySummaryResponse = {
    window: { since: window.since, until: window.until, range: '4h' },
    kpis: {
        totalEvents: 48,
        activeJobs: 0,
        completedJobs: 3,
        failedJobs: 0,
        successRatePct: 100,
        errorEventCount: 0,
        warningEventCount: 0,
    },
    eventVolumeBuckets: stamps.map((timestamp) => ({
        timestamp,
        byPrefix: { task: 3, queue: 1 },
        bySeverity: { info: 4, warning: 0, error: 0, unknown: 0 },
        total: 4,
    })),
    decisionVolumeBuckets: stamps.map((timestamp) => ({
        timestamp,
        // Enough names that a wrapping legend would make this card taller than its neighbours.
        byDecision: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`some-long-decision-name-${i}`, 1])),
        byOutcome: { accepted: 8, fallback: 0, rejected: 3 },
        total: 11,
    })),
    topEventTypes: [],
    recentErrors: [],
};

const workflow: OperationalWorkflowSummary = {
    window,
    totals: {
        done: 36,
        failed: 12,
        cancelled: 0,
        nonterminal: 0,
        total: 48,
        nonterminalStates: { running: 0, paused: 0, interrupted: 0, pending: 0, unknown: 0 },
        ...measured,
    },
    buckets: stamps.map((timestamp) => ({
        timestamp,
        done: 3,
        failed: 1,
        cancelled: 0,
        nonterminal: 0,
        total: 4,
        byWorkflow: { 'task-pipeline': 3, 'wrapup-pipeline': 1 },
    })),
    workflows: [],
    recentRuns: [
        {
            id: RUN_ID,
            workflowName: 'task-pipeline',
            status: 'done',
            outcome: 'success',
            startedAt: window.since,
            completedAt: window.until,
            durationMs: 14_400_000,
            relatedTo: 'task:1669',
        },
    ],
    recordedSince,
    coverage: { label: 'Coverage', notes: [] },
    retention,
};

const mcp: OperationalMcpSummary = {
    window,
    totals: { success: 24, failed: 12, refused: 0, total: 36, ...measured },
    buckets: stamps.map((timestamp) => ({
        timestamp,
        success: 2,
        failed: 1,
        refused: 0,
        total: 3,
        byTool: { sp_task_show: 2, sp_task_list: 1 },
    })),
    tools: [],
    recordedSince,
    unattributedFailures: [],
    retention,
};

const counts = { success: 1, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 1 };
const a2a: OperationalA2aSummary = {
    window,
    totals: { inbound: { ...counts, ...measured }, outbound: { ...counts, ...measured } },
    buckets: stamps.map((timestamp) => ({
        timestamp,
        inbound: counts,
        outbound: counts,
        byOperation: { 'inbound/send': 1, 'outbound/send': 1 },
    })),
    rows: [],
    legacy: { messageReceived: 0, taskCancelled: 0 },
    inbox: { queued: 0, claimed: 0, delivered: 0, failed: 0, total: 0 },
    recordedSince,
    coverage: { label: 'Coverage', notes: [] },
    retention,
};

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test.skipIf(availableBrowserBinary() === undefined)(
    'Observability: equal chart cards, run drawer in place, and a job switched off from its card',
    async () => {
        const build = await buildBoardToTemp();
        let enabled = true;
        const posts: unknown[] = [];
        const server = serveBoard(build, {
            api: (request, pathname) => {
                if (pathname === '/api/observability/summary') return json(summary);
                if (pathname.startsWith('/api/observability/') && pathname.includes('workflow')) return json(workflow);
                if (pathname.startsWith('/api/observability/') && pathname.includes('mcp')) return json(mcp);
                if (pathname.startsWith('/api/observability/') && pathname.includes('a2a')) return json(a2a);
                if (pathname === '/api/jobs/schedules/enabled' && request.method === 'POST') {
                    return (request.json() as Promise<{ name: string; enabled: boolean }>).then((body) => {
                        posts.push(body);
                        enabled = body.enabled;
                        return json({ ...body, status: 'updated' });
                    });
                }
                if (pathname === '/api/jobs/schedules')
                    return json({
                        schedules: [
                            {
                                name: 'history-refresh',
                                cron: '*/20 7-23 * * *',
                                cadence: '*/20 7-23 * * *',
                                nextFireAt: window.until,
                                lastFiredAt: window.since,
                                lastStatus: 'completed',
                                source: 'config',
                                enabled,
                            },
                        ],
                    });
                if (pathname === '/api/runs/external-jobs') return json({ items: [] });
                return undefined;
            },
        });
        const browser = await launchBrowser();
        mkdirSync(reports, { recursive: true });
        try {
            const page = await browser.newPage();
            await browser.send(
                'Emulation.setDeviceMetricsOverride',
                { width: 1440, height: 2200, deviceScaleFactor: 1, mobile: false },
                page,
            );
            const evaluate = <T>(expression: string) => browser.evaluate<T>(expression, { sessionId: page });
            const waitFor = (selector: string) =>
                browser.waitFor(`Boolean(document.querySelector('${selector}'))`, {
                    sessionId: page,
                    label: selector,
                    timeoutMs: 30_000,
                });
            const shot = async (name: string) => {
                const { data } = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as {
                    data: string;
                };
                writeFileSync(join(reports, `observability-${name}.png`), Buffer.from(data, 'base64'));
            };

            await browser.navigate(`${server.origin}/board/observability`, page);
            for (const key of ['workflow', 'mcp', 'a2a']) await waitFor(`[data-testid="summary-${key}-volume-chart"]`);
            const heights = await evaluate<number[]>(
                `['stacked-event-volume-chart','stacked-decision-volume-chart','summary-workflow-volume-chart','summary-mcp-volume-chart','summary-a2a-volume-chart']
                    .map((id) => document.querySelector('[data-testid="' + id + '"]').closest('.bg-base-200').getBoundingClientRect().height)`,
            );
            expect(new Set(heights).size).toBe(1);
            expect(heights[0]).toBeGreaterThan(300);
            // The right-hand axis is the success rate; bars are named by workflow.
            const card = await evaluate<string>(
                `document.querySelector('[data-testid="summary-workflow-card"]').textContent`,
            );
            for (const text of ['task-pipeline', 'wrapup-pipeline', 'Success Rate', '100%'])
                expect(card).toContain(text);
            await shot('summary');

            await browser.click('[data-testid="summary-workflow-open-tab"]', page);
            await waitFor(`[data-testid="workflow-recent-run-trace-${RUN_ID}"]`);
            const cells = await evaluate<string[]>(
                `Array.from(document.querySelectorAll('[data-testid="workflow-recent-run-${RUN_ID}"] td'), (td) => td.textContent.trim())`,
            );
            expect(cells.slice(0, 3)).toEqual(['task-pipeline', 'aa9c5f7b-e08…', 'task 1669']);
            expect(cells[5]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
            await browser.click(`[data-testid="workflow-recent-run-trace-${RUN_ID}"]`, page);
            await waitFor('[data-testid="workflow-run-drawer"]');
            await browser.waitFor(
                `Math.abs(document.querySelector('[data-testid="workflow-run-drawer"]').getBoundingClientRect().right - innerWidth) <= 1`,
                { sessionId: page, label: 'drawer docked to the right edge' },
            );
            await shot('workflow-drawer');
            await browser.click('[data-testid="close-workflow-run-drawer"]', page);

            await browser.navigate(`${server.origin}/board/observability?tab=jobs`, page);
            const toggle = '[data-testid="schedule-enabled-history-refresh"]';
            await waitFor(toggle);
            await waitFor('[data-testid="external-jobs-section"]');
            expect(await evaluate<boolean>(`document.querySelector('${toggle}').checked`)).toBe(true);
            await browser.click(toggle, page);
            await browser.waitFor(`document.querySelector('${toggle}').checked === false`, {
                sessionId: page,
                label: 'job switched off',
            });
            expect(posts).toEqual([{ name: 'history-refresh', enabled: false }]);
            // The switch sits inside the filter card but must not flip the filter.
            expect(
                await evaluate<string | null>(
                    `document.querySelector('[data-testid="schedule-item-history-refresh"]').getAttribute('data-checked')`,
                ),
            ).toBe('true');
            await shot('jobs');
        } finally {
            await browser.close();
            server.stop();
            await removeBoardBuild(build);
        }
    },
    180_000,
);
