---
schema_version: 1
name: Validate feature-tree restructure plans before application
status: wip
template: standard
created_at: 2026-12-22T08:12:04.020Z
updated_at: "2026-12-22T08:37:46.995Z"
feature_id: I34

---

## 1672. Validate feature-tree restructure plans before application

### Background

Captured from the creation title: "Validate feature-tree restructure plans before application".

### Requirements

- [ ] R1. Feature-tree plans validate hierarchy cycles, child-slot collisions, descendant mappings, task edges, and source drift before writes.
- [ ] R2. Apply rejects a plan whose source tree changed after dry-run.
- [ ] R3. Existing feature move behavior remains compatible and no partial wave is silently accepted.

### Acceptance Criteria

- [ ] AC1 — A valid dry-run plan records the complete feature mapping and affected task edges.
- [ ] AC2 — A stale or colliding plan is rejected before any feature or task file is written.
- [ ] AC3 — An accepted plan applies through the existing CLI and refresh/check remain green.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing `FeatureService.move()` dry-run result as the plan payload and bind application to a digest of the current feature/task inputs. Validate the mapping and affected task edges before invoking the existing move operation. Keep the command as orchestration and keep CLI-gated corpus writes in the service.

### Plan

Trace dev-feature-change and FeatureService.move callers. Define the smallest plan validation and stale-input check using existing move output. Add focused service/command tests. Run feature parity and targeted application tests.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/feature-service.ts:1056` | Computes a deterministic feature/task source digest under the existing move lock, rejects an `expectedDigest` before allocation or writes, and returns the digest plus the post-apply digest. |
| `apps/cli/src/commands/feature/move.ts:15` | Exposes `--expected-digest` through the existing `feature move` surface. |
| `apps/cli/tests/commands/feature/move.test.ts:122` | Covers stale-plan rejection before writes and the rolling digest returned after an accepted move. |
| `plugins/sp/commands/dev-feature-change.md:68` | Defines the ordered dry-run identity, guarded sequential application, and explicit partial-wave/re-plan behavior. |
| `docs/design/planning-record-contracts.md:82` | Documents the digest guard in the planning-record contract. |

The existing move operation remains the mutation boundary and retains its per-cascade rollback. A
multi-row wave is intentionally documented as guarded sequential application; it is not claimed to
be a single atomic transaction.

### Testing

- `apps/cli`: `bun test tests/commands/feature/move.test.ts` — 4 passed, 0 failed, 16 assertions.
- `packages/app`: `bun test tests/services/feature-service.test.ts` — 78 passed, 0 failed, 1,459 assertions.
- `apps/cli`: `bun run typecheck` — passed.
- `packages/app`: `bun run typecheck` — passed.
- `plugins/sp`: `bun test tests/feature-change-contract.test.ts` — passed as part of the 8-test focused contract/manifest run.

Coverage: N/A for this focused evidence; the repository gate is deferred to integrated feature
verification. The multi-row atomic-batch requirement remains unresolved; this implementation
provides digest-guarded sequential application and records the partial-wave limitation explicitly.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:12:18.048Z backlog → todo (system)
- 2026-12-22T08:12:26.989Z todo → wip (system)

