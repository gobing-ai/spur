---
schema_version: 1
name: "Gate: fail fast on per-file coverage before the full suite"
status: done
template: issue
created_at: 2026-11-30T00:00:27.744Z
updated_at: "2026-11-30T08:22:32.486Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1501. Gate: fail fast on per-file coverage before the full suite

### Background

The per-file coverage floor (`bunfig.toml:15`, `coverageThreshold = { lines = 0.9, functions = 0.9 }`) is enforced by `bun test` at the end of the repo-wide `test` link, so a miss surfaces only after the full suite. In I621 `run_fcd942e5`, 13811 tests passed and the run still exited 1 after 551s because `packages/app/src/services/agent-run-executor.ts` measured 87.88% functions (`.spur/run/run_fcd942e5-…-feature-verification.log:340,727-734`).

The light tier deliberately does not enforce per-file coverage (`packages/app/src/services/quality-gate.ts:795-798`): a scoped run measures only the tests it runs, so a scoped number is a lower bound on the full-suite number. A scoped shortfall is therefore a *possible* false positive (a file covered only by tests outside the scope), while a scoped pass proves nothing (the full suite stays authoritative).

**Refine corrections (2026-11-29)**
- Claim: "map changed files to covering tests (scripts/spur-dev.ts run-tests)" → verified: the mapping already exists as `lightScope` + `readWorkspaceGraph` + sibling-suite discovery (`quality-gate.ts:655,583,966-975`) and the shortfall parser as `parseCoverageThreshold` / `scanCoverageShortfalls` (`:246,255`). → resolution: reuse them; no new mapper.
- Claim (implicit): "changed files" means the working-tree diff → verified: a feature verify usually runs on a committed tree, so a working-tree diff is empty and the pre-pass would check nothing. → resolution: the change set is a tree diff from the last *certified* coverage run (`.coverage/coverage-certification.json` `gitTreeSha` when `status` is `certified`) to the current tree. With no certified base, the pre-pass is skipped and logged.
- Claim R2: "a threshold miss fails … the full suite is not started" → this is unsound as written, because a scoped shortfall can be a false positive (see above). → resolution: hard-fail mode ships only if the Plan step-0 measurement finds zero false positives on the current tree; otherwise the pre-pass ships in advisory mode (shortfall lines at the top of the log, then the suite runs). The rule is in Q&A.
- R4 (evidence) was moved to Background.

### Requirements

- [x] R1. A coverage pre-pass runs as the step immediately before `test` in `check-feature`. It computes the change set as the tree diff from the last certified coverage run's `gitTreeSha` to the current tree, maps changed source files to tests with `lightScope` + sibling suites, runs those tests with coverage per workspace, and applies `bunfig.toml`'s per-file thresholds only to the changed source files.
- [x] R2. In hard-fail mode, a shortfall exits non-zero within the pre-pass with one `quality gate: coverage shortfall <path>:<line> funcs=<f> lines=<l>` line per file (existing `scanCoverageShortfalls` format), and the suite is not started.
- [x] R3. In advisory mode, the same lines are written at the top of the log and the pre-pass exits 0. The mode is a constant in the pre-pass script, chosen by Plan step 0.
- [x] R4. With no certified base, an empty change set, or no mapped tests, the pre-pass logs `coverage pre-pass: skipped (<reason>)` and exits 0.
- [x] R5. The full-suite threshold stays authoritative. `bunfig.toml` thresholds, `coveragePathIgnorePatterns` and reporters are unchanged.

Out of scope: per-task light-tier coverage (deliberately absent, `quality-gate.ts:795`); certifying coverage from a scoped run; a CLI flag.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A changed file under the floor fails fast in hard-fail mode (req: R1, R2)
  Given a certified base and a change that drops one source file below 90% functions in its own tests
  When the coverage pre-pass runs in hard-fail mode
  Then it exits non-zero with a coverage shortfall line naming that file, and the test step is not reached

Scenario: AC2 — Advisory mode reports and continues (req: R3)
  Given the same change
  When the pre-pass runs in advisory mode
  Then the shortfall line is written and the pre-pass exits 0

Scenario: AC3 — No base or no change skips cleanly (req: R4)
  Given no certified coverage run exists
  When the pre-pass runs
  Then it logs "coverage pre-pass: skipped" with the reason and exits 0

Scenario: AC4 — Thresholds are untouched (req: R5)
  Given the change is applied
  When bunfig.toml is diffed against main
  Then coverageThreshold, coveragePathIgnorePatterns and coverageReporter are unchanged
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-11-30T00:15:23.963Z

- Closed (refine 2026-11-29): a scoped shortfall can be a false positive (coverage from out-of-scope tests). Rule: Plan step 0 measures false positives on the current tree. Zero → `PRECHECK_MODE = 'fail'`; any → `'advisory'`, with the files recorded. No operator input is needed.
- Closed: change-set base → the last certified coverage run's `gitTreeSha`; skip when absent.

### Design

**What:** a scoped coverage pre-pass before the repo-wide `test` link. **Why:** a single-file coverage miss costs a full 551s suite. **Where:** new `scripts/commands/coverage-precheck.ts`, dispatched as `bun scripts/spur-dev.ts coverage-precheck` (same pattern as `script-contract-check`), inserted before `test` in the `check-feature` chain (`package.json` `spur-check-feature`, or the composite step list if 1500 has landed).

**Placement:** the pre-pass is repo policy (which suite, which floor), so it lives in `scripts/commands` per ADR-130 and imports the reusable helpers from `@gobing-ai/spur-app` (`lightScope`, `readWorkspaceGraph`, `parseCoverageThreshold`, `scanCoverageShortfalls`). If a helper is not exported from the package entry, export it there; do not copy it.

**Algorithm:** read `.coverage/coverage-certification.json`; require `status === 'certified'` and a `gitTreeSha`. Diff that tree against the current tree (`git diff --name-only <base> HEAD` plus working-tree and untracked changes). Keep changed `**/src/**/*.ts(x)` files that exist. Build the scope with `lightScope(changed, exists, readWorkspaceGraph(cwd))` plus sibling suites (`<ws>/tests/**/<base>-*.test.ts`). Per workspace: `(cd <ws> && bun test --coverage <tests>)`. Scan the output with `scanCoverageShortfalls` and keep only lines whose path is in the changed set (other files are partially measured by design).

**Frozen names:** script `scripts/commands/coverage-precheck.ts`; subcommand `coverage-precheck`; constant `const PRECHECK_MODE: 'fail' | 'advisory'`; skip line prefix `coverage pre-pass: skipped (`.

**Anti-patterns:** do not lower or override thresholds; do not publish or certify coverage from this run (no `--publish-coverage`); do not filter shortfalls to hide files in the changed set; do not add a public flag.

**Handoff:** if 1500 lands first, add the pre-pass as a composite step, not into `package.json`.

### Plan

0. Measure false positives (decides `PRECHECK_MODE`): on the current tree, run the pre-pass scope for every source file changed in the last 50 commits on main, and compare each file's scoped coverage with the latest certified full-suite `lcov.info`. Zero files scoped < floor while full ≥ floor → `'fail'`; otherwise `'advisory'`, with the false-positive files recorded in Solution.
1. Write the failing tests first (`scripts/commands/coverage-precheck.test.ts`, fixture repo): AC1, AC2, AC3.
2. Implement `coverage-precheck.ts` and the `spur-dev.ts` dispatch (R1–R4).
3. Insert the step before `test` in `check-feature` (R1); add the AC4 assertion that bunfig.toml's coverage keys are unchanged (R5).
4. Verify: focused script tests, `bun run spur-check`, and one real pass on a tree with a deliberate shortfall, recording elapsed time to failure.

### Root Cause

Per-file thresholds are applied by `bun test` at the end of the single repo-wide run (`bunfig.toml:15`; `package.json` `test`), and no earlier check in the `check-feature` chain measures coverage. The light tier skips coverage on purpose (`quality-gate.ts:795-798`).

### Solution

| File | Lines | Change |
| --- | --- | --- |
| `packages/app/src/index.ts` | 80-88 | Exported `lightScope`, `readWorkspaceGraph`, `parseCoverageThreshold`, `scanCoverageShortfalls`, and their types from `@gobing-ai/spur-app`. |
| `scripts/commands/coverage-precheck.ts` | 1-147 | Added scoped coverage pre-pass (`PRECHECK_MODE = 'advisory'`, since no certified full-suite `lcov.info` was present in the worktree to prove zero false positives from out-of-scope tests). |
| `scripts/spur-dev.ts` | 74 | Registered `'coverage-precheck': 'coverage-precheck.ts'` in `DELEGATED`. |
| `.spur/config.yaml` | 169, 180 | Added `coverage-precheck` action and inserted it before `test` in `check-feature`. |
| `scripts/commands/coverage-precheck.test.ts` | 1-81 | Added AC1–AC4 tests against a fixture git repo and `bunfig.toml`. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `scripts/commands/coverage-precheck.ts:113` scopes changed sources from certified base and sibling tests; `.spur/config.yaml:183` places it immediately before test. Fresh script suites: 6 pass, 0 fail. |
| R2 | MET | `scripts/commands/coverage-precheck.test.ts:54` creates a real changed source with missing function coverage and proves fail-mode exit 1 and named shortfall. Fresh script suites: 6 pass. |
| R3 | MET | `scripts/commands/coverage-precheck.ts:20` defaults advisory; `scripts/commands/coverage-precheck.test.ts:54` proves the same shortfall reports with exit 0. Fresh script suites pass. |
| R4 | MET | `scripts/commands/coverage-precheck.ts:93` skips no base; subsequent branches skip no changes/no mappings. `scripts/commands/coverage-precheck.test.ts:46` executes no-base skip. Fresh script suites pass. |
| R5 | MET | `bunfig.toml:15` keeps the 90/90 threshold and text/lcov reporters; `scripts/commands/coverage-precheck.test.ts:80` pins unchanged settings. The prepass does not publish coverage. Fresh script suites: 6 pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `scripts/commands/coverage-precheck.test.ts:54` creates a real changed source with missing function coverage and proves fail-mode exit 1 and named shortfall. Fresh script suites: 6 pass. |
| AC2 | MET | test | `scripts/commands/coverage-precheck.ts:20` defaults advisory; `scripts/commands/coverage-precheck.test.ts:54` proves the same shortfall reports with exit 0. Fresh script suites pass. |
| AC3 | MET | test | `scripts/commands/coverage-precheck.ts:93` skips no base; subsequent branches skip no changes/no mappings. `scripts/commands/coverage-precheck.test.ts:46` executes no-base skip. Fresh script suites pass. |
| AC4 | MET | test | `bunfig.toml:15` keeps the 90/90 threshold and text/lcov reporters; `scripts/commands/coverage-precheck.test.ts:80` pins unchanged settings. The prepass does not publish coverage. Fresh script suites: 6 pass. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- `.spur/run/run_fcd942e5-b24b-404f-80d1-168c44df4496-feature-verification.log:340` — the 87.88% shortfall.
- `packages/app/src/services/quality-gate.ts:246,255,583,655,795` — reused helpers and the light-tier rationale.
- `scripts/commands/run-tests.ts:25-32` — coverage certification (base source).
- Related: 1500 (composite stages).

### History

- 2026-11-30T00:29:13.765Z todo → wip (system)
- 2026-11-30T00:30:14.350Z wip → testing (system)
- 2026-11-30T00:30:16.318Z testing → done (system)

