---
schema_version: 1
name: Close source-specific history duration and model attribution telemetry gaps
status: todo
template: standard
created_at: 2026-12-21T19:43:14.446Z
updated_at: "2026-12-21T20:00:43.492Z"
priority: P1
tags:
  - improvement-review
  - history
  - telemetry
estimate_hours: 12

ac_altitude: task-local
feature_id: E5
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

- [ ] R1. Build a source capability matrix from pinned importer and redacted synthetic fixtures for agy, Claude, Codex, DeepSeek and pi, distinguishing native duration bounds/wall time, derived assistant gaps, start-only and unavailable duration; confirm supported model identity sources.
- [ ] R2. Reuse supported importer timing attachment and existing derived-duration path; demonstrate correct correlated timing for cases that carry evidence, and record upstream fixes needed for uncovered sources. Leave absent/ambiguous data NULL; no unapproved importer release or live DB backfill.
- [ ] R3. Expose per-source composition of unknown model records using the same selected, watermarked and deduplicated message rollup that produces byModel; clarify distinct raw stepSupport and folded assistant duration denominators and report support.
- [ ] R4. Document remaining telemetry gaps and ownership with verified supported/unavailable/unknown status; hand diagnostic interpretation to 1663 and preserve ADR-140/30-day semantics. Do not implement unrelated protocol, phase or importer features.

### Acceptance Criteria

- [ ] AC1 — Given synthetic records for five sources, when pinned importer and Spur assistant enrichment run, then supported native and derived cases are distinguished with start-only/unknown rows left unavailable; matrix cites tested decoder paths. (req: R1)
- [ ] AC2 — Given matching call IDs and ambiguous/missing results, when timing enrichment runs twice on isolated DB, then trustworthy timing is preserved, no fabricated durations appear, and unsupported source cases have an upstream reproducer or documented limitation. (req: R2)
- [ ] AC3 — Given unknown models, duplicates, poll rows and watermark truncation, when history-service builds artifact, then unknownModelRecordsBySource sums exactly to byModel.unknown.records, measured/unmeasured denominator meanings are explicit, and legacy artifacts remain readable. Replay accounts for all 1857 unknown records on the date if input unchanged. (req: R3)
- [ ] AC4 — Given retained report gap evidence, when matrix is reviewed, then usage/result bytes/protocol/failure clusters/phases/invocation provenance each has evidence, an owner or documented limit; legacy verifiedOutcome and short-window zero-use are not treated as defects. (req: R4)
- [ ] AC5 — Source timing and unknown model coverage remain honest (req: R1, R2, R3, R4)

Feature acceptance trace: E5 R9 — Source timing and unknown model coverage remain honest. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:23.319Z

- Closed: Use the stated bounded design and existing interfaces. Use proven source timing only; importer release and live repair need separate authorization. No automatic feature link.

### Design

**Import boundary.** `@gobing-ai/ts-llm-jsonl-importer` 0.9.7 (package.json catalog/bun.lock) owns native source decoding; E21 already fixed started_at fallback. Inspect importer tool-result timing correlation on stable call ID and registered source/session, native wall-time priority, and fallback bounds; no fabricated duration from issuing timestamp alone. For existing Spur-owned assistant path keep deriveMissingAssistantDurations and duration_source='derived' with ceiling and idempotent NULL guard. With synthetic source fixtures identify what 0.9.7 handles and what requires upstream change in ts-libs. Reuse packages/domain/tests/analytics/tool-identity-import.test.ts, antigravity-etl.test.ts, derived-assistant-duration.test.ts and packages/app/tests/services/history-service.test.ts. Where proven missing capability is external, record precise reproducer and proposed upstream tests/repair/version bump for operator authorization; do not locally fork vendor, add generic time inference or modify installed package. Any historical repair must follow history CLI backup/dry-run contract.

**Model support.** history-service.ts already has mRows from messageRollup grouped by source, model, day after watermark and request dedup. Fold rows with model='unknown' by source using counts in mRows, rather than a second raw DB query. Add optional `unknownModelRecordsBySource: Record<string,number>` to HistoryArtifact; sum must equal byModel.unknown.records. This accounts for composition, not unsupported claims of why a record lacks model; matrix documents reason only when fixture/source verifies. Preserve unknown fallback and existing source/session resolution. Expose this additive field and coverage denominator labels in render-forensics/history contract; the existing fmtToolDur already reports n/a from calls and durationUnmeasured. Test raw stepSupport vs folded duration denominators on duplicate/poll fixtures. No new public API/CLI commands, no change to message accounting owned by 1660. Sequence after 1660 if its shared query changes land first; no dependency on new output fields. 1663 owns prompt/report wording and capability-aware proposal generation.

### Plan

1. [R1,R2] Verify importer 0.9.7/E21 behavior and native/derived/missing cases using redacted fixtures before coding. Record source-local provenance. Add focused fixture regression to importer-facing tests and identify upstream-only changes.
2. [R2] Implement any supported bounded Spur-owned enrichment; otherwise document upstream precise repro, recommended tests and gated release/repair. Use isolated DB; no live reimport.
3. [R3] Add history-service.test.ts and render-forensics.test.ts fixture for per-source unknown rollup and raw/folded support denominators; implement additive field and current doc contract. Coordinate with 1660 and 1663.
4. [R4] Audit other gap dimensions against artifact and existing owners, record capability matrix and handoff. Run focused domain/app suites and task-local gate; retain exact-window safe replay or documented input gap.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
