---
schema_version: 1
name: Fail a task light gate on changed-file coverage drop and affected heavy-proof breakage
status: done
template: feature-impl
created_at: 2026-12-25T02:05:42.545Z
updated_at: "2026-12-25T05:12:38.272Z"
feature_id: H16

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1721. Fail a task light gate on changed-file coverage drop and affected heavy-proof breakage

### Background

The per-task gate (`spur task gate <wbs> light`) runs only checks scoped to the changed files. The full gate and the heavy proofs run once, at the batch boundary or at feature verify.

**Observed (2026-12-24, G93/G94/B94 batch; .spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md, §Deferred integrated gate).** All 13 finished tasks passed the light gate, then the boundary failed twice:
1. The full gate had 15724 passing tests but three source files under the 90/90 per-file floor: the CLI projects command (83.72 functions, 69.49 lines), the server observability module (89.33, 96.04) and the peer store (88.24, 93.88). All three were already visible in the light-gate coverage tables of tasks 1711–1717; nothing read them.
2. Four browser proofs failed because their fixtures predated the new auth contract.

**This check existed before.** Commit b51454cd1d (2026-11-13) added a changed-file coverage check to the light gate. Commit 662092b31e (2026-11-24) removed it because the light tier must stay cheap: every shortfall re-ran the whole workspace suite. Two statements still describe the removed check as live: the `rules-post` comment in the project config and the `test-changed` row in the SDLC actions design. The advisory `coverage-precheck` script (task 1501) covers the same idea but is not part of the gate.

**Why coverage starts as advisory.** Related tests under-measure a file that the rest of the suite also exercises. Replaying the rule on the saved light logs flags 11 of 39 changed source files for task 1705, 14 of 58 for 1707, 22 of 68 for 1711 and 22 of 81 for 1717, against three real failures at the boundary. Failing on that signal would block good tasks, and the re-measure that removes the noise is what 662092b31e took out.

**Why attribution needs a new baseline.** The change set is measured from the commit recorded at precheck. In a batch that does not commit per task, every task shares that commit, so later tasks are charged with earlier files.

**Measured on 2026-12-24.** The four browser proofs in one `bun test` run from the web workspace: 5 pass, 42.6 s. The baseline tree command below: 0.9 s. Light gate totals: about 25 s (1704) to over 200 s (1717, of which 144 s is the server workspace).

### Requirements

**Task baseline**
- [x] R1. Precheck records the working tree at task start as a git tree hash in the run folder (`<wbs>-base.tree`), once per task, without touching the real index. The *task delta* is every path that differs between that tree and the tree the light gate captures, corpus excluded. If the baseline is missing or unreadable, the delta falls back to today's change set and the log says so.

**Coverage (advisory)**
- [x] R2. After each passing `test:<ws>` check, the light gate reads the coverage table already in that check's output and reports every file of the task delta, owned by that workspace, that is under the root per-file floor. It runs **no additional test**.
- [x] R3. Files matching `coveragePathIgnorePatterns` are exempt. A file with no row is not reported as a shortfall. No configured floor means no check.
- [x] R4. A shortfall never changes the gate status. Each one is printed to stdout and the light log as `light coverage advisory: <path>:<line> funcs=<f> lines=<l>` and stored in the receipt's optional `coverageAdvisories` list. When a passing row is reused at the same tree, its advisories are carried over from the prior receipt.

**Affected heavy proofs (blocking)**
- [x] R5. Heavy proofs are mapped to sources by declared `builder.scopeTestMap` entries whose `tests` are `*.heavy.test.ts` files. No new config key. A heavy file selected by the task delta, by mapping or because it changed itself, runs in a separate `test-heavy:<ws>` check and never inside `test:<ws>`. A failure or timeout fails the light gate and names the check.
- [x] R6. Bounds: at most 4 heavy files per visit, in sorted order, and 120 s per heavy check. Files over the cap are not run and are listed as skipped.
- [x] R7. The receipt never implies heavy coverage it did not run. Its optional `skippedChecks` list holds `{ id, reason }` entries: `test-heavy` / `unmapped` when no heavy file was selected, and the file path / `over-cap` for each file dropped by the cap. `CheckStatus`, the `checks` rows and the receipt's schema version stay as they are.

**Configuration and documents**
- [x] R8. This repository maps its server auth and gateway sources to the four browser proofs that broke. Proofs in the `serial` lane or sharing `timing-sensitive` or `operator-env` are not mapped.
- [x] R9. The design document and the config comment describe the actual behaviour, including what stays at the boundary: unmapped heavy proofs, and coverage as the only blocking floor.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A coverage shortfall is reported without failing or re-running (req: R2; R4)
  Given a task whose changed source file is under the floor in its related tests' coverage table
  When the light gate runs
  Then stdout, the light log and the receipt's coverageAdvisories name the file with both ratios
  And the gate status is PASS
  And the number of test commands run is the same as without the shortfall

Scenario: AC2 — Exempt, unmeasured and foreign files are not reported (req: R3)
  Given a changed file matching a coverage ignore pattern, a changed file with no table row, and a low file of another workspace in the table
  When the light gate runs
  Then none of them is reported

Scenario: AC3 — A task is not charged with earlier tasks' files (req: R1)
  Given an uncommitted low-coverage file that existed before the task's baseline was recorded
  And the task changes a different file
  When the light gate runs
  Then the earlier file produces no advisory and selects no heavy proof
  And precheck leaves the base commit file holding one valid commit hash
  And without a baseline file the gate uses the full change set and logs that it did

Scenario: AC4 — An affected heavy proof fails the light gate (req: R5)
  Given a scopeTestMap entry mapping a source to a heavy test, and a task that changes that source
  When the heavy test fails
  Then the light gate fails with a test-heavy:<ws> row
  And the heavy file is not part of the test:<ws> command

Scenario: AC5 — Heavy work is bounded and skips are explicit (req: R6; R7)
  Given a change that selects five heavy files
  Then four run and the fifth is in skippedChecks with reason over-cap
  Given a change that selects none
  Then no heavy test runs and skippedChecks holds test-heavy with reason unmapped

Scenario: AC6 — Existing receipt readers are unaffected (req: R7)
  Given a light or full receipt with the optional fields present
  When the receipt verdict, reuse and feature-verification readers parse it
  Then their results equal those for the same receipt without the fields

Scenario: AC7 — This repository's mapping and documents match the code (req: R8; R9)
  Given the project config after the change
  When a server auth middleware file is the task delta
  Then exactly the four mapped browser proofs are selected
  And the design document and config comment no longer describe a blocking light coverage floor
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-25T03:58:00.950Z

Decided 2026-12-24 (operator): this stays one task covering both coverage and heavy proofs.

Coverage is advisory in this task, so the word "Fail" in the title applies to affected heavy proofs only. A blocking coverage floor on related tests would have flagged 22 files for task 1717 against three real failures in the whole batch.

### Design

All gate logic stays in `packages/app/src/services/quality-gate.ts`, inside `runLightGate`; no new command, flag or action.

**1. Baseline.** In `config/workflows/task-pipeline.yaml`, the shell action that writes the base commit (~:248), append the statement below. The current last statement has **no trailing `;`** and the YAML scalar is folded onto one line, so add `;` after it first. Without it the new words become arguments of `git rev-parse` and corrupt the base commit file while the action still exits 0 (reproduced 2026-12-24).

```sh
[ -f ".spur/run/$wbs-base.tree" ] || { GIT_INDEX_FILE=".spur/run/$wbs-base.index" sh -c 'git read-tree HEAD && git add -A -- . && git write-tree' > ".spur/run/$wbs-base.tree" || rm -f ".spur/run/$wbs-base.tree"; rm -f ".spur/run/$wbs-base.index"; }
```

The run folder is gitignored, so the temporary index is not captured. In `runLightGate`, after `captureGateGitTree`, run `git diff --name-only <base.tree> <captured tree>`, drop corpus paths with the same exclude globs, and keep existing files. A missing file, malformed hash or failed diff (for example a pruned object) falls back to `changed`. The existing checks keep using `changed`; only the two new checks use the delta.

**2. Coverage advisory.** Restore `readCoverageConfig` and `changedCoverageShortfalls` from the parent of 662092b31e: `git show 662092b31e^:packages/app/src/services/quality-gate.ts` (~:907 and ~:927; they already handle re-rooting and ignore globs). Do **not** restore `changedCoverageCheck`, which contains the workspace-wide re-run. Call the restored function on `result.output` after each passing `test:<ws>` row with the task delta.

**3. Heavy selection.** `lightScope` returns a new `heavyTests` list: any selected path matching `.heavy.test.ts` or `.heavy.test.tsx` goes there instead of `tests`. The sibling-suite glob in `runLightGate` applies the same split. This also stops a changed heavy file from running inside `test:<ws>`, and keeps heavy files out of the coverage precheck, which reads `tests`. For the heavy check, call `lightScope` on the task delta and take `heavyTests`; apply the cap; plan one `test-heavy:<ws>` row per workspace through the existing `test-changed` action. Run it with the smaller of the gate timeout and 120 s. Running from the workspace is enough: the root config's heavy ignore does not apply there (verified).

**4. Receipt.** Add optional `coverageAdvisories?: string[]` and `skippedChecks?: { id: string; reason: 'unmapped' | 'over-cap' }[]` to `CheckReceipt` and `BuildReceiptInput`, following `queueWaitMs`. Readers validate `checks` rows and ignore unknown top-level fields, so `check-receipt/v1` stays.

**5. Mapping** in `.spur/config.yaml`, under `builder` (no `scopeTestMap` exists there today):

```yaml
  scopeTestMap:
    - when: "^(apps/server/src/(bootstrap|context|gateway|serve|server-config|peer-listener)\\.ts|apps/server/src/middleware/.*\\.ts|packages/app/src/services/project-gateway\\.ts|apps/web/src/lib/rpc-client\\.ts)$"
      tests:
        - apps/web/tests/board-base-path.heavy.test.ts
        - apps/web/tests/modules/files-browser.heavy.test.ts
        - apps/web/tests/modules/protocol-surfaces-browser.heavy.test.ts
        - apps/web/tests/operation-trace-browser.heavy.test.ts
```

The mapping is declared because these proofs load the server through built bundles and generated imports, which import analysis cannot follow. All four are `concurrent` in the lane registry.

**Files.**

| File | Change |
| --- | --- |
| `packages/app/src/services/quality-gate.ts` | sections 1–4; correct the sibling-suite comment (~:1060) that still mentions a workspace-wide coverage re-measure |
| `config/workflows/task-pipeline.yaml` | baseline capture |
| `.spur/config.yaml` | mapping; correct the `rules-post` comment |
| `packages/app/tests/services/quality-gate-affected-scope.test.ts` | selection, delta, exemptions, cap |
| `packages/app/tests/services/quality-gate-receipt.test.ts` | optional fields, reuse carry-over, readers |
| `packages/app/tests/services/quality-gate-timeout.test.ts` | heavy check timeout |
| `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts` | baseline written once, real index untouched |
| `packages/app/tests/workflow/composition-baseline.test.ts` | only if the YAML edit moves its recorded baseline |
| `docs/design/sdlc-actions.md` | `rules-post` row (~:95, says light + full; it is full only), `test-changed` row (~:101), the `scopeTestMap` paragraph (~:143) and the light-tier row (~:196, which also still lists `rules-post`) |

**Promotion to blocking (not part of this task).** Coverage may become blocking after at least 10 tasks with a following full gate, when at least 90 % of advisories were real shortfalls there and none of the gate's shortfalls was missing from them. The receipts hold the data. That change is an operator decision.

**Rejected.** The full heavy suite per task (cost); re-measuring the workspace on a shortfall (removed by 662092b31e); a blocking floor on related-test coverage (false positives above); a new manifest or config key for heavy sources (`scopeTestMap` already does it); a third `CheckStatus` value (every receipt reader would change).

### Plan

- [ ] 1. Write the failing gate tests for AC1–AC6 with fixture repositories and stub `test-changed` commands, so no real browser runs in unit tests.
- [ ] 2. Add the baseline capture to the pipeline YAML and the task-delta helper with its fallback.
- [ ] 3. Restore the two coverage helpers and add the advisory output, receipt field and reuse carry-over.
- [ ] 4. Split `heavyTests` out of `lightScope`; add the capped, time-bounded `test-heavy:<ws>` rows and `skippedChecks`.
- [ ] 5. Add the mapping to `.spur/config.yaml`; prove AC7 by resolving the real config against a middleware path.
- [ ] 6. Correct the design document, the config comment and the sibling-suite comment in the gate.
- [ ] 7. Record light-gate time on one unmapped change before and after (expected difference under 2 s) and on one mapped change (expected about 45 s more).
- [ ] 8. Run the listed test files in their workspace, then the full project gate once, because the gate itself changed; record the output in Testing.

### Solution

**Change map**

| File | Where | Change |
| --- | --- | --- |
| `packages/app/src/services/quality-gate.ts` | `:321`, `:347` | Optional `coverageAdvisories?: string[]` and `skippedChecks?: {id, reason}[]` on `CheckReceipt`, `BuildReceiptInput` and `buildReceipt` passthrough; `check-receipt/v1` and `CheckStatus` unchanged. |
| `packages/app/src/services/quality-gate.ts` | `:588-607`, `:776` | `LightScope.heavyTests`; `HEAVY_TEST_PATTERN`, `HEAVY_TEST_MAX_FILES = 4`, `HEAVY_TEST_TIMEOUT_MS = 120_000`; `lightScope` routes heavy candidates out of `tests` into `heavyTests` (declared mapping, changed heavy file, workspace/sibling mapping). |
| `packages/app/src/services/quality-gate.ts` | `:970` | `planHeavyChecks`: `test-heavy:<ws>` rows through `test-changed`, ≤4 sorted files, over-cap `skippedChecks` entries and `{id:'test-heavy', reason:'unmapped'}` when nothing is selected. |
| `packages/app/src/services/quality-gate.ts` | `:1008`, `:1028` | Restored `readCoverageConfig`; `changedCoverageAdvisories` reads the passing `test:<ws>` table against the task delta and emits `light coverage advisory:` lines (ignore globs exempt, no row no report, no floor no check). |
| `packages/app/src/services/quality-gate.ts` | `:1055` | `taskDeltaFiles`: `git diff --name-only <base.tree> <captured tree>`, corpus-excluded, existing only; missing/invalid baseline or failed diff falls back to `changed` with a reason. |
| `packages/app/src/services/quality-gate.ts` | `:1225-1264`, `:1353-1376` | `runLightGate`: task delta, heavy selection on the delta (mapping + heavy sibling suites), `test-heavy` timeout `min(gateTimeoutMs, 120 s)`, advisory tee to stdout+log+receipt, reuse carry-over of a reused `test:<ws>` row's advisories, receipt fields only when non-empty. |
| `config/workflows/task-pipeline.yaml` | `:249` | Precheck: `$wbs-base.sha` statement terminated, separate shell action writes `<wbs>-base.tree` once via `GIT_INDEX_FILE=<temp index>` (`git read-tree HEAD && git add -A -- . && git write-tree`), temp index removed; real index untouched. |
| `.spur/config.yaml` | `:191` | `builder.scopeTestMap` maps the server auth/gateway sources to the four `concurrent` browser proofs; the `rules-post` comment (~`:205`) no longer describes a blocking light coverage floor. |
| `docs/design/sdlc-actions.md` | `:95`, `:101`, `:166`, `:204` | `rules-post` full gate only; `test-changed` table is advisory in the light tier; `scopeTestMap` paragraph covers heavy proofs, cap/skips and advisory coverage; light-tier consumer row names `test-heavy:<ws>`. |
| `packages/app/tests/services/quality-gate-affected-scope.test.ts` | `:528+` | AC1–AC5, AC7: advisory output/status/no extra run, exemptions, delta attribution + fallback log, heavy fail row vs `test:<ws>` exclusion, cap 4 + over-cap skip, unmapped skip, repo mapping resolves exactly the four proofs. |
| `packages/app/tests/services/quality-gate-receipt.test.ts` | `:1136+` | AC6: optional fields leave `readReceiptStatus`/`receiptFailsAtDigest` results equal; `buildReceipt` passes them; a reused row's advisories carry over. |
| `packages/app/tests/services/quality-gate-timeout.test.ts` | end | Heavy check bounded by `min(gate budget, 120 s)` (`timeout after 200ms`); `HEAVY_TEST_TIMEOUT_MS = 120_000`. |
| `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts` | `:1156+` | Baseline action shape (temp index only, one `git add`) and execution: one valid tree hash, written once, real index untouched, uncommitted tree state captured. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R6 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R7 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| R8 | MET | .spur/config.yaml:191 |
| R9 | MET | docs/design/sdlc-actions.md:166 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC6 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC7 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-affected-scope.test.ts tests/services/quality-gate-fixall-baseline.test.ts tests/services/quality-gate-lock.test.ts tests/services/quality-gate-main.test.ts tests/services/quality-gate-receipt.test.ts tests/services/quality-gate-sdlc-actions.test.ts tests/services/quality-gate-timeout.test.ts tests/services/quality-gate-tree-receipt.test.ts tests/services/quality-gate.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| — | — | No P1–P4 findings. Requirements R1–R9 and AC1–AC7 all MET (verdict PASS, `.spur/run/1721-verdict.json`). The light gate now reports changed-file coverage as advisories only, runs affected heavy proofs in their own bounded `test-heavy:<ws>` rows, and attributes both to the precheck baseline tree. | — |

**Verification:** `packages/app` affected-scope/receipt/timeout/proof-chain/composition-baseline suites 119 pass / 0 fail; `bun run lint` (biome + typecheck) exit 0; `bun run bundle:config` regenerated the bundle from the edited YAML.

### References

- Feature: H16

### History

- 2026-12-25T02:09:37.772Z backlog → todo (system)
- 2026-12-25T05:11:24.906Z todo → wip (system)
- 2026-12-25T05:12:37.336Z wip → testing (system)
- 2026-12-25T05:12:38.268Z testing → done (system)

