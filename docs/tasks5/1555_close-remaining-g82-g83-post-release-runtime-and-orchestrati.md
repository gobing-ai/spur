---
schema_version: 1
name: Close remaining G82/G83 post-release runtime and orchestration findings
status: done
template: standard
created_at: 2026-12-08T02:12:21.372Z
updated_at: "2026-12-09T18:49:27.502Z"
feature_id: G83

ac_altitude: task-local
ac_numbering: task-local
priority: P1
estimate_hours: 48
done_forced: "false"
done_reason: unforced close
---

## 1555. Close remaining G82/G83 post-release runtime and orchestration findings

### Background

One umbrella implementation task requested by Robin after the 0.4.58 G82/G83 review. The initial answer mentioned 17 findings before F18 was added; the canonical inventory contains 18. This file accounts for every finding and embeds all 15 remaining defects so implementation does not depend on scratch context.



Source: docs/reports/2026-12-07-g82-g83-post-release-review.md at release baseline 2920c3ab4. Source locations below identify that baseline; re-resolve symbols before changing code. Fresh checks/probes in that review support the observations; where only static tracing was done, first confirm the trigger through the actual flow rather than treating a proposed fix as proven.



Direct triage fixes already applied: F8 passes input.runId as parentRunId to remote runMessage; its new caller assertion failed before the fix and passes afterward. F16 moves MemberDetail to api.a2a.threads.list. F17 repairs active documentation and skill/command guidance, preserving explicitly historical records. These three are not implementation work in this task; include their regressions in final validation.



G83 was reopened from done to active through the feature tool because task creation refuses a terminal owner. This task retains G83 ownership and covers residual G82 runtime contracts as well. Per operator request this is a single comprehensive file rather than separately filed tasks. It was captured in backlog; this ready refinement prepares todo promotion without starting implementation.



Acceptance altitude is task-local: these are explicit post-release regression scenarios, including G82 contracts beyond the three original G83 scenarios. This changes no feature acceptance criteria or approved scope.



Failure inventory (one requirement per open finding):

#### F1 — P2: Idle eviction can close an active warm turn

**Evidence:** `packages/app/src/services/warm-session-pool.ts:148` adopts sessions with `inFlight: 0`; the holder at `:193`–`:199` uses `take`/`put` rather than acquire/release. Production selects that holder in `packages/app/src/services/agent-loop-service.ts:773`, with the sweeper wired from `apps/cli/src/commands/agent/shared.ts:649`.

**Trigger and impact:** A turn runs longer than `warmIdleTtlMs`. The sweeper sees an idle, unleased session and closes it during execution, risking interrupted or partially completed work and an uncertain outcome. This violates G82 R9 and G83 R1.

**Action:** Track the active turn through settlement in the production holder/dispatcher path. Verify that sweeping during an active turn retains the session and sweeping after its release eventually closes it.

**Fresh probe:** An adopted holder session reported `inFlight: 0` during simulated use; advancing the clock beyond its TTL and sweeping closed it.

#### F2 — P2: Synthesized members do not reach launch specs or A2A addresses

**Evidence:** Synthesis exists in `packages/app/src/services/fleet-service.ts:570`, but `memberAddresses()` projects `declaration.members` at `:536` and `specs()` materializes that original declaration at `:800`.

**Trigger and impact:** Empty members with `autoSynthesizeFromDoctor: true` produce resolved fleet entries, but no startable specs or address/card entries. The advertised automatic roster is not usable across production surfaces. G83 R1 is incomplete.

**Action:** Resolve one effective roster and use it consistently for resolution, launch projection, and addressing/card serving.

**Fresh probe:** The same service returned a nonempty resolved roster with `specs: []` and `addresses: []`.

#### F3 — P2: Production doctor synthesis never obtains doctor health

**Evidence:** `packages/app/src/services/fleet-service.ts:573` optionally consults `healthyExecutors`; absent that seam, `:576` synthesizes from enabled configured executors. Source-wide caller inspection found no production injection of `healthyExecutors`.

**Trigger and impact:** Enabling doctor synthesis treats configuration enablement as health evidence. Missing or broken executors can enter the effective roster without doctor liveness evidence. Authentication is informational under the installed doctor contract and is not a new synthesis gate. G82 R9/G83 R1 promise healthy doctor-derived members.

**Action:** Wire actual doctor results into production synthesis and define a bounded failure behavior when health evidence is unavailable.

#### F4 — P2: Final-task feature completion remains an unbound callback

**Evidence:** `packages/app/src/services/strategy-runtime.ts:1136` immediately returns when `ctx.completeFeature` is absent. Its production constructor in `apps/cli/src/commands/agent/shared.ts:590` supplies no callback; the other production constructors likewise do not supply one. `FleetIntegrationQueue` only invokes an optional hook at `packages/app/src/services/fleet-integration-queue.ts:212`.

**Trigger and impact:** The feature's final lane lands, but no production owner advances feature-lifecycle through verification and completion. G82 R7 and the central G83 R2 runtime-wiring fix remain incomplete.

**Action:** Bind the guarded feature lifecycle service in the runtime composition. Verify a final real landing causes verification and only a valid verification receipt permits done.

#### F5 — P2: Structured stage handoffs remain incomplete across execution surfaces

**Evidence:** `priorStageHandoffs()` is called only from `executeHostSurface()` at `packages/app/src/workflow/actions/agent-run.ts:742`. Fleet dispatch at `:465` sends the prompt without those predecessor inputs; the subprocess path also lacks this reader. The host writes a `paused` artifact at `:761`, but its later receipt-consumption path has no corresponding settled stage-handoff writer. The other writer at `:888` always supplies empty open questions and no verdict.

**Trigger and impact:** Fleet/subprocess downstream stages do not receive the promised structured predecessor contract. Host downstream stages can see an artifact that still says paused after the predecessor completed. Review verdicts and operator questions are absent from the generated contract. G82 R8/G83 R2 are only partly implemented.

**Action:** Generate the settled contract at the common settlement/receipt boundary and supply validated predecessor inputs to each execution surface. Verify implement → remediate/review on host and fleet paths.

#### F6 — P2: INPUT_REQUIRED fails the workflow before escalation can run

**Evidence:** `packages/app/src/workflow/actions/agent-run.ts:530` maps input-required to `ok: false`. The implement action at `config/workflows/task-pipeline.yaml:286` declares no continue-on-error policy. The installed workflow engine's `src/action-step.ts` failure-policy path stops failed actions before outgoing transition guards are evaluated. The intended question-based escalation is only an outgoing edge at `config/workflows/task-pipeline.yaml:865`; remediate has no equivalent question-resume edge.

**Trigger and impact:** A delegated member asks for clarification. The question is written, but execution fails before the intended HITL transition, rather than pausing and resuming. G82 R6 is incomplete independently of the wire-resume defect below.

**Action:** Represent input-required as an engine-supported pause/escalation outcome and preserve its pending task identity. Exercise the actual engine through question → answer → same-stage resume, including remediation.

#### F7 — P2: Remote input continuation cannot resume the original task

**Evidence:** `packages/app/src/services/a2a-member-transport.ts:754` sends an answer carrying context identity, then polls the original task at `:767`; the native client's send options cannot carry task identity. Spur's server send handler at `apps/server/src/modules/a2a/index.ts:200` ignores incoming context/task continuation identity and creates an independent keyed request.

**Trigger and impact:** An answer produces separate work while the original task remains input-required. G82 R6's same-taskId/same-contextId continuation does not work against Spur's own server.

**Action:** Implement continuation identity consistently in client, server, and task service, and verify an actual two-server round trip. The existing fake-client test updates the old task itself and does not prove this behavior.

#### F9 — P2: Automatic idea handoff tags work but does not start it

**Evidence:** `config/workflows/idea-pipeline.yaml:449`–`:456` only adds `fleet:auto` tags, then proceeds to terminal handoff. It neither launches a foreground batch nor establishes that a running GTD strategy will consume those tags. `packages/app/src/services/strategy-runtime.ts:45` defaults to rest, whose strategy returns no dispatch decisions at `:200`.

**Trigger and impact:** `handoffMode: auto`, or confirmed yes, on a default-rest/offline fleet reports successful handoff but launches no task pipelines. G82 R7 promises automatic worktree-lane dispatch.

**Action:** Invoke the existing batch driver or require and verify an active authorized GTD consumer before claiming dispatch; return an actionable non-dispatched outcome otherwise.

#### F10 — P2: Streaming can bypass the dispatch deadline indefinitely

**Evidence:** `packages/app/src/services/a2a-member-transport.ts:1093` subscribes without a deadline signal; `:1099` awaits `stream.next()` without a bounded race. Subscriber network reads have no internally supplied timeout, and polling fetches can also block outside the loop's elapsed-time check.

**Trigger and impact:** A peer advertises streaming and opens an SSE connection without producing another event, or stalls a status request. The workflow can hang beyond timeoutMs without reaching polling fallback.

**Action:** Apply the dispatch deadline to network operations and stream reads, cancel obsolete subscriptions, and use polling fallback within the remaining budget. Verify a silent SSE peer.

#### F11 — P2: A2A conversation threads do not preserve contextId

**Evidence:** `apps/server/src/modules/a2a/threads.ts:34`–`:40` stores contextId as corpus taskId. `packages/app/src/services/inbox-service.ts:298` generates a new threadId on every send, and `packages/app/src/services/a2a-task-service.ts:604` exposes that generated threadId as the A2A context. `apps/web/src/components/GlobalAgentBar.tsx:455` does not provide a context when sending.

**Trigger and impact:** Repeated sends using the same context become separate conversations. The Board migration changes API names without establishing the promised context-thread behavior. G82 R10 remains incomplete.

**Action:** Preserve conversation identity separately from corpus task linkage and carry it through Board sends, server writes, and A2A reads.

**Fresh probe:** Real thread handlers, InboxService, A2aTaskService, and in-memory SQLite produced two distinct thread IDs for two sends with `contextId: "ctx-9"`; the read-back context was a generated message ID.

#### F12 — P2: Inline MCP receipts write through an unconstrained runId

**Evidence:** `apps/server/src/modules/mcp/tools-workflow.ts:157`–`:164` persists a receipt before validating the target run. At `:202`–`:205`, a caller-controlled runId is joined directly into a filesystem path. The existing canonical receipt helpers reject traversable IDs in `packages/app/src/workflow/receipt.ts:86`–`:101`.

**Trigger and impact:** A runId containing parent path components can place or overwrite `inline-receipt.json` outside the intended run directory, potentially outside the project, before continuation rejects the unknown run. The fixed filename limits the overwrite target but does not confine the directory.

**Action:** Resolve the existing paused run and validate its identity before any write; reuse the canonical path guard and constrain the resulting path. Add a negative check proving no write occurs for an invalid target. No traversal write was performed during this review.

#### F13 — P2: Strict nested MCP receipt validation is not enforced

**Evidence:** `apps/server/src/modules/mcp/tools-shared.ts:52` validates only top-level types/enums; it does not recurse into receipt. Manual checks at `apps/server/src/modules/mcp/tools-workflow.ts:182`–`:195` do not reject unknown nested keys or validate reason/contract types.

**Trigger and impact:** Malformed nested receipts pass the advertised strict boundary and reach disk, contrary to G83 R2's before-persistence validation requirement. Later receipt rejection does not undo the write.

**Action:** Use one strict canonical receipt validator before persistence, including identity, optional fields, and extra-key handling.

**Fresh probe:** `validateToolArguments()` accepted a receipt containing `unexpected: true` and `reason: 123`.

#### F14 — P2: The real-agent performance gate is unfinished and can report false PASS

**Evidence:** `scripts/commands/fleet-e2e.ts:2047` invokes fixture-only `runBatchPerf()` without forwarding realAgents; that function uses deterministic member/gate sleeps at `scripts/commands/fleet-e2e-batch-perf.ts:273`. No input-token observation is supplied at `:296`. Receipt PASS at `:133` depends only on wall-time ratio and ignores `kpis.pass`; unmeasured metrics can pass at `:92`. The overhead calculation at `:298` subtracts summed member durations from parallel wall time, which double-counts overlapping work and can clamp overhead to zero. The runner exits success for a measured miss at `:318`.

**Trigger and impact:** G82 R9 can be called verified without the required real-agent evidence or with failed overhead/gate-count KPIs. Task 1550's MET evidence cites helper/fixture tests rather than the required real-agent benchmark.

**Action:** Implement the real-agent measurement lane, measure non-model wall intervals correctly, require token observations, and make qualification require every promised KPI. Preserve fixture measurement separately.

**Fresh probe:** A receipt with overhead 0.90 and 20 gates/task yielded `kpis.pass: false` but top-level `pass: true`.

#### F15 — P3: Predecessor handoffs are ordered alphabetically, not by execution

**Evidence:** `packages/app/src/workflow/actions/agent-run.ts:623`–`:633` reverses sorted filenames and takes three, despite documenting newest-first selection. It does not sort the parsed artifact timestamps or select the actual predecessor.

**Trigger and impact:** Retry paths and workflows with more stage artifacts can supply stale or irrelevant stage records ahead of the actual predecessor, or omit the relevant one after the cap.

**Action:** Select handoffs using recorded execution/attempt order, excluding the current stale attempt. Verify remediate-after-review and a run with more than three agent stages.

#### F18 — P2: Quota failover collides with the first member's request key

**Evidence:** Every failover candidate receives the same global `${runId}/${state}` request key at `packages/app/src/workflow/fleet-dispatch.ts:438`. `packages/app/src/services/inbox-service.ts:276` resolves that existing key and its `assertSameRequest()` at `:114` rejects a different recipient. The failover test at `packages/app/tests/workflow/fleet-dispatch.test.ts:690` substitutes a fake task dispatcher.

**Trigger and impact:** After a retriable quota/rate-limit failure on the first member, sending to the second fails with RequestKeyConflictError before execution. G82 R8's automatic failover does not work through the real persistence boundary.

**Action:** Give each member/attempt a distinct delivery identity while preserving the logical stage identity, replay deduplication, and the prohibition on replaying an unknown outcome. Verify failover through the real A2aTaskService and storage.

**Fresh probe:** In-memory A2aTaskService accepted the first recipient for a stage key and rejected the second recipient with RequestKeyConflictError.

**Refine corrections (2026-12-07)**

- Initial count 17 → canonical inventory 18 including late F18 → preserve 15 open findings and the already fixed F8/F16/F17, without renumbering.
- AC3 excluded unauthenticated executors → installed DoctorResult.usable is liveness only and Spur intentionally disables auth probing (agent-doctor-ops.ts:111) → narrow R3/AC3 to the existing usable/disabled policy, with no model/auth calls.
- Input recovery described only an action return problem → A2aTaskService.task/awaitOutcome and projectTaskState cannot expose/return INPUT_REQUIRED locally → include interrupted-state projection and prompt return in R6, not only the remote fake-client case.
- Generic use of pause was underspecified → installed engine pause resumes after the action, while current question guards are outgoing stage transitions → freeze non-error escalation plus origin-aware implement/remediate/review edges rather than assuming pause replays the same action.
- Feature completion was framed as just binding a callback → tasks are captured before merge and the integrated marker is written before optional completion → require fresh state and restart-safe lifecycle reconciliation outside the one-shot landing callback.
- Reuse canonical parser was assumed sufficient → parseReceipt coerces invalid fields and MCP writes before run lookup using ctx.cwd rather than the pinned launch workdir → specify strict parsing and object-based validated continuation before writes.
- Stage artifacts were only required to exist → host pause is not settlement and filename ordering has no attempt identity → freeze settled-only records, optional action correlation, deterministic execution ordering and delivery on every surface.
- Auto-handoff proposed either a new launcher or a readiness check → choose a bounded handoff.dispatch action using an already running authorized GTD consumer; record accepted request IDs and explicit partial/offline outcomes, never tags alone.
- KPI fixture exit 0 was treated as a blanket defect → it is explicitly the existing measurement contract → preserve fixture semantics, add real-agent provenance/qualification and fix parallel interval arithmetic without inventing metrics.
- Generic directions/test assertions → explicit owners, additive internal ports, negative cases, actual-service/engine/HTTP test layers, repeatable receipt path and checkpoint budget are frozen in Design/AC/Plan.
- Priority/estimate were unset → P1 and 48h selected for the retained scope. No finding was dropped; no old estimate exists to replace and the title remains accurate.
- Working tree was assumed ready for implementation → existing authorized triage changes are uncommitted, no wip tasks or extra worktrees were found → require a preserved clean baseline before production mutation; this invocation changes corpus only.

#### Per-finding ready audit

Locations below are rooted at packages/app/src/services unless a different area is named. Static traces confirm wiring defects; their executable confirming regressions are specified in AC/Plan and must precede production edits. Fresh probes in this refine reproduced F18 and F14; no full runtime acceptance is claimed.

| Finding | Disposition | Current evidence |
| --- | --- | --- |
| F1 | valid / static trace | warm-session-pool.ts:148–156,193–199; warm-turn-dispatch.ts:218–236 — adopted holder has no lease around start/outcome |
| F2 | valid / static trace | fleet-service.ts:536,570,800 — resolve synthesizes while address/spec projections read the original roster |
| F3 | valid, narrowed / source audit | fleet-service.ts:573; agent-doctor-ops.ts:94–111; installed runner src/doctor-runner.ts:16–40 — no production health injection, liveness and auth are deliberately distinct |
| F4 | valid / static trace | strategy-runtime.ts:1124–1145; fleet-integration-queue.ts:203–214; CLI agent/shared.ts:590 — optional hook unbound; stale task snapshot and post-marker failure need recovery |
| F5 | valid / static trace | workflow/actions/agent-run.ts:742,761,888; workflow-resume-ops.ts:246 — inputs host-only and host receipt persistence lacks settled stage handoff |
| F6 | valid, expanded / source audit | workflow/actions/agent-run.ts:522–533; a2a-task-service.ts:264–299; a2a-task-mapping.ts:152–164; config/workflows/task-pipeline.yaml:865 — engine failure precedes escalation and local interrupted projection is absent |
| F7 | valid / client-server trace + primary spec | a2a-member-transport.ts:754–767; server/modules/a2a/index.ts:200–203 — answer omits task reference and listener discards context; A2A v1.0 §3.4 requires original task/context continuation |
| F9 | valid / static trace | config/workflows/idea-pipeline.yaml:449–456; strategy-runtime.ts:200 — tag-only dispatch cannot execute under rest/offline |
| F10 | valid / static trace | a2a-member-transport.ts:340–365,467–490,1093–1099 — network reads can outlive the loop deadline |
| F11 | valid / service call trace | server/modules/a2a/threads.ts:34–40; inbox-service.ts:298; a2a-task-service.ts:604; GlobalAgentBar.tsx:455 — context is overloaded into corpus taskId and new thread minted |
| F12 | valid / static no-write boundary audit | server/modules/mcp/tools-workflow.ts:157–164,202–205; workflow/receipt.ts:86–101 — receipt write precedes existing-run/path validation |
| F13 | valid / parser audit | server/modules/mcp/tools-shared.ts:52–64; tools-workflow.ts:182–195; workflow/receipt.ts:169 — nested fields and strict optional types are not enforced |
| F14 | valid, compatibility corrected / fresh probe | scripts/commands/fleet-e2e-batch-perf.ts:92–94,133,296–310 — fresh probe returned kpis.pass=false but receipt.pass=true; fixture measurement exit 0 remains intentional |
| F15 | valid / static trace | workflow/actions/agent-run.ts:623–633; domain/dao/action-run-dao.ts:31 — alphabetic filenames cannot identify latest settled attempt |
| F18 | valid / fresh real-service reproduction | workflow/fleet-dispatch.ts:438; inbox-service.ts:114–121,276–278 — same key to second member still throws RequestKeyConflictError using actual in-memory service/storage |

All 15 findings stay in scope; no invalid/already-fixed/owned-elsewhere finding remains in Requirements. Relevant prior tasks 1544–1554 are done and supply the current implementation, not competing open owners. No feature_id edit or implementation occurred in this refinement.

### Requirements

- [x] R1. [F1] Production pool-backed warm turns hold an entry-bound in-flight lease until settlement; idle TTL starts at release and sweeps never interrupt active work.
- [x] R2. [F2] Empty-roster synthesis uses one effective member roster consistently for resolution, launch specs, address/card serving and admission, preserving explicit declarations and stable IDs.
- [x] R3. [F3] Every production synthesis path uses fresh doctor liveness evidence and existing usable/disabled semantics, with bounded non-model refresh and explicit failure diagnostics; authentication remains informational.
- [x] R4. [F4] Final integrated-task completion invokes the existing guarded FeatureService sync/verification path, rechecks fresh task/lane state and recovers after a crash following the integration marker without replaying work.
- [x] R5. [F5] Host, fleet, subprocess and remote downstream stages receive validated settled predecessor contracts with truthful outcomes, available files/verdict/questions and attempt identity; a pause is not completion.
- [x] R6. [F6] Local task projection exposes correlated input-required state promptly; implement/remediate/review escalate through the actual workflow engine and return an answer to the same stage/member without recording done or releasing its writing lane.
- [x] R7. [F7] Native client, server and A2aTaskService preserve original protocol taskId/contextId through local and remote input continuation, reject mismatches before writes, and replay duplicate answers safely across restarts and multiple questions.
- [x] R8. [F9] Auto/confirmed idea handoff validates a running authorized GTD consumer and observes accepted requests for the exact ready set; manual/unready/rest/offline/partial cases never claim unobserved dispatch or start a new daemon.
- [x] R9. [F10] Preflight, token helpers, fetch/body reads, SSE and polling share a bounded dispatch deadline; silent streams fall back to polling within the remaining budget, and post-acceptance expiry remains outcome-unknown without replay.
- [x] R10. [F11] Board/API conversations preserve context separately from planning-task linkage across project/member-scoped sends; context-only follow-ups create distinct protocol tasks in the same conversation while separate contexts remain separate.
- [x] R11. [F12] Inline MCP receipt continuation validates an existing matching resumable host work item and its pinned launch workspace before any path/file/metadata/claim mutation; rejected or competing submissions write nothing.
- [x] R12. [F13] A canonical strict inline-receipt validator rejects unknown keys, invalid IDs/enums/timestamps/files/optional fields, mismatched identities and contradictory answer forms before persistence, preserving valid legacy file-based continuation.
- [x] R13. [F14] Existing batch real-agent mode records complete actual KPI/provenance evidence and qualifies only on all targets; fixtures remain labeled measurements with no real qualification, parallel overhead uses interval union, and missing evidence or missed real targets yields non-PASS/nonzero. Under the operator-approved split,1555 accepts the measurement/qualification implementation and complete real negative acceptance evidence; achieving or explicitly retiring the performance promise belongs to1558. A task PASS never changes a failed benchmark qualification to PASS.
- [x] R14. [F15] Predecessor selection uses persisted action/attempt order with deterministic ties and validated legacy fallback; retries and more than three stages cannot replace the latest settled predecessor with paused/current/stale evidence.
- [x] R15. [F18] Quota failover retains logical stage identity while assigning stable member-scoped delivery keys, reattaching on restart and refusing replay for uncertain, input-required or contract-violation outcomes.

### Acceptance Criteria

- [x] AC1 — Given the actual warm dispatcher and pool holder with a pending turn, when time exceeds TTL and sweep runs, the session stays open; after every settlement/error/cancel path release is idempotent and one close occurs only after a full idle TTL. Evidence: packages/app/tests/services/warm-turn-dispatch.test.ts, warm-session-pool.test.ts, agent-loop-service.test.ts; actual CLI loop composition in apps/cli/tests/commands/agent/loop-member-session.test.ts. (req: R1)
- [x] AC2 — Given empty configured members and injected usable doctor results, resolution, startable specs and served address/cards contain the same stable IDs; explicit/disabled/absent/remote declarations retain their prior behavior. Evidence: packages/app/tests/services/fleet-service.test.ts and apps/server/tests/context.test.ts / serve.test.ts with real service projections. (req: R2)
- [x] AC3 — Given fresh/stale/wrong-fingerprint/missing/error doctor evidence, production CLI/server composition refreshes boundedly, excludes unusable/disabled candidates and never invokes a model or auth probe; a usable executor with unknown auth remains eligible. Evidence: packages/app/tests/services/agent-doctor-ops.test.ts and fleet-service.test.ts; apps/cli/tests/commands/agent/doctor.test.ts and apps/server/tests/serve.test.ts. (req: R3)
- [x] AC4 — Given actual Git lane landing and guarded feature services, the last eligible integration reaches verification and receipt-gated done; nonterminal siblings, active/conflicted lanes or failed verification prevent completion; a crash after the marker is recovered by a later tick without another task dispatch or duplicate verification of unchanged evidence. Evidence: packages/app/tests/services/fleet-integration-queue.test.ts, strategy-runtime.test.ts, feature-service.test.ts. (req: R4)
- [x] AC5 — Given host receipt acceptance or fleet/subprocess settlement, downstream work items/briefs contain the validated previous stage and actual available verdict/question data; remote execution receives readable bounded payloads, and missing required handoffs are reported rather than replaced by stale artifacts. Evidence: packages/app/tests/services/workflow-host-executor.test.ts, workflow-resume-ops.test.ts, tests/workflow/agent-run-fleet.test.ts, stage-handoff.test.ts and actions/agent-run-receipt.test.ts using the real engine. (req: R5)
- [x] AC6 — Given a locally projected or remote INPUT_REQUIRED during implement/remediate/review, the real engine enters escalation without failing/done certification; a valid answer resumes the pinned original stage/member, empty answer or maxEscalations follows existing cancellation/bound behavior, and the lane never becomes available for unrelated writes while paused. Evidence: packages/app/tests/workflow/agent-run-fleet.test.ts and tests/services/workflow-resume-ops.test.ts with real task projection and engine transitions. (req: R6)
- [x] AC7 — Given real A2A client/server/task services, two successive questions are answered using the original task/context IDs; duplicate answer/restart reattaches; mismatched, terminal, unknown or wrong-member references produce no request; local member continuation uses no HTTP/card lookup. Evidence: apps/server/tests/modules/a2a/routes.test.ts plus packages/app/tests/services/a2a-task-service.test.ts and a2a-member-transport.test.ts with actual SQLite and loopback HTTP. (req: R7)
- [x] AC8 — Given the registered handoff.dispatch action and real typed artifact/readiness/strategy services, auto and confirmed yes with an online authorized GTD consumer produce observable accepted task requests and lane execution; manual/denied/mixed-unready/rest/offline/failed-dependency/consumer-loss/timeout cases report their actual non-dispatched or partial state without duplicate sends, daemon startup or config mutation. Evidence: packages/app/tests/workflow/handoff-dispatch.test.ts and tests/services/fleet-lanes-e2e.test.ts; cover workflow registration as well as the runner. (req: R8)
- [x] AC9 — Given a real loopback server that never opens SSE, goes silent after one event, returns malformed/closed SSE or hangs a status body, operations abort within the declared budget and eligible polling fallback uses only the remaining time; all readers/timers close and accepted work is never resent. Evidence: packages/app/tests/services/a2a-http-client.test.ts and a2a-member-transport.test.ts, with timing-sensitive process cases in a heavy test. (req: R9)
- [x] AC10 — Given real thread handlers and SQLite, repeated context sends retain one conversation but distinct new task IDs, same-task continuation retains the root task, separate contexts remain separate and unknown/mismatched contexts fail explicitly; the Board scopes context to project/target and preserves confirmed context after failed sends. Evidence: apps/server/tests/modules/a2a/threads.test.ts and apps/web/tests/components/global-agent-receipts.test.ts. (req: R10)
- [x] AC11 — Given traversable/unknown/terminal/non-work-item/mismatched/concurrently consumed run submissions, neither the project nor an outside sentinel receives an inline receipt and run rows remain unchanged; a valid worktree-host receipt is checked and persisted only beneath the pinned launch tree. Evidence: apps/server/tests/modules/mcp/tools-workflow.test.ts and packages/app/tests/services/workflow-resume-ops.test.ts using actual dispatch/service/filesystem. (req: R11)
- [x] AC12 — Given the strict validator and real MCP continuation boundary, reject extra nested keys, wrong reason/contract types, invalid or reversed timestamps, malformed path arrays, wrong run/state/executor and receipt+answerText before writing; valid inline and legacy file-based receipts still complete the matching pause. Evidence: packages/app/tests/workflow/receipt.test.ts and apps/server/tests/modules/mcp/tools-workflow.test.ts; the descriptor alone or a mocked continuePaused is insufficient. (req: R12)
- [x] AC13 — Given the existing --perf --modes batch --real-agents selector, actual installed-agent serial/parallel runs emit a reproducible receipt with all raw metrics and provenance; qualification requires overhead <5%, ratio <=0.60, maxWriters>=2, full gates/landing <=1.2, measured finite median input tokens and successful linear landings. Missing evidence/zero denominators/missed real targets are non-PASS/nonzero; fixture measurement remains explicitly unqualified. Evidence: scripts/commands/fleet-e2e-batch-perf.test.ts, its heavy suite, and an explicitly authorized real-agent report with hashes/repeat command. (req: R13) Operator-approved closure: the retained complete missed-target run verifies the negative acceptance case for1555; performance optimization/promise disposition is tracked in1558, with existing thresholds unchanged.
- [x] AC14 — Given review→remediate, same-state retry, equal timestamps and more than three agent stages, inputs select the latest settled predecessor by persisted action order; paused/current/future/malformed artifacts never outrank it, and ambiguous legacy records fail visibly. Evidence: packages/app/tests/workflow/stage-handoff.test.ts plus tests/services/workflow-host-executor.test.ts with actual persisted action rows. (req: R14)
- [x] AC15 — Given real A2aTaskService/InboxService storage, a retriable first-member failure reaches a second member with a distinct stable key; rerun/restart reattaches to that member/receipt, while unknown/contract/input-required outcomes send nothing to another member and retain lane/evidence. Evidence: packages/app/tests/workflow/fleet-dispatch.test.ts with real service storage rather than its existing fake dispatcher. (req: R15)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-08T02:47:12.327Z

#### Closed decisions — ready refinement

- One task versus decomposition: retain the single universal file per Robin's explicit request. All 15 remaining findings are valid; none is dropped, renumbered or claimed fixed by this refinement. Existing F8/F16/F17 remain outside implementation scope except regression checks.
- Health definition: reuse DoctorResult.usable and executorDisabled; authentication is intentionally informational under the installed runner and Spur doctor. No authentication or paid health-probe gate is added.
- Automatic handoff: require an already running authorized GTD consumer and observe real accepted requests. Offline/rest refusal is explicit. Do not start new background infrastructure or silently change project strategy.
- Continuation: keep planning task linkage separate from protocol task/context IDs, and preserve the original task/member through a correlated answer sequence. Context-only messages may create another task within a conversation; they do not resume a paused task by themselves.
- Stage artifacts: progress pauses are not settled handoffs. Preserve the previous settled state record until replacement; correlate new records with existing action IDs, retaining compatible legacy reads and reporting ambiguity rather than guessing.
- KPI compatibility: preserve fixture measurement behavior, including exit 0 after a measured miss. Only complete real-agent evidence can qualify; its missing/missed metrics fail qualification and exit nonzero.
- Metadata: previously unset priority becomes P1 because normal orchestration and the receipt write boundary are defective; previously unset estimate becomes 48 hours for the six checkpoint groups. No scope was dropped, so the title remains accurate and no renaming is needed.
- Authorization: this command authorizes corpus refinement and todo promotion, not implementation or --next. Protected workflow edits and real-agent execution remain explicit execution prerequisites, not unresolved design choices. No new public CLI surface, database migration or dependency is needed.

#### Q&A entry — 2026-12-08T23:24:31.294Z

Operator-approved scope split on2026-12-08. Robin agreed with the owner recommendation (CLI-first execution, optional App Server/warm protocols, no mandatory historical Codex install) and requested: "use the simplest way ... get task1555 done, then file a new task ... all the recommendations ... simplify spur".

Decision: close1555 on the implemented correctness fixes and fail-closed qualification behavior, including the complete actual failed-target negative run. Supersede only the added ready-stage ship prerequisite that a real run must hit every quantitative performance target before1555 can close. R13's qualification thresholds, actual runtime checks and raw failed results remain unchanged. This is an explicit scope adjustment, not a forced-done override or performance PASS.

Follow-up1558 (standalone P1 backlog task, depends on1555) owns every accepted simplification recommendation, current-installed-Codex baseline E2E proof, measured optimization value, the unresolved ratio/overhead misses, and any explicit owner-approved revision/retirement of associated performance promises. No simplification implementation or new toolchain installation occurs in1555. The proposed pinned Codex0.164.0 trial is withdrawn, not pending approval. Normal task verification/lifecycle guards still apply.

### Design

#### Preservation contract and scope

One umbrella implementation task, as explicitly requested by Robin. Keep R1–R15 and their finding IDs stable. Preserve the existing F8/F16/F17 triage fixes and unrelated dirty files. No new public CLI nouns/verbs, new dependency, new transport plane, database migration, authentication gate, or bypass of guards. Additive internal ports and standard task/context fields needed to restore the already-approved G82/G83 behavior are in scope; document them at their current owners. This refinement changes corpus only and does not authorize deployment, installation, paid execution, or protected workflow-file mutations.

The current tree contains uncommitted triage changes and task 1555 itself. There are no `wip` tasks and only the main worktree at audit time. Before implementation, establish a clean baseline containing those changes under the existing branch/commit policy; do not start from HEAD alone and lose them, reset them, or mix another task's changes. No new worktree is requested by this refine command.

#### R11/R12 — Inline receipt boundary first (F12/F13)

Owners: `packages/app/src/workflow/receipt.ts`, `packages/app/src/services/workflow-service.ts`, `workflow-resume-ops.ts`, and `apps/server/src/modules/mcp/tools-workflow.ts`; keep `tools-shared.ts`'s generic validator small. Its current top-level checks do not enforce nested schemas, and current `parseReceipt()` coerces malformed fields, so neither is already a strict validator.

Freeze an additive internal `parseReceiptStrict(raw: unknown): WorkItemReceipt | null` in `receipt.ts`; preserve legacy `parseReceipt()` compatibility outside the inline path. Strict parsing accepts only the declared receipt keys, nonempty run/state IDs satisfying the existing single-segment rule, declared executor/outcome values, valid ISO timestamps (finishedAt may be null only for a non-done outcome), arrays of nonempty string paths, optional reason as string/null, and optional contract as nonempty string. Absent reason normalizes to null. A done receipt requires finishedAt >= startedAt. Never silently drop malformed files or unknown fields.

Extend the existing application continuation entry with optional `ContinuePausedOptions.receipt?: WorkItemReceipt`; MCP passes the validated object instead of first writing `inline-receipt.json`. `receipt` and `answerText` together are invalid. `WorkflowResumeOps` locates the existing resumable row, honors its pinned launch workdir, checks that this is an actual host work-item pause (not an operator input gate), and applies `validateWorkItemReceipt` before any receipt file, metadata, or resume-claim mutation. Require matching runId/state and executor `host`; check declared artifacts/sections in the recorded launch tree, not blindly in ctx.cwd. Recheck at the resume claim to handle competing continuations. Existing interrupted-run support remains valid only when it retains a matching resumable host work item.

Persist through existing `writeReceipt`/`receiptPath` after validation/claim; these helpers reject traversable IDs. Confine referenced artifact paths to the recorded launch workspace, including symlink escapes; do not introduce a new permission to overwrite arbitrary paths. Unknown, terminal, malformed, mismatched, non-work-item, or losing concurrent submissions produce no receipt write or state mutation. Keep the JSON descriptor synchronized with the canonical validator; no recursive schema engine is required.

Regression layer: real MCP dispatch + WorkflowAppService + in-memory DB + temporary launch workspace in `apps/server/tests/modules/mcp/tools-workflow.test.ts` and `packages/app/tests/services/workflow-resume-ops.test.ts`; retain `packages/app/tests/workflow/receipt.test.ts`. Observe filesystem state and run rows before/after every refused submission, and round-trip one valid receipt through actual continuation.

#### R1 — Pin adopted warm sessions for the active turn (F1)

Owners: `warm-session-pool.ts`, `warm-turn-dispatch.ts`, `agent-loop-service.ts`, and CLI loop composition. Preserve lazy opening, policy/owner fencing, fresh reviewer isolation, one active turn per worker, and existing cold fallback rules.

Freeze `WarmSessionPool.leaseExisting(key): WarmSessionLease<Session> | null`, which increments inFlight on an adopted session and has an idempotent release bound to that exact entry. Add optional `WarmTurnSessionHolder.leaseTurnSession?(): { release(): void } | undefined`; the pool-backed holder implements it, while MemberSession remains compatible. Dispatcher acquires after open/adoption and before startTurn, and releases in finally after outcome/fencing handling for success, failure, cancellation, thrown start/outcome, and unknown outcome. Failed opens acquire nothing. Release updates lastUsedAt to settlement time, not turn-start time, and cannot decrement a replacement entry. Do not hold a lease merely while reading session/binding. Sweeps never interrupt inFlight > 0; explicit owner/policy shutdown still closes sessions intentionally.

Regression: compose the actual dispatcher with warmPoolHolder and a controllable session/clock in `packages/app/tests/services/warm-turn-dispatch.test.ts` / `warm-session-pool.test.ts`, then the real loop composition in `agent-loop-service.test.ts` and `apps/cli/tests/commands/agent/loop-member-session.test.ts`. Start a pending turn, sweep beyond TTL, settle it, and verify a full post-release idle TTL before one close.

#### R2/R3 — One effective roster and real liveness evidence (F2/F3)

Owner: `FleetService` and every production constructor, including `services/workflow-engine-factory.ts`, CLI agent shared/status/start composition, server context and serve bootstrap. Add private `effectiveMembers(projectPath, declaration)` and use its result in resolve, memberAddresses, specs, and any launch/parallel-admission projection that currently rereads declaration.members. Keep explicit declarations unchanged, including disabled-member index preservation and address-only reads that must not resolve a broken explicit executor. Synthesize only for empty members + autoSynthesizeFromDoctor. Do not rewrite config or materialize agent files.

Reuse existing doctor cache helpers (`executorFingerprint`, `readFreshDoctorCache`, TTL 60 s) and DoctorRunner in a shared app helper `healthyFleetExecutors(config, fs, deps?)`. FleetService uses this real provider by default when its healthyExecutors override is absent; keep the override for deterministic boundary tests. This reaches all constructor paths without duplicating provider injection at every call site. On cache miss, run bounded non-model install/version detection with model-stripped enabled executors and probeAuth:false; apply existing usable/disabled semantics, map executor profile names correctly, and preserve configuration order. No model call, credential probe, or new auth readiness policy. Missing/error/unknown liveness excludes a synthesized candidate and produces an actionable diagnostic; never fall back to all enabled executors. Coalesce concurrent refreshes within one service lifetime, honor config-fingerprint changes, and expire/retry failed observations rather than caching them forever.

Preserve synthesis ID/role allocation already implemented (executor name IDs; first coder, remaining reviewers); do not invent a new role election policy. Use one effective roster snapshot within a projection to avoid health refresh changing IDs midway. Nonlocal declarations continue their existing remote resolution.

Regression: real FleetService with injected doctor boundary only in `packages/app/tests/services/fleet-service.test.ts`; assert resolved IDs, specs, addresses and card discovery agree. Exercise production CLI/server composition through `apps/cli/tests/commands/agent/doctor.test.ts`, `apps/server/tests/context.test.ts` / `serve.test.ts`. Cover fresh/expired/wrong-fingerprint cache, missing CLI, unusable version, disabled profile, absent declaration, explicit roster, and doctor failure. Authentication unknown must not independently exclude a usable executor.

#### R4 — Guarded feature completion with restart recovery (F4)

Use existing FeatureService.syncFeature(featureId, { receiptRunPort }) as the lifecycle owner; it already enters verifying, runs verification through the lifecycle, and re-derives receipt-gated done. CLI composition reuses feature/shared.ts makeService + makeReceiptRunPort; server composition uses its existing feature service and createFeatureReceiptRunPort. Bind real dispatch-capable StrategyRuntime constructors; read-only health projections may remain without dispatch/completion.

Refresh task state after landing. Do not exempt landing.unlanded[0] from the all-terminal condition using a pre-merge snapshot. Require every linked non-cancelled task done and every successful lane attempt that must land accounted for by existing integration events; pending/conflicted/active lanes prevent completion. Keep the existing integrated marker as the authoritative landing fact.

Move lifecycle reconciliation outside the one-shot land callback so a crash/throw after `fleet.task.integrated` does not permanently skip completion. Each tick/restart can derive eligible feature IDs from existing task/landing evidence and retry unfinished lifecycle sync. Do not add a second queue/table or replay the landed task. FeatureService's existing status/receipt/fingerprint suppression prevents repeated verification for unchanged failure; never force-confirm/reopen a done feature automatically. Verification failure leaves verifying/rework evidence and an actionable warning. Release integration claims and preserve lane evidence on every path.

Regression: real temporary Git lanes + integration queue/runtime + guarded feature service in `fleet-integration-queue.test.ts`, `strategy-runtime.test.ts`, and `feature-service.test.ts`. Cover last landing, multiple queued features, nonterminal siblings, stale pre-merge status, failed verification, duplicate tick, and crash after marker/before sync followed by restart.

#### R5/R14 — Truthful settled handoffs and predecessor order (F5/F15)

Owners: workflow/stage-handoff.ts, actions/agent-run.ts, fleet-work-item.ts, workflow-resume-ops.ts and services/workflow-engine-factory.ts. Keep schema ID `spur.stage-handoff/v1` and existing state alias paths. Add optional actionId correlation to the internal schema; old v1 records remain readable. Remove the host dispatch-time paused record as a predecessor candidate: a work-item pause is progress, not settled completion. The previous settled record must survive until the new attempt actually settles.

A shared settlement helper writes the latest settled record per state for subprocess/fleet execution and after a host receipt is accepted. Correlate host settlement with the paused agent.run action in existing ActionRunDao rows; do not manufacture an action ID or accept an unrelated run/state. Use validated receipt/artifact/result evidence for files, actual review Verdict when present, and a real pending operator question for openQuestions; missing information stays absent/empty with an honest summary, never an invented PASS. INPUT_REQUIRED is written as input-required, not failed/done. An inability to persist a required handoff must be visible to the downstream stage; never silently fall back to an older attempt.

Before any executor dispatch, assemble declared inputs + valid settled handoffs once and deduplicate by path. Host work items receive inputs, fleet execution envelopes/prompts carry them to the receiver, and subprocess briefs carry the same paths/content references. Remote recipients cannot read a sender-local path: include the validated bounded handoff payload with the remote brief, preserving identity and redaction. Do not rerun the predecessor to reconstruct its result.

Order candidates by recorded execution order, not filename. Match optional actionId to ActionRunDao.actionRowsByRunId; make its existing ordering deterministic for equal created_at via SQLite row insertion order. Prefer the latest settled action preceding the current action, including a prior attempt of the same state. Exclude current action, uncorrelated future records, paused progress, and malformed artifacts; then take at most three. Legacy records without actionId use validated at timestamp only when unambiguous, otherwise report missing predecessor instead of guessing. No new persisted counter/ledger is needed.

Regression: `packages/app/tests/services/workflow-host-executor.test.ts`, `workflow-resume-ops.test.ts`, `tests/workflow/agent-run-fleet.test.ts`, `stage-handoff.test.ts`, and `tests/workflow/actions/agent-run-receipt.test.ts`. Use the real engine/receipt flow, not only write/read helper tests. Cover host receipt acceptance, fleet/subprocess delivery, remote payload readability, review→remediate retries, same-state retry, equal timestamps, >3 states, malformed records and failed writes.

#### R6/R7/R10 — Separate conversation, protocol task and corpus identities (F6/F7/F11)

Protocol constraint: A2A v1.0 §3.4 permits context-only messages to create another task in the conversation; an input-required answer refers to the existing task and matching context. Source: https://a2a-protocol.org/v1.0.0/specification/#343-multi-turn-conversation-patterns . Keep file-corpus A2aSendOptions.taskId as its existing planning linkage; never overload it with a conversation ID.

Extend A2aSendMessage with optional protocol taskId/contextId. Native client send supports both and forwards them; the server validates and forwards both into A2aTaskService. That service owns continuation admission and projection. A fresh context-only send creates a new protocol task, preserving context as inbox threadId. A same-task answer validates member ownership, input-required state and context before enqueueing one keyed continuation request; reuse existing inbox threadId/inReplyTo columns and CoordinationRunDao lineage, with no DB migration. Keep the original protocol task ID as the public root; get/history/artifact/status projection follows its latest admitted continuation while retaining earlier evidence. Unrelated tasks in the same conversation must not be merged. Unknown/mismatched/terminal/wrong-member task references fail before a write. Extend InboxSendInput only with optional threadId/inReplyTo and include these identities in request-key conflict comparisons; do not use a conversational reply kind that the worker will not drain.

Local task projection currently derives only working/completed/failed from run rows; it cannot expose input-required, and awaitOutcome waits only for terminal states. Add correlated pending-question projection using the existing input-required artifact in the selected run directory; return this interrupted state promptly without cancelling, settling failed, releasing a writing lane for another task, or waiting until timeout. Local continuation stays on A2aTaskService/in-process dispatch; it must not call withCardRef on a local member.

For task-pipeline, return input-required as non-error escalation (`ok:true`, data.outcome=input-required, data.escalated=true) so question guards run; do not record a done work-item receipt or execute completion/postcondition consumers for that interrupted result. Set string run var `__a2aResumeState` to implement/remediate/review. Extend those existing YAML stage edges to escalate on the question and route an answered escalate back to the recorded origin (fixed guarded edges, not a new engine or guessed cursor). Preserve existing ordinary implement escalation when the var is absent. Keep maxEscalations and empty-answer cancellation behavior. These workflow-file edits require explicit execution authorization before mutation; this refine performs none.

Persist pending handles under the existing run-scoped input-required.json, extended with workflowRunId/state/memberId and answer sequence. Validate all identities on re-entry; the wbs-scoped legacy mirror alone is insufficient. Dispatch the answer to the pinned original member, regardless of role ordering changes. Use durable per-question answer message IDs: retrying the same answer replays, a second question uses a new sequence. Clear only the matching handle/question after terminal settlement, retain it on another input-required or uncertain send, and prevent a stale __hitlInput from answering the next question. Do not replay an initial prompt while input remains pending.

Board GlobalAgentBar and InboxView retain the returned threadId for subsequent requests, scoped by project + resolved target member; changing project/target or explicitly starting another conversation resets it. Preserve draft/retry request keys; failed sends cannot overwrite the last confirmed context. Accept a known context only for its intended participants; reject unknown supplied contexts explicitly rather than silently creating another context. Legacy messages continue to read with their existing root IDs. Keep existing public endpoints and output DTOs; context fields already exist on the A2A send input.

Regression: real A2aTaskService + InboxService + SQLite; HTTP client/server round trip in `apps/server/tests/modules/a2a/routes.test.ts` and `threads.test.ts`; actual engine escalation in `packages/app/tests/workflow/agent-run-fleet.test.ts` / `tests/services/workflow-resume-ops.test.ts`; browser-component integration in `apps/web/tests/components/global-agent-receipts.test.ts`. Exercise two questions, duplicate answers, restart, mismatches, terminal refusal, context-only next task, two separate contexts, local member resume without HTTP and one remote member via real loopback HTTP. Do not mock away the service that assigns IDs or changes state.

#### R9 — One bounded network budget and poll fallback (F10)

Extend native client request/card/send/get/cancel with an optional AbortSignal and thread it through token-command execution, fetch and body reads; keep optional parameters backward-compatible for doctor/read callers. Compute one absolute dispatch deadline before preflight/send; use its remaining budget for subscription and every poll. After a send may have been accepted, budget exhaustion is outcome-unknown, never safe-to-resend. Apply the same policy to resumeInput.

Use a separate cancellable subscription budget of min(5 seconds, remaining dispatch budget). On silent/error/closed SSE before final state, abort/cancel its reader and continue polling within the original remaining budget; do not resubscribe in a loop or await generator.return while an unbounded next() is still pending. Abort the pending next/read itself. At global expiry, close readers/timers once and return existing uncertainty metadata. Native fetches and token helpers cannot outlive that bound. SSE status is observational and never licenses replay.

Regression: real Bun loopback HTTP/SSE server in `packages/app/tests/services/a2a-http-client.test.ts` and `a2a-member-transport.test.ts`. Serve no first event, one event then silence, malformed event, normal close, hanging response body and cancellation during auth; record elapsed time, polling fallback and released connections. Use generous deterministic tolerances; put genuinely timing-sensitive process cases in the existing heavy lane.

#### R15 — Failover identity without duplicate execution (F18)

Keep logical stage identity `${runId}/${state}` and the durable parentRunId, including the F8 fix. Preserve the existing first-candidate key for compatibility. Subsequent candidates use `${runId}/${state}/failover/${member.instanceId}` as their member-scoped message/request key; keep selection order stable and explicit-member dispatch pinned. A same-member resend reattaches to its existing request, not another attempt. Do not alter StrategyRuntime's independent `fleet:task:<wbs>:<attempt>` vocabulary.

Advance to another candidate only after definite not-started or a classified retriable terminal executor failure; input-required, contract-violation, unclassified failure, cancellation and outcome-unknown do not fail over. A replay of the workflow after a prior failover must find/reuse the already selected durable member request before attempting the first member again. Persist the selected member/key in existing stage routing evidence so resume is identity-pinned. Unknown or partially accepted sends retain the lane and evidence; never convert a request-key conflict into permission to rerun.

Regression: `packages/app/tests/workflow/fleet-dispatch.test.ts` using actual A2aTaskService/InboxService and in-memory DB, plus the native remote loopback peer where needed. Reproduce first-member quota failure → second-member execution, repeat invocation/restart → same receipt, and zero extra sends for uncertainty/input-required/contract violation. The preexisting fake-dispatcher test is insufficient by itself.

#### R8 — Automatic handoff must observe actual dispatch (F9)

Freeze one internal workflow action `handoff.dispatch`, implemented as HandoffDispatchActionRunner in `packages/app/src/workflow/actions/handoff-dispatch.ts` and registered in workflow/builtins.ts / WorkflowEngineFactory. This is engine glue under existing public workflow/feature surfaces, not a new CLI verb or second dispatch engine. Its single option is handoffFile, resolved beneath the run's launch workspace; parseSpurHandoff validates the input. Replace only idea-pipeline's tag-only handoff-dispatch action when protected-file authorization is available.

Chosen behavior: use an already running authorized GTD consumer; do not start a daemon, mutate fleet strategy/config, impersonate an orchestrator claim, or silently fall back to sequential execution. Require enabled fleet, lane capacity, healthy bound-online orchestrator and declared gtd strategy before tagging. Resolve exactly the artifact's ready task IDs, recheck readiness and dependencies, and tag through TaskService. Manual/no confirmation never dispatches; mixed/unready artifacts retain their refinement recommendation and do not auto-authorize partial work.

Wait boundedly (30 s or the remaining action budget, whichever is smaller) for the existing keyed requests for the frozen ready set to appear through A2aTaskService/coordination reads. A successful action reports actual accepted request/task IDs; tags alone are not dispatch evidence. Rest/offline/missing-member/writer-cap or expired admission reports an actionable non-dispatched failure, preserving already accepted IDs and never clearing/replaying them. Ready tags are durable authorization: do not roll them back blindly after an uncertain admission. Re-entry recognizes prior accepted requests and does not dispatch twice.

Regression: new `packages/app/tests/workflow/handoff-dispatch.test.ts` with real TaskService/readiness, typed artifact, real strategy tick/SQLite/lane fixture, and workflow registration. Confirm manual, denied confirm, auto, confirmed yes, unready/mixed, offline/rest, failed prerequisite, partial dispatch, duplicate replay and lost consumer. Assert accepted requests and actual lane execution for the success case, not tags alone.

#### R13 — Real KPI qualification, distinct from fixture measurement (F14)

Owners: scripts/commands/fleet-e2e.ts, fleet-e2e-batch-perf.ts, their normal/heavy tests, existing real-agent scaffold and history analysis. Existing `--perf --modes batch --real-agents` is the selector: forward realAgents, selected agents, and trials into runBatchPerf; no new public CLI flag. Preserve the existing fixture-only measurement behavior when the flag is absent. Its documented exit-0-on-measured-miss is not itself an implementation defect; it must simply never qualify a real-agent release.

Extend benchmark receipts additively with lane (`deterministic-fixture` or `real-agent`) and qualificationPass (boolean for measured real runs, null for fixture/unmeasured). Real qualification uses an identical frozen task/dependency/workload/settings digest for serial and maxWriters>=2 runs, actual installed-agent turns, real task gates and lane landings. Record executable/model/settings provenance, run/task IDs, raw non-secret measurements, repeat command and output hashes. Reuse existing real-agent scaffold; no synthetic sleep lane can be labeled real.

Measure Spur orchestration share from monotonic total batch time minus the UNION of accepted native-agent work intervals, clipped to the batch. The frozen interval boundary is the native TurnOutcome acceptedAt through terminalAt, correlated to the real task/attempt; label it as accepted agent execution, not provider-only model latency. Never subtract summed parallel durations or assume process startup/readiness is agent work. If these interval observations are unavailable, overhead is unmeasured and real qualification is false. Count actual full-gate executions, excluding reused PASS receipts; divide by landed tasks. Obtain per-task input-token measurements from correlated real histories, preserving missing data, and calculate median from the full measured task set.

For real qualification require complete positive denominators, maxWriters>=2, overhead <0.05, parallel/serial <=0.60, gates/landed <=1.2, measured finite median input tokens, successful tasks, and valid linear landings. Missing metrics, invalid intervals, zero landings or any missed target set qualificationPass=false and exit nonzero; top-level real pass agrees. Fixture receipts may retain measurement/ratio pass and exit semantics but have qualificationPass=null. No fabricated zero, waiver, widened assertion or platform-independent performance promise.

Regression: before production changes extend `scripts/commands/fleet-e2e-batch-perf.test.ts` with overlapping intervals, unavailable model intervals, missing tokens, empty task sets, all threshold boundaries, and contradictory KPI/pass inputs. Extend `.heavy.test.ts` for actual orchestration fixture/provenance, plus an explicitly authorized real-agent qualification receipt under docs/reports. The real run is a separate acceptance lane; deterministic green is never substituted for it. Operator-approved scope split (2026-12-08): the extra ready-stage requirement to achieve a passing performance result before closing1555 is superseded.1555 closes on complete real measurement plus correct non-PASS/nonzero handling of missed targets, with all original guard thresholds unchanged. Retain the failed real receipt; actual performance optimization, optional-native-protocol simplification and any explicit revision/retirement of the performance promise belong to follow-up1558. Task verification PASS is not benchmark qualification PASS.

#### Execution budget and final evidence

Estimate 48 engineering hours across six checkpoints: receipt boundary 6h; warm sessions/deadlines 6h; roster/health 4h; task/context/input/failover 12h; stage/lifecycle/chaining 10h; KPI qualification 10h. This is one task per operator request, not permission for an unbounded run. At each checkpoint preserve code/evidence, run focused regressions, and stop dependent work on a failed gate or absent required authorization. Preserve request IDs, worktrees and unknown outcomes across continuation.

Use one repeatable final E2E receipt `docs/reports/1555-runtime-e2e-receipt.json` containing a row for every R/AC, command, source/tree digest, fixture-vs-real provenance, measured outcomes, raw artifact paths/hashes and limitations; redact secrets before writing. Generate the artifact from the actual integration runs, not from assertions that helpers exist. Keep the original findings report as history and update dispositions only with demonstrated results. Synchronize the existing A2A/unified orchestration design satellites, architecture and relevant plugin skill/command Markdown as behavior changes. Do not put execution receipts in ADRs or the constitution.

Before the final gate, freeze all tracked/untracked project inputs; write transient logs/results only under ignored `.spur/run/1555-*` during it. The prior triage's stale-tree certification failure is not a reason to bypass this rule. Run the project-required gate/feature verification once on the final tree; if CLI source changed, perform the required CLI link/bundle step as instructed by AGENTS.md. No PASS/done without all acceptance lanes and a real harness verdict.

### Plan

- [x] Step 0: preserve and baseline the existing authorized triage diff before production edits; recheck task/G83 status, installed 0.9.1 library APIs, available executors and concurrent wip/worktree state. Obtain any missing explicit protected-workflow or real-agent execution authorization before those dependent operations. Preserve the original umbrella correctness scope; the operator later authorized future simplification and performance work in follow-up1558 without changing1555's feature ownership.
- [x] Checkpoint A (R11/R12, 6h): enumerate no-write failure cases and reproduce them through actual MCP/service/filesystem; add strict canonical parsing, inline object continuation and launch-workdir validation before any mutation. Verify one valid round trip and legacy file compatibility. Save the checkpoint evidence.
- [x] Checkpoint B (R1/R9, 6h): first reproduce sweep-during-active-turn and silent SSE/hanging HTTP behavior; implement entry-bound leases and shared deadline/cancellation propagation; verify all settlement/fallback paths and resource cleanup.
- [x] Checkpoint C (R2/R3, 4h): first reproduce resolution/spec/address disagreement and absent health composition; implement one effective roster and shared bounded doctor liveness provider across production constructors; check cache invalidation, config refresh, explicit roster and auth-informational compatibility.
- [x] Checkpoint D (R6/R7/R10/R15, 12h): add actual-service/SQLite/HTTP reproductions for interrupted projection, same-task/context continuation and failover-key conflicts. Implement separate protocol/corpus identities, keyed answer sequence, local in-process resume, Board context ownership and stable selected-member failover. Verify two questions, restart, duplicates, mismatch refusal and unknown-outcome retention before adding the YAML escalation edges under explicit authorization.
- [x] Checkpoint E1 (R5/R14, 4h): reproduce host paused-artifact persistence and reversed predecessor order using the real engine/action rows; implement common settled handoffs, deterministic attempt ordering and payload delivery on every executor, including remote-readable inputs. Verify failed/missing artifact handling and retries.
- [x] Checkpoint E2 (R4/R8, 6h): bind guarded feature sync with receipt ports and restart reconciliation after integration markers; implement/register handoff.dispatch and its authorized-live-consumer admission/wait contract. Verify actual accepted requests/lane execution, offline/manual refusals, partial/replayed dispatch and final-feature PASS/FAIL behavior.
- [x] Checkpoint F (R13, 10h): before production changes add interval-union/provenance/missing-metric qualification regressions. Connect the existing real-agent flag/scaffold to batch measurement, preserve fixture-only exit semantics, gather raw correlated model/gate/token intervals and generate repeatable qualification receipts. Record missed targets or unavailable evidence as failed benchmark qualification, never waive their thresholds. Verify actual failed-target handling and retain the report; follow-up1558 owns optimization/promise disposition under the approved split.
- [x] Recheck the already fixed F8 parentRunId, F16 Board API and F17 Markdown paths; synchronize the actual as-built schema/ports/workflow/benchmark contracts and relevant agent skill/command Markdown. Preserve original review history and update dispositions only from actual evidence.
- [x] Generate docs/reports/1555-runtime-e2e-receipt.json from the actual test executions, with one row for every R/AC and hashes/commands/provenance/limitations. Retain partial receipts and a handoff after a failed checkpoint; resume using the saved identities, never by replaying unknown work.
- [x] Freeze all project inputs before the final project gate. Run required lint/typecheck, focused integration suites, applicable heavy proofs, CLI link/bundle if CLI changed, and the project/feature gates required by AGENTS.md. Keep transient logs in ignored .spur/run. Record real verification PASS through the harness and only then complete 1555/G83; verify R13 measurement/qualification correctness using the complete real failed-target receipt; preserve the failed benchmark status and transfer performance work to1558 under the recorded operator decision.

### Solution

The accepted worker implementations are consolidated in the main working tree. The three detached worker snapshots have no separate commits or missing implementation; patches, untracked files and dispositions are preserved under `.spur/run/1555-build/consolidation-archive/` and `worktree-consolidation.json`. The relocated continuation test is byte-identical to its canonical services test. All further work uses main.

- R1: warm sessions hold entry-bound turn leases through settlement/cancellation and release them on every outcome.
- R2: fleet resolution, launch specifications and addresses use the same effective roster.
- R3: production CLI/server composition binds doctor synthesis, unknown-auth admission, shared health evidence and visible probe failures.
- R4: production integration uses receipt-gated feature completion and generation markers, preserves explicitly configured full gate commands and supplies the canonical command when unconfigured, and defers shared feature synchronization to serialized landing. Recurring scheduling preserves an in-flight lane; explicit startup resume retains crash reconciliation.
- R5: native host settlement is recorded before downstream actions, preserving immutable action handoffs.
- R6: local members execute durable nested workflows in their writing lane, retain task/context through repeated questions, and return captured output/artifacts after restart. A missing keyed write lane refuses invocation instead of falling back to the project root.
- R7: direct/proxy HTTP continuation preserves local and remote identities, pins answer rounds, and reattaches repeated answers after lost terminal responses without replaying accepted work.
- R8: the registered handoff action uses real task readiness, the GTD consumer, Inbox and lane execution.
- R9: remaining deadlines cover token helpers, refresh retries, silent SSE and stalled bodies; cancellation reaches the helper.
- R10: the Board reuses only scoped confirmed contexts and isolates late responses, reset state and duplicate sends.
- R11: host resume uses an atomic owner/action cursor and the initial eligibility snapshot; losing submissions write nothing. Physical confinement, cancellation and external settlement retain the winning lane lease and action evidence.
- R12: inline MCP receipts reject malformed data before writes; valid inline and legacy file receipts remain supported. The CLI/reference contract now gives the complete host JSON receipt shape and continuation semantics.
- R13: real batch mode runs installed qualified agents, checked result artifacts, exact token/session joins, native interval unions, full gate receipts and linear landings. Qualification requires every original target. Real native runs exposed and verified the gate, feature ownership, telemetry retention and lane safety repairs. A complete qualifying serial/parallel run is still UNMET: Claude Code 2.1.308 now reports an exhausted session quota, resetting at 1:10 p.m. Los Angeles time. All live retries are stopped; no fixture or waiver substitutes for this acceptance.
- R14: handoffs follow persisted native action order, including equal timestamps and same-state retries; missing evidence is explicit.
- R15: native HTTP/SQLite failover preserves the selected route after restart and never replays unknown accepted outcomes.

Current focused lane/strategy/loop suite: 83 PASS / 267 assertions. Benchmark regressions: 46 PASS / 171 assertions. Host event retention/catalog suite: 61 PASS / 2756 assertions. CLI continuation production suite: 2 PASS / 23 assertions. Current build:all/bundle, full typecheck, Cloudflare test, plugin-install smoke, Biome, diff checks and affected skill validations pass. Final whole-tree gate results belong to Testing/Review and the canonical verdict, not these focused counts.

Detailed traceability and source/log hashes: `docs/reports/1555-verification.md` and `docs/reports/1555-runtime-e2e-receipt.json`. Actual live diagnostics, including the quota message and reproducible lane/feature conflicts, are retained under `.spur/run/1555-build/`. No root commit, staging, push, release or snapshot deletion has been performed. Task 1555 must remain testing until R13 has a qualifying receipt and the final harness gates pass.

Final-local verification caught and corrected an explicit qualityGateCmd compatibility regression in the default fallback. Existing CLI assertions are unchanged: all 7 production cases / 95 assertions pass, alongside 46 strategy cases / 158 assertions. Project checks use the repository-pinned Biome 2.5.15; earlier global-formatter differences were corrected without changing assertions.

Broader integration checks preserved the original first-tick restart/orphan contracts: startup reconciliation is shared once per project/runtime rather than requiring callers to explicitly resume first. The unchanged fleet lane E2Es and the new enqueue race checks pass together (58 tests / 203 assertions). The MCP test fixture now awaits actual asynchronous upstream shutdown and cleans failed cases; actor forwarding assertions were strengthened. No production MCP parser or timeout was changed.

Final local gate found intermittent stdio MCP input loss (zero upstream requests with clean EOF). Failure-first eager-input regression reproduced the reader failure. The bridge now consumes UTF-8 stdin lazily, including split characters, CRLF and an unterminated final request, while forwarding before EOF. Focused bridge/gateway/real CLI interop: 31 PASS, 0 FAIL, 106 assertions (`.spur/run/1555-build/mcp-input-green.log`). Build all and Cloudflare checks PASS. Final whole-tree gate follows; R13 remains UNMET because the real Claude session quota is exhausted.

Consolidation is complete: all accepted detached worktree changes are integrated into main; zero unique implementation remains. Snapshot archives retained; no worker is active. Final regular suite14157 PASS/0 FAIL; coverage and49pre/3post rules PASS. Generated MCP help inventory refreshed; reference, dependency, script, promotion, budget, importer, repo-wide64, build:all, CF and plugin checks PASS. Heavy run175 PASS/2 FAIL/1 SKIP. Daemon chain missed90s only in4x phase; existing serial classification now preserves both original scenarios, focused2 PASS/19 assertions with failure artifact capture. Native Dsh remained open beyond test budget and owned subprocess was terminated; no external SDK patch. R13 native Claude quota remains exhausted. Full final feature/heavy PASS remains unavailable; no shippable claim or commit.

#### Resumed task 1555 — Dsh native shutdown diagnosis

The committed baseline is 768fa640be87a5fc06b82154b200b4264b574747 and main began clean. No source, SDK, dependency, host profile or global installation has been changed during this diagnosis.

Root cause is outside Spur's workflow engine: Dsh's skill-filesystem plugin disposes its Chokidar native watchers and macOS libuv waits in `uv__fsevents_close → uv_sem_wait → semaphore_wait_trap`. A Node-only reproduction, with no Dsh or model, has the same stall for the 447 watchers on this host; both existing Node 26.14.0/libuv 1.53.0 and Node 24.21.0/libuv 1.52.1 reproduce it. A single native watcher closes normally. A debugger records Dsh's `ready` result before the close stack. Owned blocked diagnostic processes were terminated and their failure evidence retained.

Use Chokidar's existing polling backend for this host's native integration checks: `CHOKIDAR_USEPOLLING=1`. It keeps skill watching enabled, changes no permissions or assertions, and writes no host profile. The same 447-watcher Node-only reproduction closes in 1 ms. The original real-host E2E then passes: `CHOKIDAR_USEPOLLING=1 /Users/robin/.proto/tools/bun/1.4.3/bun test tests/workflow/dsh-executor-e2e.heavy.test.ts` from apps/cli: 1 PASS, 0 FAIL, 13 assertions, 18.67 s. This is a verified host-runtime configuration, not an upstream libuv source fix; native FSEvents remains affected on this machine.

Ignored artifact origin: Spur `.spur/run/1555-resume/dsh-inspect-result.json` line 1 records the debugger stack and watcher counts; `chokidar-native.sample` lines 54–67 records the native wait; `chokidar-close.log` line 1 and `chokidar-close-node24.log` line 1 retain the native-mode stalls; `chokidar-close-polling.log` lines 1–2 records the polling close; `dsh-e2e-polling.log` lines 1–10 records the real integration PASS. Reproduction scripts and stopped-process evidence are alongside them.

R13/AC13 is still UNMET: the saved Claude quota reports a 13:10 America/Los_Angeles reset. Installed Codex 0.174.0 is not the SDK 0.9.1-qualified0.164.0. Registry version/integrity for the isolated 0.164.0 alternative are verified; installation and benchmark approval was requested asynchronously and remains pending. Existing Claude qualification remains available after quota reset. No fixture measurement, version spoof, gate waiver or performance-target change is permitted.

#### Resumed R13 acceptance fixes

Gate-count evidence now comes from append-only actual full-builder executions, including failed attempts; final landing receipts remain separate acceptance evidence. Started/finished records retain one execution ID, canonical command, workspace, timestamps and actual exit code. Missing or unfinished audit data cannot qualify. The transparent source CLI launcher preserves global flags and unrelated commands. Its failure-first real-CLI regression originally dropped a `--no-logo` check (expected 4 records, observed 2); the corrected serial-heavy E2E passes with 23 assertions and writes `.spur/run/e2e/1555-full-gate-audit.json` lines 1–end. The original scratch lifecycle/permission assertions were moved into the existing serial heavy file with the same 20 s deadline, not skipped or relaxed.

Batch elapsed time now uses `performance.now()` while UTC timestamps retain native-event correlation. A physically impossible accepted interval longer than the measured batch produces an unmeasured overhead, never a fabricated 0. Failure-first case previously qualified that input; current normal benchmark suites pass 49 tests / 195 assertions (`.spur/run/1555-resume/audit-clock-green.log` lines 1–end). No KPI target or fixture/real qualification distinction changed.

The warm native session ID now reaches the existing RunSessionObserver directly, and a late explicit identity releases any prior observation registration. The corrected-correlation regression proves the old path persisted `unresolved` despite a known SDK ID; a second red proves that switching to supplied identity left one registry entry. Both success and outcome-unknown now persist exact supplied bindings, spawn no fallback, and leave no active observation. Actual app/observer/warm-dispatch suite: 47 PASS/0 FAIL/161 assertions in `.spur/run/1555-resume/warm-history-final-green.log`. Red artifacts: `warm-history-correlation-red.log` and `warm-history-release-red.log`, each retained under the same artifact directory.

Dsh host-runtime rehearsal using the supported polling watcher backend finished 177 PASS/0 FAIL/1 existing skip (`.spur/run/1555-resume/heavy-polling.log`), including the unchanged real Dsh skill/executor flow. This rehearsal predates the final warm-history and benchmark-audit changes; final feature verification must cover the final tree. Polling is scoped to the command environment; no host configuration, installed SDK or global toolchain was modified.

Fresh qualified Claude readiness at 2026-12-08T20:21:26Z confirms quota exhaustion and a 13:10 America/Los_Angeles reset (`.spur/run/1555-resume/claude-readiness.json` lines 1–end). R13 actual serial/parallel qualification remains UNMET. An optional isolated Codex 0.164.0 installation is awaiting explicit approval; absent that approval, retain the already authorized existing Claude path after quota availability. Main remains the sole source worktree; no commits, pushes or releases performed.

#### Resumed verification corrections — final settlement and real-run evidence

The full task check passed before the last benchmark-only provenance changes and final settlement correction: 14,162 tests, coverage certification, 49 pre-check and 3 post-check rules (`.spur/run/1555-resume/spur-check-current.log`). This is an intermediate whole-tree receipt; final feature verification must cover the final tree.

Failure-first provenance regressions reproduced false qualification with missing source, executable, output or model provenance and differing serial/parallel models. These observations now remain non-PASS while retaining raw metrics. Explicitly unavailable provider/reasoning fields remain null. The same observed model is required across both task sets. Evidence: `provenance-red.log` and `provenance-green.log` under `.spur/run/1555-resume/`.

A second warm-history regression proved that eagerly supplying a failed warm attempt's session could misattribute a later cold escalation. Native session binding now occurs at final settlement, using the attempt whose result actually stands; a cold replacement retains filesystem observation. The corrected real in-memory DAO/observer/dispatch suite passes 59 tests and 217 assertions. Evidence: `.spur/run/1555-resume/warm-escalation-red.log` and `warm-escalation-green.log`.

Reused PASS gate receipts remain valid landing evidence. The independent actual-execution audit counts the original full gate once and does not count reuse as an execution. The former filter incorrectly rejected a legitimate reused landing; failure-first regression `reused-landing-red.log` proves that defect and `reused-landing-green.log` records the fix. The live R13 qualification remains pending; fixture regressions do not satisfy it.

#### Native qualification first attempt — failure retained, two local repairs

The Claude quota reset was confirmed by a successful actual readiness call at 2026-12-08T21:10:35Z. The live batch then landed task 0001 with an exact supplied native session binding and exactly one successful actual full gate (`.spur/run/1555-resume/native-first-landing-current.json`). This validates the warm-history and execution-audit wiring in production; it is not the required full serial/parallel qualification.

The batch failed when integration removed the completed lane while a concurrent benchmark completion check was using that cwd. The original non-PASS report is preserved as `.spur/run/1555-resume/native-batch-first-fail.json` (SHA-256 98f57e2c8effd84c44fac4ed1c379696f036116f3cd4b90d6e580dcba195f526); its source-freeze manifest records the measured runtime. The runner's completion predicate and commit now execute within one liveness boundary: a disposed lane retries through the base on the next poll, while a live check failure remains fatal. Failure-first regression logs are `lane-disposal-red.log` and `lane-disposal-green.log` (58 PASS / 278 assertions).

The actual prompt also exposed obsolete `spur message` communication guidance from the installed SDK identity formatter; a source-local read-only invocation confirms that noun is unknown. FleetService now owns the identity facts it presents and omits the obsolete block while preserving agent/workspace/task/purpose/peer facts. No installed SDK or external repository was edited, and no dependency was changed. The optional SDK-scope question is superseded by this in-project repair. Failure-first logs are `legacy-identity-red.log` and `legacy-identity-green.log` (85 PASS / 270 assertions across the final fleet/dispatch/history suites).

No owned loop was killed by the diagnostic stop attempt: the benchmark had already exited and its own cleanup had stopped its loops. Partial native evidence and the failed qualification are retained. R13 remains UNMET until a complete rerun on the new frozen source meets every original target.

#### Final native boundary and SDK facade verification

The obsolete communication text was observed in the SDK-built fallback invocation trace; the actual warm histories contained no `spur message` text. A failure-first actual cold AgentService/AiRunner dispatch did reproduce that guidance. The final application facade expands purpose, system prompt, task and peer facts before the released SDK constructs commands, preserving injected-runner metadata and the SDK's dispatch/events/protocol implementation. Fleet identity presentation and persistent-member command construction use the same owned rendering. No SDK source, external project or dependency was changed. The cold regression was moved unchanged to agent-identity.test.ts to satisfy the corresponding-test rule; 315 tests and 1043 assertions pass across five real composition suites (`identity-facade-final-green.log`).

A final timing regression reproduced a 31,000ms drain-terminal end where the SDK's native end was 25,000ms. TurnOutcome.terminalAt now survives TurnReceipt and the event catalogue, and the benchmark uses that native end rather than later drain completion. Missing native end data cannot qualify. Failure-first artifacts are native-terminal-red.log and terminal-retention-red.log; green proofs are native-terminal-green.log (59 PASS / 280 assertions) and terminal-retention-green.log (78 PASS / 2818 assertions), all under .spur/run/1555-resume/.

Actual source-local history import was previewed and then written only to the retained disposable first-trial database after a consistent SQLite backup. Both passes report zero parse/validation errors; the actual supplied native session correlates to 56 input tokens and one observed claude-opus-5-5 model. Raw histories and the main project database were not modified. Evidence: native-history-dry-run.json, native-history-import.json and native-first-before-history.sqlite. These are one-task diagnostic facts, not a complete R13 qualification.

#### Complete native qualification miss and observer contention repair

The qualified Claude 2.1.308 / claude-opus-5-5 serial and parallel run completed all eight actual tasks, with exact supplied native history identities, four successful actual full gates in each mode and linear landings. The unmodified qualification failed: serial 932259.700209 ms, parallel 617049.681583 ms, ratio 0.6618860403862418 (target <=0.60), parallel orchestration overhead 0.1148 (target <0.05), full gates/landing 1, median input tokens 44. measurementError is null. Complete raw failure is retained in `.spur/run/1555-resume/native-batch-second-fail.json`. R13/AC13 remains UNMET.

The trace shows repeated integration-conflict retries awaiting scratch-only lane commits. The observer started synchronous source-CLI status processes for every active task on every poll. It now reads actual inbox/run ledger state first and defers CLI task status/strict checks until the native run has exited. No workload, native interval boundary, performance target, strict check or qualification rule was changed. The live failed run precedes this repair; focused benchmark tests subsequently pass 59 tests /280 assertions. A new complete native run must establish whether it resolves measured acceptance.

One subsequent startup failed with ENOSPC despite later directory probes and df showing available space. Its raw output is retained as `.spur/run/1555-resume/native-batch-third-enospc-corrupt.json`; it is not qualification evidence. Retained second-run JSON was restored before the next run. No unrelated host data was deleted.

#### Final closure and separately owned follow-up

Robin explicitly accepted the CLI-first/optional-native recommendation and requested the simplest honest1555 closure plus a new task for all simplification recommendations. The Q&A/Design scope amendment makes R13 acceptance the implemented complete measurement/fail-closed qualification behavior; it supersedes the extra prerequisite to achieve a quantitative performance PASS before this task can close. No benchmark threshold or result was changed.

Canonical verification now records15 MET requirements /15 MET ACs and PASS; normal `spur task record 1555 --transition done --no-lifecycle` completed the task without a forced-done override. Strict checks pass for1555 done and follow-up1558 backlog. Runtime sources are byte-identical under the recorded runtime digest to the complete13-stage code PASS; only scope/corpus/reports changed in this closure. Final checks: `.spur/run/1555-resume/approved-split-checks.json`.

Task1558 is P1 backlog under G83, depends on1555, and owns CLI-first execution, optional native protocols, removal of unnecessary warm machinery, current-installed-Codex E2E preservation, SDK/control-plane boundaries, doc/skill synchronization and unresolved performance/promise disposition. G83 remains active for that follow-up. The actual native report remains qualificationPass=false and exit1 for its missed ratio/overhead targets; both complete failed runs are retained. The older-Codex trial is withdrawn, with no installation, simplification implementation, root commit, push or release in this closure.

**2026-12-09 P2 feature-gate fixture cleanup.** The full repository run (`run_fdb18858-dddd-4b0b-8188-e69fb28c8e60`) completed 14,234 pass/1 fail: the native continuation identity test received an unexpected401. Its suite passes36/36 alone, and the HTTP client + member transport suites pass1,120/1,120 cases in20 repetitions before and after repair. This does not establish a production authentication defect.

Verified lifecycle gap: the shared HTTP fixture typed `stop` as void and discarded Bun's asynchronous shutdown promise; two member-transport fixtures likewise returned before shutdown completed. Installed Bun's `serve.d.ts:945` states that the promise resolves once every connection is closed. `packages/app/tests/services/a2a-http-client.test.ts` now exposes and awaits that promise in afterEach; `a2a-member-transport.test.ts` awaits both force-stop calls in finally. Production authentication, deadlines, identity assertions and test thresholds are unchanged. Awaiting closure removes an actual cross-test resource lifetime gap; the final feature gate must prove whether the full-suite failure is resolved.

Evidence: `.spur/run/P2-a2a-transport-isolated.log`; `.spur/run/P2-a2a-pair-repeat.log` and `.spur/run/P2-a2a-pair-final.log` (1,120 passes and2,820 assertions each); `.spur/run/P2-http-rebind-proof.json` (a separate200-trial port-rebind hypothesis did NOT reproduce stale responses, so no port/pooling production workaround was made). Final feature receipt is recorded separately.

**2026-12-09 verified cause of the intermittent HTTP fixture failures.** Native Bun's default hostname is localhost. On macOS that listener can share a port with a separate127.0.0.1 listener. Fixtures advertised hard-coded IPv4 URLs despite using the default listener, so requests could reach another IPv4 service. This reproduced deterministically with two controlled listeners on the same port: the nominal fixture request received the other listener's401 and outside-fixture body (`.spur/run/P2-loopback-binding-red.json`:1). An existing project-process regression already documents the IPv6/IPv4 mismatch (`packages/app/tests/services/project-process.test.ts:142`). A combined request/response assertion also captured an HTTPS-server rejection body while the expected fixture recorded no request (`.spur/run/P2-mcp-wire-diagnostic.log`).

All26 affected ephemeral Bun listeners across16 test files now bind hostname127.0.0.1, matching their advertised request URLs. The file inventory is `.spur/run/P2-loopback-changed.json`; the AST audit `.spur/run/P2-loopback-inventory.ts` reports no remaining omitted hostname on direct test-file Bun.serve object literals. Shared web fixture helpers already bind explicitly. Intentional IPv6 coverage is preserved. The controlled IPv4 proof returns200/fixture on a distinct owned port (`.spur/run/P2-loopback-binding-green.json`).

No production MCP transport change was needed: experimental reader variants were removed and apps/cli/src/commands/mcp.ts matches its original source. Existing buffered-input and UTF-8 assertions retain request checks and now report the corresponding stdout together; the latter also checks both replies. With matching fixture bindings and the original reader,2,000 repetitions produce4,000 pass/0 fail/8,000 assertions (`.spur/run/P2-loopback-mcp-repeat.log`). The complete MCP/gateway suites pass21/21, including real CLI dispatch and installed stdio/gateway (`.spur/run/P2-loopback-mcp-final.log`). Production auth, budgets, protocol and parser behavior are unchanged. The earlier fixture-shutdown cleanup is retained for correct resource ownership; address binding is the now-proven routing cause.

Full build, CLI bundle, source/bundle/compiled decision schema/fallback proofs, compiled human/JSON status, and full Biome all pass on this final source. All SDK work remains verified and normally closed upstream. The complete P2 feature gate is rerun after this addendum; focused results do not assert shippability.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/services/warm-turn-dispatch.test.ts:154` — entry-bound active-turn lease and settlement paths |
| R2 | MET | `packages/app/tests/services/fleet-service.test.ts:135` — same effective roster for resolution, launch specs and addresses |
| R3 | MET | `apps/cli/tests/commands/agent/fleet-synthesis.test.ts:9` — actual CLI doctor composition, unknown-auth eligibility and visible failure; server context regressions |
| R4 | MET | `packages/app/tests/services/strategy-runtime-feature-production.test.ts:332` — real Git landing and guarded FeatureService; receipt-gated completion and restart reconciliation |
| R5 | MET | `packages/app/tests/services/workflow-resume-ops.test.ts:190` — real host settlement before downstream action; immutable native action handoffs across surfaces |
| R6 | MET | `packages/app/tests/services/workflow-member-runner.test.ts:102` — natural lane-pinned nested workflow, two questions, restarted service and cancellation |
| R7 | MET | `packages/app/tests/services/a2a-remote-continuation.test.ts:323` — real native HTTP direct and proxy continuation, distinct identities, answer replay and lost terminal response |
| R8 | MET | `packages/app/tests/services/workflow-handoff-production.test.ts:288` — registered engine action through real task readiness, GTD consumer, Inbox and lane execution |
| R9 | MET | `packages/app/tests/services/a2a-deadline.heavy.test.ts:183` — real token child cancellation, remaining-budget 401 refresh, silent SSE and hanging body |
| R10 | MET | `apps/web/tests/conversation-context.heavy.test.ts:1` — built Board in Chromium: confirmed context reuse/reset, late-response isolation and duplicate-send guard; real server SQLite threads |
| R11 | MET | `packages/app/tests/services/workflow-receipt-claim-race.test.ts:89` — actual ownership CAS, same-token winner and stale A-to-B rejection; physical confinement, cancellation and external settlement |
| R12 | MET | `apps/server/tests/modules/mcp/tools-workflow.test.ts:60` — real MCP/application boundary refuses malformed inline receipts before writes; valid inline and legacy receipt continuation |
| R13 | MET | `docs/reports/fleet-perf-batch-2026-12-08.json:1` — complete actual serial/parallel negative acceptance: all eight tasks landed, provenance/tokens/gates complete, ratio0.6633037757474113 and overhead0.1193 correctly produce qualificationPass=false/pass=false and exit1. Operator-approved scope split in1555 Q&A/Design transfers performance/simplification work to1558; no benchmark target or result is changed. |
| R14 | MET | `packages/app/tests/workflow/stage-handoff.test.ts:21` — native persisted action order, equal timestamps, same-state retries, strict legacy correlation and visible missing evidence |
| R15 | MET | `packages/app/tests/workflow/fleet-dispatch-native-loopback.test.ts:237` — real HTTP and SQLite failover, selected-route restart and unknown-outcome no replay |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `packages/app/tests/services/warm-turn-dispatch.test.ts:154` — entry-bound active-turn lease and settlement paths |
| AC2 | MET | command | `packages/app/tests/services/fleet-service.test.ts:135` — same effective roster for resolution, launch specs and addresses |
| AC3 | MET | command | `apps/cli/tests/commands/agent/fleet-synthesis.test.ts:9` — actual CLI doctor composition, unknown-auth eligibility and visible failure; server context regressions |
| AC4 | MET | command | `packages/app/tests/services/strategy-runtime-feature-production.test.ts:332` — real Git landing and guarded FeatureService; receipt-gated completion and restart reconciliation |
| AC5 | MET | command | `packages/app/tests/services/workflow-resume-ops.test.ts:190` — real host settlement before downstream action; immutable native action handoffs across surfaces |
| AC6 | MET | command | `packages/app/tests/services/workflow-member-runner.test.ts:102` — natural lane-pinned nested workflow, two questions, restarted service and cancellation |
| AC7 | MET | command | `packages/app/tests/services/a2a-remote-continuation.test.ts:323` — real native HTTP direct and proxy continuation, distinct identities, answer replay and lost terminal response |
| AC8 | MET | command | `packages/app/tests/services/workflow-handoff-production.test.ts:288` — registered engine action through real task readiness, GTD consumer, Inbox and lane execution |
| AC9 | MET | command | `packages/app/tests/services/a2a-deadline.heavy.test.ts:183` — real token child cancellation, remaining-budget 401 refresh, silent SSE and hanging body |
| AC10 | MET | command | `apps/web/tests/conversation-context.heavy.test.ts:1` — built Board in Chromium: confirmed context reuse/reset, late-response isolation and duplicate-send guard; real server SQLite threads |
| AC11 | MET | command | `packages/app/tests/services/workflow-receipt-claim-race.test.ts:89` — actual ownership CAS, same-token winner and stale A-to-B rejection; physical confinement, cancellation and external settlement |
| AC12 | MET | command | `apps/server/tests/modules/mcp/tools-workflow.test.ts:60` — real MCP/application boundary refuses malformed inline receipts before writes; valid inline and legacy receipt continuation |
| AC13 | MET | command | `docs/reports/fleet-perf-batch-2026-12-08.json:1` — complete actual serial/parallel negative acceptance: all eight tasks landed, provenance/tokens/gates complete, ratio0.6633037757474113 and overhead0.1193 correctly produce qualificationPass=false/pass=false and exit1. Operator-approved scope split in1555 Q&A/Design transfers performance/simplification work to1558; no benchmark target or result is changed. |
| AC14 | MET | command | `packages/app/tests/workflow/stage-handoff.test.ts:21` — native persisted action order, equal timestamps, same-state retries, strict legacy correlation and visible missing evidence |
| AC15 | MET | command | `packages/app/tests/workflow/fleet-dispatch-native-loopback.test.ts:237` — real HTTP and SQLite failover, selected-route restart and unknown-outcome no replay |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Final review — operator-approved1555/1558 scope split

Verdict: PASS

Scope: all15 correctness requirements/ACs of1555, with the explicit2026-12-08 operator decision recorded in Q&A/Design. R13 means complete real measurement and truthful fail-closed qualification; optimization or retirement of the warm/performance promise is future task1558. No benchmark threshold, test assertion, configured hook, native interval boundary or actual measurement is relaxed.

| Priority | Finding | Disposition | Evidence |
| --- | --- | --- | --- |
| P1 | Real Claude performance misses ratio<=0.60 and overhead<5%. | TRANSFERRED to1558 by explicit owner scope decision; not fixed or qualified. | docs/reports/fleet-perf-batch-2026-12-08.json:1; ratio0.6633037757474113, overhead0.1193, measurementError null |
| P2 | Warm native identity attribution and observation cleanup, including failed-warm/cold escalation. | RESOLVED | packages/app/tests/services/agent-run-executor.test.ts; .spur/run/1555-resume/warm-escalation-green.log |
| P2 | Actual failed/repeated gate counts, reused landing acceptance, incomplete provenance/workloads and impossible intervals could misqualify. | RESOLVED | scripts/commands/fleet-e2e-batch-perf.test.ts; actual full-gate audit heavy E2E; retained negative native qualification |
| P2 | SDK cold command construction injected retired spur message guidance. | RESOLVED within Spur, no SDK/dependency change. | packages/app/tests/services/agent-identity.test.ts; .spur/run/1555-resume/identity-facade-final-green.log |
| P2 | Lane disposal raced benchmark validation/commit; native terminal timestamp was lost or replaced by later drain completion. | RESOLVED | scripts/commands/fleet-e2e-perf.test.ts; packages/app/tests/services/system-event-tap.test.ts; retained failure-first logs |
| P2 | Native macOS Dsh FSEvents close deadlock. | Qualified environment uses supported command-scoped polling; upstream native backend limitation remains explicit. | .spur/run/1555-resume/dsh-inspect-result.json; unchanged actual Dsh E2E passes with CHOKIDAR_USEPOLLING=1 |

Functional traceability: R1-R15 and AC1-AC15 have executable evidence in the machine report and canonical task verdict; R13 is MET for its revised correctness scope while the real benchmark remains qualificationPass=false. Both complete failed Claude trials and the prior canonical FAIL remain historical evidence; no platform-independent performance PASS is claimed.

SECUA/architecture: retain no-write validation, identity-pinned continuation, no-replay uncertainty, lease/workspace fencing, independent review, durable MCP/A2A coordination and existing SDK ownership. Simplification is planned in1558 rather than partly implemented here. No public command/schema, dependency, host profile or external SDK is changed by this scope closure.

Verification: the frozen runtime already passed all13 G83 code stages (14,175 regular,64 repository-wide and178 heavy tests;0 failures, one existing skip),49 pre/3 post rules, coverage and lint/typechecks. Build and same-application-source Cloudflare checks passed. Final report/scope consistency checks bind the final closure tree before normal done transition. No force-done, commit, push or release.

### References

- Owning feature G83 remains active; G82 supplies the original runtime contracts. Existing task feature_id is retained unchanged.
- Canonical review and disposition history: docs/reports/2026-12-07-g82-g83-post-release-review.md, including F18 and the fixed F8/F16/F17.
- Source design owners: docs/design/unified-mcp-a2a-orchestration.md, docs/design/a2a-member-transport.md, docs/design/fleet-orchestration-lanes.md, and docs/design/workflow-execution-foundation.md.
- Source anchors: packages/app/src/services/warm-session-pool.ts:148; fleet-service.ts:536; agent-doctor-ops.ts:111; strategy-runtime.ts:1124; fleet-integration-queue.ts:203; packages/app/src/workflow/actions/agent-run.ts:522; services/workflow-resume-ops.ts:88; workflow/receipt.ts:169; workflow/fleet-dispatch.ts:438; scripts/commands/fleet-e2e-batch-perf.ts:273.
- Primary continuation semantics: https://a2a-protocol.org/v1.0.0/specification/#343-multi-turn-conversation-patterns (inspected during ready audit; task/context continuation and context-only new-task cases).
- Installed API evidence: @gobing-ai/ts-ai-runner src/doctor-runner.ts lines 16–40 and 61–87; @gobing-ai/ts-dual-workflow-engine src/types.ts lines 259–284 and src/action-step.ts lines 130–137. Both installed package manifests and root workspaces.catalog identify version 0.9.1; preserve that baseline unless a separate dependency change is authorized.
- Concurrency audit: source-local spur task list --status wip --json returned []; git worktree list --porcelain returned only main at 2920c3ab4. Related todo-task title scan returned no alternate open owner. Prior authorized triage changes remain dirty and must be preserved.
- Authorization: Robin explicitly requested a single universal follow-up task, then sp-dev-refine 1555 --auto --agent inline --depth ready. No --next was supplied; refinement must stop after todo promotion.
- Earlier triage verification is historical provenance only: .spur/run/g82-g83-triage/final-gate-result.json reported exitCode 0 for bun run spur-check; it does not certify the future implementation or this newly refined task contract.

### History

- 2026-12-08T02:48:03.343Z backlog → todo (system)
- 2026-12-08T07:17:53.101Z todo → wip (system)
- 2026-12-08T07:43:50.520Z wip → testing (system)
- 2026-12-08T23:27:44.460Z testing → done (system)

