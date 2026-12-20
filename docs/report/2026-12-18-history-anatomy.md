---
identity:
  contractVersion: "1"
  mode: daily
  date: "2026-12-18"
  timezone: America/Los_Angeles
  bounds:
    since: 2026-12-18T00:00:00.000-08:00
    until: 2026-12-18T23:59:59.999-08:00
  sources:
    - source: agy
    - source: claude
    - source: codex
    - source: deepseek
    - source: grok
    - source: pi
windowState: "closed"
generatedAt: "2026-12-19T13:01:21.324Z"
validatedAt: "2026-12-19T13:09:46.726Z"
artifactDigest: "9c1a9678ad553ce99833b8807d7a19c39fd029f5ab97bf451acfb2be721afcd5"
baselineArtifactDigest: "91abe4ccd41fa309a066ce1ec881bbe24d7a2fc28b09120cb289406ddbbecfa6"
contractDigest: "ce3fb4669a353d146173438ca877ecf3cc13323afad165fd3461cf39e942b564"
skillDigest: "5db5eb5b5d0fe8dac09a4672172bf44874e4b9d6e697f1e45127bd8b94508f99"
workflowDigest: "fbc537250ffcd127679aab7ac8940435ba64299799973eff1fe14dfe18be5547"
helperDigest: "c4aba2f3b2580a017788b11480f07ddcb399a2ad06a684aebe318ed910c5186d"
runId: "daba4211-7dea-4cbb-a9be-474884b194c9"
currentArtifactPath: ".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"
baselineArtifactPath: ".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json"
spurVersion: "0.4.71"
schemaVersion: 1
executor: "not available: invocation agent absent"
executorProfile: "not available: invocation executor absent"
model: "not available: invocation model absent"
cacheDisposition: "miss"
coverage:
  - source: agy, status: ok, lastImportedAt: 2026-12-19T05:20:51.119Z
  - source: claude, status: ok, lastImportedAt: 2026-12-19T05:40:08.428Z
  - source: codex, status: ok, lastImportedAt: 2026-12-19T13:00:15.733Z
  - source: deepseek, status: ok, lastImportedAt: 2026-12-19T05:00:46.291Z
  - source: grok, status: ok, lastImportedAt: 2026-12-19T00:42:00.679Z
  - source: pi, status: ok, lastImportedAt: 2026-12-19T13:00:03.997Z
dispatches:
  - node: enrich, actionId: 1d206237-5d6b-449a-87b0-add78d82594f, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: validate, actionId: 15909bd9-7c53-4684-9519-dce0522181b1, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: correct, actionId: ed5b9c8d-585a-4b5d-8947-8187fe73a8f2, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
  - node: validate, actionId: 2366bebd-9715-45e1-812d-c6a054985c65, agent: not available: invocation agent absent, executor: not available: invocation executor absent, model: not available: invocation model absent, timeoutMs: unbounded
---

> imported snapshot as of 2026-12-19T00:42:00.679Z · window closed · cache miss

# History Anatomy Report — 2026-12-18

## Scope and provenance

Daily window: `2026-12-18T00:00:00.000-08:00` through `2026-12-18T23:59:59.999-08:00`, America/Los_Angeles. Baseline: `2026-12-17T00:00:00.000-08:00` through `2026-12-17T23:59:59.999-08:00`.

Current generatedAt: `2026-12-19T13:01:07.329Z`; baseline generatedAt: `2026-12-19T13:01:18.085Z`. Spur version `0.4.71`, schemaVersion `1`. Executor: `not available: invocation executor absent`. Model: `not available: invocation model absent`. These are verbatim provenance values, not resolved execution identities. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-provenance.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json`.

Current coverage sources: `agy`, `claude`, `codex`, `deepseek`, `grok`, `pi`. Bounded session board: top 20 of 97; tool board: top 20 of 36. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/coverage`, `#/population`, `#/bySession`, `#/byTool`.

Baseline coverage sources: `agy`, `claude`, `codex`, `deepseek`, `pi`. Bounded session board: top 20 of 174; tool board: top 20 of 36. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/coverage`, `#/population`, `#/bySession`, `#/byTool`.

Full semantic artifact digests (generatedAt excluded by the repository digest contract): current `9c1a9678ad553ce99833b8807d7a19c39fd029f5ab97bf451acfb2be721afcd5`; baseline `91abe4ccd41fa309a066ce1ec881bbe24d7a2fc28b09120cb289406ddbbecfa6`. Each matches its corresponding provenance digest; the current and baseline digests are distinct. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-provenance.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json`; digest implementation `packages/domain/src/analytics/artifact-digest.ts:118`.

## Executive summary

Timing coverage limits latency interpretation; the baseline decomposition does not form a partition. Daily buckets also require timezone reconciliation. Loop signatures warrant inspection of argument provenance rather than automatic interruption. Recorded pairing outcomes provide a bounded positive signal. All observations below use the supplied artifacts; no remediation is applied.

## Baseline comparison

**Comparability verdict: not comparable.** The immediately preceding local calendar day is selected correctly, but source coverage differs (grok appears only in current coverage), and the baseline time partition is internally inconsistent. No cross-window trend, delta or percentage is asserted. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/selector`, `#/coverage`; `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/selector`, `#/coverage`, `#/derived/timeDecomposition`.

## Findings

### `telemetry:tool-timings:unmeasured-durations`

- **key:** `telemetry:tool-timings:unmeasured-durations`
- **category:** `telemetry`
- **severity:** `P2`
- **trend:** `not-comparable`
- **impact:** Unmeasured calls prevent complete latency attribution.
- **observation:** Current totals.durationUnmeasured is 5419. Source values are agy 3002, claude 235 and codex 1846. Claude and codex stepsWithDuration are 0. Pi records 2276 calls and 1 unmeasured duration.
- **inference:** The cited source-duration and stepSupport observations limit tool and assistant latency interpretation; a recorded zero duration is not evidence of instantaneous execution.
- **contradictions:** Pi supplies measured timing for most of its calls; missing timing is source-dependent.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/totals`, `#/bySource`, `#/stepSupport`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["stepSupport"])'`
- **ownerSurface:** `packages/app/src/services/history-service.ts`

### `reliability:derived-time:baseline-components-exceed-span`

- **key:** `reliability:derived-time:baseline-components-exceed-span`
- **category:** `reliability`
- **severity:** `P2`
- **trend:** `not-comparable`
- **impact:** The baseline partition cannot safely support bottleneck attribution.
- **observation:** Baseline component sum is 658670992 ms against spanMs 523632182. calc: 194990828 + 42469774 + 216074273 + 205136117 = 658670992
  calc: 658670992 > 523632182
- **inference:** The cited timeDecomposition observation shows a non-partition. Hypothesis: component membership and excluded-session span membership differ; confirm by reconciling included session identities and component contributions.
- **contradictions:** Current components reconcile exactly. calc: 8392639 + 12817628 + 151574345 + 111947876 = 284732488
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/derived/timeDecomposition`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json"))["derived"]["timeDecomposition"])'`
- **ownerSurface:** `packages/domain/src/analytics/derived.ts`

### `coverage:history-daily:bucket-boundary-split`

- **key:** `coverage:history-daily:bucket-boundary-split`
- **category:** `coverage`
- **severity:** `P2`
- **trend:** `not-comparable`
- **impact:** Daily labels cannot be interpreted directly as local-day totals.
- **observation:** The current local December 18 selector produces daily labels 2026-12-18 and 2026-12-19 with records 11380 and 16561. calc: 11380 + 16561 = 27941
- **inference:** The cited selector and daily observations suggest a bucket timezone mismatch. Hypothesis: UTC bucketing splits the local day; confirm the bucket timezone and timestamp membership in the aggregation.
- **contradictions:** The daily records reconcile with totals.records; this is not evidence of lost records.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/selector`, `#/daily`, `#/totals`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["daily"])'`
- **ownerSurface:** `packages/app/src/services/history-service.ts`

### `telemetry:derived-phases:empty-with-task-list-calls`

- **key:** `telemetry:derived-phases:empty-with-task-list-calls`
- **category:** `telemetry`
- **severity:** `P3`
- **trend:** `not-comparable`
- **impact:** Phase-level workflow analysis is not available.
- **observation:** Current derived.phases reports phaseSupport supported, phases empty and invalidPhaseCount 0. Baseline has the same phase fields.
- **inference:** The cited empty phase observation supplies no extracted phase sequence; supported alone does not establish extraction completeness.
- **contradictions:** Eligible task-list transitions and their argument shapes are not available in these artifacts; an extractor defect is not established.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/derived/phases`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["derived"]["phases"])'`
- **ownerSurface:** `packages/domain/src/analytics/derived.ts`

### `repetition:history-loops:null-args-digest`

- **key:** `repetition:history-loops:null-args-digest`
- **category:** `repetition`
- **severity:** `P3`
- **trend:** `not-comparable`
- **impact:** Argument identity needs confirmation before repeated signatures are interpreted as wasted work.
- **observation:** Current loops[0] run_command repeats 649 and loops[1] read_file repeats 403 in session 83343ab4-7416-4aaf-9ac0-994b5a9683f7. Both full argsDigest values equal `74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b`.
- **inference:** The cited loop rows establish repeated stored signatures. Hypothesis: null argument serialization collapses unrelated arguments; confirm using importer argument provenance and digest inputs.
- **contradictions:** Matching digests across different tools do not establish identical operations, retries or redundant intent.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/loops/0`, `#/loops/1`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["loops"][:2])'`
- **ownerSurface:** `packages/app/src/services/history-service.ts`

### `positive:agent-pairing:pi-dsv4.1-flash-cc-success`

- **key:** `positive:agent-pairing:pi-dsv4.1-flash-cc-success`
- **category:** `positive`
- **severity:** `P3`
- **trend:** `not-comparable`
- **impact:** The recorded pairing outcomes support retaining this pairing for observation.
- **observation:** Current pairings[0] executor pi-dsv4.1-flash-cc, role coder, agent pi, model null: dispatches 2, failures 0, unknownOutcomes 0, successRate 1.
- **inference:** The cited pairing outcome observation supports successful recorded dispatches only; it does not establish general reliability or current-report execution success.
- **contradictions:** The sample is limited, model attribution is not available and baseline pairings is empty.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings/0`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["pairings"])'`
- **ownerSurface:** `spur agent`

## Recurrence ledger

| Finding key | Classification | Evidence |
| --- | --- | --- |
| `telemetry:tool-timings:unmeasured-durations` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/totals`, `#/bySource`, `#/stepSupport` |
| `reliability:derived-time:baseline-components-exceed-span` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/derived/timeDecomposition` |
| `coverage:history-daily:bucket-boundary-split` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/selector`, `#/daily`, `#/totals` |
| `telemetry:derived-phases:empty-with-task-list-calls` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/derived/phases` |
| `repetition:history-loops:null-args-digest` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/loops/0`, `#/loops/1` |
| `positive:agent-pairing:pi-dsv4.1-flash-cc-success` | not-comparable | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings/0` |

Stable keys are retained from the run validation notes and checked against the active-proposal snapshot where present; queued proposals do not establish baseline severity. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-active-proposals.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json`.

## Telemetry gaps

- Timing: missing tool and assistant durations remain not available; see `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/stepSupport`, `#/totals`, `#/warnings/0`.
- Usage for agy, deepseek and grok: not available; source recordsWithUsage is 0. Zero folded cost does not prove free execution. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/bySource`.
- Extracted phases and argument chronology: not available; `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/derived/phases`, `#/loops`.
- Exhaustive engineering failure clusters: not available. The failure-clusters warning says producer-truncated:tools; an empty cluster array does not prove absence of failures. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/warnings`, `#/failureClusters`.
- MCP catalog zero-use evidence: not available; the catalog is absent. Authored-surface zero-use: not comparable (window < 30d); `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/surfaceUsage`.
- Current report-stage cost attribution: not available. Historical pairing totals cannot identify this report’s chained stages; `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings`.
- Current completion proofs: not available from the legacy verifiedOutcome plane. Its costCoverage total is 0; no legacy proof-chain remediation is proposed. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/verifiedOutcome`.

## Remediation options

- **finding key:** `reliability:derived-time:baseline-components-exceed-span`
  **target path:** `packages/domain/src/analytics/derived.ts`
  **hypothesis:** Reconcile baseline component membership against excluded-session bounds before aggregating the decomposition, and retain any non-partition residual explicitly; this should eliminate component overhang without treating missing durations as measured idle time.
  **owner surface:** `packages/domain/src/analytics/derived.ts`
  **expected impact:** Restore a reconcilable partition; the proposed overhang correction is -135038810 ms, not an observed improvement. calc: 523632182 - 658670992 = -135038810
  **verification method:** Reconcile included session membership and assert component totals equal spanMs on the supplied baseline; retain explicit unmeasured residuals.
  **reversibility:** Revert the aggregation change.

SIM memory has no active cooldown for this target and no matching negative hypothesis for this key; the existing sidecar contains the matching proposal. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-sim-memory.json`, `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-anatomy-proposals.json`.

Operator handoff, printed only:

```bash
spur task create "Reconcile history time decomposition membership" --requirements "Finding key: reliability:derived-time:baseline-components-exceed-span. Reconcile component membership with included-session span bounds and preserve explicit unmeasured residuals; verify against the supplied baseline artifact." --json
```

## Performance analysis

Current recorded totals: inputTokens 1081766106, outputTokens 1989279, cacheReadTokens 840649981, cacheWriteTokens 1100903, costUsd 308.07193399999994. These are folded measurements, not a complete billing statement. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/totals`, `#/stepSupport`.

Current timeDecomposition (ms): llmMs 8392639, toolMs 12817628, idleMs 151574345, unattributedMs 111947876, spanMs 284732488, spanExcludedSessions 19. Components reconcile as shown in Findings; aggregate session span is not elapsed report duration. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/derived/timeDecomposition`.

Historical pairing pi-dsv4.1-flash-cc/coder: totalCostUsd 0.520203, meanDurationMs 326630.0134585. Current-run stage cost: not available. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings/0`.

MCP tool sp_decision_run: calls 1, failures 0, failureRate 0, nearest-rank p50Ms 175, p95Ms 175, durationUnmeasured 0. Actor unknown: calls 1, failures 0. Resource reads, A2A intake received/replayed/conflict/cancelled and bearer refusals by surface/reason: not available (no events in these dimensions). Baseline protocol activity: not available (no protocol events in window). Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/protocolUsage`; `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/protocolUsage`.

CacheWaste reports steps 10 and inputTokens 5331097; this is the artifact’s eligible population, not a new classification of ranked steps. No first step after a model switch is reintroduced as waste. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/cacheWaste`.

## Workflow and process improvements

Investigate the analytics partition proposal before using bottleneck output to change agent workflows. No projected environment candidate or broad process intervention is justified by the supplied evidence. Owning evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/derived/timeDecomposition`.

## Report-only advisories

Current loops contains 85 rows and population.loops is 85. The leading signature repeat counts are 649, 403 and 172; these are stored tool-and-digest signatures, not verified redundant requests. Human inspection of argument provenance is required. This advisory must not drive automated interruption. Evidence: `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/loops/0`, `#/loops/1`, `#/loops/2`, `#/population`.

## Positive patterns

### `positive:agent-pairing:pi-dsv4.1-flash-cc-success`

- **key:** `positive:agent-pairing:pi-dsv4.1-flash-cc-success`
- **category:** `positive`
- **severity:** `P3`
- **trend:** `not-comparable`
- **impact:** The recorded pairing outcomes support retaining this pairing for observation.
- **observation:** Current pairings[0] executor pi-dsv4.1-flash-cc, role coder, agent pi, model null: dispatches 2, failures 0, unknownOutcomes 0, successRate 1.
- **inference:** The cited pairing outcome observation supports successful recorded dispatches only; it does not establish general reliability or current-report execution success.
- **contradictions:** The sample is limited, model attribution is not available and baseline pairings is empty.
- **evidenceAnchor:** `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings/0`
- **reproCommand:** `python3 -c 'import json; print(json.load(open(".spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json"))["pairings"])'`
- **ownerSurface:** `spur agent`

## Evidence ledger

| Finding key | Artifact anchor |
| --- | --- |
| `telemetry:tool-timings:unmeasured-durations` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/totals`, `#/bySource`, `#/stepSupport` |
| `reliability:derived-time:baseline-components-exceed-span` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-baseline.json` — `#/derived/timeDecomposition` |
| `coverage:history-daily:bucket-boundary-split` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/selector`, `#/daily`, `#/totals` |
| `telemetry:derived-phases:empty-with-task-list-calls` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/derived/phases` |
| `repetition:history-loops:null-args-digest` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/loops/0`, `#/loops/1` |
| `positive:agent-pairing:pi-dsv4.1-flash-cc-success` | `.spur/run/daba4211-7dea-4cbb-a9be-474884b194c9-history-anatomy-current.json` — `#/pairings/0` |

