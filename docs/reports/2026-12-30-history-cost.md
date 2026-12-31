# Codex cost and cache investigation, 2026-12-30

**Keep routing, compaction and interruption policy unchanged.** The measured cache denominator
is suspect and there are no verified outcomes for a cost-per-result comparison.

| Pacific day | Codex USD | All sources USD | Verified results |
| --- | ---: | ---: | ---: |
| Dec 26 | 165.00 | 173.33 | 0 |
| Dec 27 | 17.82 | 18.32 | 0 |
| Dec 28 (raw only, report failed validation) | 175.91 | 189.90 | 0 |
| Dec 29 | 93.40 | 114.78 | 0 |

Using unrounded values, Codex represents $276.22 of $306.42 (90.1%) across published days and
$452.13 of $496.32 (91.1%) including Dec 28. These are reported estimates. The first three days
had zero eligible tasks. Dec 29 recorded six candidates, four unfinished and two without proof.
There is no basis for attributing savings or retries to a particular execution policy.

## Closed-day token and session reconciliation

| Dec | Reported input | Cache reads | Output | Codex rows in top 20 | All-source sessions |
| --- | ---: | ---: | ---: | ---: | ---: |
| 26 | 225,014,516 | 111,997,447 | 126,133 | 8 | 104 |
| 27 | 13,962,262 | 6,947,328 | 19,189 | 4 | 22 |
| 28 | 299,243,261 | 149,225,570 | 188,056 | 5 | 46 |
| 29 | 138,180,660 | 68,721,165 | 136,248 | 4 | 122 |

The four Codex day buckets sum to 676,400,699 reported input, 336,891,510 cache reads and
469,626 output tokens. The 21 ranked rows collapse to 15 distinct Codex session IDs.
The report caps the session list at 20 per day, so overall Codex session counts cannot be
derived from the leaderboard. All-source sessions are daily counts and can overlap.

## Cache denominator

14 local rollout files matched the 15 distinct Codex session IDs in the four top-20 session
lists. All 2,910 positive-cache usage events satisfied `total = input + output`. None satisfied
`total = input + cached + output`. Cached tokens never exceeded input. This is an event sample,
including potential repeated events, unsuitable for estimating billed usage.

In `@gobing-ai/ts-llm-jsonl-importer@0.9.14`, `src/mappers.ts:1821,1832–1854` reads raw Codex
input and cache values. `src/jsonl-importer-dao.ts:557–559` persists them separately.
`packages/app/src/services/history-service.ts:1653–1659` assumes fresh input and adds cache.
With 100 input, 90 cached and 5 output, this produces 90/190 instead of 90/100.
Check the same assumption in `packages/domain/src/analytics/run-cost.ts:115–120`. This evidence
concerns token accounting. It does not establish a matching error in the dollar figures.

Before changing shared accounting, replay a known inclusive Codex event and an exclusive-input
control through import, storage and both rollups. Verify historical importer provenance before
normalizing any stored rows. Then compare matched tasks with verified results and attributed
cost, recording attempts, corrections, elapsed time, review outcome and cache reuse by model.
Keep repeated commands advisory until their outputs establish a failed retry.

## Reproduction

Run in the original checkout with retained local artifacts and UTC rollout timestamps. Output
contains only aggregate values. Missing files change the sample.

```python
import collections, json, pathlib

root = pathlib.Path(".spur/run")
sessions = set()
for run in ("04e6095e", "f0f8f6e3", "330a7f78", "8d592597"):
    artifact, = root.glob(run + "*-history-anatomy-current.json")
    data = json.loads(artifact.read_text())
    sessions.update(row["sessionId"] for row in data["bySession"] if row["source"] == "codex")
    codex = data["bySource"]["codex"]
    print(codex["inputTokens"], codex["cacheReadTokens"], codex["outputTokens"],
          sum(row["source"] == "codex" for row in data["bySession"]), data["population"]["sessions"])
    print(data["selector"]["since"], data["bySource"]["codex"]["costUsd"],
          data["totals"]["costUsd"], data["verifiedOutcome"]["verifiedResults"])

counts = collections.Counter()
for path in (pathlib.Path.home() / ".codex/sessions/2026/12").glob("*/rollout-*.jsonl"):
    if not any(path.name.endswith(session + ".jsonl") for session in sessions):
        continue
    counts["files"] += 1
    with path.open() as stream:
        for line in stream:
            if '"last_token_usage"' not in line:
                continue
            row = json.loads(line)
            if not "2026-12-26T08:00:00" <= row["timestamp"] < "2026-12-30T08:00:00":
                continue
            usage = (row["payload"].get("info") or {}).get("last_token_usage")
            if not usage or not usage.get("cached_input_tokens"):
                continue
            raw = usage["input_tokens"]
            cached = usage["cached_input_tokens"]
            total = usage["total_tokens"]
            counts.update(events=1, inclusive=int(total == raw + usage["output_tokens"]),
                          exclusive=int(total == raw + cached + usage["output_tokens"]),
                          exceeds=int(cached > raw))
print(len(sessions), dict(counts))
```
