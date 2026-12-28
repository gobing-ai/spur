---
schema_version: 1
name: Select owning inventory checks in the task gate
status: todo
template: feature-impl
created_at: 2026-12-28T22:16:52.162Z
updated_at: "2026-12-28T22:16:52.208Z"
feature_id: F54
priority: P2
tags:
  - gate
  - reliability
estimate_hours: 4

---

## 1743. Select owning inventory checks in the task gate

### Background

The repo-wide inventory checks run only at wrapup or the feature gate, after every task is done. 17 of 24 failed wrapups since 2026-12-01 stopped there on real drift. The test-lanes part already moved into the task pre-check on 2026-12-23; script ownership, shipped surface, changelog confidence and ADR supersession did not.

Implements:
- R2 — dominant avoidable causes no longer fail a run
- R3 — correct gate rejections still fail
- R5 — inventory drift fails in the task that caused it
- R6 — an uncommitted new script is part of the ownership check
- R8 — unrelated changes do not run repo-wide checks

Rubric: E4 D1 L2 C1 R1 = 9; one gate-selection change plus the one check it exposes as incomplete.

### Requirements

- [ ] R1. Select each repo-wide inventory check from the changed paths it owns, in the existing scope map.
- [ ] R2. Fail the task gate with the check's own message when the inventory drifted.
- [ ] R3. Include untracked, non-ignored scripts in the script-ownership check.
- [ ] R4. Prove on one fixture that drift fails the task gate, that repairing it passes the gate and the wrapup tripwire, and that a real violation still fails both.
- [ ] R5. Select no repo-wide check for paths that no inventory check owns.

### Acceptance Criteria

- [ ] AC1 — dominant avoidable causes no longer fail a run (req: R1; R4)
- [ ] AC2 — correct gate rejections still fail (req: R2; R4)
- [ ] AC3 — inventory drift fails in the task that caused it (req: R1; R2)
- [ ] AC4 — an uncommitted new script is part of the ownership check (req: R3)
- [ ] AC5 — unrelated changes do not run repo-wide checks (req: R5)

Focused checks: `(cd packages/app && bun test tests/services/quality-gate-affected-scope.test.ts)` and `(cd repo-wide-tests && bun test a93-script-ownership.test.ts)`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach: add `scopeTestMap` entries to `.spur/config.yaml`; the light tier already runs mapped tests for any changed file.

| Changed path | Check |
| --- | --- |
| `scripts/**`, `docs/reports/A94-script-ownership.json` | `repo-wide-tests/a93-script-ownership.test.ts` |
| `package.json`, `config/**`, `plugins/sp/**`, `docs/reports/A94-script-ownership.json` | `repo-wide-tests/a94-shipped-surface.test.ts` |
| `CHANGELOG.md` | `repo-wide-tests/changelog-confidence.test.ts` |
| `docs/00_ADR.md`, `docs/00_ADR-history.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/design/spur-team-mode-design.md` | `repo-wide-tests/adr-supersession.test.ts` |

In the ownership check, list candidates with `git ls-files --cached --others --exclude-standard scripts`, and apply the same rule where it asks whether a path is tracked.

Reason: the owning task can still repair the drift, and no new gate or command is needed.

Rejected: running the whole repo-wide suite per task, which contradicts its per-feature scope (task 0872) and lets an unrelated red check block every task.

Invariants: the feature gate and the wrapup tripwire keep running the full suite; no check is weakened. Known limit: a source file that starts importing a script is still caught only by the full suite.

Integrated acceptance proof (AC1, AC2, AC3, AC5): `packages/app/tests/services/quality-gate-affected-scope.test.ts` with the real config and a temporary repository fixture; expected evidence is the selected checks and the FAIL then PASS outcomes. No UI, so no browser proof applies.

### Plan

1. Write failing cases for each row of the table, for an unowned path, and for an uncommitted script without an ownership entry.
2. Add the scope map entries.
3. Change the ownership check to see untracked scripts.
4. Add the drift, repair and genuine-violation fixture.
5. Run the focused suite, `bun run test-repo-wide`, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: F54

### History
