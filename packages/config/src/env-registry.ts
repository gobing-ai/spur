/**
 * Spur environment-variable registry (A86 task 1625).
 *
 * The single catalog of environment variables product code reads: name, category, purpose,
 * default and secret flag. `SPUR_ENV_VARS` keeps its legacy keys/values; every value appears
 * here. Adding a new env read means adding an entry — `env-registry.test.ts` guards it.
 */
export type SpurEnvCategory = 'server' | 'gateway' | 'a2a' | 'mcp' | 'config' | 'quality' | 'telemetry' | 'internal';

/** One registered environment variable with its metadata. */
export interface SpurEnvEntry {
    /** Registry key (stable identifier). */
    key: string;
    /** Exact environment variable name. */
    name: string;
    category: SpurEnvCategory;
    purpose: string;
    default?: string;
    secret: boolean;
    /** Config key this variable overrides, when it maps onto one. */
    configKey?: string;
}

/** The single catalog of environment variables product code reads. */
export const SPUR_ENV_REGISTRY: readonly SpurEnvEntry[] = [
    // ── server ──
    {
        key: 'nodeEnv',
        name: 'NODE_ENV',
        category: 'server',
        purpose: 'Node runtime mode',
        default: 'development',
        secret: false,
    },
    {
        key: 'port',
        name: 'PORT',
        category: 'server',
        purpose: 'HTTP server port',
        default: '3000',
        secret: false,
        configKey: 'server.port',
    },
    {
        key: 'host',
        name: 'HOST',
        category: 'server',
        purpose: 'HTTP server bind host',
        default: 'localhost',
        secret: false,
        configKey: 'server.host',
    },
    { key: 'publicApiUrl', name: 'PUBLIC_API_URL', category: 'server', purpose: 'Public API base URL', secret: false },
    {
        key: 'databaseUrl',
        name: 'DATABASE_URL',
        category: 'server',
        purpose: 'Project database URL',
        default: '.spur/spur.db',
        secret: false,
        configKey: 'database.url',
    },
    {
        key: 'eventRetentionDefault',
        name: 'SPUR_EVENT_RETENTION_DEFAULT',
        category: 'server',
        purpose: 'Default event ledger retention quota',
        secret: false,
    },
    {
        key: 'logLevel',
        name: 'SPUR_LOG_LEVEL',
        category: 'server',
        purpose: 'Log level (debug|info|warn|error)',
        default: 'info',
        secret: false,
        configKey: 'logging.level',
    },

    // ── gateway ──
    {
        key: 'gatewayPort',
        name: 'SPUR_GATEWAY_PORT',
        category: 'gateway',
        purpose: 'One-port project gateway listener port',
        default: '3000',
        secret: false,
        configKey: 'server.gateway.port',
    },
    {
        key: 'gatewayAllowedHosts',
        name: 'SPUR_GATEWAY_ALLOWED_HOSTS',
        category: 'gateway',
        purpose: 'Comma-separated gateway tunnel hostnames',
        secret: false,
        configKey: 'server.gateway.allowedHosts',
    },
    {
        key: 'serveUrl',
        name: 'SPUR_SERVE_URL',
        category: 'gateway',
        purpose: 'Serve base URL handed to child processes',
        secret: false,
    },

    // ── a2a ──
    {
        key: 'a2aEnabled',
        name: 'SPUR_A2A_ENABLED',
        category: 'a2a',
        purpose: 'Enable the A2A listener',
        default: 'false',
        secret: false,
        configKey: 'server.a2a.enabled',
    },
    {
        key: 'authTokenEnv',
        name: 'SPUR_AUTH_TOKEN_ENV',
        category: 'server',
        purpose: 'Name of the env var holding the unified operator bearer token',
        secret: false,
        configKey: 'server.auth.tokenEnv',
    },
    {
        key: 'authLocalApi',
        name: 'SPUR_AUTH_LOCAL_API',
        category: 'server',
        purpose: 'Policy for uncredentialed local /api/* calls (warn|require)',
        default: 'require',
        secret: false,
        configKey: 'server.auth.localApi',
    },

    // ── mcp ──
    {
        key: 'mcpEnabled',
        name: 'SPUR_MCP_ENABLED',
        category: 'mcp',
        purpose: 'Enable the embedded MCP server',
        default: 'false',
        secret: false,
        configKey: 'server.mcp.enabled',
    },
    {
        key: 'mcpNamespace',
        name: 'SPUR_MCP_NAMESPACE',
        category: 'mcp',
        purpose: 'MCP project namespace override',
        secret: false,
        configKey: 'server.mcp.namespace',
    },
    {
        key: 'mcpToken',
        name: 'SPUR_MCP_TOKEN',
        category: 'mcp',
        purpose: 'Default operator bearer token variable named by server.auth.tokenEnv',
        secret: true,
    },

    // ── config / project plumbing ──
    {
        key: 'projectsFile',
        name: 'SPUR_PROJECTS_FILE',
        category: 'config',
        purpose: 'Override the project registry file path',
        secret: false,
    },
    {
        key: 'skipGlobalConfig',
        name: 'SPUR_SKIP_GLOBAL_CONFIG',
        category: 'config',
        purpose: 'Skip the global config layer (project layer only)',
        secret: false,
    },
    {
        key: 'skipProjectConfig',
        name: 'SPUR_SKIP_PROJECT_CONFIG',
        category: 'config',
        purpose: 'Skip the project config layer for unpinned cwd',
        secret: false,
    },
    {
        key: 'globalRulesDir',
        name: 'SPUR_GLOBAL_RULES_DIR',
        category: 'config',
        purpose: 'Override the global rules directory',
        secret: false,
    },
    {
        key: 'rulesPath',
        name: 'SPUR_RULES_PATH',
        category: 'config',
        purpose: 'Override the rules search path',
        secret: false,
    },
    {
        key: 'slashCommandsFile',
        name: 'SPUR_SLASH_COMMANDS_FILE',
        category: 'config',
        purpose: 'Override the slash-commands catalog file',
        secret: false,
    },
    {
        key: 'peersFile',
        name: 'SPUR_PEERS_FILE',
        category: 'config',
        purpose: 'Override the paired-peer store file',
        secret: false,
    },
    {
        key: 'gatewayEventLog',
        name: 'SPUR_GATEWAY_EVENT_LOG',
        category: 'config',
        purpose: 'Override the gateway and MCP bridge event log path',
        secret: false,
    },
    {
        key: 'corsOrigins',
        name: 'SPUR_CORS_ORIGINS',
        category: 'config',
        purpose: 'Allowed CORS origins',
        secret: false,
    },
    {
        key: 'cliPath',
        name: 'SPUR_CLI_PATH',
        category: 'config',
        purpose: 'Spur CLI entrypoint handed to children',
        secret: false,
    },
    {
        key: 'jsonEnvelope',
        name: 'SPUR_JSON_ENVELOPE',
        category: 'config',
        purpose: 'Emit CLI --json output in the envelope form',
        secret: false,
    },
    { key: 'banner', name: 'SPUR_BANNER', category: 'config', purpose: 'Control CLI banner output', secret: false },
    {
        key: 'hitlAutoApprove',
        name: 'SPUR_HITL_AUTO_APPROVE',
        category: 'config',
        purpose: 'Answer approval gates automatically',
        secret: false,
    },
    { key: 'debug', name: 'SPUR_DEBUG', category: 'config', purpose: 'Verbose diagnostic tracing', secret: false },
    {
        key: 'historySourceTimeoutMs',
        name: 'SPUR_HISTORY_SOURCE_TIMEOUT_MS',
        category: 'config',
        purpose: 'Per-source history import timeout (ms)',
        secret: false,
    },
    {
        key: 'historyRefreshTimeoutMs',
        name: 'SPUR_HISTORY_REFRESH_TIMEOUT_MS',
        category: 'config',
        purpose: 'History refresh timeout (ms)',
        secret: false,
    },
    {
        key: 'schedulerCustomTimeoutMs',
        name: 'SPUR_SCHEDULER_CUSTOM_TIMEOUT_MS',
        category: 'config',
        purpose: 'Scheduler custom-job timeout (ms)',
        secret: false,
    },
    {
        key: 'schedulerKillGraceMs',
        name: 'SPUR_SCHEDULER_KILL_GRACE_MS',
        category: 'config',
        purpose: 'Scheduler child kill grace (ms)',
        secret: false,
    },
    {
        key: 'workflowStallMs',
        name: 'SPUR_WORKFLOW_STALL_MS',
        category: 'config',
        purpose: 'Workflow stall detection window (ms)',
        secret: false,
    },
    {
        key: 'improvementCandidateDir',
        name: 'SPUR_IMPROVEMENT_CANDIDATE_DIR',
        category: 'config',
        purpose: 'Improvement candidate artifact directory',
        secret: false,
    },

    // ── quality gate ──
    {
        key: 'requireCoverageCert',
        name: 'SPUR_REQUIRE_COVERAGE_CERT',
        category: 'quality',
        purpose: 'Require a coverage certificate for the post-check rule',
        secret: false,
    },
    {
        key: 'qualityGateRetryDelayMs',
        name: 'SPUR_QUALITY_GATE_RETRY_DELAY_MS',
        category: 'quality',
        purpose: 'Quality gate retry delay (ms)',
        secret: false,
    },
    {
        key: 'gateLockDir',
        name: 'SPUR_GATE_LOCK_DIR',
        category: 'quality',
        purpose: 'Quality gate lock directory',
        secret: false,
    },
    {
        key: 'gateLockPollMs',
        name: 'SPUR_GATE_LOCK_POLL_MS',
        category: 'quality',
        purpose: 'Quality gate lock poll interval (ms)',
        secret: false,
    },
    {
        key: 'gateLockTimeoutMs',
        name: 'SPUR_GATE_LOCK_TIMEOUT_MS',
        category: 'quality',
        purpose: 'Quality gate lock wait timeout (ms)',
        secret: false,
    },
    {
        key: 'coverageDir',
        name: 'SPUR_COVERAGE_DIR',
        category: 'quality',
        purpose: 'Coverage output directory',
        secret: false,
    },

    // ── telemetry ──
    {
        key: 'telemetryEnabled',
        name: 'SPUR_TELEMETRY_ENABLED',
        category: 'telemetry',
        purpose: 'Enable telemetry export',
        default: 'false',
        secret: false,
        configKey: 'telemetry.enabled',
    },
    {
        key: 'telemetryEndpoint',
        name: 'SPUR_TELEMETRY_ENDPOINT',
        category: 'telemetry',
        purpose: 'Telemetry export endpoint',
        secret: false,
        configKey: 'telemetry.endpoint',
    },
    {
        key: 'diagnosticEvents',
        name: 'SPUR_DIAGNOSTIC_EVENTS',
        category: 'telemetry',
        purpose: 'Emit diagnostic events',
        secret: false,
    },

    // ── internal (child-process / run plumbing) ──
    {
        key: 'piProviderEvidence',
        name: 'SPUR_PI_PROVIDER_EVIDENCE',
        category: 'internal',
        purpose: 'Capture OpenCode response identity and measured USD cost for direct Pi JSON runs when set to 1',
        default: '0',
        secret: false,
    },
    {
        key: 'runId',
        name: 'SPUR_RUN_ID',
        category: 'internal',
        purpose: 'Workflow run id handed to child processes',
        secret: false,
    },
    {
        key: 'role',
        name: 'SPUR_ROLE',
        category: 'internal',
        purpose: 'Role of the dispatched child process',
        secret: false,
    },
    {
        key: 'specId',
        name: 'SPUR_SPEC_ID',
        category: 'internal',
        purpose: 'Agent spec id handed to a dispatch',
        secret: false,
    },
    {
        key: 'operation',
        name: 'SPUR_OPERATION',
        category: 'internal',
        purpose: 'Operation call context handed to a dispatched child (JSON)',
        secret: false,
    },
    {
        key: 'asyncWorker',
        name: 'SPUR_ASYNC_WORKER',
        category: 'internal',
        purpose: 'Marks an async workflow worker process',
        secret: false,
    },
    {
        key: 'agentUsageSnapshot',
        name: 'SPUR_AGENT_USAGE_SNAPSHOT',
        category: 'internal',
        purpose: 'Quota snapshot path handed to children',
        secret: false,
    },
    {
        key: 'expectedDefinitionDigest',
        name: 'SPUR_EXPECTED_DEFINITION_DIGEST',
        category: 'internal',
        purpose: 'Workflow definition digest a child must match',
        secret: false,
    },
    {
        key: 'historyRefreshContext',
        name: 'SPUR_HISTORY_REFRESH_CONTEXT',
        category: 'internal',
        purpose: 'Serialized refresh context handed to the child',
        secret: false,
    },
    {
        key: 'workflowRunActive',
        name: 'SPUR_WORKFLOW_RUN_ACTIVE',
        category: 'internal',
        purpose: 'Nested workflow-run refusal marker',
        secret: false,
    },
    {
        key: 'workflowCommand',
        name: 'SPUR_WORKFLOW_COMMAND',
        category: 'internal',
        purpose: 'Detached workflow child command',
        secret: false,
    },
    {
        key: 'workflowArgs',
        name: 'SPUR_WORKFLOW_ARGS',
        category: 'internal',
        purpose: 'Detached workflow child arguments',
        secret: false,
    },
    {
        key: 'improvementPhase',
        name: 'SPUR_IMPROVEMENT_PHASE',
        category: 'internal',
        purpose: 'Improvement campaign phase handed to a child',
        secret: false,
    },
    {
        key: 'provenanceOverride',
        name: 'SPUR_PROVENANCE_OVERRIDE',
        category: 'internal',
        purpose: 'Override recorded provenance',
        secret: false,
    },
    // ── task 1656: caller credentials + claim leases ──
    {
        key: 'callersFile',
        name: 'SPUR_CALLERS_FILE',
        category: 'config',
        purpose: 'Override path of the machine-local per-caller credential registry (0600 JSON, digest-only)',
        secret: false,
    },
    {
        key: 'taskClaimTtlMs',
        name: 'SPUR_TASK_CLAIM_TTL_MS',
        category: 'internal',
        purpose: 'Owner-bound corpus task claim lease TTL in milliseconds (default 120000)',
        default: '120000',
        secret: false,
    },
    {
        key: 'workerClaimTtlMs',
        name: 'SPUR_WORKER_CLAIM_TTL_MS',
        category: 'internal',
        purpose: 'Pull-lane worker claim lease TTL in milliseconds (default 120000)',
        default: '120000',
        secret: false,
    },
];
