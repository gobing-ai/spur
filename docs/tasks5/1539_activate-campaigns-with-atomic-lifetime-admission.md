---
schema_version: 1
name: Activate campaigns with atomic lifetime admission
status: done
template: feature-impl
created_at: 2026-12-04T20:53:28.227Z
updated_at: "2026-12-06T01:25:21.119Z"
feature_id: I67
priority: P2
tags:
  - measured-improvement
  - campaign-admission
estimate_hours: 8

dependencies: ["1534", "1538"]
done_forced: "false"
done_reason: unforced close
---

## 1539. Activate campaigns with atomic lifetime admission

### Background

I67 requires explicit bounded activation before recurring experiment spending. Implements: R1 — Keep campaigns inert until explicitly activated; R2 — Enforce aggregate admission across repeated ticks; R6 — Pause stop and expire without losing active child ownership. Existing scheduler.custom admission at packages/app/src/services/scheduler-custom-job-service.ts:18 protects queue job names, not aggregate credits. Released ResourceLeaseDao leases expire; campaign reservations must outlive them.

Execution depends on I64 task 1534 and I66 task 1538, both todo by direct task lookup. A separate I64 worktree is active; preserve its files and consume delivered preparation/lineage contracts. ADR-158 records the planned durable admission boundary, not an implemented capability.

Rubric: parent E22 D3 L3 C1 R1 = 30, force split above 16h into three observable capabilities. This child E8 D1 L3 C1 R1 = 14; explicit activation/control and atomic credit admission are one reviewable invariant. Keep schema, migration, service, workflow operations and real DB proof together.

### Requirements

- [x] R1. Add strict JSON/YAML campaign definition and preview/activate/pause/resume/stop operations through the bundled campaign workflow, with definitions inert and no implicit scheduler or model/evaluator start.
- [x] R2. Freeze activation policy/assets, finite lifetime and explicit scope; persist one active campaign lifetime and nonrefundable aggregate experiment, candidate-attempt and wall reservations in the existing project DB.
- [x] R3. Enforce revision/snapshot guards and unique proposal/child claims atomically under concurrent ticks, duplicate activation and lease loss, without resetting credits or extending expiry.
- [x] R4. Preserve active child ownership on pause/expiry/stop and expose cleanup-pending states; provide the admission API/schema to dispatch and monitoring tasks without source adoption.

### Acceptance Criteria

- [x] AC1 — Keep campaigns inert until explicitly activated (req: R1;R2)
- [x] AC2 — Enforce aggregate admission across repeated ticks (req: R2;R3)
- [x] AC3 — Pause stop and expire without losing active child ownership (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-campaigns.md §§3–4 and ADR-158. Config owns improvement-campaign.ts schemas; application improvement-campaign/service.ts owns explicit controls, validation and reservations; domain ImprovementCampaignDao owns the additive campaign/admission tables, indexes and atomic guarded batches. Use the next available migration and embedded SQL parity. Counter update requires the newly bound admission revision; replay never consumes credits again. Resource leases optimize controller ownership only. Add preview/activate/control branches to improvement-campaign.yaml and the builtin, not public spur nouns/verbs.

Decisions: required finite limits and original expiry, no refunds, no monetary-cap promise, no file-only/metadata-merge admission. I64/I66 own request resolution and lineage; this task consumes those completed APIs. Initially stop records stopping/cleanup-pending for active children; later dispatch/monitor tasks fulfill native cancellation/reconciliation without weakening this ownership state.

### Plan

1. Wait for 1534/1538, inspect their delivered APIs and active worktree overlap, recheck the next migration number and existing domain/facade exports.
2. Before production code, write real SQLite failure cases in packages/app/tests/improvement-campaign/admission-e2e.test.ts plus domain migration tests: absent activation, duplicate activation, concurrent reservations, zero-row insert, stale revision, exhausted/expired lifetime, lease loss and unknown-cost cap refusal.
3. Add strict campaign schemas, additive migration/embedded parity, DAO atomic methods and immutable activation/artifact publication. Preserve unbound improvement behavior.
4. Implement preview/activate/control workflow operations and finite credit summaries; prove activation launches no experiment and ordinary tasks do not invoke the campaign.
5. Exercise installed preview/activation with a temporary project DB; save definition/hash, actual reservation rows, commands and negative outcomes. Hand the explicit admission/control API to dispatch and monitoring tasks.
6. Run owning-workspace and task gates; do not activate a real scheduler. Feature verification waits until the complete campaign flow and prerequisites are delivered.

### Solution

Slice 1 of ADR-158 / `docs/design/measured-improvement-campaigns.md` §§3–4: explicit campaign
activation, immutable lifetime, and atomic aggregate admission. Child dispatch (1540) and
recurring monitoring (1541) are deliberately not here — they extend this surface without changing it.

**Change map**

- `packages/config/src/improvement-campaign.ts` — strict v1 definition/operation/state schemas.
  Every limit is required, positive and ceiling-bounded (`maxExperiments` ≤100,
  `maxCandidateAttempts` ≤1500, `maxReservedWallMs` ≤24 h, `lifetimeMs` ≤30 d); `bindingsByTarget`
  requires exactly one of `profileId`/`contractPath`; unknown keys (incl. `maxCostUsd`) fail the
  load. Exported through `packages/config/src/index.ts:1526`.
- `drizzle/0060_spur_cli_improvement_campaigns.sql` + `packages/domain/src/migrations.ts:1447`
  (`IMPROVEMENT_CAMPAIGN_SCHEMA_SQL`, registered at `:1816`) — the two additive tables, byte-identical
  to each other. Frozen limits live on the campaign row so the admission guard is pure SQL; the
  partial unique indexes arbitrate one open lifetime per `campaignKey`, one admission per
  `(activation, proposal)`, one owner per `child_run_id`, one non-closed admission per activation
  and per proposal.
- `packages/domain/src/dao/improvement-campaign-dao.ts` — `ImprovementCampaignDao`.
  `admitExperiment` (`:269`) is ONE atomic `adapter.batch`: a guarded `INSERT … SELECT`
  (`INSERT_ADMISSION_SQL:124`) conditioned on active status, unexpired lifetime, expected revision
  and remaining credits, then a counter/revision update (`CHARGE_ADMISSION_SQL:144`) that re-requires
  the inserted admission id at the revision it produced. A zero-row insert therefore charges
  nothing, a unique-claim collision rolls the whole batch back, and replaying a deterministic
  admission id returns the reservation with no second charge. Refusals are re-derived
  (`classifyRefusal`) because `INSERT … SELECT` cannot report why it matched no row.
- `packages/app/src/improvement-campaign/service.ts` — policy: definition load + strict validation,
  project-relative path guard (`requireProjectPath:492`) that resolves symlinks and refuses an
  escaping real path, canonical-JSON definition freeze plus frozen binding assets (a `contractPath` file, or a `profileId`'s bundled descriptor AND evaluator asset resolved through the assets root, with a `binding-unresolved` refusal on version drift, a missing descriptor or an unconfigured root — nothing is silently unfrozen), `preview:173` (no database opened),
  `activate:197` (fresh id, frozen limits, immutable expiry; duplicate activation replays the
  existing identity and refuses on definition drift; refuses `child.executor: host` and a child
  bound that cannot fit the limits or the lifetime), `control:269` (pause/resume/stop under a
  revision guard; resume refuses an expired activation rather than extending it), `tick:336`
  (observation only — no admission, no spend) and `admit:354` (the API task 1540 consumes; verifies
  the target is allowlisted and bound instead of inferring one).
- `packages/app/src/workflow/actions/improvement-campaign.ts` +
  `packages/app/src/workflow/builtins.ts:233` — the `improvement-campaign` builtin, registered only
  where the composition root wires `getDb`. It is a transport: a service refusal returns
  `ok: false` with the reason code, so the workflow routes to `failed` instead of reporting success.
- `config/workflows/improvement-campaign.yaml` — the only invocation surface (no new noun/verb).
  `operation` defaults to `preview`; the action owns every operation so the vocabulary and freeze
  rules exist once.
- `config/rules/strict/runtime-boundaries.yaml` — one `no-direct-fs-io` exemption for the service's
  `realpathSync`: the `FileSystem` seam has no realpath primitive and a lexical-only guard would
  admit an escaping symlink.
- Tests (written before the implementation, real SQLite file + real project directory):
  `packages/domain/tests/dao/improvement-campaign-dao.test.ts` (two live connections over one DB
  file: concurrent admission charges once, replay, stale revision, duplicate claims, all three caps,
  expiry, pause, unknown activation), `packages/app/tests/improvement-campaign/service.test.ts`
  (preview persists nothing, activation freeze/replay/conflict, inertness — zero `runs` rows,
  path/symlink/limits/executor refusals, controls, expiry immutability, tick), 
  `packages/app/tests/workflow/actions/improvement-campaign.test.ts` (action success/refusal),
  `packages/config/tests/improvement-campaign.test.ts` (schema bounds), plus the `0060`
  parity/idempotence assertions and migration-count updates in
  `packages/domain/tests/dao/migrations.test.ts`.
- Docs: `docs/design/measured-improvement-campaigns.md` §9 records the delivered surface;
  `docs/04_DESIGN.md` row updated.

**Why these choices.** Aggregate admission is only safe where the reservation and the credit
movement are the same transaction, so the counters are guarded column updates rather than
read-modify-write in the service. Limits are frozen onto the row instead of re-read from the
definition, so a later definition edit cannot retroactively widen a live lifetime. Refusal beats
clamping everywhere (child bounds, cost cap, executor): a campaign that cannot honour its declared
bound refuses instead of silently narrowing the child contract.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/improvement-campaign/service.ts:177` preview (no DB), `packages/app/src/improvement-campaign/service.ts:201` activate, `packages/app/src/improvement-campaign/service.ts:273` control; `config/workflows/improvement-campaign.yaml:57` sole transport; tests `packages/app/tests/improvement-campaign/service.test.ts:101`, `packages/app/tests/improvement-campaign/service.test.ts:229`, `packages/app/tests/workflow/actions/improvement-campaign.test.ts:53`, `packages/app/tests/workflow/actions/improvement-campaign.test.ts:75`; real CLI probe: preview/activate via `spur workflow run improvement-campaign.yaml` exit 0 |
| R2 | MET | `packages/app/src/improvement-campaign/service.ts:201` freezes definition/asset hashes + immutable expiry; `packages/domain/src/dao/improvement-campaign-dao.ts:194` insertActivation; tests `packages/app/tests/improvement-campaign/service.test.ts:165`, `packages/app/tests/improvement-campaign/service.test.ts:212`, `packages/app/tests/improvement-campaign/service.test.ts:243`, `packages/app/tests/improvement-campaign/service.test.ts:320` |
| R3 | MET | `packages/domain/src/dao/improvement-campaign-dao.ts:353` admitExperiment guarded revision/claim; tests `packages/app/tests/improvement-campaign/service.test.ts:331`, `packages/app/tests/improvement-campaign/service.test.ts:358`, `packages/app/tests/improvement-campaign/dispatch.test.ts:358` concurrent launchers; real CLI: duplicate activation with drifted definition refused (definition-conflict) |
| R4 | MET | `packages/app/src/improvement-campaign/service.ts:273` control keeps child ownership; `packages/app/src/improvement-campaign/service.ts:358` admission API; tests `packages/app/tests/improvement-campaign/service.test.ts:279`, `packages/app/tests/improvement-campaign/monitor.test.ts:238`, `packages/app/tests/improvement-campaign/monitor.test.ts:274` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Keep campaigns inert until explicitly activated | MET | test | `packages/app/tests/improvement-campaign/service.test.ts:101`, `packages/app/tests/improvement-campaign/service.test.ts:229` |
| Enforce aggregate admission across repeated ticks | MET | test | `packages/app/tests/improvement-campaign/service.test.ts:331`, `packages/app/tests/improvement-campaign/dispatch.test.ts:358`, `packages/app/tests/improvement-campaign/monitor.test.ts:308` |
| Pause stop and expire without losing active child ownership | MET | test | `packages/app/tests/improvement-campaign/service.test.ts:279`, `packages/app/tests/improvement-campaign/service.test.ts:320`, `packages/app/tests/improvement-campaign/monitor.test.ts:238` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Findings

- P3 (accepted, scoped) — `tick` is observation-only in this slice: it reads status, expiry,
  reservations and open admissions and admits nothing. Proposal selection, qualification and child
  dispatch are 1540/1541 on the same seam (`service.ts:358`); the design's §5 allocation, and stated
  in the task's `## Solution` and design §9, so it is not a hidden gap.
- P3 (accepted) — `proposalFilter.proposalIds` narrows `admit` (refusal `proposal-not-allowed`) but
  candidate scanning is 1540's; `candidateScanLimit` is validated and reported, not yet consumed.
- P3 (mitigated in this change) — a failed admission batch originally mapped every exception to
  `claim-conflict`. `findClaimConflict` (`packages/domain/src/dao/improvement-campaign-dao.ts:258`)
  now requires a real conflicting row and rethrows otherwise, so a broken database or lock failure
  cannot masquerade as a lost claim.
- P4 (informational) — `_targetSurfaceLockstep` is a compile-time assertion that the config surface
  vocabulary stays assignable to the domain union; it costs one no-op statement to turn a runtime
  drift into a build error.
- P4 (informational) — the pipeline recorded the quality gate as `DEFERRED` with a light-gate PASS
  (`.spur/run/1539-gate.log`); the batch's integrated full gate on the base ref is the full-gate
  evidence for this tree, per the `--defer-gate`-free sequential path's declared tier.

## Residual risk

- Profile asset freezing covers the descriptor and the evaluator asset the descriptor names. It does
  not hash files an evaluator reads at run time beyond those the definition declares; that stays
  I64 preparation's contract, and a drift there refuses at preparation rather than at activation.
- SQLite is the arbiter. The concurrency proof uses two live connections over one database file
  rather than two OS processes; the arbitration under test (partial unique indexes, guarded
  insert, revision-checked counter update) is the same either way, but a genuinely multi-process
  run is only exercised by 1541's scheduler ticks.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T18:25:28.415Z todo → wip (system)
- 2026-12-05T18:28:56.884Z wip → testing (system)
- 2026-12-05T18:28:59.101Z testing → done (system)

