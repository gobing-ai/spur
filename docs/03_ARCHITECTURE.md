---
doc: 03_ARCHITECTURE
owns: HOW — module boundaries, data flow, runtime model, invariants
authority: derived
version: 1.109.0
derived_from: [01_PRD, 00_ADR]
owner: Robin Min
updated_at: 2027-01-01
read_before: cross-module, seam, or schema work
edit_rules: 99 §6.4
sync: [T1]
---

# 03 Architecture — Spur

This document describes the **current** architecture of Spur. It specifies module boundaries
and invariants. Exact non-UI contracts are indexed by [04 Design](04_DESIGN.md); visual
and interaction rules live in root [DESIGN.md](../DESIGN.md). Task receipts stay in task records.

## 1. Topology

ADR-130's 2026-11-16 amendment assigns reusable machine setup/readiness to `self` and coherent
build/package/release behavior to `builder`, implemented in `packages/app`. Irreducible source
generators, repository policy/fixtures and first-binary/source-build bootstrap remain local tooling.
Both [A93](design/concrete-spur-self.md) (`self install`/`status` and builder absorption) and
[A94](design/downstream-tooling-absorption.md) (downstream tooling absorption) are implemented;
the absorbed `scripts/spur-dev.ts` routes are retired. No app service imports scripts.

Bun-workspace monorepo (no Turborepo, ADR-002). Spur owns three apps and four local packages
(ADR-001 as amended); all reusable engines are external `@gobing-ai/ts-*` packages (ADR-006).

```text
spur/
├── apps/
│   ├── cli/         Primary surface — commander dispatch (ADR-014) + transport-wrapper commands
│   ├── server/      Hono + oRPC OpenAPI handler; Bun + Cloudflare Worker entrypoints
│   └── web/         Static Astro/React Board; typed oRPC OpenAPI client
├── packages/
│   ├── app/         Application services — agents, coordination, fleets, history, planning, rules, workflows (ADR-021)
│   ├── contracts/   oRPC transport contracts ONLY (health/DTOs) — @gobing-ai/spur-contracts
│   ├── config/      Config SSOT — merged schema + the single `.spur/config.yaml` loader; core/loader split (ADR-027)
│   ├── domain/      DAOs + schema + analytics + migrations; sole runtime ts-db importer (ADR-011)
├── plugins/sp/      Agent-facing layer: Fat Skills + thin command/subagent wrappers (ADR-016/023)
├── config/          Spur-owned default config SSOT — rules/, workflows/, plugins/ (ADR-015)
├── tooling/typescript/   Shared tsconfig presets (base/server/react); workspace and standalone TypeScript configs extend them
└── drizzle/         0000_spur_cli_foundation.sql + incremental _spur_cli_ migrations
```

The root `typecheck` gate covers workspace projects plus the standalone `scripts/` and `plugins/sp/`
trees. Each standalone tree has its own `tsconfig.json` extending the shared strict base; the plugin
config includes tests and uses a type-only path mapping for the app facade, without making the
standalone plugin a workspace member.

### 1.1 External dependency boundary (ADR-004/006/021)

Runtime ownership (manifests also include build and test dependencies):

```text
apps/cli ────► packages/{app, config, contracts, domain} + engine/runtime facades
apps/server ─► packages/{app, config, contracts, domain} + engine/runtime facades
apps/web ────► packages/contracts (oRPC) + domain status vocabulary
packages/app ───► packages/{config, contracts, domain} + engine packages
packages/contracts ► packages/domain schema vocabulary (status/type enums, ID patterns) only
packages/domain ► @gobing-ai/ts-db (persistence owner — §8.1)
```

| Layer | Owns |
| ------- | ------ |
| `ts-utils` | output, errors, api-response, cursor, date, access |
| `ts-infra` | logger, EventBus, telemetry, scheduler, job-queue interfaces |
| `ts-runtime` | runtime context, FileSystem, ProcessExecutor; Spur config loading is owned by `packages/config` |
| `ts-db` | DbAdapter, BaseDao, migrations, QueueJobDao |
| `ts-ai-runner` | `AgentDetector`, `DoctorRunner`, `AiRunner` |
| `ts-ai-decision` | decision catalogs, `DecisionHub`, `DecisionMakerRegistry` with the built-in makers, and the provider/maker contracts (`DecisionMaker`, `DecisionProvider`, error taxonomy) |
| `ts-rule-engine` | `RuleEngine`, evaluators, presets, formatters, rule types |
| `ts-dual-workflow-engine` | FSM + transition-flow drivers, persistence, schema SQL |
| `ts-llm-jsonl-importer` | `runJsonlImport`, `SourceDefinition`, schema SQL |

**Hard constraints (enforceable as rules):**

1. No `@spur/*` imports — that scope does not exist here.
2. `packages/contracts` holds transport DTOs only; domain types live in their owning ts-libs package.
3. `apps/web` uses oRPC contracts and shared domain status vocabulary — never server internals
   or persistence implementations.
4. CLI commands are transport wrappers over package APIs — no domain logic reimplemented inline.
5. Cross-workspace imports use `@gobing-ai/*` aliases, never deep relative paths. Exempt: repo scripts
   and tests that inspect app internals no package exports.
6. `.spur/config.yaml` is loaded only through `@gobing-ai/spur-config` — no surface parses or
   schema-validates the config itself (§1.2, ADR-027).

### 1.2 Config-loading boundary (ADR-027)

`.spur/config.yaml` has one loader, in `@gobing-ai/spur-config`. The package splits into a
Workers-safe **core** (`.`: merged `spurConfigSchema`, `DEFAULT_*` constants, config types, the
`@gobing-ai/ts-utils` env gateway — zod and ts-utils only, no `yaml`, no `node:*`) and a node-only
**`./loader`** (`loadSpurConfig`, `resolveConfigFile`, `resolvePlanningFolders`, embedded-schema
resolution, plus the Node-only `projects` and `slash-commands` config modules). The split exists
because importing `yaml`/`node:fs` into the Cloudflare Workers bundle crashes miniflare — so the
Worker graph imports only the core; Bun composition roots may import the loader.

This replaced five parallel paths that had diverged before ADR-027: the CLI's structured-config
loader, the app's raw-`yaml` `resolvePlanningFolders`, a CLI `resolveConfigFile`, the server's inline
folder literals, and the server's legacy `docs/.tasks/config.jsonc` read. All consumers now derive
the typed result from the single facade; config-shape types (`TaskFoldersConfig`) have one owner.
Enforced by `config/rules/boundary/config-loading-ownership.yaml` and, for the core graph's import
shape, by `packages/config/tests/core-portability.test.ts`.

### 1.2.1 Composition-root merged-config wiring (built — ADR-082)

The merged `loadSpurConfig` result is loaded at the composition root — CLI `main()`, server
startup — and threaded through the dispatch/service context as the only app-config source.
Long-lived dispatch uses composition-root reload callbacks to observe executor availability changes
(ADR-111/121, §25); services do not introduce independent config loaders.
ts-infra's `runNodeApplication` keeps only the project-shaped `bootstrap`
section (`configFile` + `bootstrapSection`; no `appConfig` validator, `appRt.appConfig` unread).
Per-slice loads in `packages/app` services (workflow-service ×4, coordination service) and CLI call sites
(history-refresh, workflow.ts) are replaced by the threaded object; services degrade to current
defaults when the threaded config is absent/null.

Invariants (enforceable):

1. `loadSpurConfig` is imported only by `packages/config/**`, the two composition roots
   (`apps/cli/src/index.ts`, `apps/server/src/{serve,context}.ts`), and tests — enforced by the
   extended `config/rules/boundary/config-loading-ownership.yaml`.
2. A config value defined only in the global layer reaches every CLI command; a project-layer
   value wins the same key (1.2 merge semantics, unchanged).
3. Config-load failure aborts dispatch once, at the root, with one `--json` error envelope naming
   the failing layer — never one error per consumer.
4. Role resolution against the byte-identical `DEFAULT_AGENT_ROLES` fallback (ADR-078) carries
   explicit provenance (`config` | `fallback`); `spur agent doctor` reports an active fallback.

Shapes: `docs/design/universal-config-loading.md`.

## 2. Runtime Model

The CLI is the primary local execution surface. The Bun server also handles Board writes and
background work through the same application services (ADR-021); both use local files and SQLite.
Agent and history workers run in child processes. The diagram shows the CLI path:

```mermaid
flowchart TD
    User([User]) -->|spur <command>| CLI
    subgraph Process["apps/cli (Bun)"]
        CLI[commander dispatch] --> Ctx[CliContext<br/>config · fs · injected migrated DB]
        CLI --> APP[packages/app services<br/>Agent · History · Rule · Coordination · Workflow]
        APP --> AR[ts-ai-runner]
        APP --> DEC[ts-ai-decision]
        APP --> RE[ts-rule-engine]
        APP --> WF[ts-dual-workflow-engine]
        APP --> HI[ts-llm-jsonl-importer]
        APP --> DOM[packages/domain<br/>DAOs · analytics · migrations]
        DOM --> DB[(SQLite via ts-db)]
        RE -. persistence adapter .-> DB
        WF -. persistence adapter .-> DB
        HI --> DB
        AR -->|subprocess| Agent[[Coding agent CLI]]
    end
    JSONL[(Agent JSONL files)] -.read.-> HI
```

The CLI never calls an engine around the service layer (ADR-021); engines reach SQLite only
through persistence adapters constructed from `packages/domain`.

The server/web tier is a local-first planning and operations board. Its bootstrap splits by runtime
(ADR-019, amended by ADR-036):

- **Bun entry (`index.ts`)** → `runNodeApplication` (`@gobing-ai/ts-infra/application-node`):
  YAML config loading, file log sink, owned DB adapter, full module registry, and local static assets.
- **Worker entry (`worker.ts`)** → portable `runApplication` (`@gobing-ai/ts-infra/application`):
  lazy singleton plus `createWorkerApp`; health/OpenAPI routes and static-asset fallback only.

`src/server-config.ts` is shared and runtime-agnostic. `src/bootstrap.ts` is the Bun composition
root; `src/worker-app.ts` is the Worker-safe HTTP root. The Worker graph must not import
`node:*`, `bun:*`, local filesystem, SQLite, scheduler, queue, or process-control implementations.

Board task stores, the feature shell and feature action progress share the browser-only planning
subscription owner in `apps/web/src/lib/planning-events.ts`. It lazily opens one EventSource and
releases it after the last event or connection listener leaves. Task stores retain folder/lifetime
ownership, trailing refreshes and 5s polling; the feature shell coalesces list/detail invalidation
within its mounted generation. Process/history and message-plane streams retain their own owners.
The listener contract is in [planning records](design/planning-record-contracts.md#74-section-status-matrix--planning-event-catalog).

Daily readiness is an application read projection over a fresh operation-scoped planning snapshot,
the existing target-todo task checker and persisted run links. A snapshot-backed filesystem view
keeps checker corpus reads on those same bytes. Incomplete inputs suppress ready actions.
Tasks and feature detail panels consume its additive contracted HTTP read and the same planning
subscription; commands are displayed without dispatch. Shape and failure behavior live in
[planning records](design/planning-record-contracts.md#daily-readiness-read).

### Project server ownership

Server startup acquires an application-owned atomic project lifetime claim before database/runtime boot, retains it until runtime shutdown and the separately owned lazy server-context database close complete, and uses the registry guard to refuse an already-live older project server. CLI serve dispatch bypasses the CLI database/runtime boot.

Local projects can also be reached through one gateway port (ADR-151): `spur self serve --gateway` proxies `/<prefix>/*` to each project serve on its internal loopback port, adapts host, origin and HTML at the edge so serves stay unchanged, and owns no project runtime. The prefix is the registry's optional `prefix` field (derived from `name` when absent; `resolveProjectPrefix` returns `null` for hand-written remote entries, which are never proxied — ADR-164 amended that for paired peers, whose projects route through the gateway as `<peer name>-<prefix>`, §35), `server.gateway.{port,allowedHosts}` configures the listener, and `spur self install --daemon` / `spur self uninstall` / `spur self status` manage a macOS user LaunchAgent that keeps it on. A local project's public URL
identity is always the gateway route `http://<server.host>:<server.gateway.port><prefix>`, built by
`resolveProjectGatewayUrl` independent of gateway liveness; only availability is probed, the internal
loopback port is a private start/diagnostic value, and gateway-forwarded responses keep the caller's
origin. See [project gateway](design/project-gateway.md).

## 3. CLI Architecture (`apps/cli`)

No file inventory here — that rots (99 §6.4 lesson); boundaries only:

- **Dispatch:** one commander `Command`; each noun registers via
  `registerXxxCommand(program, context)` (ADR-014). Commander owns parsing, subcommand dispatch,
  and `--help` rendering.
- **Module layout mirrors `spur <noun> <verb>`:** a small noun is one file `commands/<noun>.ts`;
  a large noun is a folder `commands/<noun>/` with `index.ts` (creates the noun and calls each
  verb's register function), one `<verb>.ts` per verb (`registerXxxYyyCommand(noun, context)`),
  and `shared.ts` holding only helpers two or more verbs use. Tests mirror it under
  `tests/commands/<noun>/`. Services keep their public facade in `packages/app/src/services/`;
  task, workflow and agent facades construct private collaborators grouped by responsibility.
  Collaborators call public facade methods through a host reference when needed to preserve
  overrides. Imports back to service types are type-only, avoiding runtime cycles. Pure helpers
  live in focused sibling modules and existing public exports remain on the service facade.
- **Commands** parse flags, call a `packages/app` service, format output, return an exit code —
  no business logic in the app (ADR-021). A transport may act as the composition root: open the DB,
  construct `@gobing-ai/spur-domain` DAOs and inject them into `packages/app` services, and do plain
  DAO reads for display. Writes, validation and orchestration stay in `packages/app`.
- **CliContext** carries cwd/env/fs/output/`setExitCode`. The CLI composition root creates and
  migrates the SQLite adapter before dispatch and injects it; contexts constructed without an
  adapter retain a lazy migration fallback on first DB access.
- **DAOs, migrations, analytics** live in `packages/domain` (`dao/`, `migrations.ts` composing
  domain + engine schema SQL, `analytics/`). DAOs use the adapter's prepared-statement API.

## 4. Type Seam — oRPC (ADR-005)

```
packages/contracts (oc.route + Zod)
   ├─► apps/server/src/router.ts   implement(contract).handler(...)   ← compile-time bound
   ├─► apps/server/src/openapi.ts  OpenAPIGenerator(contract)         ← spec derived, not hand-written
   └─► apps/web/src/lib/rpc-client.ts  OpenAPILink(contract)              ← typed client
```

Contract↔handler drift is a compile error. OpenAPI is generated, never hand-maintained. Domain types
never enter `packages/contracts`.

## 5. Constraint Rules (`ts-rule-engine`, `spur rule`)

A constraint rule declares an id, severity, target paths, an evaluator, options, and a message.
`RuleEngine.evaluate(rules, cwd)` returns findings; `RuleService` (packages/app) mediates; the
CLI owns exit-code policy. Presets compose via `loadPresetRules`; ad-hoc files via `loadRuleFile`;
formatters are host-registered. `RuleService` registers Spur's in-process evaluators
(`coverage-cert`, `transition-shims`) on the engine, so those shipped preset rules emit structured
findings without spawning a nested CLI; other repository checks reach their `spur` verb through the
`exit-code` evaluator. Runs persist through the engine's `RulePersistenceAdapter`
(Spur's `DbRulePersistenceAdapter` over ts-db), powering `spur rule trace`. Rules are
configuration — adding one edits YAML, not code. Flags and surface: `04 §1.1`.

## 6. Workflows (`ts-dual-workflow-engine`, `spur workflow`)

**Standalone verification workflow (D67, shipped).** `verify-pipeline.yaml` drives standalone verification through the existing host/subprocess interpreter (`preflight → gate → review → certify → repair → record → ship → report → done|failed`), sharing evidence certification and quality gate operations with the task pipeline; `/sp:dev-verify` and each verifyall leg route through it, the batch coordinator owns the once-after-all strict feature check. See [workflow-owned verification](design/workflow-owned-verification.md) and [adoption evidence](reports/d67-verification-adoption.md).

**Standalone fixall workflow (D68, shipped graph).** `fixall-pipeline.yaml` drives standalone quality-gate remediation (`preflight → gate → repair → recheck → report → done|failed|blocked`) over the same interpreter with one narrow non-task gate seam: the `fixall.gate` action extends the bounded gate execution with run-scoped artifacts (complete log, raw exit file, findings, tree proof), a completed-failure classification that preserves a custom exit 2 as FAIL, the host gate lock, scope normalization/drift rejection, no-progress skip on unchanged inputs and the bounded repair work item. `command.gate` semantics stay unchanged. `/sp:dev-fixall` entry routing and the focused repair skill are refined in D68 1644. See [workflow-owned fixall](design/workflow-owned-fixall.md) and the [baseline report](reports/workflow-owned-fixall-baseline.md).

**Workflow-owned dogfood (H41, shipped).** `dogfood-pipeline.yaml` drives a frozen testee invocation through the host-only driver (`preflight → plan → select → execute → diagnose → repair → monitor → next → finalize → publish → done|aborted|blocked`), with deterministic admission (`spur agent dogfood-gate` / `spur agent dogfood-run` transport), bounded step cursor/attempts, content-aware attempt ledger/drift and guarded dual-readback report publication; `/sp:dev-dogfood` wraps it via host `workflow run`/`continue`. See [workflow-owned dogfood](design/workflow-owned-dogfood.md), [baseline](reports/workflow-owned-dogfood-baseline.md) and [adoption evidence](reports/workflow-owned-dogfood-adoption.md).

**Workflow-owned preservation-safe refactoring (D97, shipped 1651–1653).** `refactor-pipeline.yaml` drives `/sp:dev-refactor` through the host/subprocess interpreter (`resolve → baseline → analyze → validate → confirm-scope/confirm-batch → select → prepare-patch → seal → approve/defer → apply → check → rollback → record → next → report → done|failed|blocked`), with host guards in `packages/app/src/services/refactor-run.ts` over the deterministic validator/policy/sealed-plan contract in `services/refactor-findings.ts`; the command supplies semantic `analyze` and `prepare-patch` work items, model `verify` text is never executed, and apply/check/rollback own exact sealed edits and receipts. See [workflow-owned refactoring](design/workflow-owned-refactor.md), [baseline](reports/workflow-owned-refactor-baseline.md) and [adoption evidence](reports/workflow-owned-refactor-adoption.md).

**Workflow-owned CI repair (D69).** `fixgha-pipeline.yaml` drives `/sp:dev-fixgha` through a persisted native host operation, freezing repository, branch, SHA and expected workflow/check identities. The focused `ci-repair` skill proposes scoped content in scratch; the graph owns local validation, guarded commit, ordinary push/rerun, bounded SHA-bound observation and residual reporting. See [CI repair design](design/workflow-owned-fixgha.md).

**External workflow measurements (I68 / ADR-159).** The measured loop
pauses on an immutable request; an explicit top-level comparator publishes a bound receipt.
Typed native continuation re-enters that measurement without nested eval or skipped validation.
Contract: [workflow-eval improvement](design/workflow-eval-improvement.md).

**Campaigns (I67 / ADR-158).** Explicit finite activations reserve
aggregate credits, proposal claims and child run identity in the existing project DB before native
workflow dispatch. Existing scheduler/queue owners supply opt-in ticks; lease expiry cannot reset
admission state. Contract: [measured-improvement campaigns](design/measured-improvement-campaigns.md).

**D61 implementation (ADR-108):** shared planning-check services own state-aware essential errors;
corpus audits are explicit and unsuppressed; workflow identity/progress reuse the existing resolver
and projections. The migration contracts are in
[`essential-workflow-checks.md`](design/essential-workflow-checks.md).

**Bounds and pause attribution (task 1319).** Three bounds, one per failure mode: a per-spawn
`gateTimeoutMs` inside `runShellCommand` (the single spawn behind the full attempt, the recheck probe,
the light tier and the changed-path read), a group-owned `gateBackstopMs` on the `command.gate` step,
and the unchanged `agent.run` step budgets. A deadline is `BLOCKED`/exit 2, never a red gate, and
writes no check receipt — a FAIL receipt keyed to the tree would arm the no-progress skip. Host
pauses are measured by the resume (the only Spur-owned moment that sees both ends) into run metadata
`hostPauses[]`, which `spur workflow profile`/`trace` read; a still-open pause past its budget gets a
derived `stalled` label with the resume hint, never a status change. Contract:
[`gate-bounds-and-pause-attribution.md`](design/gate-bounds-and-pause-attribution.md).

**External jobs (D93 / ADR-154 — built).** A long remote generation becomes a durable step through
one built-in action, `job.await`, over a three-verb downstream contract (`submit` / `status` /
`cancel`, `spur.job/v1`). The action submits with an author-stable idempotency key
(`<runId>:<node>:<id>[#<attempt>]`), records the accepted job on the run metadata BEFORE the first
status call (`metadata.externalJobs["<node>:<id>"]`, one `json_patch` member per write), then polls
with interval/backoff until a terminal state or the deadline. Re-entry re-polls the recorded job and
never re-submits; a failed record starts a new attempt. Because a `null` member is a DELETE under
RFC 7386, the record schema defaults its nullable fields to `null` on read. `WorkflowRunOps.cancel`
reaches the remote side through the stored cancel argv and reports `externalCancels` without letting
a provider failure block the run's own cancellation. Reads surface through the progress projection's
optional `externalJobs`, `spur workflow trace`, and `GET /runs/external-jobs` (registered before
`/runs/{runId}`); `POST /runs/{runId}/cancel` is the shared cancel owner for HTTP, CLI and MCP.
**Daemon wait (D94 / ADR-155 — built).** `job.await` accepts `wait: daemon`: it submits and records
exactly as above, stores the status argv and the poll policy on the record, enqueues one delayed
`workflow.external-job.poll` row and pauses, releasing the worker. `spur self serve` consumes that row
with one short status call per attempt and re-arms itself with `min(intervalMs × backoff^pollIndex,
maxIntervalMs)`; a settled job starts the resume as a child `spur workflow continue --async`, so a long
workflow tail never occupies a serve queue slot. Every resume of that pause — the daemon's child, a
manual `continue`, or `continue --wait` — goes through one `settleExternalPause`, because a skip-enter
resume would otherwise treat the pausing action as complete and drop the job. A record another settle
already marked `succeeded` is re-polled for its outputs (they are never stored); a failed job or an
expired deadline fails the paused run through a `status='paused'` CAS. A paused run whose current node
holds a non-terminal daemon record reports `waitingOn: 'external-job'`, so progress, trace, the read
endpoint and the Board present it as a daemon wait rather than an operator pause.

**Resource admission (D95 / ADR-156 — built).** A `job.await` may declare `resource`: before submitting, the
runner takes a slot from `@gobing-ai/ts-db`'s `ResourceLeaseDao` (`resource_leases`, released 0.8.9; Spur
mirrors the DDL as migration `0058_spur_cli_resource_leases` and re-exports the DAO through
`@gobing-ai/spur-domain`, since app code may not import ts-db). Limits come from
`externalJobs.resources` in project config, the holder is the attempt's stable job key, and the lease TTL
is derived (`2 × (maxIntervalMs + commandTimeoutMs)`) — never configured. A run that cannot get a slot
waits with backoff, writing an `admitting` record with no job id, and fails at its deadline naming the
resource; every status poll renews the lease, and a terminal outcome, a cancel or a failed paused run
releases it. `trace`, the external-jobs list and the Board show the slot, so a queued run is
distinguishable from a running one.

Detail: [`external-jobs.md`](design/external-jobs.md).

**Capability preflight at run start (ADR-102; task 1505).** One shared helper
(`packages/app/src/workflow/capability-preflight.ts`) answers the ADR-102 attestation question
before a run spends anything: it collects the `agent.run` stages that declare
`requiresCapabilities` — merging the definition-default `vars` with the caller's vars — and
compares them against the configured executor ladder, cheapest-eligible-first, with unknown never
satisfying. It is process-free (no probe, no spawn), so the pre-spawn guard remains the admission
authority. `spur workflow run` only advises (stderr; exit code and stdout unchanged);
`spur workflow eval` refuses with exit 1 before any fixture task or worktree exists, because a
measurement run must not spend fixtures on a ladder the dispatch would refuse. Contract:
[planning workflows](design/planning-workflow-contracts.md#agent-capability-attestation).

Two execution models behind one host (ADR-009):

- **State-machine** — states, transitions, guards; a single readable driver loop for linear/looping
  workflows. Terminal states partition into success/failure via an optional `failureStates` subset of
  `terminalStates` (ADR-044): the driver finalizes a failure terminal via `lifecycle.fail()`, so the
  run's status, persisted row, `workflow.run.failed` event, and CLI exit code all agree; absent
  `failureStates`, every terminal finalizes as `done` (backward compatible).
- **Transition-flow** — DAG with conditional branching for multi-phase pipelines.

Definitions are YAML (Zod-validated, variable interpolation). Persistence is via a SQLite adapter
(`DbWorkflowPersistenceAdapter`) over ts-db; in-memory for tests. `WorkflowService` (packages/app)
wires the host + persistence and exposes validate/run/list; persisted runs power
`spur workflow trace`. After load, `validate` / `run` (incl. `--dry-run`) / `continue` register
YAML-declared `extensions.actions` / `extensions.guards` onto that host (0533/D4) — relative to
the workflow file, fail-closed, no absolute or `..` paths. The planning layer's task/feature
lifecycles run as workflow definitions on this engine (§12.2) — its first long-lived,
externally-triggered consumer (ADR-022).

### 6.1 Consolidated per-run run log (built — ADR-045 / feature D2)

The workflow service subscribes a per-run sink to the bounded, redacted observability stream.
Run logs are projections, not a second persistence authority; capture is failure-isolated from
workflow execution. Lifecycle, retention and streaming contracts:
[workflow run log](design/workflow-run-log.md).

### 6.2 Resume and guard vars contract

Resume restores persisted variables and overlays caller variables before guard evaluation.
Guard context carries action outcomes; shell interpolation must preserve literal values at the
process boundary. Interruption recovery is the engine's contract, not Spur's (ADR-122):
`ts-dual-workflow-engine` ≥0.5.0 owns CAS resume claiming (`owner_attempt`, `WorkflowResumeError`
on lost races) and rerun-enter at-least-once re-execution from `interrupted`. Spur only refuses
duplicate run ids pre-flight, claims via `resumeOwner` at the executing boundary (sync CLI or
detached `--async` worker), admits `paused | interrupted` as resumable, and sweeps stale runs to
`interrupted` (rerun-resumable) — never status surgery or a local recovery FSM. A headless task
pipeline can pause mid-step on an operator question (0933): an `agent.run` declaring
`escalationFile` succeeds with `data.escalated = true` when the agent left a non-empty question
file, routes to the pipeline's `escalate` `hitl.input` gate, and resumes through
`spur workflow continue --answer-text <text>` — bounded by the pipeline's `maxEscalations` var. The
question file is deleted before dispatch, so a stale question can never pause a later run. A nested
`spur workflow run` is refused while it inherits `SPUR_WORKFLOW_RUN_ACTIVE=1` from the running
parent, with no feature-verification exception. Entering feature `verifying` calls the `spur feature
verify` verb directly rather than starting a nested workflow; it clears only `__runId`, so the verb
opens and finalizes its own receipt run instead of inheriting the outer run (ADR-142). Exact
variable and resume contracts:
[planning workflows](design/planning-workflow-contracts.md) and
[workflow commands](design/cli-contracts.md).

### 6.3 Interactive task-pipeline control inversion (ADR-047 amendment)

Interactive task pipelines run on the engine: `spur workflow run` returns one work item per model
stage, the host session performs it, and `spur workflow continue` advances the same engine run.
The host never re-interprets workflow YAML (ADR-140). Deterministic nodes still call their existing
application/CLI owners; eligible model stages use the host's supported execution surface. Operator
decisions stay host-owned. Headless execution uses the workflow service and subprocess runner.
See [execution selector contract](design/dev-agent-flag-and-dogfood-skill.md).

### 6.4 Workflow layers (ADR-113)

One application function returns the ordered workflow layers: `project` (`<cwd>/.spur/workflows`,
always present), each `registered` `workflows.paths` folder, then `shared` (the package's
`config/workflows`), deduped by normalized absolute path. `spur workflow list` scans those layers,
and bare-name resolution probes them in the same order after explicit paths, so the catalog an
agent reads is the set a name can resolve from. Persisted run sources record the layer id, and
`bundled` is read as `shared`. Shapes: [spur artifact evolution](design/spur-artifact-evolution.md) §1.

## 7. History Import & Analytics (`ts-llm-jsonl-importer`, `spur history`)

The importer owns source-independent ingestion:

~~~text
discover → checkpoint resume → read → split/map/transform
  → validate → redact → deduplicate → ETL load → checkpoint
~~~

Before a source's importer starts, the service reports the scope it resolved from `--file`,
`--root` or discovery (files and bytes, `≈` because the importer applies its own filters), and a
budget abort names the narrower single-source forms. Contract:
[history CLI contracts](design/history-cli-contracts.md).

Raw agent JSONL is the history source of truth; normalized rows, checkpoints, ledgers and
rollups are derived. A source extends SourceDefinition rather than the control flow. Full
reconciliation removes stale derived rows and reports degraded sources explicitly.

Analysis owns SQL aggregation and versioned artifacts; reporting is a database-free artifact
renderer. Missing evidence stays unavailable. The daily operation composes import, analysis
and retention. Correlation, diagnostic interpretation and Board read models consume importer
output; the generic importer does not own those interpretations. Board transport is SQL-free
and can fall back to exact queries when projections are absent or stale.

Details: [history data processing](design/history-data-processing.md),
[Board](design/history-board-module.md), [CLI contracts](design/history-cli-contracts.md).

### History refresh process isolation (ADR-101; built — 0716–0717, 0803)

Schedule, completion and Board producers converge on one application enqueue function.
A partial unique index allows at most one pending or processing history.refresh job across
server processes: pending requests coalesce; processing requests report already-running.

The worker runs the source-local CLI in a child process, keeping importer filesystem/SQLite
work outside Hono/oRPC. Bounded stdout is diagnostic text; child exit/timeout determines queue
success or failure. Deadlines propagate to child cleanup, and lease recovery must not reclaim
a live attempt. Persistence or child failures cannot become queue success.

Process and queue contract: [history refresh isolation](design/history-refresh-process-isolation.md).
Execution/lease ownership: §26.

## 8. Data & Storage (ADR-007/008)

| Location | Purpose |
| ---------- | --------- |
| `.spur/` | Project config `config.yaml` (ADR-017), local rule/workflow definitions, hand-authored agent specs (`agents/`) |
| `~/.config/spur/` | Global config layer, seeded from bundled assets; later layers override earlier ones: bundled → global → local (ADR-015). Its seeded `workflows/` copy is not a workflow layer (§6.4) |
| SQLite DB (`DATABASE_URL` or `.spur/spur.db`) | CLI domain tables + history ETL/ledger/checkpoint + workflow/rule run history + inbox |
| Agent JSONL files | Canonical raw history (never copied into the DB) |
| Task/feature markdown | Planning SSOT (ADR-020); the DB holds only derived data (§12.1) |
| `logs/` | Process and observer logs |

Schema is composed from package-owned SQL and applied through the `__spur_cli_migrations` journal
(`0000` foundation + incremental `_spur_cli_`-marked migrations). Tables: `workspaces`, `runs`,
`phase_runs`, `transition_runs`, `workflow_states`, `artifacts`, `history_import_ledger`,
`history_import_checkpoint`, typed `history_message` / `history_tool_call`, lazy generic
`history_etl_<source>`, `history_run_session` (E6 run→session mapping, ADR-059), `inbox_messages`,
`rule_runs`, `rule_eval_runs`, plus the workflow engine's tables. Generic ETL tables materialize
only when an accepted record targets them; schema application and empty scans create none.

### 8.1 Persistence boundary (ADR-011)

Spur consumes `@gobing-ai/ts-db` as a drizzle-free facade with a single-source-of-truth schema
model, so table/DDL/Zod drift is structurally impossible. Five rules, enforced by
`.spur/rules/boundary/dao-boundary.yaml`:

1. **Functional `ts-db` use stays inside `packages/domain`** — other packages consume the domain
   facade. The CLI composition root has a rule-declared side-effect import for Bun bundling; it
   calls no persistence API directly. `packages/app` declares `@gobing-ai/ts-db` only as a
   devDependency for its test adapters; its `src/` imports none.
2. **`drizzle-orm` is forbidden across Spur** (`dao-boundary.yaml` enforces `exclude: []`) —
   schema files in `packages/domain/src/schema/` author tables via `defineTable` column builders
   imported from `@gobing-ai/ts-db/schema`, so no Spur source file imports `drizzle-orm` directly.
3. **Tables are defined with `defineTable`** (from `@gobing-ai/ts-db/schema`), never bare
   `sqliteTable`; each schema file exports the `DefinedTable` plus its `.table`.
4. **DDL is derived, never hand-written** — `DOMAIN_SCHEMA_SQL` composes each table's
   `createTableSql`; no raw `CREATE TABLE` for a Drizzle-backed table, no `.sql` text-imports.
5. **Raw string SQL stays inside `packages/domain`** (DAO/migration layer), never in apps.
   Embedded migration SQL is a handwritten mirror of the released `drizzle/*.sql`, except for 0037. Its
   mirror is generated as a string module (`migration-sql.generated.ts`, created by
   `spur builder emit-migration-sql` via `packages/app/src/builder/emit-migration-sql.ts` in
   `build:bundle`, task 1312 / absorbed in A94 task 1410). That is not a `.sql` text
   import, so the offline bundle still reads no files.

### 8.2 Evolution signals and explicit measured improvement

The surviving evolution services in `packages/app/src/evolution/` retain proposal inventory,
settlement and cross-project read-only signals through the application boundary (ADR-021). The
historical automatic RSI/GEPA mutation cycle is retired: `evolution.cycle` deliberately returns
`evolution-not-configured` (I626). The CLI and `dev-rsi` documentation must describe that skip and
must not promise a live mutation loop.

Explicit experiments use the `measured-improvement` builtin and explicitly invoked bundled workflow. The same workflow also serves RECORD-ONLY mode: a nonempty `outcomeEvidencePath` dispatches to outcome validation and one atomic, idempotent ledger write (`EvolutionService.recordMeasuredOutcome`, deterministic trial id from the canonical decision fingerprint) and terminates without entering initialization, candidate editing, calibration or finalization. Proposal/measurement-context lineage is read through the injected `EvolutionService` seam and sealed as protected inputs, so a candidate win is never an adoption. Contract: [measured-improvement lineage](design/measured-improvement-lineage.md).
 The
workflow is entered only by `/sp:dev-improve`; it freezes relative target, input and evaluator file
sets, optionally resolves a typed goal/profile request through injected merged config and bundled assets,
copies a run-local candidate workspace, calibrates a deliberately bad control, and records
raw repeated evaluator samples. A confirmed incumbent is an immutable snapshot selected by an
atomic state pointer; an interrupted or rejected candidate cannot replace it. Final baseline/winner
validation blocks a regression, while absent independent cases, complete LLM cost accounting or
security sandboxing are recorded as limitations rather than inferred guarantees. Source paths are
never adopted automatically; normal task gates and review own delivery. The experiment contract is
the [measured improvement satellite](design/measured-improvement.md). Goal and profile preparation
is the [goal-first satellite](design/goal-first-measured-improvement.md).

## 9. Observability & Security

- Logging/telemetry ride `ts-infra` (logger + OpenTelemetry); telemetry is opt-in, default local-only.
- Spur never stores agent API keys — authentication is the agent's concern.
- History redaction strips secrets/PII before any persistence (redaction runs before dedup hashing).
- Config file contents and environment values reach the Board only through the server settings
  redactor (`apps/server/src/modules/settings/redact.ts`): `/project/configs` and every
  `/project/settings/*` handler reduce secrets to `{set, length}` or replace them with
  `[REDACTED]` before responding. Shapes: [configuration contracts](design/configuration-contracts.md).
- External content (agent output, JSONL, web) is untrusted input — validated at boundaries.

## 10. Risks & Mitigations

| Risk | Mitigation |
| ------ | ------------ |
| Contract/handler drift | `implement(contract)` makes it a compile error |
| Schema drift across engines | Each package owns its schema SQL; CLI composes (ADR-007) |
| Old migrations reactivated | Removed from the tree; loader filters `_spur_cli_` marker |
| Engine MVP gaps mistaken for parity | Roadmap Phase 3 tracks the depth restore explicitly |
| History raw bloat / parse errors | Raw stays in files; only validated ETL persisted (ADR-008) |
| Long-lived-run recovery drifting from the engine contract (pause/continue, interruption, HITL) | Interruption/resume contract shipped upstream in engine 0.5.0 (0902, upstream ADR-025; Spur ADR-122); Spur claims via CAS at its own boundary — no local FSM fallback (ADR-122); lifecycle waves still track ADR-022 |
| Transport-specific planning writes diverge | CLI and Board mutations share application services and the planning write boundary (§12.2) |

## 11. Plugin Substrate (ADR-012, amended 2026-06-09)

The lifecycle extension seam lives upstream in `@gobing-ai/ts-infra` (≥0.3.6): `Plugin`
(lifecycle-only — `onLoad`/`onStart`/`onStop`/`onUnload` + `failFast`) and `PluginHost`
(register; fail-fast load, fail-soft start/stop/unload in reverse registration order), driven
natively by `runApplication`/`runNodeApplication` via `plugins`/`pluginHost` options. ts-infra
registers its own core services (logger, telemetry, scheduler, user-callback) as built-in
plugins; Spur consumes the lifecycle and does not re-plugin-ize core services. When plugins are
registered, `startAll()` runs before command dispatch.

Deferred/removed until a real plugin consumer exists (shapes in `04 §6`):

- Spur-side SDK, manifest discovery, capability registries, and the four-tier trust ladder —
  removed with the SDK; re-addable on the ts-infra `Plugin` interface (`failFast: true` already
  covers critical-plugin abort).
- Server route seam (`apps/server/src/plugins.ts`) and the Spur `EventRegistry` — removed; the
  `PluginHost`'s raw `EventBus` is the direct event seam.
- Harness registry (Phase 5d) — blocked on upstream `AiRunner` shim injection; task 0015
  (`Blocked`).

## 12. Planning Layer (built — ADR-020–023)

The task/feature domain migrated from `cc-agents/plugins/rd3`. This section records the mechanism
and invariants the implementation must satisfy; per-item scope lives in
`docs/plans/2026-06-10-rd3-migration-feature-list.md`, concrete command/schema shapes land in
`04_DESIGN.md` as commands ship. The spec pipeline is a `plugins/sp` fat skill over these
mechanisms (ADR-020/023), not a separate CLI noun.

### 12.1 Markdown as the single source of truth

- **Tasks** live in configured folders (e.g. `docs/tasks/`), **features** in
  `docs/features/<id>_<slug>.md` — YAML frontmatter + structured markdown body, both
  Zod-validated with a `schema_version` key. Parse-validate-serialize replaces all regex
  read-modify-write.
- **The DB holds only derived data** (lifecycle events, run links, caches) — mirroring ADR-008's
  raw-stays-in-files principle. Deleting the DB loses no planning state.
- **Generated artifacts** (`docs/features/INDEX.md`) are outputs of `refresh`
  commands, never hand-edited, never inputs.
- The task/feature domain is **Spur-local** (ADR-006 division: it is Spur's own domain glue, not a
  reusable engine). The generic Gherkin-subset validator is the exception — it is upstreamed to
  ts-libs.
- **Default package home (ADR-021):** task/feature services — including the write service — join
  `packages/app`; frontmatter schemas, file I/O, and derived-data DAOs join `packages/domain`.
  Creating a new local package requires a recorded decision; no package sprawl by default.

### 12.2 Write service & lifecycle (ADR-021/022)

One write service in `packages/app` serves every transport; lifecycle transitions run through
`spur workflow`:

```
spur task/feature <verb> ──┐
                           ├──► write service (packages/app) ──► markdown file
Board server routes ──────┘         │
                                     ├─► per-WBS lock + create-lock (one domain)
                                     ├─► lifecycle = spur workflow definition
                                     │     (config/workflows/*; guards = task check;
                                     │      EventBus seam for extensions)
                                     └─► transition → append `## History` + event
```

Invariants:

1. No mutation path bypasses the write service — the legacy CLI/server dual-lock race is
   structurally impossible (a consequence of ADR-021, not a policy).
2. Status lifecycles are `spur workflow` definitions (ADR-022). The frontmatter `status` is the
   single source of truth; engine persistence is derived and rehydratable from the files.
3. Engine gaps for long-lived, externally-triggered lifecycles (pause/continue, HITL) are closed
   upstream in `ts-dual-workflow-engine` — never re-implemented locally.
4. Customization attaches via the engine's EventBus pub/sub seam (`on_transition`,
   `on_guard_fail`, `on_complete`), not engine forks; SSE/board and (later) the scheduler are
   subscribers on the same seam.
5. **Lifecycle validity is proved, never assumed.** The write service is the only raw status writer,
   and every caller proves the transition against the owning lifecycle graph. The CLI injects the
   spawning `spur workflow` adapter; transports that cannot spawn (server, Workers, in-process
   callers) run the same check in-process through `transitionTaskGuarded` /
   `transitionFeatureGuarded` — project-first graph resolution, undeclared edges refused, each
   `kind: shell` guard executed as its owning service call, and a target whose `onEnter` spawns work
   (feature `verifying`) refused with the CLI recovery message. A missing graph is a refusal, not a
   default: `SchemaLifecyclePort` is an enum stub, and an unsupplied lifecycle port may never become a
   silent bypass (ADR-135).

Enforcement surfaces: [planning records](design/planning-record-contracts.md),
[server-side adjustment](design/server-side-adjustment-design.md).

### 12.3 BDD traceability chain

```
feature ## Acceptance Criteria (Gherkin / checklist)
   ▲ validated by shared BDD validator
   │
   feature-id frontmatter (single edge — the entire integration surface)
   │
task ## Acceptance Criteria (subset coverage)
   ▲ validated by `spur task check`: edge exists · AC covered · orphan warnings
```

- One shared BDD validator (Gherkin-subset parser + checklist parser + coverage check; AST aligned
  with `@cucumber/gherkin` types, no runtime dependency on it) behind `task check`, `feature
  check`, and pipeline output validation.
- Section-Status-Matrix + per-section format rules are **config** (`./config`, ADR-015 pattern),
  enforced warning-first; only the small core (AC format, Solution `file:line` citation, Review
  P1–P4 table) hard-gates. Tightening follows compliance data, not aspiration.

### 12.4 Boundaries

**Built — ADR-109 (F21 tasks 0787–0788).** Task creation orchestration in
`packages/app` reuses the canonical ready competency and existing AgentService execution.
TaskService and PlanningWriteService remain deterministic for CLI, HTTP and internal callers.
Single creation preserves a capture identity across preparation failure; batch preparation and
candidate validation finish before the batch write boundary. Host planning prepares inline and
uses the deterministic batch path, while handoff checks current preparation evidence separately
from structural validation and execution prerequisites. Concrete shapes live in the
[task creation satellite](design/task-creation-readiness.md).

- `apps/cli` task/feature commands stay transport wrappers (ADR-021) over `packages/app`
  services.
- Board task/feature DTOs cross the oRPC seam via `packages/contracts` (ADR-005); existing
  server handlers delegate mutations to the shared application services.
- `plugins/sp` centralizes agent-facing behavior in **skills** (Fat Skills — ADR-023); slash
  commands and subagents are thin wrappers of skills. Skills delegate deterministic execution to
  CLI verbs where they exist, but are not limited to CLI wrapping. The environment-improvement
  lens (built — ADR-084/085) is a plugin-level mapping projected into
  those skills' report contracts, not a third analysis skill: §22.
- Cross-cutting needs reuse the owning ts-libs package (`ts-utils` output/errors, `ts-runtime`
  FileSystem, `.spur/config.yaml` via ADR-017) — no parallel local re-implementations.

### 12.5 Lifecycle projection and corpus-gate convergence (task 0625)

Lifecycle state and generated markdown converge at the application service that applies the
transition. A landed feature hop refreshes the touched feature's marker region, including when
a later hop rejects and the service rethrows. Dry runs, refused confirmations and no-op proposals
do not refresh projections. The global feature index remains derived.

~~~text
linked tasks → derive feature status → apply hops → refresh touched feature
  → return outcome or rethrow later failure
~~~

Broad refresh is explicit at the CLI boundary. Projection checks validate content and identity,
not merely file existence. See [projection integrity](design/lifecycle-projection-integrity.md).

## 13. Dev-Command Argument Contract (built — ADR-032 amendment)

The agent-facing input contract stays inside each hand-authored command file and is projected to
platform adapters by Superskill. The three representations have separate ownership:

| Representation | Owner | Content |
| --- | --- | --- |
| `argument-hint` frontmatter | command file | canonical invocation syntax only |
| `## Argument Flags` | command file | public positionals and flags, command-local descriptions, deterministic defaults |
| shared flag glossary | `spur-dev` reference | canonical cross-command semantics and compatibility vocabulary |

`validate-commands.ts` parses command structure and hint-to-table parity. The command-contract and
flag-parity tests derive the dev-command inventory from `plugins/sp/commands/dev-*.md`, validate
shared glossary membership across that complete set, and retain the numbered `dev-operations.md`
parity check as an additional catalog constraint.

Invariants:

1. Every dev command has exactly `Argument Flags`, `Usage`, and `Implementation` level-two headings
   in that order.
2. Dev-command `argument-hint` values contain no Markdown link or prose definition.
3. Canonical public positionals and flags match bidirectionally between the hint and table.
4. Each shared flag resolves to one glossary entry or an explicitly documented contextual meaning.
5. Aliases and deprecated spellings remain compatibility metadata; they do not silently become
   canonical hint syntax or disappear without migration evidence.
6. No generated command registry or committed platform adapter participates in validation.

Concrete shapes and rollout: `docs/design/dev-command-argument-contract.md`.

## 14. Web Board Modules & Project-Scoped Composition (ADR-116)

`apps/web` renders the Board as a set of **auto-discovered modules**: `apps/web/src/modules/discover.ts`
eagerly globs sibling directories that export a named `module: WebModule` (`id`, `route`,
`sidebarLabel`, `order`, `component`). A new module needs **no registry edit** — discovery is
automatic; `order` only places it in the sidebar. Current modules: `observability` (10), `history`
(20), `features` (30), `task-kanban` id `tasks` (40), `projects` (45), plus shell-level pieces
(sidebar, project switcher). Workspace and Teams were retired by task 0849 once the Projects module
carried their capabilities; their routes redirect into Projects (`apps/web/src/router.tsx`
`RETIRED_ROUTES`). Inbox is no longer a retired route at all: G11 made it a live Projects tab, so its
redirect was deleted.

### 14.1 Current shipped state: two channels, two panes

Spur has **two independent channels** between the Board and a backend coding agent. They are never
merged — not in storage, not in delivery, and no longer in a single display surface. The Projects
module presents each channel where it is consumed: durable messages in the Projects **Inbox** tab
(member list → two-direction thread → composer), process frames in the Agents tab's member terminal.

| | Durable message queue | Process pipe |
| --- | --- | --- |
| Write path | `InboxService` (the only writer) → `InboxDao`; each mutation commits its row with one `system_events` row | `POST /api/processes/:id/stdin` |
| Read path | `InboxService.list` / `thread` / `requests` behind typed oRPC `a2a.threads`, `a2a.timeline`, and `a2a.requests` | `GET /api/processes/:id/stream` (SSE) |
| Delivery to agent | `InboxService.claim` in `agent loop` / `agent run`; fleets use the dispatch gate below | written straight to `PipeProcess` stdin |
| Storage | SQLite (`inbox_messages`), durable, `queued → claimed → delivered \| failed` lifecycle with requeue | in-memory ring buffer, bounded (default 500), lost on restart |
| Live to the Board | one server relay follows `system_events` rows with prefix `message` and re-emits them on the bus | the process stream itself |
| Ordering cursor | `createdAt` | `seq` (monotonic) + `ts` |

The Board surfaces of these two channels are separate by design: the Projects Inbox tab renders one
member's two-direction thread over the durable queue (with reply and mark-read inline), and the Agents
tab's `MemberDetail` (0842) mounts the member terminal over the process stream plus a read-only inbox
and activity pane. A terminal line reaches the process stdin and never the inbox. The retired Inbox
module's client-side `mergeTimeline` (a discriminated union of messages and frames in
`apps/web/src/modules/inbox/timeline.ts`) went with that module; nothing replaced it, because each
channel now has its own pane and a per-agent timeline was the only place the two ever met.

Declared fleets use one generation-fenced orchestrator loop. On a ledger wake, `StrategyRuntime`
restores strategy, reconciles deliveries, and selects authorized tasks through the existing task
checker and dependency gate. `WriteSlotService` atomically reserves the project writer; the loop
renews ownership and that lease while `AgentService.runTraced` executes the existing task pipeline.
A final launch guard checks owner/strategy after executor resolution. Capacity receipts correlate
the originating owner and write generation; reconciliation precedes slot release. Rest starts no
queued assignments. This adds no message transport or workflow engine. A member's coding-agent
session is loop-lifetime state owned by the `MemberSession` service in `packages/app` (ADR-021,
tasks 0967, 0968): the loop core (`runAgentLoopCore` in
`packages/app/src/services/agent-loop-service.ts`) constructs it over a structural deps seam and
drives mode resolution, resets and resume-id capture; the CLI's `agent loop` binds the
`AgentLoopDeps` seam and delegates. The mode resolves once per loop lifetime from the runner
capability record (`persistentStdin` → `resumeById` → one-shot) and each deliberate reset writes a
reason-named `fleet.member-session-reset` ledger row (ADR-121, G66). Boundary details:
[project fleet dispatch](design/project-switcher.md#fleet-ownership-and-dispatch-boundaries-g62).

**Lane mode and landing (G76, ADR-149).** With `agent.fleet.maxWriters` present, the same
`StrategyRuntime` tick dispatches into worktree **lanes** instead of one in-tree writer: the write
claim is keyed by the lane realpath (`WriteSlotService.claim(decision, slotPath)`,
`ProjectClaimDao.listBySlot`) and admission is per lane — `writer-cap` and `file-overlap` replace the
global `dispatch-in-flight` hold. `WorktreeLaneService` (`packages/app/src/services/
worktree-lane-service.ts`) is the only orchestration code that mutates worktrees. A finished lane is
landed by `FleetIntegrationQueue.drainOne` under one `'integrate'` claim: rebase, gate on the rebased
tree (the gate receipt's own tree hash decides reuse), `merge --ff-only`, evidence persist, dispose —
`fleet.task.integrated` is what a dependent task admits on, never corpus status. A remote A2A writer's
`remoteBranch` is fetched into `sp/remote-<wbs>-<attempt>` and lands through that same queue. The
batch client (`fleet-foreground-loop.ts`) only ticks; the parallel batch report is a projection of the
same `fleet.*` ledger. Absent `maxWriters`, the single-writer path is byte-for-byte unchanged.

Server startup derives the declared fleet specs from `agent.fleet` after the quota-update drain and
before autostart or request admission (G72 R2 / ADR-086 A3: instances are derived, not stored, so
nothing is materialized into `.spur/agents/` — that directory holds hand-authored specs only). CLI
and server use the same role resolver and the same derived roster; registration retains the project
name used as the mailbox prefix. Invalid fleet declarations fail startup before serving requests.

The merge is retired: `apps/web/src/modules/inbox/timeline.ts` and its `mergeTimeline(messages,
frames, agentId) → TimelineEntry[]` pure function were deleted with the Inbox module (0849). Its two
inputs survive as separate panes (§14.1): durable rows in the Projects Inbox tab, process frames in
the member terminal, each read through the transports in the table above (rows typed by the oRPC
`inbox` contract; frames narrowed by `parseFrame` in `lib/process-stream.ts`). The process-frame **history boundary** it used (`seq` monotonic per
stream) still governs the terminal's ring buffer.

### 14.2 Shared process-stream helpers (R9)

`parseFrame`, `appendFrame`, `nextBackoff`, and `streamUrl` live once in
`apps/web/src/lib/process-stream.ts`. After the Workspace/Inbox/Teams retirement their single
remaining importer is `apps/web/src/modules/projects/MemberTerminal.tsx`; no duplicated frame-parsing
logic exists.

### 14.3 Accepted boundary (ADR-116)

ADR-116 replaces ADR-052's team-scoped composition: **a project — one worktree path — is the
composition unit.** Its agent roster is a **fleet** declared as `agent.fleet` in the project's
`.spur/config.yaml` and resolved by
`FleetService`; the Projects Board module owns Conversation, Agents, and Processes (the three-tab
contract, `apps/web/src/modules/projects/tabs.tsx`); `agent.fleet` is the only declaration — the
retired `agent.team` block and `.spur/fleet.json` carrier, the three retired Board modules, and their
routes are gone
(0849/0857/0858). Spec ids stay the mailbox identity and
occupant address, preserved verbatim across conversion. Fleet shape, resolution, and the dispatch
boundaries: [project switcher § fleet](design/project-switcher.md#fleet-ownership-and-dispatch-boundaries-g62).
Nothing in this section introduces new persistence, service, HTTP route, or CLI noun.

### 14.4 Module-scoped DESIGN.md palette (R10–R13)

Board modules consume shared design tokens and may scope them locally. Visual values and
interaction/accessibility rules are owned by root [DESIGN.md](../DESIGN.md).

### 14.5 Module shell convention (built — ADR-081; feature F72)

A multi-view Board module composes a **shell**: `<Module>Shell.tsx` plus an append-only `tabs.ts`
(`{ id, label, component }`; never reorder or rename — the tab strip and persisted UI state key on
`id`). Header anatomy is one row: icon + name + live chip left, module-specific inline filters
middle, tab strip right. Width rule: the default module layout is the centered `max-w-[1600px]`
column; a density-first module whose primary canvas is a multi-lane board MAY go full-bleed, with
a centered header rail and full-bleed board body (ADR-081 amendment, 2026-08-26). Tasks
(`task-kanban/TasksShell.tsx` + `tabs.ts`, F72) is the first full-bleed instance; its shell absorbs
the old in-board toolbar (phase select, lane toggles, combined WBS/feature input, `+ New Task`) and
`TaskFilters.tsx` is deleted.

Embed rule: a module embedded under another module (Projects ⊃ Tasks) exports a **headerless**
view (`TaskKanbanView`) rendering pure content; the shell is the route component only. Header-owned
state (phase folder, lane visibility) reaches the board as optional controlled props with
uncontrolled in-board defaults, so the embed keeps working with no shell present. Enforceable
invariants: one shell per module route; `tabs.ts` files are append-only (one recorded exception:
A86 swapped Settings' `general` meaning and strip order because no Settings state keys on tab
ids — root `DESIGN.md` § Append-only tabs, ADR-081 2026-12-19 amendment); a full-bleed board retains
the shared centered header rail; the headerless embed never imports its
module's shell. Shapes: `docs/design/tasks-module-shell-parity.md`.

The shell primitives themselves are shared code (A81 1348): `apps/web/src/components/module-kit/`
owns `ModuleShell`, `ModuleHeader`, `ModuleTabs`, `TimeRangePresets`, `EmptyState` and `Diagnostic`
plus the re-exported `Card`/`Badge`/`Button`/`Loading`. Observability is the first adopter; the
remaining built-in shells still inline their header markup and adopt opportunistically. The same
components are what a downstream contribution renders (§30).

The built-in Files module uses the Board's typed oRPC client. Its local server handlers bind the
application service to the serving project's working directory. The service uses the Git inventory
for tree membership and a confined regular-file descriptor for bounded source reads, as specified
in [Board File Explorer](design/board-file-explorer.md). The browser handles the source display.

## 15. Agent-Facing Plugin Surface Parity (ADR-053/054)

Hand-authored plugin commands and references own the agent-facing surface. The CLI facade
owns verb/flag semantics, the lifecycle spine owns orchestration, and AGENTS.md provides
navigation. Superskill generates platform adapters from those sources.

A parity check compares source-local CLI help with each documented surface in both directions,
including explicit exclusions. This is a build-time documentation boundary, not a runtime seam.
See [plugin parity](design/plugin-surface-parity.md).

Two cross-noun skills sit beside the facade and the spine (ADR-114). `sp:spur-composer` writes
artifacts through `spur` verbs; `sp:spur-doctor` evaluates them read-only and proposes changes.
`sp:expert-spur` binds both for bounded corpus campaigns, while loops and coordination stay with
`sp:super-planner`. See [spur artifact evolution](design/spur-artifact-evolution.md).

## 16. Actionable Observability Context (foundation current — ADR-056; task 0526)

Cataloged events retain their domain-local ts-libs payloads until they cross Spur's canonical
observability seam. `registerSystemEventTap` and the CLI `SystemEventEmitter` call one pure envelope
builder before persistence; SSE uses the same projection. The history read path recognizes legacy
raw payloads and projects them into the current envelope without rewriting storage.

Board semantic rendering and trace context consume this shared projection; neither creates another
envelope builder. Ingestion is catalog-open (ADR-110): unknown names use a generic, bounded and
redacted entry with per-prefix retention. The server catch-all persists unknown emissions; they
appear on history refresh, while live SSE remains cataloged.

```text
Spur / @gobing-ai/ts-* typed event
  → SYSTEM_EVENT_CATALOG entry
  → buildSystemEventEnvelope(event, project context)
  → redacted + bounded system_events payload / SSE frame
  → Board semantic table + tooltip

workflow_runs / rule_runs
  → existing trace services
  → additive contextual DTO projection
  → human trace + JSON
```

Invariants:

- ts-libs event maps do not depend on Spur project context or presentation vocabulary.
- Redaction precedes recursive bounds and every persistence/streaming sink.
- `metadata-only` is an allow-list; it never retains business payloads or complete finding/output bodies.
- Indexed `system_events` correlation columns remain query authority; envelope correlation is the
  portable display projection.
- Legacy rows are adapted on read; no history migration or payload rewrite is required.
- Remediation values name only existing commands, Board filters, or local artifact paths and are
  omitted when exact reconstruction is impossible.
- Trace stores remain replay authority; System Events never reconstruct workflow or rule traces.

Shapes: `docs/design/actionable-observability-context.md`.

### 16.1 J9 semantic presentation (built — ADR-066/067/068; tasks 0601/0602)

The event catalog owns identity and operational policy. An envelope projector redacts and bounds
producer facts before an exhaustive typed presenter registry derives description, fields,
summary and outcome. Read-time history reprojection does not rewrite the ledger or correlation.

Producers emit facts; the Board renders canonical slots without event-specific interpretation.
Every catalog event has one presenter. Unsupported outcomes remain omitted; presenters see only
bounded projected data. Details: [event tracking](design/event-tracking.md) and
[observability context](design/actionable-observability-context.md).

### 16.2 J91 human table projection (built — ADR-073/074; task 0605)

A table projector follows the semantic presenter, deriving correlators, actionLabel and agent
from bounded data and optional row actor data. The Board maps those slots generically; no new
client interpretation seam or envelope version is introduced.

Human cells omit opaque IDs; remediation commands stay separate from Action; missing agent
identity is omitted. Actor data is not persisted as envelope context. Data contracts:
[human table projection](design/system-events-human-table.md). UI rules: root DESIGN.md.

## 17. Inter-Agent Control Plane (ADR-057 — waves 1–3 landed; lifecycle and guest occupancy in 1080/1081)

Current shipped coordination is two independent channels (`03` §14.1): durable `inbox_messages`
consumed through the loop/dispatch policy in §14.1, and a supervised process pipe (stdin POST + bounded SSE ring).
Wave 1 (task 0529) persists an `OccupantRef` + `coordination_runs` row when a run is addressed by
spec id (`flags['spec-id']` is set before `--drain` rewrites `--agent` to the spec's **executor
name**; a spec without an `executor` field fails at drain naming the field to add — the
`spec-without-executor-field` fallback was removed; `--spec <id>` is the canonical carrier since 0542)
and injects `SPUR_SPEC_ID` / `SPUR_RUN_ID` / `SPUR_SERVE_URL` on supervised spawn.
Historically, Wave 2 (task 0530) shipped the identity-pinned wait surface: `spur agent wait <specId>` (pins
`specId+runId+generation`, typed errors `occupant_gone|run_replaced|wait_stalled|timeout`)
and atomic `spur message send --wait` (both retired by G81/G82). Wave 3 (task 0531) replaced the 100 ms `system_events` poll with
`followSystemEventsAfter` (snapshot sequence, then follow `sequence > snapshot`; identity /
stall / timeout still heartbeat at 100 ms). Lifecycle is derived by a pure projector
(`working` = latest `agent.invoke.start`; `idle` = latest `agent.invoke.exit` + empty queued
inbox). Member `blocked` became first-class in task 1080 through the now-retired guest report
command. The highest-seq accepted
`agent.lifecycle.changed` ledger row is the member's state, the strategy holds a blocked member
with the `member-blocked` reason, and the Board shows `needs human`.
Task 0685 adds an exact-one selector above this unchanged pin layer: `--role` resolves a configured
Layer-1 role or executor name over the declared roster (`FleetService.resolve` members; the
`AgentInstanceStore` over spec files is gone — G72 R1 / 1079); zero or multiple
matches fail with count + candidates. Named-member dispatch uses `spur agent run --agent <member>`
and `A2aTaskService`; the guest wait and public message commands retired in G81/G82.
The retired Board Inbox `mergeTimeline` no longer exists (0849 removed it with the Inbox module);
durable messages and process frames are presented in their own Projects panes, so there is no
display merge left to un-merge.

Guest occupancy and attached occupants (tasks 1081, 1279, 1281, 1282; feature G75) were **retired by
feature G81 (task 1512)**: `fleet-guest-service`, `.spur/run/guests/`, and the hidden
`spur agent join|leave|wait` verbs are removed (`report` returned as hidden hook plumbing in task
1701); the orphaned `attached-turn-dispatch.ts` and
`occupant-wait.ts` modules and the stale `member-busy` hold reason followed in feature G82 (task
1544). Board conversations use `a2a.threads.*`; coding-agent dispatch uses `spur agent run` or the
workflow executor. The `sp_message_*` tools retired in G82 1551.

**Project-owned supervision (task 1088, feature G67).** A project's loops are reached through the
serve that owns the project, and a loop never outlives that serve. *Discovery:* the
`agent status|stop|start` and `agent list --specs` default server URL comes from the cwd's project
registry entry — rendered `http://localhost:<gateway.port><prefix>/api` — while an unregistered
project falls back to `http://localhost:<server.port>/api`. The gateway root `/api` is never a
project fallback (1444); `--server` still overrides. A hard-coded 3000 default queried another project's
serve (or nothing) and reported every spec `stopped` while its loops ran. *Lifetime:* a supervised
`agent loop` is bound to its parent serve. Graceful shutdown reaps it (`supervisor().stopAll()`); a
SIGKILLed or crashed serve sends its children no signal at all, so the loop re-reads
`process.ppid` at the `--poll` cadence and aborts its own loop signal when the parent changes
(reparented to init), running the normal shutdown (claim release, member-session reset). No daemon,
marker file, or extra transport. Surfaces: [CLI contracts](design/cli-contracts.md#spur-agent-status---server-url---json).

**A2A task contract & cross-process-tree delivery (ADR-148, G81; converged by G82 1545).**
`A2aTaskService` in `packages/app` owns the single A2A v1.0 Task dispatch contract
(`send`/`get`/`cancel`/`card`) over `InboxService` and `coordination_runs` for both local and remote
dispatches; local callers invoke it directly without HTTP, and local non-live members run via an
ephemeral one-task member loop. Every dispatch caller — the workflow `agent.run` adapter
(`fleet-dispatch.ts`), the GTD strategy (`strategy-runtime.ts`), named-member dispatch
(`member-dispatch.ts`), the A2A turn transport (`a2a-member-transport.ts`) and the CLI wiring — goes
through this service; the pre-G82 `FleetDispatcher` and its `LegacyReceiptStatus` bridge are retired,
and each surface reads the one outcome vocabulary (`state` + `metadata.outcome`). `spur self serve`
binds HTTP routes (`server.a2a.enabled`, off by default) as a thin facade over `A2aTaskService`.
A remote card declares whether it fences its own tree through `urn:spur:write-fencing:v1`, and the
sender consults the card before enqueue and before send: write-shaped work is admitted only for a
member that fences itself. A completed task returns its answer, its typed `DataPart` artifacts and the
remote branch; the sender records the branch and never fetches or merges it. A member that answers
`TASK_STATE_INPUT_REQUIRED` retains its task, context, member, answer round and child workflow
identity. **Typed fleet operations (G84, ADR-161).** Crew work now travels as a `spur.op/v1` envelope
in an A2A data part beside the display text: `spur-op.ts` holds the closed `(type, action)` registry,
validates an envelope before admission and renders the receiving command into the inbox body (stored
beside the op in `inbox_messages.op`, migration 0064), so every existing drain, receipt and replay
path keeps consuming text. GTD sends `task.run`, stage dispatch sends `stage.run` with its work item
inline, and a receiver enforces its `agents.fleet.members[].accepts` allowlist (advertised as
`spur.op:<type>.<action>` card skills) while a code-shaped row still needs a write-fenced tree. Done
is read from the corpus on every completed-op read, never from the A2A terminal state. A fleet-enabled
project also selects the fleet surface for `agent.run` by default, and GTD holds a P0/P1 task when no
fresh, distinct-profile reviewer exists. Detail:
[SpurOp dispatch](design/spur-op-dispatch.md). Local members pause a lane-pinned nested workflow; remote continuations use the verified
remote identity persisted on the coordination row while the proxy retains its local identity.
Answers resume the accepted delivery without member or subprocess fallback. Durable answer digests
allow the same answer to reattach after a lost terminal response.
The G82/G83 review (pruned; `git show fb7aa4581b^:docs/reports/2026-12-07-g82-g83-post-release-review.md`) preserves the original findings;
task 1555 owns implementation and current verification evidence. Contract:
[A2A member transport](design/a2a-member-transport.md).

### 17.1 Target topology

```text
Agent A (reviewer)
  → spur agent run --agent implementer "<prompt>"
  → A2aTaskService.send → private inbox_messages (queued)
  → implementer agent loop claim
  → OccupantRef { specId, agentKind, processId, runId, generation }
  → CoordinationRun + artifact paths
Agent A
  → A2aTaskService.awaitOutcome(member, taskId)
  → read the task state and coordination receipt
  → read artifactRefs (files), never a PTY
```

The process pipe stays the operator attach path. It is not the agent-to-agent command bus.

### 17.2 Invariants (enforceable)

1. No production module may open a socket to another coding-agent process for coordination.
2. No production module may read another pane's terminal buffer, screen manifest, or OSC title
   to decide agent lifecycle or to return “the other agent's output.”
3. No production module may write synthetic keystrokes to another agent's stdin as a substitute
   for A2A task dispatch.
4. `POST /api/processes/:id/stdin` remains operator/process-pipe only; `agent loop` delivery
   stays `drainPending` → prepend until a later accepted design replaces it.
5. Outcome waits retain task/member identity. A replacement occupant or unrelated request cannot
   satisfy an in-flight wait.
6. `InboxService` / `FleetService` / `AgentService` mutation methods return without blocking on wait. Waits live
   on the CLI or connection side and follow `system_events` / EventBus after a snapshot sequence.
7. Coordination commands live under `agent`; the public message noun retired under ADR-160.
   New public nouns or verbs require operator consent under the surface governance contract.
8. Semantic wait targets (`idle`, `working`, `blocked`) are derived only from cataloged events
   or an explicit lifecycle reporting API: the hidden `spur agent report` command, called by the
   `agent-lifecycle` hook.
   Presentation fields (titles, tokens, Board
   timeline rows) never satisfy a wait.
9. Coordination-run rows store artifact **paths**, not stdout/stderr bodies. Redaction runs
   before persist.
10. A2A crosses a process tree Spur does not own, so write-shaped work is admitted only when the
    remote card declares the `urn:spur:write-fencing:v1` extension; the remote branch is recorded,
    never fetched or merged.

Shapes: `docs/design/inter-agent-control-plane.md`.

## 18. Transition-Shim Gate (ADR-058 — task 0541, feature B2)

Production compatibility paths carry @transition-shim IDs registered in
config/transition-shims.json. The gate reconciles code markers and manifest entries in both
directions and rejects missing metadata. Tests, vendors, build output and docs are excluded.
An empty manifest represents completed migration; each live shim has a removal condition.
Gate contract: [configuration contracts](design/configuration-contracts.md).

## 19. Agent Executor Selection — Two-Layer Contract (features B2/B3, tasks 0535–0542, 0572)

Executor selection is a two-layer contract. **Layer 1** maps role → tier/stages from the merged
config: `config/config.global.yaml` supplies the shipped defaults and project `agent.roles`
overrides merge per field (ADR-078). `DEFAULT_AGENT_ROLES` is the byte-identical no-filesystem
fallback, with explicit provenance. The four role IDs remain closed; projects can re-tier or
re-stage them, never invent new roles. `roles.md` is a parity-tested projection, not runtime input.
**Layer 2** maps tier → executor through operator-owned `agent.executors` in the merged config.

An explicit role starts at its tier's cheapest eligible executor; a configured executor name pins
selection. Bare binary names and specs without executor fields retain their tracked compatibility
paths. Omitted `--agent` resolves to `inline` (ADR-087): host-session execution stays inline;
headless resolution substitutes tier routing and reports the selected executor. `auto` uses role
routing. Canonical stages derive from the declared role, with an internal stage override; there
is no public `--stage` flag and prompts never infer the stage. A spec-addressed run uses the spec's
executor binding; a dangling executor reference fails before dispatch.

**Run-scoped dispatch (ADR-121; B6 tasks 0890–0893, B7 tasks 0894/0895).** Within a workflow run,
Layer-2 resolution happens once per role: the pipeline's `precheck` (task-pipeline) or `start`
(idea-pipeline) resolves every declared role and pins it in run vars (`__executor.<role>`,
`__session.<role>.{dir,id}`); `agent.run` reads the pin, checks the pinned executor's availability
before each dispatch, and on a mid-run disable re-resolves that role once per run (`pin-reresolved`,
with the owner/reason). Stage isolation is a policy: coder stages reuse the role's session,
reviewer/planner/scribe stages dispatch fresh, an explicit `session: reuse | fresh` stage option
overrides the default, and the runner's `resumeById` capability record gates resume emission
(`freshSession: true` stays the action-level hard guarantee). Each `agent.run` trace row records
`executor`, `sessionId`, and `session: reused | fresh`.

**Invariants (enforceable)**

1. `--agent` accepts only a Layer-1 role, a configured executor name, a bare binary name (shim), or
   `auto`/`inline`; anything else exits 2 before a process spawns (0536 R3).
2. Role names, executor names, and spec ids never collide in one config — a config that collides
   them fails to load naming both names (0537 R4).
3. A spec whose `executor` is absent from `agent.executors` fails at drain naming the spec and the
   missing executor; it never silently downgrades to a bare binary (0537 R5).
4. The prompt text never derives a stage or role (`extractPhase` retired); undeclared callers land
   on the default role visibly.
5. An automatic availability writer recovers only executors it could have disabled — `quota` or
   `probe` ownership; an operator-disabled executor (`owner: operator`) is recoverable only by the
   operator (ADR-121, tasks 0890–0893).
6. A workflow run resolves each declared role's executor once — `precheck`/`start` writes
   `__executor.<role>` and `__session.<role>.{dir,id}`; the per-stage path reads the pin and never
   re-resolves except on a mid-run disable, which re-resolves that role once per run and records
   `pin-reresolved` with the owner/reason (ADR-121, tasks 0894/0895).
7. Stage session policy defaults by role — `coder` reuses the role's session, every other role
   dispatches fresh; a declared `session: reuse | fresh` is recorded in trace, and a resume-only
   step against a runner record without `resumeById` fails pre-spawn (ADR-118/121).

Shapes: `04 §2.1` (`agent.roles`); `packages/config/src/index.ts` (`DEFAULT_AGENT_ROLES`,
`AgentRoleConfigSchema`); `config/config.global.yaml` (the ADR-078 SSOT); `plugins/sp/references/roles.md` (projection);
`packages/app/src/services/agent-service.ts` (run-scoped pins, session slots, availability check).

## 20. Workflow Composition and Canonical Pipelines (ADR-069/072 accepted; ADR-071 superseded by ADR-140)

D5 implemented an existing-seam, infrastructure-first migration. Workflow definitions remain the
orchestration graph; they do not become a second application layer. Shared deterministic behavior
is owned behind existing application and persistence interfaces. The canonical task pipeline's
unchanged-tree evidence invariant is carried by a gate-computed tree-hash receipt and one reviewer
verdict (ADR-140). `docs-pipeline.yaml` is retired, and §20.3 is kept only as the D5 design record.

### 20.1 Options and decision

Workflow YAML remains the orchestration authority. The chosen model extends existing application,
engine action, persistence and read-projection seams with action-effect classification,
input-bound proof, literal executable/argument gates and path-only artifact metadata.
It adds no new DSL, controller, package, store or public command.
Architectural choices and tradeoffs remain in ADR-069/071/072; proof invariants follow below.

### 20.2 Ownership topology

```text
workflow YAML
  ├─ graph, guards, retries, failure policy, capability selection
  ├─ deterministic app/CLI capability ──→ existing application owner
  ├─ command.gate ──→ literal executable/args + ProcessExecutor + attempt evidence
  ├─ run.artifact ──→ existing ArtifactDao (run id + kind + path only)
  ├─ workflow-local extension ──→ policy unique to one graph
  └─ agent.run ──→ model judgment through existing role/executor resolution

resolved workflow
  └─ static contract checker (composition baseline retired, task 0767; facts read live via extractResolvedWorkflowFacts) ──→ field-level graph/effect/artifact/caller diff

repository working tree (excluding task/feature evidence)
  └─ captureGateGitTree ──→ tree hash carried by the gate receipt and review verdict
```

The live contract checker inspects resolved graph, callers, terminal states, artifact owners,
failure policy, model-query locations, and every action's two effects:
`stateEffect: read|write|may-write` for repository/corpus inputs and
`evidenceEffect: none|write` for declared result artifacts. It is checked data, not another
executor. Unknown or extension-defined actions fail closed as `stateEffect: may-write` until their
owning capability declares and enforces a narrower contract. An evidence write is proof-neutral only
when its target is declared, confined, and tagged with the current proof-input digest.

The former `ProofInputFingerprint` and per-action proof-effect declarations are legacy for the
canonical task pipeline. They remain relevant to feature-verification receipts and legacy/custom
workflow compatibility, but current task completion does not re-capture or compare them. The gate
computes its own git tree through `captureGateGitTree`, excluding `docs/tasks*` and `docs/features*`;
the review verdict is the other completion input (ADR-140).

`command.gate` owns bounded attempts, process execution, PASS/FAIL normalization, and persisted
attempt evidence. It accepts literal executable/args only and delegates directly to
`ProcessExecutor`; a compound gate belongs in the named project script, not a runtime shell string.
`run.artifact` owns safe `.spur/run` path resolution and path-only artifact metadata. Domain
mutations continue through the normal application/CLI boundaries so task and feature lifecycle
guards cannot be bypassed. A pipeline-internal hop that suppresses the lifecycle run record
(`--no-lifecycle`, so a nested run cannot outlive the pipeline as a `running` orphan) still runs
the target-aware structural `spur task check --as <target>` gate inline: the guard is relocated,
never dropped (ADR-050; 0980). Exact shapes live in
`docs/design/workflow-composition-contract.md`.

### 20.3 Proof-state invariant

> **Superseded (ADR-140, D65).** The proof-digest chain below — `proofDigest`, `proof.fingerprint`
> brackets, receipt preconditions, `verifiedOutcome` — is retired. The gate now keys a PASS receipt
> by the git tree hash it computes itself, reused while the tree is unchanged and invalidated when
> it moves ([workflow-execution-foundation.md](design/workflow-execution-foundation.md) §3.3,
> `packages/app/src/services/quality-gate.ts`). The invariant (evidence names the unchanged final
> tree) is unchanged; the text below records the D5 mechanism.

A verification verdict proves one final proof-input digest. Mutating remediation and proof
establishment are separate phases:

```text
remediation write|may-write                         → invalidated
invalidated + quality PASS(digest D)                → quality-passed(D)
quality-passed(D) + review PASS(D)                  → reviewed(D)
reviewed(D) + observe-only verify --fix none PASS(D) → verified(D)
verified(D) + confined evidence write tagged D      → verified(D)
any state write|may-write or current digest != D    → invalidated
```

The task pipeline now implements this flow (task 0703): `D` is captured at `test` entry, and that same
`proof.fingerprint` compare (`expect: ${vars.proofDigest}`) brackets the `review`, `verify` and
`record` entries, so a state that drifted from the certified digest fails before its dispatch rather
than after — no review or verify budget is spent on a tree the gate never certified. `verify.onEnter:0`
is the midpoint compare, the agent action is
`/sp:dev-verify ... --fix none` (`stateEffect: read`), a repairable non-PASS routes once through
the bounded `verify → test-fix` hop (budget shared with the quality gate), and `test-recheck`
re-captures the digest so the re-entered chain certifies a fresh state. The verdict artifact
carries a proof block naming one digest across quality, review, and verification; `verify → record`
and `record → done` guards refuse missing, malformed, or mismatched proof evidence. The docs
pipeline also uses measured, read-only verification (`--fix none`) before record, with a
proof bracket and the standard verdict artifact (tasks 0704/0769).

Only `verified(D)` may cross the completion boundary, and the boundary re-captures D immediately
before transition. This statically disqualified the former `task-pipeline2.yaml`: both its
editing-capable verify action and post-PASS residual `agent.run` could mutate proof inputs before
record. That graph was deleted rather than promoted (ADR-076, 2026-08-20). The canonical task
pipeline carries no post-verdict residual sweep (retired with the slim-harness refactor): a green
gate receipt for the tree plus one reviewer verdict is the whole completion contract.

Enforceable invariants:

1. Resolved action effects come from live definitions and the effect classifier, not a composition snapshot (ADR-108).
2. Unknown action kinds and editing-capable model actions are `stateEffect: may-write`, never implicitly `read`.
3. Quality, review, and final verification evidence must carry the same current proof-input digest.
4. Any state write, possible state write, or digest mismatch clears all earlier proof stages.
5. A gate never accepts missing, malformed, or non-token output as PASS.
6. Evidence metadata contains bounded references and the proof-input digest; file bodies and raw process output never enter the row.
7. Workflow actions cannot bypass task/feature lifecycle services or direct-write their corpus files.

### 20.4 Canonical topology and migration

Separate definitions remain where lifecycle or rollback boundaries differ: task execution, idea,
wrap-up, history anatomy and the task/feature lifecycle state machines. The task pipeline is the
canonical task graph; docs, planning, integration PR-review and other retired candidates have no
active callers. Agent stages select roles; coordination targets exact occupants. See
[workflow composition](design/workflow-composition-contract.md).

## 21. Workflow Progress Projection (built — ADR-070)

`WorkflowProgressProjection` is a pure application read module built inside `packages/app` beside
`WorkflowService`; it is not a new engine, DAO schema, or controller. Its narrow interface accepts a
run id and returns a projection assembled from the resolved definition and existing persisted truth.

### 21.1 Data flow

```text
run id
  ├─ definition resolver ──→ resolved states/actions/edges + definition digest
  ├─ runs ─────────────────→ workflow identity, terminal status, metadata_json.definitionDigest
  ├─ PhaseRunDao ──────────→ state visits
  ├─ TransitionRunDao ─────→ taken edges/current state
  ├─ ActionRunDao ─────────→ attempts, timing, and outcomes
  └─ ArtifactDao ──────────→ path-only run artifacts
           │
           ▼
  WorkflowProgressProjection ──→ one internal progress DTO + explicit diagnostics
```

Before the first action, the persistence composition merges `{ definitionDigest }` into the run
record's existing `metadata_json`; it never replaces the object. The same atomic merge contract is
used for `dryRun`, while terminal failure and stale-run finalization retain their current keys.
Existing and unknown metadata keys survive every write. A continued run retains its launch digest;
a different currently resolved digest becomes `definition-drift`, never an overwrite.

No schema or second progress store is added. Definition actions receive the stable key
`<state>:<onEnter|onExit>:<ordinal>` after extensions resolve. Persisted action rows currently carry
`node` and `kind`, not that key, so mapping uses ordered node/kind occurrences within a state visit.
An ambiguous mapping is surfaced as a diagnostic and never guessed. Definition drift, missing
launch digests, orphan rows, and unavailable definitions are explicit degraded states.

### 21.2 Follow model

The follower snapshots the latest System Event sequence, queries the complete persisted projection,
then follows events strictly after the snapshot. A correlated event only wakes a re-query; it never
changes progress directly. On timeout, disconnect, or event gap, bounded polling re-queries the same
sources. Duplicate or lost events therefore affect latency, not truth.

A host-executor run is an ordinary paused engine run: the host performs returned work items and
calls `spur workflow continue`; it does not maintain a second YAML interpreter or record-only
journal. Engine and host-executor runs therefore share one persistence and read model without a
competing controller (ADR-140).

Enforceable invariants:

1. Projection is deterministic for the same definition digest and persisted row set.
2. System Event payloads never become projection state; every wake-up re-reads persistence.
3. Poll fallback remains enabled until a persisted terminal run status is observed.
4. Ambiguous or orphaned rows produce diagnostics and never synthetic success.
5. Definition-digest writes merge into `runs.metadata_json`; they never erase `dryRun`, `failureReason`, `staleReason`, or unknown keys.
6. Inline journaling is record-only and cannot influence host execution semantics.
7. Public trace JSON/human output stays unchanged until an ADR-051 consent decision lands.

Detailed DTO, source mapping, follower sequence, and fixture matrix:
`docs/design/workflow-observability.md` §D5 detailed progress projection.

## 22. Environment-Improvement Lens and Active Session Review (ADR-084/085/089)

One plugin-owned mapping projects environment-improvement categories into existing dogfood
and history-anatomy reports. It adds no analyzer, workflow, history owner or memory store.
plugins/sp/references/environment-lens.md owns the mapping; active-session review applies it
to live conversation evidence as a read-only placement aid. Environment changes remain proposals,
including in fix mode. See [environment lens](design/environment-improvement-lens.md) and
[session review](design/session-review.md).

## 23. Baseline Taxonomy and Waiver Lifecycle (accepted design — ADR-093; enforcement pending)

Gate artifacts are classified by effect: numeric regression budgets, temporary transition
manifests, live workflow composition and current corpus findings. A snapshot cannot silently
accept new findings. Retired composition/corpus snapshots have no authority.
Each artifact's gate owns exact validation and retention; temporary artifacts carry an owner,
bounded scope and objective removal condition.
See [essential workflow checks](design/essential-workflow-checks.md).

## 24. Production Autonomy Contracts (built — ADR-094–100, tasks 0703–0712)

Production autonomy composes existing owners:

~~~text
agent.run → role/executor resolution → capability attestation
  → typed usage/budget decision → failure transition → bounded escalation artifact
gate-computed git tree → tree-hash gate receipt + reviewer verdict → guarded done
checkpoint/index → freshness check → resume or ignore → confined retention cleanup
~~~

These controls add no agent runtime, workflow engine, event bus, analytics store or memory
authority. Prompts/output/logs remain bounded references; unavailable measurements never become
zero. Detailed trust, proof, checkpoint and attestation contracts:
[planning workflows](design/planning-workflow-contracts.md).

## 25. Executor Availability

Merged YAML is the availability authority: `agent.executors[].disabled` accepts
`boolean | {owner, since, reason}` (a bare `true` is operator-owned; automatic writers pass the
object form; one normalizer is the single reader, 0890), and routing/doctor exclude disabled
profiles — explicit pins fail pre-spawn, never substitute, and doctor synthesizes non-probed
disabled rows with owner/since/reason provenance (0796, 0893).

Upstream `ts-ai-runner` (≥0.4.57) emits `agent.quota.exhausted` / `agent.quota.recovered` carrying
Spur's exact dispatch attribution into a shared app subscription
(`attachAgentQuotaUpdates`, packages/app). The subscription validates trusted shape (Zod,
`@gobing-ai/spur-config/agent-quota-events`), attributes project/executor/profile, and applies the
update through the config package's exact-name availability updater
(`setExecutorAvailability({layer, projectRoot, executor, disabled})`: layer-targeted project/global
writes with project-fragment precedence, per-path lock + atomic same-dir commit + loader-cache
invalidation on both layers; 0797, generalized 0891).

The durable record is one pending row per project/executor in the existing SQLite database —
`agent_executor_updates` (migration 0040 + ownership columns from 0048: `owner`, `layer`,
`skipped_reason`; `AgentExecutorUpdateDao`) with a conditional latest-observation upsert and
version-specific ack; drain precedence is ownership-scoped (operator-owned disables survive quota
updates as classified skips); it survives event-history pruning and restart,
and coalesces superseded observations. The Bun server starts one project-scoped consumer before
autostart/dispatch (drain + bus wake-up feed the same serialized drain) and detaches + drains it
before DB close; the CLI attaches the same subscription to agent/workflow/team run buses with
flush-before-exit (0799). Long-lived dispatch paths reload effective agent config at each
selection/launch boundary; current-invocation exhaustion stays in memory so fallback never waits
for persistence.

Recovery is ownership-scoped (0891): `agent.quota.recovered` maps through the same updater to
`disabled: false` only when the current owner is `quota`/`probe` — operator-owned disables are
never auto-re-enabled. The only proactive producer is the explicit run-once `spur agent usage`
command (0892; an external scheduler owns invocation, `spur self serve` never runs it) — no poller or
timer. The two quota events are bus-consumed and not catalog-registered; catalog-open ingestion retains
them with generic presentation (§16), without authored catalog presenters.

ADR-111 records this delivery choice. Shapes, failure contracts, and rejected alternatives live
in [executor availability](design/executor-availability.md).

## 26. Execution policy and renewable job ownership — shipped (A21, task 0813)

Scheduler/queue deadlines and cancellation context belong to ts-infra; process cleanup to
ts-runtime; importer cancellation to the importer; attempt ownership and lease state to ts-db.
Spur resolves application defaults and consumes truthful cancellation, retry and timeout outcomes.

Lease renewal is finite even for execution without a deadline. Age-based recovery must not expire
explicitly unlimited jobs. The installed upstream queue consumer claims with finite visibility
leases, renews them and
fences completion/retry with attempt tokens through `QueueJobDao`. Expired leased attempts are
recovered at claim; the age-based sweep is only the legacy unleased recovery path.
Details: [execution deadlines](design/execution-deadlines.md).

## 27. Workflow Execution Economy — built (ADR-117/118/119; ADR-076 amendment)

Workflow stage economics, not graph shape, are the lever on machine time (`agent.run` is ~96% of
workflow machine time). Four invariants now bind every execution surface:

- **Trace parity (ADR-117, as amended).** Every execution surface owes structured `action_runs`
  and truthful run-row closure. The 2026-09-17 amendment excludes retained `system_events` pairs
  from the inline obligation until a consumer needs them. Boundary emission is best-effort;
  run-row closure still fails loudly. The inline run log is a human convenience, not the record
  of truth. Engine action events use `workflow.action.started`/`.finished`.
- **Stage contracts (ADR-118).** A violated `agent.run` post-condition is a third stage outcome —
  `contract-violation` — distinct from success and from executor failure, named in the trace and
  run log, and routable to a dedicated repair edge that must not re-dispatch the full stage on its
  first attempt (piloted on `wrapup-pipeline`).
- **Gate scope (ADR-119).** Task-local checks stay in the per-task pipeline; repo-wide checks
  (corpus consistency, traceability, contract baselines, doc sync, catalogue-level rule sweeps)
  and heavy process proofs (`bun run test:heavy`) run once per feature in the feature-scoped
  verification pass (`bun run spur-check-feature`). A per-task pipeline may not host a check that
  can fail for a reason the current task did not cause.
- **Promotion gate (ADR-076 amendment).** A candidate graph change is shadow-run against recorded
  real-run inputs and promoted or deleted by a named deadline; no standing second YAML.

Details: [workflow execution economy](design/workflow-execution-economy.md).

The optional DecisionMaker integration decorates the workflow `HitlResponder` in `packages/app`;
existing built-in actions keep ownership of events and answer variables. Spur selects/redacts prior
run outcomes and applies fallback policy; upstream A2 supplies validated provider-neutral decisions.
Activation and limits are defined in [CLI contracts](design/cli-contracts.md#optional-decisionmaker-for-executed-hitl-actions)
and [ADR-123](00_ADR.md#adr-123-optional-decisionmaker-policy-decorates-spurs-existing-hitl-responder).

## 28. Workflow Catalogue Refactor — built (ADR-124/125/126; tasks 0937–0946)

Feature D64's three choices are implemented and each is additive or opt-in, so the canonical
catalogue of §20/§27 keeps running unchanged by default.

- **Check receipts (ADR-124, amended 2026-11-13).** The default per-task gate is incremental:
  changed-scope lint/rules, typechecks of touched workspaces and their dependents, related/sibling
  tests, advisory changed-file coverage and bounded affected heavy proofs (`test-heavy:<ws>`) — the
  per-file 90/90 floor stays a full-gate check (task 1721). The full project gate runs once per feature or
  batch; `deferQualityGate=false` restores the full gate per task. Shared-package changes widen
  dependent typechecks; unmapped paths still receive lint/rules and the feature's full suite.
  Light/incremental work stays lockless; full/recheck gates take ADR-140's host-wide lease.
  The task receipt carries the git tree
  the gate computes for itself (`captureGateGitTree`, excluding `docs/tasks*` and `docs/features*`):
  a later stage reuses PASS only while that tree hash and the required tier match, and otherwise
  re-runs the required tier. Full and incremental receipts are not interchangeable, and
  stages never invoke gate commands directly. Check truth therefore has one writer per task, and a
  stale receipt can only cost a re-run, never correctness. Feature-verification receipts retain
  their own digest chain (ADR-142). `bun run spur-check` stays the `full` chain, ADR-119 keeps
  repo-wide checks feature-scoped, and a public `spur check` verb needs separate consent.
- **`decide` action (ADR-125).** A first-class non-pausing action wraps the upstream DecisionMaker
  behind `workflow.decideDecisionMaker` (default off), writes value, confidence, backend, degraded
  flag, reason and a `source` provenance field to a declared `resultFile` that guards read, and falls
  back to a declared default when no backend is configured, the backend errors, or confidence is
  below threshold. `source` is `model` only for an accepted backend answer and `default` for every
  degraded row, so a declared fallback is never readable as a model decision. It complements
  ADR-123, which decorates *pausing* HITL actions, and leaves deterministic facts with commands.
  Inline and subprocess drivers execute it through one shared application service for parity.
  A served row now carries its ledger key (`invocationId`) and the real evidence digest, so
  acceptance can be joined to what later happened: `spur decision outcome` records that outcome
  (`decision.outcome`, first write wins) and the reliability report scores `accuracy` /
  `fallbackAccuracy` against the config `decisions.outcomeMap` instead of guessing. The agent
  executor adds one opt-in decision point of its own — `executor-failure-class` behind
  `workflows.executorFailureDecisionMaker` (default off) — which classifies only the dispatch
  failures no `FAILURE_RULES` entry matched; a rule match, a timeout, a permission denial and a
  confirmed quota event never reach it, and the `task-defect` fallback equals today's behaviour.
- **Fleet executor surface (ADR-126).** When `agent.fleet.enabled` and the operator selects it
  (`--agent fleet` or `executor: fleet`), `agent.run` dispatches through the G4 control plane (§17)
  and waits on the member's durable artifact, while inline and subprocess remain the default
  surfaces. An unavailable fleet fails explicitly unless a declared traditional fallback is recorded;
  the action never launches a member (ADR-116) and reviewer/verify stages keep fresh sessions
  (ADR-121). Ordinary CLI member loops use installed-agent CLI/native-ID resume without composing
  a warm pool or idle sweeper. Correlated warm turns require an explicitly injected
  `AgentLoopDeps.warmPool`, with caller-owned disposal and the existing SDK qualification/fences;
  the retained TTL config is not an enable switch. Transport choice does not replace durable
  task/run/context identity or artifact input-required continuation. See
  [fleet task turns](design/fleet-task-turn-execution.md#31-compatibility-and-interactive-limits).

Mechanisms, the catalogue reconciliation table and the measured-promotion gate:
[workflow catalogue refactor](design/workflow-catalogue-refactor.md).

## 29. Parallel Batch Execution — built (ADR-127; tasks 0931–0933)

A batch (`/sp:dev-run --all`) is a driver loop over per-task `task-pipeline.yaml` runs, not a second
workflow definition. Sequential mode still runs one task at a time in the invoking tree;
`--schedule parallel` makes the task the isolation unit:

- **One tree per task.** Each concurrent task runs in a create-mode worktree cut from the base-ref
  tip with its own batch marker; at most `--concurrency` (default 2) pipelines are in flight, and a
  task becomes eligible only when its in-set dependencies are integrated onto the base ref, not
  merely finished. Two pipelines never share a working tree, and the invoking tree takes no task
  writes while the batch runs.
- **Rebase-then-fast-forward integration.** A succeeded task commits on its branch; the orchestrator
  rebases that branch onto the base ref and merges `--ff-only` from the invoking tree, one
  integration at a time, so a batch never creates a merge commit. A failed rebase is aborted with the
  worktree, branch and marker retained as an operator decision — there is no auto-resolution.
- **One corpus sync per batch.** Task pipelines skip the post-record feature sync
  (`deferFeatureSync`), so their branches never touch feature files or the generated feature index;
  after the last integration the orchestrator runs the bounded sync plus one `feature refresh` per
  touched feature on the base ref and commits it once.
- **Incremental gate per task, one full gate per feature or batch (default).** With `deferQualityGate: "true"`
  (the pipeline default; `"false"` restores the full gate on every task), each task's `gate` state runs
  the light tier and records `DEFERRED` — never `PASS` — so the batch's one `full` gate runs on the
  integrated base ref over the merged slices, before the deferred corpus sync. The per-task
  "review only after a green full gate" invariant therefore holds at feature/batch scope; `"false"` keeps
  the per-task `full` gate, and an integrated FAIL fails the batch without running the sync. ADR-124's
  2026-10-07 clarification owns the scope change; detail in
  [workflow catalogue refactor](design/workflow-catalogue-refactor.md) §4.

Driver contract, marker lifecycle and the retained-worktree resume/discard commands:
[execution-batch.md](../plugins/sp/skills/spur-dev/references/execution-batch.md).

## 30. Downstream Board Composition (ADR-128)

Project configuration declares downstream React modules and URL-backed frames. `packages/config`
validates declarations; `packages/app` resolves the catalog and contained native asset roots;
`packages/contracts` defines the catalog DTO; thin server handlers expose it and serve fixed
catalog/asset routes before the SPA fallback. Browser composition loads native contributions and
Board-owned frame adapters before building the single registry/router used by navigation and
layout. No live Hono route mutation or downstream server-code import is required.

Native libraries share runtime facades emitted from the Board renderer's client build graph. The
CLI distribution includes the runtime manifest and declaration-only authoring export. Installed
package identity, native rendering, frame policy, and the composed catalog path have real-browser
proofs. Configuration and native asset changes require server restart and browser reload. Worker
deployments do not acquire project-filesystem loading. Exact declarations, lifecycle rules and
compatibility limits: [downstream Board module contract](design/downstream-board-modules.md).

Built (A84; ADR-128 amendment of 2026-11-26): a native declaration may additionally name one
project-relative built ESM bundle whose Web-Fetch `fetch` serves `/api/modules/<id>/*` in the
project's own server process, mounted ahead of oRPC so the existing host guard and CSRF still apply
and the gateway reaches it same-origin. The bundle is loaded lazily per request under lexical and
`realPath` project-root confinement, cached per real path and file `mtimeMs` (evicting the previous
evaluation, because Bun ignores `?v=` module cache busters), and error-isolated; no module route is
required for a project to start, and non-JavaScript backends stay out of scope.

Built (ADR-150): the Board also shares one Spur-owned shell-primitive module through the same
facade mechanism, rendered by built-in shells and native contributions alike. The kit lives in
`apps/web/src/components/module-kit/` and is advertised as the bare specifier
`@gobing-ai/spur/board/ui` (`BOARD_UI_KIT_SPECIFIER` in `apps/web/src/modules/runtime/manifest.ts`);
its facade chunk is emitted from the renderer's client graph like the React facades, with the export
list frozen in `module-kit/exports.ts` because a TSX barrel cannot be measured by `createRequire`.
`board-runtime.json` adds `uiKitVersion` (protocol versions stay 1). The CLI package publishes
declaration-only types: `packages/app/src/builder/emit-board-types.ts` mirrors `apps/web/src/components` into
`apps/cli/board/kit/`, and `./board/ui` maps to that mirror, so the authoring types resolve from the
installed package while no React value import enters the CLI surface. A starter template ships at
`plugins/sp/skills/spur-composer/templates/board-module/`. Shell rules: root `DESIGN.md`;
contract: [Board module UI kit](design/board-module-ui-kit.md).

## 31. Cross-Platform Hook Core — built (ADR-129; task 0969)

The sp plugin owns one indexed-context implementation (cores in `plugins/sp/lib`, registered entries in `plugins/sp/scripts/hooks`, run by `superskill hook run`). `recordToolUseEvent`
(`context-post-tool.ts`), `recordSessionStart` (`context-session-start.ts`) and `recordSessionEnd`
(`context-session-stop.ts`) append to `.spur/context/token-ledger.jsonl` and manage `.session.json`;
`context-owner.ts` is the shared, import-free module both session cores derive host-native owner
identity from (task 1159), so adapter subprocess entrypoints stay free of untested logic.
Every host reaches them through the hook entries: Claude Code and the staged-script hosts (Codex, OpenCode, Antigravity, Hermes) directly, and Pi through superskill's native Pi hook adapter (superskill ADR-039, PR #4), which generates one extension per `hooks.json` hook and normalizes Pi's `tool_result` / `session_start` / `session_shutdown` into the canonical payload before `superskill hook run`. The plugin-owned Pi extension (`hooks/pi/guard-extension.ts`) is retired; Pi needs a superskill release with that adapter and a reinstall (`superskill install sp --targets pi`). Hosts never re-implement the
row schema, token cascade, redaction or session reuse — a new host adds a normalizer. Two ownership
invariants hold at the pointer: redaction and both byte caps apply before any summary is persisted,
and only the pointer's recorded `{host, sessionId}` owner may append the `session_end` rollup or
remove it, so a nested run reuses the parent ledger without being able to close it. Row and
session-event contracts: [observability contracts](design/observability-contracts.md) §7.8b.

**Current placement (ADR-130, implemented):** capture/guard cores and pure helpers live in
`plugins/sp/lib`, tests in `plugins/sp/tests`, and registered hook entries in
`plugins/sp/scripts/hooks`; `plugins/sp/hooks` contains only `hooks.json`. Reusable noun behavior
remains application-owned. There is no pending migration or second persistence owner.
Placement contract: [harness surface governance](design/harness-surface-governance.md) §2.

## 32. Disposable Run Storage and Durable Evidence (ADR-131; E71)

Canonical run storage roots are defined in `packages/app/src/services/run-storage.ts` (`runStoragePaths`):
`.spur/run/` for execution scratch, `.spur/memory/evidence/` for lasting structured evidence, and
`.spur/memory/runs/` for retained run records. Task and feature evidence readers (`readVerdictArtifact`
in `packages/app/src/services/done-transition-guard.ts`) read lasting structured evidence from
`.spur/memory/evidence/` first, falling back to scratch `.spur/run/` for backward compatibility.
`WorkflowAppService.migrateRunStorage({dryRun, logsOnly})` classifies scratch items by owner convention,
byte-copies valid verdicts, receipts, and terminal run-record pairs into durable roots with atomic digests
and manifest tracking, and is composed into `spur workflow clean` (dry-run and apply).

The **agent-run record** lives in the same durable root (1076 R1/R4, ADR-132). `spur agent run` and every
keyed fleet member turn append redacted, byte-capped `stdout`/`stderr` frames to
`.spur/memory/runs/<runId>.md` through `AgentRunLog` (`packages/app/src/observability/agent-run-log.ts`),
the sibling of `WorkflowRunLogSink` — same redaction boundary, same byte cap, same truncation marker, same
best-effort failure rule, and deliberately no `.state.json` because the `coordination_runs` row IS that run's
state. `coordination_runs.parent_run_id` is the dispatch edge (a workflow dispatch key `<runId>/<state>` or
the inherited `SPUR_RUN_ID`), and `AgentTraceService` reads the two families as one lineage:
`spur agent trace <runId>` walks the edge up to a root and back down, naming each run's status, its exact
`history_run_session` ids and its stream. The supervisor's per-process ring buffer stays a LIVE VIEW — it is
tagged with the current `run_id` while a keyed drain is live, but the file is the record. Workflow
`agent.run` dispatches open the same record, and the executor appends its `Escalating: <from> failed
with <signal>; retrying on <to>` fallback-ladder line at the hop, so the recovery signal persists
when a `--json` run suppresses the human stderr diagnostic; `agent.invoke.escalated` is unchanged.

New run records (`.md` and `.state.json`), including active runs, write directly to `recordsDir` (`.spur/memory/runs/`), registered artifact bytes copy to
`runArtifactsDir` (`.spur/memory/runs/<runId>/artifacts/`) before DAO registration (`persistDurableArtifact`),
and agent session dirs write to `runSessionsDir` (`.spur/memory/runs/<runId>/agent-sessions/`). Readers
resolve durable-first with scratch fallback (`resolveRunRecordDir`, `runSessionAugmentedRoots`), worktree
result export transfers durable run directories before worktree disposal (`carryRunRecordDir`), and `cleanRunLogs`
sweeps both scratch and durable roots while preserving every non-terminal owner, including paused/interrupted
runs. Checkpoint reclamation shares this domain ownership query; log ownership lookup failures preserve data. Verify analytics (`deriveTaskInput` in
`packages/app/src/services/verified-outcome.ts`) resolve verify verdicts durable-first via `readVerdictArtifact`.
Session migration redirects closed-run variables, artifact references and importer checkpoints in a domain-owned
transaction after confined byte publication. Import obligations, live references, malformed identities and conflicts
preserve sources. Export transfers canonical verdicts/receipts, artifact/task-link rows and owned retained directories;
the persist-out delegate refuses teardown on retained-record conflicts. Trace output references, failure logs and
installed driver instructions use the retained root.
Completed-scratch disposal equivalence is proven across verdicts, analytics, run records, artifact bytes, and
sessions; subsequent gates recreate scratch (`runLightGate`). Cleanup census sites are retained for
freshness and confinement correctness. The durable plane is kept git-proof-inert via `.git/info/exclude`
(`ensureDurablePlaneIgnored`). Automatic per-workflow terminal deletion and new retention policies are omitted
(ADR-131 invariant). Exact lifetimes, confinement, compatibility and failure behavior:
[disposable run storage](design/disposable-run-storage.md).

## 33. Embedded MCP 2.0+ Server (ADR-152; feature B9, tasks 1370–1374, 1445–1446; scoped manifest delegation B94, 1715–1717)

`spur self serve` mounts `mcpModule` (`apps/server/src/modules/mcp/`, registered in the server module
registry) on `POST /mcp` only when `server.mcp.enabled` is true (default off; enabled without the
unified `server.auth.tokenEnv` fails the config load; G94 retired the surface-bound
`server.mcp.authEnv` / `allowUnauthenticated` keys and the loader rejects them),
speaking stateless MCP 2.0+ Streamable HTTP: a
`2026-07-28` protocol-version floor rejects legacy versions and sessions instead of negotiating
them, and every request is self-contained (`application/json` or one request-scoped SSE frame).
The `sp_*` built-in catalog (over eight domains: task, feature, workflow, rule, decision,
coordination, builder, self) and three `spur://` resources delegate directly to `@gobing-ai/spur-app`
services, so a call is one service invocation and never a CLI spawn. `index.ts` is protocol
composition only: `TOOL_DESCRIPTORS` and the handler map each merge one module per domain
(`tools-<domain>.ts`), while argument readers, the annotation pair, the inline-section bridge and
the error classification live once in `tools-shared.ts`. Corpus facts behind the preflight tool are
read in `packages/app` beside the CLI's own reader, keeping the CLI thin (ADR-021) while both
surfaces share one seam. Tool-call telemetry (`mcp.*` events) carries the tool's origin
(`built-in` / `workflow` / `manifest`) and access class plus the transport hop and a sanitized
caller: a verified scoped caller's `callerId` wins, else sanitized `X-Spur-Actor`, else the
`_meta` client name — so a project ledger attributes the caller whether the request arrived
directly, through `spur mcp`, or through the gateway, and caller metadata never replaces the
verified principal. Manifest entries delegate to a scoped caller only when they declare
`effect: read | write` matching the caller's exact MCP scope and project restriction; one resolved
manifest entry authorizes each project call, and the gateway enforces scope and project binding
before warming, filters root discovery for the caller, and forwards the scoped bearer for upstream
revalidation. Response and audit rows carry no raw child output or argument values. The `spur mcp` bridge
(`apps/cli/src/commands/mcp.ts`) adapts legacy stdio tool clients
and sends stateless HTTP requests with the configured bearer. Tool and resource execution stays
on the server. The gateway
treats `/<prefix>/mcp` like `/<prefix>/a2a`: CSRF-exempt (bearer-authenticated), host allowlist
still first. Exact protocol, tools, resource confinement and bridge URL resolution:
[embedded MCP server](design/embedded-mcp-server.md).

## 34. Improvement Review — evidence triage and operator-approved routing (I627)

One coordinator turns a validated evidence report (history-anatomy first) into an identity-bound
operator decision; it never reinterprets raw history and never approves its own work.
`ImprovementReviewService` (`packages/app/src/services/improvement-review.ts`) owns receipt identity,
strict receipt/action/plan/result validation and native effects; the `improvement-review` builtin is a
thin transport. `config/workflows/improvement-review.yaml` is a host-executor-only graph (prepare →
optional gap reconciliation → plan → seal → approval → decide → claim → apply → task handoff →
finalize); an unattended override fails before agent dispatch.

Enforceable invariants:

- Receipts under `.spur/memory/improvement-reviews/` retain the report snapshot and its hash, action
  identities, decisions, sealed plans and native results; retries preserve rejected, deferred, stale
  and completed outcomes, and an uncertain application cannot be replaced.
- Approval is explicit per action and bound to `(reviewId, actionKey, fingerprint, sourceRevision,
  targetHash)`. Workflow profile, DecisionMaker, report publication and model completion supply no
  approval; changed source or target evidence makes a prior approval stale.
- Bounded low-impact code, documentation and Superskill-owned skill/command Markdown are eligible for
  a direct fix, written as exactly the approved bytes through the owner lifecycle. Protected harness,
  workflow, schema, migration, security and configured-corpus targets require the task route; file
  type alone is not the impact judgment.
- Approved checks run as executable plus argv through `ProcessExecutor`; native exit codes and
  bounded redacted output are the only certification.
- One FileSystem claim serializes application across processes. There is no TTL takeover or automatic
  replay, so an interrupted claim needs explicit reconciliation.
- Accepted complex work links an existing active task or becomes one CLI-created non-empty meta
  intake task; nothing is auto-adopted or auto-activated.

The scheduler job `daily-improvement-review` keeps the literal history import and the synchronous
`history-anatomy` report, then dispatches only the review asynchronously; importer exclusion and the
timeout are unchanged. No public noun, dependency or database table is added. Contract:
[improvement review](design/improvement-review.md).

## 35. Unified Auth, Local API Credentials and Machine Pairing (ADR-164; G93 and G94 implemented)

Every protocol surface authenticates against one operator token — the variable `server.auth.tokenEnv`
names (shipped default name `SPUR_MCP_TOKEN`) — plus machine-local caller credentials
(`~/.config/spur/callers.json`, 0600, digest-only; ADR-162) with `mcp:read`, `mcp:write`, `a2a:send`,
`worker` or `api` scope and an optional exact project/member binding. G94 retired the per-surface `authEnv` /
`allowUnauthenticated` keys and `server.allowUnauthenticatedApi`; the raw-layer loader guard rejects
them before merge or schema parse.

- **`/api/*` middleware.** `apps/server/src/middleware/api-auth.ts` mounts once before module
  registration and covers raw and oRPC routes alike. The exclusive, single-project
  [`tasks:read` scope](design/unified-auth-and-pairing.md#project-task-reader) admits only
  unfiltered task summaries and task event names. Independent
  [project summary readers](design/unified-auth-and-pairing.md#project-summary-readers)
  expose feature rows or aggregate coordination run counts. Both ingress points check the operation and
  the server removes all other fields before serialization. General API use requires the `api` scope or an operator
  credential; only bare `GET`/`HEAD /api/health` is public, beside the separately authenticated
  `POST`/`DELETE /api/session` sign-in exchange. A call is local only when the listener,
  socket peer and `Host` are loopback with no forwarding header; anything else is external and
  refused without a credential. `server.auth.localApi` defaults to `require`; explicit `warn` admits
  uncredentialed strictly-local calls and records one `guard.deprecated` event per client, route and
  process. A scope or project mismatch never falls back to `warn`.
- **Board sign-in.** `POST /api/session` exchanges the operator or an `api`-scoped credential for an
  HttpOnly, SameSite=Strict session cookie (12 hours, `Secure` behind an HTTPS origin), because
  `EventSource` cannot send an Authorization header; the gateway passes the cookie through to the
  project serve. The session logic lives in `packages/app/src/services/board-session.ts`.
- **Loopback client.** Spur's own CLI and services read the machine-local token
  (`~/.config/spur/local-token`, 0600) through `loopbackFetch`, which attaches the bearer only to
  loopback targets and refuses credential-bearing redirects.
- **Gateway.** `apps/server/src/gateway.ts` classifies ingress itself and applies the same policy
  before routing, warm-up or upstream contact, for root lifecycle controls and `/<prefix>/api/*`. An
  authorized local call reaches the upstream as a clean loopback hop; external traffic keeps its
  `x-forwarded-*` provenance and caller bearer for per-project revalidation, and the gateway never
  mints the machine-local token for an external caller.
- **Pairing.** `spur projects pair` exchanges an invite code over a pinned-TLS peer listener
  (`server.gateway.peerPort`, defaulting to the gateway port, bound to this machine's non-loopback
  addresses with a loopback fallback; pair credentials are valid on that listener alone), or
  over SSH with the same exchange. The gateway is the only process that dials a peer — it substitutes
  the pair credential for the locally authorized caller's bearer, cookies and forwarding headers —
  and sync merges the peer's projects and fleet members at read time as `<peer name>-<prefix>`
  imported rows. Hand-written config is never rewritten; a peer's own imported rows are not shown.

Enforceable invariants: an enabled MCP or A2A endpoint without `server.auth.tokenEnv` fails the
config load; external binds refuse closed; manifest tools blank the token variable from the child
environment; hand-written registry entries and project configuration are never rewritten by pairing.

Contracts: [unified auth and pairing](design/unified-auth-and-pairing.md),
[server contracts](design/server-contracts.md), [embedded MCP server](design/embedded-mcp-server.md),
[project gateway](design/project-gateway.md).

## Managed fleet assignments and scoped bot communication (accepted design — ADR-167, not yet built)

A scoped request resolves a project-qualified deployment before the inbox records its assignment. Coordination runs retain attempts, deadlines and provider references. The operator can inspect child evidence independently of corpus verification. A trusted coordinator owns the lease while providers work.

See [Managed fleet assignments and scoped bot communication](design/universal-agent-fleet.md).
