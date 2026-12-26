---
schema_version: 1
name: Fix pi subagent session IDs and vanished-file rule scan crashes in ts-libs
status: done
template: standard
created_at: 2026-12-26T03:52:25.831Z
updated_at: "2026-12-26T08:20:46.593Z"

done_forced: "false"
done_reason: unforced close
feature_id: E5
ac_altitude: task-local
---

## 1726. Fix pi subagent session IDs and vanished-file rule scan crashes in ts-libs

### Background

Captured from the creation title: "Fix pi subagent session IDs and vanished-file rule scan crashes in ts-libs".

### Requirements

- [x] R1. The pi importer derives a unique session ID for `<uuid>/run-N/session.jsonl` files from the run folder. Other sources keep their IDs.
- [x] R2. The rule engine's file discovery skips a path that vanishes during the walk and still fails when the scan root is missing.
- [x] R3. After the operator publishes the packages, Spur's catalog uses the new versions. The operator chose to install 0.9.11 on 2026-12-25, before task 1722's window closes.
- [x] R4. Existing rows stored under `session` are corrected after a database backup and a dry run, and only with the operator's approval.
- [x] R5. Replies recorded in two pi session files are counted once, or the remaining double count is measured and reported.

### Acceptance Criteria

- [x] AC1 — Two pi subagent files named `session.jsonl` in different run folders get different session IDs; other files keep theirs (req: R1)
- [x] AC2 — A directory or file that vanishes during a scan is skipped, and a missing scan root still fails (req: R2)
- [x] AC3 — Spur's catalog resolves the published `ts-libs` versions (0.9.11) in every workspace (req: R3)
- [x] AC4 — Old `session` rows are corrected only after a backup, a dry run and the operator's approval (req: R4) [non-behavior]
- [x] AC5 — A pi reply copied into a second file is counted once (req: R5)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- **Session ID is `<run folder>-run-N`**, because pi names every subagent file `session.jsonl`.
- **Skip vanished paths in the shared directory walk**, not by excluding one test folder: excludes apply after the walk, and other temporary folders hit the same crash. Only "not found" errors are skipped.
- **Store pi's `responseId` as the request ID.** Spur already counts messages with the same request ID once, so copies need no new logic. In 396,992 stored replies, no ID was repeated within a file or used for two different replies.
- **Old rows are corrected in place, as a one-time exception** to the rule that history is reprocessed only through `spur history import`. The operator approved it. The import route's dry run showed that a full pi replay would permanently delete 306,800 rows ($747.81 of recorded cost) whose files no longer exist.
- **Copies whose file is gone take the ID of their exact twin** (same time, model, tokens and cost). Without this step only $90.78 of the double count is removed.

### Plan

1. Failing tests in ts-libs for R1 and R2, then the fixes.
2. Hand over for publishing.
3. Bump the catalog to the published version.
4. Rehearse the row correction on a copy, ask, back up, apply, rebuild the totals and check double counting.

### Solution

The importer and scan fixes shipped in `ts-libs` 0.9.11. Spur's catalog uses it since commit `0b63e4d563`.

| File | What / why |
| --- | --- |
| @gobing-ai/ts-llm-jsonl-importer `src/mappers.ts` line 2309 | Session ID from the run folder (R1). |
| @gobing-ai/ts-llm-jsonl-importer `src/mappers.ts` line 1412 | Stores `responseId` as the request ID (R5). |
| @gobing-ai/ts-runtime `src/fs.ts` line 101 | The directory walk skips a folder that vanishes; a missing root still throws (R2). |
| @gobing-ai/ts-rule-engine `src/evaluators/file-discovery.ts` line 141 | The scan skips a file that is gone when read (R2). |
| `package.json:32` | Catalog entries for the `ts-*` packages at 0.9.11 (R3). |
| `apps/cli/tests/commands/history/import.test.ts:486` | End-to-end pi import: separate sessions, copied reply counted once (R1, R5). Fails on 0.9.10, passes on 0.9.11. |
| `packages/app/tests/services/rule-service.test.ts:126` | Rule scan with a folder and a file deleted mid-scan, and with a missing root (R2). Fails on 0.9.10, passes on 0.9.11. |

**Old rows (R4, R5).** Backup: `.spur/backups/spur-before-1726.db` (gitignored). The correction ran in one transaction on 2026-12-25 at 22:36 PST and would have rolled back on any change in row count or total cost.

| Measure | Before | After |
| --- | --- | --- |
| Messages / tool calls / skill calls under the shared ID | 227,907 / 118,868 / 1,329 | 0 / 0 / 0 |
| pi sessions | 4,491 | 6,612 |
| Rows (messages / tool calls / skill calls) | 1,538,060 / 555,587 / 7,948 | unchanged |
| Recorded pi cost | $3,825.64 | unchanged |
| Assistant cost counted once per reply | $3,315.58 | $2,920.15 |

57,870 copied replies ($395.43) are no longer counted twice. In the rehearsal, about 309 copies ($2.39) had no ID on either side, so they stay double counted.

Checks in `ts-libs` before release: lint clean, 3,338 tests pass, 0 fail, rule checks pass. The rule checks ran with an empty home folder, because the global Spur config fails validation in that repository.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/cli/tests/commands/history/import.test.ts:486 |
| R2 | MET | packages/app/tests/services/rule-service.test.ts:126 |
| R3 | MET | package.json:32 |
| R4 | MET | docs/tasks6/1726_fix-pi-subagent-session-ids-and-vanished-file-rule-scan-cras.md:66 |
| R5 | MET | apps/cli/tests/commands/history/import.test.ts:486 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | static-ref | docs/tasks6/1726_fix-pi-subagent-session-ids-and-vanished-file-rule-scan-cras.md:66 |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Improvement review finding `0377119fa881e9e534fcaeda8e420baceb7a280ebb1d37f39eca6111a56326a5`, target `config/rules/boundary/test-subpath-boundary.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `145e2fb90a919d41c149f17e53dfe1bfd99759adab1d15a29293f543be7b18cf`, target `config/rules/strict/runtime-boundaries.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `3544aa0382ec40cef0ebc653a231bcdfd1c5422d5a05a8f2cd55d4090ebfbc8e`, target `config/rules/boundary/test-subpath-boundary.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `52f999c507dcb604a00bdc64eaccad616c8f50a170fd1adab55265663ee87248`, target `config/rules/strict/http-boundaries.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `83dbe2efb35a00a258c13ba58c99ecc531eb0a2dfb66a64dda8f69ede6d48d0b`, target `config/rules/ui/ui-import-boundary.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `e42e78c8612edce097b47ca9518a44e942aa5d80ca73d953538cbc798301c7a4`, target `config/rules/strict/runtime-boundaries.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `fe31f111c92477d411d13d06b98c4d1a1a5a217a9ede5f049d38b46fc739d87f`, target `config/rules/quality/tsdoc-exports.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `reliability:forensic-top-steps:duplicate-rows`, target `packages/domain/src/analytics/forensic-query.ts` (review `ir-64074181e84ce810ad590b18d`)

### History

- 2026-12-26T04:54:54.640Z backlog → todo (system)
- 2026-12-26T04:54:55.532Z todo → wip (system)
- 2026-12-26T06:51:31.587Z wip → testing (system)
- 2026-12-26T06:51:32.494Z testing → done (system)

