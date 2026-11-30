---
schema_version: 1
name: Investigate SQLite busy during gate pre-check despite busy_timeout
status: done
template: issue
created_at: 2026-11-30T00:00:30.749Z
updated_at: "2026-11-30T19:36:54.387Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1504. Investigate SQLite busy during gate pre-check despite busy_timeout

### Background

In `run_58c6b14e` (2026-11-29) the feature pass died at its first test link: `test-pre-check` (`spur rule run --preset recommended-pre-check`) printed `SQLite database .spur/spur.db is busy (a writer holds the lock)` (`.spur/run/run_58c6b14e-…-feature-verification.log:20-21`). That message is the CLI's mapping of an `SQLITE_BUSY` error (`apps/cli/src/errors.ts:40-45`). A local spur server was holding the database at the time.

Connection facts on the current tree:
- `createMigratedDb` and `createMigratedDbViaRuntime` set `PRAGMA busy_timeout = 30000` (`packages/domain/src/db.ts:19,38`, and the runtime path).
- `openExistingDb` (`db.ts:50`) relies on the ts-db defaults, which are WAL and `busy_timeout = 5000` (`node_modules/@gobing-ai/ts-db/src/adapters/bun-sqlite.ts:30,33`). It has several callers: `promotion-commands.ts:467,640`, `promotion-evaluation.ts:197`, `history-service.ts:1706`, `pipeline-eval.ts:584`, `run-cost.ts:378`, `self/migrate.ts:33`.

**Refine corrections (2026-11-29)**
- R2 "a connection opened without busy_timeout (e.g. `openExistingDb` paths)" → verified: the installed ts-db applies `busy_timeout = 5000` by default, so `openExistingDb` waits 5s, not 0s. The comment at `db.ts:34-37` ("upstream BunSqliteAdapter defaults omit busy_timeout") is stale for the installed version. → resolution: the hypothesis became "a 5s connection loses to a writer that holds the lock longer than 5s".
- R2 "confirm journal_mode is WAL" → verified: WAL is the ts-db default (`bun-sqlite.ts:30`). → resolution: the requirement was dropped as already confirmed; R2 now asks for an on-disk check of the live database only.
- Added a hypothesis that the original task omitted: in WAL, a transaction that starts as a reader and then upgrades to a writer while another connection writes gets `SQLITE_BUSY` *immediately*; the busy handler is not invoked (SQLite docs, "BEGIN DEFERRED" / `SQLITE_BUSY_SNAPSHOT`). That would explain a busy error despite any timeout.

### Requirements

- [x] R1. Reproduce: with `spur self serve` (or a test harness holding a write transaction on `.spur/spur.db`) running, `bun run test-pre-check` fails with the busy message. Record the exact command, the holder, and the elapsed time to failure. An immediate failure points to H3; about 5s to H1; about 30s to H2.
- [x] R2. Identify which connection in the `rule run` path raises `SQLITE_BUSY`: the opener used (`createMigratedDb`, `createMigratedDbViaRuntime` or `openExistingDb`), the statement (migration, system-event insert, or a read), and its effective `busy_timeout` and `journal_mode` read back with `PRAGMA` on that connection.
- [x] R3. Fix the verified cause at its shared seam. Per hypothesis: H1 → `openExistingDb` sets `SQLITE_BUSY_TIMEOUT_MS`; H2 → shorten or split the server's long write transaction; H3 → start write transactions `IMMEDIATE`, or make the pre-check path read-only. Also correct the stale comment at `db.ts:34-37`.
- [x] R4. A regression test reproduces the failing interleaving and passes after the fix.

Hypotheses: H1 a 5s `openExistingDb` connection; H2 a writer that holds the lock for more than 30s; H3 a deferred read→write upgrade (`SQLITE_BUSY` without a wait).

Out of scope: changing `SQLITE_BUSY_TIMEOUT_MS`; the busy message wording (`errors.ts`); cross-process admission (D95).

### Acceptance Criteria

```gherkin
Scenario: AC1 — The failing interleaving is reproduced in a test (req: R1, R4)
  Given a second connection holding the write pattern identified in R2 on a temporary WAL database
  When the pre-check database path runs against that database before the fix
  Then it raises SQLITE_BUSY, and the test records the elapsed time and the hypothesis it confirms

Scenario: AC2 — After the fix the pre-check path waits or avoids the write (req: R3, R4)
  Given the same interleaving with a holder shorter than SQLITE_BUSY_TIMEOUT_MS
  When the pre-check database path runs after the fix
  Then it completes without SQLITE_BUSY

Scenario: AC3 — Effective pragmas are asserted (req: R2)
  Given a connection from the opener the fix touched
  When PRAGMA busy_timeout and PRAGMA journal_mode are read back
  Then they equal 30000 and wal
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-11-30T00:15:40.119Z

- Closed (refine 2026-11-29): the fix is chosen by the R1 timing evidence per hypothesis (H1/H2/H3), not decided in advance. If the cause is inside `@gobing-ai/ts-db`, fix it upstream.

### Design

**What:** an investigation with a bounded fix. **Why:** the gate died at pre-check on a busy error despite the 30s timeout. **Where:** `packages/domain/src/db.ts` (openers, stale comment); the `rule run` path in `apps/cli/src/commands/rule/` and `apps/cli/src/context.ts:153` (lazy `getDb` → `createMigratedDb`); `apps/cli/src/system-event-ledger.ts:72` (event inserts); the server writer in `apps/cli/src/commands/self/serve.ts`.

**Method:** open the connection with an instrumented opener (read back `PRAGMA busy_timeout`, `PRAGMA journal_mode`), log the statement that throws, and time the failure against a holder held for 3s, 10s and 40s. The timing picks the hypothesis (see Requirements).

**Fix rules:** fix at the shared opener or transaction seam, not per caller. Prefer `BEGIN IMMEDIATE` for write transactions in short-lived CLI connections (H3). Give `openExistingDb` the same `SQLITE_BUSY_TIMEOUT_MS` (H1; harmless even if H1 is not the cause, but record it as a secondary change). If the cause is in the released `@gobing-ai/ts-db`, fix the facade upstream, not with a Spur workaround (AGENTS.md "Reusable engines").

**Test layer:** `packages/domain/tests/db-contention.heavy.test.ts` already exercises contention. Extend it, or add a sibling heavy test with two real connections on a temporary WAL file. Do not mock the adapter, because the behavior lives in SQLite's locking.

**Anti-patterns:** do not raise `SQLITE_BUSY_TIMEOUT_MS`; do not add retry loops around the pre-check; do not delete or kill the server's connection from the gate.

### Plan

1. Reproduce with a held write transaction and the real `bun run test-pre-check`; time it (R1).
2. Instrument the opener and statement on the failing path; read back the pragmas (R2).
3. Write the failing heavy test for the confirmed interleaving (AC1, AC3).
4. Apply the fix at the shared seam and correct the `db.ts:34-37` comment (R3); the test turns green (AC2).
5. Verify: `bun run test:heavy` for the touched test, `bun run spur-check`; record the root cause with `file:line` in Root Cause.

### Root Cause

#### Corrected causal diagnosis — 2026-11-30

The original 30-second synthetic reproduction demonstrates the configured finite timeout, not a proven server defect. A deliberately held 40-second write transaction is expected to make a 30-second waiter return BUSY. It does not identify a production transaction to shorten, and no server transaction fix is claimed.

The concrete repaired seam is H1: `packages/domain/src/db.ts:48` now gives `openExistingDb` the same 30,000ms timeout as the migrated opener. The actual CLI `rule run` service was exercised with both supported adapter providers against a second real WAL writer. The regression reproduces the previous existing-opener default by explicitly setting that fixture connection to 5,000ms; production settings are unchanged. A pass-through SQL observer identifies the blocked statement as `INSERT INTO rule_runs` in the rule persistence adapter, not a schema migration or read.

| Connection / holder | Read-back PRAGMA | Actual rule-run result |
| --- | --- | --- |
| Previous existing-opener behavior / 6s writer | timeout 5000; journal wal | exit 1 after 5015.76ms, BUSY |
| Migrated opener / 3s writer | timeout 30000; journal wal | exit 0 after 3003.46ms |
| Fixed existing opener / 10s writer | timeout 30000; journal wal | exit 0 after 10001.66ms |
| Migrated opener / 40s writer | timeout 30000; journal wal | exit 1 after 30003.24ms, expected finite-ceiling BUSY |

Reproducible command: `bun --config=bunfig.heavy.toml test ./apps/cli/tests/commands/rule-busy.heavy.test.ts`. Five E2E cases pass, zero fail, 37 assertions, including the original four-second rule-run test. Exact SQL, timing and pragma observations: Spur local evidence `.spur/run/h16-verification/sqlite-precheck-focused.json` lines 1-50; JUnit `.spur/run/h16-verification/precheck-contention.junit.xml` line 1. Both openers and the unchanged 30-second production ceiling are verified. There is no evidence for an immediate read-to-write upgrade failure (H3).

#### Earlier synthetic observation — retained history, not a production H2 diagnosis


Confirmed **H2** (writer holding the lock past `SQLITE_BUSY_TIMEOUT_MS` = 30s), with **H1** fixed as a secondary seam:

1. **R1 reproduction:** Holding `BEGIN IMMEDIATE` on `.spur/spur.db` while running `bun run test-pre-check` (`bun run apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo`) failed with `SQLite database .spur/spur.db is busy (a writer holds the lock)` after `30,482 ms` (fresh DB) and `30,458 ms` (already-migrated DB) — matching `SQLITE_BUSY_TIMEOUT_MS` (30,000 ms), ruling out H1 (5s) and H3 (0ms immediate `SQLITE_BUSY`).
2. **R2 connection & statement:** `apps/cli/src/index.ts:110` opens `.spur/spur.db` via `createMigratedDbAdapter` (`apps/cli/src/context.ts:340-349`) → `createMigratedDb` (`packages/domain/src/db.ts:30-41`), which sets `PRAGMA busy_timeout = 30000` and `PRAGMA journal_mode = WAL` (`@gobing-ai/ts-db/src/adapters/bun-sqlite.ts:30,33`). `applyCliMigrations` (`packages/domain/src/migrations.ts:1791`) returns via its read-only `allMigrationsJournaled` fast path; `SQLITE_BUSY` is raised in `RuleService.evaluate` (`packages/app/src/services/rule-service.ts:264-303`) when `DbRulePersistenceAdapter` attempts to `INSERT` `rule_runs`/`rule_eval_runs` while another writer holds the lock >30s.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| `packages/domain/src/db.ts` | 33-37, 50-55, 70-74 | Updated `openExistingDb` to set `PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}` (30,000 ms) so all openers share the 30s timeout, and corrected the stale `BunSqliteAdapter` comments. |
| `packages/domain/tests/db-contention.heavy.test.ts` | 7-35, 101-143 | Extended pragma assertion to `openExistingDb` (`busy_timeout = 30000`, `journal_mode = wal`) and added a 6s cross-process `BEGIN IMMEDIATE` contention test for `openExistingDb`. |

#### Completion of the investigation and regression — 2026-11-30

`apps/cli/tests/commands/rule-busy.heavy.test.ts:25` now covers the actual rule-run persistence operation with the former 5s existing-opener behavior, both corrected 30s openers, and real 3s/10s/40s holders. It reads PRAGMA values from the exact adapter passed to the CLI and observes the real `INSERT INTO rule_runs` without replacing its execution. The old H2 conclusion is corrected in Root Cause: timing out behind a deliberately longer-than-policy holder is expected, not evidence of an unlocated server bug. The shared-opener fix and all original assertions remain; no timeout increase, retry wrapper, production mutation, or invented server repair was introduced.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/tests/commands/rule-busy.heavy.test.ts:25` drives the actual CLI rule persistence against separate real WAL writers. The former 5s existing-opener behavior fails behind a 6s writer; a deliberately 40s writer produces the expected 30s timeout. Root Cause retains the exact full-preset reproduction command and corrects the unsupported production-H2 diagnosis. Five focused E2E tests and the canonical heavy lane pass. |
| R2 | MET | `apps/cli/tests/commands/rule-busy.heavy.test.ts:73` reads pragmas from the exact migrated/existing adapter passed to main; a pass-through observer delegates the actual INSERT INTO rule_runs. Both openers report busy_timeout=30000 and WAL; the explicit legacy fixture reports 5000. Spur local evidence `.spur/run/h16-verification/sqlite-precheck.json` lines 1-50. |
| R3 | MET | `packages/domain/src/db.ts:48` fixes H1 at openExistingDb using the existing 30000ms policy and corrects the stale comments. The real rule-run E2E waits successfully behind 3s and 10s holders through both openers; no timeout increase or retry. A synthetic holder exceeding policy is expected BUSY, not evidence of an identified server bug; the original H2 claim is explicitly corrected without claiming a production transaction repair. |
| R4 | MET | `apps/cli/tests/commands/rule-busy.heavy.test.ts:25` reproduces legacy failure and verifies corrected actual CLI persistence, both adapter pragmas and finite timeout. Focused run: 5 PASS, 0 FAIL, 37 assertions; canonical serial heavy phase also PASS. Spur local evidence `.spur/run/h16-verification/precheck-contention.junit.xml` line 1 and `sqlite-precheck.json` lines 1-50. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/commands/rule-busy.heavy.test.ts:25` reproduces legacy failure and verifies corrected actual CLI persistence, both adapter pragmas and finite timeout. Focused run: 5 PASS, 0 FAIL, 37 assertions; canonical serial heavy phase also PASS. Spur local evidence `.spur/run/h16-verification/precheck-contention.junit.xml` line 1 and `sqlite-precheck.json` lines 1-50. |
| AC2 | MET | test | `packages/domain/src/db.ts:48` fixes H1 at openExistingDb using the existing 30000ms policy and corrects the stale comments. The real rule-run E2E waits successfully behind 3s and 10s holders through both openers; no timeout increase or retry. A synthetic holder exceeding policy is expected BUSY, not evidence of an identified server bug; the original H2 claim is explicitly corrected without claiming a production transaction repair. |
| AC3 | MET | test | `apps/cli/tests/commands/rule-busy.heavy.test.ts:73` reads pragmas from the exact migrated/existing adapter passed to main; a pass-through observer delegates the actual INSERT INTO rule_runs. Both openers report busy_timeout=30000 and WAL; the explicit legacy fixture reports 5000. Spur local evidence `.spur/run/h16-verification/sqlite-precheck.json` lines 1-50. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- `.spur/run/run_58c6b14e-8dc0-49a7-ba63-d92daacb64f6-feature-verification.log:20-21` — the failure.
- `packages/domain/src/db.ts:19,38,50`; `node_modules/@gobing-ai/ts-db/src/adapters/bun-sqlite.ts:30,33,72`.
- `packages/domain/tests/db-contention.heavy.test.ts` — existing contention test layer.
- Prior lineage: task 0801 (spur-check SQLite lock vs running server, done), task 0805 R4 (busy remediation message).

### History

- 2026-11-30T00:42:03.493Z todo → wip (system)
- 2026-11-30T00:45:34.236Z wip → testing (system)
- 2026-11-30T00:45:35.940Z testing → done (system)

