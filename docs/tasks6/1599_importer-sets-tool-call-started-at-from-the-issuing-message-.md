---
schema_version: 1
name: Importer sets tool-call started_at from the issuing message timestamp
status: done
template: feature-impl
created_at: 2026-12-14T07:56:09.827Z
updated_at: "2026-12-15T00:52:28.066Z"
feature_id: E21
priority: P3
tags:
  - history
  - importer
  - ts-libs

estimate_hours: 3
done_forced: "false"
done_reason: unforced close
---

## 1599. Importer sets tool-call started_at from the issuing message timestamp

### Background

Covers E21 R1 and R2. In @gobing-ai/ts-llm-jsonl-importer 0.9.2 the tool-call mappers write started_at: undefined (src/mappers.ts:1307 for claude, plus :1435, :1571 and :1907). Only the toolResult timing attach fills started_at (src/importer.ts:183-205), and its update op sets started_at unconditionally (src/jsonl-importer-dao.ts:529), so a native wall-time row is written NULL by design (src/importer.ts:63-64). As a result every claude, codex and agy tool call has no start time. The code lives in the ts-libs repository, packages/llm-jsonl-importer; AGENTS.md says to fix released engines rather than work around them in Spur.

**Refine corrections (2026-12-14)**

- **Incomplete site list.** The original list named only `mappers.ts:1307` (claude), `:1435` (pi), `:1571` (omp) and `:1907` (codex). The agy site `:2049` (`agySplit`) and the deepseek site (`dshSplit`, tool-call record at about `:2252`) also leave `started_at` unset. The local DB has 130 deepseek rows with no start time. Resolution: R1 covers all six.
- **Gemini and grok are excluded, because they already record one time bound.**
  - Gemini sets `started_at = completed_at = timestamp` at `:2132`.
  - Grok sets `started_at` on `tool_call` lines (`:2562`, `:2657`). It sets `completed_at` plus the producer-measured duration on `tool_call_update` lines (`:2604`, `:2658`).
  - Stamping grok's completion records with the message timestamp would record the completion time as the start.
- **The impact was overstated.** No shipped Spur reader is wrong today:
  - The forensic queries already use `COALESCE(tc.started_at, m.ts)` (`packages/domain/src/analytics/forensic-query.ts:894,1730,2389`).
  - The tool 5m board buckets by message (`history-board-rollup.ts:430-437`).

  The gap is the raw column contract: direct SQL or agent queries on `history_tool_call.started_at` miss these sources. Resolution: priority P3.
- **Release is operator-run.** `bun run bump-ver <x.y.z> --push` is the lockstep release path (`ts-libs/AGENTS.md:52`, `docs/PACKAGE_RELEASE.md`). Pushing the release tags publishes. Resolution: this task stops at a release-ready commit with a root `CHANGELOG.md` entry. The operator runs the bump.
- **Local DB counts (2026-12-14).** No `started_at` on: claude 70,253/70,253, codex 99,749/99,749, agy 193,487/193,487, pi 298,063/505,574, omp 50,383/121,977, deepseek 130/130.

### Requirements

- [x] R1. In `packages/llm-jsonl-importer/src/mappers.ts`, the tool-call records of `claudeSplit`, `piSplit`, `ompSplit`, `codexSplit`, `agySplit` and `dshSplit` set `started_at` to the issuing message's timestamp: the same `ts` the mapper writes on that message's `history_message` row. When the message has no timestamp, the value stays `undefined`. `geminiSplit` and `grokSplit` are unchanged.
- [x] R2. `toolCallDurationUpdateOp` (`src/jsonl-importer-dao.ts:520-531`) writes `started_at = COALESCE(?, started_at)`. A wall-time attach therefore keeps the mapper's start time and leaves `completed_at` NULL.
  - Native pi `toolMetadata` bounds still replace the start time, because a non-null value wins.
  - Fallback rows keep both bounds.
  - The frozen-contract comment at `src/importer.ts:55-80` states the new rule.
- Handoff: a release-ready commit with a `CHANGELOG.md` entry naming the contract change. The operator runs `bun run bump-ver`.

### Acceptance Criteria

- [x] AC1 — Tool calls are imported with the issuing message's timestamp (req: R1)
- [x] AC2 — Native wall-time rows stay distinguishable and are never reset to NULL (req: R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T18:22:01.699Z

- **Grok and gemini.** Excluded. Both already record one honest time bound, and stamping grok completion records would mislabel the completion time as the start.
- **Publish.** The operator runs the release. This task ends at a release-ready commit.

### Design

**Repo.** `/Users/robin/xprojects/ts-libs`, package `packages/llm-jsonl-importer`. No schema change.

**R1.** At each of the six tool-call record literals, replace `started_at: undefined` with the mapper's existing message `ts` variable. Use the same value the sibling `history_message` record carries, so `started_at` equals the parent's `ts` byte for byte. Do not add a new timestamp parser.

**R2.** Change only the SQL in `toolCallDurationUpdateOp`; `completed_at` and `duration_ms` keep their current assignments. After the change, a row reads as follows:

| Row kind | `started_at` | `completed_at` | `duration_ms` |
|---|---|---|---|
| omp/pi wall-time | message ts | NULL | wall time |
| pi native bounds | native start | native end | wall time |
| Fallback | message ts | result ts | delta |
| Unmeasured | message ts | NULL | NULL |

**Anti-patterns.**
- Do not touch grok or gemini.
- Do not derive the start time from `completed_at - duration_ms`.
- Do not clamp or rewrite wall time.
- Do not run `bump-ver` or push tags.

### Plan

1. Write the failing tests first in `packages/llm-jsonl-importer/tests/mappers.test.ts`.
   - One fixture line per source (claude, codex, agy, pi, omp, deepseek) with a timestamped message carrying a tool call.
   - Expect the tool-call `started_at` to equal the message `ts`.
   - A grok `tool_call_update` line still has no `started_at`.
2. Write the failing tests in `tests/importer.test.ts`.
   - An omp toolResult with `details.wallTimeMs` keeps the message start, `completed_at` is NULL and `duration_ms` is the wall time.
   - A pi toolResult with native `toolMetadata` gets the native start.
   - A fallback row has both bounds.
3. Apply R1 at the six mapper sites and R2 in the DAO op. Update the `importer.ts` contract comment.
4. Add the `CHANGELOG.md` entry.
5. Run `(cd packages/llm-jsonl-importer && bun test)` and the repo gate from `ts-libs/AGENTS.md`.
6. Hand the release (`bun run bump-ver`) to the operator.

### Solution

| File:line | What / Why |
|-----------|-------------|
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:1307` | claude `tool_use` rows now set `started_at: ts` (the issuing message's own timestamp) — E21 R1 |
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:1435` | pi toolCall rows set `started_at: ts` |
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:1571` | omp toolCall rows set `started_at: ts` |
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:1907` | codex function_call rows set `started_at: ts` |
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:2049` | agy tool_calls rows set `started_at: ts` |
| `ts-libs/packages/llm-jsonl-importer/src/mappers.ts:2261` | deepseek `dshSplit` tool-call record sets `started_at: timestampOf(raw.time, data.time, msg.time)` |
| `ts-libs/packages/llm-jsonl-importer/src/jsonl-importer-dao.ts:530` | `toolCallDurationUpdateOp` writes `started_at = COALESCE(?, started_at)` so a wall-time attach keeps the mapper start and never NULLs it; native pi bounds still win (non-null) and `completed_at` stays NULL for wall-time rows |
| `ts-libs/packages/llm-jsonl-importer/src/importer.ts:55-80` | frozen-contract comment states the new start/completion rule |
| `ts-libs/packages/llm-jsonl-importer/tests/mappers.test.ts` | E21 R1 per-source tests: claude, pi, omp, codex, agy inherit the message ts; claude no-ts stays undefined; grok `tool_call_update` keeps no `started_at` |
| `ts-libs/packages/llm-jsonl-importer/tests/deepseek-importer.test.ts` | deepseek `dshSplit` started_at test |
| `ts-libs/packages/llm-jsonl-importer/tests/importer.test.ts` | E21 R2 attach tests: wall-time keeps the message start with `completed_at` NULL; pi fallback has both bounds; pi native `toolMetadata` bounds still replace the start |
| `ts-libs/CHANGELOG.md:9-14` | Unreleased Fixed entry naming the contract change |

Release-ready commit in `ts-libs`: `14afaad2` (main, after 0.9.3). The operator runs `bun run bump-ver <x.y.z> --push` to publish.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | ts-libs `packages/llm-jsonl-importer/tests/mappers.test.ts` line 1468 and `packages/llm-jsonl-importer/tests/deepseek-importer.test.ts` line 270 cover the issuing timestamps; the source diff at 14afaad2 updates six mappers and leaves Gemini and Grok intact. Importer workspace suite: 424 pass, 0 fail. |
| R2 | MET | ts-libs `packages/llm-jsonl-importer/src/jsonl-importer-dao.ts` line 530 preserves a prior start with COALESCE. The 424-test suite passed, including `packages/llm-jsonl-importer/tests/importer.test.ts` lines 1950, 2006, and 2047 for native pi bounds, wall time, and fallback. The ts-libs spur-check passed 3311 tests and the workspace build passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — Tool calls are imported with the issuing message's timestamp | MET | test | ts-libs `packages/llm-jsonl-importer/tests/mappers.test.ts` line 1468 and `packages/llm-jsonl-importer/tests/deepseek-importer.test.ts` line 270 cover the issuing timestamps; the source diff at 14afaad2 updates six mappers and leaves Gemini and Grok intact. Importer workspace suite: 424 pass, 0 fail. |
| R2 — Native wall-time rows stay distinguishable and are never reset to NULL | MET | test | ts-libs `packages/llm-jsonl-importer/src/jsonl-importer-dao.ts` line 530 preserves a prior start with COALESCE. The 424-test suite passed, including `packages/llm-jsonl-importer/tests/importer.test.ts` lines 1950, 2006, and 2047 for native pi bounds, wall time, and fallback. The ts-libs spur-check passed 3311 tests and the workspace build passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1599
**Scope:** 1599 diff — task `docs/tasks6/1599_importer-sets-tool-call-started-at-from-the-issuing-message-.md` (`## Solution`) plus the implementation in the sibling `ts-libs` repo, `packages/llm-jsonl-importer` (commit `14afaad2`)
**Dimensions:** functional
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition | Enforce |
|---|----------|-----------|---------|----------|-------------|---------|
| 1 | P4 (advisory) | functional | The implementation and its tests live in the sibling `ts-libs` repo (commit `14afaad2`), outside this worktree's git tree; the attempt-bound review-evidence manifest therefore carries no `test:`/`gate:` rows (the gate ran the light tier over the task-file-only diff) and the cert is submitted in the Markdown form. The owning gate ran by this review turn: `cd /Users/robin/xprojects/ts-libs && bun run spur-check` → 3311 pass / 0 fail, and `cd /Users/robin/xprojects/ts-libs/packages/llm-jsonl-importer && bun test` → 424 pass / 0 fail. | `docs/tasks6/1599_importer-sets-tool-call-started-at-from-the-issuing-message-.md:104` | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 | MET | ts-libs `packages/llm-jsonl-importer/src/mappers.ts:1307` (claude), `:1435` (pi), `:1571` (omp), `:1907` (codex), `:2049` (agy), `:2261` (deepseek) — each tool-call record sets `started_at` to the issuing message's `ts` (gemini/grok untouched); tests `packages/llm-jsonl-importer/tests/mappers.test.ts:1468`, `tests/deepseek-importer.test.ts:270`; `cd packages/llm-jsonl-importer && bun test` → 424 pass |
| R2 | MET | ts-libs `packages/llm-jsonl-importer/src/jsonl-importer-dao.ts:530` — `SET started_at = COALESCE(?, started_at), completed_at = ?, duration_ms = ?`; frozen-contract comment `src/importer.ts:66-80`; tests `tests/importer.test.ts:2006` (wall-time keeps the message start, `completed_at` NULL), `:2047` (fallback has both bounds); existing native pi `toolMetadata` bounds test still replaces the start; `bun run spur-check` → 3311 pass |

| AC | Status | Evidence Type | Evidence |
|----|--------|---------------|----------|
| AC1 — Tool calls are imported with the issuing message's timestamp | MET | command | `cd /Users/robin/xprojects/ts-libs/packages/llm-jsonl-importer && bun test` → 424 pass, 0 fail; per-source started_at tests in `tests/mappers.test.ts:1468` and `tests/deepseek-importer.test.ts:270` |
| AC2 — Native wall-time rows stay distinguishable and are never reset to NULL | MET | command | `cd /Users/robin/xprojects/ts-libs && bun run spur-check` → 3311 pass, 0 fail; wall-time/fallback/native-bounds tests in `tests/importer.test.ts:2006,2047,1950` |

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T23:55:19.654Z todo → wip (system)
- 2026-12-14T23:58:22.888Z wip → testing (system)
- 2026-12-14T23:58:25.922Z testing → done (system)

