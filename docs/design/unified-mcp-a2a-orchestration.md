---
kind: design
title: "Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification"
status: accepted
created_at: 2026-12-06
updated_at: 2026-12-06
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

After G8, G9, G76, G81, B9, and D65, Spur has all core primitives for MCP + A2A orchestration, but four structural frictions remain:
1. **Split dispatch stacks:** CLI and inbound A2A use `A2aTaskService`, while workflow `agent.run` (`fleet-dispatch.ts`) and `strategy-runtime.ts` still route through `FleetDispatcher` + `LegacyReceiptStatus`, and orphaned pre-G81 services (`attached-turn-dispatch.ts`, `occupant-wait.ts`) remain in tree.
2. **External A2A CLI & text scraping:** `a2a-member-transport.ts` shells out to the external `a2a` Go binary per call, `TASK_STATE_INPUT_REQUIRED` is hard-canceled as `failed`, and delegation workflows scrape `spur message inbox` with `grep`.
3. **Manual handoff seams:** `idea-pipeline` stops at a Markdown text recommendation, `task-pipeline` passes stage state via ad-hoc `.spur/run/*.txt` files, and quota exhaustion mid-pipeline has no automatic member failover.
4. **Warm-session boilerplate & redundant `spur message` surface:** Warm `TurnSession`s require manual `agent.fleet.enabled` + `spur agent start`, and public `spur message` / `sp_message_*` duplicate A2A Task and thread contracts.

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

### Phase 1 — Immediate Cleanup & A2A Kernel Convergence
- Delete `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/src/services/occupant-wait.ts`, their unit tests, barrel exports in `packages/app/src/index.ts`, and the stale `'member-busy'` hold reason in `packages/app/src/services/strategy-runtime.ts`.
- Route `packages/app/src/workflow/fleet-dispatch.ts`, `packages/app/src/services/strategy-runtime.ts`, and `packages/app/src/services/member-dispatch.ts` exclusively through `A2aTaskService`.
- Retire `packages/app/src/services/fleet-dispatcher.ts` and `LegacyReceiptStatus` in `a2a-task-mapping.ts`.

### Phase 2 — Native HTTP+JSON A2A Client, Structured Artifacts & `INPUT_REQUIRED`
- **Native client:** Replace external `a2a` CLI spawns in `a2a-member-transport.ts` with a native Bun `fetch` HTTP+JSON A2A v1.0 client (`card get`, `message:send`, `tasks/<id>`, `tasks/<id>:cancel`, optional SSE subscribe with poll fallback).
- **Auth config (`FleetMemberSchema`):** Support `authEnv` (bearer env var name) OR `tokenCommand` (argv array, e.g., `["gcloud", "auth", "print-identity-token", "--audiences=..."]`, no shell, cached within expiry, redacted from all logs/receipts, zero cloud SDK deps).
- **Typed `DataPart` artifacts:** Persist structured JSON artifacts on `coordination_runs` / `.spur/run/<runId>/artifacts/*.json` and return them on `A2ATask.artifacts`. Migrate `config/workflows/delegate-upstream-fix.yaml` and `delegate-install-sync.yaml` to read `spur.delegation-result/v1` directly instead of `spur message inbox` + `grep`.
- **Card skill matching & `INPUT_REQUIRED`:** Allow role/skill dispatch to match cached Agent Card `skills` + `capabilities.extensions`. Bridge `TASK_STATE_INPUT_REQUIRED` to workflow HITL escalation (`hitl.input` / decision catalog) and resume the same `taskId`/`contextId` instead of cancelling.

### Phase 3 — First-Class Handoff Automation
- **`spur.handoff/v1` artifact schema:** `{ schema: "spur.handoff/v1", sourceRunId, featureId?, tasks: [{ wbs, ready }], recommendedNext: { workflow, vars }, summary, autoEligible }`.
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
