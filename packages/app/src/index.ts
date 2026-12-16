// Public API surface for @gobing-ai/spur-app.
// Application-services layer extracted from the CLI command files (tasks 0009–0011).

export type { RuleEvalRunRow, RuleRunRow } from '@gobing-ai/spur-domain';
export {
    type RetroCorrelationReport,
    type RetroCorrelationWindow,
    RetroCorrelator,
} from '@gobing-ai/spur-domain';
// Task 1113 R4: the CLI re-throws caller input mistakes as DecisionInputError so
// errorKind `input` survives without depending on ts-ai-decision directly.
export { DecisionInputError } from '@gobing-ai/ts-ai-decision';
export {
    buildHostRow,
    classifyHostWake,
    HOST_PROBE_AGENTS,
    HOST_PROBE_MODES,
    HOST_PROBE_REPORT_RELATIVE_PATH,
    type HostCapabilityReport,
    type HostCapabilityRow,
    type HostMode,
    type HostProbeOptions,
    type HostProbeOutcome,
    type HostWake,
    hostProbeReportPath,
    hostReportViolations,
    redactProbeOutput,
    runHostProbe,
    wakeEvidenceLine,
} from './agent/host-probe';
export type { PlanningFolders } from './config/planning-folders';
export { resolvePlanningFolders } from './config/planning-folders';
// Read-only Projects Database browse service (G631 / task 1183): the server module's only way
// into the live project schema — the Hono routes stay thin per ADR-021.
export {
    DatabaseBrowserService,
    type DatabaseFailure,
    type DatabaseResult,
    type DatabaseRowDetailParams,
    type DatabaseRowParams,
    type DatabaseRowsPage,
    MAX_DATABASE_PAGE_SIZE,
} from './database/database-browser-service';
// Derived confidence level (design §3.5): receipts expose it next to the raw confidence, so the
// CLI derives it at its own boundary through this facade rather than reimplementing the thresholds.
export { type ConfidenceLevel, confidenceLevel } from './decision/confidence-level';
// Decision lifecycle events (task 1095): payload-owned emitter surface.
export {
    beginDecisionInvocation,
    type DecisionCallContext,
    type DecisionCaller,
    type DecisionCorrelation,
    type DecisionEndFields,
    type DecisionFailureFields,
    type DecisionInvocation,
    type DecisionInvocationContext,
    type DecisionStartFields,
    type DecisionTerminalFields,
    decisionCorrelationFromVars,
    decisionErrorKind,
    emitDecisionRejected,
} from './decision/decision-events';
export { readDecisionEvidence } from './decision/decision-evidence-input';
// Decision log persistence + Board reads (task 1100): the sink callers build
// their caller-owned sink from, and the Board query service reads through.
export {
    buildDecisionLogRow,
    DECISION_LOG_SCHEMA_VERSION,
    type DecisionLogMode,
    type DecisionLogRecord,
    type DecisionLogSink,
    decisionLogSink,
    writeDecisionLog,
} from './decision/decision-log';
export {
    type DecisionLogListResponse,
    DecisionLogQueryService,
    type DecisionLogQuerySpec,
} from './decision/decision-log-query';
// Decision outcome recording (task 1263): the CLI records what happened after a decision.
export {
    DECISION_OUTCOME_PATTERN,
    type DecisionOutcomeResult,
    type RecordDecisionOutcomeDeps,
    recordDecisionOutcome,
    reviewSeverityOutcome,
    UnknownDecisionInvocationError,
} from './decision/decision-outcome';
// Decision reliability report (task 1096, slice S3): reads the recorded
// `decision.end` ledger; the CLI imports only through this package index.
export {
    type DecisionReliabilityCatalogEntry,
    type DecisionReliabilityGroup,
    type DecisionReliabilityReport,
    type DecisionReliabilitySpec,
    decisionReliability,
} from './decision/decision-reliability';
// Decision-catalog noun surface (feature P, task 1093): the CLI imports only
// through this package index (ADR — apps never import app internals directly).
export {
    type DecisionDescription,
    type DecisionListEntry,
    type DecisionLogOption,
    type DecisionMakerCapability,
    type DecisionMakerSource,
    type DecisionProbeOutcome,
    DecisionService,
    type DecisionStatus,
    type DecisionStatusRow,
    disposeDecisionServices,
    type EffectiveMaker,
    getDecisionService,
    type ServedDecision,
    UnknownDecisionError,
    UnknownDecisionMakerError,
} from './decision/decision-service';
// Decision readiness overlay for `spur decision status` (feature P11): the registered,
// configured, recorded and probed marks over the same service.
export {
    DEFAULT_PROBE_BACKSTOP_MS,
    type DecisionEvidence,
    type DecisionEvidenceWindow,
    type DecisionMakerProbe,
    type DecisionMakerReadiness,
    type DecisionQualityEvidence,
    type DecisionStatusEvidenceRow,
    type DecisionStatusReadiness,
    decisionStatusReadiness,
    LIVENESS_DECISION_ID,
    LIVENESS_PROBE_QUESTION,
    probeDecisionMakers,
    readDecisionStatusReadiness,
} from './decision/decision-status-readiness';
export {
    GuardDeniedError,
    hitlAutoApproveEnabled,
    hitlConfirmDefault,
    LockTimeoutError,
} from './errors';
export { type CanaryCohortInput, measureCanaryCohort, TRIPWIRE_EVENT_NAME } from './evolution/canary-cohort';
// Canary Watch settlement (feature I623 R4/R6): pull-based probation for a promoted override.
export {
    type CanaryCohort,
    type CanarySettlementDeps,
    type CanarySettlementRecord,
    type CanaryWatchDeps,
    createCanarySettlement,
    readSettlement,
    settleCanaries,
    tripwireRegressed,
    verifiedRateRegressed,
    windowComplete,
} from './evolution/canary-watch';
export type {
    AggregateCrossProjectSignalsOptions,
    CrossProjectAggregationResult,
    CrossProjectContextSummary,
    CrossProjectSignal,
    CrossProjectSignalCategory,
    CrossProjectSkippedProject,
    CrossProjectSkipReason,
    CrossProjectSourceWarning,
} from './evolution/cross-project-aggregator';
export {
    aggregateCrossProjectSignals,
    isSpurSourceRepo,
    toUpstreamProposals,
} from './evolution/cross-project-aggregator';
// The ratchet's Tier-1 snapshot and Canary Watch primitives (feature I623 R5).
export {
    type CaptureResult,
    capture,
    EVOLUTION_STATE_DIR,
    listWatches,
    openWatch,
    readSnapshot,
    restore,
    type SnapshotRecord,
    settleWatch,
    sha256Of,
    type WatchRecord,
    writeAtomic,
} from './evolution/snapshot';
export type {
    CampaignReconciliation,
    CampaignReconciliationKind,
    CampaignSkipReason,
    CampaignTickResult,
    ImprovementCampaignDispatchOptions,
} from './improvement-campaign/dispatch';
export { CAMPAIGN_CHILD_WORKFLOW, childRunIdFor, ImprovementCampaignDispatcher } from './improvement-campaign/dispatch';
export type {
    CampaignMonitorReport,
    CampaignMonitorRow,
    CampaignOutcome,
    ImprovementCampaignMonitorOptions,
} from './improvement-campaign/monitor';
export { ImprovementCampaignMonitor } from './improvement-campaign/monitor';
export type {
    CampaignAdmissionInput,
    CampaignView,
    ImprovementCampaignRefusalCode,
    ImprovementCampaignServiceOptions,
    LoadedCampaignDefinition,
} from './improvement-campaign/service';
export {
    IMPROVEMENT_CAMPAIGN_OPERATIONS,
    ImprovementCampaignError,
    ImprovementCampaignService,
} from './improvement-campaign/service';
export {
    type AgentExecutionEvent,
    AgentExecutionLifecycle,
    type AgentExecutionObserver,
    type AgentExecutionOptions,
    type AgentExecutionStartedEvent,
    type AgentRoutingAttribution,
    configuredSecretValues,
    redactAndBound,
} from './observability/agent-execution';
// Canonical escalation packet projection from run evidence (task 0709)
export {
    ESCALATION_PACKET_KIND,
    EscalationPacketSink,
    type EscalationPacketSinkOptions,
} from './observability/escalation-packet-sink';
// Consolidated all-in-one per-run workflow run log (feature D2 / task 0426)
export {
    DEFAULT_RUN_LOG_MAX_BYTES,
    projectRunStateStatus,
    type WorkflowRunLogConfig,
    WorkflowRunLogSink,
} from './observability/workflow-run-log-sink';
export {
    type CliEnvelope,
    type EnvelopeCapableOutput,
    type EnvelopeErrorPayload,
    type EnvelopeOptions,
    envelopeEnabled,
    toEnvelopeError,
    toEnvelopeJson,
    writeJsonError,
} from './output/envelope';
export {
    CANONICAL_RECOVERY,
    type CanonicalRunStart,
    CERT_RELATIVE_PATH,
    type CertificationMarker,
    type CertificationRefusalReason,
    type CertificationStatus,
    type CertifyOutcome,
    type CertifyRunner,
    COVERAGE_DIR_ENV,
    COVERAGE_DIR_TOKEN,
    certifyCanonicalRun,
    certifyCommand,
    LCOV_RELATIVE_PATH,
    readCoverageMarker,
    startCanonicalRun,
    treeFingerprint,
    type ValidationResult,
    validateCoverageCertification,
} from './rules/coverage-certification';
export {
    classifyTestFiles,
    diffHeavyLanes,
    diffLaneManifest,
    HEAVY_SHARES,
    type HeavyLane,
    type HeavyLaneEntry,
    type HeavyShare,
    type LaneDrift,
    type LaneDriftKind,
    type LaneEntry,
    type LaneManifest,
    type LaneManifestRoot,
    type LaneReason,
    parseJunitTimings,
    readLaneManifest,
    type TestSource,
} from './rules/test-lanes';
export {
    type CheckShimsOptions,
    type CheckShimsResult,
    checkShims,
    DEFAULT_SHIM_MANIFEST,
    type ShimViolation,
} from './rules/transition-shims';
export {
    createProjectCardRefResolver,
    envProjectCardRefResolver,
    type ProjectCardTarget,
    type ProjectGatewayBase,
    type ProjectGatewayRefusal,
    resolveProjectCardTarget,
    resolveProjectGatewayBase,
} from './services/a2a-member-address';
export {
    type A2aCard,
    type A2aClient,
    type A2aClientTask,
    type A2aContinuationReceiverDeps,
    type A2aDispatchOptions,
    A2aHttpClient,
    type A2aLocalContinuationPort,
    type A2aLocalContinuationReceiverDeps,
    type A2aMemberRef,
    A2aMemberTransport,
    type A2aMemberTransportDeps,
    type A2aTurnOutcome,
    a2aWriteFencingSupported,
    createA2aContinuationReceiver,
    createA2aLocalContinuationReceiver,
    terminalOf,
} from './services/a2a-member-transport';
export {
    type ReadRemoteDialogInput,
    type RemoteDialogResult,
    readRemoteDialog,
} from './services/a2a-remote-dialog';
export {
    A2A_TASK_STATES,
    type A2AMessage,
    type A2APart,
    type A2ATask,
    type A2ATaskState,
    type A2aInputRequiredMetadata,
    type A2aOutcomeUncertainty,
    type A2aTaskMetadata,
    type A2aTaskOutcome,
    completedOutcome,
    failedOutcome,
    isTerminalTaskState,
    mayRedispatch,
    notStarted,
    notStartedOutcome,
    outcomeUnknown,
    projectTaskState,
    taskOutcome,
    terminalOutcomeOf,
    unknownOutcome,
} from './services/a2a-task-mapping';
export {
    A2A_PROTOCOL_BINDING,
    A2A_PROTOCOL_VERSION,
    A2A_SENDER,
    A2A_WRITE_FENCING_EXTENSION,
    type A2aCancelRefusal,
    type A2aCancelResult,
    type A2aCardInput,
    type A2aContinuationRequest,
    type A2aInputRequiredHandle,
    type A2aMember,
    type A2aRequestEvent,
    type A2aSendMessage,
    type A2aSendOptions,
    A2aTaskService,
    type A2aTaskServiceDeps,
    type A2aWorkShape,
    a2aMutationReason,
} from './services/a2a-task-service';
export {
    type AgentLoopDeps,
    type AgentLoopRunInput,
    type AgentLoopRuntime,
    DEFAULT_LOOP_POLL_MS,
    loopSleep,
    runAgentLoopCore,
} from './services/agent-loop-service';
export {
    type AgentMcpReadinessDeps,
    type AgentReadinessSurface,
    probeAgentMcpReadiness,
    READINESS_AGENTS,
} from './services/agent-mcp-readiness';
export { type AgentProcessStatus, fetchAgentProcesses, mapAgentProcessStatus } from './services/agent-process-status';
export type { ObservationRefreshStatus } from './services/agent-quota-refresh';
export {
    type ObservationRefreshOptions,
    type ObservationRefreshOutcome,
    observationRefreshStatusPath,
    QUOTA_DISABLE_TTL_MS,
    readObservationRefreshStatus,
    runObservationRefresh,
} from './services/agent-quota-refresh';
export {
    type AgentQuotaDrainSummary,
    type AgentQuotaEventBus,
    type AgentQuotaRecordOutcome,
    type AgentQuotaUpdateConsumer,
    type AgentQuotaUpdatesAttachment,
    type AgentQuotaUpdatesContext,
    attachAgentQuotaUpdates,
    drainPendingAgentQuotaUpdates,
    MAX_QUOTA_DRAIN_ATTEMPTS_PER_ACTIVATION,
    recordAgentQuotaEvent,
    startAgentQuotaUpdateConsumer,
} from './services/agent-quota-updates';
export { resolveAgentRoles } from './services/agent-roles';
export type {
    AgentConfig,
    AgentExecutorConfig,
    AgentResolveResult,
    AgentResolveSource,
    AgentRoleDefinition,
    AgentRunCaptureResult,
    AgentRunDeps,
    AgentServiceContext,
    AgentServiceOutput,
} from './services/agent-service';
export { _resetAgentServiceShimsForTest, AgentService } from './services/agent-service';
// One fleet dispatch primitive (G71 R1/R2, ADR-126 A4) — the single inbox enqueue + receipt wait
// ADR-132 execution record: the lineage a fleet turn belongs to (1076 R4)
export {
    type AgentTraceDeps,
    AgentTraceService,
    type TraceNode,
    type TraceTree,
} from './services/agent-trace-service';
export {
    type AgentUsageChange,
    type AgentUsageProducerContext,
    AgentUsageProducerError,
    type AgentUsageProviderSummary,
    type AgentUsageRunResult,
    classifyProviderUsage,
    mapProvidersToExecutors,
    type ProviderUsageClassification,
    type ProviderUsageStatus,
    type RunAgentUsageOptions,
    runAgentUsageProducer,
} from './services/agent-usage-producer';
export {
    type UsageCapture,
    type UsageSource,
    UsageSourceError,
} from './services/agent-usage-source';
// Project Board module catalog preparation (0989 R3/R4/R6)
export {
    type BoardModuleAssetRoot,
    type BoardModuleFileProbe,
    declaredBoardModules,
    isInsideRoot,
    type PreparedBoardModules,
    prepareBoardModules,
    SUPPORTED_BOARD_CONTRIBUTION_API_VERSION,
    SUPPORTED_BOARD_MANIFEST_VERSION,
} from './services/board-catalog-service';
export type { BoundedChildOptions, BoundedChildResult } from './services/bounded-child-run';
export {
    CHILD_KILL_GRACE_MS,
    resolveKillGraceMs,
    runBoundedChild,
    terminateJobChildren,
} from './services/bounded-child-run';
export {
    type CapabilityEvaluation,
    capabilityDiagnostic,
    evaluateCapabilities,
} from './services/capability-attestation';
export type { CorpusSeverity } from './services/corpus-check';
export { resolveFogRange, runCorpusCheck } from './services/corpus-check';
export type {
    CorpusMigratorOptions,
    FileReport,
    MigrateOptions,
    MigrationFlag,
    MigrationReport,
} from './services/corpus-migrator';
// R3 (0452): CorpusMigrator is @internal — no public CLI surface.
export { CorpusMigrator } from './services/corpus-migrator';
export {
    DeliveryReconciler,
    type DeliveryReconcilerContext,
    type HoldReason,
    type ReconcileReport,
    type UnresolvedDelivery,
} from './services/delivery-reconciler';
export type {
    GuardInput,
    GuardOutcome,
    VerdictAggregate,
    VerdictArtifact,
    VerdictRowStatus,
} from './services/done-transition-guard';
export {
    computeAggregate,
    evaluateDoneTransition,
    formatDenialMessage,
    formatNoopMessage,
    readVerdictArtifact,
} from './services/done-transition-guard';
export { bridgeEventBus } from './services/event-bridge';
export type {
    EvolutionCooldown,
    EvolutionIngestResult,
    EvolutionMemoryResult,
    EvolutionProposalInput,
    EvolutionServiceDeps,
    EvolutionSuppressionReason,
    RecordEvolutionTrialInput,
    RecordEvolutionTrialResult,
} from './services/evolution-service';
export {
    EVOLUTION_PROPOSAL_STATUSES,
    EVOLUTION_TRIAL_OUTCOMES,
    EvolutionNotFoundError,
    EvolutionService,
    EvolutionValidationError,
    evolutionProposalInputSchema,
    normalizeHypothesis,
} from './services/evolution-service';
export type { TimeoutPolicyMs } from './services/execution-policy';
export {
    assertCanonicalTimeoutMs,
    MAX_TIMEOUT_INPUT_MS,
    normalizeLegacyTimeoutMs,
    parseTimeoutInput,
} from './services/execution-policy';
export type { FailureRule } from './services/failure-classification';
export { classifyDispatch, permissionFailureEvidence, rescueEvidenceTail } from './services/failure-classification';
export type {
    CheckFeatureFindings,
    CheckFeatureResult,
    CheckFeatureSeverity,
    FeatureMatrixEntry,
    FeatureSectionMatrix,
} from './services/feature-check';
export {
    DEFAULT_FEATURE_MATRIX,
    FeatureCheckService,
    isFeatureFile,
    readFeatureBody,
    readTaskAcceptanceCriteria,
    readTaskReviewCriteria,
    type VerdictScenarioKeyGapDeps,
} from './services/feature-check';
export { createFeatureReceiptRunPort } from './services/feature-receipt-run-port';
export type {
    FeatureActionJob,
    FeatureActionName,
    FeatureServiceContext,
    FeatureShowResult,
    FeatureSummary,
    FeatureSyncAllResult,
    FeatureSyncOptions,
    FeatureSyncProposal,
    FeatureSyncResult,
} from './services/feature-service';
export {
    FEATURE_ACTION_COMMANDS,
    FEATURE_ACTION_NAMES,
    FeatureService,
    isFeatureActionName,
} from './services/feature-service';
export type {
    GuardedFeatureTransitionDeps,
    GuardedFeatureTransitionInput,
} from './services/feature-transition';
export { FEATURE_LIFECYCLE_WORKFLOW, transitionFeatureGuarded } from './services/feature-transition';
export {
    ALL_FINDING_CODES,
    FINDING_CODES,
    type FindingCode,
    isFindingCode,
} from './services/finding-codes';
export { FleetExecutorHealth, healthyFleetExecutors } from './services/fleet-executor-health';
// Fleet foreground loop (G76 1343): the parallel batch client plus its refusal and report seams
export {
    type FleetReportRow,
    type ForegroundBatchContext,
    type ForegroundBatchDeps,
    type ForegroundBatchOutcome,
    type ForegroundBatchResult,
    type ForegroundIteration,
    type ForegroundLoopEnd,
    type ForegroundLoopOptions,
    type ForegroundTaskRow,
    type ForegroundTick,
    fleetReportRows,
    parallelRefusal,
    renderFleetBatchReport,
    runForegroundBatch,
    runForegroundTicks,
} from './services/fleet-foreground-loop';
// Fleet integration queue (G76 1342): the serialized landing path for finished write lanes
export {
    FleetIntegrationQueue,
    type FleetIntegrationQueueDeps,
    type IntegrationCandidate,
    type IntegrationGateVerdict,
    type IntegrationOutcome,
} from './services/fleet-integration-queue';
export {
    type FleetMemberLister,
    type RoleTargetResolution,
    resolveAgentSelector,
    resolveRoleTarget,
} from './services/fleet-selector';
export type {
    AgentSpecInput,
    AgentSpecMergeResult,
    CoordinationEventBus,
    FleetServiceContext,
    MaterializeRosterParams,
    OrchestratorBinding,
    OrchestratorState,
    ResolvedFleet,
    ResolvedFleetMember,
    ResolveMemberExecutorParams,
    RosterMember,
    RosterProjection,
    TaskAssignedEventPayload,
} from './services/fleet-service';
// Project fleet declaration (0835) + orchestrator binding (0836)
export { FleetService, materializeRoster, mergeAgentSpecs, resolveMemberExecutor } from './services/fleet-service';
export {
    GATEWAY_LABEL,
    type GatewayDaemonDeps,
    type GatewayInstallResult,
    type GatewayStatusResult,
    type GatewayUninstallResult,
    gatewayDaemonStatus,
    gatewayLogPaths,
    gatewayPlistPath,
    installGatewayDaemon,
    parsePrintOutput,
    renderGatewayPlist,
    uninstallGatewayDaemon,
} from './services/gateway-daemon';
export {
    createJsonlEventSink,
    GATEWAY_EVENT_LOG_MAX_BYTES,
} from './services/gateway-event-log';
export { type GitContext, gitContext } from './services/git-context';
export {
    GLOBAL_ENV_FILE,
    type GlobalEnvLoadResult,
    globalEnvFilePath,
    loadGlobalEnvFile,
    parseEnvFile,
} from './services/global-env';
export {
    GLOBAL_CONFIG_DIR,
    GLOBAL_CONFIG_EXAMPLE,
    GLOBAL_CONFIG_FILE,
    GLOBAL_RULES_DIR,
    globalRulesRoot,
    resolveGlobalConfigDir,
    type SeedContext,
    type SeedOutcome,
    seedGlobalConfig,
    seedGlobalRules,
} from './services/global-seed';
export {
    type HistoryRollupRefreshResult,
    refreshHistoryRollups,
} from './services/history-analysis-service';
export type { HistoryBoardService } from './services/history-board-service';
export { LiveHistoryBoardService, type LiveHistoryBoardServiceOptions } from './services/history-board-service';
export type {
    HistoryRefreshEnqueueOptions,
    HistoryRefreshEnqueueResult,
    HistoryRefreshJobDeps,
    HistoryRefreshPayload,
    HistoryRefreshTriggerConfig,
    HistoryRefreshTriggerPoint,
} from './services/history-refresh-service';
export {
    enqueueHistoryRefresh,
    HISTORY_REFRESH_CONTEXT_ENV,
    HISTORY_REFRESH_JOB,
    HISTORY_SOURCE_TIMEOUT_ENV,
    handleHistoryRefreshJob,
    parseHistoryRefreshContext,
    resolveHistoryRefreshTimeoutMs,
    validateHistoryRefreshPayload,
} from './services/history-refresh-service';
export type {
    AnalyzeOptions,
    ArtifactResolution,
    DailyOptions,
    DailyResult,
    DatabaseMaintenanceOptions,
    DatabaseMaintenanceResult,
    FanOutResult,
    HistoryAnalyzeResult,
    HistoryHealthLoopFinding,
    HistoryHealthReading,
    HistoryImportResult,
    HistoryServiceContext,
    ImportAllOptions,
    ReadHistoryHealthInput,
    RefreshCoverage,
    ResolvedArtifact,
    RunHistoryReportResult,
} from './services/history-service';
export {
    assertPiImporterSafe,
    computeExitCode,
    DEFAULT_SOURCE_TIMEOUT_MS,
    formatIssue,
    HistoryService,
    MIN_SAFE_PI_BASH_IMPORTER_VERSION,
    parseImporterVersion,
    pruneReports,
    readHistoryHealth,
    resolveArtifactPath,
    runHistoryReport,
    UnsafeHistoryImporterError,
} from './services/history-service';
export { allowedHostnames, isAllowedHost, normalizeHostname, rejectHost } from './services/host-guard';
// G11 (ADR-143): the single inbox reader/writer and its delivery budget (replaces
// MAX_INJECT_ATTEMPTS, which the reconciler now derives from the shared constant).
export {
    CLAIM_LEASE_MS,
    type InboxClaim,
    type InboxDirection,
    type InboxEntry,
    type InboxMarkReadResult,
    type InboxMemberCounts,
    type InboxMessage,
    type InboxMessageKind,
    type InboxMessageStatus,
    type InboxMessageView,
    type InboxRequestQuery,
    type InboxRequestRow,
    type InboxResult,
    type InboxSendInput,
    type InboxSendResult,
    InboxService,
    type InboxServiceDeps,
    type InboxSettleOutcome,
    type InboxSweepResult,
    isReservedInboxId,
    MAX_DELIVERY_ATTEMPTS,
    type MessageEventBus,
    type MessageEventName,
    type MessageEventPayload,
    MessageNotFoundError,
    OPERATOR_INBOX_ID,
    RESERVED_INBOX_IDS,
    RequestKeyConflictError,
    type SendResult,
    SPUR_INBOX_ID,
} from './services/inbox-service';
export { type InlineRunProjectDb, openInlineRunProjectDb } from './services/inline-run-attribution';
// Integrations status/usage assembly (A82 1423)
export {
    type IntegrationsA2aSource,
    type IntegrationsGatewayProbe,
    type IntegrationsMcpSource,
    type IntegrationsRequestContext,
    IntegrationsService,
    type IntegrationsServiceDeps,
    type IntegrationsSources,
} from './services/integrations-service';
export {
    acquireExclusiveJob,
    getExclusiveJobOwner,
    HISTORY_PRODUCER_EXCLUSIVE_KEY,
    historyProducerExclusiveKeyFor,
    isExclusiveJobActive,
    releaseExclusiveJob,
} from './services/job-exclusion-guard';
export type { JobWorkerConsumer, JobWorkerServiceOptions } from './services/job-worker-service';
export { JobHandlerRegistry, JobWorkerService } from './services/job-worker-service';
// Workflow and manifest tools exposed over MCP (feature B91, tasks 1381 & 1447)
export { MCP_BUILTIN_TOOL_NAMES, MCP_BUILTIN_TOOL_VERBS } from './services/mcp-builtin-tools';
export {
    buildManifestArgv,
    MANIFEST_MAX_STDOUT_BYTES,
    MANIFEST_MAX_STRING_ARG_LENGTH,
    MANIFEST_STDERR_TAIL_CHARS,
    MANIFEST_TOOL_NAME_PATTERN,
    ManifestInvalidArgumentsError,
    type ManifestTool,
    type ManifestToolAnnotations,
    type ManifestToolParam,
    manifestAnnotationsSchema,
    manifestParamSchema,
    manifestSchema,
    manifestToolDescriptor,
    manifestToolEntrySchema,
    type ResolveManifestToolsInput,
    resolveManifestTools,
} from './services/mcp-manifest-tools';
// Project MCP namespace resolution (feature B91, task 1380)
export {
    type McpNamespace,
    type McpNamespaceSource,
    resolveMcpNamespace,
} from './services/mcp-namespace';
export {
    type ExposedWorkflowTool,
    type McpExposureIssue,
    type McpExposureReason,
    type ResolvedProjectMcpTools,
    resolveExposedWorkflowTools,
    resolveProjectMcpTools,
    resolveProjectWorkflowTools,
    type WorkflowMcpParamSpec,
    workflowToolDescriptor,
    workflowToolName,
} from './services/mcp-workflow-tools';
// 1333 (ADR-148): the named-member delivery ladder — one definition for the run path and doctor.
export {
    dispatchToNamedMember,
    type MemberDispatchDeps,
    type MemberDispatchResult,
    memberDelivery,
    resolveMemberAddress,
} from './services/member-dispatch';
export type {
    MemberAgentProcess,
    MemberSessionDeps,
    MemberSessionMode,
    MemberSessionResetReason,
} from './services/member-session';
export {
    MAX_CONSECUTIVE_FAILED_DRAINS,
    MemberSession,
    selectsPersistentStdinDispatch,
} from './services/member-session';
export {
    type ParallelSupervisorHandle,
    type ParallelSupervisorOptions,
    superviseParallel,
} from './services/parallel-supervisor';
export type {
    EnsurePipelineRunLinkOptions,
    EnsurePipelineRunLinkResult,
} from './services/pipeline-run-link';
export { ensurePipelineRunLink, TASK_FORWARD_CHAIN } from './services/pipeline-run-link';
export {
    PlanningDocumentError,
    PlanningDocumentService,
} from './services/planning-document-service';
export { BusPlanningEventEmitter, type PlanningEventMap } from './services/planning-events';
export type { PlanningReadiness, PlanningReadinessContext } from './services/planning-readiness';
export { PlanningReadinessService } from './services/planning-readiness';
export {
    assertPlanningSnapshotComplete,
    type PlanningDiagnostic,
    type PlanningFeatureRecord,
    type PlanningSnapshot,
    type PlanningTaskEdgeSnapshot,
    type PlanningTaskRecord,
    readPlanningSnapshot,
} from './services/planning-snapshot';
export type {
    CapturingEmitter,
    EntityRef,
    EventEmitter,
    LifecyclePort,
    NoopEventEmitter,
    PlanningEvent,
    PlanningEventName,
    PlanningWriteServiceOptions,
    SchemaLifecyclePort,
    TransitionResult,
    WriteResult,
} from './services/planning-write-service';
export { PlanningWriteService } from './services/planning-write-service';
export { type PluginListEntry, PluginService } from './services/plugin-service';
export {
    AGENT_ANCESTOR_MAX_HOPS,
    AGENT_EXECUTABLE_NAMES,
    createPsProcessIdentityReader,
    findAgentAncestor,
    type ProcessFingerprint,
    type ProcessIdentity,
    type ProcessIdentityReader,
    parseProcessIdentity,
    sameProcess,
} from './services/process-identity';
export type {
    OsProcessRow,
    ProcessInspector,
} from './services/process-inspector';
export {
    createPsProcessInspector,
    PS_LIST_ARGV,
    parseEtimeToSeconds,
    parsePsOutput,
    UnsupportedProcessPlatformError,
} from './services/process-inspector';
export type {
    ProcessInventoryRow,
    ProcessInventoryServiceOptions,
    ProcessInventorySnapshot,
    ProcessInventorySource,
    SupervisorOverlayEntry,
} from './services/process-inventory-service';
export { ProcessInventoryService } from './services/process-inventory-service';
export { listProjectFiles, ProjectFilesError, previewProjectFile } from './services/project-files';
export {
    createGatewayHandler,
    GATEWAY_START_LOG,
    type GatewayDeps,
    type GatewayEdgeOptions,
    type GatewayMcpRoute,
    isGatewayAnswering,
    type McpGatewayRegistry,
    type McpGatewayTool,
    probeGatewayPort,
    setGatewayProbeForTests,
} from './services/project-gateway';
export {
    type ProjectOutcome,
    type ProjectOutcomeDeps,
    type ProjectOutcomeWindow,
    summarizeProjectOutcome,
} from './services/project-outcome';
export {
    classifyPortBindError,
    findListeningPid,
    isLocalHost,
    isPortAvailable,
    isPortLive,
    normalizeProjectPath,
    type PidFinder,
    type PortProbe,
    type PortProbeResult,
    type ProcessKiller,
    ProjectRegistry,
    portBindingAvailable,
    probePort,
    type RefreshProjectsOptions,
    type RefreshProjectsResult,
    sendSignalToPid,
    setPortProbeForTests,
    setProcessHelpersForTests,
    type TerminatedProcessInfo,
} from './services/project-registry';
export { acquireProjectServerOwner, type ProjectServerOwner } from './services/project-server-owner';
export {
    assertProjectServerAvailable,
    type DetachedServeChild,
    type DetachedServeSpawn,
    type DetachedServeSpawnOptions,
    defaultResolveOwnerPort,
    type ProjectStartOptions,
    type ProjectStartResult,
    resolveSpurServeCommand,
    type StartGatewaySupervisorOptions,
    type StartGatewaySupervisorResult,
    setDetachedServeSpawnForTests,
    startGatewayViaSupervisor,
    startRegisteredProject,
} from './services/project-start';
export {
    type StopRegisteredProjectOptions,
    type StopRegisteredProjectResult,
    setProjectStopFetchForTests,
    stopRegisteredProject,
} from './services/project-stop';
export {
    collectProjectsView,
    PROJECTS_VIEW_TIMEOUT_MS,
    type ProjectEventSummary,
    type ProjectViewRow,
    type ProjectViewState,
} from './services/projects-summary';
export {
    type CoverageThreshold,
    captureGateGitTree,
    type GitTreeCapture,
    type LightScope,
    lightScope,
    parseCoverageThreshold,
    readReceiptEvidenceStatus,
    readReceiptStatus,
    readWorkspaceGraph,
    scanCoverageShortfalls,
    type WorkspaceGraph,
} from './services/quality-gate';
export {
    type Colorize,
    type FailOnSeverity,
    type RuleEvaluateOptions,
    type RuleEvaluationServiceResult as RuleEvaluationResult,
    type RuleEvaluationServiceResult,
    type RuleListEntry,
    type RuleListFileEntry,
    type RuleListPresetEntry,
    type RuleListServiceResult,
    type RuleListServiceResult as RuleListResult,
    RuleService,
    type RuleServiceContext,
    type RuleServiceOutput,
    type RuleTraceDetail,
    type RuleTraceEvaluation,
    type RuleTraceRun,
    type RuleValidateOptions,
    type RuleValidateServiceResult as RuleValidateResult,
    type RuleValidateServiceResult,
} from './services/rule-service';
export {
    AGENT_SESSION_SOURCES,
    RunSessionObserver,
    type RunSessionObserverOptions,
    type RunSessionOverlapRegistry,
    type RunSessionWatermark,
} from './services/run-session-observer';
export {
    resolveRunRecordDir,
    runArtifactsDir,
    runSessionsDir,
    runStoragePaths,
} from './services/run-storage';
export type {
    RunStoreAction,
    RunStoreDetail,
    RunStoreListEntry,
    RunStoreListQuery,
    RunStoreListResult,
    RunStorePhase,
    RunStoreServiceContext,
    RunStoreTransition,
    RunStoreWbsLink,
} from './services/run-store-service';
export {
    clampRunStoreLimit,
    decodeRunListCursor,
    encodeRunListCursor,
    RUN_STORE_LIST_DEFAULT_LIMIT,
    RUN_STORE_LIST_MAX_LIMIT,
    RUN_STORE_WBS_DEFAULT_LIMIT,
    RUN_STORE_WBS_MAX_LIMIT,
    RunStoreBadCursorError,
    RunStoreNotFoundError,
    RunStoreService,
    summarizeActionResult,
} from './services/run-store-service';
export type {
    SchedulerCustomJobDeps,
    SchedulerCustomJobPayload,
} from './services/scheduler-custom-job-service';
export {
    handleSchedulerCustomJob,
    isSchedulerCustomActiveConflict,
    resolveSchedulerCustomTimeoutMs,
    resolveSchedulerJobTimeoutMs,
    SCHEDULER_CUSTOM_ACTIVE_INDEX,
    SCHEDULER_CUSTOM_JOB,
    SCHEDULER_CUSTOM_TIMEOUT_MS,
    schedulerJobTimeoutEnvName,
    validateSchedulerCustomJobPayload,
} from './services/scheduler-custom-job-service';
export {
    defaultSearchDeps,
    RG_INSTALL_HINT,
    type SearchDeps,
    SearchError,
    scopeGlobs,
    searchProject,
    searchStatus,
    ZG_INDEX_HINT,
    ZG_INSTALL_HINT,
    ZG_REFRESH_HINT,
} from './services/search';
export { buildZgArgs, parseZgQuery, parseZgStatus, ZgOutputError } from './services/search-zg';
export type { LoadSectionMatrixOptions } from './services/section-matrix-loader';
export { loadSectionMatrix } from './services/section-matrix-loader';
export {
    type CommandResult,
    defaultRunCommand,
    INSTALL_TOOLS,
    type InstallReport,
    type InstallStep,
    type InstallStepState,
    type InstallTool,
    installSelf,
    type RunCommand,
    resolveBundledMarketplaceDir,
    type SelfInstallContext,
} from './services/self-install';
export {
    collectSelfStatus,
    installationProvenance,
    SELF_STATUS_DEADLINE_MS,
    type SelfStatusAggregate,
    type SelfStatusContext,
    type SelfStatusOverallState,
    type SelfStatusScope,
    type SelfStatusSection,
    type SelfStatusSections,
    type SelfStatusState,
} from './services/self-status';
export { shQuote } from './services/shell-quote';
export {
    BUILTIN_CLAUDE_COMMANDS,
    type DiscoveredPlugin,
    type DiscoverPluginsOptions,
    deduceCommandCategory,
    discoverEnabledClaudePlugins,
    type GenerateSlashCommandsFileResult,
    type GenerateSlashCommandsOptions,
    generateSlashCommands,
    generateSlashCommandsFile,
    getBuiltinClaudeCommands,
    loadSlashCommands,
    type ScanMarkdownOptions,
    type SlashCommandCategory,
    type SlashCommandItem,
    type SlashCommandsFile,
    SlashCommandsService,
    scanMarkdownCommands,
} from './services/slash-commands-service';
export {
    acceptsRow,
    evaluateSpurOpDone,
    findSpurOpRow,
    opSkillId,
    parseStoredSpurOp,
    renderSpurOp,
    SPUR_OP_MEDIA_TYPE,
    SPUR_OP_REGISTRY,
    SPUR_OP_SCHEMA_ID,
    SPUR_OP_TYPES,
    type SpurOp,
    type SpurOpDone,
    type SpurOpDoneDeps,
    type SpurOpDoneResult,
    type SpurOpFlag,
    type SpurOpMutation,
    SpurOpPayloadSchema,
    type SpurOpRefusal,
    type SpurOpRefusalCode,
    type SpurOpRow,
    SpurOpSchema,
    type SpurOpType,
    type SpurOpValidation,
    validateAcceptGlobs,
    validateSpurOp,
    workForRow,
} from './services/spur-op';
// Persisted rest/GTD strategy runtime (0838)
export {
    DEFAULT_STRATEGY,
    type DispatchHold,
    type DispatchHoldReason,
    FLEET_AUTO_TAG,
    gtdStrategy,
    type ResumeReport,
    restStrategy,
    STRATEGIES,
    type Strategy,
    type StrategyContext,
    type StrategyName,
    type StrategyResult,
    StrategyRuntime,
    type StrategyRuntimeContext,
} from './services/strategy-runtime';
export {
    type ClassifiedLedger,
    classifySupervisorLedger,
    readSupervisorLedger,
    runStopLadder,
    type StopLadderResult,
    type StopLadderTarget,
    type SupervisedEntry,
    type SupervisedEntryKind,
    stopPidWithLadder,
    userGatewayLedgerPath,
    writeSupervisorLedger,
} from './services/supervisor-ledger';
export type {
    AgentLifecycleEventPayload,
    ProcessEntry,
    ProcessEventBus,
    ProcessEventPayload,
    ProcessFrame,
    SupervisorOptions,
} from './services/supervisor-service';
export {
    type GatewaySupervisedRow,
    SUPERVISOR_RUN_MARKER,
    type SupervisedRow,
    SupervisorService,
} from './services/supervisor-service';
export type {
    SystemEventCatchAll,
    SystemEventCatchAllSinkOptions,
    SystemEventSink,
} from './services/system-event-catch-all';
export {
    createSystemEventCatchAllSink,
    GENERIC_SYSTEM_EVENT_RENDERER,
    genericSystemEventCatalogEntry,
    installSystemEventCatchAll,
    SYSTEM_EVENT_UNCATALOGED_WARN_EVENT,
} from './services/system-event-catch-all';
export type { SystemEventEmitterLogger } from './services/system-event-emitter';
export { SystemEventEmitter } from './services/system-event-emitter';
export type {
    SystemEventAction,
    SystemEventActionKind,
    SystemEventCorrelationContext,
    SystemEventEnvelopeV2,
    SystemEventProducerPackage,
    SystemEventProjectContext,
    SystemEventRemediationKind,
    SystemEventSeverity,
} from './services/system-event-envelope';
export {
    FOLLOW_POLL_INTERVAL_MS,
    type FollowSystemEventsOptions,
    followSystemEventsAfter,
} from './services/system-event-follow';
export type { SystemEventRetentionConfig } from './services/system-event-retention';
export {
    DEFAULT_SYSTEM_EVENT_RETENTION_QUOTA,
    resolveRetentionQuotas,
} from './services/system-event-retention';
export {
    extractSystemEventActor,
    extractSystemEventCorrelation,
    type PlanningEventBus,
    registerSystemEventTap,
    type SystemEventBus,
    type SystemEventCorrelation,
    type SystemEventTap,
} from './services/system-event-tap';
export type {
    SystemEventCatalogEntry,
    SystemEventCatalogMetadata,
    SystemEventMetadataField,
    SystemEventName,
    SystemEventPayloadPolicy,
    SystemEventSource,
    SystemEventTablePresentationInput,
} from './services/system-events';
export {
    buildSystemEventEnvelope,
    humanStepLabel,
    humanWorkflowTitle,
    isSystemEventEnvelopeV2,
    looksLikeOpaqueId,
    normalizeSystemEventPayload,
    PLANNING_EVENT_NAMES,
    projectStoredSystemEventEnvelope,
    projectTablePresentation,
    SYSTEM_EVENT_CATALOG,
    SYSTEM_EVENT_CATALOG_METADATA,
    SYSTEM_EVENT_ENVELOPE_SCHEMA_VERSION,
    SYSTEM_EVENT_NAMES,
    SYSTEM_EVENT_PERSISTED_NAMES,
    SYSTEM_EVENT_PREFIXES,
    SYSTEM_EVENT_STREAMED_NAMES,
    systemEventCatalogEntry,
    systemEventProjectContext,
} from './services/system-events';
export type { AttributeSessionsInput } from './services/task-attribution';
export { attributeSessions } from './services/task-attribution';
export type { CheckFindings, CheckResult as TaskCheckResult, SectionMatrix } from './services/task-check';
export { TaskCheckService } from './services/task-check';
export type { TaskFileHit, TaskFolderSource } from './services/task-locator';
export { TaskLocator } from './services/task-locator';
export {
    computePlanningDigest,
    DEFAULT_READY_PREPARE_TIMEOUT_MS,
    extractBatchArray,
    PLANNING_DIGEST_SECTIONS,
    prepareBatchTaskReady,
    prepareCreatedTaskReady,
    READY_CHECKLIST_IDS,
    READY_DONE,
    READY_SKIPPED,
    type ReadinessOutcome,
    type ReadyAgentPort,
    type ReadyCheckRow,
    type ReadyEvidenceArtifact,
    type ReadyEvidenceTask,
    type ReadyPostCheck,
    type ReadyTaskPort,
    readyRefineAllCommand,
    readyRefineCommand,
    TaskPreparationError,
    type TaskPreparationStage,
    verifyReadyChecks,
} from './services/task-readiness';
export type {
    RecordOptions,
    RecordResult,
    VerdictCheck,
    VerdictRequirement,
    VerifyVerdict,
} from './services/task-record';
export {
    isEmptyRecordSolution,
    isRecordAuthoredReview,
    isRecordAuthoredSolution,
    listUntrackedFiles,
    parseTesting,
    parseVerdict,
    readVerdict,
    renderReview,
    renderSolutionFromDiff,
    renderTesting,
    resolveDiffBase,
} from './services/task-record';
export type {
    CapturedReceiptRow,
    CaptureReviewEvidenceInput,
    DeclaredCriteria,
    ReviewEvidenceEntry,
    ReviewEvidenceKind,
    ReviewEvidenceManifest,
    TypedReviewCert,
    TypedReviewRow,
    TypedReviewValidation,
    ValidateTypedReviewInput,
} from './services/task-review-evidence';
export {
    canonicalRowId,
    captureReviewEvidence,
    captureTestEntries,
    declaredCriteria,
    parseTypedReviewCert,
    REVIEW_EVIDENCE_SCHEMA_VERSION,
    TYPED_REVIEW_CERT_SCHEMA_VERSION,
    validateTypedReview,
} from './services/task-review-evidence';
export type {
    TaskScaffoldContext,
    TaskScaffoldOptions,
    TaskScaffoldResult,
} from './services/task-scaffold';
export { TaskScaffoldService } from './services/task-scaffold';
export type {
    FolderConfig,
    ParentWireResult,
    SectionMutationResult,
    TaskActionJob,
    TaskActionName,
    TaskActionResult,
    TaskFoldersConfig,
    TaskServiceContext,
    TaskShowResult,
    TaskShowSectionEntry,
    TaskShowSectionsResult,
    TaskSummary,
} from './services/task-service';
export {
    DependencyMutationError,
    DuplicateFollowUpError,
    ParentFeatureStatusError,
    SectionMutationError,
    TASK_ACTION_COMMANDS,
    TaskCandidateInvalidError,
    TaskService,
    WbsCollisionError,
} from './services/task-service';
export type {
    GuardedTransitionDeps,
    GuardedTransitionInput,
    GuardedTransitionResult,
    TransitionCheckGate,
} from './services/task-transition';
export { canonicalStatusOrRaw, transitionTaskGuarded } from './services/task-transition';
export type { BatchAggregation, BatchTaskOutcome, BatchTaskResult } from './services/task-verdict';
export {
    aggregateBatchVerdicts,
    classifyTaskOutcome,
    deriveVerdict,
    finalizeVerdictRows,
} from './services/task-verdict';
export type {
    TokenLedgerServiceOptions,
    ToolUseEvent,
    ToolUseEventType,
    ToolUseSnapshot,
    ToolUseSnapshotOptions,
} from './services/token-ledger-service';
export {
    clampToolUseLimit,
    parseLedgerLine,
    TOKEN_LEDGER_DEFAULT_LIMIT,
    TOKEN_LEDGER_MAX_LIMIT,
    TOKEN_LEDGER_RELATIVE_PATH,
    TokenLedgerService,
    tailTokenLedgerFile,
} from './services/token-ledger-service';
export type {
    TokenLedgerWatcherOptions,
    TokenLedgerWatchListener,
} from './services/token-ledger-watcher';
export { TokenLedgerWatcher } from './services/token-ledger-watcher';
export {
    createLoopWarmPool,
    type WarmPoolSweep,
    type WarmSessionKey,
    type WarmSessionLease,
    WarmSessionPool,
    type WarmSessionPoolDeps,
    warmPoolHolder,
} from './services/warm-session-pool';
export { createWarmTurnDispatcher, type TurnSessionBinding } from './services/warm-turn-dispatch';
export { reapIfWorkerLost } from './services/workflow-clean-ops';
export {
    type WorkflowMemberContinuationPort,
    WorkflowMemberRunner,
    type WorkflowMemberStageInput,
    type WorkflowMemberStageResult,
} from './services/workflow-member-runner';
export type {
    CleanedRun,
    PausedRun,
    TimelineActionDecision,
    TimelineEvent,
    WorkflowAppServiceContext,
    WorkflowCleanResult,
    WorkflowListEntry,
    WorkflowListResult,
    WorkflowRunResult,
    WorkflowTraceEntry,
    WorkflowTraceFilter,
    WorkflowTraceListResult,
    WorkflowTraceTimeline,
    WorkflowValidateResult,
} from './services/workflow-service';
export {
    InvalidWorkflowRunIdError,
    type ResolvedWorkflowDefinition,
    type ResolveWorkflowDefinitionOptions,
    type ResolveWorkflowFileResult,
    registeredWorkflowPaths,
    resolveWorkflowDefinition,
    resolveWorkflowFile,
    WorkflowAppService,
    type WorkflowLayer,
    type WorkflowLayerId,
    workflowLayers,
} from './services/workflow-service';
// Fleet worktree lanes (G76 1341): pure path helpers plus the lane lifecycle service
export {
    a2aMemberLane,
    isProjectLane,
    type Lane,
    type LaneAttemptState,
    laneBranch,
    laneForRequestKey,
    lanePath,
    resolveLaneRoot,
    WorktreeLaneService,
    type WorktreeLaneServiceDeps,
} from './services/worktree-lane-service';
export {
    MAX_CITED_RUN_FILES,
    type PersistOutInput,
    type PersistWorktreeRunsEvidenceSkip,
    type PersistWorktreeRunsInput,
    type PersistWorktreeRunsSuccess,
    persistWorktreeRuns,
    runPersistOut,
} from './services/worktree-persist';
// Write-slot lease (0837) over the 0836 claim table
export {
    type ClaimOutcome,
    type ClaimRefusal,
    type DispatchDecision,
    type ResultRef,
    WRITE_SLOT_TTL_MS,
    WriteSlotService,
} from './services/write-slot-service';
export type {
    ActionTraceBoundary,
    ActionTraceFailure,
    ActionTraceFailureRecorder,
    ActionTraceOperation,
    ActionTraceResult,
} from './workflow/action-trace';
export {
    createRunLogTraceFailureRecorder,
    createWorkflowActionTraceWriter,
    RunRowNotFoundError,
    WorkflowActionTraceWriter,
    withActionTrace,
} from './workflow/action-trace';
export { AgentRunActionRunner } from './workflow/actions/agent-run';
export { childProcessEnv } from './workflow/actions/child-env';
export { CommandGateActionRunner, type CommandGateOptions } from './workflow/actions/command-gate';
// Non-pausing decide action (0941, ADR-125); catalog-reference form (task 1094)
export {
    CatalogDecideOptionsSchema,
    DECIDE_KIND,
    type DecideActionDeps,
    DecideActionRunner,
    DecideOptionsSchema,
    type InlineDecideOptions,
    InlineDecideOptionsSchema,
    isCatalogDecideOptions,
} from './workflow/actions/decide';
export { FileExistsActionRunner } from './workflow/actions/file-exists';
export { FileReadActionRunner } from './workflow/actions/file-read';
export { FileReadIntoVarActionRunner } from './workflow/actions/file-read-into-var';
export { HitlConfirmActionRunner } from './workflow/actions/hitl-confirm';
export { HitlInputActionRunner } from './workflow/actions/hitl-input';
export { RuleCheckActionRunner } from './workflow/actions/rule-check';
export { RunArtifactActionRunner, type RunArtifactOptions } from './workflow/actions/run-artifact';
export {
    createShellOutputRedactor,
    SHELL_OUTPUT_TAIL_BYTES,
    utf8SafeByteTail,
} from './workflow/actions/shell';
// Workflow built-in action runners
export { registerSpurBuiltins, type SpurWorkflowBuiltinsOptions } from './workflow/builtins';
export {
    canonicalJsonStringify,
    computeDefinitionDigest,
    extractResolvedWorkflowFacts,
} from './workflow/composition-baseline';
export {
    DECIDE_EVIDENCE_MAX_CHARS,
    DEFAULT_MIN_CONFIDENCE,
    type DecideDegradedReason,
    type DecideDeps,
    type DecideMethod,
    type DecideOptions,
    type DecideResult,
    NOUL_YES_THRESHOLD,
    runDecide,
} from './workflow/decide';
export {
    createDecisionHitlResponder,
    type DecisionConfig,
    type DecisionEvaluationResult,
    type DecisionEvaluator,
    type DecisionHitlOptions,
    type DecisionMode,
    type DecisionOutcome,
    type DecisionProvenance,
    type DecisionReason,
    evaluateDecision,
    parseDecisionConfig,
    resolveDecision,
} from './workflow/decision-hitl-responder';
export {
    computeDecisionReadiness,
    type DecisionReadiness,
} from './workflow/decision-readiness';
export {
    buildEscalationPacket,
    decisionKindForGate,
    ESCALATION_PACKET_SCHEMA_VERSION,
    type EscalationDecisionKind,
    type EscalationPacket,
    escalationFingerprint,
    extractProofDigest,
    renderEscalationMarkdown,
} from './workflow/escalation-packet';
export {
    EXTERNAL_JOB_POLL_JOB,
    type ExternalJobPollHandlerDeps,
    type ExternalJobPollOutcome,
    type ExternalJobPollPayload,
    type ExternalPauseSettlement,
    enqueueExternalJobPoll,
    externalJobLaunchWorkdir,
    externalJobPauseAt,
    externalJobResumeArgs,
    handleExternalJobPoll,
    rearmDelayMs,
    settleExternalPause,
} from './workflow/external-job-settle';
export {
    EXTERNAL_JOB_LIST_LIMIT,
    type ExternalJobListRow,
    ExternalJobStore,
    externalJobKey,
    listExternalJobs,
    readExternalJob,
    readExternalJobs,
} from './workflow/external-job-store';
export type {
    CompleteFeatureReceiptOptions,
    FeatureReceiptPaths,
    FeatureReceiptRejection,
    FeatureReceiptRunPort,
    FeatureReceiptStatus,
    FeatureReceiptValidation,
    FeatureVerificationReceipt,
    FeatureVerifierIdentity,
    StartFeatureReceiptOptions,
    ValidateFeatureReceiptOptions,
} from './workflow/feature-verification-receipt';
export {
    captureFeatureReceiptDigest,
    completeFeatureVerificationReceipt,
    DEFAULT_FEATURE_VERIFICATION_CMD,
    FEATURE_RECEIPT_SCHEMA_VERSION,
    FEATURE_VERIFIER_DEFINITION,
    featureReceiptPaths,
    isProofCaptureError,
    startFeatureVerificationReceipt,
    validateFeatureVerificationReceipt,
} from './workflow/feature-verification-receipt';
export {
    createFeatureLookup,
    type FeatureSpec,
    type FeatureSpecLookup,
    type FeatureVerificationRunInput,
    type FeatureVerificationRunResult,
    runFeatureVerification,
} from './workflow/feature-verification-run';
export { FRESH_SESSION_ROLES, freshReviewerAvailable } from './workflow/fleet-dispatch';
export { type FleetPhaseEmit, runFleetWorkItem, writeFleetWorkItem } from './workflow/fleet-work-item';
export {
    parseSpurHandoff,
    SPUR_HANDOFF_SCHEMA_ID,
    type SpurHandoffV1,
    SpurHandoffV1Schema,
} from './workflow/handoff-schema';
export {
    type FinalizeIdeaHandoffOptions,
    type FinalizeIdeaHandoffResult,
    finalizeIdeaHandoff,
} from './workflow/idea-handoff';
export {
    type IdeaHandoffCliEnv,
    type IdeaHandoffCliOutcome,
    runIdeaHandoffCli,
} from './workflow/idea-handoff-cli';
// Workflow-eval measurement servicing for measured improvement (1542)
export {
    type ServiceWorkflowEvalRequestOptions,
    type ServiceWorkflowEvalResult,
    serviceWorkflowEvalRequest,
    WorkflowEvalRequestRefusal,
} from './workflow/improvement/workflow-eval/service';
export {
    FEATURE_LIFECYCLE_PROFILE,
    LifecycleAdapter,
    type LifecycleAdapterOptions,
    type LifecycleProfile,
    reconcileExistingLifecycleRow,
    TASK_LIFECYCLE_PROFILE,
} from './workflow/lifecycle-adapter';
export {
    classLine,
    esc,
    type RenderWorkflowMermaidOptions,
    renderWorkflowMermaid,
} from './workflow/mermaid-render';
// Workflow observability — per-step event stream for the board / live consumers
export {
    createWorkflowEventIdentity,
    decorateWorkflowEvent,
    ObservableWorkflowAdapter,
    type WorkflowActionFinishedEvent,
    type WorkflowActionMetadata,
    type WorkflowActionStartedEvent,
    type WorkflowEventIdentity,
    type WorkflowObservabilityBus,
    type WorkflowObservabilityEventMap,
    type WorkflowPhaseEvent,
    type WorkflowRunFinalizedEvent,
    type WorkflowRunStartedEvent,
    type WorkflowTransitionEvent,
} from './workflow/observability';
export {
    assertNotNested,
    configureEvalRoots,
    type EvalFixtureSelection,
    type EvalManifestFixture,
    EvalNestingError,
    type EvalOptions,
    type EvalOutcome,
    type EvalPlan,
    type EvalRoots,
    type EvalSplit,
    type EvalSplitSelection,
    EvalUsageError,
    evalPipeline,
    planEval,
    resolveEvalFixture,
    resolveEvalManifest,
    selectEvalFixtures,
} from './workflow/pipeline-eval';
// Phased plan projection — def→two-layer A-Z/1-9 plan from `display` annotations (1104)
export {
    type BatchTask,
    buildBatchPlan,
    buildPhasedPlan,
    hostStatus,
    hostText,
    insertOnEntry,
    type PhasedPlanItem,
    planChild,
    planLetter,
    taskPhaseChildren,
    validatePhaseTable,
} from './workflow/plan-projection';
export {
    type FollowWorkflowProgressOptions,
    followWorkflowProgress,
    getLatestSystemEventSequence,
} from './workflow/progress-follow';
export {
    type ProjectWorkflowProgressOptions,
    projectExternalJobs,
    projectWorkflowProgress,
    type WorkflowActionAttempt,
    type WorkflowActionProgress,
    type WorkflowArtifactRef,
    type WorkflowExternalJobView,
    type WorkflowNextTransition,
    type WorkflowProgressDiagnostic,
    type WorkflowProgressProjection,
    type WorkflowStateProgress,
    type WorkflowTransitionProgress,
} from './workflow/progress-projection';
export type {
    PromotionCheckFinding,
    PromotionOutcome,
    PromotionRoots,
    WorkflowCandidatesConfig,
    WorkflowRetirementRecord,
} from './workflow/promotion-commands';
export {
    CANDIDATES_RELATIVE_PATH,
    checkRetirementGuard,
    checkWorkflowPromotion,
    configurePromotionRoots,
    countAgentRunActions,
    countRealTerminalRuns,
    DB_RELATIVE_PATH,
    everTrackedDefinitionNames,
    findParallelDefinitions,
    formatFinding,
    isPastDeadline,
    loadCanonicalAgentRunCounts,
    loadWorkflowCandidates,
    promoteCheck,
    promoteEvaluate,
    promoteResolve,
    saveWorkflowCandidates,
    validateCandidate,
    WORKFLOWS_RELATIVE_DIR,
} from './workflow/promotion-commands';
// Pareto comparison without a candidate record (I623 1494): the lane gate reuses 1487's axes.
export {
    type AgentRunMeasurement,
    type AgentRunStat,
    compareParetoMetrics,
    evaluateCandidate,
    measureAgentRunHistory,
    type ParetoComparison,
    type ParetoMetricSet,
    readAgentRunHistory,
    type WorkflowCandidate,
    type WorkflowCandidateDelta,
    type WorkflowCandidateMeasurement,
    type WorkflowCandidateVerdict,
} from './workflow/promotion-evaluation';
export {
    type ComputeProofInputOptions,
    canonicalizeCheckboxMarkers,
    computeProofInputFingerprint,
    computeProofInputFingerprintDetailed,
    createGitAlternateTree,
    DEFAULT_EXCLUDE_GLOBS,
    extractFeatureProofData,
    extractTaskProofData,
    type FeatureProofData,
    ProofCaptureError,
    ProofInputFingerprint,
    readProofInputContents,
    type TaskProofData,
} from './workflow/proof-input-fingerprint';
export {
    parseReceiptStrict,
    type WorkItemReceipt,
} from './workflow/receipt';
export type { WorkflowRunRecordRead } from './workflow/run-record';
export {
    readWorkflowRunRecord,
    resolveOutputLogConfig,
    resolveWorkflowLogRetentionDays,
} from './workflow/run-record';
export { splitLaunchCommand } from './workflow/split-launch-command';
export {
    readStageHandoff,
    SPUR_STAGE_HANDOFF_SCHEMA_ID,
    type StageHandoff,
    StageHandoffOutcomeSchema,
    StageHandoffSchema,
    selectPredecessors,
    stageHandoffPath,
    writeStageHandoff,
} from './workflow/stage-handoff';
// Fresh-run start state — app-layer early validation + `--from-run` lineage (1072)
export {
    assertStartStateStartable,
    type ContinuedFrom,
    readContinuedFrom,
    StartStateRefusedError,
} from './workflow/start-state';
export {
    parseSteeringPolicy,
    type SteeringAck,
    type SteeringActionPolicy,
    type SteeringCommand,
    type SteeringDecision,
    type SteeringOperation,
    type SteeringRetryPolicy,
    type SteeringSnapshot,
    type SteeringState,
    WorkflowSteeringController,
} from './workflow/steering';
// Workflow step reporter — pure event→line / def→plan formatters for CLI progress (0114)
export {
    buildWorkflowSteps,
    preStartStepIds,
    renderActionHeartbeat,
    renderRunPlan,
    renderStepLine,
    renderWorkflowTodo,
    type StepEvent,
    type StepLineRenderer,
    type StepRenderOptions,
    type WorkflowOutputDetail,
    type WorkflowStep,
} from './workflow/step-reporter';
export {
    BOOKKEEPING_WORKFLOWS,
    type CausalActionFailure,
    type CausalActionTracker,
    classifyTerminalReason,
    createCausalActionContext,
    isBookkeepingWorkflow,
    isTerminalReason,
    TERMINAL_REASONS,
    type TerminalReason,
} from './workflow/terminal-reason';
export { WorkflowTraceWriter } from './workflow/trace-writer';
export {
    assertInventoryIdentity,
    type InventoryStep,
    parseWorkflowInventory,
    renderEventTrace,
    type WorkflowInventory,
} from './workflow/workflow-inventory';
