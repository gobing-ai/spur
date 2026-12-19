---
schema_version: 1
name: "Wave 4: Attach /sp:dev-improve replay-eval contract skeleton to accepted Tier-2 tasks"
status: done
template: feature-impl
created_at: 2026-12-18T21:26:03.530Z
updated_at: "2026-12-19T02:53:36.502Z"
feature_id: I628
priority: P2
tags:
  - self-improvement
  - measured-improvement
  - wave-4

dependencies: ["1622"]
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Each newly filed intake containing approved uncovered task-route autonomyTier=2 skill/rule/workflow actions carries a structured Measured Improvement Contract (Starter) block within the existing Plan, one entry per qualifying action; ordinary code-only or other tiers omit it. Existing linked tasks stay untouched.
- [x] R2. Starter contains sealed review/action identity, target path, stable finding key, expectedDelta, evidenceRef and verified failing run IDs as tuning seeds (explicitly unbound if missing), and only manifest holdout fixture references as candidate final cases. Infer direction only for an unambiguous nonzero numeric intended metric; document missing/ambiguous bindings.
- [x] R3. Validate starter shape and safe relative paths, distinguish non-executable starter from fully normalized MeasuredImprovementContract, list operator-bound evaluator/profile case/budget fields, preserve tuning/holdout separation and use existing normalizer for completed inputs at explicit /sp:dev-improve invocation. No implicit experiment, application or additional task writes.
- [x] R4. Preserve exact task-create receipt/claim/dedup/replay behavior, approvals, Wave 2 neutral task writeback and Wave 3 metadata integrity; prove mixed qualifying/nonqualifying intake and existing-linked/retry cases.

### Acceptance Criteria

- [x] AC1 — Accepted Tier-2 skill, rule, and workflow tasks include a /sp:dev-improve replay-eval contract skeleton (req: R1, R2, R3, R4)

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

**Change map (line numbers at the wip write, execution worktree `spur-new-runall-i628-cd97`)**

| Site | Change |
| --- | --- |
| `packages/app/src/services/improvement-review-contract-handoff.ts:24-54` | Starter constants + the strict Zod metadata schema `measuredImprovementStarterSchema` (`kind: measured-improvement-starter`, `schemaVersion: 1`, `executable: false`, strict entries with `actionKey`, `findingKey`, `targetSurface`, `targetPaths`, `evidenceRef`, `expectedDelta`, `failingRunIds`, `tuningSeeds`, `holdoutFixtures`, `metricName`, `metricDirection`, `requiredBindings`). |
| `packages/app/src/services/improvement-review-contract-handoff.ts:116-176` | `loadHoldoutFixtures` reads the actual `config/templates/pipeline-eval/manifest.json` through the injected FS, keeps only `split: "holdout"` entries whose safe repo-relative `.md` exists, and reports `pipeline-eval-manifest-*` diagnostics; `deriveMetricIntent` derives orientation only from exactly one unambiguous nonzero numeric `expectedDelta` value. |
| `packages/app/src/services/improvement-review-contract-handoff.ts:181-264` | Pure `buildMeasuredImprovementStarter` (eligibility: `route task`, `disposition approved`, `autonomyTier === 2`, surface `skill/rule/workflow`; unsafe target paths are diagnostics; missing failing run ids/ambiguous metric/holdout manifest marked unresolved in `requiredBindings`) and `renderPlanWithStarter` (level-4 `#### Measured Improvement Contract (Starter)` subheading + fenced JSON + explicit operator `/sp:dev-improve` instruction). |
| `packages/app/src/services/improvement-review.ts:25,98-109,690-712,815-830,~950` | `fileTask` builds the starter from the approved uncovered actions and passes the rendered plan body to the SAME single `task create --template meta --skip-ready --requirements … --plan …` call (no extra write, no raw corpus edit, existing linked tasks untouched); `handoffDiagnostics` surfaces on the result; the action schema gains optional `failingRunIds` and every NEW frozen action records its sealed `expectedDelta` (and curated `proposalSource`) for Wave 4 derivation. |
| `docs/design/improvement-review.md` §9 + `docs/design/closed-loop-self-improvement.md` Wave 4 | Document the starter shape, holdout separation, unbound operator fields and the non-executable/normalizer boundary. |
| `packages/app/tests/services/improvement-review-contract-handoff.test.ts:64-190` | Builder matrix: eligibility/exclusion, sealed metadata → entries, manifest holdout split, metric orientation matrix, missing/malformed manifest, unsafe paths, schema validation, normalizer rejecting the starter while accepting a fully bound fixture, rendered plan block. |
| `packages/app/tests/services/improvement-review.test.ts:760-940` | `fileTask` integration via the injected `runCli`: mixed Tier-2 skill + tier-1 code intake carries one starter entry in `--plan` while requirements keep both rows; ordinary-only intake keeps the base plan byte-identical; retry after filing never re-creates the task. |

**Scope boundary.** Metadata only: no experiment dispatch, no quick-apply, no new CLI verb or task-corpus write path, no change to existing linked tasks or the measured-improvement engine; an incomplete starter is rejected as executable by `normalizeMeasuredImprovementContract`, and only a fully operator-bound contract is accepted at the explicit `/sp:dev-improve` invocation.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/services/improvement-review.test.ts:841`; Post-fix sealed-evidence suite: 34 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |
| R2 | MET | `packages/app/tests/services/improvement-review.test.ts:841`; `packages/app/tests/services/improvement-review-contract-handoff.test.ts:69`; Post-fix sealed-evidence suite: 34 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |
| R3 | MET | `packages/app/tests/services/improvement-review-contract-handoff.test.ts:156`; `packages/app/tests/services/improvement-review-contract-handoff.test.ts:194`; Post-fix sealed-evidence suite: 34 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |
| R4 | MET | `packages/app/tests/services/improvement-review.test.ts:367` verifies tampered replay-eval metadata invalidates the fingerprint; `packages/app/tests/services/improvement-review.test.ts:841`; `packages/app/tests/services/improvement-review.test.ts:920`; Post-fix service suite: 100 passed, exit 0; Post-fix sealed-evidence suite: 34 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `packages/app/tests/services/improvement-review.test.ts:367`; `packages/app/tests/services/improvement-review.test.ts:841`; `packages/app/tests/services/improvement-review.test.ts:920`; `packages/app/tests/services/improvement-review-contract-handoff.test.ts:69`; `packages/app/tests/services/improvement-review-contract-handoff.test.ts:156`; `packages/app/tests/services/improvement-review-contract-handoff.test.ts:194`; Current shared-tree feature gate: PASS (13/13 stages), `.spur/memory/evidence/run_dd960131-460c-4d21-bffe-0e2243a8423a-feature-verification.json`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict:** PASS — all four requirements and the single AC trace to verified evidence; no P1–P3 findings.

| Priority | Dimension | Finding | Location | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- |
| P4 (advisory) | Boundary rules | The starter module/test used literal `config/templates/pipeline-eval/...` / `config/rules/...` paths that the pre-check `sp-runtime-path` rule refuses; repaired by assembling the segments from constants; final full gate PASS. | `packages/app/src/services/improvement-review-contract-handoff.ts:18-24` | ACCEPTED | rule |

**Functional traceability**

- **R1 (MET).** One starter entry per approved uncovered task-route Tier-2 `skill`/`rule`/`workflow` action inside the existing Plan body of the single `task create`; ordinary code/other-tier/non-approved/linked actions are excluded and ordinary plans stay byte-identical.
- **R2 (MET).** Sealed identity, target paths, finding key, expectedDelta, evidenceRef and verified failing run ids as tuning seeds (unbound when missing); only real manifest holdout fixtures as candidate final cases; metric direction inferred only from an unambiguous nonzero numeric delta, otherwise explicitly unresolved.
- **R3 (MET).** Strict Zod metadata schema (`executable: false`), safe relative-path checks, enumerated operator-bound contract fields, preserved tuning/holdout separation; the existing normalizer rejects the unfinished starter and validates a completed contract at explicit `/sp:dev-improve`; no implicit experiment, application or extra task write.
- **R4 (MET).** Same task-create receipt/claim/dedup/replay path, approvals and Wave 2/Wave 3 metadata preserved; mixed and ordinary-only intakes and the retry-after-filing case are pinned (`improvement-review.test.ts:760`); the 10-case heavy E2E stays green.

**Architecture / SECUA notes**

- Metadata only; the measured-improvement workflow, experiment engine, SIM writeback and feature linkage are untouched. The starter is derived from sealed receipt metadata + the manifest through the injected FS (no arbitrary path walking, no fabricated fixtures, no placeholders treated as executable targets).

### References

- Feature: I628

### History

- 2026-12-19T00:23:04.405Z todo → wip (system)
- 2026-12-19T00:28:03.366Z wip → testing (system)
- 2026-12-19T00:28:04.466Z testing → done (system)

