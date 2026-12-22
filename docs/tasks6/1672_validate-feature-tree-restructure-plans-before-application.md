---
schema_version: 1
name: Validate feature-tree restructure plans before application
status: testing
template: standard
created_at: 2026-12-22T08:12:04.020Z
updated_at: "2026-12-22T08:54:00.882Z"
feature_id: I34

---

## 1672. Validate feature-tree restructure plans before application

### Background

Captured from the creation title: "Validate feature-tree restructure plans before application".

### Requirements

- [ ] R1. Validate an ordered batch's source/parent IDs, overlapping subtrees, hierarchy cycles, reserved child slots, descendant mapping and every affected task edge before any mutation using the existing feature allocation lock (`packages/app/src/services/feature-service.ts`).
- [ ] R2. Bind batch application to a reviewed plan digest covering the exact ordered rows, feature/task source and resolved mapping; reject stale or conflicting source before writes. Reuse one shared cascade rollback boundary and report incomplete rollback explicitly.
- [ ] R3. Expose batch via existing `spur feature move --plan <path>`, preserving single-move behavior, --expected-digest compatibility and existing refresh/check (`apps/cli/src/commands/feature/move.ts`, `plugins/sp/commands/dev-feature-change.md`).
- [ ] R4. Verify actual batch allocation, affected task edges, changed plan rejection, unavailable approval, all-row validation and mid-wave rollback. Synchronize CLI/help/design references (`apps/cli/tests/commands/feature/move.test.ts`, `packages/app/tests/services/feature-service.test.ts`, `plugins/sp/tests/feature-change-contract.test.ts`, `docs/design/planning-record-contracts.md`, `docs/help/cmd_feature.md`, `docs/help2/feature.md`, `plugins/sp/skills/spur-cli/references/features.md`, `plugins/sp/skills/spur-cli/references/features/verbs.md`).

### Acceptance Criteria

- [ ] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3, R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse the existing feature allocation lock, allocateId and applyMove cascade. Batch rows specify independent source subtrees and stable destination parents; reserve original IDs and allocated descendant IDs until the entire wave is planned. Overlapping moves and released-slot reuse require separate reviewed waves. Bind planDigest to canonical source/mapping/ordered rows/task edges, verify current corpus stability under the lock before writing, then apply all cascades in one best-effort rollback boundary. Report any restoration failure; OS/process failure cannot guarantee a multi-file ACID transaction. The existing single-move expectedDigest still binds the source; batch --expected-digest binds the reviewed planDigest. The model parses the Markdown map and confirms the CLI plan and curated root-doc references.

### Plan

- [x] Trace single-move allocator/cascade and existing guard; add red CLI batch-plan and edge regression checks.
- [x] Implement ordered locked allocation, digest-bound batch application, shared rollback and explicit incomplete restoration.
- [x] Route dev-feature-change through the service, synchronize flags/docs and test real batch/rollback behavior.

### Solution

- `packages/app/src/services/feature-service.ts`: one moveRows implementation shared by single move and batch; validate all independent subtrees, reserve IDs, compute planDigest from canonical source and edges, reject drift and execute one rollback-protected cascade with truthful rollback failures.
- `apps/cli/src/commands/feature/move.ts`: additive --plan JSON on the existing verb, optional positional single-move selector, reviewed batch digest mandatory.
- `plugins/sp/commands/dev-feature-change.md`: eliminate model occupancy prediction and repeated per-row mutation; use exactly one reviewed wave and verify task edge readbacks, with explicit root-doc scope.
- `apps/cli/tests/commands/feature/move.test.ts`, `packages/app/tests/services/feature-service.test.ts`, `plugins/sp/tests/feature-change-contract.test.ts`: real batch plan, task edge, stale rows, invalid batch, successful apply, second-subtree rollback and incomplete rollback cases.
- `docs/design/planning-record-contracts.md`, help docs and spur-cli feature refs: additive plan flag and digest/rollback limits.

### Testing

- PASS: feature CLI suite 5 tests, 0 failures, 33 assertions (includes complete batch plan/edge and stale/invalid rejection).
- PASS: FeatureService suite 80 tests, 0 failures, 1466 assertions (includes whole-wave rollback after earlier cascade and incomplete restoration).
- PASS: focused plugin feature contract, structure, help and CLI surface tests 148 passed, zero failures; scoped Biome and CLI typecheck passed.
- Full integrated gate pending. Batch apply is one lock-held plan and best-effort rollback; persistent filesystem failures and process crashes can still require recovery, explicitly reported where detectable.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:12:18.048Z backlog → todo (system)
- 2026-12-22T08:12:26.989Z todo → wip (system)
- 2026-12-22T08:54:00.882Z wip → testing (system)

