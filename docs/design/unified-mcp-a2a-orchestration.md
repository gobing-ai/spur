---
kind: design
title: "Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification"
status: accepted
created_at: 2026-12-06
updated_at: 2026-12-24
related:
  - docs/00_ADR.md#adr-160-unified-mcp-and-a2a-multi-agent-orchestration-handoff-automation-and-surface-simplification
  - docs/features/G82_unified-mcp-and-a2a-multi-agent-orchestration-handoff-automation-warm-pool-and-surface-simplification.md
  - docs/design/a2a-member-transport.md
  - docs/design/embedded-mcp-server.md
  - docs/design/fleet-orchestration-lanes.md
  - docs/design/fleet-task-turn-execution.md
  - docs/design/workflow-execution-foundation.md
tags: [a2a, mcp, orchestration, handoff, warm-pool, G82]
---

# Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification

Accepted under [ADR-160](../00_ADR.md#adr-160-unified-mcp-and-a2a-multi-agent-orchestration-handoff-automation-and-surface-simplification) (feature G82, operator-approved 2026-12-06).

## 1. Issue and scope

G82 addressed four structural frictions left by G8, G9, G76, G81, B9, and D65. Current status:
1. **Split dispatch stacks (resolved by Phase 1, tasks 1544/1545):** CLI, inbound A2A, workflow `agent.run` (`fleet-dispatch.ts`), `strategy-runtime.ts` and `member-dispatch.ts` now all route through `A2aTaskService`; the orphaned pre-G81 services (`attached-turn-dispatch.ts`, `occupant-wait.ts`) and the retired `FleetDispatcher` + `LegacyReceiptStatus` bridge are gone.
2. **External A2A CLI & text scraping (original problem):** G82 replaced external CLI spawns with native fetch and delegation inbox scraping with typed artifacts. Workflow escalation and same-task continuation on input-required were repaired by task 1555.
3. **Handoff seams (resolved):** The idea pipeline emits a typed twin and can tag ready tasks; execution requires a running GTD consumer. Task 1555 closed the stage-handoff delivery/settlement, final-feature completion and quota-failover gaps.
4. **Warm sessions and surface cleanup (resolved):** Warm pooling is wired and public message CLI/MCP surfaces are removed. Task 1555 closed the active-turn retention, doctor-synthesized roster and conversation-context gaps.

## 2. Two-Layer Architecture & Invariants

```text
Layer 1 — Planning Corpus (Git-tracked Markdown SSOT; UNCHANGED)
  docs/features/<id>_*.md  ──►  docs/tasks/<wbs>_*.md
    ▲ accessed by agents ONLY via MCP (sp_task_*, sp_feature_*) or guarded `spur` CLI

Layer 2 — Runtime Execution Plane (A2A Task Plane; SQLite + .spur/run)
  Workflow Engine (D65) + StrategyRuntime / WorktreeLaneService (G76)
    └─ A2aTaskService (sole dispatch/receipt/artifact contract; private SQLite inbox_messages + coordination_runs)
         ├─ Local member  → in-process lazy on-demand warm TurnSession (idle-TTL) or ephemeral one-task loop
         └─ Remote member → native Bun fetch HTTP+JSON A2A v1.0 (bearer authEnv or pluggable tokenCommand)
```

**Invariants:**
- File-based Features and Tasks remain the durable Layer-1 authority; 1 Spur Task maps to N runtime A2A Tasks linked via `taskId` and `parentRunId`.
- `agent.fleet.members` in `.spur/config.yaml` + automatic `/.well-known/agent-card.json` serving remains the sole agent registration mechanism.
- Local same-machine members stay in-process (ADR-148); HTTP+JSON A2A wire is used only across process/host boundaries.
- `outcome-unknown` is never auto-replayed (ADR-126 A4); only classified retriable pre-execution/executor failures (`quota_exhausted`, `rate_limited`, `executor_unavailable`) trigger automatic failover.

## 3. Five-Phase Solution Design

The phases below specify the contract. The 0.4.58 review found runtime gaps in it; task 1555 closed
them. Performance qualification is no longer a shipping promise: the operator retired it on
2026-12-09 (task 1558) after the measured ratio and overhead (0.663 and 11.9% first, 0.632 and 17.0%
final) missed the ≤0.60 and <5% targets. For the original findings see the
post-release review and triage (pruned; `git show fb7aa4581b^:docs/reports/2026-12-07-g82-g83-post-release-review.md`).

### Phase 1 — Immediate Cleanup & A2A Kernel Convergence (landed: 1544, 1545)
- Deleted `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/src/services/occupant-wait.ts`, their unit tests, their barrel exports in `packages/app/src/index.ts`, the stale `'member-busy'` hold reason, and `spur message send`'s occupant wait (the last live consumer; task 1544).
- Routed `packages/app/src/workflow/fleet-dispatch.ts`, `packages/app/src/services/strategy-runtime.ts`, `packages/app/src/services/member-dispatch.ts`, `packages/app/src/services/a2a-member-transport.ts`, `packages/app/src/services/workflow-engine-factory.ts` and `apps/cli/src/commands/agent/shared.ts` exclusively through `A2aTaskService` (task 1545).
- Retired `packages/app/src/services/fleet-dispatcher.ts` and `LegacyReceiptStatus`/`legacyReceiptStatus` in `a2a-task-mapping.ts`; each surface now reads the one outcome vocabulary through `completedOutcome` / `failedOutcome` / `notStartedOutcome` / `unknownOutcome` (task 1545).

### Phase 2 — Native HTTP+JSON A2A Client, Structured Artifacts & `INPUT_REQUIRED`
- **Native client:** Replace external `a2a` CLI spawns in `a2a-member-transport.ts` with a native Bun `fetch` HTTP+JSON A2A v1.0 client (`card get`, `message:send`, `tasks/<id>`, `tasks/<id>:cancel`, optional SSE subscribe with poll fallback).
- **Auth config (`FleetMemberSchema`):** Support `authEnv` (bearer env var name) OR `tokenCommand` (argv array, e.g., `["gcloud", "auth", "print-identity-token", "--audiences=..."]`, no shell, cached within expiry, redacted from all logs/receipts, zero cloud SDK deps).
- **Typed `DataPart` artifacts:** Persist structured JSON artifacts on `coordination_runs` / `.spur/run/<runId>/artifacts/*.json` and return them on `A2ATask.artifacts`. Migrate `config/workflows/delegate-upstream-fix.yaml` and `delegate-install-sync.yaml` to read `spur.delegation-result/v1` directly instead of `spur message inbox` + `grep`.
- **Card skill matching & `INPUT_REQUIRED`:** Allow role/skill dispatch to match cached Agent Card `skills` + `capabilities.extensions`. Bridge `TASK_STATE_INPUT_REQUIRED` to workflow HITL escalation (`hitl.input` / decision catalog) and resume the same `taskId`/`contextId` instead of cancelling.

### Phase 3 — First-Class Handoff Automation
- **`spur.handoff/v1` artifact schema:** `{ schema: "spur.handoff/v1", runId, featureId, ready: [{ wbs, ready, reason? }], recommendedNext: { workflow, vars, command }, summary, autoEligible }`. The executable schema is `packages/app/src/workflow/handoff-schema.ts`; `featureId` is required and task IDs are four digits. A generic job without that context retains its Markdown snapshot rather than inventing identities.
- **Pipeline chaining (`handoffMode: manual | confirm | auto`):** Default `confirm` interactively, `auto` when `--auto` is passed. `idea-pipeline` `handoff-finalize` emits `spur.handoff/v1`; `confirm` prompts once, `auto` dispatches ready tasks into `StrategyRuntime` worktree lanes. On final `fleet.task.integrated` for a feature, auto-trigger `feature-lifecycle` (`active → verifying → done`).
- **Stage handoffs & failover in `task-pipeline.yaml`:** Emit typed Stage Handoff Artifacts per `agent.run` stage; allow `sp_workflow_continue` MCP tool to accept inline structured receipt JSON. Classify `quota_exhausted`, `rate_limited`, and `executor_unavailable` as retriable-on-fallback so the engine automatically routes the paused stage in the same worktree lane to the next eligible A2A member (preserving `outcome-unknown` non-replay).
- **Interactive job handoff:** Upgrade `dev-job-dump` and `dev-job-continue` to emit and dispatch `spur.handoff/v1` directly through `A2aTaskService`.

### Phase 4 — On-Demand Warm Worker Pool & Real-Agent Performance KPIs
- **Lazy idle-TTL pool:** Evolve `spur self serve` warm `TurnSession`s (`ts-ai-runner` `openTurnSession` for Codex, Claude Code, Pi) into a lazy on-demand pool keyed by `{ memberId, workspace, role, policyDigest }` with configurable `agent.fleet.warmIdleTtlMs` (default 900000 ms / 15 min) and optional doctor-derived default members when none are explicitly declared.
- **Real-agent performance gate:** Extend benchmark tooling to verify four KPIs on real host binaries:
  1. Orchestration overhead `(non-model wall time / total wall time) < 5%`
  2. Batch speedup `(parallelWallMs / serialWallMs) <= 0.6x` at `maxWriters >= 2`
  3. Full gates per landed task `<= 1.2`
  4. Median input tokens per task recorded via `spur history analyze`

### Phase 5 — Surface Simplification (`spur message` Retirement)
- Migrate Board `GlobalAgentBar` and Projects chat/timeline panes to A2A `contextId` threads over oRPC.
- Deprecate and remove public `spur message` CLI (`apps/cli/src/commands/message/*`) and `sp_message_*` MCP tools (`sp_message_send`, `sp_message_inbox`, `sp_message_reply`) per operator-approved ADR-051 consent.
- Keep `inbox_messages` table and `InboxService` strictly private behind `A2aTaskService` as the durable queue/lease ledger.

## 4. Compatibility & Failure Modes
- Phases 1–4 are additive/internal and preserve existing CLI/workflow invocations. Phase 5 is breaking on `spur message` / `sp_message_*` and runs only after Phases 1–4 migrate all internal and Board consumers.
- Unreachable remote Agent Cards, missing `authEnv`, or failing `tokenCommand` fail closed as `not-started` without persisting a task.
- Idle-TTL eviction never kills an in-flight turn; it only closes idle sessions after lease settlement.

## Per-caller credentials and scopes (task 1656 R2/R4)

The unified operator token (`server.auth.tokenEnv`) is the `operator` principal with every scope;
G94 retired the per-surface `server.mcp.authEnv` / `server.a2a.authEnv` selectors (rejected at load).
Machine-local callers (`~/.config/spur/callers.json`, 0600, digest-only, atomic
replacement under a lock) are issued by `spur agent caller-issue|caller-rotate|caller-revoke` and
resolve on every request, including gateway forwarding. Scopes: `mcp:read` (read tools, `resources/read`,
`tools/list`), `mcp:write` (write tools), `a2a:send` (standard A2A send/get/cancel), `worker`
(worker-only pull/claim tools and routes, requires an exact `{project, member}` binding), `api`
(`/api/*` routes only, no implicit MCP or A2A authority). Scoped callers
may invoke manifest tools only where the entry declares an explicit `effect` matching the caller's
exact scope and project restriction; unclassified entries stay operator-only (B94, [the embedded MCP
contract](embedded-mcp-server.md#scoped-manifest-delegation-b94)). Loopback anonymous compatibility cannot claim, heartbeat or
complete. The verified principal is a server-side value: forwarding carries the caller's original
bearer upstream for revalidation and drops untrusted actor headers for authorization. `sp_hub_status`
returns only the principal's own callerId/scopes/binding. Corpus claim tools (`sp_task_claim`,
`sp_task_heartbeat`, `sp_task_release`) and worker tools (`sp_worker_claim`, `sp_worker_heartbeat`,
`sp_worker_complete`) sit beside the existing `sp_task_*` descriptors; `sp_task_update` and
`sp_task_transition` carry `attemptToken` and refuse a live foreign claim. Auth events: `auth.denied`
(reason + path; callerId only for a known identity) and `auth.granted` (verified callerId).
