---
schema_version: 1
name: Defer resource-blocked fleet verification and resume safely when capacity returns
status: todo
template: standard
created_at: 2027-01-01T18:55:57.972Z
updated_at: "2027-01-01T19:31:34.009Z"

estimate_hours: 24
complexity: complex
priority: P2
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

- [ ] R1. A project may opt a standalone local fleet verification action into a required host-pressure check. With no policy, preserve existing routing, gates and receipts. With policy, unavailable or excessive pressure prevents new delivery, fallback, artifact cleanup and worker allocation. Release the workflow worker while waiting. Leave unrelated runs, writer limits and admission rules intact.
- [ ] R2. Persist each decision in the project run history. Show the same stage, reason, measured value or unavailable, limit, probe count, times and recovery action in workflow JSON and Board. A wait yields no verdict or qualification proof. A real failed check stays failed, with nonzero machine exit.
- [ ] R3. Resume only the due, unchanged, unsubmitted stage under a single owner. Bound retries across restarts, reject stale inputs and late wakes, honor cancellation and escalate exhaustion. Preserve predecessor evidence. Never redeliver accepted or uncertain work as a new attempt.
- [ ] R4. Prove the behavior with an isolated Knowledge Kit-shaped workflow and retained redacted evidence. Document opt-in, recovery, rollback and the separate measured qualification procedure.
- Out of scope are remote capacity inference, arbitrary probe commands, automatic retries of failed tests, changing default verification, automatic publication or activation, host tuning and cross-run proof caching.

### Acceptance Criteria

- [ ] AC1 — Block only opted-in verification
  Given a standalone local stage with limit 1, when pressure is 2 or the required probe is unavailable, then the run pauses with zero member deliveries, subprocess fallbacks or held worker slots. Trace JSON and Board show the same reason and next action. An independent run completes. With no policy the probe is never called. (req: R1, R2)
- [ ] AC2 — Resume one unchanged stage after recovery
  Given levels 2, 2, 1 at 0, 5 and 15 seconds and a restart after the second observation, when two consumers and manual continue race, then one logical delivery occurs, predecessor and effect counters stay at one and no stale wake advances a later pause. Changed tree, specification, policy or missing proof prevents dispatch and requires fresh verification. (req: R3)
- [ ] AC3 — Stop safely on cancellation, exhaustion or failure
  Given a pending stage, when cancelled, expired or out of probes, then no later wake dispatches it and history distinguishes each outcome. A genuine failing verifier produces FAIL and nonzero JSON exit without another capacity retry. An ambiguous send never causes a second effect. (req: R2, R3)
- [ ] AC4 — Separate synthetic recovery from measured qualification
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

0. [ ] R1–R4. Start in a clean implementation tree. Recheck the five existing verifier-related edits and source vs installed CLI with a disposable failing command. Preserve separate ownership. Confirm engine 0.9.14 and generated workflow parity. Read DESIGN.md before Board work and the constitution before updating contracts.
1. [ ] R1, R3. First add failing cases in packages/app/tests/workflow/agent-run-fleet.test.ts and packages/app/tests/services/workflow-resume-ops.test.ts. Cover malformed policy, unsafe state, nonlocal targeting, unavailable probes, fresh pass, delayed recovery, exact deadline, cap, cancellation, identity drift, duplicate wake and interrupted send. Assert no side effects before admission.
2. [ ] R1. Add typed policy validation to workflow/composition-lint.ts and services/workflow-inspect-ops.ts plus runtime guards. Implement the injected clock and probe at the fleet seam. Preserve the no-policy path and existing fleet-dispatch.test.ts routing behavior.
3. [ ] R2, R3. Persist the bounded decision record and wire pause, queue, reconciliation, resume and workflow-run-ops.ts cancellation. Use a real temporary project DB and competing consumers in apps/server/tests/serve.test.ts. Exercise process death before enqueue and after claim, late jobs, manual races and a later HITL pause.
4. [ ] R2. Extend the shared projection and synchronous CLI output. Check JSON against packages/app/tests/workflow/progress-projection.test.ts and a rendered TraceTab/drawer in apps/web/tests/modules/observability/resource-preflight.test.tsx. Assert legacy payload compatibility and no raw prompt, argv output or secrets.
5. [ ] R1–R4. Add apps/cli/tests/commands/workflow/resource-preflight.heavy.test.ts using the job-await-daemon.heavy.test.ts harness. Drive a disposable workflow, real queue, restart and local counting member with controlled readings and time. Check AC1–AC4 including a real failing child. Retain .spur/run/e2e/resource-preflight-receipt.json with synthetic flag, revisions, versions, decisions, timings, delivery/effect counts and receipt references. No live sends, paid pilot or machine changes.
6. [ ] R4. Document the standalone example, manual recovery, serve requirement and rollback in docs/design/workflow-owned-verification.md and workflow-observability.md. Cancel outstanding waits before removing the option. Record real test:pilot as separate operator-run evidence only. Run focused tests inside each workspace, the heavy fixture, existing feature/verify.test.ts and verify-pipeline.test.ts, then bun run spur-check. Record actual results, parity and release prerequisites before handoff.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Knowledge Kit next/personal-pipeline, docs/report/2027-01-01-feature-q-fleet-dogfood.md:46–57, package.json:31, scripts/tests/daily-review-recovery.heavy.test.ts:2258–2275 and :3598, docs/design/daily-review-recovery.md:137.
- Spur G84 / ADR-161, packages/app/src/workflow/actions/agent-run.ts:534–585 and :843, fleet-dispatch.ts:453–516 and :565. Mixed review state at config/workflows/verify-pipeline.yaml:215–227.
- D94/D95, docs/design/external-jobs.md:307–316, packages/app/src/services/workflow-resume-ops.ts:286–372, apps/server/src/serve.ts:1424.
- packages/contracts/src/runs.ts:127–149, apps/web/src/modules/observability/TraceTab.tsx:260, apps/cli/src/commands/feature/verify.ts:36, apps/cli/tests/commands/feature/verify.test.ts:119–142.
- Concurrency audit 2027-01-01 found one Spur worktree, no wip tasks and local edits to the verifier, its CLI and pipeline tests, docs/help/cmd_feature.md and plugins/sp/skills/spur-cli/references/features.md. Review and release status unverified.

### History

- 2027-01-01T19:31:34.009Z backlog → todo (system)
