---
schema_version: 1
name: "Wave 3: Add multi-producer verifier-grounded signal funnel and SQL failure-clustering fold"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.529Z
updated_at: "2026-12-18T22:49:08.903Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - analytics
  - signals
  - wave-3

dependencies: ["1621"]
estimate_hours: 8
---

## 1622. Wave 3: Add multi-producer verifier-grounded signal funnel and SQL failure-clustering fold

### Background

Historical 2026-12-18 operator observation was 36 of 40 proposals concentrated in telemetry plumbing. Current CLI confirms 40 queued, but the historic category split and particular failing-rule examples have not been independently reproduced; the gap is architectural: daily history-anatomy consumes session analytics and a history-only sidecar, whereas projects signals aggregates rule and decision faults independently. Depends on 1621's idempotent SIM ingestion/feedback seam; covers I628 R6/R7/R10.

**Refine corrections (2026-12-18)**
- R1/R2 valid: actual history artifact owner is HistoryArtifact in packages/domain/src/analytics/artifact.ts:221 and HistoryService.analyze at history-service.ts:948/1067; existing protocolUsage.failureClusters is a distinct nested protocol metric, not the requested engineering fold. Use real tables/columns: task_run_links has wbs/run_id/kind and no status, join runs; action_runs has run_id/node/kind/ok/status/result_json and ISO completed_at; rule_eval_runs has rule_id/status/error/started_at and native rule run_id, not a workflow run; history_tool_call status/error_text and message_hash join history_message.ts, exact history_run_session mapping only when available. Never fabricate workflow run IDs from tool calls or rule run IDs.
- R3 valid: additive HistoryArtifact v1 top-level failureClusters; existing artifact digest already treats failureClusters as a set (artifact-digest.ts:75), extend regression for stable ordering/identity, preserve old-artifact compatibility.
- R4 valid: projects signals (apps/cli/src/commands/projects.ts:837-864) is cross-project by default; toUpstreamProposals (cross-project-aggregator.ts:620ff) excludes local-only signals. Reuse observation/catalog/redaction logic with explicit one local project and bounded window, not upstream converter or global registry scan. Source vocabulary already supports rule-trace/decision-reliability. ImprovementReviewService.readSidecar at 1125-1143 requires all rows match report source; ingestion alone will not put signals into review. Preserve primary source guard and use separately validated frozen local signal candidates at prepare/reconcile.
- Wave 4 needs trustworthy replay evidence, but typed sidecar evidenceRef is a string and actionSchema discards expectedDelta. Supply canonical failure cluster key + typed refs in the artifact and allow the receipt to carry optional verified replay references and expectedDelta (bound into the fingerprint of new actions while preserving the existing actionKey formula and old receipts). Wave 4 only renders handoff, does not re-own clustering. No WIP overlap at audit. No production DB writes during refinement.

### Requirements

- [ ] R1. Add a deterministic bounded engineering failure fold over task-run links + runs, action runs, rule evaluations and tool calls for a finite [since,until] daily selector; dedupe events and group recurring failures by stable redacted signature, owner surface and tool/stage.
- [ ] R2. Emit up to three actual failing and contrastive passing workflow run IDs when exact association exists, plus typed native rule/tool evidence refs where not; bounded top clusters and explicit truncation/optional-source status. Empty/missing source tables degrade to [] when no other producer has failures.
- [ ] R3. Surface optional additive failureClusters on HistoryArtifact v1 and current/baseline history-anatomy JSON; make enrich cite canonical cluster keys and durable artifact evidence refs. Prepare validates matching evidence before recording optional failing run IDs and expectedDelta in new receipt actions for Wave 4.
- [ ] R4. Before daily host review, curate eligible local rule-error and decision-unreliable signals using the existing aggregate/catalog logic and ingest via EvolutionService with source rule-trace/decision-reliability. Only accepted, non-suppressed proposals with resolved local target paths appear alongside history candidates in the same review receipt; reconcile preserves frozen curated inputs and source/approval guards.

### Acceptance Criteria

- [ ] AC1 — Multi-producer signal funnel feeds projects signals into daily improvement review (req: R4)
- [ ] AC2 — Deterministic SQL failure-clustering fold surfaces recurring engineering failures with contrastive run refs (req: R1, R2, R3)
- [ ] AC3 — SIM writeback and failure clustering degrade safely when optional tables or matches are absent (req: R2, R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-18T22:46:51.066Z

- Closed: use distinct engineering cluster type and exact native ID semantics; omit fold on unsupported narrowed selectors; report cap/truncation explicitly.
- Closed: curation is a separate local-only frozen producer, not a cross-project-only ingest and not mixed unverified primary sidecar. Host approval/claim remains required. Wave 4 receives verified optional replay metadata.

### Design

**Bounded SQL contract.** packages/domain/src/analytics/failure-clusters.ts exports collectFailureClusters(db, selector, options) returning {failureClusters, warnings}. Add type EngineeringFailureCluster with key, errorSignature (bounded redacted normalized failure label/hash), ownerSurface, toolOrStage, count, failingRunIds[], passingRunIds[], failureRefs[], passingRefs[], firstSeen/lastSeen, truncated. Typed refs {kind: workflow-run|rule-run|tool-call, id}; do not present rule ID or unlinked session as workflow run. Require finite valid [since,until] <= 31 days; normal daily history-anatomy current/baseline bounds eligible; for narrowed session/source/model/tool/skill/run/task selectors omit top-level fold with explicit warning (until all planes can honor filter) rather than silently widen. Normalize ISO timestamps vs integer run.completed_at epoch milliseconds at boundary. Use index-backed, parameterized per-producer queries; cap each producer at 10,000 rows + 1 to signal truncation, top 20 clusters, min 2 distinct failure events, top 3 unique refs each, stable order count DESC then key ASC. Deterministic earliest/latest ordering with tie ID. Never scan raw full transcripts, interpolate identifiers or persist unredacted args/results; use existing redactAndBound for excerpts before artifact serialization, safe stable labels/hashes of normalized error category (first line bounded, collapse volatile ids/numeric strings). No secrets in raw evidence.

Producers: (1) runs completed_at in ms and terminal failed/done joined task_run_links by run_id; distinct run_id per workflow + link kind, owner workflow_name (WBS context only, no double-count on multiple links). (2) action_runs join runs via indexed run_id, completed_at in window, terminal ok=0/ok=1 or failed/completed status consistent with persisted workflow action trace; group owner workflow_name, stage node/kind, use capped error from result_json only if valid and narrowly selected (else stable failed status); never include pending/blocked/unknown as successful. (3) rule_eval_runs join rule_runs started_at window, use row completed_at/started_at ISO (failed vs passed per actual rule status), stable rule_id/evaluator + bounded error or failure label; native run_id is rule run, include separate typed ref. (4) filtered history_message.ts window using existing message-where/forensic query index seam, join history_tool_call(message_hash), status error vs ok and coalesce effective_tool_name except unknown to tool_name; exact history_run_session source/session mapping only when unambiguous, otherwise typed record_hash. Deduplicate by native row ID before folding; separate source planes are different observations (never count a join twice). Contrast from same producer and owner/stage/tool within window, not unrelated passes or negative-only absence. Per-source missing table/old optional column -> typed warning and continue other sources; unexpected SQL error reported, never turn capped/missing data into exact zero claim. Verify query plans against indexed time + join paths and add only measured necessary additive indexes using migration parity.

Wire collectFailureClusters into HistoryService.analyze before artifact assembly (history-service.ts:948,1067); HistoryArtifact v1 optional top-level field, export type via analytics index, preserve old artifacts and nested protocolUsage.failureClusters. Stable keys use category workflow/rule/telemetry from history report closed vocabulary + normalized signature, derive from same producer/owner/stage. Keep deterministic field ordering and artifact digest set handling; update cache/report-contract/operations so enrich prioritizes engineering evidence, emits canonical key and evidenceRef ".spur/run/<runId>-history-anatomy-current.json#failureClusters/<clusterKey>" when actual cluster drives sidecar. In prepare validate the local artifact path and matching typed cluster against report/run provenance (no arbitrary file traversal); freeze optional expectedDelta and failingRunIds in actionSchema from actual proposal/cluster; no guessed run IDs from prose. Keep the existing actionKey formula to dedupe across prepare/reconcile and upgrades. Existing actions without new data keep legacy fingerprint and are not silently enriched; for new actions include immutable replay metadata/evidence digest in the fingerprint (seal/approval/freshness all agree). No new executable binding here; Wave 4 consumes this metadata.

**Local curation.** Extract the rule/decision observation portion of aggregateCrossProjectSignals (cross-project-aggregator.ts:459-529) into a shared project-scoped collector over the injected DB adapter, catalog root and explicit since/until window. Existing projects signals delegates per-project collection and keeps its global/default rolling behavior; the daily caller supplies only the current workflow DB from options.evolution.getDb and workdir catalog root, does not open a second default .spur/spur.db or close the shared handle, and never reads the global registry or remote projects. Filter rule_runs/evals and decision logs before grouping; preserve MIN_DECISION_SAMPLE and reliability threshold. Do not use toUpstreamProposals (requires crossProject). Pure local converter selects only rule-error and decision-unreliable with concrete safe repo-relative resolved artifact path; map targetSurface rule/decision and source rule-trace/decision-reliability, key signal.signatureKey, tier 2 for operator review (no automatic effect), hypothesis describes observed failures, expectedDelta numeric negative failure count intent (not measured), evidenceRef run-scoped redacted signal JSON saved before ingestion. Filter missing/unsafe paths and invalid proposals with diagnostics; call 1621's lazy EvolutionService.ingestProposals; accept inserted/updated rows only, omit suppressed and record counts. No external access or new public CLI.

**Receipt integration.** ImprovementReviewActionRunner prepare for source history-anatomy with completed daily date invokes local curation using lazy deps once on initial prepare (not every reconcile); retain immutable source snapshot in the review receipt (run-scoped redacted JSON plus digest); optional additional validated proposal items supplied separately to ImprovementReviewService.prepare. Primary report sidecar still requires source matching history-anatomy; curated items must validate against schema and exact allowed sources. Merge by exact findingKey/targetPath, prefer primary explicit item if collision, don't bypass source checks. Persist optional proposalSource, expectedDelta, verified failingRunIds and evidence digest on actions; carry curated entries unchanged across host triage/reconcile (host-generated primary sidecar cannot create foreign-source items or silently drop curated actions). Reuse existing action scope/target hash/approval/claim/freshness; normal ingest gap remains needs-triage, curated-only data does not authorize action if primary evidence invalid. Missing DB, no eligible signals, suppressed items -> no extra actions with diagnostics, primary review unchanged. Existing I624 global CLI output preserved; no action auto-approval.

**Tests.** packages/domain/tests/analytics/failure-clusters.test.ts in-memory actual schema, time bounds, cross-plane typing, cap/truncation, deterministic contrast/dedupe, empty/missing tables; HistoryService analyze artifact/selector/digest tests (packages/app/tests/services/history-service.test.ts and analytics artifact tests). packages/app/tests/evolution/cross-project-aggregator.test.ts + branches and improvement-review.test.ts/actions/improvement-review.test.ts exercise exact local scope, date bounds, unsafe path, source validation, suppressed/merged/reconcile, zero data and no effects until approval. Real CLI source-local read-only bounded window against actual DB with time budget <=30s (capture row caps/elapsed, query plans; diagnose if missed, no unbounded retries). Update history-anatomy report contract, closed-loop design and owning history analytics/review docs. Wave 2's ingestion/writeback remains its owner; Wave 4 owns starter rendering.

### Plan

1. Verify 1621 seams/clean implementation tree and real schema/version; write failing bounded SQL fixture tests for all four producers, time units, contrast typed refs, dedupe, cap, ordering and missing source. Verify existing history artifact schema and digest fixtures.
2. Implement domain fold and HistoryService/HistoryArtifact integration, bounded selector fallback and report evidence/ref contract; test actual CLI artifact on seeded data and read-only real daily window (30s budget, record query plans).
3. Write failing local curation/receipt tests including exact bounds, source types, safe resolved paths, suppression/replay and reconcile with foreign primary source; implement local aggregator sharing and conversion, ingest accepted rows and frozen receipt integration (R4). Bind verified optional evidence metadata for 1623.
4. Update owning docs, run focused domain/app/CLI/contract tests, workflow validate/composition, lint/typecheck, bundle/link and spur-check; record fixture and real-window timing results. No live approvals or auto-application.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
