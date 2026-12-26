---
kind: design
title: "Configuration and asset contracts"
status: implemented
created_at: 2026-09-09
updated_at: 2026-12-25
related: ["0857", "0858", "0861", "0890"]
tags: [contract, config]
---

# Configuration and asset contracts

Detailed non-UI contracts, indexed by [04 Design](../04_DESIGN.md).
Original section numbers remain stable; unqualified section references resolve through the 04 index.

<a id="2-configuration"></a>

## 2. Configuration

<a id="21-project-config--spurconfigyaml-adr-017"></a>

### 2.1 Project config — `.spur/config.yaml` (ADR-017)

Written by `spur self init`. Single YAML config surface; the legacy `.spur/config.json` project marker is
retired. The merged global+project config (ADR-082) is loaded once at the composition root and
threaded through dispatch; the project-first pick below now describes only which file supplies the
project-shaped `bootstrap:` block to ts-infra: project `.spur/config.yaml` (cwd) → fallback
`~/.config/spur/config.yaml`.

Two top-level concerns:

- **Portable `bootstrap:` block** — consumed by `@gobing-ai/ts-infra` `runNodeApplication`. Shared across
  `spur-cli` and (future) `spur-server`. Keys map 1:1 to ts-infra's `LoggingOptions` /
  `TelemetryOptions` / `DatabaseOptions` / `SchedulerOptions`.
- **Spur-owned keys inside `bootstrap:`** — `bootstrap.modules` is Spur's own declaration list, not
  a ts-infra option; its contract is owned by
  [downstream-board-modules](downstream-board-modules.md) §6, and the field-level mirror in
  `apps/cli/schemas/spur-config.schema.json` stays parity-tested against the zod SSOT.
- **Spur app section** — everything except `bootstrap:`, validated by the single merged
  `spurConfigSchema` in `@gobing-ai/spur-config` (ADR-027; the former CLI-local `SpurAppConfigSchema`
  was folded in). Keys are agent/rules/workflows/redaction/version/name, plus the planning-layer
  `tasks:`/`features:` blocks: `tasks.folders` (path → `{baseCounter, label?}`), `tasks.active`, `tasks.severity` (finding code → `error` | `warning` | `off`),
  `features.dir`. Under `agent`: `default` (default role), `executors` (tier → executor profiles), and
  `roles` (ADR-061 / 0572 — optional closed-vocabulary per-role tier/stage overrides merged per-field
  over the `DEFAULT_AGENT_ROLES` constant; unknown role ids fail config load). `agent.fleet`
  (G65 / 0858) is the project fleet — the ONLY composition carrier and the project-layer-only
  section: `enabled` (default `false`, the single switch `spur self serve` gates fleet resolution and
  autostart on), `strategy` (`rest` | `gtd`, default `rest`; the `FLEET_STRATEGIES` tuple is the
  vocabulary SSOT), `orchestrator` (member local id), `members` (each declaring a role or an
  executor; `enabled: false` preserves its derived id index). It replaced `.spur/fleet.json` (0835)
  and `agent.team` (0857) — a leftover of either fails the load and names `agent.fleet`, and a
  global-layer `agent.fleet` is rejected because a fleet belongs to one project (ADR-116). An invalid
  section lists every issue with its `agent.fleet.*` path. Every finding emitted by task/feature check carries a stable machine code (e.g. `L3.plan-format`, `L4.feature-not-found`) registered in `packages/config/src/finding-codes.ts` (63 codes: L1×3, L2×6, L3×16, L4×33, plus 5 unprefixed codes — `L3.testing-coverage` retired by task 0688, `L3.status-claim-contradiction` retired by task 0691 / ADR-090; `L2.unclosed-code-fence` added by task 1008). `tasks.severity` overrides finding severities or drops findings (`off`) before pass gate evaluation (overrides do not apply to essential codes — see `essential-workflow-checks.md`); unknown codes fail config validation. The dogfood `L4.anchor-subject-mismatch: error` override was removed by task 0688 / ADR-088 (residue after the matcher fix is frozen-legacy warnings, not a worked-down true-positive set). The folder fields tolerate a blank/`null` value (an empty YAML…
  the canonical default. `@gobing-ai/spur-config` is the SSOT; `apps/cli/schemas/spur-config.schema.json`
  mirrors it for editor completion, and the CLI validates the merged config against it at load.
  `apps/cli/tests/config/spur-config-schema-parity.test.ts` fails when a Zod key is missing from it.

Optional root `improvement` is additive. Its `profiles` map is owned by
[goal-first measured improvement](goal-first-measured-improvement.md) §8.1. An absent root keeps
explicit-contract behavior.

`version` is a **string** (YAML must quote it: `"1.1"`). Current recommended value is
`"1.1"` (ADR-033 executor tiers + planning blocks). `"1"` remains accepted; there is no hard
migrator yet. Do not use a bare integer (`version: 2` fails Zod `z.string()`).

```yaml
version: "1.1"
name: <project-name>
bootstrap:
  logging:
    enabled: true
    level: info # debug | info | warn | error
    console: false
    json: false
    file: true
    filePath: .spur/logs/spur.log
  telemetry:
    enabled: false # CLI: off by default (per-invocation latency)
    serviceName: spur
    environment: development
  database:
    enabled: true
    driver: bun-sqlite
    url: .spur/spur.db # ${DATABASE_URL} interpolation supported
  scheduler:
    enabled: false # CLI is run-once; no scheduler
    # jobs: [] # declarative recurring commands, read only under `spur self serve` — §5.2
agent:
  default: coder # default role for `--agent auto` when nothing is declared (0542 R2 — role domain; legacy executor names warn once under shim agent-default-executor)
  executors: # ADR-033 / 0343 — declare tier (capable-1/2/3 quality ladder)
    - name: omp
      agent: omp
      tier: standard
    - name: claude
      agent: claude
      tier: capable-3
  # roles: # ADR-061 / 0572 — optional per-role override on the closed vocabulary (scribe|coder|reviewer|planner);
  #   reviewer: # per-field merge over DEFAULT_AGENT_ROLES (re-tier/re-stage, never invent); unknown role ids fail config load
  #     tier: capable-2
  # default-by-phase:     # REMOVED 0452 — use executor tier + stage model_policy
  #   dev-run: omp
rules:
  paths:
    - .spur/rules/**/*.yaml
workflows:
  paths: [] # extra registered folders only; the project and shared layers are implicit (ADR-113)
  # Task 1720 — repo-relative paths the implement scope guard always admits: an exact file or a
  # `dir/**` prefix. Relative only, no `..`, `*` only as a final `/**`. Absent/empty keeps the
  # task-body-only guard; `.spur/config.yaml` itself is never admitted.
  # implementScopeAllowlist:
  #   - config/test-lanes.json
  #   - docs/help/**
redaction:
  enabled: false
tasks:
  folders:
    docs/tasks: { baseCounter: 0, label: Core } # legacy folders/base_counter absorbed
  active: docs/tasks # default folder for `spur task create`
  severity:
    L3.plan-format: off # rule severity overrides by code (error | warning | off)
features:
  dir: docs/features
```

`${ENV_VAR}` interpolation works via `ts-runtime` `interpolateTree` (used inside
`runNodeApplication`).

The implement scope guard's project-level allowlist is `workflows.implementScopeAllowlist` (task
1720): each entry is a repo-relative exact file or a `dir/**` prefix the guard admits even when the
task body does not name it. An exact entry admits that file only (no new siblings); an absent or
empty list keeps today's task-body-only behavior; an absolute entry, a `..` segment, or a `*`
anywhere except a final `/**` is a config error naming the key and the entry index. An unreadable or
invalid config is an empty list, so the guard stays strict. The config file itself
(`.spur/config.yaml`) is never admitted.

<a id="22-app-config--gobing-aispur-config-zod"></a>

### 2.2 App config — `@gobing-ai/spur-config` (Zod)

Env-derived config (`ln(env)`), consumed by both the CLI context and the server Bun entry:

| Key                  | Env var                   | Default                                                                                                              |
| -------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `database.url`       | `DATABASE_URL`            | `.spur/spur.db`                                                                                                      |
| `server.port`        | `PORT`                    | `3000`                                                                                                               |
| `server.host`        | `HOST`                    | `localhost`                                                                                                          |
| `server.auth.tokenEnv` | `SPUR_AUTH_TOKEN_ENV` | — (NAME of the variable holding the unified operator token accepted on MCP, A2A, `/api/*` and the gateway; never the token value; required when `server.mcp.enabled` or `server.a2a.enabled` is true) |
| `server.auth.localApi` | `SPUR_AUTH_LOCAL_API` | `require` (policy for uncredentialed strictly-local `/api/*` calls: `require` refuses; explicit `warn` succeeds and records one deprecation event per client+route+process) |
| `server.openBrowser` | —                         | `true` (spur self serve only)                                                                                             |
| `server.webDistPath` | —                         | `null` (auto-resolve: cwd `dist/web`, package `web/` next to `spur.js`, binary-adjacent `web/`, monorepo `dist/web`) |
| `server.a2a.enabled` | `SPUR_A2A_ENABLED`        | `false` (A2A listener in `spur self serve`; off mounts no route; authenticated by `server.auth.tokenEnv`)                |
| `server.mcp.enabled`   | `SPUR_MCP_ENABLED`        | `false` (embedded MCP server in `spur self serve` **and** the gateway root `/mcp` — one switch and one token for both, K44 1450; off mounts no route)                                                   |
| `server.mcp.namespace` | `SPUR_MCP_NAMESPACE`      | — (optional project MCP namespace matching `/^[a-z][a-z0-9]{1,15}$/`; invalid value fails config load)               |
| `server.gateway.port`  | `SPUR_GATEWAY_PORT`       | `3000` (shared by the gateway and its stdio bridge)                                                                      |
| `server.gateway.peerPort` | —                     | gateway port (TLS peer-listener port for machine pairing; set a distinct port when the plain gateway binds externally)  |
| `server.gateway.allowedHosts` | `SPUR_GATEWAY_ALLOWED_HOSTS` | `[]` (additional allowed `Host` header entries for the project gateway)                                             |
| `telemetry.enabled`  | `SPUR_TELEMETRY_ENABLED`  | `false`                                                                                                              |
| `telemetry.endpoint` | `SPUR_TELEMETRY_ENDPOINT` | —                                                                                                                    |
| `logging.level`      | `SPUR_LOG_LEVEL`          | `info` (debug\|info\|warn\|error)                                                                                    |

Boolean env vars are parsed strictly (`true/1/yes/on` vs `false/0/no/off`); other values throw.

**G94 retired keys (rejected at load).** `server.mcp.authEnv`, `server.a2a.authEnv`,
`server.mcp.allowUnauthenticated`, `server.a2a.allowUnauthenticated` and
`server.allowUnauthenticatedApi` are no longer schema keys: the raw-layer loader guard rejects any of
them (including `false`/`null`) with every offending path, file and replacement, before merge or
schema validation. The environment selectors `SPUR_MCP_AUTH_ENV` and `SPUR_A2A_AUTH_ENV` are rejected
when present (even empty) in the loader and in `buildConfigFromEnv`. Migrate to
`server.auth.tokenEnv` and `server.auth.localApi`; `agent.fleet[].authEnv` remains valid.

`SPUR_ENV_REGISTRY: readonly { key, name, category, purpose, default?, secret, configKey? }[]`
(`packages/config/src/env-registry.ts`) is the single catalog of environment variables product code
reads: it covers every `SPUR_ENV_VARS` value plus the non-`SPUR_` names above (`NODE_ENV`, `PORT`,
`HOST`, `PUBLIC_API_URL`, `DATABASE_URL`), marks spur-to-child process vars as category `internal`,
and carries each variable's purpose, default and `secret` flag. `packages/config/tests/env-registry.test.ts`
fails when an env read of an unregistered `SPUR_*` name appears in non-test `apps/*/src` or
`packages/*/src` (`SPUR_TEST_*` excluded). Secret values never leave the server: the settings
server module redacts with the configured secret values (`apps/server/src/modules/settings/redact.ts`).

<a id="23-default-config-assets--repo-root-config-adr-015"></a>

### 2.3 Default config assets — repo-root `./config` (ADR-015)

Repo-root `./config` is the single source of truth for all Spur default config, separated from source
code:

```
config/
  rules/
    recommended-pre-check.yaml      # default preset for `spur rule run`
    recommended-post-check.yaml     # stricter dev gate (coverage)
  workflows/                        # the full bundled set after the D66 consolidation (ADR-142)
    task-lifecycle.yaml             # task status state-machine (ADR-022)
    feature-lifecycle.yaml          # feature status state-machine (ADR-022); `verifying` onEnter runs `spur feature verify` (1246)
    task-pipeline.yaml              # task execution pipeline with guards
    idea-pipeline.yaml              # idea → feature → AC → task batch; stops at handoff (1250)
    wrapup-pipeline.yaml            # post-execution wrap-up for one task or a batch; never mutates status (1249)
    history-anatomy.yaml            # diagnostic report over already-imported history (I8, ADR-079)
    delegate-upstream-fix.yaml      # cross-install upstream fix request; tags both ends (1397)
    delegate-install-sync.yaml      # cross-install install sync request; tags both ends (1397)
  tasks/
    section-matrix.yaml             # Section-Status-Matrix for `spur task check` (§7.4)
  transition-shims.json            # transition-shim manifest — removal worklist for the agent-role transition (task 0541, §2.5)
  templates/                        # task/feature/bdd/docs body templates (§8); CLI never hardcodes body content (DD-11)
    task/{standard,feature-impl,issue,review,brainstorm,meta}.md   # one per TASK_VARIANTS entry (§7.3.1); SSOT alignment invariant enforced by init.test.ts
    feature/default.md
    bdd/{gherkin,checklist}.md
    docs/{99_PROJECT_CONSTITUTION,00_ADR,01_PRD,02_ROADMAP,03_ARCHITECTURE,04_DESIGN,05_FEATURES}.md  # doc stubs (task 0088)
  plugins/
    .gitkeep                        # home for future bundled plugins (ADR-012)
```

**Delegation workflows (1397).** `delegate-upstream-fix` and `delegate-install-sync` carry no URL,
project or transport: they name a fleet member (`member`, default `tslibs` / `superskill`) and send one
`agent.run` to it. The member declaration owns reachability — `{ project, member, authEnv }` (or
`{ project, member, tokenCommand }` for a minted OIDC token, G82 1546) resolves through the one-port
gateway (1395) — and `spur agent trace <runId>` can follow the receipt (1396).
The request asks the target to create a task tagged `delegated-from:<senderSlug>:<wbs>` and to write
a typed `spur.delegation-result/v1` artifact (`{ schema, wbs, delegatedFrom }`, G82 1547) beside its
`WBS: <id>` reply line; the workflow reads the artifact copied into its own run directory and writes
`delegated-to:<member>:<id>` on the requesting task, so the `tags` in `spur task list --json` join both ends and no
new field or table is introduced. Expected member config (operator-declared, not shipped):

```yaml
agent:
  fleet:
    enabled: true
    members:
      - { id: tslibs, project: ts-libs, member: coder, authEnv: TSLIBS_A2A_TOKEN }
      - { id: superskill, project: superskill, member: coder, authEnv: SUPERSKILL_A2A_TOKEN }
      # Or, for a Cloud Run target whose token must be minted (G82 1546): one argv, no shell.
      - id: cloud-run-peer
        project: peer
        member: coder
        tokenCommand: [gcloud, auth, print-identity-token, "--audiences=https://peer.example"]
```

**Build → install → init flow:**

The CLI package's `build:bundle` bundles the application services into the CLI and stages the
plugin for installation. Script absorption retired the generated plugin libraries and their
`bundle-plugin-lib.ts` generator: plugin prompts invoke the installed owning-noun CLI commands,
while hook entries and their plugin-local cores are staged with the plugin.

Every Spur bundle inlines `packages/app`. The decision providers reach their optional native peer
(`onnxruntime-node`) through a computed runtime `import()`, so `apps/cli` `build:bundle`,
`build-cli`, `build-binaries` and `build-server` (`buildCompiledBinary`) pass no `--external` for
it: an install without the optional dependency, and a compiled binary that cannot load it, degrade
`laya-local` to the documented configuration error ([decision catalog](decision-catalog.md) §3.7,
§4).

| Stage                      | Action                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build (`build:bundle`)     | Copy repo-root `./config` → package-root `apps/cli/config` via `bundle-config`; copy repo-root `plugins/` + `.claude-plugin/` → package-root `apps/cli/plugins` + `apps/cli/.claude-plugin` via `bundle-plugins`; both shipped via the package `files` array as top-level `config/`, `plugins/`, `.claude-plugin/`.                                                                                                                                                                                                         |
| Install (`bun install -g`) | Package-root `config/` ships inside `@gobing-ai/spur` — no `postinstall` (unreliable for global installs). Run `spur self install --with rg --with sg --with kev` after package and adapter install to seed global defaults, install rule tools and verify Kev. Legacy installs may still have `spur-cli/config/` (pre-0.3.9); `bundledConfigRoot()` accepts both.                                                                                                                                         |
| First run / `spur self init`    | `seedGlobalConfig()` copies bundled `config/{rules,workflows,tasks,…}` (YAML/JSON) → `~/.config/spur/` (never overwrites). Writing `config.yaml` also creates `SPUR_MCP_TOKEN` in `~/.config/spur/.env` (0600) when none exists, because the shipped config requires it.                                                                                                                                                                                                                            |
| `spur self init` scaffold       | Seed only project-owned assets under `.spur/` (`rules/**`, `tasks/**`, and the `templates/task` → `tasks/templates` remap), plus root-scoped `docs/` + `AGENTS.md`. Workflows and natural-path templates stay bundled; no `.spur/workflows` or `.spur/templates` shadow is created. |
| Workflow runtime resolution | Explicit path first, then the ADR-113 layers in order: `project` (`.spur/workflows`), each `registered` `workflows.paths` folder, then `shared` (package `config/workflows/<basename>`). `spur workflow list` shows the same layers. Shipped workflows are invoked by bare name; the seeded global workflow copy is not a layer unless registered. |

**Ownership split.** `@gobing-ai/ts-rule-engine` ships only generic demo rules (one per builtin
evaluator) + a generic `example.yaml` preset for its own tests. Spur owns its presets and workflows
here. The bare `recommended` preset is removed; `recommended-pre-check` is the default (BREAKING, ADR-015).

**Compiled binary assets.** When a compiled Bun module's virtual path cannot find the bundled
tree, `bundledConfigRoot()` tries `dirname(process.execPath)/config`. A binary distributed alone
still has no config assets; a distributed bundle ships the generated tree beside the server and CLI
companion, together with the CLI manifest and schemas for package schema references. Discovery never uses the launch cwd or selected project as a bundled-asset fallback.

No symlinks participate in install or init — config propagates by copy-and-resolve only.

**Monorepo path model (Spur self-dev — avoid triple-sync thrash):**

| Path                                             | Role                                                       | Agent rule                                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `config/workflows/`                              | **Tracked SSOT and bundled fallback** for this checkout    | **Edit here** when changing pipeline/lifecycle YAML; invoke shipped definitions by bare name (for example, `task-pipeline.yaml`) |
| `apps/cli/config/`                               | **`build:bundle` / `bundle-config` artifact** (gitignored) | Do **not** hand-`cp` or hand-edit. Regenerated on CLI package build for npm ship                                                |
| `apps/cli/plugins/` + `apps/cli/.claude-plugin/` | **`build:bundle` / `bundle-plugins` artifact** (gitignored) | The `sp` plugin + marketplace manifest shipped in the npm tarball. Regenerated on `bundle-plugins`; never hand-edit              |

Wrong pattern (0454/0455 waste): copy workflow YAML into project or package artifact trees after every edit. Right pattern: edit `config/workflows/` once; runtime uses the explicit-project-path → bundled fallback, and the package tree is refreshed only via `bun run --filter @gobing-ai/spur build:bundle` (or `spur-dev bundle-config`) when testing the **published** layout.

<a id="24-config-loader--single-facade-in-gobing-aispur-config-adr-027"></a>

### 2.4 Config loader — single facade in `@gobing-ai/spur-config` (ADR-027)

`.spur/config.yaml` has exactly one loader. The package splits into two entry points so the
dependency graph stays Workers-safe:

| Entry                                  | Imports                            | Exports                                                                                                                 | Consumed by                                                       |
| -------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `@gobing-ai/spur-config` (core)        | zod, `@gobing-ai/ts-utils` (Workers-safe; no `yaml`, no `node:*`) | `spurConfigSchema`, `DEFAULT_TASKS_DIR`/`DEFAULT_FEATURES_DIR`, all config types (`SpurConfig`, `TaskFoldersConfig`, …), the `ts-utils` env gateway | server (Cloudflare Workers bundle), any runtime-agnostic consumer |
| `@gobing-ai/spur-config/loader` (node) | `yaml`, `node:fs`, ts-runtime      | `loadSpurConfig(cwd)`, `resolveConfigFile(cwd)`, `resolvePlanningFolders(fs)`, embedded-schema resolution, `projects` + `slash-commands` symbols (`ProjectEntry`, `getProjectsFilePath`, `getSlashCommandsFilePath`, …) | CLI, `packages/app` services (on Bun)                             |

- `loadSpurConfig(cwd, opts?)` returns a fully-typed, validated `SpurConfig`. Missing file → schema
  defaults; invalid YAML/schema → throws (fail fast). Retired config sources throw BEFORE the merge and
  before either schema pass, so nothing is silently stripped or dual-read: a leftover `agent.team`
  block (0857), an `agent.fleet` section in the GLOBAL layer, and a leftover
  `<project>/.spur/fleet.json` (both 0858) each fail the load naming the offending file and the
  `agent.fleet` replacement. `validateJsonSchema` defaults on outside tests;
  pass `embeddedSchemas` so the `$schema` ref resolves inside a `bun --compile` binary (the CLI passes
  `EMBEDDED_SPUR_SCHEMAS`). Layer resolution honors skip env vars alongside the explicit `cwd`
  (task 0817 R1): precedence is **explicit `cwd` > the skip env > `process.cwd()`**. With
  `SPUR_SKIP_GLOBAL_CONFIG=true` the global layer is skipped; with `SPUR_SKIP_PROJECT_CONFIG=true`
  AND no explicit `cwd`, the project layer is skipped too — so a programmatic no-`cwd` invocation
  (in-process `main()`, spawned helpers, tests) never resolves the checkout's own
  `.spur/config.yaml`. A caller that passes an explicit `cwd` always keeps its config regardless
  of the env (fixture projects are unaffected); `tests/setup.ts` sets both vars so `bun run test`
  is hermetic. The preload also prepends `tests/shims/` to PATH (task 0818 R1): the tracked
  `100755` launcher there exec's this checkout's `apps/cli/src/index.ts` via bun, resolving to its
  own location (`fileURLToPath`, space-safe) rather than the caller's cwd, preserving caller cwd and
  exit status — so a bare `spur` spawned inside a test child resolves to the checkout's CLI source,
  never a stale global install. Regression: `apps/cli/tests/test-shim-launcher.test.ts`.
- `resolvePlanningFolders(fs)` derives the active + registered task/feature folders, degrading to
  defaults on any error (a broken config must not wedge folder resolution). `@gobing-ai/spur-app`
  re-exports it so app/CLI consumers import from the application layer, not the config package.
- `setExecutorAvailability({layer, projectRoot, executor, disabled})` (0797/ADR-111; generalized
  from the 0797 `setProjectExecutorDisabled` in B6 0891, wrapper deleted 0892) writes one existing
  `agent.executors[]` entry's `disabled` in the declaring layer via the yaml document model
  (comments, ordering, unrelated values, file mode preserved): `layer: 'project'` targets
  `<projectRoot>/.spur/config.yaml`; `layer: 'global'` targets `~/.config/spur/config.yaml`
  unless a project fragment also declares the name (project wins). The untouched layer is left
  byte-identical. `disabled` is `false` (recovery) or
  `{owner: 'quota'|'probe', since: RFC3339, reason}` — the automatic-writer object form
  (B6 0890 R2); `operator` is human-only and rejected. Exact case-sensitive match; absent
  flag is written explicitly; an already-matching explicit value is a byte-stable no-op
  (scalar equality for booleans, owner/since/reason equality for objects). Returns
  `{status:'updated'}` or `{status:'unchanged',reason}` (`already-set`, `missing-file`,
  `missing-executors`, `missing-executor`) — nothing is ever created. Errors:
  `INVALID_CONFIG` (bad args — non-RFC-3339 `since`, empty `reason`, `owner: operator` —
  malformed/ambiguous YAML, aliases/merge keys, symlinked config), `CONFIG_CONFLICT`
  (external change detected pre-commit), `CONFIG_WRITE_FAILED` (lock/atomic-write
  failure). Writes serialize under a per-path lock (dead owners reclaimed, live ones
  never), commit via same-dir temp + fsync + rename, and invalidate the loader cache on
  success. `agent.executors[].disabled` accepts `boolean | {owner, since, reason}`; code
  reads availability only through `normalizeExecutorAvailability` (single reader, B6
  0890 R1 — a bare `true` is operator-owned). Drain-side precedence (operator-owned
  disable never auto-re-enabled; quota/probe rows carry `owner`/`layer` and the
  `skipped_reason` no-op class) is specified in `executor-availability.md`.
- **Type ownership.** `TaskFoldersConfig`/`TaskFolderEntry` are defined once in the loader; services
  re-export, never redefine, so the loader↔service seam shares one identity.
- **Guardrail.** `config/rules/boundary/config-loading-ownership.yaml` blocks `loadStructuredConfig`
  outside `packages/config` and any reference to the retired `docs/.tasks/config.jsonc`.

<a id="25-transition-shim-manifest--gate-task-0541-feature-b2"></a>

### 2.5 Transition-shim manifest & gate (task 0541, feature B2)

**Marker.** A compatibility path that must survive the agent-role transition carries a source comment
marker `@transition-shim(<id>)` where `<id>` is lowercase kebab (`^[a-z0-9][a-z0-9-]*$`). The marker is
a grep target and a review signal — it never changes runtime behavior.

**Manifest.** `config/transition-shims.json` records one entry per marker:

```json
{
  "id": "agent-bare-binary-name",
  "wbs": "0536",
  "file": "packages/app/src/services/agent-service.ts",
  "keepsWorking": "a bare coding-agent binary name (codex, omp, claude with no matching agent.executors entry) remains a valid --agent value, warned once",
  "removalCondition": "no bare-binary --agent value remains in docs/, config/workflows/, or plugins/sp/"
}
```

Every field is required (R1): `id`, `wbs` (owning task), `file` (where the marker lives),
`keepsWorking` (what the shim keeps working), `removalCondition` (when it can be deleted).

**Gate.** `bun run transition-shim-check` (wired inside `spur-check-feature`) is
two-sided by design: a marker with no manifest entry fails as a **new unregistered shim**
naming the id and the file; a manifest entry whose marker no longer appears in source fails
as a **stale entry** — the two are reported distinctly. (The corpus-baseline gate that inspired
this shape retired with its snapshot in task 0775; the shim check keeps its own two-sided
contract.)
Markers are scanned in the source roots `apps, packages, plugins, config,
scripts, tooling` (excluding build output and `tests`/`test` directories — a fixture mentioning a
marker id is test data, not a shim); `docs/` is not scanned, so prose examples do not trip the gate.

**The manifest is the removal worklist (R4).** Emptying `config/transition-shims.json` is the
definition of the agent-role transition being complete. A removal condition must be objectively
checkable against the repository — "remove when `config/workflows/` and `apps/cli/src` contain no
bare-binary `--agent` value" qualifies; "remove when the binary-name form is unused" does not. A
condition resolvable only by human judgement is rejected in review. Shims are registered by the
tasks that create them: the mechanism shipped seeded empty with 0541; 0536/0537/0538/0542
registered the four agent-role entries, of which the manifest now carries one
(`agent-bare-binary-name`) — task 0849 removed `agent-flag-spec-id` once its scan proved no
`--agent <spec-id>` caller remained, and the 2026-10-14 architecture review removed
`spec-without-executor-field` and `agent-default-executor` (both now fail with an actionable error).

<a id="26-plugin-script-contract-manifest--gate-task-0600-adr-065"></a>

### 2.6 Plugin-script contract manifest & gate (task 0600, ADR-065)

> **Retired (2026-10-15, task 1213).** The manifest/twin gate below no longer exists:
> `config/plugin-scripts.json` is deleted, no `.mjs` twins are generated or shipped, and
> `build:scripts` is gone. `plugins/sp/scripts/` holds only registered hook entries
> (`scripts/hooks/<id>.ts`, run by `superskill hook run sp <id>`); reusable behavior lives in
> approved CLI surfaces (ADR-130). The gate is now the hook-only contract in
> `scripts/commands/script-contract-check.ts` (its header documents the four rules), with
> `--placement-only` keeping the ADR-130 scan and failing on any finding. The text below is
> the historical 0600 contract.

**Manifest.** `config/plugin-scripts.json` records one entry per file under `plugins/sp/scripts/`:
`rel`, `contract` (`standard` | `repo-only`), and for `standard` entries the `twin` path (a
committed `.mjs` beside the `.ts` source).

**Gate.** `bun run script-contract-check` runs **third** in the feature-scoped `spur-check-feature`
chain (after `link-check` and `transition-shim-check`; ADR-119). It is two-sided against the manifest:

1. a `standard` entry whose `.mjs` twin is missing or differs from a fresh conversion of its `.ts`
   source fails, independently of modification times;
2. a committed `.mjs` with no `standard` entry (or belonging to a `repo-only` entry) fails;
3. a script file on disk with no manifest entry fails;
4. the string `bun plugins/sp/scripts/` in `plugins/sp/{commands,skills,agents}` or
   `plugins/sp/README.md` fails.

Generated twins are excluded from Biome (`plugins/sp/scripts/**/*.mjs`). Shipped surfaces invoke
standard scripts as `node "$(superskill script path sp <rel>.mjs)"`. Repo-only scripts stay on
`bun` and are monorepo/gate-only.
