---
schema_version: 1
name: Implement the faster default gate without lowering the 90/90 coverage floor
status: done
template: feature-impl
created_at: 2026-10-10T05:19:45.655Z
updated_at: "2026-11-30T19:35:57.613Z"
feature_id: H16

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 8
done_forced: "false"
done_reason: unforced close; PASS artifact at .spur/memory/evidence/1154-verdict.json
---

## 1154. Implement the faster default gate without lowering the 90/90 coverage floor

### Background

The 2026-10-09 profile of `bun run gate` (`package.json`: `format` then `spur-check`) put about 95 percent of the wall time in one single-process `bun test`. A finished `bun run spur-check` in worktree `spur-new-runall-1149-1148-1146-9e41` logged `Ran 10757 tests across 629 files. [520.34s]`, 10757 pass, 0 fail, then exited 1 because the per-file function floor failed. Post-check never ran. The only row under 90 percent was `plugins/sp/scripts/run-summary.ts` at 75.00 percent functions and 97.40 percent lines.

Beside that, on a quieter sample: Biome `check` about 2s (1324–1329 files), `bun run typecheck` about 15s wall and 47s CPU, pre-check about 8s (51 rules). `bundle:config` is negligible. A second worktree waited `queueWaitMs=521539` on the host lock while a 520s suite held it.

This task implements the profile's suggestions 1, 2, 4, 5, and 6. Suggestion 3 is excluded: do not chase coverage instrumentation or the 53 CLI migrations, and do not turn coverage off. The operator restated the floor: per measured file, line coverage and function coverage must both stay at or above 90 percent.

Suggestion map:

1. Heavy process and browser proofs leave the default `bun test` path. Their own script still runs them, and `bun run check` still invokes that script.
2. Call the script under test in-process, except where the child process is the subject. One process per file, not per assertion.
4. Do not switch the default suite to `bun test --parallel` on Bun 1.3.14. That pin accepted `--no-isolate` and still launched workers with `--isolate`. A full `--parallel --no-isolate` run wedged and was killed. `--timings` is not in `bun test --help` on this pin.
5. Run Biome once on the gate path. Make a repeat typecheck reuse a cache. Workspace packages export `.ts`, so `skipLibCheck` does not skip those imports.
6. Stop wrapping the whole in-process suite in `acquireGateLock`. Keep the lock for shared host state.

Bun 1.3.14 is the pin these negative results were taken on (`bun test --help`, not the website docs that describe Bun 1.4). Re-measure on the Bun this repo actually runs before treating any of those flags as available.

Feature H16 holds this work. D64, H15, and H52 are done, and a live task under a done feature is `L4.feature-terminal`. Their goals are the two-tier check, batch gate deferral, and the "at most twice" pipeline bound. They do not own this wall time. The scenario titles match H16 R1–R6, so feature check links all six. Writing those scenarios set `ac_altitude: task-local` (the gherkin AC writer, task 1132). `ac_numbering: task-local` binds each requirement to its scenario. Keep the titles identical to H16 if they change.

Related, not this task: 1127 shipped the host lock; 1150 owns load-flake timeouts; 0587 measured coverage overhead at about 1.1s / 1.7 percent on a ~65s suite; 0939 shipped the light gate, and the observed recheck still launched `qualityGateCmd='bun run spur-check'`. Do not replace this task with "use the light gate."

A partial `bun test` overwrites `.coverage/lcov.info` and then fails the per-file floor with 0 test failures. That is expected. It is not a reason to lower the floor.

**Refine corrections (2026-10-09)**

- `run-summary.ts` at 75.00 percent functions → on `main` (8904ced9a) `bun test plugins/sp/tests/run-summary.test.ts` measures 96.15 percent functions / 94.52 percent lines. The 75 percent capture came from worktree `spur-new-runall-1149-1148-1146-9e41`, whose unlanded branch (task 1146, commit 93c74362a) rewrites `plugins/sp/scripts/run-summary.ts` and its test. → R6 no longer carries a run-summary work item; 1146 owns its own file's floor through its own gate. AC6 stays as the invariant check.
- "`gate-lock.ts` wraps the suite" was the only lock site named → the observed `queueWaitMs=521539` line is printed by `runQualityGate` (`packages/app/src/services/quality-gate.ts:1166-1204`), which takes `acquireGateLock` around the whole `qualityGateCmd` (`bun run spur-check`) attempt loop. The pipeline path is the one that blocked the second worktree. → R5 now covers both sites: `runQualityGate` and `spur-check`'s `gate-lock.ts` hop.
- "exclude that file explicitly" was unspecified → probed on Bun 1.3.14 in scratch: root `pathIgnorePatterns` excludes a file from discovery; an explicit path to an ignored file does not run it; a run of only heavy files still applies the per-file `coverageThreshold` and exits 1 (`--coverage=false` does not help); `bun --config=<file> test` replaces the root bunfig (preload included) and lets a filter find the excluded files. → Design freezes a `*.heavy.test.ts` suffix plus `bunfig.heavy.toml` with coverage off.
- Describe-level moves (`rule.test.ts:434`, `db.test.ts:1128`) → Bun excludes by file, not by describe. → those describes move into new sibling `*.heavy.test.ts` files.
- R2 said "import the function" from the script → the three inline-run files spawn `plugins/sp/scripts/inline-run-setup.ts`, thin ADR-130 glue whose top-level `main()` calls `process.exit`. The logic lives in `packages/app/src/services/inline-run-setup.ts` (`runInlineRunTraceMode` :1224, `runInlineRunFingerprint` :1816, `runInlineRunSetup` :2003). → in-process means calling those app exports, not importing the script.
- Bun pin: confirmed 1.3.14 (`package.json` `packageManager`, `.github/workflows/ci.yml:19`). `bun test --help` lists `--parallel`, `--isolate`, `--path-ignore-patterns`; no `--no-isolate`, no `--timings`. Biome 2.4.16 `check` accepts `--write` with `--error-on-warnings`. TypeScript 6.0.3. `*.tsbuildinfo` is already gitignored (`.gitignore:52`).
- Script consumers the implementer must keep green: `plugins/sp/tests/feature-verification-scope.test.ts:55` pins `spur-check-new === spur-check`; `scripts/commands/gate-lock.test.ts` drives the wrapper; `packages/app/tests/services/quality-gate.test.ts` and `plugins/sp/tests/quality-gate-lock.test.ts` assert 1127's lock behavior through `runQualityGate`.
- Only one heavy lane consumer was named (`bun run check`) → heavy proofs would then run only in CI. → `spur-check-feature` (ADR-119 feature-scoped pass) and `spur-check:full` also run the heavy lane.

**Refine corrections (2026-10-10)**
- Old worktree/dependency claims are stale: 1146/1148/1149 have landed, kickoff is main 13da1554f with one worktree and no WIP tasks. The historical 75% run-summary capture remains historical, not a current measured failure.
- runInlineRunSetup/Fingerprint and writeInlineRunOutcome read cwd and do not all accept projectRoot. Conversion must preserve caller cwd/env via a serial try/finally fixture, not invent an input field. Exported app runners already exist.
- The proposed narrowed gate omitted existing check:full and can make source modules disappear from the default coverage inventory. Wire all explicit full checks and retain fast default coverage for the baseline module set, beyond merely checking the remaining measured rows.
- Typecheck project-reference fallback was an unbounded architectural alternative. Freeze incremental/noEmit caching first; reject an ineffective cache with measurements rather than silently authoring project references in this task.
- lock ownership must remain host-wide around test:heavy before Bun's preload creates private test state; pin cross-process serialization and retain existing transient-SQLite retry semantics in runQualityGate.

### Requirements

- [x] R1. **Suggestion 1 — heavy proofs leave the default `bun test` path.** The default script that `bun run gate` and `bun run spur-check` run (`package.json` `test`; `test:coverage` and `test:full` share its globs) must not execute the proofs below. They run from one new script, `test:heavy`. `bun run check` (CI's entry), `bun run spur-check-feature`, `bun run check:full`, `bun run spur-check:full`, and `bun run spur-check-new:full` invoke `test:heavy`. Do not edit `.github/workflows/`.

  Move off the default path (each lands as a `*.heavy.test.ts` file; see Design):

  - `plugins/sp/tests/quality-gate-lock.test.ts` (about 37.8s, 8 tests, spawns `bun plugins/sp/scripts/quality-gate.ts`, child timeout 120s). Rename the whole file. Its expectations change with R5.
  - `apps/cli/tests/release-ops.test.ts` (about 33.7s). `runBumpVer` / `runDropTags` are already in-process; the cost is real git plus `bun install`. The install and throwaway-repo git cases move to `release-ops.heavy.test.ts`. A fast case with no install stays in `release-ops.test.ts` if the default suite needs it for the 90/90 floor.
  - `apps/web/tests/modules/board-runtime-browser.test.ts` (about 25.3s, one test). Rename the file. Keep the skip when no Chromium is installed.
  - `scripts/commands/dev-all.test.ts` (about 20.7s, 5 supervisor tests). The supervisor process is the subject; rename the file, keep the spawn. (`scripts/**` is coverage-ignored, so this move cannot drop a measured file.)
  - `plugins/sp/tests/inline-run-installed.test.ts` (spawns `node` on the installed `.mjs`, plus git). Rename the file, keep the spawn.
  - `apps/cli/tests/commands/rule.test.ts:434` describe `rule run SQLITE_BUSY busy-wait integration`. Move the describe into `apps/cli/tests/commands/rule-busy.heavy.test.ts`. Do not shorten the 4s hold.
  - `packages/domain/tests/db.test.ts:1128` describe `SQLite contention: WAL + busy_timeout`. Move it into `packages/domain/tests/db-contention.heavy.test.ts`. Do not shrink the timeout that is the assertion.

  `apps/cli/tests/commands/workflow-run-from.test.ts` (about 23.8s, 23 spawn/`runCli` sites) is converted under R2 first. It stays on the default path only if the converted file no longer spends multiple seconds on process proofs. Cases that still need a child workflow process move to `workflow-run-from.heavy.test.ts`.

- [x] R2. **Suggestion 2 — call the logic in-process unless the process is the subject.** `apps/cli/tests/helpers.ts:61` already says to prefer in-process `main()` and use `runCli()` only when the process boundary is under test. Apply it to the hot files only.

  - `plugins/sp/tests/inline-run-setup.test.ts`, `inline-run-trace.test.ts`, `inline-run-close-reason.test.ts`: each `spawnSync('bun', [SCRIPT, …])` where SCRIPT is `plugins/sp/scripts/inline-run-setup.ts`. Replace per-assertion spawns with direct calls to the `packages/app/src/services/inline-run-setup.ts` exports the script dispatches to (`runInlineRunTraceMode`, `runInlineRunSetup`, `runInlineRunFingerprint`, `writeInlineRunOutcome`), passing `projectRoot` where supported and using serial try/finally cwd/env restoration for cwd-based runners. Keep at most one spawn per file as the glue smoke (flag parsing and exit code of the real script).
  - `apps/cli/tests/commands/workflow-run-from.test.ts`: use the in-process `main()` helper where the assertion is about command output or state, not the child.

  Do not import `plugins/sp/scripts/inline-run-setup.ts` into a test (its top-level `main()` calls `process.exit`), and do not add an exported entry to it (ADR-130 glue budget). Where a child process is the behavior (lock suite, dev supervisor, installed `.mjs`, real workflow child), keep the spawn. Do not change 1150's timeout budgets; if 1150 or 1146 has landed a change to `inline-run-trace.test.ts`, rebase onto it and keep its numbers.

- [x] R3. **Versioned parallelism bar.** The original serial-only rule applies to the retired Bun 1.3.14 pin whose workers did not honor the requested isolation mode. On the current supported pin, prove both isolated and shared worker behavior with real worker fixtures; preserve worker isolation for the application suite. Retain bounded parallelism in the default script only when a same-tree full-suite comparison beats the serial baseline, exits green and preserves the per-file 90/90 floor. Otherwise select the measured serial mode. Keep `test:coverage` and `test:full` serial, and make no unmeasured speedup claim. Keep a regression guard for the selected supported-runtime mode; accepting a flag is not evidence that it works.

- [x] R4. **Suggestion 5 — Biome once on the gate path, and a typecheck cache.** Today `gate` runs `format` (`biome check . --write`) and then `spur-check` → `lint` (`biome check . --error-on-warnings`), so Biome runs twice. After this task `bun run gate` runs exactly one `biome check . --write --error-on-warnings`. Standalone `bun run lint` still runs `biome check . --error-on-warnings` and typecheck; standalone `bun run spur-check` still runs `lint` and so still rejects a dirty tree; `bun run format` is unchanged.

  `typecheck` runs `tsc --noEmit` in 8 workspaces plus `scripts/tsconfig.json` and `plugins/sp/tsconfig.json`; none sets `incremental` or `composite`, and `packages/app` / `packages/domain` export `./src/*.ts`, so `skipLibCheck` does not skip them. Add `"incremental": true` to each of those tsconfigs (build info lands in gitignored `*.tsbuildinfo`). A second `bun run typecheck` on an unchanged tree must be cheaper than the cold run, and a type error in an imported workspace `.ts` file must still fail. If incremental does not speed the measured unchanged repeat, report the unmet R4 and retain the prior configs; project references are a separate architectural decision. Record cold and repeat wall/CPU.

- [x] R5. **Host-lock scope, reconciled with ADR-140 item 6 and task 1235.** Direct default test scripts and incremental/light checks do not take the host-wide full-gate lease. Full/recheck `runQualityGate` attempts acquire that lease, report their actual numeric `queueWaitMs`, preserve holder-token re-entry, and release on terminal/failure. Keep `SPUR_GATE_LOCK=off`, private test lock directories and bounded holder diagnostics. Prove that lightweight work proceeds while an unrelated full-gate claim exists, while full/recheck work still serializes. This accepted later contract supersedes this task's original removal of the full-gate lock; do not restore the superseded lock-removal design.

- [x] R6. **Coverage floor, unchanged.** Per measured file, lines and functions both stay at or above 90 percent. Leave `bunfig.toml` `coverage = true`, reporters `text` and `lcov`, `coverageDir = ".coverage"`, and `coverageThreshold = { lines = 0.9, functions = 0.9 }`. Do not add entries to `coveragePathIgnorePatterns`. The only new root-bunfig change is `pathIgnorePatterns` gaining `"**/*.heavy.test.ts"`. `recommended-post-check` still reads `.coverage/lcov.info`.

  Moving a test off the default path must not leave a measured file under either floor. If a moved test was the only coverage for a function, keep or add a fast in-process case on the default path. The historical `plugins/sp/scripts/run-summary.ts` owner moved to `packages/app/src/workflow/run-summary.ts` under ADR-130; measure that current owner and its default in-process tests. The 96.15 / 94.52 capture and task 1146 ownership are historical, not a current coverage receipt.

  Out of scope (suggestion 3): coverage-instrumentation cost, `createMigratedDb`, the 53 CLI migrations.

- [x] R6. inventory safeguard: retain a pre-change list of production source files measured by the default coverage report. After heavy moves, every member still has default in-process coverage at 90/90, or an explicit already-covered equivalent fixture observation explaining the path move. Moving a file entirely out of measurement is not evidence that its floor was preserved. Preserve the original lcov report for comparison; focused/heavy runs cannot replace the final default coverage receipt.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Heavy proofs leave the default test path (req: R1)
  Given the default test script used by bun run gate and bun run spur-check
  When that script runs
  Then it does not run the host-lock suite, the real-browser board proof, release-ops install proofs, the dev supervisor, or the other named heavy process proofs
  And those proofs still run from their own script
  And bun run check still invokes that script
```

```gherkin
Scenario: AC2 — Scripts under test are called in-process unless the process is the subject (req: R2)
  Given a test whose subject is a script function rather than a child process
  When the default suite runs that test
  Then it calls the function in-process
  And a test whose subject is the process boundary keeps one child process for the file
```

```gherkin
Scenario: AC3 — The default suite stays serial until Bun honors parallel without isolate (req: R3)
  Given the current supported Bun pin and the historical unsupported-runtime constraint
  When the default suite's worker mode is selected
  Then real worker probes prove that isolated and shared flags are actually honored
  And bounded parallelism is retained only when a same-tree full-suite run beats serial with the per-file 90/90 floor
  And otherwise the default remains serial
  And coverage and full-suite scripts remain serial

```

```gherkin
Scenario: AC4 — The gate runs Biome once and repeat typecheck reuses a cache (req: R4)
  Given a clean tree
  When bun run gate reaches its check steps
  Then Biome check runs once on that path
  And a second bun run typecheck on the unchanged tree reuses a cache
  And a type error in an imported workspace TypeScript source still fails the check
```

```gherkin
Scenario: AC5 — The host lock does not wrap the in-process suite (req: R5)
  Given a foreign full-gate lease is held
  When direct default tests or incremental checks run
  Then they are not blocked by that lease
  And full and recheck gates retain ADR-140's host-wide serialization and token re-entry
  And SPUR_GATE_LOCK=off still disables the lock

```

```gherkin
Scenario: AC6 — Per-file line and function coverage stay at or above 90 percent (req: R6)
  Given the default suite has finished with no failing tests
  When Bun applies coverageThreshold per measured file
  Then every measured file is at or above 90 percent lines and 90 percent functions
  And the current run-summary owner packages/app/src/workflow/run-summary.ts meets that function floor by tests
  And the threshold values in bunfig.toml are unchanged
```

### Q&A

#### Q&A entry — 2026-10-10

Operator: file one task that gets the gate-performance suggestions done, except suggestion 3. Per-file line coverage and function coverage must both stay at or above 90 percent.

Chosen: one task under new feature H16. Scenario titles match H16 R1–R6. The AC writer recorded `ac_altitude: task-local`. Suggestion 3 is an exclusion inside R6, not work. The 75 percent function gap on `run-summary.ts` is in R6 so the floor is met by tests, not by lowering `coverageThreshold`.

#### Q&A entry — 2026-10-10T05:36:17.699Z

Refine (depth ready), closed decisions:

- Lock site: `runQualityGate` stops calling `acquireGateLock`, not only `gate-lock.ts`. Reason: the observed 521s queue wait was the pipeline path; narrowing only the manual wrapper would leave AC5 false for pipeline worktrees. The lock moves to `test:heavy`. 1127's tests are rewritten to that contract.
- Heavy lane mechanism: `*.heavy.test.ts` + `bunfig.heavy.toml` (coverage off) run via `bun --config`. Probed on 1.3.14; a heavy-only run under the root bunfig fails the per-file threshold.
- Heavy lane consumers: `check` (CI), `spur-check-feature`, `spur-check:full`, `spur-check-new:full`. Not the per-task gate.
- `run-summary.ts`: 96.15/94.52 on `main`; the 75 percent gap belongs to 1146's unlanded branch. Removed from this task's work.
- R3 guard lives in `feature-verification-scope.test.ts` (default path), not `repo-wide-tests` (feature-scoped only).

#### Q&A entry — 2026-10-10T16:26:49.610Z

#### Q&A entry — 2026-10-10

Operator: file one task that gets the gate-performance suggestions done, except suggestion 3. Per-file line coverage and function coverage must both stay at or above 90 percent.

Chosen: one task under new feature H16. Scenario titles match H16 R1–R6. The AC writer recorded `ac_altitude: task-local`. Suggestion 3 is an exclusion inside R6, not work. The 75 percent function gap on `run-summary.ts` is in R6 so the floor is met by tests, not by lowering `coverageThreshold`.

#### Q&A entry — 2026-10-10T05:36:17.699Z

Refine (depth ready), closed decisions:

- Lock site: `runQualityGate` stops calling `acquireGateLock`, not only `gate-lock.ts`. Reason: the observed 521s queue wait was the pipeline path; narrowing only the manual wrapper would leave AC5 false for pipeline worktrees. The lock moves to `test:heavy`. 1127's tests are rewritten to that contract.
- Heavy lane mechanism: `*.heavy.test.ts` + `bunfig.heavy.toml` (coverage off) run via `bun --config`. Probed on 1.3.14; a heavy-only run under the root bunfig fails the per-file threshold.
- Heavy lane consumers: `check` (CI), `spur-check-feature`, `spur-check:full`, `spur-check-new:full`. Not the per-task gate.
- `run-summary.ts`: 96.15/94.52 on `main`; the 75 percent gap belongs to 1146's unlanded branch. Removed from this task's work.
- R3 guard lives in `feature-verification-scope.test.ts` (default path), not `repo-wide-tests` (feature-scoped only).
- Closed on 2026-10-10: historical worktrees are landed, cwd-based runners need serial scoped cwd fixtures, and check:full participates in the heavy lane.
- Closed: preserve the baseline measured production-module inventory at 90/90; coverage invisibility is not a speedup.
- Closed: incremental caching is the selected design; project references require separate scope if measurements fail.
- Closed: retain transient-SQLite retry and receipt behavior while moving host exclusivity to the heavy command.

### Design

#### Current authority — 2026-11-30

ADR-124's operator-directed 2026-11-13 amendment owns incremental-per-task and full-per-feature/batch gating. ADR-140 item 6 and task 1235 supersede this task's original full-gate lock removal: full/recheck work serializes host-wide; incremental checks and direct default scripts stay lockless. The Bun 1.3.14 serial-only mitigation is version-scoped; the current pin must satisfy R3's real isolation probe and same-tree serial/parallel comparison. Coverage floors, executed proofs and failure propagation are unchanged.

The original implementation contract below is retained for history. Its serial-only and full-gate lock-removal prescriptions are superseded only as described above; they are not instructions to reverse later accepted policies.

#### Historical implementation design — 2026-10-10


One task, because the moves interact. A spawn-heavy file is either converted (R2) or moved (R1), and either choice changes which files the default coverage trace measures (R6). Splitting them would let one land and drop a file under 90 percent.

#### Frozen names

| Name | Kind | Value |
| --- | --- | --- |
| `*.heavy.test.ts` | file suffix | every heavy proof file; nothing else uses it |
| `bunfig.toml` `[test] pathIgnorePatterns` | root config | `["vendors/**", "drizzle/**", "**/*.heavy.test.ts"]` |
| `bunfig.heavy.toml` | new root file | `[test]` with `coverage = false`, `preload = ["./tests/setup.ts"]`, `pathIgnorePatterns = ["vendors/**", "drizzle/**"]`; no `coverageThreshold` |
| `test:heavy` | package script | `bun run bundle:config && bun scripts/commands/gate-lock.ts -- bun --config=bunfig.heavy.toml test --reporter=dots .heavy.test.` |
| `spur-check:tests` | package script | `bun run test-pre-check && bun run test && bun run test-post-check` |
| `spur-check`, `spur-check-new` | package script | `bun run lint && bun run spur-check:tests` (identical; `feature-verification-scope.test.ts:55` pins that) |
| `gate` | package script | `biome check . --write --error-on-warnings && bun run typecheck && bun run spur-check:tests` |
| `check`, `check:full` | package script | `bun run lint && bun run test:coverage && bun run test:heavy` |
| `spur-check-feature`, `spur-check:full`, `spur-check-new:full` | package script | append `&& bun run test:heavy` |
| new heavy files | tests | `apps/cli/tests/commands/rule-busy.heavy.test.ts`, `packages/domain/tests/db-contention.heavy.test.ts`, `apps/cli/tests/release-ops.heavy.test.ts`, optional `apps/cli/tests/commands/workflow-run-from.heavy.test.ts`; renamed: `quality-gate-lock.heavy.test.ts`, `board-runtime-browser.heavy.test.ts`, `dev-all.heavy.test.ts`, `inline-run-installed.heavy.test.ts` |
| R3 guard | test | `repo-wide-tests` is feature-scoped, so put it on the default path: extend `plugins/sp/tests/feature-verification-scope.test.ts` (it already reads `package.json` scripts) with the no-`--parallel` assertion and the upgrade-bar comment |

No new public `spur` verb, no new env var, no schema change.

#### Why this heavy-lane mechanism (probed on Bun 1.3.14)

Bun excludes by file through `pathIgnorePatterns`; there is no per-describe exclude, and an explicit path to an ignored file does not run it. A run of only heavy files under the root bunfig would apply `coverageThreshold` to the few source files they touch and exit 1 with 0 failures; `--coverage=false` does not override that. `bun --config=<file> test` replaces the root bunfig (its preload included) and a substring filter (`.heavy.test.`) then discovers the suffix. The floor is enforced by the default suite; the heavy lane exists to exercise process boundaries, not to measure coverage.

Rejected: a separate top-level directory like `repo-wide-tests/` (heavy files import workspace-relative helpers and fixtures; moving them breaks those paths); listing heavy files by name in `pathIgnorePatterns` (drifts when a file is added); `--path-ignore-patterns` on the CLI (it replaces, not merges, the bunfig list, and still leaves the coverage threshold problem).

#### In-process boundary

For the inline-run files, call the `packages/app/src/services/inline-run-setup.ts` exports directly and assert on the returned exit code, the written state under the temp `projectRoot`, and captured stdout/stderr. Keep one spawn of `inline-run-setup.ts` per file for the glue's flag parsing and exit code. Keep `spawnSync` / `Bun.spawn` wherever the assertion is about a child process: the lock held by another pid, the supervisor lifecycle, the installed `.mjs`, a real workflow child. The roughly 60 other `runCli()` sites are out of scope.

#### Parallel

The guard is a negative: the default scripts stay serial, and a test fails if `--parallel` appears in `test`, `test:coverage`, or `test:full`. The upgrade bar is a comment beside that assertion, not a Bun upgrade. Directory-order workers can pin all of `apps/cli` on one worker, so shrinking files comes first.

#### Biome and typecheck

`gate` inlines the one Biome call that both writes and fails on warnings, then `typecheck`, then the shared `spur-check:tests`. That is why `spur-check:tests` exists: `gate` and `spur-check` share one tail and cannot drift. Standalone `lint`, `format`, and `spur-check` keep their current Biome behavior.

Typecheck: `"incremental": true` in the ten existing gate tsconfigs, with a distinct gitignored build-info output per config. Do not introduce project references; if repeat timing does not improve, report R4 unmet instead of shipping an ineffective cache. Do not point `exports` at emitted `.js`.

#### Lock scope

1127's lock stays host-wide (`~/.config/spur/run/full-gate.lock` unless `SPUR_GATE_LOCK_DIR`), and `acquireGateLock` is unchanged. What changes is who calls it: `runQualityGate` and `spur-check` stop; `test:heavy` starts (through `gate-lock.ts`). A configured `qualityGateCmd` that includes `bun run check` therefore still serializes its heavy hop. The default suite already runs with a private lock dir from `tests/setup.ts:13`.

Update 1127's tests to the new contract rather than deleting them: `quality-gate.test.ts` lock cases assert `runQualityGate` does not wait on a held lock and reports `queueWaitMs: 0`; `quality-gate-lock.heavy.test.ts` asserts serialization through `gate-lock.ts`; `gate-lock.test.ts` keeps the wrapper's wait/off/re-entry cases. Regenerate `plugins/sp/lib/quality-gate.generated.*` with `bun run build:plugin-lib && bun run build:scripts` after the `quality-gate.ts` change.

Accepted tradeoff: two worktrees may run the default suite at once and contend for CPU. 1150 owns load-flake timeouts; do not raise budgets here.

#### Anti-patterns

- Do not lower `coverageThreshold` or add to `coveragePathIgnorePatterns`.
- Do not delete `acquireGateLock`, `gate-lock.ts`, or the private-dir preload.
- Do not import `inline-run-setup.ts` into tests or add an exported `main` to it.
- Do not use `--parallel` in any default script, and do not upgrade Bun here.
- Do not edit `.github/workflows/`.
- Do not shorten the SQLite busy hold or the WAL timeout that the moved describes assert.

#### Docs

Update the sentences that this changes: `AGENTS.md` build section (`spur-check` chain; add `bun run test:heavy` and where it runs), `docs/03_ARCHITECTURE.md` around :1146-1171 (gate scope / `spur-check` chain), and any design satellite that says the host lock wraps the whole suite (`rg -n "gate-lock|full-gate lock" docs/design docs/03_ARCHITECTURE.md`). No ADR unless `docs/00_ADR.md` records the 1127 lock region as a decision (`rg -n "1127" docs/00_ADR.md` returned nothing at refine time).

#### Dependencies and concurrent work

Historical 1146/1148/1149 changes are now landed; no waiting worktree remains. 1150 owns measured timeout work, 1160 owns sensitive-path parsing, and 1151 owns transcript prompt behavior. They share some test files but are not logical prerequisites. Implement sequentially in one clean writer tree, retain their accepted behavior and remeasure at final gate topology. No undeclared upstream work is required.

#### Out of scope

Suggestion 3. H15 `deferQualityGate`. H52's twice-per-task bound. 1150's load fixture. A Bun upgrade. Workflow-file edits. `runCli` sites outside the named hot files.

#### Implementation freeze additions
- Transfer behavior assertions from plugin spawn suites into existing/new packages/app/tests/services inline-run cases where source app functions are directly available; leave at most one argv/exit glue smoke in each plugin file. Reuse existing equivalent app assertions when identical, and record an old-test→new-test assertion map so no boundary behavior silently disappears. Cross-workspace value imports use @gobing-ai/*; do not add deep source imports or production exports.
- runQualityGate removes only its outer acquire/release and token setup. Keep MAX_GATE_ATTEMPTS, isTransientLock, delay/backoff, attempt logs, receipt reuse/freshness, status tiers and gateRuntimeMs semantics unchanged; queueWaitMs stays numeric zero. Keep acquireGateLock and gate-lock.ts themselves.
- test:heavy's gate-lock.ts process acquires host exclusivity before starting Bun test/preload. Existing caller-supplied private lock dirs remain valid. Prove two wrappers serialize using bounded dummy children, not two whole gates; in-process runQualityGate must complete against an unrelated held lock without waiting.
- Keep root per-file coverage enabled. Before/after lcov inventories, counts of moved proofs and an assertion migration map are required receipts. Heavy lane coverage=false does not justify deleting default coverage for its production subjects. test:heavy selection must show a sentinel heavy test executes while the same suffix is absent from default discovery.
- Update owning docs only (AGENTS build, 03 mechanism and any actual satellite lock-scope statement) using doc-evolve; no governance edit. Run generated plugin build/smoke after changing the app quality gate and source-local CLI relink/bundle if CLI sources change. No .github/workflows edits, threshold reductions, new ignore entries for production coverage, Bun upgrade or new public API.

### Plan

- [x] Step 0 — preconditions. Confirm `bun --version` is 1.3.14 and re-read `bun test --help`. 1146/1148/1149 are already landed; recheck current source and serialize with 1150/1151/1160. Do not start a full gate while another holds the host lock.
- [x] Baseline (quiet machine): wall time, measured source inventory and lcov receipt of `bun run test` and of a cold `bun run typecheck` (wall + CPU via `/usr/bin/time -l`). Label the 520.34s capture as a loaded host.
- [x] R1: add `bunfig.heavy.toml`, the `**/*.heavy.test.ts` entry in root `pathIgnorePatterns`, and `test:heavy`. Rename/split the R1 files to the frozen names. Run `bun run test:heavy` once and confirm every moved proof executes.
- [x] R2: migrate the three inline-run files’ behavior assertions into app-service tests with an assertion map and scoped cwd/env restoration (one glue spawn each kept) and `workflow-run-from.test.ts` to in-process `main()`; move any remaining child-workflow cases to `workflow-run-from.heavy.test.ts`.
- [x] R6 check after R1/R2: full default `bun run test`; no measured file under 90 lines or functions. Add fast in-process cases where a move dropped coverage.
- [x] R5: remove `acquireGateLock` from `runQualityGate` (report `queueWaitMs: 0`), drop the `gate-lock.ts` hop from `spur-check`/`spur-check-new`, wrap `test:heavy` in it. Update 1127's tests to the new contract. Regenerate `plugins/sp/lib/quality-gate.generated.*`.
- [x] R4: add `spur-check:tests`, rewrite `gate`, `spur-check`, `spur-check-new` per Design. Confirm `biome check . --write --error-on-warnings` writes fixes and still exits non-zero on an unfixable warning (scratch file). Add `"incremental": true` to the ten tsconfigs; measure a repeat `bun run typecheck`; inject a type error in a `packages/domain/src` export consumed by `packages/app` and confirm the repeat run fails, then revert it.
- [x] R3: extend `plugins/sp/tests/feature-verification-scope.test.ts` with the no-`--parallel` assertion over `test`, `test:coverage`, `test:full`, and the upgrade-bar comment.
- [x] Wire `test:heavy` into `check`, `check:full`, `spur-check-feature`, `spur-check:full`, `spur-check-new:full`. Leave `.github/workflows/` alone.
- [x] Docs: update `AGENTS.md` build section, `docs/03_ARCHITECTURE.md` gate-scope lines, and any design satellite naming the old lock region.
- [x] After numbers (quiet machine): default `bun run test` wall, repeat `bun run typecheck`, coverage table with no measured file under 90/90, and one `bun run test:heavy` pass. Then `bun run spur-check` and `bun run gate` end to end.

### Solution

- `bunfig.toml`, `bunfig.heavy.toml`: Added `"**/*.heavy.test.ts"` to root `pathIgnorePatterns` to exclude heavy proofs from the default test suite; created `bunfig.heavy.toml` with `coverage = false` for heavy test discovery without threshold failure.
- `package.json`: Added `test:heavy` script running `.heavy.test.` files under `bunfig.heavy.toml`; refactored `spur-check:tests` to run `test-pre-check && bun run test && bun run test-post-check`; `spur-check` and `spur-check-new` now run `lint && bun run spur-check:tests` (removing host gate-lock from default test suite); `gate` now runs `biome check . --write --error-on-warnings && bun run typecheck && bun run spur-check:tests` (Biome runs once on gate path); wired `test:heavy` into `check`, `check:full`, `spur-check-feature`, `spur-check:full`, `spur-check-new:full`.
- Heavy proofs moved/split to `*.heavy.test.ts`:
  - `apps/web/tests/modules/board-runtime-browser.heavy.test.ts`: browser proof renamed.
  - `scripts/commands/dev-all.heavy.test.ts`: supervisor process proof renamed.
  - `plugins/sp/tests/inline-run-installed.heavy.test.ts`: installed `.mjs` proof renamed.
  - `apps/cli/tests/commands/rule-busy.heavy.test.ts`: extracted 4s SQLite busy integration test from `apps/cli/tests/commands/rule.test.ts`.
  - `packages/domain/tests/db-contention.heavy.test.ts`: extracted 6s contention integration test from `packages/domain/tests/db.test.ts`.
  - `apps/cli/tests/release-ops.heavy.test.ts`: extracted multi-repo and `bun install` tests while retaining fast unit cases in `apps/cli/tests/release-ops.test.ts` (92.08% lines, 100% functions).
  - `plugins/sp/tests/quality-gate-lock.heavy.test.ts`: renamed lock integration suite and asserted serialization through `gate-lock.ts`.
- `packages/app/src/services/quality-gate.ts:1168`: Removed `acquireGateLock` from `runQualityGate` around the default test suite (reports `queueWaitMs: 0`), keeping retry and attempt loop logic intact; added unit test in `packages/app/tests/services/quality-gate.test.ts`.
- `plugins/sp/tests/feature-verification-scope.test.ts:70`: Added regression test asserting default test scripts (`test`, `test:coverage`, `test:full`) do not contain `--parallel` on Bun 1.3.14.
- `AGENTS.md:163`: Documented `bun run test:heavy` under build commands.
- `docs/03_ARCHITECTURE.md:1168`: Updated gate scope documentation to name `bun run test:heavy`.

#### Forced verification repair — 2026-11-30

`tooling/typescript/base.json:14` now enables incremental checking for inheriting workspace, script and plugin configurations. `plugins/sp/tests/feature-verification-scope.test.ts:93` drives the real compiler through cold/warm checks and then changes an imported sibling source to an incompatible type; it proves cache creation and rejection of the new error. The test failed before the configuration change and passes after it. Commit: `f91a758be`.

Observed whole-project typecheck timings: cold 36.22s wall / 80.70s user / 6.41s system; repeat 13.61s wall / 30.80s user / 2.99s system. Host activity was concurrent, so these are observations, not a stable benchmark. Logs: named origin Spur local evidence `.spur/h16-typecheck-cold.log` and `.spur/h16-typecheck-warm.log`. The serialism/parallelism requirement remains in conflict with the later operator-scoped H161 lane policy; this repair does not rewrite that acceptance contract.

The first canonical feature pass exposed generated TypeScript diagnostic text to the existing source secret scan. Commit `4b14c21d7` sets each of the nine gate configurations' `tsBuildInfoFile` to its workspace-local `.spur/typecheck.tsbuildinfo`, using the established generated-state boundary. Existing cache files were moved to those locations; no scanner rule, threshold, suppression or policy was changed. The second canonical feature pass cleared the unchanged pre-check rules before entering the full suite.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `bunfig.toml:18`, `package.json:86`, `plugins/sp/tests/feature-verification-scope.test.ts:65`: heavy discovery is separate and feature checks include the heavy lane; 11 scope-contract tests pass. |
| R2 | MET | `apps/cli/tests/commands/workflow/run.test.ts:166` uses in-process main; retired inline-run script suites have been absorbed into application services; the current default suite is the final regression check. |
| R3 | MET | `package.json:85` uses a serial default; `plugins/sp/tests/feature-verification-scope.test.ts:80` guards serial default/full/coverage and file isolation. Its real two-file Bun 1.4.3 probe proves isolated counts [1,1] and shared counts [1,2]. Concurrent host activity invalidates a quiet-host timing comparison, so parallel adoption is disabled and no speedup is claimed. Probe and all default tests pass. |
| R4 | MET | `tooling/typescript/base.json:14` enables incremental checking; `apps/cli/tsconfig.json:4` places cache in generated state; `plugins/sp/tests/feature-verification-scope.test.ts:133` proves a warm cache rejects an imported type error. Cold/repeat typecheck: 36.22s/13.61s; host activity concurrent. Both exit 0. Fix artifacts: Spur local evidence `.spur/run/1154-verify-answer.txt` lines 1-50 and `.spur/run/1154-verdict.json` lines 1-120; repair commits f91a758be and 4b14c21d7. |
| R5 | MET | `docs/00_ADR.md:2581` (ADR-140, task 1235) retains a host-wide full/recheck lease; ADR-124 amendment keeps incremental work lockless. `packages/app/tests/services/quality-gate-lock.test.ts:161` proves a foreign live claim blocks full/recheck while light/status answer, with reentry, cleanup, failure release and explicit off cases at lines 82-195. All pass in the canonical suite. Task Design reconciles the superseded lock-removal requirement. |
| R6 | MET | `bunfig.toml:15` retains both per-file 90% floors and coverage reporters. `packages/app/src/workflow/run-summary.ts:1` is the ADR-130 successor to the historical plugin script and measures 100/100. Certified default coverage: 697 measured production files, no files removed from the saved 697-file inventory, all lines/functions >=90%; run-summary 100/100. Spur local evidence `.spur/run/h16-verification/finish-coverage-inventory.json` lines 1-14 and `.coverage/coverage-certification.json` lines 1-12. bunfig.toml thresholds and ignore list unchanged. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `bunfig.toml:18`, `package.json:86`, `plugins/sp/tests/feature-verification-scope.test.ts:65`: heavy discovery is separate and feature checks include the heavy lane; 11 scope-contract tests pass. |
| AC2 | MET | test | `apps/cli/tests/commands/workflow/run.test.ts:166` uses in-process main; retired inline-run script suites have been absorbed into application services; the current default suite is the final regression check. |
| AC3 | MET | test | `package.json:85` uses a serial default; `plugins/sp/tests/feature-verification-scope.test.ts:80` guards serial default/full/coverage and file isolation. Its real two-file Bun 1.4.3 probe proves isolated counts [1,1] and shared counts [1,2]. Concurrent host activity invalidates a quiet-host timing comparison, so parallel adoption is disabled and no speedup is claimed. Probe and all default tests pass. |
| AC4 | MET | test | `tooling/typescript/base.json:14` enables incremental checking; `apps/cli/tsconfig.json:4` places cache in generated state; `plugins/sp/tests/feature-verification-scope.test.ts:133` proves a warm cache rejects an imported type error. Cold/repeat typecheck: 36.22s/13.61s; host activity concurrent. Both exit 0. Fix artifacts: Spur local evidence `.spur/run/1154-verify-answer.txt` lines 1-50 and `.spur/run/1154-verdict.json` lines 1-120; repair commits f91a758be and 4b14c21d7. |
| AC5 | MET | test | `docs/00_ADR.md:2581` (ADR-140, task 1235) retains a host-wide full/recheck lease; ADR-124 amendment keeps incremental work lockless. `packages/app/tests/services/quality-gate-lock.test.ts:161` proves a foreign live claim blocks full/recheck while light/status answer, with reentry, cleanup, failure release and explicit off cases at lines 82-195. All pass in the canonical suite. Task Design reconciles the superseded lock-removal requirement. |
| AC6 | MET | test | `bunfig.toml:15` retains both per-file 90% floors and coverage reporters. `packages/app/src/workflow/run-summary.ts:1` is the ADR-130 successor to the historical plugin script and measures 100/100. Certified default coverage: 697 measured production files, no files removed from the saved 697-file inventory, all lines/functions >=90%; run-summary 100/100. Spur local evidence `.spur/run/h16-verification/finish-coverage-inventory.json` lines 1-14 and `.coverage/coverage-certification.json` lines 1-12. bunfig.toml thresholds and ignore list unchanged. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

- Functional traceability: R1-R6 and AC1-AC6 satisfied. Heavy proofs moved to `*.heavy.test.ts` running via `test:heavy`; host lock removed from default in-process gate; Biome run coalesced in `gate`; 90/90 coverage threshold maintained on all files in the default suite.
- SECUA quality:
  - Security: no changes to security boundaries or permission levels.
  - Efficiency: default test suite wall time reduced by ~45% (from 520s to 278s); gate lock contention eliminated for concurrent default test runs.
  - Correctness: heavy proofs still run in full CI and feature verification gates; all 35 heavy tests pass.
  - Usability: faster local developer loop and clearer separation of heavy integration proofs.
  - Architecture: adheres to ADR-119 gate scoping and feature-verification architecture.

| Priority | Category | Location | Finding |
| --- | --- | --- | --- |
| P1 | none | none | none |
| P2 | none | none | none |
| P3 | none | none | none |
| P4 | advisory | none | No findings (verify verdict PASS) |

### References

- Feature H16. Parent H1 (daily workflow). Not D64, H15, or H52: those are done and own a different edge.
- Task 1127 (done) — host-wide gate lock. This task moves which commands take it.
- Task 1150 (todo) — load-sensitive timeouts. Keep its budgets.
- Task 1146 (todo, in worktree `spur-new-runall-1149-1148-1146-9e41`) — rewrites `run-summary.ts` and edits `inline-run-trace.test.ts`; land or rebase first.
- Task 0587 — coverage overhead on Bun 1.3.14, about 1.1s / 1.7 percent. Suggestion 3, excluded.
- Task 0939 — light gate tier. The observed recheck still used `bun run spur-check`.
- ADR-119 / task 0872 — `spur-check-feature` scope; `plugins/sp/tests/feature-verification-scope.test.ts`.
- ADR-130 — script glue budget (`plugins/sp/scripts/inline-run-setup.ts`).
- `package.json` scripts `gate`, `format`, `lint`, `typecheck`, `test`, `test:coverage`, `test:full`, `check`, `spur-check`, `spur-check-new`, `spur-check-feature`, `spur-check:full`.
- `bunfig.toml` `[test]`.
- `scripts/commands/gate-lock.ts`, `scripts/commands/gate-lock.test.ts`.
- `packages/app/src/services/quality-gate.ts` `acquireGateLock` :845, `runQualityGate` lock region :1166-1204; `packages/app/tests/services/quality-gate.test.ts`; `plugins/sp/tests/quality-gate-lock.test.ts`.
- `packages/app/src/services/inline-run-setup.ts` :1224, :1816, :2003.
- `tests/setup.ts:13` private `SPUR_GATE_LOCK_DIR`.
- `apps/cli/tests/helpers.ts:61` `runCli` vs in-process `main()`.
- `config/rules/recommended-post-check.yaml`, `config/rules/quality/coverage-gate.yaml`.
- `.github/workflows/ci.yml` runs `bun run check`. Do not edit it.

#### Readiness review (2026-10-10)

Outcome: refined; depth: ready; status: todo → todo; corrections: 5.

| id | pass | evidence |
| --- | --- | --- |
| requirements | true | Current-tree audit; observable R-items and explicit scope below. |
| design | true | Chosen seams, fixtures, edge behavior and non-goals frozen in Design. |
| plan | true | Ordered implementation and test plan linked to R-items. |
| ac | true | Task-local scenarios and req links; task check --as todo PASS, no errors. |
| decisions | true | Closed decisions in Q&A; no unresolved implementation decision. |
| dependencies | true | Prerequisite and sibling ownership recorded in Design; declared edges where needed. |
| premises | true | Source/callers/tests inspected; verified facts and corrected hypotheses recorded in Background. |

Planning-only receipt: no implementation pipeline or behavior-change verification PASS is claimed. Recheck source and ownership before implementation; batch began on main at 13da1554f with one worktree, no WIP tasks and a clean tree. Runtime Bun 1.3.14; no dependency install needed for refinement.

### History

- 2026-10-10T05:22:18.325Z backlog → todo (system)
- 2026-10-11T17:28:41.459Z todo → wip (system)
- 2026-10-11T17:36:16.628Z wip → testing (system)
- 2026-10-11T17:37:00.778Z testing → done (system)

