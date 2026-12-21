---
schema_version: 1
name: Correct history time attribution, null-argument loop detection and message count semantics
status: todo
template: standard
created_at: 2026-12-21T19:43:14.446Z
updated_at: "2026-12-21T20:00:40.046Z"
priority: P1
tags:
  - improvement-review
  - history
  - analytics
estimate_hours: 12

ac_altitude: task-local
feature_id: E5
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

- [ ] R1. Preserve cumulative llmMs/toolMs, null semantics, idle/unattributed remainder and spanMs while accounting explicitly for measured duration in excluded spans and valid-span measured-duration excess. Expose the identity component sum = span + excluded measured + valid-span excess in newly generated artifacts.
- [ ] R2. Make rendered wall-span vs measured-workload shares truthful and non-overclaiming. Keep legacy Bottleneck.share semantics for old JSON consumers; provide additive normalized accounted-duration share for new artifacts and renderer. No exact physical overlap attribution without interval evidence.
- [ ] R3. Suppress null-sentinel absent argument loops in both general and scoped loops queries, preserving valid argument identities. Confirm upstream importer reproducer and document the upstream fix and safe idempotent repair path for historical stored rows; do not require a destructive reimport or dependency release to fix Spur's read-side defect.
- [ ] R4. Reconcile raw import coverage vs watermarked/deduplicated analytics counts, explicitly accounting for both excluded classes. Preserve existing count semantics and avoid changing import totals; expose reconciling counts through existing artifact/renderer with additive compatibility.

### Acceptance Criteria

- [ ] AC1 — Given fully timed, partially timed, overlapping/excess and invalid-span fixtures, when derived computation runs, then all legacy measurements remain, residual fields are correct, and sum identity holds even for all-excluded and null-duration sessions. (req: R1)
- [ ] AC2 — Given old and new artifacts, when render-forensics and digest tests run, then accounted shares sum to 1 when nonempty, wall span is separately labeled, legacy JSON share remains compatible, and no exclusive elapsed-time claim is made from aggregate work. (req: R2)
- [ ] AC3 — Given importer-generated absent-argument digests, empty and real args in general and session-scoped loop paths, when loops runs, then only genuine same-args repeats survive; Dec 20 replay has zero absent-sentinel loops and upstream repro proves the mapper source. (req: R3)
- [ ] AC4 — Given a fixture with one watermark-excluded row and one streamed duplicate, and Dec 20 exact window, when analyze produces coverage and analytics counts, then raw = watermarkExcluded + requestDedupExcluded + folded for every source; replay accounts for agy 13 and Claude 114 and totals 36377/36250. (req: R4)
- [ ] AC5 — Forensic time loop and count metrics reconcile without losing measured evidence (req: R1, R2, R3, R4)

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

1. [R1,R2] Add regression cases in packages/domain/tests/analytics/{derived,render-forensics,artifact-digest}.test.ts first; implement additive accounting and renderer/documentation.
2. [R3] Reproduce argsDigest(null/undefined) with pinned importer; add fixture to forensic-query.test.ts for both loop branches, including empty object, valid args and sentinel. Apply shared predicate, verify detail paths and record upstream repair recommendation with no live writes.
3. [R4] Extend forensic-query.test.ts and packages/app/tests/services/history-service.test.ts (existing watermark fixture at :581-602); implement per-source accounting on same watermark snapshot and update history artifact/report. Verify old JSON and bounded query plan.
4. [R1-R4] Test workspace suites, run exact Dec 20 selector using source-local CLI/safe read snapshot and retain before/after artifact and per-source accounting; run task-local Spur gate. Do not run concurrent writer on the shared tree.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
