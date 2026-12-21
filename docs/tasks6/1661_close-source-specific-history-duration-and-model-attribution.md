---
schema_version: 1
name: Close source-specific history duration and model attribution telemetry gaps
status: done
template: standard
created_at: 2026-12-21T19:43:14.446Z
updated_at: "2026-12-21T20:39:23.149Z"
priority: P1
tags:
  - improvement-review
  - history
  - telemetry
estimate_hours: 12

ac_altitude: task-local
feature_id: E5
done_forced: "false"
done_reason: unforced close
---

## 1661. Close source-specific history duration and model attribution telemetry gaps

### Background

Daily improvement review 2026-12-21 05:00 America/Los_Angeles; analysis window 2026-12-20 local day. Report docs/report/2026-12-20-history-anatomy.md; forensic artifact .spur/run/2ae01afa-6897-413e-845f-1a35532b3ac7-history-anatomy-current.json; review ir-d02fcae29e8856123a9f5cbf7, workflow run 6b912ec5-d123-46dd-bf2b-9a00791cb606. Baseline has three sources versus five, so daily comparisons are not comparable.

telemetry:tool-timings:unmeasured-durations → packages/domain/src/analytics/antigravity-etl.ts (#/totals, #/bySource, #/stepSupport): 3258/9476 tool calls lack duration, agy 1056, Claude 110, Codex 2079, DeepSeek 10, pi 3; 2527 assistant steps unmeasured. Agy-only backfill cannot address most of the gap. Zero totals on entirely unmeasured tool rows can mislead. coverage:by-model:unknown-model-rows → packages/domain/src/analytics/forensic-query.ts (#/byModel/unknown, #/bySource): 1857 unknown records, agy 1826; remaining 31 across DeepSeek 20, Claude 8, pi 3. Reasons for absence require source verification. Report also notes missing usage for agy/DeepSeek, tool result bytes, protocol events, truncated failure clusters, missing phase reconstruction and missing report executor/model provenance. These are evidence gaps, with legacy verifiedOutcome intentionally unavailable under ADR-140 and surface zero-use requiring a 30-day window.

**Refine corrections (2026-12-21)**

- Installed importer 0.9.7 is external and owns native timing extraction (dist/importer.js:93-116, :411-458; mappers.js:1483-1511), not Antigravity ETL alone. E21/1599/1600 already completed started_at import/repair; its explicit non-goal was duration semantics. Do not redo start-time work. Existing domain deriveMissingAssistantDurations (derived-assistant-duration.ts:38-58) only estimates assistant inter-record gaps up to ceiling, records duration_source='derived', and history-service.ts:829,850-856 applies after any non-dry import that added records; Dec 20 artifact shows derived durations on agy/pi/DeepSeek but none on Claude/Codex. Distinguish native from derived latency.
- JSON shows 3,258 unmeasured calls and 1,857 unknown model records; the retained byModel unknown bucket equals agy records plus 31 from other sources, but distribution by source needs a joint query, not subtraction of model totals assumed exclusive. Source capability and actual record reason cannot be inferred from unknown alone. StepSupport is raw watermarked assistant count (forensic-query.ts:1200), assistantDurationUnmeasured uses folded/non-poll counts (:185-187), so denominators differ (Claude 226 versus 112).
- render-forensics.ts:606 already renders all-unmeasured tool timing as n/a; remove the native renderer defect claim. Keep JSON numeric fields and support counts, and direct report interpretation to 1663. Existing history-cli-contracts.md documents source semantics; no source release or live repair authorized by refine. Shared forensic-query.ts work follows 1660's accounting contract; 1661 owns source/model support only, no duplicate count/loop work.

### Requirements

- [x] R1. Build a source capability matrix from pinned importer and redacted synthetic fixtures for agy, Claude, Codex, DeepSeek and pi, distinguishing native duration bounds/wall time, derived assistant gaps, start-only and unavailable duration; confirm supported model identity sources.
- [x] R2. Reuse supported importer timing attachment and existing derived-duration path; demonstrate correct correlated timing for cases that carry evidence, and record upstream fixes needed for uncovered sources. Leave absent/ambiguous data NULL; no unapproved importer release or live DB backfill.
- [x] R3. Expose per-source composition of unknown model records using the same selected, watermarked and deduplicated message rollup that produces byModel; clarify distinct raw stepSupport and folded assistant duration denominators and report support.
- [x] R4. Document remaining telemetry gaps and ownership with verified supported/unavailable/unknown status; hand diagnostic interpretation to 1663 and preserve ADR-140/30-day semantics. Do not implement unrelated protocol, phase or importer features.

### Acceptance Criteria

- [x] AC1 — Given synthetic records for five sources, when pinned importer and Spur assistant enrichment run, then supported native and derived cases are distinguished with start-only/unknown rows left unavailable; matrix cites tested decoder paths. (req: R1)
- [x] AC2 — Given matching call IDs and ambiguous/missing results, when timing enrichment runs twice on isolated DB, then trustworthy timing is preserved, no fabricated durations appear, and unsupported source cases have an upstream reproducer or documented limitation. (req: R2)
- [x] AC3 — Given unknown models, duplicates, poll rows and watermark truncation, when history-service builds artifact, then unknownModelRecordsBySource sums exactly to byModel.unknown.records, measured/unmeasured denominator meanings are explicit, and legacy artifacts remain readable. Replay accounts for all 1857 unknown records on the date if input unchanged. (req: R3)
- [x] AC4 — Given retained report gap evidence, when matrix is reviewed, then usage/result bytes/protocol/failure clusters/phases/invocation provenance each has evidence, an owner or documented limit; legacy verifiedOutcome and short-window zero-use are not treated as defects. (req: R4)
- [x] AC5 — Source timing and unknown model coverage remain honest (req: R1, R2, R3, R4)

Feature acceptance trace: E5 R9 — Source timing and unknown model coverage remain honest. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:23.319Z

- Closed: Use the stated bounded design and existing interfaces. Use proven source timing only; importer release and live repair need separate authorization. No automatic feature link.

### Design

**Import boundary.** `@gobing-ai/ts-llm-jsonl-importer` 0.9.7 (package.json catalog/bun.lock) owns native source decoding; E21 already fixed started_at fallback. Inspect importer tool-result timing correlation on stable call ID and registered source/session, native wall-time priority, and fallback bounds; no fabricated duration from issuing timestamp alone. For existing Spur-owned assistant path keep deriveMissingAssistantDurations and duration_source='derived' with ceiling and idempotent NULL guard. With synthetic source fixtures identify what 0.9.7 handles and what requires upstream change in ts-libs. Reuse packages/domain/tests/analytics/tool-identity-import.test.ts, antigravity-etl.test.ts, derived-assistant-duration.test.ts and packages/app/tests/services/history-service.test.ts. Where proven missing capability is external, record precise reproducer and proposed upstream tests/repair/version bump for operator authorization; do not locally fork vendor, add generic time inference or modify installed package. Any historical repair must follow history CLI backup/dry-run contract.

**Model support.** history-service.ts already has mRows from messageRollup grouped by source, model, day after watermark and request dedup. Fold rows with model='unknown' by source using counts in mRows, rather than a second raw DB query. Add optional `unknownModelRecordsBySource: Record<string,number>` to HistoryArtifact; sum must equal byModel.unknown.records. This accounts for composition, not unsupported claims of why a record lacks model; matrix documents reason only when fixture/source verifies. Preserve unknown fallback and existing source/session resolution. Expose this additive field and coverage denominator labels in render-forensics/history contract; the existing fmtToolDur already reports n/a from calls and durationUnmeasured. Test raw stepSupport vs folded duration denominators on duplicate/poll fixtures. No new public API/CLI commands, no change to message accounting owned by 1660. Sequence after 1660 if its shared query changes land first; no dependency on new output fields. 1663 owns prompt/report wording and capability-aware proposal generation.

### Plan

1. [x] [R1,R2] Verified pinned importer 0.9.7/E21 behavior with redacted synthetic fixtures for claude/pi/codex/agy/deepseek and Spur derived-assistant enrichment; recorded the tested decoder-path capability matrix and upstream-only gaps.
2. [x] [R2] Reused supported importer timing attachment (claude native duration, pi/omp wall time) and existing derived-assistant path; unmatched/missing timing stays NULL and repeated enrichment is idempotent; no importer fork/release or live backfill.
3. [x] [R3] Added `unknownModelRecordsBySource` folded from the same watermarked/deduped rollup with exact sum assertion, renderer table and explicit support denominator labels; Dec 20 replay accounts for 1857 unknown records (1826/8/20/3).
4. [x] [R4] Recorded the remaining telemetry gap audit and ownership in the history contract (handoff to 1663, ADR-140/30-day limits preserved); ran focused domain/app suites and `spur task gate 1661 light` PASS.

### Solution

| File | What / Why |
| --- | --- |
| `packages/domain/src/analytics/artifact.ts:251` | Additive `unknownModelRecordsBySource?: Record<string, number>` on `HistoryArtifact`; old artifacts remain readable. |
| `packages/app/src/services/history-service.ts:1034` | Folds `model='unknown'` rows from the same watermarked/deduplicated `messageRollup` by source and asserts the sum equals `byModel.unknown.records`. |
| `packages/app/src/services/history-service.ts:1161` | Serializes the additive composition into newly generated artifacts. |
| `packages/domain/src/analytics/render-forensics.ts:585` | Renders the Unknown model records by source table with explicit total/semantics note; stepSupport header/footnote distinguishes raw watermarked assistant counts from folded duration denominators. |
| `docs/design/history-cli-contracts.md:354` | Documents unknown model composition, the five-source timing capability matrix with tested 0.9.7 decoder paths, upstream-only gaps and the R4 remaining-gap audit/ownership (handoff to 1663). |
| `packages/domain/tests/analytics/source-timing-capability.test.ts:55` | AC1/AC2 capability matrix fixtures through pinned importer 0.9.7 + Spur assistant enrichment for claude/pi/codex/agy/deepseek: native vs derived vs start-only/unknown, unmatched results, twice-safe idempotence. |
| `packages/domain/tests/analytics/render-forensics.test.ts:165` | Renderer test for unknown-model composition table/total and the raw-vs-folded denominator labels. |
| `packages/app/tests/services/history-service.test.ts:723` | AC3 end-to-end artifact composition test: sum equals `byModel.unknown.records`, session-local model propagation, legacy absence compat. |

Read-only Dec 20 replay retained at `.spur/run/1661-dec20-unknown-models.json`: `{agy:1826, claude:8, deepseek:20, pi:3}` total 1857, matching `byModel.unknown.records`. No importer release, fork, or live DB backfill was performed; upstream-only tool timing for codex/agy/deepseek remains a separately scoped ts-libs change.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R2 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC2 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC5 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/analytics/source-timing-capability.test.ts tests/dao/artifact-dao.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | packages/domain/tests/analytics/source-timing-capability.test.ts:189 | Importer 0.9.7 leaves codex/agy/deepseek tool-call durations start-only/unavailable. | Request the separately scoped ts-libs timing mapper change and version bump before historical repair; Spur read-side stays honest meanwhile. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-21T20:38:37.205Z todo → wip (system)
- 2026-12-21T20:39:22.243Z wip → testing (system)
- 2026-12-21T20:39:23.145Z testing → done (system)

