---
title: G82/G83 post-release implementation review
date: 2026-12-07
status: triaged
release: 0.4.58
commit: 2920c3ab4
---

# G82/G83 post-release implementation review

The original review identified **18 findings: 15 P2 (major), 3 P3 (minor)**. No P1 blocker was established. Both features were marked done and passed structural checks at review time, but several acceptance criteria remained only partially implemented in production paths. Subsequent triage is recorded below; the original evidence is preserved.

This began as an advisory review of the current source and installed command identity, not a new feature verification receipt. No implementation or corpus records were changed during that review. The separately authorized triage below records subsequent changes. Severity describes impact and does not itself authorize remediation or change feature status.

## Scope and method

- Baseline: release commit `2920c3ab4`; installed `spur --version` reports `0.4.58`; working tree initially clean.
- Requirements: `spur feature show G82 --json`, `spur feature show G83 --json`, and task 1550's requirements and verification record.
- Paths: CLI fleet composition and loops; application fleet, A2A transport/task service and integration queue; workflow handoffs and delegation; MCP and A2A server handlers; Board callers; performance scripts; current documentation.
- Review dimensions: functional traceability, correctness, security, efficiency, usability, and architecture. Independent read-only subreviews covered runtime and surface wiring; a further workflow subreview checked the handoff conclusions.
- Findings distinguish incomplete runtime paths from stale guidance. Private inbox persistence, historical retirement mentions, and independent external-client interoperability tests are not classified as defects merely because their names survive.

## Findings

### F1 — P2: Idle eviction can close an active warm turn

**Evidence:** `packages/app/src/services/warm-session-pool.ts:148` adopts sessions with `inFlight: 0`; the holder at `:193`–`:199` uses `take`/`put` rather than acquire/release. Production selects that holder in `packages/app/src/services/agent-loop-service.ts:773`, with the sweeper wired from `apps/cli/src/commands/agent/shared.ts:649`.

**Trigger and impact:** A turn runs longer than `warmIdleTtlMs`. The sweeper sees an idle, unleased session and closes it during execution, risking interrupted or partially completed work and an uncertain outcome. This violates G82 R9 and G83 R1.

**Action:** Track the active turn through settlement in the production holder/dispatcher path. Verify that sweeping during an active turn retains the session and sweeping after its release eventually closes it.

**Fresh probe:** An adopted holder session reported `inFlight: 0` during simulated use; advancing the clock beyond its TTL and sweeping closed it.

### F2 — P2: Synthesized members do not reach launch specs or A2A addresses

**Evidence:** Synthesis exists in `packages/app/src/services/fleet-service.ts:570`, but `memberAddresses()` projects `declaration.members` at `:536` and `specs()` materializes that original declaration at `:800`.

**Trigger and impact:** Empty members with `autoSynthesizeFromDoctor: true` produce resolved fleet entries, but no startable specs or address/card entries. The advertised automatic roster is not usable across production surfaces. G83 R1 is incomplete.

**Action:** Resolve one effective roster and use it consistently for resolution, launch projection, and addressing/card serving.

**Fresh probe:** The same service returned a nonempty resolved roster with `specs: []` and `addresses: []`.

### F3 — P2: Production doctor synthesis never obtains doctor health

**Evidence:** `packages/app/src/services/fleet-service.ts:573` optionally consults `healthyExecutors`; absent that seam, `:576` synthesizes from enabled configured executors. Source-wide caller inspection found no production injection of `healthyExecutors`.

**Trigger and impact:** Enabling doctor synthesis treats configuration enablement as health evidence. Missing, unauthenticated, or otherwise broken executors can enter the effective roster. G82 R9/G83 R1 promise healthy doctor-derived members.

**Action:** Wire actual doctor results into production synthesis and define a bounded failure behavior when health evidence is unavailable.

### F4 — P2: Final-task feature completion remains an unbound callback

**Evidence:** `packages/app/src/services/strategy-runtime.ts:1136` immediately returns when `ctx.completeFeature` is absent. Its production constructor in `apps/cli/src/commands/agent/shared.ts:590` supplies no callback; the other production constructors likewise do not supply one. `FleetIntegrationQueue` only invokes an optional hook at `packages/app/src/services/fleet-integration-queue.ts:212`.

**Trigger and impact:** The feature's final lane lands, but no production owner advances feature-lifecycle through verification and completion. G82 R7 and the central G83 R2 runtime-wiring fix remain incomplete.

**Action:** Bind the guarded feature lifecycle service in the runtime composition. Verify a final real landing causes verification and only a valid verification receipt permits done.

### F5 — P2: Structured stage handoffs remain incomplete across execution surfaces

**Evidence:** `priorStageHandoffs()` is called only from `executeHostSurface()` at `packages/app/src/workflow/actions/agent-run.ts:742`. Fleet dispatch at `:465` sends the prompt without those predecessor inputs; the subprocess path also lacks this reader. The host writes a `paused` artifact at `:761`, but its later receipt-consumption path has no corresponding settled stage-handoff writer. The other writer at `:888` always supplies empty open questions and no verdict.

**Trigger and impact:** Fleet/subprocess downstream stages do not receive the promised structured predecessor contract. Host downstream stages can see an artifact that still says paused after the predecessor completed. Review verdicts and operator questions are absent from the generated contract. G82 R8/G83 R2 are only partly implemented.

**Action:** Generate the settled contract at the common settlement/receipt boundary and supply validated predecessor inputs to each execution surface. Verify implement → remediate/review on host and fleet paths.

### F6 — P2: INPUT_REQUIRED fails the workflow before escalation can run

**Evidence:** `packages/app/src/workflow/actions/agent-run.ts:530` maps input-required to `ok: false`. The implement action at `config/workflows/task-pipeline.yaml:286` declares no continue-on-error policy. The installed workflow engine's `src/action-step.ts` failure-policy path stops failed actions before outgoing transition guards are evaluated. The intended question-based escalation is only an outgoing edge at `config/workflows/task-pipeline.yaml:865`; remediate has no equivalent question-resume edge.

**Trigger and impact:** A delegated member asks for clarification. The question is written, but execution fails before the intended HITL transition, rather than pausing and resuming. G82 R6 is incomplete independently of the wire-resume defect below.

**Action:** Represent input-required as an engine-supported pause/escalation outcome and preserve its pending task identity. Exercise the actual engine through question → answer → same-stage resume, including remediation.

### F7 — P2: Remote input continuation cannot resume the original task

**Evidence:** `packages/app/src/services/a2a-member-transport.ts:754` sends an answer carrying context identity, then polls the original task at `:767`; the native client's send options cannot carry task identity. Spur's server send handler at `apps/server/src/modules/a2a/index.ts:200` ignores incoming context/task continuation identity and creates an independent keyed request.

**Trigger and impact:** An answer produces separate work while the original task remains input-required. G82 R6's same-taskId/same-contextId continuation does not work against Spur's own server.

**Action:** Implement continuation identity consistently in client, server, and task service, and verify an actual two-server round trip. The existing fake-client test updates the old task itself and does not prove this behavior.

### F8 — P2: Delegation result artifacts lose their dispatching run

**Evidence:** `packages/app/src/workflow/fleet-dispatch.ts:461` calls `runMessage()` with timeout/work options but omits `parentRunId`. `packages/app/src/services/a2a-member-transport.ts:1038` loads the durable message and `:1083` records its parent, but artifact persistence at `:1148` checks only `options.parentRunId`. Both delegation workflows then search the dispatching run's artifacts directory: `config/workflows/delegate-upstream-fix.yaml:102`, `config/workflows/delegate-install-sync.yaml:104`.

**Trigger and impact:** Direct remote workflow dispatch completes with a typed result, but the result is not copied to the directory the record stage reads. The workflow cannot record its target task link. G82 R5 is incomplete.

**Action:** Carry parentRunId through dispatch or recover it from the durable message before artifact persistence. Verify remote completion through the actual workflow record stage.

### F9 — P2: Automatic idea handoff tags work but does not start it

**Evidence:** `config/workflows/idea-pipeline.yaml:449`–`:456` only adds `fleet:auto` tags, then proceeds to terminal handoff. It neither launches a foreground batch nor establishes that a running GTD strategy will consume those tags. `packages/app/src/services/strategy-runtime.ts:45` defaults to rest, whose strategy returns no dispatch decisions at `:200`.

**Trigger and impact:** `handoffMode: auto`, or confirmed yes, on a default-rest/offline fleet reports successful handoff but launches no task pipelines. G82 R7 promises automatic worktree-lane dispatch.

**Action:** Invoke the existing batch driver or require and verify an active authorized GTD consumer before claiming dispatch; return an actionable non-dispatched outcome otherwise.

### F10 — P2: Streaming can bypass the dispatch deadline indefinitely

**Evidence:** `packages/app/src/services/a2a-member-transport.ts:1093` subscribes without a deadline signal; `:1099` awaits `stream.next()` without a bounded race. Subscriber network reads have no internally supplied timeout, and polling fetches can also block outside the loop's elapsed-time check.

**Trigger and impact:** A peer advertises streaming and opens an SSE connection without producing another event, or stalls a status request. The workflow can hang beyond timeoutMs without reaching polling fallback.

**Action:** Apply the dispatch deadline to network operations and stream reads, cancel obsolete subscriptions, and use polling fallback within the remaining budget. Verify a silent SSE peer.

### F11 — P2: A2A conversation threads do not preserve contextId

**Evidence:** `apps/server/src/modules/a2a/threads.ts:34`–`:40` stores contextId as corpus taskId. `packages/app/src/services/inbox-service.ts:298` generates a new threadId on every send, and `packages/app/src/services/a2a-task-service.ts:604` exposes that generated threadId as the A2A context. `apps/web/src/components/GlobalAgentBar.tsx:455` does not provide a context when sending.

**Trigger and impact:** Repeated sends using the same context become separate conversations. The Board migration changes API names without establishing the promised context-thread behavior. G82 R10 remains incomplete.

**Action:** Preserve conversation identity separately from corpus task linkage and carry it through Board sends, server writes, and A2A reads.

**Fresh probe:** Real thread handlers, InboxService, A2aTaskService, and in-memory SQLite produced two distinct thread IDs for two sends with `contextId: "ctx-9"`; the read-back context was a generated message ID.

### F12 — P2: Inline MCP receipts write through an unconstrained runId

**Evidence:** `apps/server/src/modules/mcp/tools-workflow.ts:157`–`:164` persists a receipt before validating the target run. At `:202`–`:205`, a caller-controlled runId is joined directly into a filesystem path. The existing canonical receipt helpers reject traversable IDs in `packages/app/src/workflow/receipt.ts:86`–`:101`.

**Trigger and impact:** A runId containing parent path components can place or overwrite `inline-receipt.json` outside the intended run directory, potentially outside the project, before continuation rejects the unknown run. The fixed filename limits the overwrite target but does not confine the directory.

**Action:** Resolve the existing paused run and validate its identity before any write; reuse the canonical path guard and constrain the resulting path. Add a negative check proving no write occurs for an invalid target. No traversal write was performed during this review.

### F13 — P2: Strict nested MCP receipt validation is not enforced

**Evidence:** `apps/server/src/modules/mcp/tools-shared.ts:52` validates only top-level types/enums; it does not recurse into receipt. Manual checks at `apps/server/src/modules/mcp/tools-workflow.ts:182`–`:195` do not reject unknown nested keys or validate reason/contract types.

**Trigger and impact:** Malformed nested receipts pass the advertised strict boundary and reach disk, contrary to G83 R2's before-persistence validation requirement. Later receipt rejection does not undo the write.

**Action:** Use one strict canonical receipt validator before persistence, including identity, optional fields, and extra-key handling.

**Fresh probe:** `validateToolArguments()` accepted a receipt containing `unexpected: true` and `reason: 123`.

### F14 — P2: The real-agent performance gate is unfinished and can report false PASS

**Evidence:** `scripts/commands/fleet-e2e.ts:2047` invokes fixture-only `runBatchPerf()` without forwarding realAgents; that function uses deterministic member/gate sleeps at `scripts/commands/fleet-e2e-batch-perf.ts:273`. No input-token observation is supplied at `:296`. Receipt PASS at `:133` depends only on wall-time ratio and ignores `kpis.pass`; unmeasured metrics can pass at `:92`. The overhead calculation at `:298` subtracts summed member durations from parallel wall time, which double-counts overlapping work and can clamp overhead to zero. The runner exits success for a measured miss at `:318`.

**Trigger and impact:** G82 R9 can be called verified without the required real-agent evidence or with failed overhead/gate-count KPIs. Task 1550's MET evidence cites helper/fixture tests rather than the required real-agent benchmark.

**Action:** Implement the real-agent measurement lane, measure non-model wall intervals correctly, require token observations, and make qualification require every promised KPI. Preserve fixture measurement separately.

**Fresh probe:** A receipt with overhead 0.90 and 20 gates/task yielded `kpis.pass: false` but top-level `pass: true`.

### F15 — P3: Predecessor handoffs are ordered alphabetically, not by execution

**Evidence:** `packages/app/src/workflow/actions/agent-run.ts:623`–`:633` reverses sorted filenames and takes three, despite documenting newest-first selection. It does not sort the parsed artifact timestamps or select the actual predecessor.

**Trigger and impact:** Retry paths and workflows with more stage artifacts can supply stale or irrelevant stage records ahead of the actual predecessor, or omit the relevant one after the cap.

**Action:** Select handoffs using recorded execution/attempt order, excluding the current stale attempt. Verify remediate-after-review and a run with more than three agent stages.

### F16 — P3: Member detail still calls the legacy inbox API

**Evidence:** `apps/web/src/modules/projects/MemberDetail.tsx:98`–`:99` still calls `api.inbox.list`; G83 changed the type without migrating this runtime call.

**Impact:** The named G83 cleanup is incomplete and a live Board view remains coupled to the old public surface. It still works while that endpoint survives; this finding does not claim a current UI outage.

**Action:** Switch to the A2A thread procedure and check the actual member-detail request path.

### F17 — P3: Active documentation still recommends retired interfaces

**Evidence:** Current instructions, beyond historical retirement notes:

- `README.md:35`, `:89` advertises `spur message` as supported.
- `docs/01_PRD.md:65`, `:96`, `:98` retains removed message interfaces.
- `docs/03_ARCHITECTURE.md:705`, `:899`, `:913`, `:924`, `:961`, `:980` retains retired CLI/MCP flows.
- `docs/design/a2a-member-transport.md:64` requires the external a2a binary; `:287` recommends retired message MCP tools.
- `docs/design/integrations-module.md:308`, `docs/design/fleet-config-declaration.md:70`, and `docs/design/inter-agent-control-plane.md:292` retain removed-command instructions.

**Impact:** Operators and agents following current documentation invoke unavailable commands or unnecessary installation prerequisites.

**Action:** Synchronize current documentation owners and onboarding guidance; preserve historical evidence as explicitly historical. This does not require deleting independent external-client interoperability tests.

### F18 — P2: Quota failover collides with the first member's request key

**Evidence:** Every failover candidate receives the same global `${runId}/${state}` request key at `packages/app/src/workflow/fleet-dispatch.ts:438`. `packages/app/src/services/inbox-service.ts:276` resolves that existing key and its `assertSameRequest()` at `:114` rejects a different recipient. The failover test at `packages/app/tests/workflow/fleet-dispatch.test.ts:690` substitutes a fake task dispatcher.

**Trigger and impact:** After a retriable quota/rate-limit failure on the first member, sending to the second fails with RequestKeyConflictError before execution. G82 R8's automatic failover does not work through the real persistence boundary.

**Action:** Give each member/attempt a distinct delivery identity while preserving the logical stage identity, replay deduplication, and the prohibition on replaying an unknown outcome. Verify failover through the real A2aTaskService and storage.

**Fresh probe:** In-memory A2aTaskService accepted the first recipient for a stage key and rejected the second recipient with RequestKeyConflictError.

## Verification and limits

Fresh commands:

- `spur --version`: 0.4.58.
- `spur feature check G82 --json` and `spur feature check G83 --json`: both pass with no structural findings. These checks do not prove runtime acceptance.
- From `packages/app`: `bun test tests/services/warm-session-pool.test.ts tests/services/fleet-service.test.ts tests/services/a2a-http-client.test.ts tests/services/a2a-member-transport.test.ts tests/workflow/stage-handoff.test.ts tests/workflow/fleet-dispatch.test.ts`: **127 pass, 0 fail**.
- From `apps/server`: `bun test tests/modules/a2a/threads.test.ts tests/modules/mcp/tools-workflow.test.ts`: **7 pass, 0 fail**.
- Additional read-only probes exercised real pool bookkeeping, effective fleet projections, actual conversation handlers with in-memory services, receipt argument validation, and KPI receipt aggregation.

The passing tests demonstrate a coverage limitation: helper tests and mocks can pass while production composition or caller/callee identity propagation is incomplete. Remediation should first reproduce each affected full flow, then fix its shared boundary.

At the original review boundary, no paid-agent runs, browser interaction, complete release installation comparison, full build, or repo-wide gate was run, and the only intended working-tree change was this report. External A2A standards conformance was not independently certified; protocol findings above rely on mismatches between this repository's own client and server. Later triage validation is recorded below.

## Recommended sequence

1. Close the MCP write boundary (F12/F13) and protect active turns/deadlines (F1/F10).
2. Repair task/context identity, input-required recovery, and failover delivery identities (F6/F7/F11/F18).
3. Wire the full orchestration chain, including artifact propagation and effective rosters (F2–F5/F8/F9).
4. Establish honest real-agent qualification (F14), then finish ordering and legacy cleanup (F15–F17).

At the original review boundary all findings were OPEN; no task creation, feature reopening, or implementation change had been performed.

## Triage disposition — 2026-12-07

Robin requested direct fixes for simple code and Markdown findings and one universal task for
all remaining implementation. The inventory includes F18, discovered after the initial count of 17.

| Finding | Disposition | Evidence / next owner |
| --- | --- | --- |
| F1 | OPEN | Task 1555 R1 — active-turn lease protection |
| F2 | OPEN | Task 1555 R2 — effective roster across projections |
| F3 | OPEN | Task 1555 R3 — production doctor health |
| F4 | OPEN | Task 1555 R4 — final-feature lifecycle binding |
| F5 | OPEN | Task 1555 R5 — settled stage contracts on all executors |
| F6 | OPEN | Task 1555 R6 — real engine input pause/escalation |
| F7 | OPEN | Task 1555 R7 — same-task remote continuation |
| F8 | FIXED | `fleet-dispatch.ts` now passes `parentRunId: input.runId`; caller regression assertion failed before the fix and the 32-test suite passes afterward |
| F9 | OPEN | Task 1555 R8 — authorized automatic execution |
| F10 | OPEN | Task 1555 R9 — bounded streams and network reads |
| F11 | OPEN | Task 1555 R10 — conversation identity preservation |
| F12 | OPEN | Task 1555 R11 — run validation and path confinement |
| F13 | OPEN | Task 1555 R12 — strict complete receipt validation |
| F14 | OPEN | Task 1555 R13 — measured real-agent KPI gate |
| F15 | OPEN | Task 1555 R14 — execution/attempt predecessor ordering |
| F16 | FIXED | `MemberDetail.tsx` uses `api.a2a.threads.list`; sequence types/comments now name the A2A procedures too |
| F17 | FIXED | Current README, PRD, architecture and design guidance corrected; ADR-160 remains accepted with partial implementation status; job-dump/job-continue/idea commands and shared skill references aligned with the executable schema and known runtime limitations; historical records retained |
| F18 | OPEN | Task 1555 R15 — distinct failover delivery identities |

Task: [1555](../tasks5/1555_close-remaining-g82-g83-post-release-runtime-and-orchestrati.md).
It embeds all 15 open defects with requirements, regression acceptance criteria, repair directions,
source targets and an ordered plan. G83 was reopened through its lifecycle tool because task
creation rejects a terminal feature owner; no feature scope or acceptance criteria were changed.
The task remains backlog for the requested next implementation step.

Validation after triage is recorded separately from the original review results; it does not
certify the deferred runtime work as complete.

### Triage validation

- F8 regression assertion: failed before the caller fix; afterward **32 fleet-dispatch tests pass**.
- Focused Board/member and Integrations suites: **82 pass** across four files.
- Plugin job-handoff and command-flag contracts: **129 pass** across two files.
- Superskill validation: both affected skills and all three affected command definitions pass.
- `spur task check 1555 --json`, `spur task check 1555 --as todo --json`, and `spur feature check G83 --json`: pass, with no findings. The task is retained in backlog for later implementation.
- Inventory receipt `.spur/run/g82-g83-triage/inventory.json`: all 18 findings accounted for, 3 directly fixed, 15 deferred with matching R/AC mappings.
- First project gate attempt: lint/typechecks and 49 pre-check rules passed; **13,879 tests passed, 0 failed**. Coverage certification refused `stale-tree` because documentation changed while the canonical test run was active; that attempt is not a gate PASS. Log: `.spur/run/g82-g83-triage/spur-check.log`.
- The final gate rerun freezes project files for its entire duration. Its authoritative exit result is `.spur/run/g82-g83-triage/final-gate-result.json`, with output in `.spur/run/g82-g83-triage/spur-check-final.log`. Read that result rather than inferring PASS from this report or the earlier test count. The report is finalized before the rerun so recording evidence does not itself invalidate certification.
- `git diff --check`: clean. No commit, installation, publishing, browser session or paid-agent run performed by this triage.
