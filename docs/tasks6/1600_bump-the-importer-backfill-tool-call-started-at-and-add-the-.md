---
schema_version: 1
name: Bump the importer, backfill tool-call started_at and add the import timestamp check
status: wip
template: feature-impl
created_at: 2026-12-14T07:56:09.832Z
updated_at: "2026-12-15T00:50:08.993Z"
feature_id: E21
priority: P3
tags:
  - history
  - migration

dependencies: ["1599"]
estimate_hours: 3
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

- [ ] R3. Migration `0065_spur_cli_backfill_tool_call_started_at` sets `started_at` to the parent `history_message.ts` for every `history_tool_call` row where `started_at IS NULL AND completed_at IS NULL` and the parent `ts IS NOT NULL`.
  - It is a single idempotent statement, so a second run changes no row.
  - Rows whose parent has no `ts` stay NULL. Their per-source counts are recorded in Solution.
- [ ] R4. An E2E test in `apps/cli/tests/commands/history/import.test.ts` imports one timestamped tool-call fixture per source (claude, codex, agy, pi, omp, deepseek) through the bumped importer. It fails with a message naming the source and the count of tool-call rows that have neither `started_at` nor `completed_at` while their parent message has `ts`.
- Bump `@gobing-ai/ts-llm-jsonl-importer` in the root `package.json` catalog (`:37`) to the 1599 release, then run `bun install`.

### Acceptance Criteria

- [ ] AC1 — Existing tool-call rows are backfilled from their parent message (req: R3)
- [ ] AC2 — An import that drops timestamps from a timestamp-carrying source fails a check (req: R4)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

**Pipeline verify results**

- Verdict: FAIL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R3 | PARTIAL | The draft SQL was exercised with bun .spur/run/E21-backfill-proof.ts: one eligible row updated, zero on replay, existing bounds preserved and known-null sources counted. The product migration is absent; slot 0064 is occupied at `packages/domain/src/migrations.ts:1915`. Task 1600 now specifies slot 0065. |
| R4 | UNMET | npm view returned 0.9.3 at gitHead 87ab8aec7be2d470096297ebf4ba3192f15fcd0b, before the fix at 14afaad2. The catalog still pins 0.9.3 at `package.json:37`. The published-version import E2E is absent from `apps/cli/tests/commands/history/import.test.ts:1`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R3 — Existing tool-call rows are backfilled from their parent message | PARTIAL | command | The draft SQL was exercised with bun .spur/run/E21-backfill-proof.ts: one eligible row updated, zero on replay, existing bounds preserved and known-null sources counted. The product migration is absent; slot 0064 is occupied at `packages/domain/src/migrations.ts:1915`. Task 1600 now specifies slot 0065. |
| R4 — An import that drops timestamps from a timestamp-carrying source fails a check | UNMET | command | npm view returned 0.9.3 at gitHead 87ab8aec7be2d470096297ebf4ba3192f15fcd0b, before the fix at 14afaad2. The catalog still pins 0.9.3 at `package.json:37`. The published-version import E2E is absent from `apps/cli/tests/commands/history/import.test.ts:1`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: FAIL)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P1 | design-conformance | — | The draft is independently checked; migration registration and integration remain blocked on task 1599’s release. |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-15T00:00:10.495Z todo → wip (system)

