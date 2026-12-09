---
schema_version: 1
name: Establish outcome-backed decision evaluation and adoption evidence
status: todo
template: feature-impl
created_at: 2026-12-09T05:38:33.776Z
updated_at: "2026-12-09T05:59:07.966Z"
feature_id: P2
priority: P2
estimate_hours: 8

dependencies: ["1560"]
ac_altitude: task-local
ac_numbering: task-local
---

## 1561. Establish outcome-backed decision evaluation and adoption evidence

### Background

Implements: R3 — Decision improvement recommendations are backed by repeatable outcome evidence.

Depends on maker support and status clarity. Plan/evaluation are persisted in docs/plans/2026-12-08-decision-adoption-brainstorm.md and the P2 ideation run. Contract: docs/design/decision-observability-and-adoption.md §7.2. Reuse P12 provenance rather than own a second model ledger.

Verified premises: packages/app/src/decision/decision-outcome.ts owns observed outcomes; packages/app/src/decision/decision-reliability.ts owns quality aggregation. Upstream 0.9.1 README documents chains advancing on backend failure and primary-preserving shadows. Local installed hub/registry source matched upstream. No labeled Spur benchmark establishing Kev superiority was found.

**Refine corrections (2026-12-08)**
- The task proposed a minimal internal shadow option/projection → catalogs already accept shadow, hub.decide executes it, and DecisionService returns ...outcome (decision-service.ts:489) → remove new shadow API work; exercise existing catalog behavior and consume 1559's safe nested-error projection.
- It proposed excluding evaluation by caller/run correlation → DecisionCaller has no evaluation member, and DecisionSummaryQuery filters only since/decisionId (decision-events.ts:35; system-event-dao.ts:152) → use a fresh temporary project/database per candidate comparison, not a new event taxonomy, production query filter or migration.
- "Reuse P12 or mark metadata absent" implied unfinished infrastructure → P12 tasks 1466/1467/1528/1529 are done and the current result/log contract exposes servedModel (decision-service.ts:519; observability.ts:340) → consume existing metadata, retaining unknown only for makers that do not report it; no prerequisite on the stale active feature status.
- Persisting the planning feature/task handoff is already completed by the ideation run → remove that clause from remaining implementation R4; retain recommendation/report work. Feature scenario title remains unchanged for traceability.
- Report production outcome accuracy and fixture-label correctness were underspecified → freeze separate fixture truth, accepted/fallback denominators and baseline semantics below; no runtime success is inferred from a synthetic label.
- "Add evaluation commands" lacked a callable surface → use a dedicated CLI E2E file plus checked-in fixture and one test-only export path, not a new product verb or general evaluator. Re-estimate 8h → 8h: dataset/report/proof work remains; no vendor or model API implementation remains.
- Unrelated server/config-project edits and run-1558 worktree are present; no wip task listed → preserve them; execute after 1560 in the same clean lane.
- AC previously had one title checkbox without task-requirement bindings → retain the normalized feature scenario identity in Gherkin AC1 with explicit req bindings and enable ac_numbering: task-local.

### Requirements

- [ ] R1. Provide twelve redacted labeled cases across failure-class and executor-failure-class, a declared-fallback baseline, repeatable existing-CLI evaluation commands and an exported report artifact.
- [ ] R2. Report common-case coverage, label/outcome denominators, existing maker/model/library provenance, accepted and fallback correctness, latency, attempts and unavailable candidates; fixture labels and live observed outcomes remain explicitly distinct.
- [ ] R3. Exercise existing opt-in catalog shadow behavior with bounded calls, separate role/case attribution and unchanged primary results; isolate all replay/shadow writes from production using a temporary project/database.
- [ ] R4. Produce evidence-linked maker/threshold/adoption or insufficient-evidence recommendations without changing config, catalog thresholds, workflow switches, authority, deterministic rules or public API.

### Acceptance Criteria

```gherkin
Feature: P2 task 1561

  Scenario: AC1 — Decision improvement recommendations are backed by repeatable outcome evidence (req: R1; R2; R3; R4)
    Given twelve labeled cases isolated databases and controlled primary and shadow answers
    When the actual CLI run outcome and reliability flow exports its artifact
    Then scoring attribution isolation provenance and recommendation limits satisfy R1 through R4
```

Feature P2 R3 / task R1–R4: apps/cli/tests/commands/decision-evaluation.e2e.test.ts exercises the actual CLI/hub/persistence/outcome path against isolated databases and controlled backends. Assert exact denominators and null unknowns, same-case fallback baseline, primary/shadow role identity, unchanged primary answers, redacted errors, call bounds and untouched production evidence. The export command must produce parseable schemaVersion-1 JSON plus a human report with fixture/library provenance and evidence-linked recommendations. Fixture-only or unavailable live candidates cannot support a live superiority claim.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-09T05:39:20.553Z

Closed planning decisions: use existing service/ledger boundaries; preserve explicit selection; no automatic provisioning, hosted escalation or policy mutation. Tests are authored before implementation and emit repeatable redacted artifacts.

Use existing replay/outcome/reliability seams and P12 attribution; add only minimal internal shadow projection. No public evaluation verb or optimizer. Start evaluation with failure-class and executor-failure-class; recommend deterministic FAILURE_RULES promotion for recurring verified rescue patterns. No new decision point or policy change without measured benefit.

Sizing: 8 hours; independent evaluation integrity review/rollback boundary. Sequence 1559 → 1560 → 1561; engine handoff applies WBS dependencies.

#### Q&A entry — 2026-12-09T05:57:58.687Z

Ready-depth freeze (2026-12-08): drop new internal shadow API/projection because catalog shadows and spread result metadata already exist; 1559 owns nested-error sanitization. Isolate replay in temp projects/DBs instead of adding DecisionCaller variants or production reliability filters. Reuse completed P12 tasks 1466/1467 for servedModel. Twelve-case labels are authored fixture truth, distinct from independent production outcomes; primary outcome commands require real primary invocation IDs and shadows are artifact-only role rows. Add only one CLI E2E fixture/report flow and a test-only export env var. No runtime config/threshold/rule/switch changes and no claim about live quality from deterministic proof. Estimate remains 8h for fixtures, integrity proofs and report workflow.

### Design

No new product API, package, dependency, database schema, event name or reusable evaluator. Add apps/cli/tests/commands/decision-evaluation.e2e.test.ts and apps/cli/tests/fixtures/decision-evaluation.json. The fixture is a fixed array of twelve {caseId, decisionId, params, evidence, expectedValue, observedOutcome} records: six per existing decision, covering correct accepted answer, confidently wrong answer, correct fallback, unavailable backend, low confidence and unmatched executor failure. Labels are authored expected behavior, never represented as production outcomes. Retain the real catalog vocabulary/fallback and independently label each case; no secrets or captured raw agent logs.

Use actual CLI main, DecisionService, upstream hub, event persistence, decision outcome and reliability aggregation against a fresh temp project and DB. Configure decision outcome maps in that isolated project only, based on fixture labels. Existing outcome <invocationId> requires a primary decision.end; use it only for real primary invocations. Score returned shadow metadata in the evaluation artifact against the same labels; never fabricate shadow decision.end rows or reuse the primary invocationId to call outcome. Report shadow attribution as {caseId, role:'shadow', maker}, alongside the primary invocation id and role:'primary'. No new DecisionCaller member. Prove the source project's DB/log/event counts are unchanged.

Deterministic proof uses controlled model answers at the registry/provider boundary plus at least one real local Kev-wire HTTP fixture. Do not mock hub.decide, DecisionService.decide or the scoring/DAO methods under test. This proves orchestration/scoring/isolation, not vendor model quality. Run actual catalog shadow requests, compare primary answers with/without shadow, and cover shadow failure/disagreement and redaction using 1559's shared sanitization. No internal shadow override is added. P12 metadata is already shipped: consume servedModel where present, otherwise null; record installed library version and fixture digest, not a second model ledger.

Bounds: twelve cases, at most three candidate makers per comparison and one explicitly configured shadow; serial case execution, existing driver deadlines, and a test timeout that is fail-closed for deterministic local fixtures. Record planned/actual backend calls, wall-clock duration and the fact that a shadow waits for the slower path. The default E2E uses no real hosted credentials or model downloads. Live Kev/FM/Laya comparison is a separate documented operator-invoked run through existing decision run --maker/--evidence/--param and status --reliability; exclude unavailable candidates and never claim deterministic fixtures establish model superiority. Do not probe or install absent hardware.

Export schemaVersion:1 report.json plus report.md under the test-only P2_DECISION_EVAL_DIR path when explicitly supplied. Without that env var, keep artifacts in the test temp directory and print their location before normal cleanup. Report fields: provenance {libraryVersion,fixtureDigest,mode:'fixture'|'live'}, cases[], summaries[] and recommendation {decisionId,candidate,conclusion:'further-trial'|'reject'|'insufficient-evidence',evidenceCaseIds,reason}. Each case includes role, decisionId, maker, primaryInvocationId when applicable, expectedValue, observedOutcome, served value/source/reason/confidence/durationMs, correctness and availability. Summaries contain attempted/available/labeled counts, acceptedCorrect/acceptedLabeled, fallbackCorrect/fallbackLabeled, p50/p95, baseline correct/total, shadow calls and missing data. Zero denominator is null, not zero accuracy. Retained-ledger reliability from 1560 is supplementary; direct case-level fixture scoring remains the comparison truth.

All candidates are compared on common labeled available cases; also show original attempted coverage so backend outages cannot improve a headline. Declared-fallback baseline uses the same cases. Recommendations can identify costly fallback patterns, poor confidence floors, or recurring executor rescue text suitable for later deterministic FAILURE_RULES promotion. They must cite cases and cost/coverage, never mutate a rule or claim calibration from a twelve-case suite. Unknown labels, unavailable backends or fixture-only measurements produce insufficient evidence for claims about live superiority.

Handoffs: 1559 supplies maker/chain/default correctness and safe returned metadata; 1560 supplies honest reliability/window semantics. Existing served-model work 1466/1467 is done and introduces no external prerequisite. Owner sync: docs/design/decision-observability-and-adoption.md §7.2 and decision CLI reference describe the rerunnable fixture workflow; docs/reports/P2-decision-evaluation.md records final evidence and unmeasured live candidates without becoming a competing contract.

### Plan

1. Before implementation, author the twelve labeled fixture/failure cases and E2E assertions for wrong accepted answers, correct fallback, no labels, backend absence, low confidence, shadow failure/disagreement, unknown model metadata, redaction, call bounds and production-DB isolation. Keep real hub/service/scorer/DAO in the observed path.
2. Use isolated temp config/catalog/DB for each comparison; invoke real decision run and outcome commands with actual primary invocation IDs, then reliability. Exercise catalog shadows without adding an API or writing fake primary events.
3. Add case-level report assembly inside the E2E file, with the schema and denominators above. A test-only P2_DECISION_EVAL_DIR exports JSON/Markdown; this is not product configuration. Prove repeatability, primary invariance, cost/coverage accounting and no live/model quality claim from fixtures.
4. Document a repeatable workspace command: from apps/cli run P2_DECISION_EVAL_DIR=/Users/robin/xprojects/spur-new/.spur/run/P2-decision-evaluation bun test tests/commands/decision-evaluation.e2e.test.ts. Use equivalent project-local absolute output paths in another checkout. Save the exported artifact and command provenance. Document optional explicit live comparison via existing decision run/status/outcome, always with an isolated project/database and no real hosted defaults.
5. Run focused workspace checks; update the owning design/reference and evidence report. Run task-local gate after final changes; run the P2 feature gate once after all three implementation tasks, using spur feature check P2 --verify for the feature verification receipt. Record unavailable live models rather than provisioning them.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature P2; dependencies 1560 → 1559; owning observability design §7.2; original ideation run c1a57be3-10ff-43a8-8aa5-b4a7354344e3.
- Verified packages/app/src/decision/decision-service.ts:489, :519; packages/app/src/decision/decision-events.ts:35; packages/domain/src/dao/system-event-dao.ts:152; packages/contracts/src/observability.ts:340.
- Existing CLI fixture patterns: apps/cli/tests/commands/decision.test.ts:1. Installed hub.ts:401, :419, :470 implements catalog shadow and result metadata. P12's relevant tasks 1466/1467 are done; active feature status is not an implementation blocker.
- Preserve unrelated server/config-project dirty files and run-1558 worktree; implementation requires a clean lane after 1560.

### History
