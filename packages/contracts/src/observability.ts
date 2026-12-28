import { z } from 'zod';

/**
 * KPI totals and rates aggregated across events and jobs schema.
 */
export const observabilitySummaryKpisSchema = z.object({
    totalEvents: z.number(),
    activeJobs: z.number(),
    completedJobs: z.number(),
    failedJobs: z.number(),
    successRatePct: z.number(),
    errorEventCount: z.number(),
    warningEventCount: z.number(),
});
/**
 * KPI totals and rates aggregated across events and jobs.
 */
export type ObservabilitySummaryKpis = z.infer<typeof observabilitySummaryKpisSchema>;

/**
 * Single time-bucketed event volume distribution schema.
 */
export const observabilityVolumeBucketSchema = z.object({
    timestamp: z.string(),
    total: z.number(),
    byPrefix: z.record(z.string(), z.number()),
    bySeverity: z.object({
        info: z.number(),
        warning: z.number(),
        error: z.number(),
        unknown: z.number(),
    }),
});
/**
 * Single time-bucketed event volume distribution.
 */
export type ObservabilityVolumeBucket = z.infer<typeof observabilityVolumeBucketSchema>;

/**
 * Single time-bucketed decision volume distribution schema.
 */
export const observabilityDecisionVolumeBucketSchema = z.object({
    timestamp: z.string(),
    total: z.number(),
    byDecision: z.record(z.string(), z.number()),
    byOutcome: z
        .object({
            accepted: z.number(),
            fallback: z.number(),
            rejected: z.number(),
        })
        .optional(),
});
/**
 * Single time-bucketed decision volume distribution.
 */
export type ObservabilityDecisionVolumeBucket = z.infer<typeof observabilityDecisionVolumeBucketSchema>;

/**
 * Top occurring event type aggregated by name schema.
 */
export const observabilityTopEventTypeSchema = z.object({
    name: z.string(),
    prefix: z.string(),
    count: z.number(),
    latestAt: z.string(),
    /** Mean `durationMs` for this type in the window; `null` when none recorded a duration. */
    avgDurationMs: z.number().nullable(),
    /** Count of this type with `presentation.severity === 'error'`. */
    failureCount: z.number(),
    /** Count breakdown by severity; optional/defaulted for older servers. */
    bySeverity: z
        .object({
            info: z.number(),
            warning: z.number(),
            error: z.number(),
            unknown: z.number(),
        })
        .optional(),
});
/**
 * Top occurring event type aggregated by name.
 */
export type ObservabilityTopEventType = z.infer<typeof observabilityTopEventTypeSchema>;

/**
 * Unified error record sourced from either a failed system event or failed queue job schema.
 */
export const observabilityRecentErrorSchema = z.object({
    id: z.string(),
    source: z.enum(['event', 'job']),
    name: z.string(),
    occurredAt: z.string(),
    message: z.string(),
    refId: z.string().optional(),
});
/**
 * Unified error record sourced from either a failed system event or failed queue job.
 */
export type ObservabilityRecentError = z.infer<typeof observabilityRecentErrorSchema>;

/**
 * Time from first wip to verified done schema.
 * `meanMs` and `maxMs` are null when `count` is 0.
 */
export const observabilityVerifiedTimeSchema = z.object({
    count: z.number(),
    meanMs: z.number().nullable(),
    maxMs: z.number().nullable(),
});
/**
 * Time from first wip to verified done.
 */
export type ObservabilityVerifiedTime = z.infer<typeof observabilityVerifiedTimeSchema>;

/**
 * Tasks excluded from verified completion, by the existing reason vocabulary schema.
 */
export const observabilityExcludedReasonsSchema = z.object({
    notDone: z.number(),
    forcedDone: z.number(),
    missingVerdict: z.number(),
    syntheticVerdict: z.number(),
    verdictNotPass: z.number(),
    proofAbsent: z.number(),
    certifyingRunFailed: z.number(),
});
/**
 * Tasks excluded from verified completion, by the existing reason vocabulary.
 */
export type ObservabilityExcludedReasons = z.infer<typeof observabilityExcludedReasonsSchema>;

/**
 * Verified-outcome subset shown on the Summary tab schema.
 * Task counts follow `VerifiedOutcomeStat`. Forced and unproved done stay excluded.
 */
export const observabilityVerifiedOutcomeSchema = z.object({
    taskDenominator: z.number(),
    verifiedResults: z.number(),
    correctionCount: z.number(),
    retryExhaustedCount: z.number(),
    timeToVerified: observabilityVerifiedTimeSchema,
    excludedReasons: observabilityExcludedReasonsSchema,
});
/**
 * Verified-outcome subset shown on the Summary tab.
 */
export type ObservabilityVerifiedOutcome = z.infer<typeof observabilityVerifiedOutcomeSchema>;

/**
 * One evidence link into an existing run or task route schema.
 */
export const observabilityOutcomeEvidenceSchema = z.object({
    runId: z.string(),
    wbs: z.string().nullable(),
    measuredUsd: z.number().nullable(),
    unknownUsdRows: z.number(),
});
/**
 * One evidence link into an existing run or task route.
 */
export type ObservabilityOutcomeEvidence = z.infer<typeof observabilityOutcomeEvidenceSchema>;

/**
 * Current-window verified outcomes and measured cost schema.
 * Absent on the summary when the outcome plane fails. `measuredUsd` is null when
 * no exact-mapped row has persisted USD. Tokens are not priced here.
 */
export const observabilityOutcomesSchema = z.object({
    verified: observabilityVerifiedOutcomeSchema.nullable(),
    measuredUsd: z.number().nullable(),
    tokens: z.number().nullable(),
    terminalRuns: z.number(),
    mappedRuns: z.number(),
    historyRows: z.number(),
    usdRows: z.number(),
    unknownUsdRows: z.number(),
    unknownCostRunCount: z.number(),
    terminalReasonMix: z.record(z.string(), z.number()),
    gateDurationMs: z.number().nullable(),
    gateSampleCount: z.number(),
    evidence: z.array(observabilityOutcomeEvidenceSchema),
    evidenceTruncated: z.boolean(),
});
/**
 * Current-window verified outcomes and measured cost.
 */
export type ObservabilityOutcomes = z.infer<typeof observabilityOutcomesSchema>;

/**
 * Aggregated response for the Observability Summary tab schema.
 */
export const observabilitySummaryResponseSchema = z.object({
    window: z.object({
        since: z.string(),
        until: z.string(),
        range: z.string(),
    }),
    kpis: observabilitySummaryKpisSchema,
    eventVolumeBuckets: z.array(observabilityVolumeBucketSchema),
    decisionVolumeBuckets: z.array(observabilityDecisionVolumeBucketSchema).default([]),
    topEventTypes: z.array(observabilityTopEventTypeSchema),
    recentErrors: z.array(observabilityRecentErrorSchema),
    outcomes: observabilityOutcomesSchema.optional(),
});
/**
 * Aggregated response for the Observability Summary tab.
 */
export type ObservabilitySummaryResponse = z.infer<typeof observabilitySummaryResponseSchema>;

/**
 * Single dense time bucket of operational MCP tool-call outcomes schema.
 */
export const operationalMcpVolumeBucketSchema = z.object({
    timestamp: z.string(),
    success: z.number(),
    failed: z.number(),
    refused: z.number(),
    total: z.number(),
    byTool: z.record(z.string(), z.number()),
});
/**
 * Single dense time bucket of operational MCP tool-call outcomes.
 */
export type OperationalMcpVolumeBucket = z.infer<typeof operationalMcpVolumeBucketSchema>;

/**
 * Outcome counts and measured latency for a window or one tool schema.
 * `avgDurationMs` and `p95DurationMs` are null when nothing was measured.
 */
export const operationalMcpOutcomeTotalsSchema = z.object({
    success: z.number(),
    failed: z.number(),
    refused: z.number(),
    total: z.number(),
    avgDurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
    durationUnmeasured: z.number(),
});
/**
 * Outcome counts and measured latency for a window or one tool.
 */
export type OperationalMcpOutcomeTotals = z.infer<typeof operationalMcpOutcomeTotalsSchema>;

/**
 * Per-tool MCP outcome breakdown with measured latency and last call time schema.
 */
export const operationalMcpToolRowSchema = operationalMcpOutcomeTotalsSchema.extend({
    tool: z.string(),
    lastCalledAt: z.string().nullable(),
});
/**
 * Per-tool MCP outcome breakdown with measured latency and last call time.
 */
export type OperationalMcpToolRow = z.infer<typeof operationalMcpToolRowSchema>;

/**
 * Retention and measurement notes for operational MCP counts schema.
 */
export const operationalMcpRetentionSchema = z.object({
    label: z.string(),
    notes: z.array(z.string()),
});
/**
 * Retention and measurement notes for operational MCP counts.
 */
export type OperationalMcpRetention = z.infer<typeof operationalMcpRetentionSchema>;

/**
 * MCP failures that reached no project schema (unknown project, rejected request, bridge failure).
 * Machine-wide: read from the gateway event log, never part of a project's totals.
 */
export const unattributedMcpFailureSchema = z.object({
    source: z.enum(['gateway', 'bridge']),
    tool: z.string().nullable(),
    reason: z.string(),
    total: z.number(),
    lastAt: z.string(),
});
/**
 * MCP failures that reached no project, grouped by source, tool and reason.
 */
export type UnattributedMcpFailure = z.infer<typeof unattributedMcpFailureSchema>;

/**
 * Resolved operational MCP summary response schema.
 */
export const operationalMcpSummarySchema = z.object({
    window: z.object({
        since: z.string(),
        until: z.string(),
        bucketMs: z.number(),
    }),
    totals: operationalMcpOutcomeTotalsSchema,
    buckets: z.array(operationalMcpVolumeBucketSchema),
    tools: z.array(operationalMcpToolRowSchema),
    recordedSince: z.string().nullable(),
    unattributedFailures: z.array(unattributedMcpFailureSchema),
    retention: operationalMcpRetentionSchema,
});
/**
 * Resolved operational MCP summary response.
 */
export type OperationalMcpSummary = z.infer<typeof operationalMcpSummarySchema>;

/**
 * Dense per-direction A2A outcome counts schema (zero-filled when quiet).
 */
export const operationalA2aOutcomeCountsSchema = z.object({
    success: z.number(),
    failed: z.number(),
    refused: z.number(),
    cancelled: z.number(),
    unknown: z.number(),
    total: z.number(),
});
/**
 * Dense per-direction A2A outcome counts.
 */
export type OperationalA2aOutcomeCounts = z.infer<typeof operationalA2aOutcomeCountsSchema>;

/**
 * Directional A2A outcome totals with measured latency schema.
 * `avgDurationMs` and `p95DurationMs` are null when nothing was measured.
 */
export const operationalA2aDirectionTotalsSchema = operationalA2aOutcomeCountsSchema.extend({
    avgDurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
    durationUnmeasured: z.number(),
});
/**
 * Directional A2A outcome totals with measured latency.
 */
export type OperationalA2aDirectionTotals = z.infer<typeof operationalA2aDirectionTotalsSchema>;

/**
 * One dense time bucket of A2A outcomes split by direction schema.
 */
export const operationalA2aVolumeBucketSchema = z.object({
    timestamp: z.string(),
    inbound: operationalA2aOutcomeCountsSchema,
    outbound: operationalA2aOutcomeCountsSchema,
    byOperation: z.record(z.string(), z.number()),
});
/**
 * One dense time bucket of A2A outcomes split by direction.
 */
export type OperationalA2aVolumeBucket = z.infer<typeof operationalA2aVolumeBucketSchema>;

/**
 * One A2A detail row grouped by direction, operation, outcome and optional member schema.
 */
export const operationalA2aRowSchema = z.object({
    direction: z.enum(['inbound', 'outbound']),
    operation: z.enum(['card', 'send', 'get', 'cancel', 'subscribe', 'other']),
    outcome: z.enum(['success', 'failed', 'refused', 'cancelled', 'unknown']),
    member: z.string().nullable(),
    reason: z.string().nullable(),
    total: z.number(),
    avgDurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
    durationUnmeasured: z.number(),
    lastRecordedAt: z.string().nullable(),
});
/**
 * One A2A detail row grouped by direction, operation, outcome and optional member.
 */
export type OperationalA2aRow = z.infer<typeof operationalA2aRowSchema>;

/**
 * Legacy A2A intake/cancel row counts over the same window schema (partial coverage).
 */
export const operationalA2aLegacySchema = z.object({
    messageReceived: z.number(),
    taskCancelled: z.number(),
});
/**
 * Legacy A2A intake/cancel row counts over the same window.
 */
export type OperationalA2aLegacy = z.infer<typeof operationalA2aLegacySchema>;

/**
 * Local inbox messages created in the window by current status schema (deliveries, not A2A requests).
 */
export const operationalA2aInboxSchema = z.object({
    queued: z.number(),
    claimed: z.number(),
    delivered: z.number(),
    failed: z.number(),
    total: z.number(),
});
/**
 * Local inbox messages created in the window by current status.
 */
export type OperationalA2aInbox = z.infer<typeof operationalA2aInboxSchema>;

/**
 * Truthful coverage marking for directional A2A request counts schema.
 */
export const operationalA2aCoverageSchema = z.object({
    label: z.string(),
    notes: z.array(z.string()),
});
/**
 * Truthful coverage marking for directional A2A request counts.
 */
export type OperationalA2aCoverage = z.infer<typeof operationalA2aCoverageSchema>;

/**
 * Retention and measurement notes for operational A2A counts schema.
 */
export const operationalA2aRetentionSchema = z.object({
    label: z.string(),
    notes: z.array(z.string()),
});
/**
 * Retention and measurement notes for operational A2A counts.
 */
export type OperationalA2aRetention = z.infer<typeof operationalA2aRetentionSchema>;

/**
 * Resolved operational A2A summary response schema.
 */
export const operationalA2aSummarySchema = z.object({
    window: z.object({
        since: z.string(),
        until: z.string(),
        bucketMs: z.number(),
    }),
    totals: z.object({
        inbound: operationalA2aDirectionTotalsSchema,
        outbound: operationalA2aDirectionTotalsSchema,
    }),
    buckets: z.array(operationalA2aVolumeBucketSchema),
    rows: z.array(operationalA2aRowSchema),
    legacy: operationalA2aLegacySchema,
    inbox: operationalA2aInboxSchema,
    recordedSince: z.string().nullable(),
    coverage: operationalA2aCoverageSchema,
    retention: operationalA2aRetentionSchema,
    /** Present only when the request asked for `operations=1` (E722). */
    operations: z.lazy(() => operationListSchema).optional(),
});
/**
 * Resolved operational A2A summary response.
 */
export type OperationalA2aSummary = z.infer<typeof operationalA2aSummarySchema>;

/**
 * Nonterminal workflow run status breakdown schema; `unknown` holds unrecognized statuses.
 */
export const operationalWorkflowNonterminalStatesSchema = z.object({
    running: z.number(),
    paused: z.number(),
    interrupted: z.number(),
    pending: z.number(),
    unknown: z.number(),
});
/**
 * Nonterminal workflow run status breakdown.
 */
export type OperationalWorkflowNonterminalStates = z.infer<typeof operationalWorkflowNonterminalStatesSchema>;

/**
 * Dense time-bucketed workflow run outcome counts schema (zero-filled when quiet).
 */
export const operationalWorkflowVolumeBucketSchema = z.object({
    timestamp: z.string(),
    done: z.number(),
    failed: z.number(),
    cancelled: z.number(),
    nonterminal: z.number(),
    total: z.number(),
    byWorkflow: z.record(z.string(), z.number()),
});
/**
 * Dense time-bucketed workflow run outcome counts.
 */
export type OperationalWorkflowVolumeBucket = z.infer<typeof operationalWorkflowVolumeBucketSchema>;

/**
 * Workflow outcome totals with measured terminal latency schema.
 * `avgDurationMs` and `p95DurationMs` are null when nothing was measured.
 */
export const operationalWorkflowTotalsSchema = z.object({
    done: z.number(),
    failed: z.number(),
    cancelled: z.number(),
    nonterminal: z.number(),
    total: z.number(),
    nonterminalStates: operationalWorkflowNonterminalStatesSchema,
    avgDurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
    durationUnmeasured: z.number(),
});
/**
 * Workflow outcome totals with measured terminal latency.
 */
export type OperationalWorkflowTotals = z.infer<typeof operationalWorkflowTotalsSchema>;

/**
 * Per-workflow-name outcome breakdown with measured latency and latest start time schema.
 */
export const operationalWorkflowRowSchema = z.object({
    workflowName: z.string(),
    done: z.number(),
    failed: z.number(),
    cancelled: z.number(),
    nonterminal: z.number(),
    total: z.number(),
    avgDurationMs: z.number().nullable(),
    p95DurationMs: z.number().nullable(),
    durationUnmeasured: z.number(),
    lastStartedAt: z.string().nullable(),
});
/**
 * Per-workflow-name outcome breakdown with measured latency and latest start time.
 */
export type OperationalWorkflowRow = z.infer<typeof operationalWorkflowRowSchema>;

/**
 * Outcome shown on one recent run row schema (`unknown` is an unrecognized status).
 */
export const operationalWorkflowRunOutcomeSchema = z.enum(['success', 'failed', 'cancelled', 'nonterminal', 'unknown']);
/**
 * Outcome shown on one recent run row.
 */
export type OperationalWorkflowRunOutcome = z.infer<typeof operationalWorkflowRunOutcomeSchema>;

/**
 * One bounded recent durable run row schema; `id` feeds Trace navigation.
 */
export const operationalWorkflowRecentRunSchema = z.object({
    id: z.string(),
    workflowName: z.string(),
    status: z.string(),
    outcome: operationalWorkflowRunOutcomeSchema,
    startedAt: z.string(),
    completedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    relatedTo: z.string().nullable(),
});
/**
 * One bounded recent durable run row.
 */
export type OperationalWorkflowRecentRun = z.infer<typeof operationalWorkflowRecentRunSchema>;

/**
 * Truthful coverage marking for durable-run workflow volume schema.
 */
export const operationalWorkflowCoverageSchema = z.object({
    label: z.string(),
    notes: z.array(z.string()),
});
/**
 * Truthful coverage marking for durable-run workflow volume.
 */
export type OperationalWorkflowCoverage = z.infer<typeof operationalWorkflowCoverageSchema>;

/**
 * Retention and duration-measurement notes for operational workflow counts schema.
 */
export const operationalWorkflowRetentionSchema = z.object({
    label: z.string(),
    notes: z.array(z.string()),
});
/**
 * Retention and duration-measurement notes for operational workflow counts.
 */
export type OperationalWorkflowRetention = z.infer<typeof operationalWorkflowRetentionSchema>;

/**
 * Resolved operational workflow summary response schema.
 */
export const operationalWorkflowSummarySchema = z.object({
    window: z.object({
        since: z.string(),
        until: z.string(),
        bucketMs: z.number(),
    }),
    totals: operationalWorkflowTotalsSchema,
    buckets: z.array(operationalWorkflowVolumeBucketSchema),
    workflows: z.array(operationalWorkflowRowSchema),
    recentRuns: z.array(operationalWorkflowRecentRunSchema),
    recordedSince: z.string().nullable(),
    coverage: operationalWorkflowCoverageSchema,
    retention: operationalWorkflowRetentionSchema,
});
/**
 * Resolved operational workflow summary response.
 */
export type OperationalWorkflowSummary = z.infer<typeof operationalWorkflowSummarySchema>;

/**
 * Row-limited sources that have reached their limit schema: anything older than `oldestAt` was trimmed.
 */
export const observabilityRetentionSchema = z.object({
    trimmed: z.array(
        z.object({
            source: z.enum(['events', 'decisions']),
            name: z.string(),
            limit: z.number(),
            oldestAt: z.string(),
        }),
    ),
});
/**
 * Row-limited sources that have reached their limit.
 */
export type ObservabilityRetention = z.infer<typeof observabilityRetentionSchema>;

/**
 * Valid lifecycle states for a queue job schema.
 */
export const queueJobStatusSchema = z.enum(['pending', 'processing', 'completed', 'failed']);
/**
 * Valid lifecycle states for a queue job.
 */
export type QueueJobStatus = z.infer<typeof queueJobStatusSchema>;

/**
 * Single row representation of a persistent queue job schema.
 */
export const queueJobRowSchema = z.object({
    id: z.string(),
    type: z.string(),
    status: queueJobStatusSchema,
    attempts: z.number(),
    maxRetries: z.number(),
    queuedAt: z.string(),
    startedAt: z.string().nullable(),
    endedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    lastError: z.string().nullable(),
    payload: z.record(z.string(), z.unknown()).nullable(),
});
/**
 * Single row representation of a persistent queue job.
 */
export type QueueJobRow = z.infer<typeof queueJobRowSchema>;

/**
 * Job count breakdown by lifecycle status across the queried window schema.
 */
export const queueJobStatusCountsSchema = z.object({
    all: z.number(),
    pending: z.number(),
    processing: z.number(),
    completed: z.number(),
    failed: z.number(),
});
/**
 * Job count breakdown by lifecycle status across the queried window.
 */
export type QueueJobStatusCounts = z.infer<typeof queueJobStatusCountsSchema>;

/**
 * Response for queue job listings with pagination and status counts schema.
 */
export const queueJobListResponseSchema = z.object({
    jobs: z.array(queueJobRowSchema),
    total: z.number(),
    hasMore: z.boolean(),
    countsByStatus: queueJobStatusCountsSchema,
});
/**
 * Response for queue job listings with pagination and status counts.
 */
export type QueueJobListResponse = z.infer<typeof queueJobListResponseSchema>;

/**
 * Latest execution status for a registered schedule entry schema.
 */
export const schedulerLastStatusSchema = z.enum(['completed', 'failed', 'processing', 'none']);
/**
 * Latest execution status for a registered schedule entry.
 */
export type SchedulerLastStatus = z.infer<typeof schedulerLastStatusSchema>;

/**
 * Single registered schedule entry with runtime cadence and status schema.
 */
export const schedulerScheduleRowSchema = z.object({
    name: z.string(),
    cron: z.string(),
    cadence: z.string(),
    nextFireAt: z.string().nullable(),
    lastFiredAt: z.string().nullable(),
    lastStatus: schedulerLastStatusSchema,
    source: z.enum(['builtin', 'config']),
    /** False when a configured job is switched off; built-in entries are always true. */
    enabled: z.boolean(),
});
/**
 * Single registered schedule entry with runtime cadence and status.
 */
export type SchedulerScheduleRow = z.infer<typeof schedulerScheduleRowSchema>;

/**
 * Response for registered scheduler jobs schema.
 */
export const schedulerSchedulesResponseSchema = z.object({
    schedules: z.array(schedulerScheduleRowSchema),
});
/**
 * Response for registered scheduler jobs.
 */
export type SchedulerSchedulesResponse = z.infer<typeof schedulerSchedulesResponseSchema>;

/**
 * One caller-observed decision lifecycle phase (task 1100).
 */
export const decisionPhaseSchema = z.object({
    phase: z.enum(['resolve', 'evidence', 'maker', 'serve']),
    startedAt: z.number(),
    durationMs: z.number(),
});
/**
 * One caller-observed decision lifecycle phase.
 */
export type DecisionPhase = z.infer<typeof decisionPhaseSchema>;

/**
 * List row of the Board Decisions tab: the full decision-log row minus the
 * mode-gated payload (`inputJson`, `question`, `phases`).
 */
export const decisionLogRowSchema = z.object({
    id: z.string(),
    decisionId: z.string(),
    decisionType: z.string().nullable(),
    caller: z.enum(['cli', 'workflow', 'gate', 'executor', 'mcp']),
    runId: z.string().nullable(),
    workflowName: z.string().nullable(),
    nodeId: z.string().nullable(),
    wbs: z.string().nullable(),
    makerName: z.string().nullable(),
    makerSource: z.string().nullable(),
    catalogLayer: z.string().nullable(),
    catalogSource: z.string().nullable(),
    minConfidence: z.number().nullable(),
    inputKeys: z.array(z.string()),
    evidenceDigest: z.string().nullable(),
    outcome: z.enum(['accepted', 'fallback', 'rejected']),
    value: z.string().nullable(),
    fallbackValue: z.string().nullable(),
    source: z.string().nullable(),
    reason: z.string().nullable(),
    confidence: z.number().nullable(),
    confidenceLevel: z.enum(['HIGH', 'MEDIUM', 'LOW']),
    error: z.string().nullable(),
    /** The model the backend actually served (feature D96112); null when nothing was served. */
    servedModel: z.string().nullable(),
    startedAt: z.string(),
    endedAt: z.string(),
    durationMs: z.number(),
    schemaVersion: z.number(),
});
/**
 * List row of the Board Decisions tab.
 */
export type DecisionLogRow = z.infer<typeof decisionLogRowSchema>;

/**
 * Full decision-log row: adds the redacted input text, inline question and
 * phase timings (detail drawer only).
 */
export const decisionLogDetailSchema = decisionLogRowSchema.extend({
    description: z.string().nullable().optional(),
    question: z.string().nullable(),
    inputJson: z.string().nullable(),
    phases: z.array(decisionPhaseSchema),
});
/**
 * Full decision-log row with the mode-gated payload.
 */
export type DecisionLogDetail = z.infer<typeof decisionLogDetailSchema>;

/**
 * KPI strip over the filtered decision set.
 */
export const decisionLogSummarySchema = z.object({
    count: z.number(),
    acceptedRate: z.number(),
    fallbackRate: z.number(),
    p95DurationMs: z.number().nullable(),
});
/**
 * KPI strip over the filtered decision set.
 */
export type DecisionLogSummary = z.infer<typeof decisionLogSummarySchema>;

/**
 * One grouped outcome breakdown row over the filtered decision window.
 */
export const decisionLogBreakdownRowSchema = z.object({
    key: z.string(),
    total: z.number(),
    accepted: z.number(),
    fallback: z.number(),
    rejected: z.number(),
});
/**
 * One grouped outcome breakdown row over the filtered decision window.
 */
export type DecisionLogBreakdownRow = z.infer<typeof decisionLogBreakdownRowSchema>;

/**
 * Per-maker, per-decision, per-caller and per-reason outcome breakdowns over the filtered decision window.
 */
export const decisionLogBreakdownsSchema = z.object({
    byMaker: z.array(decisionLogBreakdownRowSchema),
    byDecision: z.array(decisionLogBreakdownRowSchema),
    byCaller: z.array(decisionLogBreakdownRowSchema).default([]),
    byReason: z.array(decisionLogBreakdownRowSchema).default([]),
});
/**
 * Per-maker, per-decision, per-caller and per-reason outcome breakdowns over the filtered decision window.
 */
export type DecisionLogBreakdowns = z.infer<typeof decisionLogBreakdownsSchema>;

/**
 * Response for decision-log listings: newest-first page, KPI strip, filter
 * facets, outcome breakdowns and the next-page cursor.
 */
export const decisionLogListResponseSchema = z.object({
    rows: z.array(decisionLogRowSchema),
    summary: decisionLogSummarySchema,
    facets: z.object({
        decisionIds: z.array(z.string()),
        makers: z.array(z.string()),
        reasons: z.array(z.string()).default([]),
    }),
    breakdowns: decisionLogBreakdownsSchema.default({ byMaker: [], byDecision: [], byCaller: [], byReason: [] }),
    /** Catalog descriptions keyed by decision id, for Board tooltips. */
    descriptions: z.record(z.string(), z.string()).default({}),
    nextCursor: z.string().nullable(),
});
/**
 * Response for decision-log listings.
 */
export type DecisionLogListResponse = z.infer<typeof decisionLogListResponseSchema>;

/** Operation turn status vocabulary (E722, docs/design/operation-trace.md §2). */
export const operationTurnSchema = z.enum([
    'completed',
    'failed',
    'running',
    'input-required',
    'cancelled',
    'not-recorded',
]);

/** Current work condition of one operation. */
export const operationWorkSchema = z.enum(['done', 'not-done', 'not-recorded']);

/** One operation view: the §2 fields, absent facts as null/`not-recorded`. */
export const operationViewSchema = z.object({
    /** The run this row links to (the operation's own run; absent for a bare inbox row). */
    runId: z.string().nullable().optional(),
    /** The run that dispatched this one, when it was dispatched. */
    parentRunId: z.string().nullable().optional(),
    operationId: z.string().nullable(),
    op: z.string().nullable(),
    target: z.string().nullable(),
    origin: z.string().nullable(),
    caller: z.string().nullable(),
    parentOperationId: z.string().nullable(),
    workflow: z.string().nullable(),
    stage: z.string().nullable(),
    executor: z.string().nullable(),
    message: z
        .object({
            id: z.string(),
            threadId: z.string().nullable(),
            createdAt: z.string().nullable(),
        })
        .nullable(),
    turn: operationTurnSchema,
    work: operationWorkSchema,
    workDetail: z.string().nullable(),
    cause: z.string().nullable(),
    startedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    evidence: z.array(z.string()),
});
/** One operation view. */
export type OperationView = z.infer<typeof operationViewSchema>;

/** One trace step: an operation view plus the runs its message dispatched. */
export const traceStepSchema = operationViewSchema.extend({
    childRunIds: z.array(z.string()),
});
/** One trace step. */
export type TraceStep = z.infer<typeof traceStepSchema>;

/** One trace node on the operation-extended agent trace. */
export const operationTraceNodeSchema = z.object({
    runId: z.string(),
    kind: z.enum(['workflow', 'agent']),
    status: z.string(),
    parentRunId: z.string().nullable(),
    steps: z.array(traceStepSchema).optional(),
});
/** The operation-extended agent-trace response. */
export const agentTraceResponseSchema = z.object({
    rootRunId: z.string(),
    requestedRunId: z.string(),
    nodes: z.array(operationTraceNodeSchema),
});
/** Operation-extended agent-trace response. */
export type AgentTraceResponse = z.infer<typeof agentTraceResponseSchema>;

/** The bounded operations list (`?operations=1`), newest first with a truncation flag. */
export const operationListSchema = z.object({
    rows: z.array(operationViewSchema),
    truncated: z.boolean(),
});
/** The bounded operations list. */
export type OperationList = z.infer<typeof operationListSchema>;
