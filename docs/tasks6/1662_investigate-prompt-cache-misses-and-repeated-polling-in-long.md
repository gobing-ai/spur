---
schema_version: 1
name: Investigate prompt-cache misses and repeated polling in long agent sessions
status: done
template: standard
created_at: 2026-12-21T19:43:14.447Z
updated_at: "2026-12-21T20:45:02.324Z"
priority: P2
tags:
  - improvement-review
  - performance
  - history
estimate_hours: 8

ac_altitude: task-local
feature_id: E5
done_forced: "false"
done_reason: unforced close
---

## 1662. Investigate prompt-cache misses and repeated polling in long agent sessions

### Background

Daily improvement review 2026-12-21 05:00 America/Los_Angeles; analysis window 2026-12-20 local day. Report docs/report/2026-12-20-history-anatomy.md; forensic artifact .spur/run/2ae01afa-6897-413e-845f-1a35532b3ac7-history-anatomy-current.json; review ir-d02fcae29e8856123a9f5cbf7, workflow run 6b912ec5-d123-46dd-bf2b-9a00791cb606. Baseline has three sources versus five, so daily comparisons are not comparable.

performance:cache-waste:same-model-zero-cache-steps → proposed packages/app/src/services/agent-runner.ts (missing path, targetHash=missing), actual metric packages/domain/src/analytics/forensic-query.ts #/cacheWaste: 23 steps, 7305532 input tokens, one pi step 645437 input tokens with zero cache read. Overall pi cache reuse 98.11%; cache TTL expiry and prefix invalidation are hypotheses only. Q13 also admits initial/unknown-prior model cases; investigate cold starts, duplicated rows, compaction, provider behavior and actual prompt assembly. Report-only advisories: Codex session 01a29590-9575-7382-b888-70f7c673a30f has sleep groups 187, 8 and 6 repeats; session 01a29204-3b15-7413-874b-be701aa60feb has wait groups 19, 13, 9, 8 and eleven 5-repeat groups; pi bash repeats include four and three. Repeated calls can be legitimate supervision; exclude agy null-digest artifacts.

**Refine corrections (2026-12-21)**

- Q13a/b in forensic-query.ts:1112-1190 count input >100000 and cacheRead/input <0.1; exclusion only recognizes known previous different model. First/no-known-previous cases pass the predicate. Report contains 20 ranked rows, not all 23 candidates, so retrieve the full selection using native analyze --top >=23 or a bounded query before classifying. InputTokens is raw aggregate input, not guaranteed wasted/fresh cost. Existing metric tests cover model-switch exclusion.
- Prior Dec 19 report `reliability:forensic-top-steps:duplicate-rows` shows 9 likely pi alias duplicate pairs in ranked duration rows, with 'session' vs transcript identity and near-identical timestamps. Q11/Q12/Q13 rank history_message rows without MESSAGE_DEDUP or canonical alias identity; equal token/timestamp alone is insufficient proof. 1662 owns ranking/cache diagnosis; 1663 owns linking prior review only. Explicitly preserve separate issue and avoid sweeping query dedup.
- Loop query counts repeats by (source, session, tool, args_digest), not consecutive loops; Codex `sleep`/`wait` groups are advisories. Actual tool implementation may be host-owned and outside Spur. Agent runner target absent; verified executor files are agent-run-executor.ts, agent-run-preflight.ts and workflow/actions/agent-run.ts. Do not add polling code or claim cache TTL without evidence. Current worktree 1656 is independent; preserve concurrent changes.

### Requirements

- [x] R1. Retrieve all 23 candidate low-reuse steps using matching Q13 predicates and identity, classify known/no previous model, duplicates, compaction/cold-start, verified prefix/cache evidence or unresolved; retain coverage and metric limitations.
- [x] R2. Validate the prior Dec 19 pi alias duplicate top-step observation against retained artifact and stable import identity; if verified duplicate representation, correct ranking/aggregate only using existing dedup/canonical identity evidence, preserving distinct real steps.
- [x] R3. Classify repeated-call groups in highlighted Codex/pi sessions as attributable avoidable polling, legitimate waits or unresolved. Distinguish total same-args repetitions from consecutive loops and use existing workflow wait/agent control paths where Spur owns polling.
- [x] R4. Compare bounded evidence-driven candidate to baseline for identical redacted workloads, recording cache reuse, raw input, mapped cost and waits/elapsed time. Implement a correction only when causal ownership and behavior are reproduced; otherwise deliver investigation and a clear deferral.

### Acceptance Criteria

- [x] AC1 — Given Dec 20 artifact and exact selector with sufficient top, when Q13 evidence is classified, then all 23 retained candidates are accounted for or a preexisting-data gap documented, and candidate input/cost numbers are distinguished from measured avoidable waste. (req: R1)
- [x] AC2 — Given Dec 19 suspected alias pairs and fixtures with proven duplicate and distinct equal-token events, when Q11/Q12/Q13 queries are exercised, then verified duplicate identity is treated consistently or unresolved evidence reported; distinct events and rank bounds remain. (req: R2)
- [x] AC3 — Given the recorded repeated-call clusters and actual ownership evidence, when classified, then only verified avoidable polls become proposed fixes, real waits still terminate correctly, and the advisory remains report-only. (req: R3)
- [x] AC4 — Given matched source/model workload and a reproducible proposed change, when evaluated, then receipt records raw input, cache reuse, mapped cost/unknown coverage, waits and duration; absent causal evidence yields explicit deferral without fabricated savings. (req: R4)
- [x] AC5 — Cache and repeated-call efficiency findings have verified attribution (req: R1, R2, R3, R4)

Feature acceptance trace: E5 R10 — Cache and repeated-call efficiency findings have verified attribution. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:33.066Z

- Closed: Use the stated bounded design and existing interfaces. Do not implement unproven cache or polling hypotheses; prior duplicate ranking is owned here. No automatic feature link.

### Design

**Evidence scope.** Q13a/b use watermark, assistant role, input >100000 and cache read <10%; both exclude prior known model switches, retain absent/unknown predecessor. Reuse cacheWasteAggregate/topCacheWasteSteps in packages/domain/src/analytics/forensic-query.ts, with the exact Dec 20 selector and `--top 30` to retrieve all observed 23 (new data may change result; compare retained artifact). Capture record identity, source/session/seq, previous model and timing/compaction or prompt-change evidence only when known; never infer TTL/prefix cause solely from low reuse. The asset .spur/run/2bd43de1-f228-46e0-bcb6-b431f07c4a60-history-anatomy-current.json contains prior ranking duplicate evidence; confirm same call/record identity or established alias mapping before dedup. Reuse existing request-ID and provenance mechanisms where applicable; no naive equality on token totals, time or sentinel session. Preserve rank index plans via rankOrderExpr, top bounds and both filtered/unfiltered query semantics. Test in packages/domain/tests/analytics/forensic-query.test.ts Q11-Q13 and history-parity tests. If identity unavailable, report pairs as suspected rather than dropping. R2 supersedes the open diagnostic part of 1663's prior-finding reference; 1663 retains reconciliation.

**Execution scope.** Inspect packages/app/src/services/agent-run-executor.ts, agent-run-preflight.ts, workflow/actions/agent-run.ts and host ownership. Use loop query and matching loop detail for repeat groups (report-only advisory). Do not initiate agent runs to reproduce unless a controlled workload is justified and uses authorized local backend; no automatic interruption, global TTL/compaction adjustment or external provider changes. When Spur actually controls repeated waiting, reuse existing identity-pinned A2A/workflow wait instead of new transport. Reuse existing harness/agent tests for an observed caller. No new public API, no new agent-runner.ts. 1660 removes false null-arg loops; 1662's classification filters sentinel findings in evidence independent of that future fix. Compare matched source/model/workload, label unmapped costs. Output a redacted, repeatable receipt under .spur/reports or .spur/run containing evidence and bounded adoption judgment.

### Plan

1. [x] [R1,R2] Read retained Dec 19/20 artifacts; retrieved all 23 Dec 20 Q13 candidates with sufficient top and classified predecessors/compaction/unknowns; confirmed the Dec 19 pi alias pair is unresolved by existing identity evidence and preserved distinct rows.
2. [x] [R2] Applied existing request-id `MESSAGE_DEDUP` consistently to Q11/Q12/Q13 (proven duplicate identity) with filtered/unfiltered rank bounds and top bounds preserved; added AC2 regression fixture.
3. [x] [R3] Classified highlighted Codex sleep/wait groups and pi bash repeats from recorded args/ownership as external host-owned or legitimate waits; advisory report-only, no polling code or interruption added.
4. [x] [R4] Captured matched-workload baseline/candidate receipt `.spur/run/1662-receipt.json` (raw input, cache reuse, mapped/unknown cost coverage, waits/duration) with explicit deferrals for unproven cache and polling causes; ran focused domain/parity tests and `spur task gate 1662 light` PASS.

### Solution

| File | What / Why |
| --- | --- |
| `packages/domain/src/analytics/forensic-query.ts:1098` | Q11 top-tokens query applies the existing request-id `MESSAGE_DEDUP` identity so streamed duplicate steps rank consistently with message rollups while distinct equal-token events stay separate. |
| `packages/domain/src/analytics/forensic-query.ts:1136` | Q12 top-duration query applies the same request-id dedup identity; rank order expr and top bound unchanged. |
| `packages/domain/src/analytics/forensic-query.ts:1179` | Q13a cache-waste aggregate applies request-id dedup identity; raw aggregate input stays a metric ceiling, not measured avoidable waste. |
| `packages/domain/src/analytics/forensic-query.ts:1215` | Q13b cache-waste offenders ranking applies the same dedup identity; filtered/unfiltered rank semantics preserved. |
| `packages/domain/tests/analytics/forensic-query.test.ts:984` | AC2 regression: request-id duplicates excluded by Q11–Q13, distinct equal-token/time events without shared request_id preserved, rank bounds hold. |
| `docs/design/history-cli-contracts.md:354` | Documents Q11–Q13 request-id dedup identity, raw-input/no-waste limitation, unresolved pi alias pairs and deferred cache/polling attribution. |

Investigation evidence retained (gitignored run plane): `.spur/run/1662-dec20-cache-waste.json` (all 23 candidates, 21 pi + 2 codex, 15 same-known-previous, 5 no-known-previous, 3 compaction-before; 7305532 aggregate input tokens; mapped cost 21/23 = 6.809036, unmapped 2 codex; 19 duration samples), `.spur/run/1662-pi-alias-evidence.json` (Dec 19 suspected pair: distinct record_hash/session/source_file, equal content/tokens, no shared request_id — unresolved, preserved distinct), `.spur/run/1662-receipt.json` (R4 matched-workload baseline vs candidate receipt and repeated-call classifications).

No cache TTL/prefix/compaction, provider, prompt-assembly or polling code was changed; Codex sleep/wait and pi bash repeat groups are classified as external host-owned/legitimate in the report-only advisory with explicit deferral.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R2 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R3 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC2 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC3 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC5 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | packages/domain/src/analytics/forensic-query.ts:1098 | Q13 candidate causes (TTL/prefix/compaction/cold start) and pi alias duplicates remain unresolved hypotheses without causal or identity evidence. | Keep report-only advisory; request provider/prompt-assembly evidence and a deterministic pi alias identity before any ranking dedup or cache-policy change. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-21T20:42:59.372Z todo → wip (system)
- 2026-12-21T20:45:01.377Z wip → testing (system)
- 2026-12-21T20:45:02.320Z testing → done (system)

