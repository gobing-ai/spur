# Daily improvement review reconciliation, 2026-12-30

[I82](../features/I82_wave-0-1-evidence-safe-history-review-and-analytics-observability.md)
covers report validation and analytics (1757–1761).
[E12](../features/E12_wave-2-3-telemetry-feasibility-and-cost-accounting-audit.md)
covers timing and cost investigations (1762–1763).

The 05:00 Pacific job produced 16 task proposals across seven finding keys in the three
published windows below. Use the task links below when reviewing the original proposals.
Their recorded target hashes and expected deltas predate these changes. Do not assign
duplicate work or assume that completing a task proves the original numerical forecast.

| Local report day | Review ID | Proposals |
| --- | --- | ---: |
| Dec 26 | `ir-b9e298abe1cb93216fbccf7d9` | 5 |
| Dec 27 | `ir-ee41e5b4b0753a99f10640958` | 4 |
| Dec 29 | `ir-610e5ddaa3b2e1294ecacd440` | 7 |

| Finding key | Days in December | Task and resolution |
| --- | --- | --- |
| `telemetry:failure-clusters:producer-truncated-tools` | 26, 29 | 1758 reports a lower bound from the bounded producer query. Exact dropped counts remain unknown. |
| `telemetry:history-by-tool:result-bytes-unmeasured` | 26, 27, 29 | 1759 preserves null, zero and partial coverage. Existing artifacts cannot distinguish prior false zeros. |
| `performance:history-analyze:unattributed-time` | 26, 27, 29 | 1760 reports residuals by session source. They do not measure wasted time. |
| `telemetry:history-time:excluded-session-spans-unattributed` | 29 | 1760 counts unusable session spans by source. |
| `coverage:by-model:unknown-model-rows` | 26, 27, 29 | 1761 partitions unresolved identity by token evidence. Attribution defects require further proof. |
| `telemetry:tool-timings:unmeasured-durations` | 26, 27, 29 | 1762 found no reliable per-call timing in the [sample](2026-12-30-history-timing.md). Retain unknowns. |
| `coverage:by-model:model-key-prefix-duplicate` | 29 | Hold. Require a shared request identity and equivalent provider, model and pricing before merging. |

Task 1757 addresses the separate Dec 28 producer failure in run
`330a7f78-cf32-4b9f-9e2d-8d6daba95c83`. The validator caught a 31,454 ms short-gap
counterexample and an altered tool name. After correction the structure gate rejected the
literal tool identifier. Replay the original candidates with their own current and baseline
JSON files, proposal sidecars and SIM snapshots. Preserve the failed run for comparison.

Task 1763 covers the [cost advisory](2026-12-30-history-cost.md). Policy experiments remain
on hold while the token denominator and verified outcomes are unresolved. Repeated tool
signatures alone are insufficient to interrupt a run. This record grants no action approvals.
