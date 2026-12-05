---
schema_version: 1
name: Bind experiment proposals and qualified SIM recall
status: done
template: feature-impl
created_at: 2026-12-04T20:21:36.944Z
updated_at: "2026-12-05T18:24:17.038Z"
feature_id: I66
priority: P2
tags:
  - measured-improvement
  - lineage
estimate_hours: 8

dependencies: ["1534", "1509"]
done_forced: "false"
done_reason: unforced close
---

## 1537. Bind experiment proposals and qualified SIM recall

### Background

I66 connects explicit experiments to the existing proposal/SIM owner without turning candidate acceptance into adoption. Implements: R1 — Bind explicit proposal and measurement context; R2 — Recall only context-compatible measured outcomes; R3 — Keep experiment winners separate from verified adoption; R7 — Preserve optional lineage compatibility and installed operation.

EvolutionService.lookupMemory already exists at packages/app/src/services/evolution-service.ts:183. I64 preparation is proposed in docs/design/goal-first-measured-improvement.md:177. Execution requires task 1534 and positive-recall task 1509; direct task lookup confirms 1534 is todo and 1509 is done; the I625 feature roster was stale. A separate I64 worktree has active preparation changes.

Rubric: parent E16 D2 L3 C1 R1 = 23, split along read-only preparation versus transactional recording. This child E8 D1 L2 C1 R1 = 13; keep descriptor/context binding, recall snapshot and installed proof cohesive. Task two consumes this frozen lineage contract; no standalone docs or schema task.

### Requirements

- [x] R1. Add optional proposal/measurement-context binding to I64 preparation and skill entry without changing explicit targets, evaluator identity or unbound JSON/YAML behavior.
- [x] R2. Freeze validated proposal, complete comparison context and bounded positive/negative SIM recall through EvolutionService; classify incomplete/incompatible history as advisory with no score mixing or suppression bypass.
- [x] R3. Keep preparation, candidate acceptance and experiment completion read-only for proposal/SIM state; distinguish accepted candidate, no improvement and pending adoption.
- [x] R4. Preserve frozen resume/hash semantics and ship installed-package E2E evidence and authoring guidance, handing the sealed lineage contract to the outcome recorder.

### Acceptance Criteria

- [x] AC1 — Bind explicit proposal and measurement context (req: R1;R2)
- [x] AC2 — Recall only context-compatible measured outcomes (req: R2)
- [x] AC3 — Keep experiment winners separate from verified adoption (req: R3)
- [x] AC4 — Preserve optional lineage compatibility and installed operation (req: R1;R4)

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

Optional proposal binding and qualified SIM recall, added to I64's preparation seam without a new
`spur` verb, workflow or database write path.

- `packages/config/src/improvement.ts:78` declares `improvementLineageRequestSchema`
  (`proposalId` + optional `measurementContext`) and its type; re-exported at
  `packages/config/src/index.ts:1514`. It is per-invocation by construction — the profile entry cannot
  carry a default proposal.
- `packages/app/src/workflow/improvement/lineage.ts` — the pure binder: `measurementContextKey`
  (`:118`) hashes metric/direction/unit/aggregation/profile-or-explicit-contract/evaluator
  identity/tuning-final inputs/settings/runtime and excludes candidate or source code hashes;
  `validateMeasurementContext` (`:143`) requires the labels an explicit contract cannot infer and
  refuses conflicts with the resolved experiment; `bindImprovementLineage` (`:299`) refuses unknown,
  terminal, cooled-down and target-mismatched proposals, then partitions recall into compatible /
  advisory / invalid-context (`:239`) with `pr-opened` prior success kept advisory (never adopted
  proof) and deltas preserved only for compatible rows. `createEvolutionLineageReader` (`:456`) is the
  one effectful helper: one proposal read plus ONE bounded `lookupMemory` (200 rows per sign).
- `packages/app/src/workflow/improvement/prepare.ts:1160` binds the declared lineage AFTER resolution
  and BEFORE any artifact write, then seals `lineage.json` + `memory.json` into the run
  (`:1136`), lists them in the effective contract's protected `inputPaths` (`:596`) and in
  `outputFiles`, and folds `{proposalId, comparisonKey, snapshotHash}` into the semantic identity
  (`:836`) so a changed recall on an existing run fails closed as `artifact-drift`.
  `ImprovementPreparationContext.lineageReader` is injected; a missing reader fails closed rather
  than preparing an unbound experiment.
- `packages/app/src/workflow/actions/measured-improvement.ts:44` passes the injected reader through;
  an ordinary (lineage-free) request never calls it, so no database is opened.
- `packages/app/tests/workflow/improvement-lineage.test.ts` — 11 cases: binding rules, context
  conflicts, the three-way recall partition, sealed sidecars as protected inputs, drift refusal,
  missing-reader refusal, and two real `EvolutionService` (in-memory SQLite) cases proving the reader
  wiring and that a terminal proposal is refused. Registered at `config/test-lanes.json:417`.
- Guidance: `plugins/sp/commands/dev-improve.md:22` (`--proposal`, `--measurement-context`) and
  `plugins/sp/skills/measured-improvement/references/profile-guide.md:26` (binding rules, partition
  semantics, no-adoption rule).

Deliberate non-goals: no automatic proposal ingestion or status transition, no global default
proposal, no evaluator substitution, no score normalization across contexts, no CLI verb — recording
remains task 1538's separate transaction.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/config/src/improvement.ts:127` lineage request, `:130` measurementContext; `packages/app/src/workflow/improvement/prepare.ts:1180-1197` bound only when requested; `plugins/sp/commands/dev-improve.md:25`; tests `packages/app/tests/workflow/improvement/lineage.test.ts:165`, `packages/app/tests/workflow/improvement/lineage.test.ts:173`, `packages/app/tests/workflow/improvement/lineage.test.ts:178` |
| R2 | MET | `packages/app/src/workflow/improvement/lineage.ts:126` recall limit 200, `:139` context key, `:159` validation, `:278` partition, `:335` pr-opened advisory, `:474`/`:483` reader; tests `packages/app/tests/workflow/improvement/lineage.test.ts:185`, `packages/app/tests/workflow/improvement/lineage.test.ts:193`, `packages/app/tests/workflow/improvement/lineage.test.ts:200`, `packages/app/tests/workflow/improvement/lineage.test.ts:381`, `packages/app/tests/workflow/improvement/lineage.test.ts:394` |
| R3 | MET | read-only reader `packages/app/src/workflow/improvement/lineage.ts:474`; test `packages/app/tests/workflow/improvement/lineage.test.ts:484` (all service write paths throw, binding still ready) |
| R4 | MET | identity `packages/app/src/workflow/improvement/prepare.ts:932-944`, sealed sidecars `:302-303`, `:960-963`, missing reader fails closed `:1095-1109`; tests `packages/app/tests/workflow/improvement/lineage.test.ts:276`, `packages/app/tests/workflow/improvement/lineage.test.ts:305`, `packages/app/tests/workflow/improvement/lineage.test.ts:325`, installed layout `packages/app/tests/workflow/improvement/lineage.test.ts:428`; guidance `plugins/sp/skills/measured-improvement/references/profile-guide.md:64-75` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Bind explicit proposal and measurement context | MET | test | `packages/app/tests/workflow/improvement/lineage.test.ts:165`, `packages/app/tests/workflow/improvement/lineage.test.ts:185`, `packages/app/tests/workflow/improvement/lineage.test.ts:193` |
| Recall only context-compatible measured outcomes | MET | test | `packages/app/tests/workflow/improvement/lineage.test.ts:200`, `packages/app/tests/workflow/improvement/lineage.test.ts:394` |
| Keep experiment winners separate from verified adoption | MET | test | `packages/app/tests/workflow/improvement/lineage.test.ts:484` |
| Preserve optional lineage compatibility and installed operation | MET | test | `packages/app/tests/workflow/improvement/lineage.test.ts:305`, `packages/app/tests/workflow/improvement/lineage.test.ts:428` |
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

- 2026-12-05T17:12:12.979Z todo → wip (system)
- 2026-12-05T17:21:01.764Z wip → testing (system)
- 2026-12-05T17:21:03.956Z testing → done (system)

