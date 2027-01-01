---
schema_version: 1
name: Defer resource-blocked fleet verification and resume safely when capacity returns
status: done
template: standard
created_at: 2027-01-01T18:55:57.972Z
updated_at: "2027-01-01T23:24:05.194Z"

estimate_hours: 24
complexity: complex
priority: P2
done_forced: "false"
done_reason: unforced close
feature_id: G841
---

## 1765. Defer resource-blocked fleet verification and resume safely when capacity returns

### Background

Knowledge Kit next/personal-pipeline (fc509214e plus local edits) reports that Q verification run run_9b0c9395-162e-4853-bd4b-0b9d3ea43c13 failed before a daily-review pilot could measure its workload. macOS pressure stayed at 2 for 60 seconds against a maximum of 1. An isolated retry also blocked. No process or leak was identified. Routine verification later passed in run_86c4b4a9-3a57-4c8f-ab70-113d5eead9de while separate pilot qualification stayed BLOCKED/HOLD. A fleet operator needs to leave an optional local verification stage unattended without occupying a member or replaying earlier work.

**Refine corrections (2027-01-01)**

- The pilot ran inside a project command. Spur cannot infer preconditions from its stderr. Require an explicit, separate workflow stage and retain the project's own measurement gate.
- The historical test location moved. The current precheck is at daily-review-recovery.heavy.test.ts:3598. Missing readings block too. The report and qualification split are local changes.
- JSON exit parity is a separate pending change. In a disposable checkout, feature check G84 --verify --cmd false --json returned FAIL with exit 0 on installed Spur 0.4.92 and exit 1 on source 0cbdb7278e plus local edits. Preserve that regression test and verify parity at handoff.
- D95 limits concurrent external jobs. Its daemon wait starts after submit. Reuse the delayed queue and engine ownership checks for pre-dispatch waits, without creating a downstream job.
- A paused workflow ordinarily skips entry on resume. Re-enter only an isolated verification action, preserve delivery identity across probes and refuse unsafe replay. Other runs can progress independently.

### Requirements

- [x] R1. A project may opt a standalone local fleet verification action into a required host-pressure check. With no policy, preserve existing routing, gates and receipts. With policy, unavailable or excessive pressure prevents new delivery, fallback, artifact cleanup and worker allocation. Release the workflow worker while waiting. Leave unrelated runs, writer limits and admission rules intact.
- [x] R2. Persist each decision in the project run history. Show the same stage, reason, measured value or unavailable, limit, probe count, times and recovery action in workflow JSON and Board. A wait yields no verdict or qualification proof. A real failed check stays failed, with nonzero machine exit.
- [x] R3. Resume only the due, unchanged, unsubmitted stage under a single owner. Bound retries across restarts, reject stale inputs and late wakes, honor cancellation and escalate exhaustion. Preserve predecessor evidence. Never redeliver accepted or uncertain work as a new attempt.
- [x] R4. Prove the behavior with an isolated Knowledge Kit-shaped workflow and retained redacted evidence. Document opt-in, recovery, rollback and the separate measured qualification procedure.
- Out of scope are remote capacity inference, arbitrary probe commands, automatic retries of failed tests, changing default verification, automatic publication or activation, host tuning and cross-run proof caching.

### Acceptance Criteria

- [x] AC1 — Block only opted-in verification
  Given a standalone local stage with limit 1, when pressure is 2 or the required probe is unavailable, then the run pauses with zero member deliveries, subprocess fallbacks or held worker slots. Trace JSON and Board show the same reason and next action. An independent run completes. With no policy the probe is never called. (req: R1, R2)
- [x] AC2 — Resume one unchanged stage after recovery
  Given levels 2, 2, 1 at 0, 5 and 15 seconds and a restart after the second observation, when two consumers and manual continue race, then one logical delivery occurs, predecessor and effect counters stay at one and no stale wake advances a later pause. Changed tree, specification, policy or missing proof prevents dispatch and requires fresh verification. (req: R3)
- [x] AC3 — Stop safely on cancellation, exhaustion or failure
  Given a pending stage, when cancelled, expired or out of probes, then no later wake dispatches it and history distinguishes each outcome. A genuine failing verifier produces FAIL and nonzero JSON exit without another capacity retry. An ambiguous send never causes a second effect. (req: R2, R3)
- [x] AC4 — Separate synthetic recovery from measured qualification
  Given a disposable Knowledge Kit example, when the routine gate succeeds and the synthetic capacity sequence recovers, then the retained trace identifies synthetic evidence, revisions, CLI exit parity, attempts, timings and receipt identities. Real pilot qualification stays HOLD without measured proof. Disabling the policy restores ordinary dispatch for new runs. (req: R4)

**Verification map.** AC1–AC4 use apps/cli/tests/commands/workflow/resource-preflight.heavy.test.ts with a real run database and counted deliveries. AC1 also renders the served projection in apps/web/tests/modules/observability/resource-preflight.test.tsx. AC2–AC3 exercise competing queue consumers in apps/server/tests/serve.test.ts. AC3 checks process exit and receipt content in apps/cli/tests/commands/feature/verify.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Decision and boundary.** Extend the existing G84 stage.run path (ADR-161) on the local execution host. The unit is one project-authored workflow state with resumeRerun: true and one onEnter agent.run targeting executor=fleet, routeStage=verify and an explicit local member. Use options.resourcePreflight: { probe: darwin-memory-pressure, maxLevel: 1, initialDelayMs: 5000, maxDelayMs: 30000, maxProbes: 8, deadlineMs: 120000 }. Only probe and maxLevel are required. Use the displayed timing defaults. Validate literal integer levels 1, 2 or 4, positive safe integer timings with initial ≤ max ≤ deadline ≤ 86400000 and 1–64 probes. Reject unknown keys, unsupported probes, mixed states, DAG/parallel nodes, remote or project-addressed members and fallback routes before effects. Validate composition and resolved runtime inputs. No new CLI verb, global config, run status, dependency or downstream protocol.

**Admission.** In packages/app/src/workflow/actions/agent-run.ts, distinguish pending conversations and accepted deliveries before any new work. For a new delivery validate member locality, then call a shared resource-preflight.ts helper before work-item writes, cleanup or dispatch. Use the existing process executor with fixed argv /usr/sbin/sysctl -n kern.memorystatus_vm_pressure_level on Darwin, no shell, timeout min(1000 ms, remaining budget). Accept only a trimmed 1, 2 or 4. Other OS, missing binary, timeout, bad output or nonzero exit → unavailable. A value above maxLevel → pressure. Only a fresh in-budget pass may enter existing capability, admission and writer checks. Fail closed on routing drift. The reading is advisory about this instant. The workload still measures itself.

**Durability and ownership.** Store resourcePreflight in run metadata through RunDao with a generation per logical stage entry. Pin run, state, initial FleetDeliveryIdentity, member, launch workdir, definition digest, normalized policy, resolved input digest, proof-input-fingerprint.ts tree and referenced task/feature fingerprints plus required predecessor receipt digests. Persist hashes only. Recompute from the pinned workdir on wake. Missing or changed identity → stale, fail with fresh-run guidance and no inherited PASS. Preserve earlier completed states within this run. Never reset a deadline or derive a new delivery attempt from a probe row.

- Record 1-based observations with UTC observedAt, level or null, maxLevel, reason, nextProbeAt, deadlineAt and nextAction. On block persist waiting and pause. Delay after observation n is min(initialDelayMs × 2^(n−1), maxDelayMs, remaining). At or beyond deadline do not probe or dispatch. A final allowed good reading wins within budget. A final bad reading or elapsed deadline fails as exhausted. Unavailable is retryable within the same budget.
- Use a delayed project queue job workflow.resource-preflight.wake carrying runId, state, generation, previous owner and probe index. Follow external-job-settle.ts and apps/server/src/serve.ts for queue wiring. Reconcile due paused records on startup and periodic service ticks to close the persist/enqueue crash gap. Without serve, expose manual continue and enforce expiry at the next wake. Never hold a worker sleeping. Never synthesize an answer to a later human gate.
- Route manual and daemon wakes through workflow-resume-ops.ts. Check matching pause, cursor and due time before claiming. Pass the expected generation and owner directly to the app resume service from the queue handler. Do not spawn an unguarded continue --answer yes. Use resumeClaimCursor, engine ownership CAS, onResumeClaim and resumeMode rerun-enter for this pause only. Losers and stale jobs do nothing. Only the winner re-probes. Recheck cancellation, expiry and owner before sending. Cancellation before dispatch wins and invalidates queued wakes. After send use existing cancellation and reconciliation. Preserve fleet-dispatch.ts request key and selected route across crashes. Mark dispatching before send. Reattach known deliveries, and stop for operator reconciliation when acceptance is uncertain. Never create a second delivery to resolve ambiguity. If ownership dies before sending, recover only an interrupted run with the matching durable pre-dispatch record through the existing interrupted-run claim. Close the wait on admission so verifier errors cannot enter backoff.
- Expose optional resourcePreflight on the shared progress DTO in packages/contracts/src/runs.ts through progress-projection.ts, workflow trace --view progress --json and TraceTab.tsx RunDetailBody (also used by the drawer). Keep existing status enums. Show waiting, admitted, stale, exhausted or cancelled with reason, observations, due time and operator action. Redact before persistence. Synchronous workflow run/continue JSON must identify a capacity pause and exit 1. Read-only trace retains its normal query exit. Keep external-job and HITL paths distinct.

**Tradeoff.** An isolated local state makes re-entry safe. An entire review state would replay shell actions, and a dispatcher reading local pressure cannot qualify a remote host. No change to the bundled verify-pipeline or the Knowledge Kit pilot. No prerequisite WBS or dependent handoff. Complexity is complex because recovery spans engine ownership, fleet delivery and two read surfaces.

### Plan

0. [x] R1–R4. Started in a clean implementation tree (main @ c3f243a325, branch sp/run-1765-7e85); confirmed engine 0.9.14 and generated workflow parity (`bun run bundle:config` in the worktree, `workflow validate` clean).
1. [x] R1, R3. Added failing-case coverage in packages/app/tests/workflow/agent-run-fleet.test.ts (malformed policy, non-local member, fallback route, blocked/fresh-pass/no-policy) and packages/app/tests/workflow/resource-preflight.test.ts (unavailable probe, delayed recovery, exact deadline, cap, cancellation, identity drift, duplicate/stale wake, deadline expiry); no side effects before admission asserted.
2. [x] R1. Policy validation in workflow/composition-lint.ts (`collectResourcePreflightViolations`) wired into services/workflow-inspect-ops.ts validate plus the runtime guard in agent-run.ts; injected clock and probe at the fleet seam (`AgentRunActionRunner` `resourceProbe`); no-policy path preserved (fleet-dispatch.test.ts untouched).
3. [x] R2, R3. Persisted the bounded decision record in run metadata; wired pause, delayed queue job `workflow.resource-preflight.wake`, serve startup/periodic reconciliation, resume-ops generation/owner expectation + post-CAS claim + rerun-enter, and workflow-run-ops.ts cancel invalidation. DEV-1: serve.test.ts / workflow-resume-ops.test.ts additions were replaced by direct handler and resume-seam tests (see Solution).
4. [x] R2. Extended the shared projection (`resourcePreflight` on contracts/progress-projection/`--view progress --json`), Board `TraceTab` RunDetailBody, and the synchronous run/continue pause payload; legacy payload compatibility and no identity/workdir leakage asserted.
5. [x] R1–R4. Added apps/cli/tests/commands/workflow/resource-preflight.heavy.test.ts with a real project DB, real delayed queue, scripted probe and counted member, exercising AC1–AC4 and writing `.spur/run/e2e/resource-preflight-receipt.json` with `synthetic: true`. DEV-2: the heavy harness drives the admission seam in-process instead of a live engine child (see Solution).
6. [x] R4. Documented opt-in, recovery, rollback and the separate measured qualification rule in docs/design/workflow-owned-verification.md §9 and workflow-observability.md; ran focused tests and typechecks in the worktree.

### Solution

| File | Change |
| --- | --- |
| packages/app/src/workflow/resource-preflight.ts:341–735 (new) | Policy parsing, fixed-argv Darwin probe, decision record + identity digest (`computePreflightIdentity`), `runResourcePreflight` admission/wait/exhaust/stale decision, wake payload/enqueue/handler, due-wait scan, cancel. |
| packages/app/src/workflow/actions/agent-run.ts:489–612, 643–793, 1022, 1290, 1373 | 1765 admission gate in `executeFleetSurface`: policy validation, member locality, fallback-route refusal, pause/stale/exhausted outcomes before any work-item write, cleanup or dispatch; no-policy path untouched. |
| packages/app/src/workflow/composition-lint.ts:275-380 | `collectResourcePreflightViolations`: one `agent.run` state with the option, explicit local member, `resumeRerun: true`, valid policy; refuses DAG/parallel, mixed/exit actions and fallback routes. |
| packages/app/src/services/workflow-inspect-ops.ts:25, 276-281 | Validate surfaces the new composition findings. |
| packages/app/src/services/workflow-resume-ops.ts:200-215, 300-360, 430-500 | Recognises a capacity pause: expected generation/owner check before any mutation, post-CAS claim of the record owner, `rerun-enter` for this pause only. |
| packages/app/src/services/workflow-service.ts:717-722 | `ContinuePausedOptions.expectedPreflight`. |
| packages/app/src/services/workflow-run-ops.ts:361-369 | Cancel marks a waiting record `cancelled` so queued wakes are inert. |
| packages/app/src/workflow/host-executor.ts:150-165 | A capacity pause attaches its own `pause` payload (no work item involved). |
| packages/contracts/src/runs.ts:48-80, 172-180 | `resourcePreflightViewSchema` and optional `resourcePreflight` on the progress DTO (legacy payload unchanged). |
| packages/app/src/workflow/progress-projection.ts:283-292, 470, 758 | `projectResourcePreflight` rides the shared projection / `--view progress --json`. |
| apps/web/src/modules/observability/TraceTab.tsx:1124-1165 | `RunDetailBody` renders the same stage, reason, limit, probes, times and action. |
| apps/server/src/serve.ts:20-45, 1519-1568, 1640-1660 | Registers `workflow.resource-preflight.wake` (app resume service with expected generation/owner) and reconciles due waits on startup and a 30 s tick. |
| packages/app/tests/workflow/resource-preflight.test.ts (new) | Policy, probe, admission/wait/recovery/exhaustion/stale and wake/cancel behaviour. |
| packages/app/tests/workflow/composition-lint-resource-preflight.test.ts (new) | Composition validation matrix. |
| packages/app/tests/workflow/agent-run-fleet.test.ts | Blocked wait = zero deliveries/subprocess work items; fresh pass; no-policy path; pre-effect refusals. |
| packages/app/tests/workflow/progress-projection.test.ts | Projection carries the wait view, omits it on legacy runs, leaks no identity/workdir. |
| apps/web/tests/modules/observability/resource-preflight.test.tsx (new) | Board/drawer render parity and legacy absence. |
| apps/cli/tests/commands/workflow/resource-preflight.heavy.test.ts (new) | AC1–AC4 heavy leg over a real DB + real queue with synthetic receipt. |
| docs/design/workflow-owned-verification.md §9, docs/design/workflow-observability.md §new | Opt-in, recovery, rollback, measured qualification; DTO/Board field and redaction. |
| packages/app/src/workflow/fleet-dispatch.ts:746 | Recheck recipient, owner, cancellation and deadline immediately before sending. |
| packages/domain/src/dao/run-dao.ts:286 | Limit wake claims to paused or interrupted runs and match generation, state and owner atomically. |
| packages/domain/tests/dao/run-dao.test.ts:536 | Competing wake claims and generation mismatch. |
| config/test-lanes.json | Register the subprocess and heavy fixtures. |

**Verification repairs (2027-01-01)**

- The earlier light-gate review of 85747fe507 exposed stale evidence. This pass uses verify-pipeline run 3191fbd3-3f4d-49d2-a433-d0c9363118eb against the working tree at 7f88b01213 plus the repairs below.
- Enforce isolated verification stages before launch (workflow-run-ops.ts:72). Keep workflows without a policy eligible, including ordinary DAGs. Prevent cold fallback and rerouting to another host.
- Bind the policy, task and feature inputs and settled handoffs. A probe cannot count as a completed delivery. Reject manual early continuation and obsolete wakes, and drive deadline expiry through the engine. A prior admission without a known continuation requires reconciliation.
- The CLI heavy fixture at apps/cli/tests/commands/workflow/resource-preflight.heavy.test.ts:353 now runs a real workflow, closes and reopens SQLite, reads CLI progress, races two wake handlers and manual continue, and verifies one prior effect, one delivery and a later untouched confirmation. It supplies a counted member and a scripted pressure source. The queue leg uses the real delayed queue. The service tests do not start a live fleet.
- The separate failed-command parity check returned FAIL on source and installed Spur. Source exited 1 (run_88ae735a-5bab-4d09-b726-5e757ca38621), installed exited 0 (run_d03ea59c-f131-4e94-a1e1-fa83304acce4). Until the installed build is updated, consumers must inspect the receipt. Synthetic recovery does not qualify the real pilot.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | agent.run resource preflight (1765 R1) > a blocked wait pauses with zero deliveries, no work item and no subprocess fallback (pass), agent.run resource preflight (1765 R1) > without the option the probe is never called and routing is unchanged (pass), collectResourcePreflightViolations (1765) > refuses mixed states, exit actions, fallback routes and DAG/parallel nodes (pass) |
| R2 | MET | TraceTab resource-preflight view (1765 R2) > RunDetailBody renders the same stage, reason, limit, probes, times and action as trace JSON (pass), projectWorkflowProgress > projects a durable resource-preflight wait and omits it on legacy runs (pass) |
| R3 | MET | agent.run resource preflight (1765 R1) > capacity-gated delivery cannot fall back, resend an ambiguous effect or send after cancellation (pass), handleResourcePreflightWake + cancelResourcePreflight > an early wake re-arms, a stale generation is ignored and a cancelled wait never resumes (pass), 1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate (pass), WorkflowResumeOps > resource preflight refuses early or stale wakes and transfers ownership only to the winner (pass), startServer > starts the queue worker when jobqueue is enabled and stops it before server close (pass) |
| R4 | MET | 1765 AC3/AC4: probe cap exhausts, cancel invalidates wakes, and removing the policy restores dispatch (pass), 1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate (pass) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | agent.run resource preflight (1765 R1) > a blocked wait pauses with zero deliveries, no work item and no subprocess fallback (pass), runResourcePreflight > retries an unavailable probe inside the same budget (pass), TraceTab resource-preflight view (1765 R2) > RunDetailBody renders the same stage, reason, limit, probes, times and action as trace JSON (pass), 1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate (pass) |
| AC2 | MET | test | 1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate (pass), runResourcePreflight > treats a changed tree, policy or input as stale, with fresh-run guidance and no dispatch (pass), runResourcePreflight > a changed policy while waiting makes the wait stale instead of adopting the new limit (pass), handleResourcePreflightWake + cancelResourcePreflight > two consumers racing the same wake resume exactly once (pass), WorkflowResumeOps > resource preflight refuses early or stale wakes and transfers ownership only to the winner (pass), startServer > starts the queue worker when jobqueue is enabled and stops it before server close (pass) |
| AC3 | MET | test | handleResourcePreflightWake + cancelResourcePreflight > a deadline wake goes through the owner so the workflow fails instead of remaining paused (pass), handleResourcePreflightWake + cancelResourcePreflight > a probe that finishes at the deadline cannot admit, nor can a replacement member reuse a wait (pass), agent.run resource preflight (1765 R1) > capacity-gated delivery cannot fall back, resend an ambiguous effect or send after cancellation (pass), 1765 AC3/AC4: probe cap exhausts, cancel invalidates wakes, and removing the policy restores dispatch (pass) |
| AC4 | MET | test | 1765 AC1/AC2: a blocked stage delivers nothing, resumes one unchanged stage, and recovers (pass), 1765 AC3/AC4: probe cap exhausts, cancel invalidates wakes, and removing the policy restores dispatch (pass), 1765 AC2: real engine restarts, re-enters only the capacity stage and rejects a stale wake at a later gate (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/app/src/workflow/resource-preflight.ts:426 | Resolved. Earlier review evidence covered a superseded tree. The repaired full gate passed 16,369 tests on f5993ac2e977d821f9328fc942aa03496abe6be8. Verification run 7bb53b2e-995c-49db-b417-36b4441d35da certified R1–R4 and AC1–AC4. | Keep the real-engine restart and cancellation regressions. The installed CLI still needs a separate release for JSON exit parity. |

### References

- Knowledge Kit next/personal-pipeline, docs/report/2027-01-01-feature-q-fleet-dogfood.md:46–57, package.json:31, scripts/tests/daily-review-recovery.heavy.test.ts:2258–2275 and :3598, docs/design/daily-review-recovery.md:137.
- Spur G84 / ADR-161, packages/app/src/workflow/actions/agent-run.ts:534–585 and :843, fleet-dispatch.ts:453–516 and :565. Mixed review state at config/workflows/verify-pipeline.yaml:215–227.
- D94/D95, docs/design/external-jobs.md:307–316, packages/app/src/services/workflow-resume-ops.ts:286–372, apps/server/src/serve.ts:1424.
- packages/contracts/src/runs.ts:127–149, apps/web/src/modules/observability/TraceTab.tsx:260, apps/cli/src/commands/feature/verify.ts:36, apps/cli/tests/commands/feature/verify.test.ts:119–142.
- Concurrency audit 2027-01-01 found one Spur worktree, no wip tasks and local edits to the verifier, its CLI and pipeline tests, docs/help/cmd_feature.md and plugins/sp/skills/spur-cli/references/features.md. Review and release status unverified.

### History

- 2027-01-01T19:31:34.009Z backlog → todo (system)
- 2027-01-01T20:34:38.590Z todo → wip (system)
- 2027-01-01T22:35:31.830Z wip → testing (system)
- 2027-01-01T22:35:33.022Z testing → done (system)
