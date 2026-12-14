---
schema_version: 1
name: Importer sets tool-call started_at from the issuing message timestamp
status: todo
template: feature-impl
created_at: 2026-12-14T07:56:09.827Z
updated_at: "2026-12-14T18:22:02.822Z"
feature_id: E21
priority: P3
tags:
  - history
  - importer
  - ts-libs

estimate_hours: 3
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

- [ ] R1. In `packages/llm-jsonl-importer/src/mappers.ts`, the tool-call records of `claudeSplit`, `piSplit`, `ompSplit`, `codexSplit`, `agySplit` and `dshSplit` set `started_at` to the issuing message's timestamp: the same `ts` the mapper writes on that message's `history_message` row. When the message has no timestamp, the value stays `undefined`. `geminiSplit` and `grokSplit` are unchanged.
- [ ] R2. `toolCallDurationUpdateOp` (`src/jsonl-importer-dao.ts:520-531`) writes `started_at = COALESCE(?, started_at)`. A wall-time attach therefore keeps the mapper's start time and leaves `completed_at` NULL.
  - Native pi `toolMetadata` bounds still replace the start time, because a non-null value wins.
  - Fallback rows keep both bounds.
  - The frozen-contract comment at `src/importer.ts:55-80` states the new rule.
- Handoff: a release-ready commit with a `CHANGELOG.md` entry naming the contract change. The operator runs `bun run bump-ver`.

### Acceptance Criteria

- [ ] AC1 — Tool calls are imported with the issuing message's timestamp (req: R1)
- [ ] AC2 — Native wall-time rows stay distinguishable and are never reset to NULL (req: R2)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
