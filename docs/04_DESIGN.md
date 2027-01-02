---
doc: 04_DESIGN
owns: SURFACE — index of non-UI CLI, API, config, schema and boundary contracts
authority: derived
version: 1.128.2
derived_from: [03_ARCHITECTURE, codebase]
owner: Robin Min
updated_at: 2027-01-02
read_before: changing a command, flag, env var, or schema
edit_rules: 99 §6.5
sync: [T3, T9]
---

# 04 Design — Spur

Non-UI contract index. Detailed signatures, schemas and boundary behavior live in the linked
satellites. Feature state and execution evidence belong in their tool-owned records.

## UI/UX boundary & DESIGN.md

Root [DESIGN.md](../DESIGN.md) owns visual and interaction design;
[03 Architecture](03_ARCHITECTURE.md) owns system mechanisms.

## 0. Design satellites (`docs/design/`)

| Area | Reference |
| --- | --- |
| Managed fleet assignments, provider checkpoints and artifact consumption (G95) | [Managed fleet assignments and scoped bot communication](design/universal-agent-fleet.md) |
| CLI grammar, initialization, agents, teams and rules | [cli-contracts](design/cli-contracts.md) |
| dsh (DeepSeek Harness) wrapped-agent shim and Spur wiring (B81) | [dsh-agent-integration](design/dsh-agent-integration.md) |
| Implemented `self install`/`status` and staged builder tooling absorption (A93) | [concrete-spur-self](design/concrete-spur-self.md) |
| Board Settings tabview — General/Status/Config/Decisions over shared readiness collectors (A86) | [board-settings-tabview](design/board-settings-tabview.md) |
| Implemented downstream-usable absorption of remaining repository scripts (A94) | [downstream-tooling-absorption](design/downstream-tooling-absorption.md) |
| History CLI and refresh contracts | [history-cli-contracts](design/history-cli-contracts.md) |
| Feature sync and agent command contracts | [planning-command-contracts](design/planning-command-contracts.md) |
| Workflow-owned standalone verification (D67, shipped) | [workflow-owned-verification](design/workflow-owned-verification.md) · baseline [d67-verification-baseline](reports/d67-verification-baseline.md) · adoption [d67-verification-adoption](reports/d67-verification-adoption.md) |
| Workflow-owned standalone quality-gate remediation (D68; `fixall-pipeline` graph shipped, entry refinement in 1644, adopted in 1645) | [workflow-owned-fixall](design/workflow-owned-fixall.md) · baseline [workflow-owned-fixall-baseline](reports/workflow-owned-fixall-baseline.md) · adoption [workflow-owned-fixall-adoption](reports/workflow-owned-fixall-adoption.md) |
| Dogfood execution and report publication (H41; 1639 landed the `dogfood-pipeline` composition) | [workflow-owned-dogfood](design/workflow-owned-dogfood.md) · baseline [workflow-owned-dogfood-baseline](reports/workflow-owned-dogfood-baseline.md) |
| SHA-bound GitHub Actions repair (D69) | [workflow-owned-fixgha](design/workflow-owned-fixgha.md) |
| Workflow-owned preservation-safe refactoring (D97, shipped) | [workflow-owned-refactor](design/workflow-owned-refactor.md) · baseline [workflow-owned-refactor-baseline](reports/workflow-owned-refactor-baseline.md) · adoption [workflow-owned-refactor-adoption](reports/workflow-owned-refactor-adoption.md) |
| Configuration and asset contracts | [configuration-contracts](design/configuration-contracts.md) |
| Downstream Board modules — embedded config, native React contributions and iframe URLs | [downstream-board-modules](design/downstream-board-modules.md) |
| Board module UI kit — shared shell primitives specifier, installed-package types and the starter template | [board-module-ui-kit](design/board-module-ui-kit.md) |
| Board Files — project tree and read-only source preview | [board-file-explorer](design/board-file-explorer.md) |
| Data and output contracts | [data-output-contracts](design/data-output-contracts.md) |
| Server bootstrap and scheduler contracts | [server-contracts](design/server-contracts.md) |
| Planning records and lifecycle contracts | [planning-record-contracts](design/planning-record-contracts.md) |
| Planning workflow and operation contracts | [planning-workflow-contracts](design/planning-workflow-contracts.md) |
| Explicit bounded improvement of code and prompt artifacts (I63) | [measured-improvement](design/measured-improvement.md) |
| Goal-first improvement, profiles and evaluator preparation (I64) | [goal-first measured improvement](design/goal-first-measured-improvement.md) |
| Qualified process-memory profile (delivered) and loaded-skill profile (awaiting a real-host loading run) (I65) | [measured-improvement evaluator catalog](design/measured-improvement-evaluator-catalog.md) |
| Experiment proposal/SIM lineage and evidence-qualified outcome recording (I66) | [measured-improvement lineage](design/measured-improvement-lineage.md) |
| Opt-in bounded improvement campaigns (I67): activation/admission surface delivered, dispatch and monitoring pending | [measured-improvement campaigns](design/measured-improvement-campaigns.md) |
| Closed-loop daily self-improvement — arithmetic gate, SIM feedback closure, verifier-grounded failure clustering, Tier-2 `/sp:dev-improve` handoff (I628) | [closed-loop-self-improvement](design/closed-loop-self-improvement.md) |
| Proposed workflow evaluation through external measurement receipts (I68) | [workflow-eval improvement](design/workflow-eval-improvement.md) |
| Feature `deprecated` status — frozen lifecycle state and affected surfaces (F42) | [feature-deprecated-status](design/feature-deprecated-status.md) |
| Task `deprecated` status — frozen task lifecycle state, guards and exempt write set (F43) | [task-deprecated-status](design/task-deprecated-status.md) |
| Local-first hybrid search — exact (rg) + semantic (zg) over docs and code (feature A34) | [hybrid-search.md](design/hybrid-search.md) |
| Observability and HTTP read contracts | [observability-contracts](design/observability-contracts.md) |
| Projects Database tab — read-only table browser over the project database (feature G631) | [projects-database-tab](design/projects-database-tab.md) |
| Essential workflow checks and observable execution | [essential-workflow-checks.md](design/essential-workflow-checks.md) |
| Executor availability | [executor-availability.md](design/executor-availability.md) |
| Stage-based model routing policy (feature B22, implemented; opt-in until the B23 trial is accepted) | [stage-model-routing.md](design/stage-model-routing.md) |
| Session-pinned headless dispatch and executor availability lifecycle (B6/B7/B8/G66) | [session-pinned-dispatch.md](design/session-pinned-dispatch.md) |
| rd3 Migration — System Design | [rd3-migration-design.md](design/rd3-migration-design.md) |
| Server-Side Adjustment — Design | [server-side-adjustment-design.md](design/server-side-adjustment-design.md) |
| Server-Side Adjustment — Finalized Feature List | [server-side-adjustment-feature-finalized.md](design/server-side-adjustment-feature-finalized.md) |
| Root test lanes — subprocess classifier manifest and drift guard; two-lane root run rejected (feature H161) | [laned-root-test-suite.md](design/laned-root-test-suite.md) |
| Heavy-suite lanes — run-scoped shared Board build + concurrent-safe and serial heavy phases (feature H162) | [heavy-suite-lanes.md](design/heavy-suite-lanes.md) |
| Formal invariants, counterexample ledger and historical bug property mapping | [formal-invariants.md](design/formal-invariants.md) |
| Workflow run observability | [workflow-observability.md](design/workflow-observability.md) |
| Workflow composition contract | [workflow-composition-contract.md](design/workflow-composition-contract.md) |
| Workflow execution foundation — one interpreter, executor-agnostic `agent.run` dispatch, work item + receipt, builtins, decision gates, leases (feature D65) | [workflow-execution-foundation.md](design/workflow-execution-foundation.md) |
| Workflow reading surface — server workflows endpoint + settings workflows tab (2026-09-22) | [workflows-reading-surface.md](design/workflows-reading-surface.md) |
| Spur artifact composition and evolution: workflow layers, spur-composer, spur-doctor (feature I21) | [spur-artifact-evolution.md](design/spur-artifact-evolution.md) |
| Workflow shell ownership surface (feature D6, task 0608; amended by 0625) | [workflow-shell-ownership.md](design/workflow-shell-ownership.md) |
| Design — `/sp:dev-plan` design-doc generation (design by default / `--skip-design`) | [dev-plan-design-doc-generation.md](design/dev-plan-design-doc-generation.md) |
| Design — `--agent` on critical dev-* commands + `sp:dogfood-testing` extraction | [dev-agent-flag-and-dogfood-skill.md](design/dev-agent-flag-and-dogfood-skill.md) |
| Historical inline-host contract — superseded by ADR-087 | [agent-inline-host-session.md](design/agent-inline-host-session.md) |
| Design — Dev-command argument contract | [dev-command-argument-contract.md](design/dev-command-argument-contract.md) |
| Design — `/sp:dev-refactor` lens-routed refactoring with a preservation contract (feature H13) | [dev-refactor-command.md](design/dev-refactor-command.md) |
| End-to-end workflow proposal | [e2e-workflow-for-system-development.md](design/e2e-workflow-for-system-development.md) |
| Design — Portable `AGENTS.md` harness contract | [portable-agents-harness-contract.md](design/portable-agents-harness-contract.md) |
| Feature-tree status affordance — design | [feature-tree-status-affordance.md](design/feature-tree-status-affordance.md) |
| Feature action-progress design | [feature-action-progress-transparency.md](design/feature-action-progress-transparency.md) |
| Feature check `--strict`: AC satisfaction (tasks 0340, 0410, 0561, 0672) | [feature-check-strict-ac-satisfaction.md](design/feature-check-strict-ac-satisfaction.md) |
| Lifecycle Projection Integrity (task 0625) | [lifecycle-projection-integrity.md](design/lifecycle-projection-integrity.md) |
| History Data Processing Architecture — Ingestion, Materialization, and Query Plane | [history-data-processing.md](design/history-data-processing.md) |
| History capability detection — commands, subagents, and ordinary skills (E93; accepted design) | [history-capability-detection.md](design/history-capability-detection.md) |
| Tool Call Arguments Extraction, Ingestion Diagnostics, and Field Provenance Standard Procedure | [history-importer-arguments-provenance.md](design/history-importer-arguments-provenance.md) |
| History Refresh Process Isolation and Single-Flight Execution | [history-refresh-process-isolation.md](design/history-refresh-process-isolation.md) |
| History Incremental Materialization — Refresh Watermark, Bucket-Scoped Rollups, and Precomputed Serving | [history-incremental-materialization.md](design/history-incremental-materialization.md) |
| Project switcher — system design (feature K1) | [project-switcher.md](design/project-switcher.md) |
| Project gateway — one port, path prefixes, LaunchAgent; structured event log, health counters and the cross-project delegation/daily-view contracts layered on it (K4/K42/G91/K43, ADR-151); fleet lifecycle — `projects start\|stop --all`, pinned `preferredPort` and gateway card lifecycle endpoints (K47, ADR-037 amendment); G93 API authorization and paired-peer project routing (ADR-164) | [project-gateway.md](design/project-gateway.md) |
| Unified auth for MCP, A2A, `/api/*` and the gateway; machine pairing, peer sync and remote project routing (G93, ADR-164; implemented; G94 retirement landed, shipping in the same release) | [unified-auth-and-pairing.md](design/unified-auth-and-pairing.md) |
| Fleet declaration in spur config — `agent.fleet` + member session modes/observability (G65, G66) | [fleet-config-declaration.md](design/fleet-config-declaration.md) |
| Workflow catalogue refactor — check receipts, `decide` action, fleet executor, measured candidates (feature D64) | [workflow-catalogue-refactor.md](design/workflow-catalogue-refactor.md) |
| Workflow execution economy — check receipts, two-tier checks and feature-scoped repo-wide gate (feature D62, ADR-117/118/119) | [workflow-execution-economy.md](design/workflow-execution-economy.md) |
| Workflow consolidation — feature-lifecycle owns verification, wrapup/idea on D65 primitives, three workflows removed (feature D66) | [workflow-consolidation.md](design/workflow-consolidation.md) |
| Decision catalogs and the `spur decision` noun — layered catalogs, CLI contract (`list`/`show`/`run`/`status`/`outcome`), per-decision maker config, `decisions.outcomeMap` accuracy scoring, staged workflow adoption (features D961/D9611, ADR-134) | [decision-catalog.md](design/decision-catalog.md) |
| Decision lifecycle events, decision log table and Board Decisions tab, reliability report, workflow decision-point audit and staged adoption roadmap (feature D9611) | [decision-observability-and-adoption.md](design/decision-observability-and-adoption.md) |
| Workflow run log (all-in-one per-run log) | [workflow-run-log.md](design/workflow-run-log.md) |
| Brainstorm: Workflow observability, traceability, live output, and steering for `spur workflow run` | [brainstorm-workflow-observability-steering.md](design/brainstorm-workflow-observability-steering.md) |
| Cross-process workflow steering control channel | [workflow-steering-control-channel.md](design/workflow-steering-control-channel.md) |
| Spur Board UI Layout Optimization & Global Orchestrator Agent Interface — Design | [board-ui-layout-and-global-agent-bar.md](design/board-ui-layout-and-global-agent-bar.md) |
| Workspace Board module — team-scoped composition — **superseded by ADR-116** (retired by 0849; project scope now lives in the Projects module) | [workspace-design.md](design/workspace-design.md) |
| Plugin-Surface Parity Harness — design | [plugin-surface-parity.md](design/plugin-surface-parity.md) |
| Actionable observability context | [actionable-observability-context.md](design/actionable-observability-context.md) |
| System Events human table projection | [system-events-human-table.md](design/system-events-human-table.md) |
| Inter-agent control plane | [inter-agent-control-plane.md](design/inter-agent-control-plane.md) |
| Fleet task turns and measured warm execution (G74, ADR-145; implemented — `fleet-e2e --perf --modes` lane comparison) | [fleet-task-turn-execution.md](design/fleet-task-turn-execution.md) |
| Named-agent dispatch with A2A as a hidden member transport (G8 sender 1333–1335; G9 listener 1336; two-install dispatch and write fencing 1337); project-addressed members through the gateway, refresh-on-read receipts and the shipped delegation workflows (1395–1397; ADR-148) | [a2a-member-transport.md](design/a2a-member-transport.md) |
| Unified MCP + A2A orchestration, native client, handoff and warm-pool contracts, and message surface retirement (G82/G83, ADR-160; remaining runtime gaps tracked in the linked design's review) | [unified-mcp-a2a-orchestration.md](design/unified-mcp-a2a-orchestration.md) |
| Embedded MCP 2.0+ server in spur self serve — stateless Streamable HTTP `POST /mcp`, bearer auth, built-in `sp_*` tools over eight domains, `spur://` resources, tool-call telemetry with hop/caller headers, `spur mcp` stdio bridge, scoped manifest delegation by declared `effect` on project and gateway MCP (B9, B94, ADR-152; implemented by 1370–1374, 1445–1446, 1715–1717) | [embedded-mcp-server](design/embedded-mcp-server.md) |
| Which agents can consume the embedded MCP server, over which transport, with sources and verdicts (B92, task 1393) | [mcp-agent-adoption](design/mcp-agent-adoption.md) |
| Verified attached fleet occupants (historical: retired by G81 1512 and G82 1544; G75, ADR-146; §3 guest renewal + §4 `join --member` implemented by 1279/1281, §5 attached stages + drain by 1282, probe report `docs/reports/fleet-host-capabilities.json` by 1280) | [fleet-attached-occupants.md](design/fleet-attached-occupants.md) |
| SpurOp — registered typed fleet operations over A2A: `spur.op/v1` envelope, `(type, action)` → slash-command registry, corpus done, pinned `to`, receiver `accepts` (G84, ADR-161; implemented by 1580–1583). §6: one operation catalog and call context behind every surface (G85, ADR-163; designed, not implemented) | [spur-op-dispatch.md](design/spur-op-dispatch.md) |
| Operation execution paths and results in Trace: one read model, Turn and Work, failure cause, Operations list and message links (E722; designed, not implemented) | [operation-trace.md](design/operation-trace.md) |
| Hub client profile schemaVersion 1, pull-lane worker loop, caller scopes and status-only hub doctor probe (task 1656 R2/R3/R6; ADR-162) | [hub-client-profile.md](design/hub-client-profile.md) |
| Parallel fleet orchestration — worktree lanes, lane admission and the gated merge queue (G76, ADR-149; implemented by 1341–1346 — `'integrate'` claim slot, `fleet.task.integrated` admission, lane `cwd` in the fleet work-item envelope, remote `sp/remote-*` landing, `--perf --modes batch`) | [fleet-orchestration-lanes.md](design/fleet-orchestration-lanes.md) |
| Historical spine cost/drift measurement — analysis only | [dev-spine-cost-and-drift.md](design/dev-spine-cost-and-drift.md) |
| Event tracking — System Event 5W1H SSOT | [event-tracking.md](design/event-tracking.md) |
| E7 run-record contract — implemented (two-file pair, terminal state projection, inline driver setup); Feature E72 Trace tab + run progress route — implemented (2026-10-04) | [run-record-contract.md](design/run-record-contract.md) |
| Branch topology report (`spur builder show-branches`), flat `builder pr-<verb>` verbs and local-first `/sp:dev-pr-review` (feature A951; implemented) | [builder-branches-and-pr-review.md](design/builder-branches-and-pr-review.md) |
| E71 disposable run storage and durable evidence (ADR-131; implemented) | [disposable-run-storage.md](design/disposable-run-storage.md) |
| Board module-boundary recommendations — **superseded by ADR-116** (the Workspace/Inbox/Teams split is retired; current boundary in [project-switcher.md](design/project-switcher.md)) | [board-module-boundaries.md](design/board-module-boundaries.md) |
| History Board module — Conversation Analytics & Agent Forensic Plane | [history-board-module.md](design/history-board-module.md) |
| Design Satellite: History Board Tool Using Tab | [history-board-tool-using-tab.md](design/history-board-tool-using-tab.md) |
| Observability Board module — Frontend Enhancement & Tab Consolidation | [observability-frontend-enhancement.md](design/observability-frontend-enhancement.md) |
| Observability Board Module Refactor: Summary Tab, 4h Default, Truthful Jobs Table, and Schedule Tracing | [observability-module-refactor.md](design/observability-module-refactor.md) |
| MCP, A2A and workflow operational execution observability (J95, implemented by 1666–1668) | [operational-execution-observability.md](design/operational-execution-observability.md) |
| Harness surface governance | [harness-surface-governance.md](design/harness-surface-governance.md) |
| Change-set secret scan — rule preset behind `/sp:dev-gitmsg` and `/sp:dev-changelog`, fail-closed oversized-file reporting (C5/C6; implemented in Spur; engine §3.6 awaiting release, Spur adoption §3.7 pending 1695) | [change-set-secret-scan.md](design/change-set-secret-scan.md) |
| Stack-neutral SDLC actions — `builder.actions`, `spur self exec`, script-structure layers (A92; implemented) | [sdlc-actions.md](design/sdlc-actions.md) |
| Features Board layout design | [features-board-layout-refactor.md](design/features-board-layout-refactor.md) |
| Universal config loading | [universal-config-loading.md](design/universal-config-loading.md) |
| Agent doctor as the routing inspection surface | [agent-doctor-inspection-surface.md](design/agent-doctor-inspection-surface.md) |
| Tasks Module — History-Shell Parity (F72) | [tasks-module-shell-parity.md](design/tasks-module-shell-parity.md) |
| Integrations status contract, MCP/A2A protocol fixes and read-only agent readiness (A82; ADR-148 amendment 2026-11-21; 1449) | [integrations-module.md](design/integrations-module.md) |
| Integrations module retirement — destinations, redirects, gateway MCP client setup (A89; implemented) | [integrations-module-retirement.md](design/integrations-module-retirement.md) |
| History anatomy: daily cache, ad-hoc diagnosis, and bounded migration | [history-anatomy.md](design/history-anatomy.md) |
| Environment-improvement lens | [environment-improvement-lens.md](design/environment-improvement-lens.md) |
| Active session review | [session-review.md](design/session-review.md) |
| Execution deadlines and renewable job ownership | [execution-deadlines.md](design/execution-deadlines.md) |
| External jobs (`job.await`, `spur.job/v1`, daemon wait, resource admission) | [external-jobs.md](design/external-jobs.md) |
| System-event ingestion and presentation | [observabilities-module-polish.md](design/observabilities-module-polish.md) |
| Task creation and readiness | [task-creation-readiness.md](design/task-creation-readiness.md) |
| Historical forensics measurement (2026-08-17; evidence, not a current contract) | [sqlite-forensics-token-time-per-step.md](design/sqlite-forensics-token-time-per-step.md) |
| Gate bounds and host-pause attribution (1319) | [gate-bounds-and-pause-attribution.md](design/gate-bounds-and-pause-attribution.md) |
| RSI Phase 1 — stratified golden eval suite, Pareto promotion gate and budget enforcement (I621) | [rsi-eval-and-measurement-spine.md](design/rsi-eval-and-measurement-spine.md) |
| RSI Phase 2 — typed proposal queue and Self-Improvement Memory (I622) | [rsi-proposal-queue-and-sim.md](design/rsi-proposal-queue-and-sim.md) |
| RSI Phase 3 — Tier 0–3 autonomy, worktree-lane ratchet and canary rollback (I623) | [rsi-worktree-ratchet-and-canary-rollback.md](design/rsi-worktree-ratchet-and-canary-rollback.md) |
| RSI Phase 4 — cross-project failure signals (`spur projects signals`), Tier-2 upstream delivery and GEPA skill tuning (I624, ADR-157) | [rsi-cross-project-compounding-and-gepa.md](design/rsi-cross-project-compounding-and-gepa.md) |
| Improvement Review — generic evidence triage, explicit approval, bounded direct fixes and one task handoff (I627) | [improvement-review.md](design/improvement-review.md) |

Existing section headings below forward to their detailed owners so historical references remain valid.

## 1. CLI Surface

See [contract detail](design/cli-contracts.md#1-cli-surface).

### 1.0 CLI grammar

See [contract detail](design/cli-contracts.md#10-cli-grammar).

### 1.0.1 Shared option registry (0618)

See [contract detail](design/cli-contracts.md#101-shared-option-registry-0618).

### 1.1 Committed product commands

See [contract detail](design/cli-contracts.md#11-committed-product-commands).

#### `spur self init [--name <name>] [--force] [--minimal] [--json]`

See [contract detail](design/cli-contracts.md#spur-init---name-name---force---minimal---json).

#### `spur builder bump-ver <package-id|--all> <version> [--push]` · `spur builder drop-tags <package-id|--all> <version> [--remote]`

Named, versioned root-only repositories are supported as single-package release targets.

See [contract detail](design/cli-contracts.md#spur-builder-bump-ver-package-id--all-version---push--spur-builder-drop-tags-package-id--all-version---remote).

#### `spur agent run <prompt> [--agent <name>] [--spec <id>] [--continue] [--model <name>] [--mode <mode>] [--cwd <path>] [--drain] [--json]`

Direct Pi JSON runs can opt into OpenCode provider attribution with `SPUR_PI_PROVIDER_EVIDENCE=1`. See [contract detail](design/cli-contracts.md#spur-agent-run-prompt---agent-name---spec-id---continue---model-name---mode-mode---cwd-path---drain---json).

#### `spur agent trace <runId> [--follow] [--timeout <ms>] [--json]`

See [contract detail](design/cli-contracts.md#spur-agent-trace-runid---follow---timeout-ms---json).

#### `spur agent list [--json] [--server <url>]`

See [contract detail](design/cli-contracts.md#spur-agent-list---json---specs---server-url).

#### `spur agent status [--server <url>] [--json]`

See [contract detail](design/cli-contracts.md#spur-agent-status---server-url---json).

#### `spur agent doctor [agent] [--json] [--probe-health] [--force-refresh] [--hub-profile <path>]`

See [contract detail](design/cli-contracts.md#spur-agent-doctor-agent---json---probe-health---force-refresh).
`--hub-profile <path>` adds the opt-in, read-only hub probe (task 1656 R6): `healthy` | `unreachable` |
`host-rejected` | `unauthenticated` | `insufficient-scopes`, statuses only, no mutation or secret.

#### `spur agent caller-issue <callerId> --scope <scope>... [--project <id> [--member <id>]] [--expires-in <days>] [--json]` · `spur agent caller-rotate <callerId> [--json]` · `spur agent caller-revoke <callerId> [--json]`

Machine-local per-caller credentials (task 1656 R2; ADR-162; G93 1704). The raw token is printed once on
stdout; `~/.config/spur/callers.json` (0600, `SPUR_CALLERS_FILE` override) stores only its SHA-256
digest and is written as registry version 2 once a record uses a version 2 field. Scopes: `mcp:read`,
`mcp:write`, `a2a:send`, `worker`, `api`; `--project` alone limits the caller to that project for every
scope, with `--member` it keeps the exact worker binding. New callers expire after 90 days unless
`--expires-in <days>` says otherwise; no token is accepted as a command-line argument.

#### `spur task claim <wbs> [--json]` · `spur task heartbeat <wbs> --attempt-token <token> [--json]` · `spur task release <wbs> --attempt-token <token> [--json]`

Owner-bound corpus claim fencing (task 1656 R4; ADR-162): one `task_claims` lease per (project, WBS),
`attemptToken` required on claimed mutations (`task update --attempt-token`, `task record --attempt-token`),
typed `already-claimed`/`stale-claim` refusals; expired/released managed wip is re-claimable with
evidence intact.

#### `spur agent usage [--dry-run] [--source <name>] [--json] [--json-envelope]`

See [contract detail](design/cli-contracts.md#spur-agent-usage---dry-run---source-name---json---json-envelope).

#### `spur agent report` (hidden hook plumbing) · `join` · `leave` · `wait` (retired, G81 1512)

See [contract detail](design/cli-contracts.md#spur-agent-report---state-workingidleblocked---seq-ns---spec-id---json--spur-agent-join---role-name---id-id---session-id-sid---pid-n---executor-name---json--spur-agent-leave-id---session-id-sid---json).

#### `spur message` — retired (G82 1551)

The public `spur message` noun is gone: `send`, `inbox`, `show`, `read`, `reply` and `watch` no
longer exist on the CLI, and the operator conversation is an A2A `contextId` thread
(`a2a.threads.*` in `@gobing-ai/spur-contracts`) over the private `inbox_messages` ledger. Historical
contract detail: [cli-contracts.md](design/cli-contracts.md#spur-message-retired-g82-1551).


#### `spur agent start <spec-id> [--server <url>] [--json]` · `spur agent stop <spec-id> [--server <url>] [--json]`

See [contract detail](design/cli-contracts.md#spur-agent-start-spec-id---server-url---json--spur-agent-stop-spec-id---server-url---json).

#### `spur rule run [--preset <name>] [--file <path>] [--rule <id>] [--fail-on <severity>] [--stop-on-first [<severity>]] [--fix-mode <mode>] [--dry-run] [--verbose] [--json]`

See [contract detail](design/cli-contracts.md#spur-rule-run---preset-name---file-path---rule-id---fail-on-severity---stop-on-first-severity---fix-mode-mode---dry-run---verbose---json).

#### `spur rule validate [--file <path>|--preset <name>|<path>] [--kind <type>] [--no-schema] [--json]` · `spur rule list [--preset <name>] [--json]` · `spur rule trace [run-id] [--preset <name>] [--status <s>] [--since <date>] [--last <n>] [--json]`

See [contract detail](design/cli-contracts.md#spur-rule-validate---file-path--preset-namepath---kind-type---no-schema---json--spur-rule-list---preset-name---json--spur-rule-trace-run-id---preset-name---status-s---since-date---last-n---json).

#### `spur workflow show <workflow.yaml> [--format <mermaid|todo>] [--json]` · `spur workflow validate <workflow.yaml> [--json] [--no-schema]` · `spur workflow run <workflow.yaml> [--run-id <id>] [--vars <json>] [--dry-run] [--async] [--from <state-id>] [--from-run <run-id>] [--no-plan] [--detail <minimal|invocation|full>] [--quiet|--silent|--verbose] [--trace-file] [--steer] [--no-log] [--json]` · `spur workflow continue [run-id] [--yes] [--answer <yes|no|cancel> | --answer-text <text>] [--async] [--no-log] [--json]` · `spur workflow cancel <run-id> [--json]` · `spur workflow list [--json]` · `spur workflow trace [run-id] [--workflow <name>] [--status <s>] [--since <date>] [--last <n>] [--view progress] [--follow] [--poll <ms>] [--output] [--timeout <ms>] [--json]` · `spur workflow clean [--older-than <minutes>] [--force] [--logs] [--dry-run] [--json]`

See [contract detail](design/cli-contracts.md#spur-workflow-show-workflowyaml---format-mermaidtodo---json--spur-workflow-validate-workflowyaml---json---no-schema--spur-workflow-run-workflowyaml---run-id-id---vars-json---dry-run---async---from-state-id---from-run-run-id---no-plan---detail-minimalinvocationfull---quiet--silent--verbose---trace-file---steer---no-log---json--spur-workflow-continue-run-id---yes---answer-yesnocancel----answer-text-text---async---no-log---json--spur-workflow-cancel-run-id---json--spur-workflow-list---json--spur-workflow-trace-run-id---workflow-name---status-s---since-date---last-n---follow---poll-ms---output---timeout-ms---json--spur-workflow-clean---older-than-minutes---force---logs---dry-run---json--spur-workflow-progress-run-id---json).

#### `spur workflow proposals [--status <s>]... [--target <path>] [--limit <n>] [--json]` · `spur workflow proposal-ingest --file <json> [--json]` · `spur workflow memory [--finding-key <k>] [--target <path>] [--limit <n>] [--json]` · `spur workflow trial-record --proposal <id> --outcome <o> --delta-file <json> [--root-cause <text>] [--cooldown-hours <n>] [--run-id <id>] [--json]`

The RSI proposal queue and Self-Improvement Memory (feature I622 / task 1491). Zero new top-level
nouns (ADR-130 / A35): typed proposals govern workflow·rule·decision·skill evolution, so they sit
beside `workflow eval` / `workflow promote-*`. Ingest validates every item before any write and
applies the batch atomically; SIM suppression (`sim-cooldown` / `sim-repeat-negative`) keeps an
autonomous loop from re-running a dead end. Schema and data flow:
[design](design/rsi-proposal-queue-and-sim.md#4-cli-surface-zero-new-top-level-nouns--adr-130--a35).

#### `spur history import --source <source> [--file <path>|--root <path>] [--mode <mode>] [--dry-run] [--source-timeout <ms|none>] [--json]`

See [contract detail](design/history-cli-contracts.md#spur-history-import---source-source---file-path--root-path---mode-mode---dry-run---source-timeout-msnone---json).

##### Assistant-step duration provenance — `duration_source` (task 0702 R2, T3)

See [contract detail](design/history-cli-contracts.md#assistant-step-duration-provenance--duration_source-task-0702-r2-t3).

#### `spur history daily [--since <iso>] [--until <iso>] [--root <path>] [--source-timeout <ms|none>] [--mode <name>] [--json]`

See [contract detail](design/history-cli-contracts.md#spur-history-daily---since-iso---until-iso---root-path---source-timeout-msnone---mode-name---json).

#### `spur history analyze [--since <iso>] [--until <iso>] [--source <s|all>] [--session <id>] [--run <runId>] [--task <wbs>] [--top <n>] [--out <path>] [--json]`

See [contract detail](design/history-cli-contracts.md#spur-history-analyze---since-iso---until-iso---source-sall---session-id---run-runid---task-wbs---top-n---out-path---json).

#### `spur self maintain --reset-history --yes [--json]` (hidden alias `spur history reset` since A372 1594)

See [contract detail](design/history-cli-contracts.md#spur-history-reset---yes---json).

#### `spur history report [path] [--mode <name>] [--task <wbs>] [--top <n>] [--json]`

See [contract detail](design/history-cli-contracts.md#spur-history-report-path---mode-name---task-wbs---top-n---json).

#### History nightly loop — scheduling surface and observability (task 0471)

See [contract detail](design/history-cli-contracts.md#history-nightly-loop--scheduling-surface-and-observability-task-0471).

#### History completion-triggered refresh — coalesced enqueue on work completion (task 0549)

See [contract detail](design/history-cli-contracts.md#history-completion-triggered-refresh--coalesced-enqueue-on-work-completion-task-0549).

#### `spur feature sync [id] [--all] [--dry-run] [--force] [--folder <path>] [--json]`

See [contract detail](design/planning-command-contracts.md#spur-feature-sync-id---all---dry-run---force---folder-path---json).

#### `spur task scaffold-tests <wbs> [--file <path>] [--folder <path>] [--json]`

See [contract detail](design/planning-command-contracts.md#spur-task-scaffold-tests-wbs---file-path---folder-path---json).

### 1.2 Supporting utilities

See [contract detail](design/planning-command-contracts.md#12-supporting-utilities).

### 1.3 Agent command surface — commands as SSOT (feature H5 (was O), ADR-032)

See [contract detail](design/planning-command-contracts.md#13-agent-command-surface--commands-as-ssot-feature-h5-was-o-adr-032).

#### 1.3.1 `/sp:dev-find-conflict` — authority-aware conflict audit (feature H11, task 0486)

See [contract detail](design/planning-command-contracts.md#131-spdev-find-conflict--authority-aware-conflict-audit-feature-h11-task-0486).

#### 1.3.2 `/sp:dev-find-feature` — feature frontier prioritizer (feature H12, tasks 0497, 0498)

See [contract detail](design/planning-command-contracts.md#132-spdev-find-feature--feature-frontier-prioritizer-feature-h12-tasks-0497-0498).

#### 1.3.3 `/sp:dev-refactor` — lens-routed refactoring with a preservation contract (feature H13, tasks 0883–0886; workflow-owned D97 1653)

See [surface contract detail](design/dev-refactor-command.md) and [workflow-owned refactoring](design/workflow-owned-refactor.md).

## 2. Configuration

See [contract detail](design/configuration-contracts.md#2-configuration).

### 2.1 Project config — `.spur/config.yaml` (ADR-017)

See [contract detail](design/configuration-contracts.md#21-project-config--spurconfigyaml-adr-017).

### 2.2 App config — `@gobing-ai/spur-config` (Zod)

See [contract detail](design/configuration-contracts.md#22-app-config--gobing-aispur-config-zod).

### 2.3 Default config assets — repo-root `./config` (ADR-015)

See [contract detail](design/configuration-contracts.md#23-default-config-assets--repo-root-config-adr-015).

### 2.4 Config loader — single facade in `@gobing-ai/spur-config` (ADR-027)

See [contract detail](design/configuration-contracts.md#24-config-loader--single-facade-in-gobing-aispur-config-adr-027).

### 2.5 Transition-shim manifest & gate (task 0541, feature B2)

See [contract detail](design/configuration-contracts.md#25-transition-shim-manifest--gate-task-0541-feature-b2).

### 2.6 Plugin-script contract manifest & gate (task 0600, ADR-065)

See [contract detail](design/configuration-contracts.md#26-plugin-script-contract-manifest--gate-task-0600-adr-065).

## 3. Data Shapes

See [contract detail](design/data-output-contracts.md#3-data-shapes).

### 3.1 Tables (composed package-owned schema, ADR-007)

See [contract detail](design/data-output-contracts.md#31-tables-composed-package-owned-schema-adr-007).

### 3.2 SourceDefinition (history import)

See [contract detail](design/data-output-contracts.md#32-sourcedefinition-history-import).

### 3.3 Analytics records

See [contract detail](design/data-output-contracts.md#33-analytics-records).

## 4. Output Conventions

See [contract detail](design/data-output-contracts.md#4-output-conventions).

### 4.1 CLI `--json` shape inventory (F95 / task 0693, swept 2026-08-27 @ emit set below)

See [contract detail](design/data-output-contracts.md#41-cli---json-shape-inventory-f95--task-0693-swept-2026-08-27--emit-set-below).

### 4.2 Citation convention — prefer `path:symbol` over `path:line` (task 0694, F94)

See [contract detail](design/data-output-contracts.md#42-citation-convention--prefer-pathsymbol-over-pathline-task-0694-f94).

## 5. Server/Web Surface (current slice)

See [contract detail](design/server-contracts.md#5-serverweb-surface-current-slice).

### 5.1 Bootstrap (ADR-019, ADR-036)

See [contract detail](design/server-contracts.md#51-bootstrap-adr-019-adr-036).

### 5.2 Scheduler surface — `bootstrap.scheduler` (task 0734)

See [contract detail](design/server-contracts.md#52-scheduler-surface--bootstrapscheduler-task-0734).

## 6. Plugin System (Removed — ADR-012 amended 2026-06-09)

See [contract detail](design/server-contracts.md#6-plugin-system-removed--adr-012-amended-2026-06-09).

### 6.1 Current state

See [contract detail](design/server-contracts.md#61-current-state).

### 6.2 Deferred (not permanently rejected)

See [contract detail](design/server-contracts.md#62-deferred-not-permanently-rejected).

## 7. Planning Layer Surface (reserved — ADR-020; filled by Roadmap §1.5 Stage D)

See [contract detail](design/planning-record-contracts.md#7-planning-layer-surface-reserved--adr-020-filled-by-roadmap-15-stage-d).

### 7.1 `spur task` commands

See [contract detail](design/planning-record-contracts.md#71-spur-task-commands).

### 7.2 `spur feature` commands

See [contract detail](design/planning-record-contracts.md#72-spur-feature-commands).

### 7.3 Frontmatter schemas

See [contract detail](design/planning-record-contracts.md#73-frontmatter-schemas).

### 7.3.1 Task frontmatter — `taskFrontmatterSchema`

See [contract detail](design/planning-record-contracts.md#731-task-frontmatter--taskfrontmatterschema).

### 7.3.2 Feature frontmatter — `featureFrontmatterSchema`

See [contract detail](design/planning-record-contracts.md#732-feature-frontmatter--featurefrontmatterschema).

### 7.3.3 Canonical status vocabularies

See [contract detail](design/planning-record-contracts.md#733-canonical-status-vocabularies).

### 7.4 Section-Status-Matrix + planning event catalog

See [contract detail](design/planning-record-contracts.md#74-section-status-matrix--planning-event-catalog).

### 7.5 Lifecycle workflow definitions

See [contract detail](design/planning-workflow-contracts.md#75-lifecycle-workflow-definitions).

#### Agent capability attestation

See [contract detail](design/planning-workflow-contracts.md#agent-capability-attestation).

### 7.6 Task DTOs (oRPC contract)

See [contract detail](design/planning-workflow-contracts.md#76-task-dtos-orpc-contract).

### 7.7 Agent answer capture primitives (ADR-024)

See [contract detail](design/planning-workflow-contracts.md#77-agent-answer-capture-primitives-adr-024).

### 7.8 `sp:dev-*` command operations

See [contract detail](design/planning-workflow-contracts.md#78-spdev--command-operations).

### 7.8a Process inventory (Observability → Processes)

See [contract detail](design/observability-contracts.md#78a-process-inventory-observability--processes).

### 7.8b Legacy tool-use ledger endpoint

See [contract detail](design/observability-contracts.md#78b-tool-use-ledger-observability--tool-using).

### 7.8c Observability Summary aggregations

See [contract detail](design/observability-contracts.md#78c-observability-summary-aggregations).

### 7.8d Operational MCP metrics

See [contract detail](design/observability-contracts.md#78d-operational-mcp-metrics).

### 7.8e Operational A2A metrics

See [contract detail](design/observability-contracts.md#78e-operational-a2a-metrics).

### 7.8f Operational workflow metrics

See [contract detail](design/observability-contracts.md#78f-operational-workflow-metrics).

### 7.9 System Event catalog

See [contract detail](design/observability-contracts.md#79-system-event-catalog).

### 7.10 System event correlation columns (task 0369)

See [contract detail](design/observability-contracts.md#710-system-event-correlation-columns-task-0369).

## Workflow run-store read API (0373)

See [contract detail](design/observability-contracts.md#workflow-run-store-read-api-0373).

## Team + Message HTTP Routes (0256)

See [contract detail](design/observability-contracts.md#team--message-http-routes-0256).

<a id="team-routes-appsserversrcmodulesteamindexts"></a>

### Process routes (`apps/server/src/modules/processes/index.ts`)

See [contract detail](design/observability-contracts.md#team-routes-appsserversrcmodulesteamindexts).

### Message routes — retired; typed `inbox` namespace (G11)

See [contract detail](design/inter-agent-control-plane.md#13-inbox-message-plane-g11-adr-143).

## Project identity + fleet HTTP routes (0840)

See [contract detail](design/project-switcher.md#7-http-api).

## Agents roster two-fact card (0842)

Declared fleet member and observed process are rendered as two labeled facts,
joined by `instanceId` — never one status; issue labels are frozen and shared
with 0844's receipt states. Roster + member detail read and control only the
existing `/api/project/fleet` + `/api/processes/* + /api/agents/*` transports.

0853 adds one derived line to the same card: uptime rendered by `formatUptime`
under `data-roster-uptime`, shown only while the observed process is `running`
with a derivable `startedAt` (null for exited/not-started, unparseable, or
future timestamps); it is presentation, not a third fact. Retired Teams facets
not reinstated: live last-activity (successor — MemberDetail history,
read-on-open) and team up/down controls (successor — serve-start fleet
resolution + `spur agent stop`; the orphaned `/api/team/:team/up|down`
routes and their contract rows are removed by 0855).

See [contract detail](design/project-switcher.md#agents-roster-two-fact-card-0842).

## Processes tab (0852)

Projects tabs are Conversation | Agents | Processes. The 0843 Work wrapper was
removed (2026-09-14): Tasks and Features are reached only through their own
modules, and `/board/projects/work` falls back to the default tab.

See [contract detail](design/project-switcher.md#processes-tab-0852).

## Board request envelope `SPUR-REQUEST/1` (0841) — retired (G11)

See [retirement note](design/project-switcher.md#request-envelope-0841).

## Project workflows reading surface (server + web, 2026-09-22)

`GET /api/project/workflows` (typed oRPC; alias `/api/workflows`) returns `{ workflows, total }`; each entry
carries `name, kind, version, description, path, source, valid, error, rawYaml, mermaidDiagram`,
resolved via `registeredWorkflowPaths` + `workflowService().list` with mermaid rendered only for
valid entries. Unreadable or unresolvable entries degrade to `valid: false`; the endpoint never
throws. The web settings Workflows tab renders the payload as YAML + mermaid diagram with an
orientation toggle. Read-only; no write surface.

See [contract detail](design/workflows-reading-surface.md).

## Workflow execution economy (feature D62)

`agent.run` is 96% of workflow machine time and `shell` 3.3%, so stage economics
— not graph shape — is the lever. Three contracts follow: every execution
surface owes the structured action trace, not just the engine (ADR-117); a
violated stage post-condition is an outcome distinct from an executor failure
and routes to a repair edge (ADR-118); and a validation gate runs at the scope
of the invariant it protects, so repo-wide checks move to one feature-scoped
pass (ADR-119). A candidate graph change is shadow-run and promoted-or-deleted
on measured run history (ADR-076 amendment).

See [contract detail](design/workflow-execution-economy.md).

