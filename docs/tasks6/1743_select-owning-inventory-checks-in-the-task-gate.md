---
schema_version: 1
name: Select owning inventory checks in the task gate
status: done
template: feature-impl
created_at: 2026-12-28T22:16:52.162Z
updated_at: "2026-12-29T06:15:23.532Z"
feature_id: F54
priority: P2
tags:
  - gate
  - reliability
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Select each repo-wide inventory check from the changed paths it owns, in the existing scope map.
- [x] R2. Fail the task gate with the check's own message when the inventory drifted.
- [x] R3. Include untracked, non-ignored scripts in the script-ownership check.
- [x] R4. Prove on one fixture that drift fails the task gate, that repairing it passes the gate and the wrapup tripwire, and that a real violation still fails both.
- [x] R5. Select no repo-wide check for paths that no inventory check owns.

### Acceptance Criteria

- [x] AC1 — dominant avoidable causes no longer fail a run (req: R1; R4)
- [x] AC2 — correct gate rejections still fail (req: R2; R4)
- [x] AC3 — inventory drift fails in the task that caused it (req: R1; R2)
- [x] AC4 — an uncommitted new script is part of the ownership check (req: R3)
- [x] AC5 — unrelated changes do not run repo-wide checks (req: R5)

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

- [x] Write failing cases for each row of the table, for an unowned path, and for an uncommitted script without an ownership entry.
- [x] Add the scope map entries.
- [x] Change the ownership check to see untracked scripts.
- [x] Add the drift, repair and genuine-violation fixture.
- [ ] Run the focused suite, `bun run test-repo-wide`, then `bun run spur-check`. (Focused suites passed: `quality-gate-affected-scope.test.ts` 44 pass, `repo-wide-tests/a93-script-ownership.test.ts` 18 pass; the full gate is the pipeline `gate` state's job.)

### Solution

Goal: each repo-wide inventory check is selected by the task gate from the paths it owns, and the script-ownership check sees uncommitted new scripts. Non-goals: running the whole repo-wide suite per task; weakening any check. Addresses: AC1–AC5 (R1–R5).

| Change | Where |
| --- | --- |
| Four `builder.scopeTestMap` rows in the project config select `a93-script-ownership`, `a94-shipped-surface`, `changelog-confidence` and `adr-supersession` from their owned paths (scripts + ownership report; package.json/config/plugins + report; CHANGELOG; ADR/architecture/design docs) | `.spur/config.yaml:214`, `.spur/config.yaml:219`, `.spur/config.yaml:222`, `.spur/config.yaml:225`, `.spur/config.yaml:228` |
| Script-ownership candidates listed with `git ls-files --cached --others --exclude-standard -- scripts` so an untracked, non-ignored script is part of the check | `repo-wide-tests/a93-script-ownership.test.ts:102` |
| `present()` replaces `tracked()` with the same listing rule (`--cached --others --exclude-standard`): a done entry whose file is still present, and every listed test, are judged against the same universe | `repo-wide-tests/a93-script-ownership.test.ts:92`, `repo-wide-tests/a93-script-ownership.test.ts:185`, `repo-wide-tests/a93-script-ownership.test.ts:196` |
| Tests: every table row selects its check, an unowned path selects nothing, and the R4 fixture proves drift fails the task gate and the tripwire, repair passes both, and a committed script without an entry still fails both | `packages/app/tests/services/quality-gate-affected-scope.test.ts:804`, `packages/app/tests/services/quality-gate-affected-scope.test.ts:887` |

Non-obvious: the fixture binds `test-changed` to a check that applies the same ownership rule (candidates from `git ls-files --cached --others --exclude-standard -- scripts`, report coverage both ways); the light gate selects it through a `scopeTestMap` row, so the proof exercises the real selection path rather than calling the check directly. `spur task update`/`task show` surface nothing new; the config map is read by `lightScope` (`packages/app/src/services/quality-gate.ts:803`).

Known limits unchanged: the feature gate and the wrapup tripwire keep running the full repo-wide suite; a source file that starts importing a script is still caught only by that full suite.

probe: not-applicable (no public CLI verb or flag changed; config map and repo-wide test only)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | .spur/config.yaml:214, .spur/config.yaml:219, packages/app/tests/services/quality-gate-affected-scope.test.ts:804 |
| R2 | MET | packages/app/tests/services/quality-gate-affected-scope.test.ts:887 |
| R3 | MET | repo-wide-tests/a93-script-ownership.test.ts:102, repo-wide-tests/a93-script-ownership.test.ts:92 |
| R4 | MET | packages/app/tests/services/quality-gate-affected-scope.test.ts:887 |
| R5 | MET | packages/app/tests/services/quality-gate-affected-scope.test.ts:804 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/tests/services/quality-gate-affected-scope.test.ts:887` | The R4 fixture proves the loop with a check that mirrors the ownership rule rather than the real `repo-wide-tests/a93` file (which reads the real checkout root) | Keep the rule mirrored in the fixture if a93's candidate rule changes |

### References

- Feature: F54

### History

- 2026-12-29T06:14:41.235Z todo → wip (system)
- 2026-12-29T06:15:22.400Z wip → testing (system)
- 2026-12-29T06:15:23.528Z testing → done (system)

