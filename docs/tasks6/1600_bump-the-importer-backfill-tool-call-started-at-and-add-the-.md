---
schema_version: 1
name: Bump the importer, backfill tool-call started_at and add the import timestamp check
status: done
template: feature-impl
created_at: 2026-12-14T07:56:09.832Z
updated_at: "2026-12-15T04:14:41.274Z"
feature_id: E21
priority: P3
tags:
  - history
  - migration

dependencies: ["1599"]
estimate_hours: 3
done_forced: "false"
done_reason: unforced close
---

## 1600. Bump the importer, backfill tool-call started_at and add the import timestamp check

### Background

Covers E21 R3 and R4. Re-importing a file does not update rows that already exist, so existing data needs a backfill. Every claude, codex and agy tool-call row has a parent history_message row (joined on message_hash = record_hash), and only 429 codex parents have no ts (checked against .spur/spur.db on 2026-12-14). The root package.json pins @gobing-ai/ts-llm-jsonl-importer at 0.9.2 in the workspace catalog.

**Refine corrections (2026-12-14)**

- **The backfill guard would mislabel grok rows.** The original guard was `started_at IS NULL AND parent ts IS NOT NULL`. That would stamp 89,023 grok `tool_call_update` rows, which carry only `completed_at`, with their completion message's time as the start. Resolution: also require `completed_at IS NULL`. The rule becomes: a row with no time bound gets its parent's `ts`. Feature E21 R3 and R4 were updated to match.
- **The check had no home.** There is no history import verification in `packages/app/src/services/history-service.ts`. Resolution: R4 is an E2E test in `apps/cli/tests/commands/history/import.test.ts`. No new verb and no runtime import failure.
- **Migration mechanics.** The next slot is `0065_spur_cli_backfill_tool_call_started_at`. Slot `0064` is occupied by `0064_spur_cli_inbox_messages_op` in `packages/domain/src/migrations.ts:1915`. Mirror the new migration in `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql`. The history tables already exist before these migrations. The join key is `history_tool_call.message_hash = history_message.record_hash`, and `source` is on `history_tool_call`.
- **"Known-null by source" is a record, not runtime output.** A migration cannot report. Resolution: Plan step 4 records the before and after counts per source in Solution.
- **Dependency.** The task is blocked until the operator publishes the importer release from 1599.
- **Expected result on the local DB (2026-12-14).** Fillable rows: claude 70,253, codex 99,320 (429 have no parent `ts`), agy 193,487, pi 298,063, omp 50,383, deepseek 130. Grok rows with only `completed_at` are excluded.

### Requirements

- [x] R3. Migration `0065_spur_cli_backfill_tool_call_started_at` sets `started_at` to the parent `history_message.ts` for every `history_tool_call` row where `started_at IS NULL AND completed_at IS NULL` and the parent `ts IS NOT NULL`.
  - It is a single idempotent statement, so a second run changes no row.
  - Rows whose parent has no `ts` stay NULL. Their per-source counts are recorded in Solution.
- [x] R4. An E2E test in `apps/cli/tests/commands/history/import.test.ts` imports one timestamped tool-call fixture per source (claude, codex, agy, pi, omp, deepseek) through the bumped importer. It fails with a message naming the source and the count of tool-call rows that have neither `started_at` nor `completed_at` while their parent message has `ts`.
- Bump `@gobing-ai/ts-llm-jsonl-importer` in the root `package.json` catalog (`:37`) to the 1599 release, then run `bun install`.

### Acceptance Criteria

- [x] AC1 — Existing tool-call rows are backfilled from their parent message (req: R3)
- [x] AC2 — An import that drops timestamps from a timestamp-carrying source fails a check (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T18:22:04.813Z

- **Grok rows with only `completed_at`.** Excluded from the backfill and the check. The time they carry is the completion time, not the start.
- **Where the check lives.** In an E2E test. A runtime import failure would block imports over a reporting gap.

### Design

**Migration.** Add a named SQL constant in `packages/domain/src/migrations.ts` and a registry entry after `0064_spur_cli_inbox_messages_op`. Mirror it in `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql`, which needs the `_spur_cli_` marker.

```sql
UPDATE history_tool_call
   SET started_at = (SELECT m.ts FROM history_message m WHERE m.record_hash = history_tool_call.message_hash)
 WHERE started_at IS NULL AND completed_at IS NULL
   AND EXISTS (SELECT 1 FROM history_message m WHERE m.record_hash = history_tool_call.message_hash AND m.ts IS NOT NULL);
```

The correlated form avoids depending on `UPDATE … FROM`. `history_message.record_hash` is its key.

**Check.** The R4 E2E test is the check: no public verb and no runtime import failure. It uses the real importer and an in-memory or temp SQLite DB.

**Real data.** Follow the history backup and dry-run contract: run first on a copy of `.spur/spur.db`, never directly on the live DB.

**Anti-patterns.**
- Do not stamp rows that already have `completed_at`.
- Do not add a `spur history` verb.
- Do not hand-edit the generated `apps/cli` migration output; regenerate it per the migration workflow.

### Plan

0. Confirm the 1599 release is on npm.
1. Write the failing tests first.
   - In `packages/domain/tests`, an in-memory SQLite DAO test covers four cases:
     - A NULL-bound row whose parent has `ts` gets filled.
     - A grok-style row with only `completed_at` is untouched.
     - A row whose parent has no `ts` stays NULL.
     - A second run changes 0 rows.
   - Add the R4 E2E test in `apps/cli/tests/commands/history/import.test.ts`.
2. Bump the catalog and run `bun install`.
3. Add the migration constant, the registry entry and the drizzle mirror.
4. Copy `.spur/spur.db` to `$TMPDIR`, apply `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql` to the copy with `sqlite3`, run it a second time to confirm 0 changes, and record the per-source NULL counts before and after in Solution.
5. Run `bun run importer-schema-check` and `bun run spur-check`.

### Solution

Migration 0065 updates tool calls with neither time bound when the parent message carries a timestamp. The embedded registration is in `packages/domain/src/migrations.ts:1928` and the SQL mirror is `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql`. The migration suite checks fresh and legacy databases, existing bounds, missing parents, and a zero-change second SQL run.

A SQLite online backup opened the project database read-only. Running the migration SQL against the temporary copy updated 713,553 rows on the first run and zero on the second. The 89,023 completion-only Grok rows retained their bounds.

| Source | Starts backfilled | Known-null rows after replay |
| --- | ---: | ---: |
| agy | 194,319 | 0 |
| claude | 70,461 | 0 |
| codex | 100,194 | 429 |
| deepseek | 131 | 0 |
| gemini | 0 | 0 |
| grok | 0 | 0 |
| omp | 50,383 | 0 |
| opencode | 0 | 0 |
| pi | 298,065 | 0 |

The copy receipt is `.spur/run/E21-backfill-real-copy.json`. The Spur catalog and lockfile use published importer 0.9.4, which contains ts-libs `14afaad2`. The tracked six-source CLI regression in `apps/cli/tests/commands/history/import.test.ts:647` runs the installed package through `history import` and checks persisted tool-call starts against the parent message timestamps in isolated SQLite databases. The 0.9.3 draft reproduced the six missing timestamps. The same six cases passed with the released 0.9.4, without a module override. The public timestamp contract is documented in `docs/design/history-cli-contracts.md:105`.

The help-parity gate also exposed two missing compatibility flag tables. `docs/help/cmd_history.md` and `docs/help/cmd_workflow.md` now document the registered hidden flags while pointing readers at the current command spellings.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R3 | MET | Registered in `packages/domain/src/migrations.ts:1928` with mirror `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql:2`. Migration/ownership tests: 80 passed. Read-only SQLite online backup replay updated 713553 rows, then zero; 429 codex parent timestamps remain missing, 89023 completion-only Grok rows preserved. Counts: .spur/run/E21-backfill-real-copy.json. |
| R4 | MET | Published importer 0.9.4 at npm gitHead 51855701ee0684bc2a57ffe407030a64e61ed803 contains ts-libs fix 14afaad2. Spur pins it in `package.json:37` and `bun.lock:226`. All six real CLI imports at `apps/cli/tests/commands/history/import.test.ts:647` passed against the published package. The CLI and help suites passed 34 tests, and the migration/ownership suites passed 80. Importer schema check passed against an isolated migrated database. Final bun run spur-check passed: 14466 tests, 0 failures, certified coverage, and green pre/post rules. Log: .spur/run/1600-spur-check-0.9.4-postfix.log. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R3 — Existing tool-call rows are backfilled from their parent message | MET | command | Registered in `packages/domain/src/migrations.ts:1928` with mirror `drizzle/0065_spur_cli_backfill_tool_call_started_at.sql:2`. Migration/ownership tests: 80 passed. Read-only SQLite online backup replay updated 713553 rows, then zero; 429 codex parent timestamps remain missing, 89023 completion-only Grok rows preserved. Counts: .spur/run/E21-backfill-real-copy.json. |
| R4 — An import that drops timestamps from a timestamp-carrying source fails a check | MET | test+command | Published importer 0.9.4 at npm gitHead 51855701ee0684bc2a57ffe407030a64e61ed803 contains ts-libs fix 14afaad2. Spur pins it in `package.json:37` and `bun.lock:226`. All six real CLI imports at `apps/cli/tests/commands/history/import.test.ts:647` passed against the published package. The CLI and help suites passed 34 tests, and the migration/ownership suites passed 80. Importer schema check passed against an isolated migrated database. Final bun run spur-check passed: 14466 tests, 0 failures, certified coverage, and green pre/post rules. Log: .spur/run/1600-spur-check-0.9.4-postfix.log. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-15T00:00:10.495Z todo → wip (system)
- 2026-12-15T04:04:34.857Z wip → testing (system)
- 2026-12-15T04:04:35.676Z testing → done (system)

