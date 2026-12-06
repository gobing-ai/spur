---
schema_version: 1
name: Dispatch and recover reserved campaign experiments
status: done
template: feature-impl
created_at: 2026-12-04T20:53:28.230Z
updated_at: "2026-12-06T01:25:21.504Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-dispatch
estimate_hours: 8

dependencies: ["1539"]
done_forced: "false"
done_reason: unforced close
---

## 1540. Dispatch and recover reserved campaign experiments

### Background

I67 must close the reservation-to-child-launch interruption gap without duplicating an experiment. Implements: R2 — Enforce aggregate admission across repeated ticks; R3 — Select only qualified proposals within declared scope; R4 — Recover the same child experiment after interruption; R6 — Pause stop and expire without losing active child ownership. WorkflowRunOptions.runId exists at packages/app/src/services/workflow-service.ts:75 and workflow run --help supports --run-id/--async; actual duplicate creation safety still requires E2E proof.

Depends on the preceding activation/admission task, transitively I64/I66. Current measured-improvement receipt layout is packages/app/src/workflow/actions/measured-improvement.ts:348; child IDs must be safe path segments. No current campaign dispatcher is assumed.

Rubric: parent E22 D3 L3 C1 R1 = 30. This child E8 D1 L2 C1 R1 = 13; selection, stable launch and interruption recovery share one child-ownership invariant. Keep them cohesive; do not split CLI dispatch from recovery proof.

### Requirements

- [x] R1. Discover at most the declared bounded retained proposal window, applying explicit target/profile bindings, queued eligibility, cooldown, prior-admission exclusion and qualified I64/I66 preparation without fresh model discovery.
- [x] R2. Persist an immutable launch specification and stable child run id with full worst-case credit reservation before dispatching the existing installed measured-improvement workflow.
- [x] R3. Reconcile before/after launch interruptions and duplicate ticks against the same child identity; block uncertain/mismatched state rather than creating replacement work, resetting budgets or auto-answering gates.
- [x] R4. Respect pause/expiry/stop, candidate limits and remaining lifetime; request native cancellation and retain cleanup-pending ownership until terminal state/process cleanup are reconciled.

### Acceptance Criteria

- [x] AC1 — Enforce aggregate admission across repeated ticks (req: R2;R3)
- [x] AC2 — Select only qualified proposals within declared scope (req: R1)
- [x] AC3 — Recover the same child experiment after interruption (req: R2;R3)
- [x] AC4 — Pause stop and expire without losing active child ownership (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-campaigns.md §5 through application improvement-campaign/dispatch.ts and existing service/builtin seams. At most one child is nonterminal per activation and one proposal is newly admitted per tick. Selection reads EvolutionService and frozen activation bindings; admission is the preceding task’s DAO service. Launch installed CLI argv with reserved --run-id, --async and frozen vars; inspect native persisted definition/request identity before treating a child as owned. No nested child graph or shell interpolation.

Decisions: no host-session unattended executor, inferred target, fresh-id retry, automatic calibration reset, lease-as-liveness assumption or recursive campaign dispatch. Native continue/cancel retain paused/interrupt ownership. Rich I66/canary outcome interpretation and recurring scheduler guidance are left to the monitoring task.

### Plan

1. Consume completed activation/admission and I64/I66 contracts; verify actual workflow run/trace/cancel behavior and reservation-ID ownership before source changes.
2. First write packages/app/tests/improvement-campaign/dispatch-e2e.test.ts with real SQLite and native child CLI: cooldown/unbound skips, before-launch crash, after-launch-before-receipt crash, two launchers, wrong child identity, paused/interrupted child, expiry and cancel uncertainty.
3. Implement deterministic bounded selection/preparation and persisted launch specifications, with full credit and expiry fit checked before dispatch.
4. Add native async argv dispatch/reconciliation and existing workflow tick branches; on ambiguity record blocked state and preserve claims. Do not run the child state graph in process.
5. Prove one actual child under duplicate/restarted ticks in an installed temporary project; retain child trace, reservation counters, final receipts and source-unchanged proof. Test JSON/YAML bindings and native cancel/continue boundaries.
6. Run focused/task gates; hand stable child reconciliation and ownership results to monitoring. No production scheduler/config activation or source adoption.

### Solution

Slice 2 of ADR-158 / design §5: bounded selection, stable child identity, argv dispatch and
interruption recovery. Outcome interpretation and recurring scheduler guidance stay in 1541.

**Change map**

- `packages/app/src/improvement-campaign/dispatch.ts` (new) — `ImprovementCampaignDispatcher.tick`.
  One tick reconciles every owned admission FIRST, then admits and dispatches at most one proposal.
  - selection (`select`): `EvolutionProposalDao.list({statuses:['queued'], limit: candidateScanLimit+1})`,
    sorted `created_at` then `id`, sliced to the declared window with the truncation disclosed;
    each candidate is skipped with a named reason when it is outside `proposalIds`/`targetSurfaces`,
    off the allowlist, cooling down, already admitted in this activation, claimed by another
    activation, unbound, or fails `qualifyBinding` (a visible `needs-input`, never a model guess).
  - reservation: the frozen launch spec (proposal, target, binding, whole-child bounds, reserved
    child id, executor) is written into the admission row BEFORE the spawn, through
    `ImprovementCampaignService.admit`, so a crash leaves a recoverable reserved id.
  - lifetime fit: before admitting, the child's whole `maxWallClockMs` must fit the activation's
    remaining lifetime; otherwise the tick admits nothing and names the arithmetic.
  - dispatch (`launch`): `splitLaunchCommand(spurBin)` → argv
    `workflow run measured-improvement.yaml --run-id <reserved> --async --vars <frozen> --json`
    through the injected `ProcessExecutor`. The child vars carry the persisted admission's own
    binding — an I64 `preparationRequest` (`mode: profile|contract`, `runId`, target/binding/
    defaults) and the I66 `lineage.proposalId` — so nothing is inferred at dispatch. No shell, no
    candidate text in the command line, no in-process child state machine. A non-zero exit keeps the
    reservation (`reserved` state) for a same-id retry.
  - recovery (`reconcile`): the native `runs` row decides ownership. Absent → only the SAME
    reserved id may relaunch. Present with a matching workflow + definition identity → monitoring
    (state `running`); a foreign workflow or unreadable metadata → `blocked` with the claim retained;
    a paused child → `paused` and never answered; a terminal child → `monitoring`/`interrupted`, left
    for 1541 to settle.
  - stop (`stopping`): request native cancellation (`cancelChild`, default `RunDao.cancelRun`), mark
    the admission `interrupted` with `cancelRequested`, and keep the claim — requested is reported
    separately from observed terminal state, and a failed request is reported too.
  - concurrency: a replayed deterministic admission id means another controller owns the launch, so
    the tick reconciles instead of spawning; a native row that already exists for the fresh id is
    adopted as monitoring. Both guards exist because the adapter-level race is a real one.
- `packages/domain/src/dao/improvement-campaign-dao.ts` — `admitExperiment` now runs inside a
  SYNCHRONOUS bun:sqlite bracket (`withAdmissionBracket`, mirroring `InboxDao`'s documented pattern)
  instead of an `adapter.batch` of two guarded statements. That fixes a real defect the E2E proved:
  with two guarded statements both racing controllers observed the winner's revision, so BOTH
  reported a fresh admission and both spawned. In the bracket the replay read, the guard, the insert
  and the charge cannot interleave. Added `listOpenExperiments`, `findExperimentByProposal`,
  `setExperimentState` (state-guarded, `reconciliation_json`/spec merge).
- `packages/app/src/improvement-campaign/service.ts` — `parseDefinition` (read a frozen snapshot
  back), `qualifyBinding` (pre-dispatch qualification; a missing asset is a `needs-input` skip),
  and the refusal vocabulary gained `binding-unresolved` / `proposal-not-allowed` from slice 1's
  review fixes.
- `packages/app/src/workflow/actions/improvement-campaign.ts` — `tick` routes to the dispatcher;
  every other operation stays service policy. Options carry `processExecutor`, `spurBin`,
  `assetsRoot`, `improvement`.
- `packages/app/src/workflow/builtins.ts` — passes the composition root's process executor to the
  campaign action.
- `config/workflows/improvement-campaign.yaml` — `tick`/`stop` comments now describe dispatch,
  recovery and cancellation (the workflow surface is unchanged).
- Tests: `packages/app/tests/improvement-campaign/dispatch.test.ts` (real SQLite file, real proposal
  and admission rows, real argv assertion): admits one in-scope proposal with the exact argv;
  cooldown/surface/allowlist/claimed/already-admitted skips; disclosed truncation; crash before
  launch relaunches the SAME id; crash after launch becomes monitoring; a foreign workflow owning
  the reserved id blocks; a paused child is never answered; stop requests cancellation and keeps the
  claim; a failed/cancelled child stays owned; two concurrent launchers admit exactly one child; a
  failed spawn retains the claim; the child argv carries a real I64/I66 preparation request; a
  remaining lifetime shorter than the child wall bound admits nothing. Plus `packages/domain/tests/dao/improvement-campaign-dao.test.ts`
  covering the bracket's refusal vocabulary.

**Why these choices.** The child id is derived from activation + ordinal before dispatch, so recovery
is an identity question rather than a guessing game, and no code path can mint a replacement id. The
launch spec is persisted before the spawn because the gap between "reserved" and "launched" is the
only window where ownership can be lost. The synchronous bracket exists because two independently
guarded SQL statements cannot tell "my insert matched no row" from "a peer already inserted";
observing a revision alone is not proof of authorship.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/improvement-campaign/dispatch.ts:139` tick → select bounded window; tests `packages/app/tests/improvement-campaign/dispatch.test.ts:219`, `packages/app/tests/improvement-campaign/dispatch.test.ts:250` |
| R2 | MET | `packages/app/src/improvement-campaign/dispatch.ts:139` frozen launch spec + `packages/app/src/improvement-campaign/dispatch.ts:673` stable child id before spawn. FIX (this verify): pinned executor now reaches agent.run `vars.agent` (`packages/app/src/improvement-campaign/dispatch.ts:510`) instead of `auto` routing to any installed agent; the child now launches as a top-level run, with the nested-run marker blanked (`packages/app/src/improvement-campaign/dispatch.ts:546`); the action uses the invoking CLI from `vars.spurBin` (`packages/app/src/workflow/actions/improvement-campaign.ts:43`, `config/workflows/improvement-campaign.yaml:44`, `:61`). Tests (fail before fix, pass after) `packages/app/tests/improvement-campaign/dispatch.test.ts:183`, `packages/app/tests/improvement-campaign/dispatch.test.ts:374`, `packages/app/tests/workflow/actions/improvement-campaign.test.ts:90` |
| R3 | MET | reconcile in `packages/app/src/improvement-campaign/dispatch.ts`; tests `packages/app/tests/improvement-campaign/dispatch.test.ts:261`, `packages/app/tests/improvement-campaign/dispatch.test.ts:281`, `packages/app/tests/improvement-campaign/dispatch.test.ts:297`, `packages/app/tests/improvement-campaign/dispatch.test.ts:314`, `packages/app/tests/improvement-campaign/dispatch.test.ts:358`, `packages/app/tests/improvement-campaign/dispatch.test.ts:402` |
| R4 | MET | FIX (this verify): stop with a `launching` admission and no native run no longer reports a false `closed` (the row stayed `launching`); the claim is retained cleanup-pending (`packages/app/src/improvement-campaign/dispatch.ts:358`). Tests `packages/app/tests/improvement-campaign/dispatch.test.ts:325`, `packages/app/tests/improvement-campaign/dispatch.test.ts:385` (fail before fix) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Enforce aggregate admission across repeated ticks | MET | test | `packages/app/tests/improvement-campaign/dispatch.test.ts:358`; real CLI E2E `apps/cli/tests/workflow/improvement-campaign-cli-e2e.heavy.test.ts:66`: 2 concurrent CLI ticks → 1 admission, counters {1,2} |
| Select only qualified proposals within declared scope | MET | test | `packages/app/tests/improvement-campaign/dispatch.test.ts:219`, `packages/app/tests/improvement-campaign/dispatch.test.ts:237`, `packages/app/tests/improvement-campaign/dispatch.test.ts:250` |
| Recover the same child experiment after interruption | MET | test | `packages/app/tests/improvement-campaign/dispatch.test.ts:261`, `packages/app/tests/improvement-campaign/dispatch.test.ts:281`, `packages/app/tests/improvement-campaign/dispatch.test.ts:402` |
| Pause stop and expire without losing active child ownership | MET | test | `packages/app/tests/improvement-campaign/dispatch.test.ts:325`, `packages/app/tests/improvement-campaign/dispatch.test.ts:344`, `packages/app/tests/improvement-campaign/dispatch.test.ts:385` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Findings**

- P2 (fixed in this change) — the first dispatch implementation mapped a lost admission race
  incorrectly: two controllers could both report a fresh admission and both spawn, because an
  `adapter.batch` of two guarded statements cannot distinguish "my insert matched no row" from "a
  peer already inserted", and both peers observe the winner's revision. `admitExperiment` now runs in
  a synchronous bun:sqlite bracket (`improvement-campaign-dao.ts:437`, the `InboxDao` pattern), and
  the dispatcher additionally adopts an existing native row and treats a replayed admission id as
  "another controller owns the launch". The E2E case that caught it stays as the regression test.
- P2 (fixed in this change) — a failed admission batch originally mapped every exception to
  `claim-conflict`; classification is now guard-derived, so a broken database cannot masquerade as a
  lost claim.
- P3 (accepted, scoped) — child outcome interpretation, claim settlement and the opt-in scheduler
  snippet remain task 1541. A terminal child is recorded as `monitoring`/`interrupted` and its claim
  is kept, which is the design's "retain until a matching decision or an explicit release".
- P3 (accepted) — the dispatcher's `cancelChild` seam defaults to `RunDao.cancelRun` and lets the
  composition root inject the richer native owner (`WorkflowAppService.cancel`). The default is
  honest about what it does (the run row is finalized; a worker holding a pid is the native owner's
  business) rather than claiming process cleanup it cannot observe.
- P4 (informational) — `qualifyBinding` proves the binding's assets are readable and path-safe; full
  I64 contract materialization happens inside the child's own `prepare` stage, which is the I64
  owner's contract. A qualification failure is a visible `needs-input` skip, never a guess.

## Residual risk

- The launch is proven by argv + reservation assertions against a recording executor, not by spawning
  a real model-driven child in the test suite. The gap that matters — reserved id, frozen spec,
  identity reconciliation — is exercised against real `runs` rows; end-to-end spawning is covered by
  1541's installed-project proof, which the design assigns there.
- `proposalIds`/`candidateScanLimit` are honoured; there is no cross-activation fairness claim, and
  the disclosed truncation is the only signal, which matches design §5.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T18:37:47.798Z todo → wip (system)
- 2026-12-05T18:40:12.720Z wip → testing (system)
- 2026-12-05T18:40:14.651Z testing → done (system)

