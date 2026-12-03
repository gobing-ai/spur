---
schema_version: 1
name: A2aTaskService in packages/app with one task-state vocabulary
status: todo
template: feature-impl
created_at: 2026-12-02T23:57:40.787Z
updated_at: "2026-12-03T04:48:47.583Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

estimate_hours: 16
dependencies: ["1529"]
---

## 1510. A2aTaskService in packages/app with one task-state vocabulary

### Background

Implements feature G81 scenarios R1, R2, R10 and R12. The receiver currently owns both HTTP and task logic in `apps/server/src/modules/a2a/index.ts:115` and `projection.ts:35`; the sender has a separate flattened task and receipt mapping in `packages/app/src/services/a2a-member-transport.ts:27`. This task extracts that contract and migrates its consumers. Task 1511 then changes member selection and local runtime delivery; 1513 removes the coordination facade.

**Refine corrections (2026-12-02)**
- “Behaviour-preserving extraction” → shared extraction plus pre-admission/result changes → preserve existing successful flows while testing the changed refusal and replay semantics explicitly.
- `ReceiptExecutor` is a fourth result type → it is workflow execution provenance (`packages/app/src/workflow/receipt.ts:35`) → retire the named dispatch abstraction without removing the persisted `executor` field or its host/subprocess/fleet values.
- All `sp_message` calls dispatch work → MCP send is ordinary chat and inbox/reply are control-plane operations (`apps/server/src/modules/mcp/tools-coordination.ts:89`) → preserve their behavior; only work requests use the task dispatch seam.
- Unreachable card leaves no record → current `A2aMemberTransport.dispatch` enqueues first (`a2a-member-transport.ts:483`) → move card/auth/fencing admission before enqueue; after enqueue failures remain outcome-unknown unless non-execution is proven.
- Existing sections lacked req-bound executable AC and exact handoff → freeze the shared shape and caller boundary below. No valid feature issue is dropped.
- ADR amendment is already accepted → `docs/00_ADR.md:2879` still says Proposed/pending consent → Robin owns A2A-1; refinement grants no execution or acceptance consent.

**Refine corrections (2026-12-02, batch pass 2)**

- Environment premise corrected in Design: the "ts-runtime/ts-db 0.8.9 pinned" line is true only of the committed tree. The working tree has an uncommitted ts-libs 0.9.0 catalog/`bun.lock` bump owned by task 1528. It does not boot: `packages/app/src/workflow/decide.ts:1` imports `DecisionTimeoutError`, which 0.9.0 removed. Step 0 now requires a tree clean of other tasks' changes and a booting CLI.

### Requirements

- [ ] R1. Add `A2aTaskService` with send/get/cancel/card in packages/app, reusing InboxService and CoordinationRunDao; extract the current receiver projection, replay/conflict handling, answer artifacts, branch and cancel-marker logic. Server handlers retain HTTP validation/auth/envelopes and inject app ports, with no direct inbox/run-row logic.
- [ ] R2. Centralize member outcomes as A2A TaskState plus Spur metadata in one module, migrating all declared result-type consumers and index exports. Preserve workflow receipt JSON, host execution and post-condition validation; obsolete dispatch status types do not survive as independent status vocabularies.
- [ ] R3. Work dispatch callers in StrategyRuntime, FleetDispatcher, workflow agent.run, CLI agent run and A2aMemberTransport share the service without local HTTP. Preserve CLI/MCP input/output contracts at transport adapters. Ordinary chat, inbox listing and replies retain their InboxService semantics and do not start agent turns.
- [ ] R4. Preserve keyed idempotency and scoped task lookup; preflight remote card/auth/fencing before a new enqueue. Refuse unfenced declared writes before persistence. Identical messageId replays the original task, changed payload conflicts, and no failure after possible delivery permits re-send. Preserve queued/running/terminal cancel behavior and member-loop survival.
- [ ] R5. Verify real store/loop boundaries with failure-first integration/E2E checks and repeatable receipts. No new dependency, public verb/tool/config, schema migration, remote-member expansion, guest deletion or ephemeral runtime implementation belongs here.

### Acceptance Criteria

- [ ] AC1 — One app-layer A2A task service owns send, get, cancel and card (req: R1, R3)
  Given local dispatch with A2A HTTP disabled, when the CLI/workflow/strategy adapters send and read a request, then one shared app service owns its keyed inbox record and receipt. Verify in new `packages/app/tests/services/a2a-task-service.test.ts` with real in-memory DB/InboxService and existing `apps/server/tests/modules/a2a/routes.test.ts`; HTTP auth/default-off/card behavior remains covered there. MCP chat checks in `apps/server/tests/modules/mcp/` assert no request/run is created.
- [ ] AC2 — Every dispatch result uses one A2A task-state vocabulary (req: R2, R3)
  Given success, rejection, failure, cancellation and post-send uncertainty, when adapters consume each result, then shared mapping retains the correct state and metadata, output and branch. Verify new service tests plus `packages/app/tests/workflow/receipt.test.ts` and `agent-run-fleet.test.ts`; existing host receipts still parse unchanged.
- [ ] AC3 — Same-message and crash cases keep the inbox guarantees (req: R4, R5)
  Given duplicate/conflicting messageIds, a stopped consumer and an unfenced write, when send/get/cancel execute through the real store, then there is one request for identical input, conflicts reject, queued work survives and unfenced work creates no request/run. Extend `scripts/commands/a2a-serve-e2e.ts` and service integration tests; 1511 owns killed ephemeral-loop execution.
- [ ] AC4 — An unreachable remote card is reported as not started (req: R4)
  Given a new request addressed to a refused local HTTP port, when preflight runs, then outcome is not-started with a redacted actionable URL/error and zero new inbox/run rows. Observe the real transport and DB in `packages/app/tests/services/a2a-member-transport.test.ts`; do not mock the transport carrying admission.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:19:44.461Z

- CLOSED: extract into the existing app layer, rather than retain server ownership or use loopback HTTP; this removes server coupling for all local callers.
- CLOSED: keep transport-facing legacy JSON and durable WorkItemReceipt provenance at adapters. A2A owns member task state, not generic workflow evidence or ordinary chat.
- DEFERRED, owner Robin: record A2A-1 consent before activating the changed dispatch contract. Task 1515 may mark the amendment Accepted only with an actual approval source/date; the consent table's recommendation is insufficient.

### Design

WHAT/WHERE: `packages/app/src/services/a2a-task-service.ts` owns task operations; `a2a-task-mapping.ts` owns `A2ATaskState`, `A2ATask`, `A2aTaskMetadata`, `A2aTaskOutcome` and pure state conversions. Move the existing projection instead of adding a second one. `A2aTaskOutcome` contains `state`, `metadata` and optional `task`: a pre-enqueue refusal has no durable task. Metadata retains runId, outcome (`not-started` or `outcome-unknown` only when applicable), remoteBranch, reason and exitCode when known; missing information stays absent. Task payload keeps existing id/contextId/status/artifacts/history and runStopped metadata. Use protocol enum spellings, including CANCELED, and the existing sender's input-required/auth-required/rejected handling. Preserve remote ids and redaction in the existing transport.

Service operations: `send(member, message, options)` returns the common outcome; `get(member, taskId)`, `cancel(member, taskId)` return the member-scoped task; `card(member, origin)` builds the card. `message` carries messageId/from/body; options carry existing work declarations and request/task/parent-run identity. Keep existing request keys (`a2a:<member>:<messageId>` for receiver calls and the existing fleet keys elsewhere), never regenerate one on replay. Constructor ports supply fs/cwd/runDir/DB, member resolution, existing remote transport and cancellation facilities; do not import ServerContext or CLI context into app. Card origin/header interpretation, bearer checks and protocol error envelopes remain HTTP concerns.

ALGORITHM: resolve and validate target, check existing keyed request and conflict, then admit a genuinely new request (card/auth/write fencing) before writing. Replay reads the original receipt and never sends again. Map queued→SUBMITTED, running→WORKING, completed→COMPLETED, definite failed→FAILED, confirmed canceled→CANCELED. A wait ending after possible execution returns the last known nonterminal state (UNSPECIFIED if none) plus outcome-unknown, never fabricated terminal failure. Before-send refusal is REJECTED plus not-started, with no task. Only not-started permits choosing another member. Distinguish execution timeout (proven stopped, FAILED/reason timeout) from wait timeout. Cancellation preserves per-run `cancel-requested` and durable canceled intent; never stop the whole member. Scope latest-run reads to the requested member/message and retain generation ordering.

CALLERS/EXPORTS: migrate `member-dispatch.ts`, `fleet-dispatcher.ts`, `a2a-member-transport.ts`, `agent-loop-service.ts`, `agent-run-executor.ts`, `strategy-runtime.ts`, `workflow/fleet-dispatch.ts`, `workflow/actions/agent-run.ts`, `workflow/receipt.ts`, `workflow-engine-factory.ts`, app index, CLI agent shared/run paths and server context/A2A module. Delete old status definitions; declaration/import searches must distinguish aliases and imports from independent vocabularies. `ReceiptExecutor` may disappear as a named type, but `WorkItemReceipt.executor` and parser values remain intact. Never replace WorkItemReceipt or persisted receipt readers with network Task objects.

HANDOFF: no dependencies. 1511 consumes the canonical service/outcome and adds local-card selection and ephemeral execution. 1513 later removes AgentCoordinationService; do not preempt its ownership here. No active wip tasks or additional worktrees at audit kickoff (`git worktree list`, task list --status wip). Environment: Bun 1.4.3; committed catalog pins ts-libs 0.8.9, but the working tree carries an uncommitted 0.9.0 catalog/bun.lock bump owned by 1528 that does not boot (`packages/app/src/workflow/decide.ts:1` imports the removed `DecisionTimeoutError`); start from a tree clean of other tasks' changes and confirm `bun run apps/cli/src/index.ts --help` exits 0 at step 0. Verify installed facade versions and source/bundle parity at implementation step 0; preserve unrelated changes. Record any missing preconditions rather than installing packages or inventing receipts.

### Plan

- [ ] Step 0 (R1–R5): confirm A2A-1 execution authorization, inspect current caller set/installed facades, capture current receiver and member E2E receipts and current JSON contracts; no fixed “9/9” count assumption.
- [ ] First enumerate and add failing integration/E2E cases for replay/conflict, cross-member task IDs, pre-admission refusal, queued/running/terminal cancel, enqueue-before-claim crash, wait uncertainty and host receipt compatibility (R2, R4, R5).
- [ ] Extract projection and task operations into the app service/mapping; keep thin authenticated HTTP bindings (R1).
- [ ] Migrate the complete caller/export set and transport adapters, preserving ordinary chat and generic workflow receipts (R2, R3). Keep live/cold selection behavior until 1511.
- [ ] Run focused service/server/workflow checks within their workspaces; run `bun run a2a-serve-e2e` and `bun run a2a-two-install-e2e`, retaining commands, exit codes and observed states in receipts (R4, R5).
- [ ] Run task pipeline gates, review the diff and CLI surface parity. If CLI source changed, link from apps/cli and run build:bundle per AGENTS. Leave feature-wide verification to 1515 (R5).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature G81; tasks 1511 (delivery), 1513 (facade), 1515 (proof/docs).
- `docs/design/a2a-member-transport.md:221`; `docs/00_ADR.md:2879` (proposed amendment), ADR-021/126/143/148.
- `apps/server/src/modules/a2a/index.ts:115`, `projection.ts:35`; `packages/app/src/services/a2a-member-transport.ts:106`, `:483`; `packages/app/src/workflow/receipt.ts:35`.
- Protocol TaskState and metadata: https://a2a-protocol.org/latest/specification/#413-taskstate and https://a2a-protocol.org/latest/specification/#325-metadata (checked 2026-12-02; preserve the repository's 1.0 wire contract).

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)

