import { describe, expect, test } from 'bun:test';
import {
    type ObservabilitySummaryResponse,
    type OperationalA2aSummary,
    type OperationalWorkflowSummary,
    observabilitySummaryResponseSchema,
    operationalA2aSummarySchema,
    operationalMcpSummarySchema,
    operationalWorkflowSummarySchema,
    type QueueJobListResponse,
    queueJobListResponseSchema,
    type SchedulerSchedulesResponse,
    schedulerSchedulesResponseSchema,
} from '../src';

describe('observability contracts', () => {
    test('observabilitySummaryResponseSchema validates complete payload', () => {
        const fixture: ObservabilitySummaryResponse = {
            window: {
                since: '2026-09-06T12:00:00.000Z',
                until: '2026-09-06T16:00:00.000Z',
                range: '4h',
            },
            kpis: {
                totalEvents: 42,
                activeJobs: 1,
                completedJobs: 10,
                failedJobs: 2,
                successRatePct: 83,
                errorEventCount: 3,
                warningEventCount: 5,
            },
            eventVolumeBuckets: [
                {
                    timestamp: '2026-09-06T12:00:00.000Z',
                    total: 5,
                    byPrefix: { task: 3, queue: 2 },
                    bySeverity: { info: 4, warning: 1, error: 0, unknown: 0 },
                },
            ],
            decisionVolumeBuckets: [
                {
                    timestamp: '2026-09-06T12:00:00.000Z',
                    total: 2,
                    byDecision: { 'publish.pr': 2 },
                    byOutcome: { accepted: 2, fallback: 0, rejected: 0 },
                },
            ],
            topEventTypes: [
                {
                    name: 'task.created',
                    prefix: 'task',
                    count: 3,
                    latestAt: '2026-09-06T12:30:00.000Z',
                    avgDurationMs: 1500,
                    failureCount: 1,
                },
                {
                    name: 'system.startup',
                    prefix: 'system',
                    count: 1,
                    latestAt: '2026-09-06T12:01:00.000Z',
                    avgDurationMs: null,
                    failureCount: 0,
                },
            ],
            recentErrors: [
                {
                    id: 'err-1',
                    source: 'event',
                    name: 'task.failed',
                    occurredAt: '2026-09-06T12:45:00.000Z',
                    message: 'Precheck failed',
                    refId: '0789',
                },
                {
                    id: 'err-2',
                    source: 'job',
                    name: 'smoke.tick',
                    occurredAt: '2026-09-06T12:50:00.000Z',
                    message: 'Worker timed out',
                },
            ],
        };

        const parsed = observabilitySummaryResponseSchema.parse(fixture);
        expect(parsed).toEqual(fixture);
        expect(parsed.outcomes).toBeUndefined();
    });

    test('observabilitySummaryResponseSchema accepts an optional outcomes block', () => {
        const parsed = observabilitySummaryResponseSchema.parse({
            window: { since: '2026-08-20T00:00:00.000Z', until: '2026-08-20T04:00:00.000Z', range: '4h' },
            kpis: {
                totalEvents: 0,
                activeJobs: 0,
                completedJobs: 0,
                failedJobs: 0,
                successRatePct: 0,
                errorEventCount: 0,
                warningEventCount: 0,
            },
            eventVolumeBuckets: [],
            decisionVolumeBuckets: [],
            topEventTypes: [],
            recentErrors: [],
            outcomes: {
                verified: {
                    taskDenominator: 1,
                    verifiedResults: 1,
                    correctionCount: 0,
                    retryExhaustedCount: 0,
                    timeToVerified: { count: 1, meanMs: 1000, maxMs: 1000 },
                    excludedReasons: {
                        notDone: 0,
                        forcedDone: 0,
                        missingVerdict: 0,
                        syntheticVerdict: 0,
                        verdictNotPass: 0,
                        proofAbsent: 0,
                        certifyingRunFailed: 0,
                    },
                },
                measuredUsd: 0.25,
                tokens: 140,
                terminalRuns: 1,
                mappedRuns: 1,
                historyRows: 1,
                usdRows: 1,
                unknownUsdRows: 0,
                unknownCostRunCount: 0,
                terminalReasonMix: { done: 1 },
                gateDurationMs: null,
                gateSampleCount: 0,
                evidence: [{ runId: 'run-1', wbs: '1308', measuredUsd: 0.25, unknownUsdRows: 0 }],
                evidenceTruncated: false,
            },
        });
        expect(parsed.outcomes?.measuredUsd).toBe(0.25);
        expect(parsed.outcomes?.verified?.verifiedResults).toBe(1);
    });

    test('operationalMcpSummarySchema validates dense buckets, tool rows and retention', () => {
        const fixture = {
            window: {
                since: '2026-11-17T10:00:00.000Z',
                until: '2026-11-17T10:05:00.000Z',
                bucketMs: 60000,
            },
            totals: {
                success: 3,
                failed: 1,
                refused: 1,
                total: 5,
                avgDurationMs: 12.5,
                p95DurationMs: 30,
                durationUnmeasured: 1,
            },
            buckets: [
                {
                    timestamp: '2026-11-17T10:00:00.000Z',
                    success: 2,
                    failed: 0,
                    refused: 1,
                    total: 3,
                    byTool: { sp_task_show: 2, sp_task_update: 1 },
                },
                {
                    timestamp: '2026-11-17T10:01:00.000Z',
                    success: 0,
                    failed: 0,
                    refused: 0,
                    total: 0,
                    byTool: {} as Record<string, number>,
                },
            ],
            tools: [
                {
                    tool: 'sp_task_show',
                    success: 2,
                    failed: 1,
                    refused: 0,
                    total: 3,
                    avgDurationMs: 10,
                    p95DurationMs: 20,
                    durationUnmeasured: 0,
                    lastCalledAt: '2026-11-17T10:03:00.000Z',
                },
                {
                    tool: 'sp_task_update',
                    success: 0,
                    failed: 0,
                    refused: 1,
                    total: 1,
                    avgDurationMs: null,
                    p95DurationMs: null,
                    durationUnmeasured: 1,
                    lastCalledAt: null,
                },
            ],
            recordedSince: '2026-11-01T00:00:00.000Z',
            unattributedFailures: [],
            retention: {
                label: 'Retention: counts reflect retained system_events ledger rows only',
                notes: ['Rows without a measured duration are excluded from latency.'],
            },
        };
        const parsed = operationalMcpSummarySchema.parse(fixture);
        expect(parsed).toEqual(fixture);
        expect(parsed.totals.avgDurationMs).toBe(12.5);
        expect(parsed.tools[1]?.p95DurationMs).toBeNull();
    });

    test('operationalA2aSummarySchema validates directional buckets, rows, legacy coverage and retention', () => {
        const counts = { success: 0, failed: 0, refused: 0, cancelled: 0, unknown: 0, total: 0 };
        const fixture: OperationalA2aSummary = {
            window: {
                since: '2026-11-17T10:00:00.000Z',
                until: '2026-11-17T10:05:00.000Z',
                bucketMs: 60000,
            },
            totals: {
                inbound: {
                    success: 2,
                    failed: 1,
                    refused: 1,
                    cancelled: 0,
                    unknown: 0,
                    total: 4,
                    avgDurationMs: 12.5,
                    p95DurationMs: 30,
                    durationUnmeasured: 1,
                },
                outbound: {
                    ...counts,
                    total: 0,
                    avgDurationMs: null,
                    p95DurationMs: null,
                    durationUnmeasured: 0,
                },
            },
            buckets: [
                {
                    timestamp: '2026-11-17T10:00:00.000Z',
                    inbound: { ...counts, success: 2, total: 2 },
                    outbound: counts,
                    byOperation: { 'inbound/send': 2 },
                },
            ],
            rows: [
                {
                    direction: 'inbound',
                    operation: 'send',
                    outcome: 'success',
                    member: 'proj-coder',
                    reason: null,
                    total: 2,
                    avgDurationMs: 12.5,
                    p95DurationMs: 30,
                    durationUnmeasured: 0,
                    lastRecordedAt: '2026-11-17T10:03:00.000Z',
                },
                {
                    direction: 'outbound',
                    operation: 'subscribe',
                    outcome: 'cancelled',
                    member: null,
                    reason: null,
                    total: 1,
                    avgDurationMs: null,
                    p95DurationMs: null,
                    durationUnmeasured: 1,
                    lastRecordedAt: null,
                },
            ],
            legacy: { messageReceived: 2, taskCancelled: 1 },
            coverage: {
                label: 'Coverage: A2A request counts cover directional a2a.request.completed telemetry only',
                notes: ['Legacy a2a.message.received and a2a.task.cancelled rows are partial coverage.'],
            },
            inbox: { queued: 1, claimed: 0, delivered: 4, failed: 2, total: 7 },
            recordedSince: '2026-11-01T00:00:00.000Z',
            retention: {
                label: 'Retention: counts reflect retained system_events ledger rows only',
                notes: ['Rows without a measured duration are excluded from latency.'],
            },
        };
        const parsed = operationalA2aSummarySchema.parse(fixture);
        expect(parsed).toEqual(fixture);
        expect(parsed.rows[1]?.p95DurationMs).toBeNull();
        expect(parsed.legacy.taskCancelled).toBe(1);
    });

    test('operationalWorkflowSummarySchema validates outcome totals, dense buckets, workflow rows and recent runs', () => {
        const fixture: OperationalWorkflowSummary = {
            window: {
                since: '2026-11-17T10:00:00.000Z',
                until: '2026-11-17T10:05:00.000Z',
                bucketMs: 60000,
            },
            totals: {
                done: 4,
                failed: 2,
                cancelled: 1,
                nonterminal: 3,
                total: 10,
                nonterminalStates: { running: 1, paused: 1, interrupted: 1, pending: 0, unknown: 0 },
                avgDurationMs: 1250.5,
                p95DurationMs: 4000,
                durationUnmeasured: 3,
            },
            buckets: [
                {
                    timestamp: '2026-11-17T10:00:00.000Z',
                    done: 3,
                    failed: 1,
                    cancelled: 0,
                    nonterminal: 1,
                    total: 5,
                    byWorkflow: { 'task-pipeline': 5 },
                },
                {
                    timestamp: '2026-11-17T10:01:00.000Z',
                    done: 0,
                    failed: 0,
                    cancelled: 0,
                    nonterminal: 0,
                    total: 0,
                    byWorkflow: {},
                },
            ],
            workflows: [
                {
                    workflowName: 'task-pipeline',
                    done: 3,
                    failed: 1,
                    cancelled: 0,
                    nonterminal: 1,
                    total: 5,
                    avgDurationMs: 1250.5,
                    p95DurationMs: 4000,
                    durationUnmeasured: 1,
                    lastStartedAt: '2026-11-17T10:03:00.000Z',
                },
                {
                    workflowName: 'unknown',
                    done: 0,
                    failed: 0,
                    cancelled: 0,
                    nonterminal: 2,
                    total: 2,
                    avgDurationMs: null,
                    p95DurationMs: null,
                    durationUnmeasured: 2,
                    lastStartedAt: null,
                },
            ],
            recentRuns: [
                {
                    id: 'run-1',
                    workflowName: 'task-pipeline',
                    status: 'done',
                    outcome: 'success',
                    startedAt: '2026-11-17T10:03:00.000Z',
                    completedAt: '2026-11-17T10:03:02.000Z',
                    durationMs: 2000,
                    relatedTo: 'task:1669',
                },
                {
                    id: 'run-2',
                    workflowName: 'unknown',
                    status: 'paused',
                    outcome: 'nonterminal',
                    startedAt: '2026-11-17T10:04:00.000Z',
                    completedAt: null,
                    durationMs: null,
                    relatedTo: null,
                },
                {
                    id: 'run-3',
                    workflowName: 'unknown',
                    status: 'mystery',
                    outcome: 'unknown',
                    startedAt: '2026-11-17T10:04:30.000Z',
                    completedAt: null,
                    durationMs: null,
                    relatedTo: null,
                },
            ],
            coverage: {
                label: 'Coverage: workflow volume counts come from durable runs rows (one per run id, current status)',
                notes: ['Workflow lifecycle events are not counted as run volume.'],
            },
            recordedSince: '2026-11-01T00:00:00.000Z',
            retention: {
                label: 'Retention: counts reflect durable runs rows retained in the local project database',
                notes: ['Duration is completed_at minus started_at only for terminal rows.'],
            },
        };
        const parsed = operationalWorkflowSummarySchema.parse(fixture);
        expect(parsed).toEqual(fixture);
        expect(parsed.totals.avgDurationMs).toBe(1250.5);
        expect(parsed.workflows[1]?.p95DurationMs).toBeNull();
        expect(parsed.recentRuns[1]?.durationMs).toBeNull();

        expect(() =>
            operationalWorkflowSummarySchema.parse({
                ...fixture,
                recentRuns: [{ ...fixture.recentRuns[0], outcome: 'bogus' }],
            }),
        ).toThrow();
    });

    test('queueJobListResponseSchema validates null timing and payload handling', () => {
        const fixture: QueueJobListResponse = {
            jobs: [
                {
                    id: 'job-1',
                    type: 'smoke.tick',
                    status: 'pending',
                    attempts: 0,
                    maxRetries: 3,
                    queuedAt: '2026-09-06T12:00:00.000Z',
                    startedAt: null,
                    endedAt: null,
                    durationMs: null,
                    lastError: null,
                    payload: null,
                },
                {
                    id: 'job-2',
                    type: 'system.events.prune',
                    status: 'completed',
                    attempts: 1,
                    maxRetries: 1,
                    queuedAt: '2026-09-06T12:00:00.000Z',
                    startedAt: '2026-09-06T12:00:01.000Z',
                    endedAt: '2026-09-06T12:00:05.000Z',
                    durationMs: 4000,
                    lastError: null,
                    payload: { source: 'scheduler' },
                },
            ],
            total: 2,
            hasMore: false,
            countsByStatus: {
                all: 2,
                pending: 1,
                processing: 0,
                completed: 1,
                failed: 0,
            },
        };

        const parsed = queueJobListResponseSchema.parse(fixture);
        expect(parsed.jobs[0]?.startedAt).toBeNull();
        expect(parsed.jobs[0]?.durationMs).toBeNull();
        expect(parsed.jobs[1]?.durationMs).toBe(4000);
    });

    test('schedulerSchedulesResponseSchema validates builtin and cron entries', () => {
        const fixture: SchedulerSchedulesResponse = {
            schedules: [
                {
                    name: 'system.events.prune',
                    cron: '300000',
                    cadence: 'every 5 minutes',
                    nextFireAt: '2026-09-06T12:05:00.000Z',
                    lastFiredAt: '2026-09-06T12:00:00.000Z',
                    lastStatus: 'completed',
                    source: 'builtin',
                    enabled: true,
                },
                {
                    name: 'daily-report',
                    cron: '0 0 * * *',
                    cadence: '0 0 * * *',
                    nextFireAt: null,
                    lastFiredAt: null,
                    lastStatus: 'none',
                    source: 'config',
                    enabled: false,
                },
            ],
        };

        const parsed = schedulerSchedulesResponseSchema.parse(fixture);
        expect(parsed.schedules[0]?.source).toBe('builtin');
        expect(parsed.schedules[1]?.nextFireAt).toBeNull();
        expect(parsed.schedules[1]?.lastStatus).toBe('none');
    });
});
