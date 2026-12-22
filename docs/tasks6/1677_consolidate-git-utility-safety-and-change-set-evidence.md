---
schema_version: 1
name: Consolidate Git utility safety and change-set evidence
status: testing
template: standard
created_at: 2026-12-22T08:12:06.598Z
updated_at: "2026-12-22T08:41:15.402Z"
feature_id: I34

---

## 1677. Consolidate Git utility safety and change-set evidence

### Background

Captured from the creation title: "Consolidate Git utility safety and change-set evidence".

### Requirements

- [ ] R1. Freeze Gitmsg HEAD, index, scoped working state and target tree; stop before mutation on stale capture or staged paths outside an explicit scope; preserve partial staging and original scoped bytes (`plugins/sp/skills/spur-dev/references/dev-operations.md`, `plugins/sp/commands/dev-gitmsg.md`).
- [ ] R2. Include non-ignored untracked, rename, binary and lockfile data in the checked capture without leaking detected credentials or persisting their new objects to the real repository; stage only the immutable clean target tree (`plugins/sp/skills/spur-dev/references/dev-operations.md`, `plugins/sp/tests/gitmsg-secret-capture.test.ts`).
- [ ] R3. Changelog freezes commit IDs, handles untagged and historical ranges, rejects invalid explicit refs, screens subjects using the same Gitmsg secret pattern, and validates claim anchors locally in downstream projects (`plugins/sp/commands/dev-changelog.md`, `plugins/sp/skills/spur-dev/references/dev-operations.md`, `plugins/sp/tests/changelog-capture.test.ts`).

### Acceptance Criteria

- [ ] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse standard Git tree/index primitives and the existing inline Git utility contract. For --all, capture a temporary index and isolated object store with the real objects as alternates; scan the complete diff before unpacking only the clean captured target tree for commit mode. The gather emits a digest binding base/index/target/working state; the commit phase runs the same digest probe without emitting diff content. Scope-index mismatch aborts before staging; immutable staging uses read-tree/restore from the retained tree, with normal hooks enabled. Keep the credential detector a heuristic and share its exact pattern with changelog subject screening. Use Git's revision selection for untagged/historical changelogs. No public Spur CLI changes.

### Plan

- [x] Reproduce scoped index and drift errors and untagged changelog/no secret-subject guard in temporary Git fixtures.
- [x] Implement immutable staged capture, private object store, commit-probe guard, rename/ignored handling and frozen changelog range.
- [x] Verify real Git fixture scenarios, command validation and plugin typecheck.

### Solution

- `plugins/sp/skills/spur-dev/references/dev-operations.md`: deterministic frozen Git trees, secret-scanned temporary objects, explicit scope and drift checks, immutable staging, guarded grouping; frozen changelog range with shared subject redaction.
- `plugins/sp/commands/dev-gitmsg.md`, `plugins/sp/commands/dev-changelog.md`: route the updated contracts and downstream anchor verification.
- `plugins/sp/tests/gitmsg-secret-capture.test.ts`: executes actual gather in disposable Git repos; validates scoped drift, outside staging, partial staging, rename, ignored/untracked handling, immutable staging, credential non-disclosure and non-persistence.
- `plugins/sp/tests/changelog-capture.test.ts`: executes actual range capture and verifies first untagged commit, historical range, invalid ref and credential-subject redaction.

### Testing

- PASS: 221 focused tests including four Git/changelog E2E cases, command flag parity, runtime requirements and skill structure.
- PASS: 40 command validations, plugin TypeScript and scoped Biome.
- Failures were reproduced before fixes; verified detected untracked credential blobs are absent in the real object store after a stopped capture.
- Coverage N/A (documented shell procedure E2E). Credential matching remains heuristic, and normal Git hooks remain enabled. Full integrated gate pending.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:41:12.784Z backlog → todo (system)
- 2026-12-22T08:41:13.716Z todo → wip (system)
- 2026-12-22T08:41:15.402Z wip → testing (system)

