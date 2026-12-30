---
schema_version: 1
id: "H16"
name: "Faster default quality gate while keeping per-file 90/90 coverage"
status: active
priority: P2
tags: []
created_at: "2026-10-10T05:19:09.284Z"
updated_at: "2026-12-30T22:39:00.633Z"
---

# H16: Faster default quality gate while keeping per-file 90/90 coverage

## Goal

Make the default `bun run gate` path faster without moving the coverage floor.

On the 2026-10-09 capture, `bun run spur-check` spent 520.34s in one single-process `bun test` (10757 pass, 0 fail, 629 files) and then exited 1 because one measured file was under the per-file function floor. Format, lint's second Biome pass, typecheck, and pre-check together are tens of seconds beside that. This feature cuts the default path: heavy process and browser proofs leave it, scripts are called in-process, Biome runs once, repeat typecheck reuses a cache, and the host-wide gate lock stops wrapping the whole in-process suite.

Per measured file, line coverage and function coverage both stay at or above 90 percent. That is `bunfig.toml` `coverageThreshold = { lines = 0.9, functions = 0.9 }`, applied per file, with coverage left on. Coverage instrumentation and migration replay are not the speed lever.

## Scope

**In scope**

- Move CLI-spawn, real `bun install`, Chromium/CDP, dev-supervisor, and host-lock proofs off the default `bun test` path that `bun run gate` and `bun run spur-check` use, onto their own script. Keep those proofs runnable. `bun run check` (what CI already invokes) still runs that script, composed from `package.json`, so the proofs are not dropped.
- Call the script under test in-process. Keep a child process only when that process is the behavior under test, and then one process per file rather than one per assertion.
- Default-suite parallelism bar (operator decision 2026-12-30): on Bun 1.4.4 the default suite keeps `--parallel=3 --no-isolate`. The executable isolation probe verifies that `--isolate` resets per-file globals and `--no-isolate` shares them. The speed measurement and what is still unproven are in History, 2026-12-30. The per-file 90/90 floor is unchanged.
- Run Biome once on the `bun run gate` path. Make a repeat `bun run typecheck` reuse a cache (incremental or project references) while an error in an imported workspace `.ts` file still fails the check.
- Narrow `scripts/commands/gate-lock.ts` so the in-process suite does not hold `acquireGateLock` for its whole run. Keep the lock for work that touches shared host state. Do not remove the lock from task 1127.
- Keep the current run-summary owner (`packages/app/src/workflow/run-summary.ts`, moved from the historical plugin script under ADR-130) above the unchanged per-file 90/90 floor through default in-process tests.

**Out of scope**

- Treating coverage instrumentation, the text reporter, or `createMigratedDb` / the 53 CLI migrations as the speed work. Do not set `coverage = false`, drop either reporter, lower either threshold, or add measured sources to `coveragePathIgnorePatterns` to go faster. Task 0587 already measured coverage overhead at about 1.1s / 1.7 percent on the then-~65s suite; a 2026-10-09 `--config` override with `coverage = false` still printed a coverage table, so there is no new on/off number.
- Task 1150's load fixture and timeout budgets. Task 1127's lock semantics other than the scope of what the default suite holds. H15's shipped `deferQualityGate` policy. H52's shipped "full spur-check at most twice" bound.
- Enabling `bun test --parallel` **on the retired Bun 1.3.14 pin** (that pin only; the current default is in the in-scope parallelism bullet). A full `--parallel --no-isolate` run on that pin wedged (one worker near 99 percent CPU, a zombie child, stdout frozen) and was killed. Do not quote that run as a speedup. `--timings` is absent from `bun test --help` on 1.3.14.
- A new public `spur` noun or verb. Edits to `.github/workflows/`. Reopening done feature D64 (it owns the two-tier check and the catalogue, not this wall-time slice).

### Approved follow-up — 2026-11-05

W0 / R2 and conditional W8 / C7: restore routine discovery of isolated real-renderer Markdown security proofs; reduce duplicated test scaffolding only after behavioral replacement and timing evidence. Critical security proofs remain in the ordinary suite; no coverage reduction or move to an unrun heavy tier.

## Acceptance Criteria

```gherkin
Feature: Faster default quality gate while keeping per-file 90/90 coverage

  @core
  Scenario: R1 — Heavy proofs leave the default test path
    Given the default test script used by bun run gate and bun run spur-check
    When that script runs
    Then it does not run the host-lock suite, the real-browser board proof, release-ops install proofs, the dev supervisor, or the other named heavy process proofs
    And those proofs still run from their own script
    And bun run check still invokes that script

  @core
  Scenario: R2 — Scripts under test are called in-process unless the process is the subject
    Given a test whose subject is a script function rather than a child process
    When the default suite runs that test
    Then it calls the function in-process
    And a test whose subject is the process boundary keeps one child process for the file

  @core
  Scenario: R3 — The parallel default holds only while its bar is measured
    Given the repo is on a Bun that honors bun test --parallel
    When bun run test runs the default suite
    Then it may pass --parallel only while the recorded bar is met
    And --no-isolate honored and beats-serial-baseline are measured and recorded before any speedup is claimed
    And the per-file 90/90 floor still holds

  @core
  Scenario: R4 — The gate runs Biome once and repeat typecheck reuses a cache
    Given a clean tree
    When bun run gate reaches its check steps
    Then Biome check runs once on that path
    And a second bun run typecheck on the unchanged tree reuses a cache
    And a type error in an imported workspace TypeScript source still fails the check

  @core
  Scenario: R5 — The host lock does not wrap the in-process suite
    Given two worktrees starting the default in-process suite
    When the first suite is still running
    Then the second is not blocked for the length of that suite by acquireGateLock
    And work that touches shared host state still takes the lock
    And SPUR_GATE_LOCK=off still disables the lock

  @core
  Scenario: R6 — Per-file line and function coverage stay at or above 90 percent
    Given the default suite has finished with no failing tests
    When Bun applies coverageThreshold per measured file
    Then every measured file is at or above 90 percent lines and 90 percent functions
    And plugins/sp/scripts/run-summary.ts meets that function floor by tests
    And the threshold values in bunfig.toml are unchanged

  @core
  Scenario: R7 — Routine tests execute every isolated Markdown security proof
    Given the twelve real-renderer Markdown and Mermaid regression cases outside default discovery
    When the normal test entrypoint runs or a child proof fails or collects zero cases
    Then a discoverable wrapper proves every expected case ran and propagates child failure or missing-proof failure

  @core
  Scenario: R8 — Test scaffolding shrinks only behind equivalent behavioral evidence
    Given an inventory of duplicated mocks and brittle source-text assertions with their contract owners
    When a measured approved candidate is replaced with shared behavior-oriented proof
    Then the old duplicate is removed while boundary assertions, ordinary discovery, coverage floors and failure sensitivity remain preserved
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1721 | Fail a task light gate on changed-file coverage drop and affected heavy-proof breakage | done |
| 1504 | Investigate SQLite busy during gate pre-check despite busy_timeout | done |
| 1503 | Gate: environment preflight before the feature suite | done |
| 1473 | Fix the review-lane remediate hop on a first-pass-green gate | done |
| 1295 | Restore ordinary-suite execution of real-renderer Markdown security proofs | done |
| 1316 | Reduce duplicated test mocks behind retained behavioral and gate evidence | done |
| 1502 | Feature verify: async launcher with stall watchdog and detached mode | done |
| 1474 | Let a project declare which tests a non-code corpus change affects | done |
| 1154 | Implement the faster default gate without lowering the 90/90 coverage floor | done |
| 1501 | Gate: fail fast on per-file coverage before the full suite | done |
| 1500 | Feature verify: stage-level reuse keyed by tree digest | done |
| 1322 | Task-pipeline gate efficiency: detached execution and affected-scope test selection | done |
<!-- END AUTO-GENERATED -->

## Notes

Hierarchy (2026-10-10). Not a new root. D64, H15, and H52 are done, and a live task under a done feature is `L4.feature-terminal`.

- D64 owns the two-tier `spur-check` primitive and the workflow catalogue. It does not own the wall time of the default test hop.
- H15 owns how often a parallel batch pays the full gate (`deferQualityGate`). It does not own how long that gate's test hop takes.
- H52 owns the pipeline bound "full spur-check at most twice per task."
- H1 is the live daily-workflow parent and already carries the host lock (task 1127) and the load-flake follow-up (task 1150). H16 is the sibling that owns the default gate's own hop cost. H1 had a free child digit (H11–H15 were taken).

Operator instruction for the filed task: implement every 2026-10-09 gate-performance suggestion except suggestion 3, and keep per-file line coverage and function coverage at or above 90 percent.

### Approved simplification follow-up — 2026-11-05

Robin approved this plan and requested feature updates/new features and implementation tasks on 2026-11-05; continued the same corpus conversion in the next message. Approval covers planning this scope, not deployment, new public verbs, new dependencies, gate weakening, or production data changes.

Plan: `docs/plans/2026-11-05-simplification-and-product-enhancement.md`. Review: `docs/reports/2026-11-05-codebase-review.md`. Historical scenarios, completed tasks and verification receipts remain intact; new scenarios describe follow-up work and do not retroactively certify implementation. Conditional cleanup remains unscheduled until the named decision/evidence gate is met.

- Deferred 2026-11-22: status drift not applied — tasks are all terminal but no feature-scoped verification receipt exists for the current tree. Follow-up: `/sp-dev-verify-all` (runs `spur feature verify` per feature), then `spur feature sync H16`.

### A83 forced-verification reconciliation — 2026-11-22

Observed by the saved read-only feature-sync dry-run: `L4.feature-receipt-stale`; feature status was `active`. A valid completion receipt is not available for the current inputs. Running another feature’s full verification and repairing its implementation are outside this A83 corpus-reconciliation task; certification is explicitly deferred, not bypassed.

Follow-up: inspect the feature’s receipt findings, run `/sp-dev-verify --all --feature H16 --agent inline --auto --force --focus all --fix all`, then `spur feature sync H16`. No feature completion PASS or status override is asserted by this Notes entry.

## History

### 2026-10-13 — the parallel default shipped ahead of the recorded bar (PR #9)

`main` (`5715de2e8`) pins Bun 1.4.3 and `package.json` `test` passes `bun test --parallel`; `test:coverage` and `test:heavy` stay serial, so `bun run check` and CI keep the per-file 90/90 floor. The bar this feature recorded was not measured on the way in: `--no-isolate` actually honored, and beats the serial baseline, are outstanding; only "a quiet-machine run that finishes" has CI evidence.

Open conflict for the owner: **R3** still requires the default invocation to *not* pass `--parallel`, so R3 currently fails against `main`. Re-scoping the feature or retiring R3 against a measured bar is an owner decision, not a mechanical sync.
- 2026-11-05T23:21:03.914Z backlog → active (system)
- 2026-11-07T02:28:15.928Z active → verifying (system)
- 2026-11-10T07:34:39.168Z verifying → active (system)
- 2026-11-30T00:58:52.751Z active → verifying (system)
- 2026-11-30T02:44:41.091Z verifying → done (system)

### 2026-11-30 — close the unmeasured parallel-default conflict

The default suite returns to serial execution under R3. A real Bun 1.4.3 two-file probe measures isolated counts [1,1] and shared counts [1,2]. Another full suite was already running on the host, so the interrupted serial attempt is not used as a quiet-host benchmark or a successful coverage receipt. No parallel speedup is claimed. Future parallel adoption requires the original speed and full coverage bar. ADR-124's 2026-11-13 operator-directed incremental policy and ADR-140's host-wide full/recheck lease remain authoritative; direct default tests and incremental checks remain lockless.
- 2026-12-25T02:05:26.492Z done → active (system)

### 2026-12-30 — keep three parallel processes on Bun 1.4.4

Robin decided to keep `--parallel=3`. This replaces the 2026-11-30 return to serial execution.

| Run | Tests | Failed | Time | Exit |
| --- | --- | --- | --- | --- |
| `--parallel=3 --no-isolate` | 16061 | 0 | 211.77s | 1, per-file coverage |
| serial (`test:full`) | 16061 | 1 | 599.40s | 1 |
| `--parallel=3 --no-isolate`, later tree with added tests | 16273 | 0 | 208.20s | 1, per-file coverage |

The first two rows ran the same number of tests in the same number of files, and parallel took about 35 percent of the serial time. The serial failure was `project-start > owner adoption > default probe adopts a real listener owned by a claimed live pid`. No run in this table is a green full suite: Bun 1.4.4 reported files below the per-file floor that 1.4.3 had counted as covered. Failure-path tests were added for them. A green `bun run gate` on the resulting tree is still required before this feature closes.

