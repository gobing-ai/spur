---
schema_version: 1
name: "Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.530Z
updated_at: "2026-12-18T22:48:06.819Z"
feature_id: I628
priority: P2
tags:
  - self-improvement
  - measured-improvement
  - wave-4

dependencies: ["1622"]
estimate_hours: 4
---

## 1623. Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks

### Background

The explicit measured-improvement engine and stratified pipeline fixtures already exist (I63/I64/I621). ImprovementReviewService.fileTask creates one meta intake for approved uncovered task-route actions using task create --requirements and --plan, but the plan is currently a generic single investigation bullet (improvement-review.ts:499-568). Wave 3 supplies verified optional failing run IDs and expectedDelta on sealed receipt actions; Wave 4 makes those actionable without executing an experiment. Covers I628 R8.

**Refine corrections (2026-12-18)**
- Valid gap: fileTask links matching existing open tasks, creates only uncovered approved task-route actions, persists intent before CLI write and records taskWbs after. Attach starter via existing --plan in that same create; no direct task-file writes or extra corpus mutation, no alteration to existing linked tasks.
- Actual MeasuredImprovementContract (contract.ts:64-86,354ff) uses targetPaths, inputPaths, evaluatorPaths, evaluator, metric(direction), minGain and bounded numeric budget fields; tuningCases/finalCases are profile bindings, not top-level contract fields. No standalone runtime schema named measured-improvement.yaml; workflow is orchestration, normalizer is authority. A skeleton lacking an evaluator cannot be executable. Use explicitly incomplete typed starter with operator-bound fields and validate complete future inputs using existing normalizer at explicit invocation; never invent an evaluator or fixture case.
- Manifest at config/templates/pipeline-eval/manifest.json marks holdout entries; names map to actual .md fixtures. A failing run ID is evidence/seed for a tuning case, not a valid replay input file, and generic holdout fixtures need operator suitability confirmation. Preserve split and protect holdout from tuning.
- The current strict action schema has targetSurface/autonomyTier/hypothesis/evidenceRef but no expectedDelta or failingRunIds (Wave 3 owns optional backward-compatible sealed metadata). Consume only verified supplied refs, no guessed IDs from prose. Tier means exactly autonomyTier 2 and targetSurface skill/rule/workflow. Mixed or absent numeric expectedDelta leaves metric direction unbound; workflow-eval-receipt profile specifically measures minimizing workflow_fixture_wall_ms, not any inferred domain metric. All other task handoffs unchanged.
- No WIP overlap; depends on 1622 receipt/evidence contract and 1621's terminal effect writeback. No implementation or task creation requested by this refine.

### Requirements

- [ ] R1. Each newly filed intake containing approved uncovered task-route autonomyTier=2 skill/rule/workflow actions carries a structured Measured Improvement Contract (Starter) block within the existing Plan, one entry per qualifying action; ordinary code-only or other tiers omit it. Existing linked tasks stay untouched.
- [ ] R2. Starter contains sealed review/action identity, target path, stable finding key, expectedDelta, evidenceRef and verified failing run IDs as tuning seeds (explicitly unbound if missing), and only manifest holdout fixture references as candidate final cases. Infer direction only for an unambiguous nonzero numeric intended metric; document missing/ambiguous bindings.
- [ ] R3. Validate starter shape and safe relative paths, distinguish non-executable starter from fully normalized MeasuredImprovementContract, list operator-bound evaluator/profile case/budget fields, preserve tuning/holdout separation and use existing normalizer for completed inputs at explicit /sp:dev-improve invocation. No implicit experiment, application or additional task writes.
- [ ] R4. Preserve exact task-create receipt/claim/dedup/replay behavior, approvals, Wave 2 neutral task writeback and Wave 3 metadata integrity; prove mixed qualifying/nonqualifying intake and existing-linked/retry cases.

### Acceptance Criteria

- [ ] AC1 — Accepted Tier-2 skill, rule, and workflow tasks include a /sp:dev-improve replay-eval contract skeleton (req: R1, R2, R3, R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-18T22:48:06.213Z

- Closed: starter is explicitly non-executable metadata with operator-bound contract fields, validated shape and actual manifest holdout refs. Runtime normalizer remains sole executable-contract authority.
- Closed: use existing task create --plan atomically; no additional write or update to existing linked tasks. One starter entry per eligible uncovered tier-2 action.

### Design

**Starter metadata.** Add pure buildMeasuredImprovementStarter in packages/app/src/services/improvement-review-contract-handoff.ts. Input approved uncovered actions from fileTask plus manifest contents from existing config/templates/pipeline-eval/manifest.json. Strict eligibility autonomyTier===2, route task, disposition approved, surface skill/rule/workflow. Output schemaVersion:1, kind:"measured-improvement-starter", executable:false, reviewId, entries[] ordered by existing action order. Each entry {actionKey,findingKey,targetSurface,targetPaths:[targetPath],evidenceRef,expectedDelta, failingRunIds:[], tuningSeeds:[{runId,evidenceRef}], holdoutFixtures:[relative manifest split=holdout .md paths], metricName:string|null, metricDirection:"minimize"|"maximize"|null, requiredBindings:string[]}. Validated optional failingRunIds/expectedDelta from 1622 only; old receipts omit and mark unresolved, retain evidenceRef. Validate paths using existing safe relative-path helper; load actual manifest through injected FS under workdir, validate split/name and fixture existence, do not walk arbitrary paths. If manifest unavailable/malformed mark holdout binding required and report diagnostic, never fabricate fixture path. Use only unique actual holdout entries, never tune on holdout; tuningSeeds are references, operator converts to actual disjoint case files. Numeric expectedDelta with exactly one nonzero numeric metric and no other competing nonzero metric gives positive=>maximize, negative=>minimize; zero, missing, ambiguous/non-numeric => unresolved. Name is intended outcome, not a measured score. Workflow-eval-receipt evaluator can be selected only by operator and its normalizer requires minimize wall-clock metric; other profile choices/evaluator are explicit. No arbitrary executable command or fake binding. One starter entry per action (different target/evaluator directions need separate experiments).

Validate this starter with small strict Zod schema (derived from existing target surface/evidence types) and validate complete runnable contract only through normalizeMeasuredImprovementContract (packages/app/src/workflow/improvement/contract.ts:354). Document required operator bindings: target/input/evaluator protected paths, tuningCases and finalCases actual profile bindings, evaluator command+argv or receipt binding, optional finalEvaluator per profile, metric/minGain, repetitions/maxAttempts/maxWallClockMs/evaluationTimeoutMs/maxConsecutiveMisses per existing ceilings; no maxCostUsd claim, no placeholders treated as valid targets or executable schema. Explicitly state review/refine bindings and invoke /sp:dev-improve manually. Starter schema is metadata, not a new runtime contract or CLI flag.

**Corpus seam.** In ImprovementReviewService.fileTask after pending existing-task linking and before initial CLI create, compute starter only for uncovered eligible actions. Append a level-4 Measured Improvement Contract (Starter) subheading plus fenced JSON and actionable plan bullet to existing --plan body (task-create-ops.ts:198 preserves Plan verbatim; meta template existing section). Keep requirements anchors unchanged, all writes through existing single task create --skip-ready, no follow-on raw file edit/extra section or new verb. Re-check source/target freshness and application owner as current flow. Starter derived only from sealed action metadata and immutable manifest split; no auto execution, no plan mutation for ordinary actions, no modify linked existing tasks. Existing receipt intent/retry after crash discovers previously created task by findingKey+targetPath; first create contains entire starter, so no second write can be lost. Existing actions with missing optional replay metadata still have explicit pending binding, no schema bump needed. No changes to measured-improvement workflow, experiment engine, SIM writeback or feature linkage.

**Proof.** packages/app/tests/services/improvement-review.test.ts uses existing fixture runCli capture to assert --plan starter for each approved tier-2 surface and mixed, missing/invalid metadata/manifest, ambiguous direction, no starter for ordinary code/tier 1/3/unapproved/linked, matching action identity and no experiment dispatch. Exercise real task create through apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts to verify nested Plan heading/block survives section parser, task body structural validity and exactly one created task on retry; actual holdout manifest split and paths resolve in fixture. Verify partial starter is explicitly rejected as executable by existing normalizer, operator-completed runnable fixture accepted (without running it). Update docs/design/improvement-review.md and closed-loop-self-improvement.md. Wave 3 owns metadata and Wave 2 owns neutral task writeback; no overlapping reimplementation.

### Plan

1. Confirm 1622 optional sealed metadata/manifest contract, inspect actual create/Plan parser and normalizer. Write failing fixture tests before code for qualified/unqualified/mixed actions, missing refs and invalid manifest, no handoff for existing-linked actions and replay.
2. Implement typed starter builder and safe manifest reference validation; integrate only into existing fileTask --plan argument before CLI create; preserve claim/freshness/dedup and receipt lifecycle.
3. Verify actual meta task create/section parser via CLI E2E and assert no experiment dispatch, correct manifest holdout split, explicit unresolved operator bindings and runtime normalizer rejecting unfinished contract. Run focused service/CLI/workflow tests, lint/typecheck, bundle/link and spur-check.
4. Update owning design docs and record repeatable evidence in task pipeline. No direct task corpus writes, auto experiment, or new command.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
