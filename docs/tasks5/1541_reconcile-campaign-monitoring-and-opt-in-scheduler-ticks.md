---
schema_version: 1
name: Reconcile campaign monitoring and opt-in scheduler ticks
status: todo
template: feature-impl
created_at: 2026-12-04T20:53:28.231Z
updated_at: "2026-12-04T20:54:40.945Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-monitoring
estimate_hours: 6

dependencies: ["1540"]
---

## 1541. Reconcile campaign monitoring and opt-in scheduler ticks

### Background

I67 recurrence must share the same lifetime activation and distinguish candidate success from adopted outcomes. Implements: R5 — Monitor through owners without adopting or recursively activating; R6 — Pause stop and expire without losing active child ownership; R7 — Recur only through explicitly configured scheduler jobs; R8 — Preserve standalone improvement and prove installed campaign operation. apps/server/src/serve.ts:299 owns scheduler registration and :394 owns configured job enqueue; docs/design/server-contracts.md:67 names bootstrap.scheduler as the sole recurring-command configuration owner.

Depends on activation and child-dispatch tasks; existing I66 outcome recording and canary settlement remain separate owners. Campaign monitoring is not allowed to call adoption, I66 record mode or the retired evolution.cycle.

Rubric: parent E22 D3 L3 C1 R1 = 30. This child E6 D1 L2 C1 R1 = 11; recurring reconciliation/owner-state projection is an observable capability distinct from dispatch. Bundle its scheduler guidance and installed end-to-end evidence rather than filing docs-only or integration-only tasks.

### Requirements

- [ ] R1. Reconcile bounded native child, I66 decision and existing canary evidence into explicit pending-decision, adopted, rejected, no-improvement, inconclusive and cleanup states without performing adoption or SIM writes.
- [ ] R2. Release or retain claims only through the documented terminal/decision/cleanup rules; allow non-spending monitoring after exhaustion/expiry and block recursive activation or automatic gate answers.
- [ ] R3. Support opt-in recurring ticks through existing bootstrap.scheduler.jobs with stable activation identity and finite command timeout; supply inert safe guidance without enabling, installing or editing a live scheduler/config.
- [ ] R4. Deliver installed-package repeatable concurrency/restart/full-flow evidence and preserve standalone JSON/YAML experiments and unrelated scheduler jobs.

### Acceptance Criteria

- [ ] AC1 — Monitor through owners without adopting or recursively activating (req: R1;R2)
- [ ] AC2 — Pause stop and expire without losing active child ownership (req: R2)
- [ ] AC3 — Recur only through explicitly configured scheduler jobs (req: R3)
- [ ] AC4 — Preserve standalone improvement and prove installed campaign operation (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-campaigns.md §6 in application improvement-campaign/monitor.ts, consuming preceding service/dispatch and I66 read contracts. Existing scheduler.custom execution and per-name queue dedupe remain unchanged; DB reservation/claim constraints arbitrate duplicates. The campaign workflow routes bounded tick/control/monitor actions, never auto-activate or recursive children. Add a documented scheduler snippet pinned to activationId, no shipped active job.

Decisions: use existing trace/outcome/canary evidence and expose missing/conflicting evidence; done alone is not adoption. Separate observed cleanup from cancel requested/killed:false. Keep pending-decision claims until a matching I66 decision or explicit terminal release. No new timer, daemon, scheduler schema or public spur verb. Shared workflow/state call sites are edited serially after dispatch.

### Plan

1. Inspect completed service/dispatch/I66 outputs and existing scheduler/queue registration tests; freeze bounded projection reasons and ownership transitions.
2. Before implementation write packages/app/tests/improvement-campaign/monitor-e2e.test.ts and applicable server scheduler integration cases: no activation, duplicate daemons, expiry, missing adoption proof, pending decision, cleanup uncertainty and recursion refusal.
3. Implement read-only outcome/canary projection and guarded claim settlement; keep monitor-only ticks non-spending after limits/expiry.
4. Add inert scheduler/skill authoring guidance using existing bootstrap.scheduler.jobs, finite timeout and exact activation id; verify no automatic config mutation or unrelated job change.
5. Run an installed temporary-project proof covering activate, repeated ticks, one reserved child, interruption recovery, explicit fixture adoption/I66 recording as a separate owner action, monitoring and stop. Save actual DB/trace/receipt hashes and negative outcomes.
6. Run focused task gates and one I67 feature verification after all tasks/prerequisites finish. Do not enable any real background job while testing or planning.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
