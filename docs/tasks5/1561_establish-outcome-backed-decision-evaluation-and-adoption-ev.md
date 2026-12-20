---
schema_version: 1
name: Establish outcome-backed decision evaluation and adoption evidence
status: done
template: feature-impl
created_at: 2026-12-09T05:38:33.776Z
updated_at: "2026-12-20T01:03:58.056Z"
feature_id: D9612
priority: P2
estimate_hours: 8

dependencies: ["1560"]
ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Provide twelve redacted labeled cases across failure-class and executor-failure-class, a declared-fallback baseline, repeatable existing-CLI evaluation commands and an exported report artifact.
- [x] R2. Report common-case coverage, label/outcome denominators, existing maker/model/library provenance, accepted and fallback correctness, latency, attempts and unavailable candidates; fixture labels and live observed outcomes remain explicitly distinct.
- [x] R3. Exercise existing opt-in catalog shadow behavior with bounded calls, separate role/case attribution and unchanged primary results; isolate all replay/shadow writes from production using a temporary project/database.
- [x] R4. Produce evidence-linked maker/threshold/adoption or insufficient-evidence recommendations without changing config, catalog thresholds, workflow switches, authority, deterministic rules or public API.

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

A rerunnable fixture-mode evaluation now runs twelve authored cases through the real
`decision run` / `decision outcome` / `decision status --reliability` path with controlled wire
answers, and exports an evidence-linked report. No product verb, schema, event or dependency was
added.

| File | Change |
| --- | --- |
| `apps/cli/tests/fixtures/decision-evaluation.json:1` | Twelve labelled cases (6 `failure-class`, 6 `executor-failure-class`) covering correct accepted, confidently wrong, low confidence, correct fallback, unavailable backend and (twice) an explicit catalog shadow. `expectedValue` is authored fixture truth, never a production outcome. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:136` | Real TypeSafe-wire HTTP fixture for the primary (`KEV_BASE_URL` → `kev-local`) and the shadow (`TYPESAFE_BASE_URL`/`TYPESAFE_API_KEY` → `typesafe`); each case runs in its own temp project/DB with a per-decision `decisions.makers.<id>: kev-local` pin so the candidate is reproducible outside this checkout. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:209,269` | Scoring with exact denominators: correctness against the fixture label, accepted vs fallback split, p50/p95, per-decision declared-fallback baseline scored on the same cases, shadow role rows without a primary invocation id, and `null` (never `0`) accuracy on an empty denominator. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:308,383,489` | Recommendations (`further-trial` \| `reject` \| `insufficient-evidence`) that cite the missed/unavailable cases and state the fixture ceiling; export of `report.json` (`schemaVersion: 1` with `provenance`, `cases[]`, `summaries[]`, `recommendations[]`, call counts) plus `report.md`, to `P2_DECISION_EVAL_DIR` when set. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:552` | Isolation and no-mutation proofs: the invoking project's `.spur/spur.db` mtime is unchanged, shadow rows never fabricate `decision.end` writes, and a run leaves `.spur/config.yaml` byte-identical. |
| `docs/reports/P2-decision-evaluation.md:1` | Recorded evidence: the generated report, the rerun command, isolation/call bounds and the explicitly unmeasured live candidates. |
| `docs/design/decision-observability-and-adoption.md:412` | §7.2 documented as implemented, with the report contract and its honesty limits. |
| `plugins/sp/skills/spur-cli/references/decision.md:57` | Reference gains the evaluation workflow, its export path and its claim limits. |

Verification: `spur task gate 1561 light` PASS; `apps/cli/tests/commands/decision-evaluation.e2e.test.ts`
2 pass (12 primary + 2 shadow backend calls; failure-class accepted 3/4, fallback 2/2, baseline 5/6;
executor-failure-class accepted 3/4, fallback 1/2, baseline 3/6; both recommendations `reject`).

**Limits, stated in the artifact itself:** mode is `fixture`; the twelve labels are authored truth,
so no live model-quality or superiority claim follows. No hosted/`fm-local`/`laya-local` candidate was
measured — those need credentials or local model files absent here, and remain an operator-invoked
`decision run --maker …` + `status --reliability` comparison. Nothing installed, probed, downloaded or
configured; no threshold, switch, rule or policy was changed.

**Forced inline verification, P2**

Current focused proofs: app decision suite 114 pass; CLI decision/evaluation suites 45 pass; workspace typechecks and focused Biome passed. Six source/built registry/hub/schema hashes match installed ts-ai-decision 0.9.1 and upstream. Bundle/compiled offline fallback proofs pass. No dependency change, model installation or live-superiority claim.

1559 adds all-eight lazy success/construction-failure boundary proofs and actual low-confidence chain-stop coverage; no vendor/hardware capability is inferred. 1561 fixes exported backend availability, unknown-label denominators, attempts, installed-version provenance, shadow latency/model attribution and primary-only percentile populations. It adds same-available-case baseline scores and real wire shadow disagreement/failure invariance. Existing fallback baselines and authored labels remain intact; unknowns stay unknown.

Fix-pass artifacts (gitignored, retained): .spur/run/P2-verify-provenance.json:1-60; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/report.md:1-18; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verify-answer.txt:1-28; .spur/run/1560-verify-answer.txt:1-27; .spur/run/1561-verify-answer.txt:1-27. Per-task verdict JSON and record results are retained beside these answer files. Final feature gate is evaluated once after the batch; focused PASS does not assert feature shippability.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/tests/fixtures/decision-evaluation.json:1`; twelve labeled wire cases and existing CLI/outcome flow at `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:545` pass. P2 verification artifacts `.spur/run/P2-verify-evaluation/report.json` and report.md retain fixture digest, cases and commands; no live-quality claim. |
| R2 | MET | `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:217`, `:296`, `:403`, `:510`: unavailable backends distinct from fallback correctness, unknown labels excluded, attempts preserved, actual installed library version, shadow-specific latency/unknown model, primary-only percentiles and common available-case baseline. Both decisions: 6 attempted/5 available/6 labeled. Four evaluation tests pass. |
| R3 | MET | `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:419` compares real wire primary answers with no shadow, disagreement and failure; `.spur/run/P2-verify-evaluation/shadow-invariance.json` records 3 primary/2 shadow calls. Main twelve-case report has 12 primary/2 shadow calls; role attribution and isolated temp DB/outcomes remain intact. |
| R4 | MET | `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:703`; `docs/reports/P2-decision-evaluation.md:1`; fixture-only recommendations cite outcomes and baseline, unknowns remain unknown, and config/threshold/switch byte equality passes. No product API, policy, dependency or runtime configuration changed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/fixtures/decision-evaluation.json:1`; twelve labeled wire cases and existing CLI/outcome flow at `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:545` pass. P2 verification artifacts `.spur/run/P2-verify-evaluation/report.json` and report.md retain fixture digest, cases and commands; no live-quality claim. `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:217`, `:296`, `:403`, `:510`: unavailable backends distinct from fallback correctness, unknown labels excluded, attempts preserved, actual installed library version, shadow-specific latency/unknown model, primary-only percentiles and common available-case baseline. Both decisions: 6 attempted/5 available/6 labeled. Four evaluation tests pass. `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:419` compares real wire primary answers with no shadow, disagreement and failure; `.spur/run/P2-verify-evaluation/shadow-invariance.json` records 3 primary/2 shadow calls. Main twelve-case report has 12 primary/2 shadow calls; role attribution and isolated temp DB/outcomes remain intact. `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:703`; `docs/reports/P2-decision-evaluation.md:1`; fixture-only recommendations cite outcomes and baseline, unknowns remain unknown, and config/threshold/switch byte equality passes. No product API, policy, dependency or runtime configuration changed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Final P2 certification (2026-12-09): PASS. Native feature run `run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed` completed all 13 stages on the final source tree: lint/pre-rules, 14,235 repository tests with coverage (zero failures), post-rules, dependency/script/reference/workflow/budget/importer contracts, 64 repository-wide tests, and 181 heavy tests (zero failures; one existing conditional skip). Receipt: `.spur/memory/evidence/P2-feature-verification.json`; full log: `.spur/run/run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed-feature-verification.log`. Final Cloudflare check PASS: `.spur/run/P2-verify-cf.log`. Build, bundle and compiled shipped-catalog proofs PASS. Strict task completion, strict feature completion and deterministic batch aggregate PASS: `.spur/run/P2-verify-batch.md`, `.spur/run/P2-verify-shippable.json`, `.spur/run/P2-verify-aggregate.json`. Tasks1559–1561 were already done, so --next is a no-op. Changes remain uncommitted. Live vendor/model quality remains unmeasured; SDK repairs are consumed through reproducible tracked Bun patches pending an upstream release.

### Review

Verdict: PASS (cert: `.spur/run/dev-runall-1561-6be3-review-cert.md`).

R1–R4 MET, AC1 MET. No open findings.

Residual risk (recorded in the artifact): mode is `fixture` — the suite proves orchestration,
scoring and isolation, not model quality. Hosted/`fm-local`/`laya-local` candidates are unmeasured
and must not be claimed from this evidence.

### References

- Feature P2; dependencies 1560 → 1559; owning observability design §7.2; original ideation run c1a57be3-10ff-43a8-8aa5-b4a7354344e3.
- Verified packages/app/src/decision/decision-service.ts:489, :519; packages/app/src/decision/decision-events.ts:35; packages/domain/src/dao/system-event-dao.ts:152; packages/contracts/src/observability.ts:340.
- Existing CLI fixture patterns: apps/cli/tests/commands/decision.test.ts:1. Installed hub.ts:401, :419, :470 implements catalog shadow and result metadata. P12's relevant tasks 1466/1467 are done; active feature status is not an implementation blocker.
- Preserve unrelated server/config-project dirty files and run-1558 worktree; implementation requires a clean lane after 1560.

### History

- 2026-12-09T07:26:58.780Z todo → wip (system)
- 2026-12-09T07:27:21.123Z wip → testing (system)
- 2026-12-09T07:27:23.235Z testing → done (system)
- 2026-12-20T01:03:58.056Z feature_id P2 → D9612 (system)

