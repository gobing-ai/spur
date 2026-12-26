# Environment Variables

> The complete inventory of environment variables the Spur product actually reads, grouped by
> contract type. Policy lives in [ADR-120](../00_ADR.md): env vars are a **restricted external
> surface** — a new variable is added only for a real external contract, runtime options belong in
> the project config (`bootstrap.options`) or global config, and every access goes through the
> `@gobing-ai/ts-utils` gateway (`getEnvVar`/`getEnvVars`), never direct `process.env`/`Bun.env`.
> Enforcement: the `env-var-hygiene` rule (error severity, zero exclusions), with raw access
> confined to `packages/config/src/**` and the dependency-free mirrors in `plugins/sp/scripts/`
> (including the hook entries under `plugins/sp/scripts/hooks/`) and `plugins/sp/hooks/`. User-settable variables are documented in `.env.example`.

## Where the values live

The user-settable set has a machine-wide home: `~/.config/spur/.env`, next to `config.yaml` and
seeded from the repository `.env.example` (`cp .env.example ~/.config/spur/.env`). Every `spur`
invocation loads it at boot — the CLI, the macOS LaunchAgent gateway
(`spur self install --daemon`) and the `spur mcp --gateway` bridge — and the loaded values land in
the process environment, so spawned project serves and agents inherit them. Precedence is
plain dotenv: a variable already in the process environment (an explicit `export`, a project
`./.env` loaded by Bun, the LaunchAgent's own `PATH`/`SPUR_GATEWAY_PORT` keys) wins, and the file
only fills the gaps. The file is skipped under `NODE_ENV=test` so the suite never reads an
operator's machine settings.

## Deployment plane (user-settable — see `.env.example`)

| Variable | Read by | Purpose | Default |
| --- | --- | --- | --- |
| `DATABASE_URL` | apps/cli (`context`, `serve`, `maintain`) | Postgres connection string for CLI storage; app workspaces otherwise default to file/SQLite | empty → file/SQLite |
| `NODE_ENV` | config loader, apps/cli, apps/server | Standard Node mode flag; `production` hardens server behavior | `development` |
| `PORT` | apps/cli (`serve`), apps/server | HTTP port for `spur self serve` | `3000` |
| `HOST` | apps/cli (`serve`), apps/server | Bind address for `spur self serve` | `localhost` |
| `SPUR_CORS_ORIGINS` | apps/server (pipeline middleware, worker app) | Comma-separated CORS allow-list for the served web app | empty = same-origin only |
| `SPUR_GATEWAY_ALLOWED_HOSTS` | apps/cli (`serve --gateway`, `self install --daemon`) | Comma-separated public hostnames the one-port gateway admits through its host guard; `spur self install --daemon` bakes the value into the LaunchAgent, so a tunnel hostname survives restarts | empty = loopback and the bind host only (every other Host is 421) |
| `SPUR_GATEWAY_PORT` | apps/cli (`serve --gateway`, `projects pair/unpair`), packages/app (self-status) | One-port gateway listener port; also the default peer-listener port (`server.gateway.peerPort` overrides) and the local gateway target for pairing CLI commands | `3000` |
| `SPUR_AUTH_TOKEN_ENV` | apps/cli, apps/server, apps/server gateway | NAME of the environment variable holding the unified operator bearer token accepted on MCP, A2A, `/api/*` and the gateway (`server.auth.tokenEnv`) | unset |
| `SPUR_AUTH_LOCAL_API` | apps/cli (`serve --gateway`), apps/server | Policy for uncredentialed strictly-local `/api/*` calls: `require` refuses, explicit `warn` records deprecation events (`server.auth.localApi`) | `require` |
| `SPUR_A2A_ENABLED` | apps/cli, apps/server | Mount the project A2A listener (`server.a2a.enabled`); authenticated by the unified operator token | `false` |
| `SPUR_MCP_ENABLED` | apps/cli, apps/server | Mount the project MCP server and gateway root `/mcp` (`server.mcp.enabled`); authenticated by the unified operator token | `false` |
| `SPUR_MCP_NAMESPACE` | apps/cli, apps/server | Optional project MCP namespace (`server.mcp.namespace`) | unset |
| `SPUR_LOG_LEVEL` | apps/cli, apps/server | Server log level (`trace`…`fatal`) | `info` |
| `SPUR_TELEMETRY_ENABLED` | apps/cli | Anonymous usage telemetry opt-in | `false` |
| `SPUR_TELEMETRY_ENDPOINT` | apps/cli | Telemetry collector (only when enabled) | empty |
| `TYPESAFE_API_KEY` | packages/app workflow HITL DecisionMaker (via the `@gobing-ai/ts-ai-decision` typesafe built-in) | Provider credential for the optional decision policy (ADR-123); never read from project config and never echoed by `spur self status` (which reports only `credentialPresent`) | empty → decision policy defers/delegates |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AUTH_TOKEN` | packages/app decision makers (`clef`) | Account and credential for the `clef` maker; both are required | empty → maker unavailable |
| `GEMINI_API_KEY` | packages/app decision makers (`gemini`) | Credential for the `gemini` maker | empty → maker unavailable |
| `OPENAI_API_KEY` | packages/app decision makers (`openai`) | Credential for the `openai` maker | empty → maker unavailable |
| `KEV_BASE_URL`, `KEV_API_KEY` | packages/app decision makers (`kev-local`) | Server address and optional key for the `kev-local` maker | `http://127.0.0.1:8008`; no key |
| `LAYA_MODEL_DIR` | packages/app decision makers (`laya-local`) | Local model directory for the `laya-local` maker | empty → maker unavailable |
| `SPUR_MCP_TOKEN` | named by `server.auth.tokenEnv`; apps/cli, apps/server | Unified operator bearer token under its default name; `spur self init` generates it in `~/.config/spur/.env` | generated |

> **Retired in G94.** `SPUR_MCP_AUTH_ENV` and `SPUR_A2A_AUTH_ENV` are rejected when present (even empty):
> configuration loading fails with a message naming `server.auth.tokenEnv`. Name the one operator token
> variable in `SPUR_AUTH_TOKEN_ENV` / `server.auth.tokenEnv` instead. The retired config keys
> `server.mcp.authEnv`, `server.a2a.authEnv`, `server.mcp.allowUnauthenticated`,
> `server.a2a.allowUnauthenticated` and `server.allowUnauthenticatedApi` fail loading the same way;
> migrate them to `server.auth.tokenEnv` and `server.auth.localApi`.

## Config-resolution overrides (debug, test, registry paths)

| Variable | Read by | Purpose |
| --- | --- | --- |
| `SPUR_CONFIG_FILE` | config loader | Override the project config file path (`.spur/config.yaml`) |
| `SPUR_CONFIG_DIR` | config loader | Override the `.spur` directory location |
| `SPUR_SKIP_GLOBAL_CONFIG` | config loader | Skip global config resolution (isolation for tests) |
| `SPUR_SKIP_PROJECT_CONFIG` | config loader | Skip project config resolution (isolation for tests) |
| `SPUR_PROJECTS_FILE` | packages/app (projects registry) | Override the multi-project registry path |
| `SPUR_PEERS_FILE` | packages/app (peer store) | Override the paired-peer store path (isolation for tests) |
| `SPUR_SLASH_COMMANDS_FILE` | apps/cli | Override the slash-command surface file |
| `SPUR_GATEWAY_EVENT_LOG` | packages/app (gateway, `spur mcp`) | Override the gateway and MCP bridge event log path (isolation for tests) |
| `SPUR_GLOBAL_RULES_DIR` | apps/cli (`init`), rule service | Override the global rules directory |
| `SPUR_RULES_PATH` | rule service | Override the per-project rules path |

## Execution policy (config-first per ADR-112)

Canonical values live in `bootstrap.options` (`schedulerCustomTimeoutMs`, `schedulerKillGraceMs`,
`historyRefreshTimeoutMs`, `asyncRegisterTimeoutMs`, `agentUsageCaptureTimeoutMs`). The legacy env chain
remains a fallback for the older keys; `agentUsageCaptureTimeoutMs` has no env form (ADR-120). The
per-job contract is still env.

| Variable | Read by | Purpose |
| --- | --- | --- |
| `SPUR_SCHEDULER_CUSTOM_TIMEOUT_MS` | packages/app (execution policy) | Legacy fallback for `schedulerCustomTimeoutMs` |
| `SPUR_HISTORY_REFRESH_TIMEOUT_MS` | packages/app (execution policy) | Legacy fallback for `historyRefreshTimeoutMs` |
| `SPUR_SCHEDULER_KILL_GRACE_MS` | packages/app (bounded child run) | Legacy fallback for `schedulerKillGraceMs` |

## Coverage certification (per-run child contract)

Set by `spur rule certify-coverage` for the command it spawns; a child reads it to write isolated LCOV.

| Variable | Read by | Purpose |
| --- | --- | --- |
| `SPUR_COVERAGE_DIR` | the spawned command (Bun `--coverage-dir`, or your own reporter) | This run's isolated coverage directory; `{coverageDir}` in the argv expands to the same path |
| `SPUR_SCHEDULER_TIMEOUT_<NAME>_MS` | scheduler custom-job service, apps/server (`serve`) | **Live per-job timeout contract** — one timeout per scheduled job name |
| `SPUR_HISTORY_SOURCE_TIMEOUT_MS` | apps/cli (history refresh spawn) | Per-source timeout for a single history refresh run |

## Agent selection & host contracts (set by host tools / user)

| Variable | Read by | Purpose |
| --- | --- | --- |
| `CLAUDE_PROJECT_DIR` | plugin hooks (context, write guard) | Claude Code project root — locates the `.spur` tree from hook context |
| `CLAUDE_CODE_ENTRYPOINT` | plugin hooks (agent hint) | Which Claude Code entrypoint invoked the hook |
| `TERM_PROGRAM` | plugin hooks (agent hint) | Terminal host fallback for agent detection |
| `SPUR_AGENT` | plugin hooks (agent hint) | Explicit agent override; first candidate in detection |
| `SPUR_DEFAULT_AGENT` | plugin hooks (agent hint) | Default agent when no specific one is detected |
| `SPUR_MODEL` | plugin hooks (agent hint) | Model override; first candidate in model resolution |
| `ANTHROPIC_MODEL` | plugin hooks (agent hint) | Model override (Anthropic family) |
| `CLAUDE_MODEL` | plugin hooks (agent hint) | Model override (Claude Code) |
| `OPENAI_MODEL` | plugin hooks (agent hint) | Model override (OpenAI family) |
| `SPUR_BIN_CANDIDATES` | pi guard extension | Colon-separated candidate paths for the `spur` binary |

## Invocation contracts (caller → `spur`)

| Variable | Read by | Purpose |
| --- | --- | --- |
| `SPUR_JSON_ENVELOPE` | packages/app (output envelope), apps/cli | Flag+env contract (ADR-091): wrap output in the machine envelope, equivalent to `--json-envelope` |
| `SPUR_HITL_AUTO_APPROVE` | apps/cli (context, errors, HITL responder) | Auto-approve HITL gates in non-interactive runs |
| `SPUR_CAREFUL` | plugin hooks: `careful-guard.ts` (PreToolUse `Bash`, via `superskill hook run`) and the Pi extension | `off` → skip the destructive-Bash-command confirmation prompt |
| `SPUR_WRITE_GUARD` | plugin hooks: `task-write-guard.ts` (via `superskill hook run`) and the Pi extension | `off` → allow raw Write/Edit on task files (only `off` is recognised) |
| `SPUR_DEBUG` | apps/cli (`serve`) | `1` → include stack traces in served error responses |
| `SPUR_QUALITY_GATE_RETRY_DELAY_MS` | plugin scripts (`quality-gate`) | Retry delay for the quality gate script |
| `SP_DAILY_SUMMARY_NO_PROMPT` | plugin scripts (`daily-summary`) | Suppress the interactive prompt in daily summary |
| `SPUR_ASYNC_WORKER` | apps/cli (`workflow`) | Mark the invocation as an async workflow worker |
| `SPUR_EXPECTED_DEFINITION_DIGEST` | apps/cli (`workflow`) | Workflow-resume guard: child must match the parent's definition digest |
| `SPUR_WORKFLOW_RUN_ACTIVE` | apps/cli (`workflow`) | Guard against nested workflow activation |
| `SPUR_EVAL_PIPELINE_ACTIVE` | scripts (`eval-pipeline`) | Mark an eval-pipeline invocation |
| `SPUR_CLI_PATH` | packages/app (project start) | Explicit CLI path for spawned children |
| `SPUR_HISTORY_REFRESH_CONTEXT` | packages/app (history refresh service) | Serialized per-child refresh context for isolated history workers |
| `SPUR_REQUIRE_COVERAGE_CERT` | packages/app (`coverage-cert` rule evaluator) | `1` → a missing `.coverage/coverage-certification.json` fails the rule instead of SKIPping (Spur's own `test-post-check`); unset → a missing marker SKIPs |

## Parent → child (set by `spur` for spawned processes)

| Variable | Read by | Purpose |
| --- | --- | --- |
| `SPUR_BIN` | plugin scripts (inline run setup, prechecks, feature sync) | Absolute path of the invoking `spur` binary — children re-invoke the same build |
| `SPUR_ROLE` | packages/app (agent service) | Declares the child's coordination role in fleet runs |
| `SPUR_SERVE_URL` | packages/app (supervisor service) | Serve URL handed to supervised children |
| `SPUR_RUN_ID` | packages/app (supervisor, fleet), plugin hooks | Process-generation id for a spawned run |
| `SPUR_SPEC_ID` | packages/app (workflow run vars), plugin lifecycle hooks | Fleet member id set by the supervisor for each member; hooks report lifecycle only when it is set |
| `GIT_INDEX_FILE` | packages/app (workflow proof fingerprint, agent run) | Git's own env var; read to fingerprint staged-tree state in proofs |

## TTY / standard

| Variable | Read by | Purpose |
| --- | --- | --- |
| `NO_COLOR` | apps/cli colors, rule check | Disable ANSI color (the standard contract) |
| `FORCE_COLOR` | apps/cli colors | Force ANSI color even when not a TTY |

## Retired (do not use)

| Variable | Replaced by |
| --- | --- |
| `SPUR_PROVENANCE_OVERRIDE` | `spur task update --provenance-bypass` (audited, task 0902) |
| `SPUR_DIAGNOSTIC_EVENTS` | `bootstrap.options.diagnosticEvents` |
| `SPUR_EVENT_RETENTION_DEFAULT` / `SPUR_EVENT_RETENTION_<NS>` | `bootstrap.options.eventRetentionDefault` / `eventRetentionPrefixes` |
| `SPUR_SCHEDULER_CUSTOM_TIMEOUT_MS`, `SPUR_HISTORY_REFRESH_TIMEOUT_MS`, `SPUR_SCHEDULER_KILL_GRACE_MS` | `bootstrap.options` (still honored as legacy fallback — see above) |
| `RD3_DAILY_SUMMARY_NO_PROMPT` | `SP_DAILY_SUMMARY_NO_PROMPT` |

## Web build (compile-time, not runtime env)

`apps/web` reads `PUBLIC_API_URL` and `DEV` via Astro's `import.meta.env` at build time — they
are baked into the bundle, not read at runtime, and are outside the env-gateway rule's scope.

## Adding a new variable (ADR-120 gate)

Before adding an env var, it must clear **all** of:

1. A real **external contract** requires it (deployment plane, host-tool / parent→child process
   contract, or CI invocation) — with the reason recorded where the variable is defined.
2. It is **not** a design-time/dev-time option (those are constants in source) and **not** a
   runtime option (those go in `.spur/config.yaml` `bootstrap.options` or the global config).
3. The access goes through the `@gobing-ai/ts-utils` gateway; raw access only inside the two
   sanctioned zones (`packages/config/src/**`, `plugins/sp/lib/env.ts`).
4. The user-settable set is updated in `.env.example`, and this inventory gains a row.
