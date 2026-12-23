import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { QueueJobListResponse, QueueJobRow, SchedulerScheduleRow } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import JobDetailDrawer from '../../../src/modules/observability/JobDetailDrawer';
import JobsTab, {
    computeExcludedSchedules,
    defaultSelectedSchedules,
    filterJobsBySchedules,
    formatDurationMs,
    resolveJobCommand,
    resolveJobName,
} from '../../../src/modules/observability/JobsTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

const SCHEDULES: SchedulerScheduleRow[] = [
    {
        name: 'system-events-prune',
        cron: '300000',
        cadence: 'every 5 minutes',
        nextFireAt: '2026-11-25T10:50:00.000Z',
        lastFiredAt: '2026-11-25T10:45:00.000Z',
        lastStatus: 'completed',
        source: 'builtin',
        enabled: true,
    },
    {
        name: 'smoke',
        cron: '600000',
        cadence: 'every 10 minutes',
        nextFireAt: '2026-11-25T10:52:00.000Z',
        lastFiredAt: '2026-11-25T10:42:00.000Z',
        lastStatus: 'completed',
        source: 'builtin',
        enabled: true,
    },
    {
        name: 'observation-refresh',
        cron: '2 17 * * *',
        cadence: '2 17 * * *',
        nextFireAt: null,
        lastFiredAt: null,
        lastStatus: 'none',
        source: 'builtin',
        enabled: true,
    },
    {
        name: 'history-refresh',
        cron: '*/20 7-23 * * *',
        cadence: '*/20 7-23 * * *',
        nextFireAt: null,
        lastFiredAt: '2026-11-25T10:30:00.000Z',
        lastStatus: 'completed',
        source: 'config',
        enabled: true,
    },
    {
        name: 'database-daily-maintenance',
        cron: '32 4 * * *',
        cadence: '32 4 * * *',
        nextFireAt: null,
        lastFiredAt: '2026-11-25T04:32:00.000Z',
        lastStatus: 'completed',
        source: 'config',
        enabled: true,
    },
];

const ALL_JOBS: QueueJobRow[] = [
    {
        id: 'job-prune-1',
        type: 'system-events-prune',
        status: 'completed',
        attempts: 1,
        maxRetries: 1,
        queuedAt: '2026-11-25T10:45:00.000Z',
        startedAt: null,
        endedAt: '2026-11-25T10:45:01.000Z',
        durationMs: 100,
        lastError: null,
        payload: { source: 'scheduler' },
    },
    {
        id: 'job-smoke-1',
        type: 'smoke',
        status: 'completed',
        attempts: 1,
        maxRetries: 1,
        queuedAt: '2026-11-25T10:42:00.000Z',
        startedAt: null,
        endedAt: '2026-11-25T10:42:01.000Z',
        durationMs: 10,
        lastError: null,
        payload: { source: 'scheduler' },
    },
    {
        id: 'job-history-1',
        type: 'scheduler.custom',
        status: 'completed',
        attempts: 1,
        maxRetries: 1,
        queuedAt: '2026-11-25T10:30:00.000Z',
        startedAt: '2026-11-25T10:30:00.000Z',
        endedAt: '2026-11-25T10:30:01.000Z',
        durationMs: 100,
        lastError: null,
        payload: { name: 'history-refresh', command: 'spur history import' },
    },
    {
        id: 'job-adhoc-1',
        type: 'task-action',
        status: 'completed',
        attempts: 1,
        maxRetries: 1,
        queuedAt: '2026-11-25T10:25:00.000Z',
        startedAt: '2026-11-25T10:25:00.000Z',
        endedAt: '2026-11-25T10:25:02.000Z',
        durationMs: 2000,
        lastError: null,
        payload: { wbs: '1234' },
    },
];

function buildJobsResponse(jobsSource: QueueJobRow[], url: URL, overrideHasMore?: boolean): QueueJobListResponse {
    const excludeTypes = new Set(url.searchParams.getAll('excludeType'));
    const excludeCustomNames = new Set(url.searchParams.getAll('excludeCustomName'));
    const filtered = jobsSource.filter((job) => {
        if (excludeTypes.has(job.type)) return false;
        if (
            job.type === 'scheduler.custom' &&
            job.payload &&
            typeof job.payload.name === 'string' &&
            excludeCustomNames.has(job.payload.name)
        ) {
            return false;
        }
        return true;
    });
    const status = url.searchParams.get('status');
    const byStatus = status ? filtered.filter((j) => j.status === status) : filtered;
    const countsByStatus = {
        all: filtered.length,
        pending: filtered.filter((j) => j.status === 'pending').length,
        processing: filtered.filter((j) => j.status === 'processing').length,
        completed: filtered.filter((j) => j.status === 'completed').length,
        failed: filtered.filter((j) => j.status === 'failed').length,
    };
    return {
        jobs: byStatus,
        total: byStatus.length,
        hasMore: overrideHasMore ?? false,
        countsByStatus,
    };
}

function createMockFetch(options: {
    schedules?: SchedulerScheduleRow[];
    schedulesStatus?: number;
    toggleStatus?: number;
    jobs?: QueueJobRow[];
    hasMoreForFirstPage?: boolean;
    ignoreServerExclusions?: boolean;
}) {
    const requests: string[] = [];
    const toggles: unknown[] = [];
    const schedules = options.schedules ?? SCHEDULES;
    const jobs = options.jobs ?? ALL_JOBS;

    const mockFetch: typeof fetch = Object.assign(
        async (input: string | URL | Request) => {
            const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            requests.push(rawUrl);
            const url = new URL(rawUrl, 'http://localhost');

            if (url.pathname.endsWith('/jobs/schedules/enabled')) {
                toggles.push(await (input as Request).clone().json());
                if (options.toggleStatus) {
                    return new Response(JSON.stringify({ error: 'config is locked' }), {
                        status: options.toggleStatus,
                        headers: { 'content-type': 'application/json' },
                    });
                }
                const body = toggles[toggles.length - 1] as { name: string; enabled: boolean };
                return new Response(JSON.stringify({ ...body, status: 'updated' }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            }

            if (url.pathname.endsWith('/jobs/schedules')) {
                if (options.schedulesStatus && options.schedulesStatus >= 400) {
                    return new Response('boom', { status: options.schedulesStatus });
                }
                return new Response(JSON.stringify({ schedules }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            }

            if (url.pathname.endsWith('/jobs')) {
                const offset = Number(url.searchParams.get('offset') ?? '0');
                const template = ALL_JOBS[3];
                const pageJobs =
                    offset > 0 && template
                        ? [
                              {
                                  ...template,
                                  id: `job-page-${offset}`,
                              },
                          ]
                        : jobs;
                const effectiveUrl = options.ignoreServerExclusions ? new URL('http://localhost/api/jobs') : url;
                const body = buildJobsResponse(pageJobs, effectiveUrl, options.hasMoreForFirstPage && offset === 0);
                return new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            }

            return new Response('not found', { status: 404 });
        },
        { preconnect: () => {} },
    );

    return { mockFetch, requests, toggles };
}

describe('JobsTab schedule filter helpers', () => {
    test('defaultSelectedSchedules unchecks builtin and checks config schedules', () => {
        const selected = defaultSelectedSchedules(SCHEDULES);
        expect(selected.has('system-events-prune')).toBe(false);
        expect(selected.has('smoke')).toBe(false);
        expect(selected.has('observation-refresh')).toBe(false);
        expect(selected.has('history-refresh')).toBe(true);
        expect(selected.has('database-daily-maintenance')).toBe(true);
    });

    test('computeExcludedSchedules maps unchecked builtin to excludeTypes and config to excludeCustomNames', () => {
        const selected = new Set(['smoke', 'database-daily-maintenance']);
        const excluded = computeExcludedSchedules(SCHEDULES, selected);
        expect(excluded.excludeTypes).toEqual(['observation-refresh', 'system-events-prune']);
        expect(excluded.excludeCustomNames).toEqual(['history-refresh']);
        expect(computeExcludedSchedules(null, selected)).toEqual({
            excludeTypes: [],
            excludeCustomNames: [],
        });
    });

    test('formatDurationMs formats numeric values in milliseconds with 3 decimals and grouping, and non-finite values as em dash', () => {
        expect(formatDurationMs(720.3193330168724)).toBe('720.319');
        expect(formatDurationMs(0.019791990518569946)).toBe('0.020');
        expect(formatDurationMs(1300)).toBe('1,300.000');
        expect(formatDurationMs(182098.798)).toBe('182,098.798');
        expect(formatDurationMs(0)).toBe('0.000');
        expect(formatDurationMs(null)).toBe('—');
        expect(formatDurationMs(undefined)).toBe('—');
        expect(formatDurationMs(Number.NaN)).toBe('—');
        expect(formatDurationMs(Number.POSITIVE_INFINITY)).toBe('—');
    });

    test('resolveJobName and resolveJobCommand derive clear labels and commands from job payloads', () => {
        const customJob = ALL_JOBS[2];
        const pruneJob = ALL_JOBS[0];
        if (!customJob || !pruneJob) throw new Error('missing fixture');

        expect(resolveJobName(customJob)).toBe('history-refresh');
        expect(resolveJobName({ ...customJob, payload: null })).toBe('scheduler.custom');
        expect(resolveJobName({ ...customJob, payload: { name: '   ' } })).toBe('scheduler.custom');

        expect(resolveJobName({ ...customJob, type: 'task-action', payload: { wbs: '1234', action: 'run' } })).toBe(
            'task:1234 · run',
        );
        expect(resolveJobName({ ...customJob, type: 'task-action', payload: { wbs: '1234' } })).toBe('task:1234');
        expect(resolveJobName({ ...customJob, type: 'task-action', payload: { action: 'run' } })).toBe(
            'task-action · run',
        );
        expect(resolveJobName({ ...customJob, type: 'task-action', payload: {} })).toBe('task-action');

        expect(
            resolveJobName({ ...customJob, type: 'feature-action', payload: { featureId: 'A1', action: 'check' } }),
        ).toBe('feature:A1 · check');
        expect(resolveJobName({ ...customJob, type: 'feature-action', payload: { featureId: 'A1' } })).toBe(
            'feature:A1',
        );
        expect(resolveJobName({ ...customJob, type: 'feature-action', payload: { action: 'check' } })).toBe(
            'feature-action · check',
        );
        expect(resolveJobName({ ...customJob, type: 'feature-action', payload: {} })).toBe('feature-action');

        expect(resolveJobName(pruneJob)).toBe('system-events-prune');

        expect(resolveJobCommand(customJob)).toBe('spur history import');
        expect(resolveJobCommand({ ...customJob, payload: { command: '  echo ok  ' } })).toBe('echo ok');
        expect(resolveJobCommand(pruneJob)).toBe('source: scheduler');
        expect(resolveJobCommand({ ...customJob, payload: { command: '  ', source: '' } })).toBeNull();
        expect(resolveJobCommand({ ...customJob, payload: null })).toBeNull();
    });

    test('filterJobsBySchedules filters matching builtin and scheduler.custom rows while keeping ad-hoc and payloadless rows', () => {
        const customTemplate = ALL_JOBS[2];
        if (!customTemplate) throw new Error('missing fixture');
        const customWithoutName: QueueJobRow = {
            ...customTemplate,
            id: 'job-custom-noname',
            payload: null,
        };
        const filtered = filterJobsBySchedules([...ALL_JOBS, customWithoutName], {
            excludeTypes: ['system-events-prune', 'smoke'],
            excludeCustomNames: ['history-refresh'],
        });
        expect(filtered.map((j) => j.id)).toEqual(['job-adhoc-1', 'job-custom-noname']);
    });
});

describe('JobsTab Active Schedules filter integration', () => {
    test('unchecks builtin schedules by default, checks config schedules, and excludes builtin jobs on initial fetch', async () => {
        const { mockFetch, requests } = createMockFetch({});
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);

        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-history-1')).not.toBeNull();
        });

        // No unfiltered /jobs request should have fired before schedules settled
        const jobRequests = requests.filter((u) => new URL(u, 'http://localhost').pathname.endsWith('/jobs'));
        expect(jobRequests).toHaveLength(1);
        const firstUrl = new URL(jobRequests[0] ?? '', 'http://localhost');
        expect(firstUrl.searchParams.getAll('excludeType').sort()).toEqual([
            'observation-refresh',
            'smoke',
            'system-events-prune',
        ]);
        expect(firstUrl.searchParams.getAll('excludeCustomName')).toEqual([]);

        // Builtin checkboxes are unchecked; config checkboxes are checked
        for (const name of ['system-events-prune', 'smoke', 'observation-refresh']) {
            const card = view.getByTestId(`schedule-item-${name}`);
            expect(card.getAttribute('data-checked')).toBe('false');
            const checkbox = view.getByTestId(`schedule-filter-${name}`) as HTMLInputElement;
            expect(checkbox.checked).toBe(false);
        }
        for (const name of ['history-refresh', 'database-daily-maintenance']) {
            const card = view.getByTestId(`schedule-item-${name}`);
            expect(card.getAttribute('data-checked')).toBe('true');
            const checkbox = view.getByTestId(`schedule-filter-${name}`) as HTMLInputElement;
            expect(checkbox.checked).toBe(true);
        }

        // Builtin jobs are omitted from Queue Jobs while config + ad-hoc jobs appear
        expect(view.queryByTestId('job-row-job-prune-1')).toBeNull();
        expect(view.queryByTestId('job-row-job-smoke-1')).toBeNull();
        expect(view.queryByTestId('job-row-job-history-1')).not.toBeNull();
        expect(view.queryByTestId('job-row-job-adhoc-1')).not.toBeNull();
    });

    test('checking a builtin schedule and unchecking a config schedule reflects in Queue Jobs', async () => {
        const { mockFetch, requests } = createMockFetch({});
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-history-1')).not.toBeNull();
        });

        // Check `smoke`
        fireEvent.click(view.getByTestId('schedule-filter-smoke'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-smoke-1')).not.toBeNull();
        });
        expect((view.getByTestId('schedule-filter-smoke') as HTMLInputElement).checked).toBe(true);
        expect(view.getByTestId('schedule-item-smoke').getAttribute('data-checked')).toBe('true');

        // Uncheck `history-refresh`
        fireEvent.click(view.getByTestId('schedule-filter-history-refresh'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-history-1') === null).toBe(true);
        });
        expect((view.getByTestId('schedule-filter-history-refresh') as HTMLInputElement).checked).toBe(false);

        const jobRequests = requests.filter((u) => new URL(u, 'http://localhost').pathname.endsWith('/jobs'));
        const latestUrl = new URL(jobRequests[jobRequests.length - 1] ?? '', 'http://localhost');
        expect(latestUrl.searchParams.getAll('excludeType').sort()).toEqual([
            'observation-refresh',
            'system-events-prune',
        ]);
        expect(latestUrl.searchParams.getAll('excludeCustomName')).toEqual(['history-refresh']);
    });

    test('the config switch saves the job flag without touching the Queue Jobs filter', async () => {
        const { mockFetch, toggles } = createMockFetch({});
        setFetchForTesting(mockFetch);
        const view = render(<JobsTab timeRange="4h" />);
        const toggle = (await waitFor(() => view.getByTestId('schedule-enabled-history-refresh'))) as HTMLInputElement;
        expect(toggle.checked).toBe(true);

        fireEvent.click(toggle);
        await waitFor(() => {
            expect((view.getByTestId('schedule-enabled-history-refresh') as HTMLInputElement).checked).toBe(false);
        });
        expect(toggles).toEqual([{ name: 'history-refresh', enabled: false }]);
        expect((view.getByTestId('schedule-filter-history-refresh') as HTMLInputElement).checked).toBe(true);
        expect(view.getByTestId('schedule-item-history-refresh').textContent).toContain('disabled');
        // Builtin jobs have no config entry to edit, so they offer no switch.
        expect(view.queryByTestId('schedule-enabled-smoke')).toBeNull();
    });

    test('a failed save keeps the switch where it was and shows the reason', async () => {
        const { mockFetch } = createMockFetch({ toggleStatus: 409 });
        setFetchForTesting(mockFetch);
        const view = render(<JobsTab timeRange="4h" />);
        fireEvent.click(await waitFor(() => view.getByTestId('schedule-enabled-history-refresh')));
        await waitFor(() => {
            expect(view.getByTestId('schedule-toggle-error').textContent).toContain('409');
        });
        expect((view.getByTestId('schedule-enabled-history-refresh') as HTMLInputElement).checked).toBe(true);
    });

    test('external jobs are a section of this tab', async () => {
        const { mockFetch } = createMockFetch({});
        setFetchForTesting(mockFetch);
        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.getByTestId('external-jobs-section').textContent).toContain('External Jobs');
        });
    });

    test('toggling a schedule resets pagination offset to 0', async () => {
        const { mockFetch, requests } = createMockFetch({ hasMoreForFirstPage: true });
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('jobs-load-more-btn')).not.toBeNull();
        });

        fireEvent.click(view.getByTestId('jobs-load-more-btn'));
        await waitFor(() => {
            const jobRequests = requests.filter((u) => new URL(u, 'http://localhost').pathname.endsWith('/jobs'));
            const lastReq = jobRequests[jobRequests.length - 1] ?? '';
            expect(new URL(lastReq, 'http://localhost').searchParams.get('offset')).toBe('100');
        });

        fireEvent.click(view.getByTestId('schedule-filter-smoke'));
        await waitFor(() => {
            const jobRequests = requests.filter((u) => new URL(u, 'http://localhost').pathname.endsWith('/jobs'));
            const latest = new URL(jobRequests[jobRequests.length - 1] ?? '', 'http://localhost');
            expect(latest.searchParams.getAll('excludeType')).not.toContain('smoke');
            expect(latest.searchParams.get('offset')).toBe('0');
        });
    });

    test('Select all and Defaults buttons update schedule selection and Queue Jobs', async () => {
        const { mockFetch } = createMockFetch({});
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('schedules-select-all')).not.toBeNull();
        });

        fireEvent.click(view.getByTestId('schedules-select-all'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-prune-1')).not.toBeNull();
            expect(view.queryByTestId('job-row-job-smoke-1')).not.toBeNull();
        });

        fireEvent.click(view.getByTestId('schedules-reset-defaults'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-prune-1') === null).toBe(true);
            expect(view.queryByTestId('job-row-job-smoke-1') === null).toBe(true);
        });
    });

    test('shows filter-aware empty message when schedule filters exclude all jobs', async () => {
        const onlyBuiltinJobs = ALL_JOBS.filter((j) => j.type === 'system-events-prune' || j.type === 'smoke');
        const { mockFetch } = createMockFetch({ jobs: onlyBuiltinJobs });
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('jobs-empty-state')).not.toBeNull();
        });
        expect(view.getByTestId('jobs-empty-state').textContent).toContain('schedule filters');
    });

    test('degrades gracefully and loads unfiltered jobs when /api/jobs/schedules fails', async () => {
        const { mockFetch } = createMockFetch({ schedulesStatus: 500 });
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('schedules-error')).not.toBeNull();
            expect(view.queryByTestId('job-row-job-prune-1')).not.toBeNull();
        });
    });

    test('filters Queue Jobs client-side even when /api/jobs returns unfiltered rows', async () => {
        const { mockFetch } = createMockFetch({ ignoreServerExclusions: true });
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-history-1')).not.toBeNull();
        });

        expect(view.queryByTestId('job-row-job-prune-1') === null).toBe(true);
        expect(view.queryByTestId('job-row-job-smoke-1') === null).toBe(true);
        expect(view.queryByTestId('job-row-job-adhoc-1')).not.toBeNull();
        expect(view.getByTestId('status-chip-all').textContent).toContain('2');
        expect(view.container.textContent).toContain('Showing 2 of 2 job(s)');

        fireEvent.click(view.getByTestId('schedule-filter-smoke'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-smoke-1')).not.toBeNull();
        });
        expect(view.getByTestId('status-chip-all').textContent).toContain('3');

        fireEvent.click(view.getByTestId('schedule-filter-history-refresh'));
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-history-1') === null).toBe(true);
        });
        expect(view.getByTestId('status-chip-all').textContent).toContain('2');
    });

    test('renders refined Queue Jobs columns, resolved job names/commands, right-aligned numbers/times, and 3-decimal Duration (ms)', async () => {
        const customTemplate = ALL_JOBS[2];
        const adhocTemplate = ALL_JOBS[3];
        if (!customTemplate || !adhocTemplate) throw new Error('missing fixture');
        const durationJobs: QueueJobRow[] = [
            {
                ...customTemplate,
                id: 'job-dur-frac',
                durationMs: 720.3193330168724,
            },
            {
                ...adhocTemplate,
                id: 'job-dur-sec',
                durationMs: 1300,
            },
            {
                ...adhocTemplate,
                id: 'job-dur-null',
                startedAt: null,
                endedAt: null,
                durationMs: null,
                payload: null,
            },
        ];
        const { mockFetch } = createMockFetch({ jobs: durationJobs });
        setFetchForTesting(mockFetch);

        const view = render(<JobsTab timeRange="4h" />);
        await waitFor(() => {
            expect(view.queryByTestId('job-row-job-dur-frac')).not.toBeNull();
        });

        const headerCells = Array.from(view.container.querySelectorAll('thead th'));
        expect(headerCells.map((th) => th.textContent)).toEqual([
            'Status',
            'Job',
            'Command',
            'Started At',
            'Ended At',
            'Duration (ms)',
            'Attempts',
            'Error',
        ]);
        for (const idx of [3, 4, 5, 6]) {
            expect(headerCells[idx]?.className).toContain('text-right');
        }

        const fracRow = view.getByTestId('job-row-job-dur-frac');
        const fracCells = Array.from(fracRow.querySelectorAll('td'));
        expect(fracCells[1]?.textContent).toBe('history-refresh');
        expect(fracCells[1]?.getAttribute('title')).toContain('scheduler.custom');
        expect(fracCells[2]?.textContent).toBe('spur history import');
        expect(fracCells[5]?.textContent).toBe('720.319');
        for (const idx of [3, 4, 5, 6]) {
            expect(fracCells[idx]?.className).toContain('text-right');
            expect(fracCells[idx]?.className).toContain('tabular-nums');
        }

        const secRow = view.getByTestId('job-row-job-dur-sec');
        const secCells = Array.from(secRow.querySelectorAll('td'));
        expect(secCells[1]?.textContent).toBe('task:1234');
        expect(secCells[5]?.textContent).toBe('1,300.000');

        const nullRow = view.getByTestId('job-row-job-dur-null');
        const nullCells = Array.from(nullRow.querySelectorAll('td'));
        expect(nullCells[2]?.textContent).toBe('—');
        expect(nullCells[3]?.textContent).toBe('—');
        expect(nullCells[4]?.textContent).toBe('—');
        expect(nullCells[5]?.textContent).toBe('—');
    });
});

describe('JobDetailDrawer lifecycle timeline deduplication', () => {
    test('does not duplicate queue.job.started when a real started event is already recorded', async () => {
        const job = ALL_JOBS[2];
        if (!job) throw new Error('missing fixture');

        setFetchForTesting(
            Object.assign(
                async () =>
                    new Response(
                        JSON.stringify({
                            events: [
                                {
                                    id: 'ev-enq',
                                    eventName: 'queue.job.enqueued',
                                    occurredAt: '2026-11-25T10:30:00.000Z',
                                    actor: null,
                                    payload: { jobId: job.id },
                                },
                                {
                                    id: 'ev-start',
                                    eventName: 'queue.job.started',
                                    occurredAt: '2026-11-25T10:30:00.100Z',
                                    actor: null,
                                    payload: { jobId: job.id },
                                },
                                {
                                    id: 'ev-comp',
                                    eventName: 'queue.job.completed',
                                    occurredAt: '2026-11-25T10:30:01.000Z',
                                    actor: null,
                                    payload: { jobId: job.id },
                                },
                            ],
                            count: 3,
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } },
                    ),
                { preconnect: () => {} },
            ),
        );

        const view = render(<JobDetailDrawer job={job} onClose={() => {}} />);
        await waitFor(() => {
            expect(view.queryByTestId('lifecycle-timeline-list')).not.toBeNull();
        });

        const text = view.getByTestId('lifecycle-timeline-list').textContent ?? '';
        const startedMatches = text.match(/queue\.job\.started/g) ?? [];
        expect(startedMatches).toHaveLength(1);
        expect(text).not.toContain('derived');
    });

    test('synthesizes derived queue.job.started when no recorded started event exists', async () => {
        const job = ALL_JOBS[2];
        if (!job) throw new Error('missing fixture');

        setFetchForTesting(
            Object.assign(
                async () =>
                    new Response(
                        JSON.stringify({
                            events: [
                                {
                                    id: 'ev-enq',
                                    eventName: 'queue.job.enqueued',
                                    occurredAt: '2026-11-25T10:30:00.000Z',
                                    actor: null,
                                    payload: { jobId: job.id },
                                },
                            ],
                            count: 1,
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } },
                    ),
                { preconnect: () => {} },
            ),
        );

        const view = render(<JobDetailDrawer job={job} onClose={() => {}} />);
        await waitFor(() => {
            expect(view.queryByTestId('lifecycle-timeline-list')).not.toBeNull();
        });

        const text = view.getByTestId('lifecycle-timeline-list').textContent ?? '';
        const startedMatches = text.match(/queue\.job\.started/g) ?? [];
        expect(startedMatches).toHaveLength(1);
        expect(text).toContain('derived');
    });
});
