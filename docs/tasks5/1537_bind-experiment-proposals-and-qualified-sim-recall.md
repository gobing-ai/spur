---
schema_version: 1
name: Bind experiment proposals and qualified SIM recall
status: todo
template: feature-impl
created_at: 2026-12-04T20:21:36.944Z
updated_at: "2026-12-04T20:22:59.646Z"
feature_id: I66
priority: P2
tags:
  - measured-improvement
  - lineage
estimate_hours: 8

dependencies: ["1534", "1509"]
---

## 1537. Bind experiment proposals and qualified SIM recall

### Background

I66 connects explicit experiments to the existing proposal/SIM owner without turning candidate acceptance into adoption. Implements: R1 — Bind explicit proposal and measurement context; R2 — Recall only context-compatible measured outcomes; R3 — Keep experiment winners separate from verified adoption; R7 — Preserve optional lineage compatibility and installed operation.

EvolutionService.lookupMemory already exists at packages/app/src/services/evolution-service.ts:183. I64 preparation is proposed in docs/design/goal-first-measured-improvement.md:177. Execution requires task 1534 and positive-recall task 1509; direct task lookup confirms 1534 is todo and 1509 is done; the I625 feature roster was stale. A separate I64 worktree has active preparation changes.

Rubric: parent E16 D2 L3 C1 R1 = 23, split along read-only preparation versus transactional recording. This child E8 D1 L2 C1 R1 = 13; keep descriptor/context binding, recall snapshot and installed proof cohesive. Task two consumes this frozen lineage contract; no standalone docs or schema task.

### Requirements

- [ ] R1. Add optional proposal/measurement-context binding to I64 preparation and skill entry without changing explicit targets, evaluator identity or unbound JSON/YAML behavior.
- [ ] R2. Freeze validated proposal, complete comparison context and bounded positive/negative SIM recall through EvolutionService; classify incomplete/incompatible history as advisory with no score mixing or suppression bypass.
- [ ] R3. Keep preparation, candidate acceptance and experiment completion read-only for proposal/SIM state; distinguish accepted candidate, no improvement and pending adoption.
- [ ] R4. Preserve frozen resume/hash semantics and ship installed-package E2E evidence and authoring guidance, handing the sealed lineage contract to the outcome recorder.

### Acceptance Criteria

- [ ] AC1 — Bind explicit proposal and measurement context (req: R1;R2)
- [ ] AC2 — Recall only context-compatible measured outcomes (req: R2)
- [ ] AC3 — Keep experiment winners separate from verified adoption (req: R3)
- [ ] AC4 — Preserve optional lineage compatibility and installed operation (req: R1;R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/measured-improvement-lineage.md §§3–4 and 7. Extend proposed packages/config/src/improvement.ts with ImprovementLineageRequest; application lineage.ts performs read-only EvolutionService lookup before filesystem preparation seals lineage.json and memory.json as protected inputs. Pure resolver stays pure; lazy composition opens no DB when omitted. Add slash options --proposal and --measurement-context, not new spur verbs. Compatible recall requires equal complete measurement context and an I66 evidence envelope; legacy/pr-opened history is advisory rather than adopted proof.

Decisions: no automatic proposal ingestion/status change, global proposal default, evaluator substitution or historical scope expansion. I64 task 1534 owns base preparation/entry; task 1509 owns positive lookup. This task extends delivered seams and exposes validated lineage/context identity for the subsequent recorder. Serialize shared files with that task and the active I64 lane; no upstream edits in this plan.

### Plan

1. After 1534 and 1509 complete, inspect their delivered APIs and reconcile the additive lineage request with owning design; inspect active worktree and wip task overlap.
2. Before production edits, write E2E failure cases in packages/app/tests/workflow/measured-improvement-lineage-e2e.test.ts for wrong/missing/terminal proposals, cooldown, incomplete explicit context, metric mismatch, legacy history, memory limits and sidecar drift.
3. Implement strict request/context schemas and read-only EvolutionService lookup; partition recall and freeze complete semantic context without a self-referential hash.
4. Integrate optional preparation/entry, protected artifacts and resume through I64; prove no database access when unbound, no target/evaluator changes and no SIM writes on accepted or unchanged incumbents.
5. Add profile and explicit JSON/YAML lineage examples to measured-improvement skill references; produce installed-package preparation/resume evidence outside the checkout.
6. Run focused owning-workspace checks and applicable task gates; hand off the frozen lineage interface and receipts to the recorder task. Feature verification waits until the recorder and prerequisites are done.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
