---
identity:
  contractVersion: "1"
  mode: daily
  date: "2026-12-19"
  timezone: America/Los_Angeles
  bounds:
    since: 2026-12-19T00:00:00.000-08:00
    until: 2026-12-19T23:59:59.999-08:00
  sources:
    - source: codex
    - source: deepseek
    - source: pi
windowState: "closed"
generatedAt: "2026-12-20T13:04:44.607Z"
validatedAt: "2026-12-20T13:17:45.491Z"
artifactDigest: "a1ca573bd0b6986e416f0fa958b290e7046d1536ecac505d47247627a49acc79"
baselineArtifactDigest: "39d7d4bd0a9ea68fe247404670f57041fedd070f54276de16ebb8e7a23edaf3d"
contractDigest: "ce3fb4669a353d146173438ca877ecf3cc13323afad165fd3461cf39e942b564"
skillDigest: "5db5eb5b5d0fe8dac09a4672172bf44874e4b9d6e697f1e45127bd8b94508f99"
workflowDigest: "fbc537250ffcd127679aab7ac8940435ba64299799973eff1fe14dfe18be5547"
helperDigest: "70c912400672680f73828635c1eba877cce2f92b3a83a95f7df008de2a281ef2"
runId: "2bd43de1-f228-46e0-bcb6-b431f07c4a60"
currentArtifactPath: ".spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json"
baselineArtifactPath: ".spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json"
spurVersion: "0.4.72"
schemaVersion: 1
executor: "not available: invocation agent absent"
executorProfile: "not available: invocation executor absent"
model: "not available: invocation model absent"
cacheDisposition: "miss"
coverage:
  - source: codex, status: ok, lastImportedAt: 2026-12-20T13:00:24.423Z
  - source: deepseek, status: ok, lastImportedAt: 2026-12-20T07:40:46.381Z
  - source: pi, status: ok, lastImportedAt: 2026-12-20T13:00:03.751Z
dispatches:
  - node: enrich, actionId: 4d5a3de4-76e0-4387-baf7-59a04bf10474, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: validate, actionId: 3f20bd4f-59d7-4a3d-a2e0-46550427d61c, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: correct, actionId: 8231550a-136e-4fa1-92df-23dd40092fa7, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: validate, actionId: 59f6ca4b-fdc4-4f33-b51a-0971afeea73a, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
---

> imported snapshot as of 2026-12-20T07:40:46.381Z · window closed · cache miss

# History Anatomy Report — 2026-12-19 (Daily)

## Scope and provenance

- **Run ID:** `2bd43de1-f228-46e0-bcb6-b431f07c4a60`
- **Mode:** `daily`
- **Date / Timezone:** `2026-12-19` (`America/Los_Angeles`)
- **Window state:** `closed`
- **Target path:** `docs/report/2026-12-19-history-anatomy.md`
- **Current window:** `2026-12-19T00:00:00.000-08:00` to `2026-12-19T23:59:59.999-08:00`
- **Baseline window:** `2026-12-18T00:00:00.000-08:00` to `2026-12-18T23:59:59.999-08:00`
- **Sources (current):** `codex`, `deepseek`, `pi`
- **Sources (baseline):** `agy`, `claude`, `codex`, `deepseek`, `grok`, `pi`
- **Spur / Schema version:** `0.4.72` / `schemaVersion: 1`
- **Executor:** `not available: invocation executor absent`
- **Model:** `not available: invocation model absent`
- **Current artifact:** `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`
- **Baseline artifact:** `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json`
- **Provenance:** `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-provenance.json`
- **Digests:**
  - `artifactDigest`: `a1ca573bd0b6986e416f0fa958b290e7046d1536ecac505d47247627a49acc79`
  - `baselineArtifactDigest`: `39d7d4bd0a9ea68fe247404670f57041fedd070f54276de16ebb8e7a23edaf3d`
  - `contractDigest`: `ce3fb4669a353d146173438ca877ecf3cc13323afad165fd3461cf39e942b564`
  - `skillDigest`: `5db5eb5b5d0fe8dac09a4672172bf44874e4b9d6e697f1e45127bd8b94508f99`
  - `workflowDigest`: `fbc537250ffcd127679aab7ac8940435ba64299799973eff1fe14dfe18be5547`
  - `helperDigest`: `70c912400672680f73828635c1eba877cce2f92b3a83a95f7df008de2a281ef2`

## Executive summary

- **Volume and cost:** Across `45` total sessions (`top 20 of 45` listed in `bySession`), the `2026-12-19` window recorded `9,448` folded messages (`9,483` in `coverage`), `1,978` tool calls (`0` tool errors), `1,654` records with provider usage, `508,268,253` billed input tokens (`371,487,544` cache read, `73.09%`), `867,543` output tokens, and `$178.56` (`178.564899` USD) total cost.
- **Time decomposition:** Total wall-clock span is `221,171,884 ms` (`61.4h`, excluding `11` sessions with unusable timestamps), decomposed into `95,891,962 ms` tool execution (`43.36%`), `75,994,218 ms` idle (`34.36%`), `39,998,186 ms` unattributed (`18.08%`), and `9,289,862 ms` LLM latency (`4.20%`). The four components sum to `221,174,228 ms`, exceeding `spanMs` by `2,344 ms`.
- **Key reliability and performance signals:** Seven findings are surfaced (one `P1`, five `P2`, one `P3`): `14` same-model zero/low-cache re-send steps (`3,942,323` fresh input tokens), a `35`-message `pi` count disagreement between `coverage` and `totals`/`bySource`, UTC `daily[]` bucketing splitting a single local-day selector across `2026-12-19` and `2026-12-20`, `9` duplicate rows (`18` of `20`) in `topStepsByDuration`, the `2,344 ms` time-decomposition overhang, `760` of `1,978` tool calls with unmeasured durations, and absent `deepseek` provider usage.
- **Loops and failures:** `14` repeated-signature loop groups (`99` total repeats across `sleep`, `exec`, and `wait` in `codex`) appear in `loops[]`. `failureClusters[]` is `[]` under a `failure-clusters` truncation warning (`producer-truncated:tools`).

## Baseline comparison

**Comparability verdict:** `comparable` — both windows are closed `24h` local calendar-day selectors (`2026-12-19` vs immediately preceding `2026-12-18` in `America/Los_Angeles`). Note that `2026-12-18` had `6` active sources (`agy`, `claude`, `codex`, `deepseek`, `grok`, `pi`) while `2026-12-19` had `3` (`codex`, `deepseek`, `pi`), so cross-day volume drops reflect both lower activity and fewer active sources.

| Metric | Baseline (`2026-12-18`) | Current (`2026-12-19`) | Delta (Current − Baseline) |
| --- | ---: | ---: | ---: |
| Active sources | 6 | 3 | -3 |
| Sessions (population) | 97 | 45 | -52 |
| Messages (`totals.messages`) | 27,941 | 9,448 | -18,493 |
| Messages (`coverage` sum) | 28,178 | 9,483 | -18,695 |
| Tool calls (`totals.toolCalls`) | 7,775 | 1,978 | -5,797 |
| Unmeasured tool calls | 5,419 | 760 | -4,659 |
| Records with usage | 3,384 | 1,654 | -1,730 |
| Input tokens | 1,081,766,106 | 508,268,253 | -573,497,853 |
| Cache-read tokens | 840,649,981 | 371,487,544 | -469,162,437 |
| Output tokens | 1,989,279 | 867,543 | -1,121,736 |
| Cost (USD) | 308.071934 | 178.564899 | -129.507035 |
| Wall-clock span (`spanMs`) | 284,732,488 ms | 221,171,884 ms | -63,560,604 ms |
| Cache-waste steps / tokens | 10 / 5,331,097 | 14 / 3,942,323 | +4 / -1,388,774 |

## Findings

### 1. `reliability:history-import:message-plane-disagrees`
- `key`: `reliability:history-import:message-plane-disagrees`
- `category`: `reliability`
- `severity`: `P2`
- `trend`: `recurring`
- `impact`: Coverage tables report `35` more `pi` messages than `bySource.pi.messages` and `totals.messages`, creating an unlabelled discrepancy across two planes of the same artifact.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `coverage` sums to `9,483` messages (`5863` `codex` + `57` `deepseek` + `3563` `pi`), whereas `totals.messages` is `9,448` (`bySource.codex.messages` `5863`, `bySource.deepseek.messages` `57`, `bySource.pi.messages` `3528`), a `35`-message surplus confined to `pi`. Baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` shows the same pattern (`28,178` coverage vs `27,941` totals, a `237`-message gap across `agy` and `claude`).
  calc: 5863 + 57 + 3563 = 9483
  calc: 9483 - 9448 = 35
  calc: 3563 - 3528 = 35
  calc: 28178 - 27941 = 237
- `inference`: Supporting observations: `coverage` matches `bySource` exactly for `codex` (`5863`) and `deepseek` (`57`), while `pi` differs by `35`, and the baseline shows the same surplus pattern (`237`). This indicates `coverage` counts raw stored `history_message` rows whereas `totals` and `bySource` fold collapsed request rows without labelling the row-class mismatch.
  calc: 3563 - 3528 = 35
- `contradictions`: `codex` and `deepseek` show zero difference between `coverage[].messages` and `bySource[].messages`, confirming the disagreement is not uniform across all importers.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/coverage/2`, `#/bySource/pi`, `#/totals/messages`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/coverage`, `#/totals/messages`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/domain/src/analytics/forensic-query.ts`

### 2. `coverage:history-daily:bucket-boundary-split`
- `key`: `coverage:history-daily:bucket-boundary-split`
- `category`: `coverage`
- `severity`: `P2`
- `trend`: `recurring`
- `impact`: A single-day local selector (`2026-12-19` `-08:00`) is split into two `daily[]` rows (`2026-12-19` and `2026-12-20`), misrepresenting single-day activity as two calendar days.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, the selector spans `2026-12-19T00:00:00.000-08:00` to `2026-12-19T23:59:59.999-08:00`, yet `daily[]` contains two buckets: `2026-12-19` (`3,725` records, `$58.109702`) and `2026-12-20` (`5,723` records, `$120.455197`), which sum to `totals.records` (`9,448`) and `totals.costUsd` (`178.564899`). Baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` exhibits the same split across `2026-12-18` (`11,380` records) and `2026-12-19` (`16,561` records, sum `27,941`).
  calc: 3725 + 5723 = 9448
  calc: 58.109702 + 120.455197 = 178.564899
  calc: 11380 + 16561 = 27941
- `inference`: Supporting observations: both `daily[]` buckets equal `totals.records` (`9,448`) and `totals.costUsd` (`178.564899`) when combined in current and baseline windows, and the `2026-12-20` bucket starts after `16:00` PST (`00:00` UTC). This shows `daily[]` groups by UTC date rather than the selector's `-08:00` timezone offset.
- `contradictions`: None; the combined buckets match `totals` with zero residual.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/selector`, `#/daily/0`, `#/daily/1`, `#/totals`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/daily`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/domain/src/analytics/forensic-query.ts`

### 3. `reliability:forensic-top-steps:duplicate-rows`
- `key`: `reliability:forensic-top-steps:duplicate-rows`
- `category`: `reliability`
- `severity`: `P2`
- `trend`: `new`
- `impact`: `9` of the `20` entries in `topStepsByDuration` are duplicates (`18` of `20` rows represent `9` steps), displacing `9` distinct slow steps from the top-20 leaderboard.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `topStepsByDuration` has `20` rows, of which `10` carry `sessionId: "session"` and `9` of those pair identically (same `inputTokens`, `cacheReadTokens`, `outputTokens`, `costUsd`, and timestamps within `6 ms`) with `4038798f-3273-488b-93e9-ee155e0aaa80_sp-super-coder_0_transcript`, leaving only `11` unique steps across the `20` rows.
  calc: 20 - 9 = 11
- `inference`: Supporting observations: `topStepsByDuration[0]` (`session`, `682` input, `179200` cacheRead, `15346` output, `188394 ms`) and `topStepsByDuration[1]` (`4038798f-...`, `682` input, `179200` cacheRead, `15346` output, `188389 ms`) are `5 ms` apart with identical token and cost figures, repeated across `9` pairs. This indicates `topStepsByDuration` ranks uncollapsed rows across both `"session"` and the full `pi` transcript `sessionId`.
- `contradictions`: `topStepsByTokens` in the same artifact contains `20` `codex` rows without `"session"` duplicates, showing the duplication is specific to `pi` transcript aliasing.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/topStepsByDuration/0`, `#/topStepsByDuration/1`, `#/topStepsByDuration/2`, `#/topStepsByDuration/3`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/domain/src/analytics/forensic-query.ts`

### 4. `reliability:derived-time:baseline-components-exceed-span`
- `key`: `reliability:derived-time:baseline-components-exceed-span`
- `category`: `reliability`
- `severity`: `P2`
- `trend`: `regressed`
- `impact`: The four `timeDecomposition` components sum to `2,344 ms` more than `spanMs` (`221,174,228 ms` vs `221,171,884 ms`), and the four `bottlenecks[].share` values sum to `1.000010598`, breaking partition additivity.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `llmMs` (`9,289,862`) + `toolMs` (`95,891,962`) + `idleMs` (`75,994,218`) + `unattributedMs` (`39,998,186`) equals `221,174,228 ms`, which exceeds `spanMs` (`221,171,884 ms`) by `2,344 ms` while `spanExcludedSessions` is `11`. In baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json`, the four components summed to `284,732,488 ms`, matching `spanMs` (`284,732,488 ms`) exactly despite `spanExcludedSessions: 19`.
  calc: 9289862 + 95891962 + 75994218 + 39998186 = 221174228
  calc: 221174228 - 221171884 = 2344
  calc: 8392639 + 12817628 + 151574345 + 111947876 = 284732488
- `inference`: Supporting observations: `spanExcludedSessions` is `11` and the four-component total (`221,174,228 ms`) is `2,344 ms` over `spanMs` (`221,171,884 ms`), while `totals.durationMs` (`95,891,962`) and `totals.assistantDurationMs` (`9,289,862`) match `toolMs` and `llmMs`. This indicates `decompositionMetric` accumulates `llmMs`/`toolMs` from sessions excluded from `spanMs`.
  calc: 221174228 > 221171884
- `contradictions`: Baseline `2026-12-18` had `spanExcludedSessions: 19` with `0 ms` overhang, indicating those `19` baseline sessions happened to have `0 ms` measured duration whereas current excluded sessions had `2,344 ms`.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/derived/timeDecomposition`, `#/derived/bottlenecks`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/derived/timeDecomposition`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/domain/src/analytics/derived.ts`

### 5. `performance:cache-waste:same-model-zero-cache-steps`
- `key`: `performance:cache-waste:same-model-zero-cache-steps`
- `category`: `performance`
- `severity`: `P1`
- `trend`: `regressed`
- `impact`: `14` same-model steps (`+4` vs baseline's `10`) re-sent `3,942,323` fresh `inputTokens` with `< 10%` cache reuse (`13` at `0.0%`, `1` at `5.98%`), driving avoidable input-token cost and latency.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `cacheWaste.steps` is `14` and `cacheWaste.inputTokens` is `3,942,323` (`10` `pi` `deepseek/deepseek-v4.1-flash` steps totaling `2,702,422` tokens and `4` `codex` `gpt-6.2-sol` steps totaling `1,239,901` tokens), up in step count from `10` steps (`5,331,097` tokens) in `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json`. Multiple steps occur mid-session in `4038798f-3273-488b-93e9-ee155e0aaa80_sp-super-coder_0_transcript` (`5` steps) and `2026-12-19T07-45-52-835Z_01a28d43-aec2-7079-be7f-f50c8e508618` (`3` steps) on the same model without a model switch.
  calc: 2702422 + 1239901 = 3942323
  calc: 14 - 10 = 4
  calc: 24576 / 411036 = 0.05979
- `inference`: Supporting observations: repeated zero-cache steps occur within the same `pi` and `codex` sessions (`4038798f-...` at `16:38`, `17:06`, `17:15`, `17:20`, `17:28` and `01a28d3d-...` at `17:51`, `00:37`, `01:44`) on the same model, ruling out first-step model-switch cold starts. This indicates prompt-cache TTL expiry or prefix mutation across long subagent turns.
- `contradictions`: Overall `pi` cache reuse in the same window is `96.80%` (`244,794,624 / 252,887,291`), demonstrating that cache reuse works normally outside these `14` large-context steps.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/cacheWaste`, `#/bySource/pi`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/cacheWaste`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/app/src/services/agent-runner.ts`

### 6. `telemetry:tool-timings:unmeasured-durations`
- `key`: `telemetry:tool-timings:unmeasured-durations`
- `category`: `telemetry`
- `severity`: `P2`
- `trend`: `recurring`
- `impact`: `38.42%` of tool calls (`760` of `1,978`) and `38.68%` of assistant steps (`685` of `1,771`) lack measured durations, leaving `39,998,186 ms` (`18.08%` of wall-clock span) unattributed.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `totals.durationUnmeasured` is `760` of `1,978` tool calls (`codex` `753/753`, `deepseek` `7/7`, `pi` `read` `2/35`) and `totals.assistantDurationUnmeasured` is `685` of `1,771` assistant steps (`codex` `685/685`), leaving `39,998,186 ms` in `derived.timeDecomposition.unattributedMs`. In baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json`, `5,419` of `7,775` tool calls (`69.70%`) were unmeasured.
  calc: 760 / 1978 = 0.384226
  calc: 685 + 17 + 1069 = 1771
  calc: 685 / 1771 = 0.386787
  calc: 5419 / 7775 = 0.696977
- `inference`: Supporting observations: `codex` reports `0` measured tool durations (`753` unmeasured) and `0` measured assistant durations (`685` unmeasured) in `bySource.codex` and `stepSupport`, while `pi` measures `1,218` of `1,218` tool calls in `bySource.pi` (with `2` unmeasured `read` rows in `byTool`). This confirms the timing blind spot is importer-specific rather than a uniform absence of work.
- `contradictions`: `bySource.pi` reports `durationUnmeasured: 0` while `byTool` for `read` reports `durationUnmeasured: 2`, a minor per-plane discrepancy within `pi`.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/totals`, `#/bySource/codex`, `#/bySource/deepseek`, `#/stepSupport`, `#/warnings/0`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/totals`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/app/src/services/history-service.ts`

### 7. `telemetry:history-by-source:deepseek-usage-absent`
- `key`: `telemetry:history-by-source:deepseek-usage-absent`
- `category`: `telemetry`
- `severity`: `P3`
- `trend`: `improved`
- `impact`: `57` `deepseek` messages (`16,665 ms` assistant duration) render as `0` tokens and `$0` cost instead of `not available`, understating provider token/cost totals for that source.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `bySource.deepseek` records `57` messages, `7` tool calls, `16,665 ms` `assistantDurationMs`, `0` `recordsWithUsage`, `0` `inputTokens`, `0` `outputTokens`, and `0` `costUsd` (`byModel["deepseek-flash"]`: `47` records, `0` usage; `byModel.unknown`: `11` records, `0` usage). Baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` had `77` `deepseek` messages with `0` `recordsWithUsage` in `bySource.deepseek`.
  calc: 57 - 77 = -20
- `inference`: Supporting observations: `bySource.deepseek` and `stepSupport[1]` both show `17` assistant steps with `stepsWithDuration: 17` (`16,665 ms`) and `stepsWithUsage: 0`. This indicates the `deepseek` importer captures step timing but no provider usage block, and the fold renders `NULL` usage as numeric `0`.
- `contradictions`: `deepseek/deepseek-v4.1-flash` routed via `pi` (`bySource.pi`) reports full usage (`1,069` of `1,069` steps with usage, `$11.666982`), showing usage is only missing on the direct `deepseek` importer.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/bySource/deepseek`, `#/byModel/deepseek-flash`, `#/stepSupport/1`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/bySource/deepseek`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/app/src/services/history-service.ts`

## Recurrence ledger

| Finding key | Baseline status | Current status | Recurrence class |
| --- | --- | --- | --- |
| `reliability:history-import:message-plane-disagrees` | Present (`237` msg gap) | Present (`35` msg gap) | `recurring` |
| `coverage:history-daily:bucket-boundary-split` | Present (`2` UTC buckets) | Present (`2` UTC buckets) | `recurring` |
| `reliability:forensic-top-steps:duplicate-rows` | Absent | Present (`9` duplicate rows) | `new` |
| `reliability:derived-time:baseline-components-exceed-span` | Present (`0 ms` overhang) | Present (`2,344 ms` overhang) | `regressed` |
| `performance:cache-waste:same-model-zero-cache-steps` | Present (`10` steps / `5.33M` tok) | Present (`14` steps / `3.94M` tok) | `regressed` |
| `telemetry:tool-timings:unmeasured-durations` | Present (`5,419 / 7,775`) | Present (`760 / 1,978`) | `recurring` |
| `telemetry:history-by-source:deepseek-usage-absent` | Present (`77` msgs, `0` usage) | Present (`57` msgs, `0` usage) | `improved` |

## Telemetry gaps

- **Protocol usage (`protocolUsage`):** `not available (no protocol events in window)` in `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json#protocolUsage` (`tools`, `resources`, `byActor`, `a2a`, `failureClusters`, `authDenied` are all empty arrays).
- **Failure clusters (`failureClusters`):** `[]` with `warnings[1]` (`code: "failure-clusters"`, `detail: "producer-truncated:tools"`), so tool-failure clustering is truncated rather than a verified zero-failure total.
- **Codex & DeepSeek step/tool durations:** `codex` has `685` unmeasured assistant steps and `753` unmeasured tool calls; `deepseek` has `7` unmeasured tool calls; `pi` `read` has `2` unmeasured calls (`760` total unmeasured tool calls).
- **DeepSeek token/cost usage:** `bySource.deepseek` has `0` `recordsWithUsage` out of `57` messages; token and cost cells represent `not available`, not zero cost.
- **Tool payload sizes (`byTool[].resultBytes`):** All `15` tools in `byTool` report `0 B` (`not available` for importers that do not capture result byte counts).
- **Phase extraction (`derived.phases`):** `phaseSupport` is `"supported"` with `phases: []` despite `13` task-list tool calls.
- **Surface zero-use (`surfaceUsage`):** `not comparable (window < 30d — window 1d); zero-use is not claimed`.
- **Legacy `verifiedOutcome`:** `taskDenominator: 4`, `verifiedResults: 0`, `costCoverage: 0/0` (`not available`); legacy ADR-140 metric, not a current-completion defect.
- **Excluded session spans (`spanExcludedSessions`):** `11` sessions in current (`19` in baseline) were excluded from `spanMs` due to unusable timestamps.

## Remediation options

1. **Reconcile coverage vs folded message counts (`reliability:history-import:message-plane-disagrees`)**
   - **finding key:** `reliability:history-import:message-plane-disagrees`
   - **target path:** `packages/domain/src/analytics/forensic-query.ts`
   - **hypothesis:** Coverage counts stored history_message rows while totals and bySource fold collapsed request rows, creating a 35-message pi surplus; labelling the coverage row class or reconciling the residual in forensic-query.ts eliminates the unlabelled discrepancy.
   - **owner surface:** `packages/domain/src/analytics/forensic-query.ts`
   - **expected impact:** Eliminates the unlabelled `35`-message discrepancy between `coverage` and `totals`/`bySource`.
   - **verification method:** Re-run `history analyze --json` on the `2026-12-19` window and confirm `coverage[].messages` either matches `bySource[].messages` or explicitly labels the stored-row residual.
   - **reversibility:** Revert the query/label change in `packages/domain/src/analytics/forensic-query.ts`.
   - **Handoff command (not executed):** `spur task create --title "Reconcile coverage and folded message counts" --description "Address finding reliability:history-import:message-plane-disagrees in packages/domain/src/analytics/forensic-query.ts"`

2. **Bucket `daily[]` by selector local timezone (`coverage:history-daily:bucket-boundary-split`)**
   - **finding key:** `coverage:history-daily:bucket-boundary-split`
   - **target path:** `packages/domain/src/analytics/forensic-query.ts`
   - **hypothesis:** daily[] buckets by UTC DATE(ts) while the selector bounds are -08:00, splitting one local day into two rows (3725 and 5723 records); bucketing by the selector's local timezone offset collapses a single-day selector to one row.
   - **owner surface:** `packages/domain/src/analytics/forensic-query.ts`
   - **expected impact:** Collapses single-day `-08:00` selectors from `2` `daily[]` buckets to `1` local-day bucket.
   - **verification method:** Re-run `history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json` and confirm `daily.length === 1`.
   - **reversibility:** Revert the date-bucketing expression in `packages/domain/src/analytics/forensic-query.ts`.
   - **Handoff command (not executed):** `spur task create --title "Bucket daily[] by selector timezone offset" --description "Address finding coverage:history-daily:bucket-boundary-split in packages/domain/src/analytics/forensic-query.ts"`

3. **Deduplicate `topStepsByDuration` across session aliases (`reliability:forensic-top-steps:duplicate-rows`)**
   - **finding key:** `reliability:forensic-top-steps:duplicate-rows`
   - **target path:** `packages/domain/src/analytics/forensic-query.ts`
   - **hypothesis:** topStepsByDuration ranks uncollapsed rows across "session" and the full pi transcript sessionId, duplicating 9 steps (18 of 20 rows); deduplicating by request_id or canonical sessionId before ranking restores 20 distinct steps.
   - **owner surface:** `packages/domain/src/analytics/forensic-query.ts`
   - **expected impact:** Removes all `9` duplicate pairs from `topStepsByDuration`, restoring `20` distinct steps.
   - **verification method:** Re-run `history analyze --json` and verify `topStepsByDuration` has `20` unique `(ts, inputTokens, cacheReadTokens, outputTokens)` steps.
   - **reversibility:** Revert the deduplication clause in `packages/domain/src/analytics/forensic-query.ts`.
   - **Handoff command (not executed):** `spur task create --title "Deduplicate topStepsByDuration rows" --description "Address finding reliability:forensic-top-steps:duplicate-rows in packages/domain/src/analytics/forensic-query.ts"`

4. **Align `timeDecomposition` session filter with `spanMs` (`reliability:derived-time:baseline-components-exceed-span`)**
   - **finding key:** `reliability:derived-time:baseline-components-exceed-span`
   - **target path:** `packages/domain/src/analytics/derived.ts`
   - **hypothesis:** decompositionMetric accumulates llmMs or toolMs from sessions excluded from spanMs (spanExcludedSessions: 11), causing the four components to exceed spanMs by 2344 ms; filtering component sums to the same included session set restores exact partition additivity.
   - **owner surface:** `packages/domain/src/analytics/derived.ts`
   - **expected impact:** Eliminates the `2,344 ms` overhang so `llmMs + toolMs + idleMs + unattributedMs === spanMs` and `bottlenecks[].share` sums to `1.0`.
   - **verification method:** Re-run `history analyze --json` and assert `componentsSum === spanMs` on the `2026-12-19` window.
   - **reversibility:** Revert the session filter in `packages/domain/src/analytics/derived.ts`.
   - **Handoff command (not executed):** `spur task create --title "Align timeDecomposition session filter with spanMs" --description "Address finding reliability:derived-time:baseline-components-exceed-span in packages/domain/src/analytics/derived.ts"`

5. **Stabilize prompt prefix and compact earlier in long subagent runs (`performance:cache-waste:same-model-zero-cache-steps`)**
   - **finding key:** `performance:cache-waste:same-model-zero-cache-steps`
   - **target path:** `packages/app/src/services/agent-runner.ts`
   - **hypothesis:** Long pi and codex subagent runs exceed prompt-cache TTL or mutate early prefix segments, causing 14 same-model steps to re-send 3942323 inputTokens at zero cache read; keeping the system/tool prefix immutable and compacting earlier lowers zero-cache re-sends.
   - **owner surface:** `packages/app/src/services/agent-runner.ts`
   - **expected impact:** Reduces same-model zero-cache re-send steps (`-5` steps) and wasted fresh input tokens (`-1,200,000` tokens).
   - **verification method:** Compare `cacheWaste.steps` and `cacheWaste.inputTokens` in subsequent daily `history analyze` runs.
   - **reversibility:** Revert prefix/compaction changes in `packages/app/src/services/agent-runner.ts`.
   - **Handoff command (not executed):** `spur task create --title "Reduce same-model zero-cache re-sends" --description "Address finding performance:cache-waste:same-model-zero-cache-steps in packages/app/src/services/agent-runner.ts"`

*(Note: `telemetry:tool-timings:unmeasured-durations` and `telemetry:history-by-source:deepseek-usage-absent` are intentionally omitted from keyed remediation/sidecar emission due to prior negative trials in `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-sim-memory.json` and existing queued items in `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-active-proposals.json`.)*

## Performance analysis

- **Time decomposition & bottlenecks:** Wall-clock span (`221,171,884 ms`) breaks down into `toolMs` `95,891,962 ms` (`43.36%`), `idleMs` `75,994,218 ms` (`34.36%`), `unattributedMs` `39,998,186 ms` (`18.08%`), and `llmMs` `9,289,862 ms` (`4.20%`).
  calc: 95891962 / 221171884 = 0.433563
  calc: 75994218 / 221171884 = 0.343598
  calc: 39998186 / 221171884 = 0.180847
  calc: 9289862 / 221171884 = 0.042003
- **Tool latency concentration:** Three tools account for `95,854,225 ms` (`99.96%`) of measured `totals.durationMs` (`95,891,962 ms`): `ask_user_question` (`84,831,918 ms` across `6` calls), `bash` (`5,621,197 ms` across `1,056` calls), and `subagent` (`5,401,110 ms` across `3` calls).
  calc: 84831918 + 5621197 + 5401110 = 95854225
  calc: 95854225 / 95891962 = 0.999606
- **Cost concentration:** `codex` accounts for `$166.897917` (`93.47%`) of total `$178.564899` cost, while `pi` accounts for `$11.666982` (`6.53%`) despite handling `252,887,291` input tokens vs `codex`'s `255,380,962`.
  calc: 166.897917 / 178.564899 = 0.934662
  calc: 11.666982 / 178.564899 = 0.065337
- **Run-cost / pairings:** `pairings[]` records `1` pairing: `executor: "pi-dsv4.1-flash-cc"`, `role: "coder"`, `agent: "pi"`, `model: null`, `dispatches: 1`, `successRate: 1`, `totalCostUsd: 0.135393`, `meanDurationMs: 160227.311667`.
- **Protocol usage:** `not available (no protocol events in window)`.

## Workflow and process improvements

- `reliability:forensic-query:message-and-bucket-parity` — **source finding:** `reliability:history-import:message-plane-disagrees`. **owner surface:** `packages/domain/src/analytics/forensic-query.ts`. **expected impact:** aligns `coverage`, `daily[]`, and `topStepsByDuration` with selector semantics. **verification method:** `history analyze --json` parity checks on `2026-12-19`. **reversibility:** revert the `forensic-query.ts` change.
- `performance:agent-runner:prefix-stability` — **source finding:** `performance:cache-waste:same-model-zero-cache-steps`. **owner surface:** `packages/app/src/services/agent-runner.ts`. **expected impact:** lowers mid-session zero-cache re-sends on `pi` and `codex` subagent runs. **verification method:** track `cacheWaste.steps` and `cacheWaste.inputTokens` in subsequent daily reports. **reversibility:** revert the prefix/compaction update.

## Report-only advisories

- **Repeated tool-and-argument signatures (`loops[]`):** `14` loop groups totaling `99` repeats appear in `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json#loops` (all `codex`, report-only; no automatic interruption):
  - `codex` `sleep` repeated-signature groups (`50` repeats across `4` groups: `23 + 18 + 6 + 3` in sessions `01a29204` and `01a28d3d`).
    calc: 23 + 18 + 6 + 3 = 50
  - `codex` `exec` repeated-signature groups (`46` repeats across `9` groups: `10 + 9 + 5 + 5 + 5 + 3 + 3 + 3 + 3` across sessions `01a290e4`, `01a28d53`, `01a29204`, and `01a28d3d`).
    calc: 10 + 9 + 5 + 5 + 5 + 3 + 3 + 3 + 3 = 46
  - `codex` `wait` repeated-signature group (`3` repeats in `1` group in session `01a28d3d`).
    calc: 50 + 46 + 3 = 99
- **Surface usage:** `36` command calls (`sp:dev-review-session` `10`, `sp:dev-verify` `9`, `sp:dev-gitmsg` `9`, `sp:dev-fixall` `2`, `sp:dev-changelog` `2`, `sp:dev-run` `2`, `sp:dev-wrap` `1`, `sp:dev-unit` `1`) and `4` skill calls (`sp:code-testing` `1`, `sp:code-implementation` `1`, `sp:doc-evolve` `1`, `sp:session-review` `1`); `windowDays: 1`, `not comparable (window < 30d)`.

## Positive patterns

### 1. `positive:pi-session-cache:high-cache-reuse`
- `key`: `positive:pi-session-cache:high-cache-reuse`
- `category`: `positive`
- `severity`: `P3`
- `trend`: `improved`
- `impact`: `pi` served `96.80%` of billed input tokens from cache (`244,794,624` of `252,887,291`), keeping `pi` total cost at `$11.666982` across `3,528` messages.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, `bySource.pi.cacheReadTokens` is `244,794,624` out of `252,887,291` `inputTokens` (`96.80%`), compared to `codex` at `49.61%` (`126,692,920` of `255,380,962`).
  calc: 244794624 / 252887291 = 0.967999
  calc: 126692920 / 255380962 = 0.496094
- `inference`: Supporting observations: `bySource.pi` achieves `96.80%` cache reuse (`$11.666982`) on nearly identical input volume to `codex` (`$166.897917` at `49.61%` reuse). This shows `pi` prefix stability delivers substantial cost efficiency on `deepseek/deepseek-v4.1-flash`.
  calc: 244794624 / 252887291 = 0.967999
  calc: 126692920 / 255380962 = 0.496094
- `contradictions`: `10` `pi` steps still appear in `cacheWaste.topSteps` (`2,702,422` fresh input tokens), showing long subagent runs still occasionally miss cache.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/bySource/pi`, `#/bySource/codex`, `#/cacheWaste`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/app/src/services/agent-runner.ts`

### 2. `positive:tool-execution:zero-recorded-tool-errors`
- `key`: `positive:tool-execution:zero-recorded-tool-errors`
- `category`: `positive`
- `severity`: `P3`
- `trend`: `improved`
- `impact`: All `1,978` recorded tool calls completed with `0` recorded tool errors across `15` tools, down from `1` error in `7,775` calls on `2026-12-18`.
- `observation`: In `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json`, every entry in `byTool[]` reports `errors: 0` across `1,978` total calls (`bash` `1,056`, `exec` `596`, `wait` `100`, `edit` `91`, `sleep` `56`, `read` `35`, task-list `13`, `codemode` `7`, `ask_user_question` `6`, `write` `6`, `skill` `5`, `subagent` `3`, `web_search` `2`, `get_search_content` `1`, `request_user_input_async` `1`). Baseline `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` had `1` `grep` error.
  calc: 1056 + 596 + 100 + 91 + 56 + 35 + 13 + 7 + 6 + 6 + 5 + 3 + 2 + 1 + 1 = 1978
- `inference`: Supporting observations: `byTool[]` reports `1,978` calls with `0` errors and `coverage[]` reports `0` parse errors and `0` validation errors across all `3` sources. This indicates clean tool execution and transcript ingestion for the `2026-12-19` window.
- `contradictions`: `warnings[1]` (`failure-clusters`: `producer-truncated:tools`) notes truncated tool-cluster reads, and `codex`/`deepseek` tool-error fields may be under-reported when durations/outcomes are unmeasured.
- `evidenceAnchor`: `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` (`#/byTool`, `#/coverage`, `#/warnings/1`); `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` (`#/byTool`)
- `reproCommand`: `bun run apps/cli/src/index.ts history analyze --since 2026-12-19T00:00:00.000-08:00 --until 2026-12-19T23:59:59.999-08:00 --json`
- `ownerSurface`: `packages/app/src/services/history-service.ts`

## Evidence ledger

| Finding key | Artifact anchor(s) |
| --- | --- |
| `reliability:history-import:message-plane-disagrees` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/coverage/2`, `#/bySource/pi`, `#/totals/messages`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/coverage`, `#/totals/messages` |
| `coverage:history-daily:bucket-boundary-split` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/selector`, `#/daily/0`, `#/daily/1`, `#/totals`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/daily` |
| `reliability:forensic-top-steps:duplicate-rows` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/topStepsByDuration/0`, `#/topStepsByDuration/1`, `#/topStepsByDuration/2`, `#/topStepsByDuration/3` |
| `reliability:derived-time:baseline-components-exceed-span` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/derived/timeDecomposition`, `#/derived/bottlenecks`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/derived/timeDecomposition` |
| `performance:cache-waste:same-model-zero-cache-steps` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/cacheWaste`, `#/bySource/pi`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/cacheWaste` |
| `telemetry:tool-timings:unmeasured-durations` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/totals`, `#/bySource/codex`, `#/bySource/deepseek`, `#/stepSupport`, `#/warnings/0`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/totals` |
| `telemetry:history-by-source:deepseek-usage-absent` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/bySource/deepseek`, `#/byModel/deepseek-flash`, `#/stepSupport/1`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/bySource/deepseek` |
| `positive:pi-session-cache:high-cache-reuse` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/bySource/pi`, `#/bySource/codex`, `#/cacheWaste` |
| `positive:tool-execution:zero-recorded-tool-errors` | `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json` — `#/byTool`, `#/coverage`, `#/warnings/1`; `.spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-baseline.json` — `#/byTool` |

