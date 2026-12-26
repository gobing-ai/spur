// Resource admission facade (D95 / ADR-011): the app layer consumes the lease DAO through this
// package, never `@gobing-ai/ts-db` directly (`ts-db-only-in-domain`).
export {
    type ResourceLease,
    type ResourceLeaseAcquireInput,
    type ResourceLeaseAcquireResult,
    ResourceLeaseDao,
} from '@gobing-ai/ts-db';
export * from './analytics';
export * from './bdd';
export * from './dao';
export {
    type ActiveSchedulerCustomJob,
    type CoalescedEnqueueResult,
    type CoalescedEnqueueSpec,
    type CreateDomainDbOptions,
    createJobQueue,
    createMigratedDb,
    createMigratedDbViaRuntime,
    createQueueConsumer,
    type DatabaseConfig,
    type DbAdapter,
    dbHealthCheck,
    enqueueCoalesced,
    failOrphanedProcessingJobs,
    failStaleSchedulerCustomJob,
    findActiveSchedulerCustomJob,
    findLatestSchedulerCustomJobInWindow,
    findPendingQueueJob,
    type JobQueue,
    latestFailedSchedulerJobs,
    ORPHAN_TERMINATED_LAST_ERROR,
    openExistingDb,
    type PendingQueueJob,
    type QueueConsumer,
    type QueueConsumerConfig,
    type QueueJobKpisResult,
    type QueueJobQueryResult,
    type QueueJobQuerySpec,
    type QueueJobRecord,
    queryQueueJobs,
    queryScheduleLastExecution,
    queueJobKpis,
    type SchedulerCustomJobInWindow,
    type ServerQueueConsumer,
    updatePendingQueueJob,
} from './db';
export * from './envelope';
export {
    createPrivateRegularFileExclusive,
    createPrivateTempDirectorySync,
    type FileLockHandle,
    type PrivateRegularFileRead,
    readPrivateRegularFile,
    readTextFileOrNull,
    removePathSync,
    tryAcquireFileLockSync,
    writePrivateFileAtomic,
} from './local-files';
export * from './maintenance';
export {
    applyCliMigrations,
    CLI_MIGRATION_FILE_MARKER,
    CLI_MIGRATIONS,
    CLI_SCHEMA_SQL,
    type CliMigration,
    DECISION_LOGS_SCHEMA_SQL,
    HISTORY_BOARD_COVERING_INDEXES_SCHEMA_SQL,
    HISTORY_BOARD_QUERY_INDEXES_SCHEMA_SQL,
    HISTORY_BOARD_ROLLUPS_SCHEMA_SQL,
    HISTORY_DIMENSION_MARTS_SCHEMA_SQL,
    HISTORY_RUN_SESSION_SCHEMA_SQL,
    HISTORY_TOOL_CALL_INDEXES_SCHEMA_SQL,
    INBOX_MESSAGES_SCHEMA_SQL,
    loadSqlMigrations,
    QUEUE_JOBS_SCHEMA_SQL,
    SYSTEM_EVENTS_CORRELATION_COLUMNS_SCHEMA_SQL,
    SYSTEM_EVENTS_SCHEMA_SQL,
} from './migrations';
export * from './planning/locks';
export * from './planning/markdown-document';
export * from './planning/rebuild-events';
export * from './planning/schema';
export * from './planning/task-skeleton';
export * from './retention';
export { DOMAIN_SCHEMA_SQL } from './schema';
export * from './stage-registry';
