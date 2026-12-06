---
schema_version: 1
name: Reconcile campaign monitoring and opt-in scheduler ticks
status: done
template: feature-impl
created_at: 2026-12-04T20:53:28.231Z
updated_at: "2026-12-06T06:08:30.886Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-monitoring
estimate_hours: 6

dependencies: ["1540"]
done_forced: "false"
done_reason: unforced close
---

## 1541. Reconcile campaign monitoring and opt-in scheduler ticks

### Background

I67 recurrence must share the same lifetime activation and distinguish candidate success from adopted outcomes. Implements: R5 — Monitor through owners without adopting or recursively activating; R6 — Pause stop and expire without losing active child ownership; R7 — Recur only through explicitly configured scheduler jobs; R8 — Preserve standalone improvement and prove installed campaign operation. apps/server/src/serve.ts:299 owns scheduler registration and :394 owns configured job enqueue; docs/design/server-contracts.md:67 names bootstrap.scheduler as the sole recurring-command configuration owner.

Depends on activation and child-dispatch tasks; existing I66 outcome recording and canary settlement remain separate owners. Campaign monitoring is not allowed to call adoption, I66 record mode or the retired evolution.cycle.

Rubric: parent E22 D3 L3 C1 R1 = 30. This child E6 D1 L2 C1 R1 = 11; recurring reconciliation/owner-state projection is an observable capability distinct from dispatch. Bundle its scheduler guidance and installed end-to-end evidence rather than filing docs-only or integration-only tasks.

### Requirements

- [x] R1. Reconcile bounded native child, I66 decision and existing canary evidence into explicit pending-decision, adopted, rejected, no-improvement, inconclusive and cleanup states without performing adoption or SIM writes.
- [x] R2. Release or retain claims only through the documented terminal/decision/cleanup rules; allow non-spending monitoring after exhaustion/expiry and block recursive activation or automatic gate answers.
- [x] R3. Support opt-in recurring ticks through existing bootstrap.scheduler.jobs with stable activation identity and finite command timeout; supply inert safe guidance without enabling, installing or editing a live scheduler/config.
- [x] R4. Deliver installed-package repeatable concurrency/restart/full-flow evidence and preserve standalone JSON/YAML experiments and unrelated scheduler jobs.

### Acceptance Criteria

- [x] AC1 — Monitor through owners without adopting or recursively activating (req: R1;R2)
- [x] AC2 — Pause stop and expire without losing active child ownership (req: R2)
- [x] AC3 — Recur only through explicitly configured scheduler jobs (req: R3)
- [x] AC4 — Preserve standalone improvement and prove installed campaign operation (req: R4)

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

Slice 3 of ADR-158 / design §6: owner-evidence monitoring, guarded claim settlement and inert
recurrence guidance.

**Change map**

- `packages/app/src/improvement-campaign/monitor.ts` (new) — `ImprovementCampaignMonitor.project`.
  Read-only projection over the OWNERS: the native `runs` row (`RunDao.traceRowById`), the I66 trial
  ledger (`EvolutionTrialDao.listForProposal`) and the proposal's own status
  (`EvolutionProposalDao.findById`). Outcomes: `running`, `paused`, `cleanup-pending`,
  `awaiting-decision`, `adopted`, `rejected`, `no-improvement`, `inconclusive`, `blocked`.
  The only write is claim settlement, and it is deliberately narrow:
  - a live/paused child, a foreign workflow owning the reserved id, missing metadata, or a bare
    `failed` without a recorded outcome ⇒ **retain** (uncertainty keeps the proposal owned, which is
    what blocks a replacement experiment);
  - a `done` child with no I66 evidence ⇒ `awaiting-decision`, **retain** — an experiment result is
    not an adoption;
  - a matching I66 decision (`promoted`/`pr-opened` ⇒ adopted; `rejected`/`reverted` ⇒ rejected) or a
    decided proposal status ⇒ settle (close) without the campaign applying source, writing SIM,
    settling a canary or opening a PR;
  - a `stop` that observes the child terminal ⇒ `cleanup-pending` + close, releasing the claim
    without inventing an outcome; a stop with the child still live ⇒ `cleanup-pending` + retain.
- `packages/app/src/improvement-campaign/dispatch.ts` — `tick` runs the monitor after its reconcile
  pass and returns `monitoring: CampaignMonitorRow[]`. Monitoring therefore always runs, including
  after exhaustion/expiry where admission is impossible: reconciling existing ownership stays
  available and non-spending (`spending: false`, `admitAllowed` reported).
- `packages/app/src/index.ts` — monitor/dispatch types and classes exported.
- `docs/design/measured-improvement-campaigns.md` §10 — inert `bootstrap.scheduler.jobs` guidance
  (`operation: tick`, exact `activationId`, finite timeout, no candidate text), explicitly not
  shipped in any default and not inserted into a live config.
- Tests: `packages/app/tests/improvement-campaign/monitor.test.ts` (real SQLite + real project dir):
  live child keeps its claim; a done child without a decision awaits adoption; an I66 adoption
  decision settles without spending; a rejected decision settles while a bare failure does not; a
  foreign workflow blocks; a paused child is never answered; stop → `cleanup-pending` close with the
  claim released and no invented outcome; monitoring after expiry is non-spending and admits nothing;
  repeated ticks never recruit a second child nor reactivate the lifetime; a proposal decided by its
  own status settles without a trial row.

**Why these choices.** Settlement is the one place where a campaign could quietly overreach, so the
default for every ambiguous state is `retain`, and the evidence that releases a claim must be a
decision the I66 owner already recorded. "Child done" is reported as `awaiting-decision` on purpose:
treating it as success would let a failed improvement close its own claim and free the proposal for
another experiment. Cancellation is reported as requested-vs-observed rather than as cleanup the
campaign cannot see, and a stop settles only a genuinely terminal child.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/improvement-campaign/monitor.ts:94` monitor projects native child + I66 decision without adoption; tests `packages/app/tests/improvement-campaign/monitor.test.ts:166`, `packages/app/tests/improvement-campaign/monitor.test.ts:177`, `packages/app/tests/improvement-campaign/monitor.test.ts:188`, `packages/app/tests/improvement-campaign/monitor.test.ts:202`, `packages/app/tests/improvement-campaign/monitor.test.ts:319` |
| R2 | MET | claim release/retain rules in `packages/app/src/improvement-campaign/monitor.ts:94`; tests `packages/app/tests/improvement-campaign/monitor.test.ts:238`, `packages/app/tests/improvement-campaign/monitor.test.ts:257`, `packages/app/tests/improvement-campaign/monitor.test.ts:274`, `packages/app/tests/improvement-campaign/monitor.test.ts:293`, `packages/app/tests/improvement-campaign/monitor.test.ts:308`, `packages/app/tests/improvement-campaign/monitor.test.ts:228` |
| R3 | MET | inert scheduler snippet `docs/design/measured-improvement-campaigns.md` §10; stable activation identity via `activationId` var `config/workflows/improvement-campaign.yaml`; no live scheduler edited |
| R4 | MET | Real-CLI heavy E2E `apps/cli/tests/workflow/improvement-campaign-cli-e2e.heavy.test.ts:66` passes unsandboxed (`bun test tests/commands/workflow/job-await.heavy.test.ts tests/workflow/improvement-campaign-cli-e2e.heavy.test.ts` → 3 pass 0 fail): PATH without `spur`, 2 concurrent CLI ticks → exit 0/0, 1 admission, counters {e:1,a:2}; real async child `camp-2-…-1` reached `failed` (absent executor, no model work); monitor/cleanup ticks exit 0; final state `closed`; target and proposal unchanged. Receipt `.spur/run/improvement-campaign-cli-e2e-receipt.json`. Standalone `packages/app/tests/workflow/measured-improvement-*` unchanged and green |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Monitor through owners without adopting or recursively activating | MET | test | `packages/app/tests/improvement-campaign/monitor.test.ts:188`, `packages/app/tests/improvement-campaign/monitor.test.ts:202`, `packages/app/tests/improvement-campaign/monitor.test.ts:308` |
| Pause stop and expire without losing active child ownership | MET | test | `packages/app/tests/improvement-campaign/monitor.test.ts:238`, `packages/app/tests/improvement-campaign/monitor.test.ts:274`, `packages/app/tests/improvement-campaign/monitor.test.ts:293` |
| Recur only through explicitly configured scheduler jobs | MET | command | `git diff --name-only bc5a4259f -- apps/server/src/serve.ts packages/app/src/services/scheduler-custom-job-service.ts` → 0 files (no scheduler registration changed, including this verify's fixes); inert snippet `docs/design/measured-improvement-campaigns.md` §10 |
| Preserve standalone improvement and prove installed campaign operation | MET | test | `apps/cli/tests/workflow/improvement-campaign-cli-e2e.heavy.test.ts:66` (pass, receipt `.spur/run/improvement-campaign-cli-e2e-receipt.json`); `packages/app/tests/workflow/measured-improvement-*` green |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Findings**

- P3 (accepted, scoped) — the projection reads I66 trial and proposal status evidence; canary
  settlement receipts are not consulted because no campaign child produces one in v1 (the measured
  loop is not a canary). The projection reports "no evidence" rather than inferring, which keeps the
  omission visible instead of silent.
- P3 (accepted) — a `stop` whose `cancelChild` is the default `RunDao.cancelRun` observes a
  finalized run row, so the claim closes as `cleanup-pending` with a detail stating that process
  cleanup is the native owner's report. A composition root that injects `WorkflowAppService.cancel`
  gets the pid-level cancel without changing this contract.
- P3 (accepted) — settlement closes a claim but does not touch the campaign's reserved counters:
  reservations are deliberately nonrefundable (ADR-158 consequence), so monitoring never frees
  budget.
- P4 (informational) — `admitAllowed` is informational; the admission decision remains the domain
  bracket's, so a stale projection can never authorize a spend.

## Residual risk

- Installed-package evidence is the real-SQLite E2E suite, not a live scheduler tick: no real
  background job was created or enabled, which is the design's own constraint (a scheduler must be
  explicitly configured by an operator, and enabling one is outside this task).
- A child launched by `dispatch` in production would write its own receipts; this slice reads the run
  row and I66 ledger rather than child receipt files, so a child that records a decision only in its
  own artifacts would read as `awaiting-decision` (retained) until I66 records the outcome — the
  conservative direction.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T18:43:45.920Z todo → wip (system)
- 2026-12-05T18:44:39.503Z wip → testing (system)
- 2026-12-05T18:44:41.278Z testing → done (system)

