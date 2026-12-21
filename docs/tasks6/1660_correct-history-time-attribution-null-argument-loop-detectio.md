---
schema_version: 1
name: Correct history time attribution, null-argument loop detection and message count semantics
status: done
template: standard
created_at: 2026-12-21T19:43:14.446Z
updated_at: "2026-12-21T20:33:39.321Z"
priority: P1
tags:
  - improvement-review
  - history
  - analytics
estimate_hours: 12

ac_altitude: task-local
feature_id: E5
done_forced: "false"
done_reason: unforced close
---

## 1660. Correct history time attribution, null-argument loop detection and message count semantics

### Background

Daily improvement review 2026-12-21 05:00 America/Los_Angeles; analysis window 2026-12-20 local day. Report docs/report/2026-12-20-history-anatomy.md; forensic artifact .spur/run/2ae01afa-6897-413e-845f-1a35532b3ac7-history-anatomy-current.json; review ir-d02fcae29e8856123a9f5cbf7, workflow run 6b912ec5-d123-46dd-bf2b-9a00791cb606. Baseline has three sources versus five, so daily comparisons are not comparable.

reliability:derived-time:baseline-components-exceed-span → packages/domain/src/analytics/derived.ts (#/derived/timeDecomposition, #/derived/bottlenecks): llm=137055150, tool=32273472, idle=181044869, unattributed=133335315 ms sum 483708806 vs span 399844154 (excess 83864652 ms; 23 excluded sessions). Code deliberately preserves measured durations from excluded spans, and overlapping durations can exceed span. The report hypothesis blaming unattributed time alone is insufficient. Prior Dec 18, 19 reports repeat the finding.

repetition:history-loops:null-args-digest → packages/domain/src/analytics/antigravity-etl.ts and packages/domain/src/analytics/forensic-query.ts (#/loops): 34 agy loop rows, 1054 reported repeats share SHA256("null") 74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b. digestArgs already rejects null; repairEmptyArgDigests repairs empty strings only. Existing persisted rows and the actual ingestion path must be addressed.

reliability:history-import:message-plane-disagrees → packages/domain/src/analytics/forensic-query.ts (#/coverage, #/totals, #/bySource): 36377 stored coverage messages vs 36250 aggregated messages, difference 127 (agy 13, Claude 114). sourceSummary counts stored rows, MESSAGE_DEDUP collapses request IDs; determine exact causes rather than changing counts to match blindly.

**Refine corrections (2026-12-21)**

- Direct closed-day SQLite reconciliation reproduced 36,377 raw and 36,250 folded messages. Request de-dup alone explains 114 Claude rows; `sessionWatermarks` (watermark.ts:100-162) excludes 13 agy trailing partial-turn rows. Exact raw / watermark-excluded / post-watermark request-dedup / folded counts: agy 1839/13/0/1826; Claude 660/0/114/546; Codex 16158/0/0/16158; DeepSeek 110/0/0/110; pi 17610/0/0/17610. Correct the original one-cause hypothesis; preserve both filters.
- Installed importer 0.9.7 dist/mappers.js:940 and :1847 is the actual absent-argument producer. A direct synthetic Bun call to argsDigest(null) and argsDigest(undefined) returns the identical 74234e98... hash; argsDigest({}) is distinct. Local antigravity-etl.ts:84 rejects null, :223 fixes only empty string, and no current app/CLI caller invokes repairEmptyArgDigests. Fix read-side loop interpretation locally now; importer root normalization belongs to ts-libs and requires separately scoped release/version authorization. Do not claim the local unused repair function fixes ingestion.
- derived.ts:341-359 deliberately preserves measured work on invalid spans and computes nonnegative per-session remainder; the excess may come from measured durations outside/overlapping the span, not proven physical overlap. Current sums are confirmed in the retained artifact. render-forensics.ts:130-146 calls all rows share of wall, even when nonexclusive; retain legacy workload data and label its semantics. Raw duration fields cannot establish a disjoint interval partition. The related telemetry task 1661 owns source timing, 1662 owns ranked step identity, 1663 owns report interpretation. Existing concurrent source edits do not touch these files.

### Requirements

- [x] R1. Preserve cumulative llmMs/toolMs, null semantics, idle/unattributed remainder and spanMs while accounting explicitly for measured duration in excluded spans and valid-span measured-duration excess. Expose the identity component sum = span + excluded measured + valid-span excess in newly generated artifacts.
- [x] R2. Make rendered wall-span vs measured-workload shares truthful and non-overclaiming. Keep legacy Bottleneck.share semantics for old JSON consumers; provide additive normalized accounted-duration share for new artifacts and renderer. No exact physical overlap attribution without interval evidence.
- [x] R3. Suppress null-sentinel absent argument loops in both general and scoped loops queries, preserving valid argument identities. Confirm upstream importer reproducer and document the upstream fix and safe idempotent repair path for historical stored rows; do not require a destructive reimport or dependency release to fix Spur's read-side defect.
- [x] R4. Reconcile raw import coverage vs watermarked/deduplicated analytics counts, explicitly accounting for both excluded classes. Preserve existing count semantics and avoid changing import totals; expose reconciling counts through existing artifact/renderer with additive compatibility.

### Acceptance Criteria

- [x] AC1 — Given fully timed, partially timed, overlapping/excess and invalid-span fixtures, when derived computation runs, then all legacy measurements remain, residual fields are correct, and sum identity holds even for all-excluded and null-duration sessions. (req: R1)
- [x] AC2 — Given old and new artifacts, when render-forensics and digest tests run, then accounted shares sum to 1 when nonempty, wall span is separately labeled, legacy JSON share remains compatible, and no exclusive elapsed-time claim is made from aggregate work. (req: R2)
- [x] AC3 — Given importer-generated absent-argument digests, empty and real args in general and session-scoped loop paths, when loops runs, then only genuine same-args repeats survive; Dec 20 replay has zero absent-sentinel loops and upstream repro proves the mapper source. (req: R3)
- [x] AC4 — Given a fixture with one watermark-excluded row and one streamed duplicate, and Dec 20 exact window, when analyze produces coverage and analytics counts, then raw = watermarkExcluded + requestDedupExcluded + folded for every source; replay accounts for agy 13 and Claude 114 and totals 36377/36250. (req: R4)
- [x] AC5 — Forensic time loop and count metrics reconcile without losing measured evidence (req: R1, R2, R3, R4)

Feature acceptance trace: E5 R8 — Forensic time loop and count metrics reconcile without losing measured evidence. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:13.934Z

- Closed: Use the stated bounded design and existing interfaces. Preserve measured workload, legacy share and count semantics; add explicit accounting. No automatic feature link.

### Design

**Time accounting.** At packages/domain/src/analytics/derived.ts:315-384, retain existing TimeDecomposition fields. Add optional `excludedMeasuredMs` and `validSpanExcessMs` to TimeDecomposition for new artifacts, initialize zero and accumulate per session: measured = (llm ?? 0)+(tool ?? 0); invalid/non-positive span contributes measured to excludedMeasuredMs and no remainder; valid span contributes max(0, measured-span) to validSpanExcessMs and max(0, span-measured) to existing idle/unattributed as today. Identity: (llm??0)+(tool??0)+idle+unattributed = span+excludedMeasuredMs+validSpanExcessMs. These are accounting residuals (overlap, clipped boundary, or imperfect measurements are hypotheses). Add optional `accountedShare` to Bottleneck, ms divided by sum of component durations (0 when denominator zero); preserve historical `share` (clamped span ratio) for existing JSON consumers. Use `accountedShare` and explicit denominator label in render-forensics.ts for new artifacts; old artifacts identify the legacy ratio as nonexclusive when components exceed span. Never clamp raw durations, claim inferred overlap as physical time, or invent interval allocations. Update docs/design/history-cli-contracts.md § derived variables and digest compatibility tests; no new public command.

**Loops.** In forensic-query.ts:747-809 reuse one fixed missing-identity predicate for both branches, excluding null, empty, and SHA256("null") when no real payload is present (`args_raw IS NULL` or serialized `null`); preserve actual `{}` arguments. Confirm behavior with both sessionScope and selector/watermark variants and detailed loop callers. Do not mutate the real DB from analytics. Keep upstream `@gobing-ai/ts-llm-jsonl-importer` 0.9.7 reproduction and a scoped repair/release recommendation; if authorized later, fix null/undefined before hashing in upstream mapper and migrate only absent-payload rows idempotently. No local fork or importer replacement.

**Counts.** Keep `sourceSummary` raw and `messageRollup` dedup/watermark logic. In history-service.ts:954-1037 reuse materialized watermark exclusion during a grouped count query in forensic-query.ts. Assign exclusion classes in precedence: outside complete-turn watermark first, discarded request ID second, retained last. Add optional `messageAccounting` to HistoryArtifact as per-source raw, watermarkExcluded, requestDedupExcluded, folded counts (names frozen); assert identity including source and table totals. Compute same selector and watermark snapshot, no separate global scan or full corpus memory load. Render coverage/forensic summary labels, keep old artifacts readable, update doc owner. 1661 consumes the unchanged count semantics; 1663 updates diagnostic contract. Avoid changing watermark policy, duplicate key scope or API version.

### Plan

1. [x] [R1,R2] Added regression cases in derived/render-forensics/artifact-digest suites, implemented additive time accounting residuals + accounted shares and updated the renderer/doc.
2. [x] [R3] Fixed the shared absent-argument missing-identity predicate in both loop branches with sentinel/`{}`/valid fixtures; recorded the upstream importer 0.9.7 mapper repro and safe idempotent repair path in the design doc without a forked importer.
3. [x] [R4] Implemented `messageAccounting` grouped query on the same selector/watermark snapshot, asserted per-source and table-total identity, rendered reconciliation table and verified Dec 20 exact window read-only (agy 13, Claude 114, 36377/36250).
4. [x] [R1-R4] Ran domain/app targeted suites, `spur task gate 1660 light` PASS, and retained `.spur/run/1660-dec20-accounting.json`; no concurrent writer ran on the shared tree.

### Solution

| File | What / Why |
| --- | --- |
| `packages/domain/src/analytics/derived.ts:55` | Additive `excludedMeasuredMs`/`validSpanExcessMs` on `TimeDecomposition` and `accountedShare` on `Bottleneck`; decomposition preserves measured durations on invalid spans and records valid-span excess without clamping legacy measurements. |
| `packages/domain/src/analytics/render-forensics.ts:124` | New artifacts render accounted-work shares with wall span labeled separately; legacy artifacts label the wall ratio nonexclusive and call out components exceeding the span. |
| `packages/domain/src/analytics/render-forensics.ts:416` | Bottleneck table uses `accountedShare` for new artifacts, keeps legacy `share` label/behavior for old ones. |
| `packages/domain/src/analytics/render-forensics.ts:580` | Renderer adds per-source/total Message accounting table (`raw / watermark excluded / request-dedup excluded / folded`) with explicit identity note. |
| `packages/domain/src/analytics/artifact.ts:222` | `MessageAccountingEntry` type and optional `HistoryArtifact.messageAccounting` (additive, old artifacts readable). |
| `packages/domain/src/analytics/artifact-digest.ts:55` | Classifies `messageAccounting` as a digest-stable set array. |
| `packages/domain/src/analytics/forensic-query.ts:748` | Shared missing-identity predicate for both loop branches: excludes null/empty digests and `SHA256("null")` sentinel when `args_raw` is absent/serialized null; preserves real `{}` payloads. |
| `packages/domain/src/analytics/forensic-query.ts:924` | `messageAccounting` grouped query over the same selector + watermark snapshot, precedence watermark-first then request-dedup then folded. |
| `packages/domain/src/analytics/index.ts:126` | Exports the new types/function/constant through the analytics facade. |
| `packages/app/src/services/history-service.ts:998` | Analyze runs `messageAccounting` inside the existing watermark-materialized batch and asserts per-source and table-total identity before persisting. |
| `docs/design/history-cli-contracts.md:321` | Documents time accounting residuals, absent-argument sentinel/upstream mapper repro and safe repair path (no importer fork), and message accounting identity. |
| `packages/domain/tests/analytics/derived.test.ts:499` | AC1 regression fixture: fully timed, partially timed, excess, invalid-span, all-excluded and null-duration sessions satisfy the identity with legacy measurements intact. |
| `packages/domain/tests/analytics/render-forensics.test.ts:126` | AC2 new/legacy rendering assertions (accounted shares sum to 1, wall span separate, legacy nonexclusive, no physical-overlap claim). |
| `packages/domain/tests/analytics/forensic-query.test.ts:539` | AC3 regression: null/empty/sentinel digests excluded in general and session-scoped loop branches; real payload and `{}` survive. |
| `packages/domain/tests/analytics/forensic-query.test.ts:601` | AC4 request-dedup accounting reconciliation against `messageRollup`. |
| `packages/app/tests/services/history-service.test.ts:652` | AC4 end-to-end watermark-excluded + streamed duplicate reconciliation per source and table total (raw preserved). |

Read-only Dec 20 exact-window replay retained at `.spur/run/1660-dec20-accounting.json`: agy 1839/13/0/1826, Claude 660/0/114/546, Codex 16158/0/0/16158, DeepSeek 110/0/0/110, pi 17610/0/0/17610; totals 36377/13/114/36250. Upstream importer 0.9.7 `dist/mappers.js` remains the absent-argument producer; the local ETL already rejects null/undefined and the doc records the upstream normalization + idempotent historical `args_digest = NULL` repair path without requiring a release or reimport.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R2 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R3 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| R4 | MET | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC2 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC3 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |
| AC5 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/analytics/artifact-digest.test.ts tests/analytics/artifact.test.ts tests/analytics/derived-assistant-duration.test.ts tests/analytics/derived.test.ts tests/analytics/forensic-query-history.test.ts tests/analytics/forensic-query.test.ts tests/analytics/render-forensics.test.ts tests/dao/artifact-dao.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-service.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | packages/domain/src/analytics/forensic-query.ts:756 | Upstream importer 0.9.7 still produces `SHA256("null")`; Spur's read-side predicate handles it now. | Schedule the upstream mapper normalization and idempotent historical digest repair in ts-libs under separately scoped release authorization. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-21T20:32:50.085Z todo → wip (system)
- 2026-12-21T20:33:38.226Z wip → testing (system)
- 2026-12-21T20:33:39.316Z testing → done (system)

