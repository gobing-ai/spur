---
schema_version: 1
id: "G82"
name: "Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification"
status: done
priority: P2
tags: []
created_at: "2026-12-07T00:31:30.838Z"
updated_at: "2026-12-07T08:35:20.366Z"
---

# G82: Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification

## Goal

Converge Spur's multi-agent orchestration onto a single, high-performance MCP + A2A architecture while preserving file-based Features and Tasks as the durable Layer-1 planning corpus and `agent.fleet.members` plus automatic Agent Card serving as the sole registration surface. Every local, cross-project, and remote agent dispatch flows through `A2aTaskService` with structured artifacts, automated pipeline and mid-job handoff with quota failover, lazy on-demand warm worker sessions for local coding agents, and retirement of legacy orchestration and `spur message` surfaces.

## Scope

### In Scope
- Preserve file-based Features (`docs/features/`) and Tasks (`docs/tasks/`) as Layer-1 SSOT (mutated via MCP `sp_*` tools or `spur` CLI) and `agent.fleet.members` + automatic `/.well-known/agent-card.json` as the sole agent registration mechanism.
- Phase 1 (Cleanup & A2A Kernel Convergence): remove orphaned `attached-turn-dispatch.ts` and `occupant-wait.ts` plus stale `'member-busy'` hold reason in `strategy-runtime.ts`; route `fleet-dispatch.ts`, `strategy-runtime.ts`, and `member-dispatch.ts` exclusively through `A2aTaskService`; retire `FleetDispatcher` and `LegacyReceiptStatus`.
- Phase 2 (Native HTTP+JSON A2A Client, Structured Artifacts & `INPUT_REQUIRED`): replace external `a2a` CLI shelling in `a2a-member-transport.ts` with a native Bun `fetch` HTTP+JSON A2A v1.0 client supporting `authEnv` bearer tokens and pluggable token commands (Cloud Run OIDC via `gcloud`/helper with zero extra SDK deps); add typed JSON A2A `artifacts` (`DataPart`) on `A2ATask`; bridge `TASK_STATE_INPUT_REQUIRED` to workflow HITL/escalation; add optional SSE status subscription and Agent Card skill matching; migrate `delegate-upstream-fix.yaml` and `delegate-install-sync.yaml` off bash inbox scraping.
- Phase 3 (First-Class Handoff Automation): introduce typed `spur.handoff/v1` artifact and `handoffMode` (`manual|confirm|auto`, default `confirm` interactively and `auto` under `--auto`) chaining `idea-pipeline` → `task-pipeline` worktree lanes → `feature-lifecycle`; unify `task-pipeline.yaml` stage handoffs on structured Stage Handoff Artifacts; add automatic mid-pipeline failover across eligible A2A members on retriable executor failures (`quota_exhausted`, `rate_limited`, `executor_unavailable`) while preserving `outcome-unknown` non-replay safety; accept inline structured receipt JSON in `sp_workflow_continue`; upgrade `dev-job-dump`/`dev-job-continue` to emit and dispatch `spur.handoff/v1` via A2A.
- Phase 4 (On-Demand Warm Worker Pool & Perf KPIs): evolve `spur self serve` warm `TurnSession`s (Codex, Claude Code, Pi via `ts-ai-runner`) into a lazy on-demand warm pool with configurable idle-TTL auto-eviction and optional doctor-derived default members, gated by real-agent performance KPIs (orchestration overhead < 5%, batch speedup <= 0.6x at `maxWriters >= 2`, full gates per landed task <= 1.2, median input tokens tracked).
- Phase 5 (Surface Simplification): migrate Board GlobalAgentBar/operator chat to A2A `contextId` threads; deprecate and remove public `spur message` CLI (`send/inbox/show/read/reply/watch`) and `sp_message_*` MCP tools (ADR-051 operator-approved), keeping `inbox_messages` strictly private to `A2aTaskService`.

### Out of Scope
- Replacing file-based Features/Tasks with a database-only planning store.
- Routing same-machine local agents over HTTP A2A wire (local members remain in-process under ADR-148).
- Implementing gRPC/JSON-RPC A2A bindings or adding third-party cloud SDK dependencies (e.g., `@google-cloud/*`) for OIDC.
- Hosting or building a BYOK LLM runtime or sandboxed multi-tenant cloud container platform inside Spur.

## Acceptance Criteria

```gherkin
Feature: Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, Warm Pool, and Surface Simplification

  @core
  Scenario: R1 — File-based features and tasks remain Layer-1 SSOT and agent.fleet.members remains the sole registration surface
    # covers: I1, I2
    Given a Spur repository with file-based features under docs/features and tasks under docs/tasks and local or remote members declared under agent.fleet.members
    When an agent executes an A2A Task via A2aTaskService and reads or updates task state through MCP sp_* tools
    Then the file-based task and feature records remain the durable Git-tracked authority mutated only through guarded corpus services
    And spur self serve automatically advertises each declared enabled member at /.well-known/agent-card.json without any separate registry service
    And local member dispatches execute in-process over the private SQLite inbox and coordination_runs ledger while cross-project and remote members use HTTP+JSON A2A

  @core
  Scenario: R2 — Orphaned pre-G81 dispatch and occupant-wait modules are removed
    # covers: I3
    Given the repository workspace containing packages/app/src/services/attached-turn-dispatch.ts, packages/app/src/services/occupant-wait.ts, and the member-busy hold reason in strategy-runtime.ts
    When Phase 1 cleanup is applied and the test and typecheck suites run
    Then attached-turn-dispatch.ts, occupant-wait.ts, their barrel exports in packages/app/src/index.ts, and the stale member-busy hold reason are deleted
    And bun run spur-check passes with zero broken imports or references

  @core
  Scenario: R3 — All local, workflow, and parallel-lane dispatches converge on A2aTaskService
    # covers: I4
    Given a workflow agent.run stage in fleet-dispatch.ts, a parallel lane tick in strategy-runtime.ts, and a CLI dispatch in member-dispatch.ts
    When each caller dispatches work to a declared local or remote fleet member
    Then every dispatch sends, reads, cancels, and awaits outcomes through A2aTaskService using the unified A2A TaskState and metadata vocabulary
    And FleetDispatcher and LegacyReceiptStatus are retired with no second dispatch or receipt-translation layer remaining

  @core
  Scenario: R4 — Native Bun HTTP+JSON A2A client replaces external a2a CLI with bearer and pluggable OIDC token auth
    # covers: I5
    Given a fleet member configured with an a2a URL and either authEnv bearer authentication or a pluggable tokenCommand for Cloud Run OIDC
    When A2aMemberTransport fetches the Agent Card, sends a task, polls status, or cancels a task on a host where no external a2a CLI binary is installed
    Then all A2A v1.0 HTTP+JSON calls execute directly via native Bun fetch with zero external CLI spawns or cloud SDK dependencies
    And auth tokens are injected per request without persisting secrets at rest or leaking them into logs or receipts

  @core
  Scenario: R5 — Typed A2A DataPart artifacts and Agent Card skill matching eliminate inbox scraping in delegation workflows
    # covers: I6
    Given a delegated A2A Task executed by delegate-upstream-fix.yaml or delegate-install-sync.yaml against a member advertising matching skills on its Agent Card
    When the target member completes the task and attaches a typed JSON DataPart artifact
    Then A2aTaskService persists and returns the structured artifact directly on the A2ATask receipt
    And delegate-upstream-fix.yaml and delegate-install-sync.yaml extract the target task id from the structured artifact without running spur message inbox or grep over text replies
    And optional SSE status streaming updates task progress with automatic fallback to polling when unsupported

  @core
  Scenario: R6 — Remote TASK_STATE_INPUT_REQUIRED bridges to workflow HITL escalation instead of cancelling
    # covers: I6
    Given a workflow agent.run stage delegated to an A2A member that transitions to TASK_STATE_INPUT_REQUIRED with a clarifying prompt
    When the workflow engine observes the INPUT_REQUIRED state
    Then the engine pauses or routes through the workflow HITL escalation path rather than marking the task failed and cancelling it
    And supplying the operator or decision-catalog answer resumes the same A2A taskId and contextId to completion

  @core
  Scenario: R7 — Typed spur.handoff/v1 artifact and handoffMode automate idea-to-task-to-feature chaining
    # covers: I7
    Given a completed idea-pipeline run that produced ready tasks for a feature
    When idea-pipeline executes handoff-finalize under handoffMode confirm interactively or handoffMode auto via --auto
    Then handoff-finalize emits a schema-valid spur.handoff/v1 JSON artifact alongside the human-readable handoff report
    And interactive confirm mode prompts once before launching the recommended next workflow while --auto dispatches ready tasks into task-pipeline worktree lanes automatically
    And when the final task of the feature records fleet.task.integrated, feature-lifecycle verifying-to-done handoff is triggered automatically

  @core
  Scenario: R8 — Structured stage handoff artifacts, inline MCP receipt submission, and automatic quota failover harden task-pipeline
    # covers: I8
    Given a task-pipeline run executing implement, gate, remediate, and review stages across eligible A2A members
    When an implement or remediate stage completes or hits a retriable executor failure such as quota_exhausted, rate_limited, or executor_unavailable
    Then completed stages emit structured Stage Handoff Artifacts consumed directly by downstream stages and sp_workflow_continue accepts inline structured receipt JSON without requiring a temp file path
    And retriable executor failures automatically fail over the paused stage in the same worktree lane to the next eligible A2A member while outcome-unknown never auto-replays
    And dev-job-dump and dev-job-continue emit and dispatch spur.handoff/v1 artifacts directly through A2aTaskService

  @core
  Scenario: R9 — Lazy on-demand warm worker pool with idle-TTL eviction meets real-agent performance KPIs
    # covers: I9
    Given spur self serve running with local Codex, Claude Code, or Pi executors configured or auto-synthesized from healthy spur agent doctor probes
    When consecutive A2A Tasks arrive for the same workspace and policy followed by an idle period exceeding the configured idleTtlMs
    Then the first task lazily opens a warm ts-ai-runner TurnSession without manual spur agent start, subsequent compatible turns reuse the warm session, and the session auto-closes after idleTtlMs
    And real-agent benchmark receipts verify orchestration overhead below 5 percent, batch wall-time ratio at or below 0.6x with maxWriters at least 2, full gates per landed task at or below 1.2, and recorded median input tokens

  @core
  Scenario: R10 — Board operator chat migrates to A2A contextId threads and public spur message surfaces are removed
    # covers: I10
    Given all delegation workflows and the Board GlobalAgentBar have migrated to A2A contextId threads and A2aTaskService
    When Phase 5 surface simplification lands
    Then the public spur message CLI verbs (send, inbox, show, read, reply, watch) and sp_message_* MCP tools are removed from CLI help, MCP tools/list, and docs
    And Board GlobalAgentBar continues to send and stream operator conversations over A2A contextId threads backed by the private SQLite inbox_messages ledger
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1550 | Phase 4: Lazy on-demand idle-TTL warm TurnSession pool and real-agent performance KPI gate | done |
| 1546 | Phase 2: Native Bun HTTP+JSON A2A v1.0 client with bearer and pluggable OIDC tokenCommand | done |
| 1549 | Phase 3: Task-pipeline structured stage handoffs, automatic quota failover, inline MCP receipts, and A2A job handoff | done |
| 1551 | Phase 5: Migrate Board operator chat to A2A contextId threads and remove public spur message surfaces | done |
| 1547 | Phase 2: Structured A2A DataPart artifacts, Agent Card skill matching, SSE, and INPUT_REQUIRED HITL bridge | done |
| 1548 | Phase 3: Typed spur.handoff/v1 artifact and automated idea-to-task-to-feature pipeline chaining | done |
| 1544 | Phase 1: Remove orphaned pre-G81 dispatch modules and stale member-busy hold | done |
| 1545 | Phase 1: Converge fleet-dispatch, strategy-runtime, and member-dispatch onto A2aTaskService | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-07T01:08:30.292Z backlog → active (system)
- 2026-12-07T05:28:27.406Z active → verifying (system)
- 2026-12-07T08:35:20.366Z verifying → done (system)

