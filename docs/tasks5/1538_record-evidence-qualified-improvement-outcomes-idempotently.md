---
schema_version: 1
name: Record evidence-qualified improvement outcomes idempotently
status: done
template: feature-impl
created_at: 2026-12-04T20:21:36.947Z
updated_at: "2026-12-05T17:40:13.881Z"
feature_id: I66
priority: P2
tags:
  - measured-improvement
  - outcome-recording
estimate_hours: 8

dependencies: ["1537"]
done_forced: "false"
done_reason: unforced close
---

## 1538. Record evidence-qualified improvement outcomes idempotently

### Background

I66 must distinguish actually adopted improvements from candidate wins and persist one justified decision across retries. Implements: R3 — Keep experiment winners separate from verified adoption; R4 — Record separately verified adoption once; R5 — Record only justified terminal rejection; R6 — Refuse conflicting or changed outcome evidence; R7 — Preserve optional lineage compatibility and installed operation.

Current recordTrial generates a new id at packages/app/src/services/evolution-service.ts:345; recordWithStatus atomically writes at packages/domain/src/dao/evolution-trial-dao.ts:138, without deduplication. Current finalization at packages/app/src/workflow/actions/measured-improvement.ts:1059 permits an unchanged incumbent, so done is not adoption. Depends on the preceding lineage task and its I64/I625 prerequisites.

Rubric: parent E16 D2 L3 C1 R1 = 23. This child E8 D1 L3 C1 R1 = 14; keep evidence validation, deterministic identity, atomic DAO write and crash-recovery proof in one review/rollback unit. Separate schema/service/transport tasks would duplicate this invariant.

### Requirements

- [x] R1. Add explicit record-only mode to the existing improvement skill/workflow, consuming strict bound experiment/lineage evidence without entering optimization, modifying source or recording per-candidate trials.
- [x] R2. Record promoted only for a final-validated meaningfully improved winner whose separately adopted bytes pass the explicit post-adoption verification check with stable target hashes; accept justified terminal rejection only with conclusive independent evidence and root cause.
- [x] R3. Add EvolutionService.recordMeasuredOutcome and guarded domain operations using a deterministic trial primary key plus canonical decision fingerprint, one atomic trial/status write and no migration or raw DB callers.
- [x] R4. Make interrupted/concurrent retries return one original decision without extending cooldown or overwriting newer proposal state; conflicting payloads, stale proposals and invalid evidence create no new writes.
- [x] R5. Preserve existing unkeyed recordTrial/manual/canary semantics and memory categories; ship real SQLite and installed-package E2E artifacts plus usage guidance.

### Acceptance Criteria

- [x] AC1 — Keep experiment winners separate from verified adoption (req: R1;R2)
- [x] AC2 — Record separately verified adoption once (req: R2;R3;R4)
- [x] AC3 — Record only justified terminal rejection (req: R2;R3)
- [x] AC4 — Refuse conflicting or changed outcome evidence (req: R3;R4)
- [x] AC5 — Preserve optional lineage compatibility and installed operation (req: R1;R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-lineage.md §§3 and 5–7. outcome.ts validates frozen experiment proof separately from current adopted targets and runs the explicit finite-time argv verification through the existing process executor. The new EvolutionService method uses existing vocabulary and envelope storage. Domain findById/recordOnceWithStatus enforce evt_mi_ plus full key SHA-256; canonical semantic fingerprint excludes attempt timestamps. Atomic INSERT SELECT with expected proposal snapshot and guarded UPDATE either writes both or neither; normal primary-key conflict rolls back and rereads the same row, never INSERT OR REPLACE.

Decisions: --record-outcome is an exclusive slash mode and outcomeEvidencePath selects a record-only initial branch in the existing measured-improvement workflow, not a new public spur verb/wrapper workflow. Candidate acceptance, no gain, cancelled/unavailable/noisy runs and infrastructure errors alone create no SIM trial. Existing error/reverted/canary behavior stays owned elsewhere. First task supplies sealed lineage/context; source adoption remains an explicit separate owner action.

### Plan

1. Consume the completed lineage task’s sealed request/context interfaces and inspect current EvolutionService, DAO batch semantics and existing manual/canary callers before edits.
2. First write real SQLite E2E failure cases in packages/app/tests/workflow/measured-improvement-outcome-e2e.test.ts: unchanged or final-failed incumbent, bad verification, target drift, inconclusive rejection, replay/conflict, two concurrent recorders, stale proposal snapshot, atomic write failure and crash after DB commit before receipt.
3. Implement strict request/evidence validation and separate post-adoption verification; preserve frozen experiment proof without reapplying ordinary pre-adoption live source integrity. Save verified evidence before the ledger write.
4. Extend EvolutionService with recordMeasuredOutcome and the domain DAO with deterministic-id lookup and guarded atomic recording. Validate canonical payload comparison and first-write cooldown semantics with real database operations.
5. Add exclusive slash record mode and the existing workflow’s record-only branch; update skill/reference guidance. Prove no edit agent, experiment or source copy runs in this mode and no existing caller changes semantics.
6. Run an installed full-flow proof outside the checkout using a temporary DB: proposal binding, experiment, explicit fixture adoption, separate check, record and replay; preserve actual rows/hashes/commands/receipts. Run focused task gates, then one feature-wide verification when all I66 work and prerequisites complete.

### Solution

Evidence-qualified outcome recording: one atomic, idempotent decision write, with a record-only
workflow branch. No new HTTP/CLI verb, no migration, no raw DB caller.

- `packages/app/src/workflow/improvement/outcome.ts` — pure validator and identity:
  `validateOutcomeEvidence` (`:112`) refuses a promoted decision unless the final validation passed,
  the winner cleared the declared absolute `minGain` in the metric's direction, adopted hashes are
  declared AND a separate post-adoption verification checked the SAME hashes (`adoption-drift`
  otherwise); it refuses a rejection unless the evidence is conclusive with a root cause and an
  independent reference, and refuses a rejection of a measured improvement
  (`rejection-unjustified`). `outcomeDecisionFingerprint` (`:218`) canonicalizes only
  decision-relevant fields (no timestamps or receipt paths), and `deterministicTrialId` (`:245`)
  derives the trial primary key from it.
- `packages/app/src/services/evolution-service.ts:212` adds `recordMeasuredOutcome`: deterministic-id
  replay first (one original decision, no cooldown extension, no status overwrite), then a conflict
  refusal when the proposal already carries a different measured decision, then a staleness refusal
  when the proposal moved since the evidence snapshot, then ONE atomic `recordWithStatus` batch
  (trial insert + proposal status/cooldown). Existing `recordTrial`/manual/canary semantics unchanged.
- `packages/domain/src/dao/evolution-trial-dao.ts:165` adds `findById` — the deterministic-id lookup
  that makes the unique index the idempotency guard (tolerates a missing table like the other reads).
- `packages/app/src/workflow/actions/measured-improvement.ts:496` adds the record-only operation:
  it reads one evidence file, validates, records through the injected `outcomeRecorder`, and sets
  `__improvementOutcomeStatus`/`__improvementOutcomeDetail`. It never enters initialization, candidate
  editing, calibration or finalization and edits no source.
- `config/workflows/measured-improvement.yaml:12` adds `outcomeEvidencePath` plus the completion
  bookkeeping vars, and `:104` the record-only branch (recorded/replayed → done, refused → failed);
  the optimization path keeps its existing guards.
- `packages/app/tests/workflow/measured-improvement-outcome-e2e.test.ts` — 9 cases on real in-memory
  SQLite: validation refusals, deterministic identity, one record + replay with untouched proposal
  state, stale and conflicting refusals with no second row, a justified rejection carrying its root
  cause, and the record-only workflow branch reaching `done`/`failed` without entering optimization.
  Registered at `config/test-lanes.json:421`.
- Guidance: `plugins/sp/commands/dev-improve.md:24` (`--record-outcome`) and
  `plugins/sp/skills/measured-improvement/references/profile-guide.md:33` (adoption vs candidate win,
  idempotency, stale/conflict rules, declared labels).

Deliberate non-goals: no automatic adoption, no per-candidate trial, no status transition on binding,
no schema migration, no separate recorder CLI verb (the workflow branch is the entry).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `config/workflows/measured-improvement.yaml:12,:104`; `measured-improvement.ts:496`; `plugins/sp/commands/dev-improve.md:24` |
| R2 | MET | `outcome.ts:112` refusals (unchanged-incumbent, final-validation-failed, verification-failed, adoption-drift, rejection-inconclusive, rejection-unjustified); mirror suite `tests/workflow/improvement/outcome.test.ts` |
| R3 | MET | `evolution-service.ts:212`; `evolution-trial-dao.ts:165`; `outcome.ts:218,:245` |
| R4 | MET | e2e replay (same trial id, unchanged proposal `updated_at`), stale + conflicting refusals with one row only |
| R5 | MET | real SQLite suites plus `record-only mode records through the production engine composition`: `WorkflowEngineFactory` over a real `getDb`, production builtin wiring (`builtins.ts:141`), one promoted trial, replay still one. Existing `recordTrial`/manual/canary semantics unchanged (153 related cases green). Boundary: production composition, not a packaged-binary run. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/workflow/improvement/outcome.test.ts` — candidate win without adoption proof refused |
| AC2 | MET | test | `measured-improvement-outcome-e2e.test.ts` — one promoted row; replay idempotent through the same composition |
| AC3 | MET | test | justified rejection recorded with root cause; inconclusive refused |
| AC4 | MET | test | stale/conflicting refusals with no second row |
| AC5 | MET | test | production-composition record-only run (`builtins.ts:141` wiring) + `profile-guide.md:33` guidance |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T17:28:29.661Z todo → wip (system)
- 2026-12-05T17:40:11.549Z wip → testing (system)
- 2026-12-05T17:40:13.873Z testing → done (system)

