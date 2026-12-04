---
schema_version: 1
name: Record evidence-qualified improvement outcomes idempotently
status: todo
template: feature-impl
created_at: 2026-12-04T20:21:36.947Z
updated_at: "2026-12-04T20:23:14.108Z"
feature_id: I66
priority: P2
tags:
  - measured-improvement
  - outcome-recording
estimate_hours: 8

dependencies: ["1537"]
---

## 1538. Record evidence-qualified improvement outcomes idempotently

### Background

I66 must distinguish actually adopted improvements from candidate wins and persist one justified decision across retries. Implements: R3 — Keep experiment winners separate from verified adoption; R4 — Record separately verified adoption once; R5 — Record only justified terminal rejection; R6 — Refuse conflicting or changed outcome evidence; R7 — Preserve optional lineage compatibility and installed operation.

Current recordTrial generates a new id at packages/app/src/services/evolution-service.ts:345; recordWithStatus atomically writes at packages/domain/src/dao/evolution-trial-dao.ts:138, without deduplication. Current finalization at packages/app/src/workflow/actions/measured-improvement.ts:1059 permits an unchanged incumbent, so done is not adoption. Depends on the preceding lineage task and its I64/I625 prerequisites.

Rubric: parent E16 D2 L3 C1 R1 = 23. This child E8 D1 L3 C1 R1 = 14; keep evidence validation, deterministic identity, atomic DAO write and crash-recovery proof in one review/rollback unit. Separate schema/service/transport tasks would duplicate this invariant.

### Requirements

- [ ] R1. Add explicit record-only mode to the existing improvement skill/workflow, consuming strict bound experiment/lineage evidence without entering optimization, modifying source or recording per-candidate trials.
- [ ] R2. Record promoted only for a final-validated meaningfully improved winner whose separately adopted bytes pass the explicit post-adoption verification check with stable target hashes; accept justified terminal rejection only with conclusive independent evidence and root cause.
- [ ] R3. Add EvolutionService.recordMeasuredOutcome and guarded domain operations using a deterministic trial primary key plus canonical decision fingerprint, one atomic trial/status write and no migration or raw DB callers.
- [ ] R4. Make interrupted/concurrent retries return one original decision without extending cooldown or overwriting newer proposal state; conflicting payloads, stale proposals and invalid evidence create no new writes.
- [ ] R5. Preserve existing unkeyed recordTrial/manual/canary semantics and memory categories; ship real SQLite and installed-package E2E artifacts plus usage guidance.

### Acceptance Criteria

- [ ] AC1 — Keep experiment winners separate from verified adoption (req: R1;R2)
- [ ] AC2 — Record separately verified adoption once (req: R2;R3;R4)
- [ ] AC3 — Record only justified terminal rejection (req: R2;R3)
- [ ] AC4 — Refuse conflicting or changed outcome evidence (req: R3;R4)
- [ ] AC5 — Preserve optional lineage compatibility and installed operation (req: R1;R5)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
