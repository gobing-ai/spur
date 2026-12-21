---
schema_version: 1
name: Restore decision-maker reliability with labeled replay of daily workflow failures
status: done
template: standard
created_at: 2026-12-21T19:43:14.443Z
updated_at: "2026-12-21T22:18:28.868Z"
priority: P1
tags:
  - improvement-review
  - decision
  - history
estimate_hours: 12

ac_altitude: task-local
feature_id: D9612
done_forced: "false"
done_reason: unforced close
---

## 1659. Restore decision-maker reliability with labeled replay of daily workflow failures

### Background

Daily improvement review 2026-12-21 05:00 America/Los_Angeles; analysis window 2026-12-20 local day. Report docs/report/2026-12-20-history-anatomy.md; forensic artifact .spur/run/2ae01afa-6897-413e-845f-1a35532b3ac7-history-anatomy-current.json; review ir-d02fcae29e8856123a9f5cbf7, workflow run 6b912ec5-d123-46dd-bf2b-9a00791cb606. Baseline has three sources versus five, so daily comparisons are not comparable.

Local signals .spur/run/6b912ec5-d123-46dd-bf2b-9a00791cb606-local-signals.json record 11 failure-class fallbacks/rejections (finding 6a3344c6b68067837c87c3772ef22321546ea82a873c0ea4bf02eb30dc2ce9d8; config/decisions/task-pipeline.yaml), 5 idea-recommendation (def326dd08065753cda5badaba32538b1be62843ba6726a0b2c841ee1d73c184; config/decisions/idea-pipeline.yaml), and 5 needs-design (f43277e91857abb8f6eac434d8e10ce7c74086b4532b6d337465ab5ac3511cfd; config/decisions/idea-pipeline.yaml). Read-only decision status --reliability --since 2026-12-20T08:00:00.000Z on Dec 21 found kev-local 0 accepted across 12, 5, 5 samples respectively; median confidence 0.0609, 0.156, 0.2131 (idea-recommendation also had two errors). Config confidence floor 0.8. The extra failure-class sample is on Dec 21; do not conflate the windows. Task 1629 restored observability; this is effectiveness follow-up.

**Refine corrections (2026-12-21)**

- Confirmed the exact closed-day ledger with read-only SQLite: 11 failure-class low-confidence, 5 needs-design low-confidence, idea-recommendation 3 low-confidence + 2 error; all 21 have input_json and evidence_digest. The earlier 12-sample failure-class query included a later day. Input JSON is redacted and bounded (packages/app/src/decision/decision-log.ts:108-125); digest alone does not reconstruct a truncated input.
- Idea-pipeline.yaml:120-155 executes both decide actions before projection even when deterministic output is valid; the projection is rescue-only, but invocation is not. Distinguish unnecessary invocations from genuine rescue opportunities. Task-pipeline.yaml:578-587 already passes the gate findings with skipWhenEvidenceEmpty. packages/app/src/workflow/actions/decide.ts:93-135 defines the implicit instructions channel; do not assume missing evidence before inspecting recorded payloads.
- Task 1591 and apps/cli/tests/commands/decision-evaluation.e2e.test.ts provide an actual isolated evaluation harness, not a general replay CLI. Reuse its fixture and export seam. Bun 1.4.3 and installed decision engine 0.9.7 match current dependency pins; worktree for 1656 is independent, current uncommitted observability edits are unrelated and must be preserved.

### Requirements

- [x] R1. Freeze redacted labeled input cases for failure-class, idea-recommendation and needs-design from the 21 dated invocation records and verified artifacts. Retain invocation ID, evidence digest, source, eligibility, label and reason; assign unknown when input or outcome evidence is incomplete.
- [x] R2. Compare identical cases through the deterministic routing baseline and effective decision service, separating controlled maker fixtures from actual authorized replay. Count correctly accepted, wrong accepted, fallbacks by reason, otherwise-unnecessary invocations and latency with explicit denominators.
- [x] R3. Verify whether low confidence or the two errors originate in evidence, catalog criteria, actual maker behavior or unnecessary rescue calls. Evaluate a bounded correction and specify whether it requires catalog/workflow authorization. Preserve deterministic precedence, existing fallbacks, 0.8 confidence floor and human approval gates.
- [x] R4. Export repeatable evidence and counterfactual recommendation using the existing evaluation harness; keep evaluation separate from production ledger and live routing. Implement only a confirmed bounded correction within existing authorized surfaces; if external maker replay or policy edits are needed, record the required decision and evidence.

### Acceptance Criteria

- [x] AC1 — Given 21 dated ledger rows and redacted input/labels, when the isolated case builder runs, then it accounts for all rows, identifies missing/truncated input and reports 11/3/5 low-confidence and 2 error outcomes by decision with label coverage. (req: R1)
- [x] AC2 — Given the frozen labeled fixtures, when the existing CLI evaluation E2E runs deterministic and controlled/actual candidate replay, then identical cases and eligibility are scored with correct/incorrect accepted, rejected, fallback and p50/p95 latency denominators; fixture answers and actual maker results remain separate. (req: R2)
- [x] AC3 — Given valid and malformed idea artifacts plus actionable/environmental gate failures, when the candidate path is exercised, then deterministic results win, low-confidence/error paths preserve existing fallback and operator gates, and an empty findings file avoids a maker call. (req: R3)
- [x] AC4 — Given P2_DECISION_EVAL_DIR, when the evaluation completes, then report.json/report.md contain reproducible input IDs, baseline/candidate metrics and evidence-backed adoption/deferral, without changing production decision_logs. (req: R4)
- [x] AC5 — Daily decision reliability failures are evaluated against labeled replay (req: R1, R2, R3, R4)

Feature acceptance trace: D9612 R5 — Daily decision reliability failures are evaluated against labeled replay. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:04.436Z

- Closed: Use the stated bounded design and existing interfaces. Evaluation is isolated from production and adoption is evidence-gated. No automatic feature link.

### Design

**Evaluation boundary.** Extend the isolated temporary-project fixture in apps/cli/tests/commands/decision-evaluation.e2e.test.ts using its P2_DECISION_EVAL_DIR report seam, following task 1591. Feed the existing decision CLI/service with the actual catalog parameters (`wbs` for failure-class, optional `featureId` for idea decisions) and the implicit instructions/evidence channel defined in packages/app/src/workflow/actions/decide.ts. Record backend identity/version, case ID, label, eligibility, evidence digest, result source, confidence, error reason and duration. Resolve dated decision rows from DecisionLogDao/decision-log-query, using only redacted input_json and separately available bounded artifacts; independently label gate output as fix/stop, evaluation recommendation as proceed/reshape/drop/unknown, and design necessity as design/skip. Do not use confidence or previous accepted/fallback value as truth. Artifacts may be missing or truncated; mark these cases unknown and exclude from accuracy denominator. For a valid deterministic idea parse, record bypass eligibility as false even if a maker was invoked. For failure-class use the existing catalog fallback and classified gate output; no empty-evidence maker call. Actual replay is isolated from production counters, and fixtures establish mechanics only. Primary files: apps/cli/tests/commands/decision-evaluation.e2e.test.ts, packages/app/src/decision/decision-service.ts and tests/decision/{decision-service,decision-evidence-input,decision-reliability}.test.ts. Candidate changes to config/decisions/{task-pipeline,idea-pipeline}.yaml or config/workflows/{task-pipeline,idea-pipeline}.yaml require the existing policy authorization at implementation; record measured evidence first. No new public API, new maker dependency, threshold weakening or production mutation. If candidate cannot be justified, deliver the scored diagnosis and defer adoption with owner.

### Plan

1. [x] [R1] Captured the closed-day ledger counts and 21 case IDs read-only; inspected redacted bounded payloads, matching artifacts and independently frozen labels into `apps/cli/tests/fixtures/decision-reliability-evaluation.json`.
2. [x] [R2] Extended the existing CLI evaluation E2E with the isolated case builder, deterministic baseline, controlled wire replay, separate actual-ledger metrics and `P2_DECISION_EVAL_DIR` report seam.
3. [x] [R3] Inspected the evidence envelope and recorded errors; confirmed all 21 rows fell back (low confidence 19, error 2) and 10 idea invocations were unnecessary. No live maker replay was authorized; the workflow policy correction is deferred with owner and evidence.
4. [x] [R3, R4] Ran `(cd apps/cli && bun test tests/commands/decision-evaluation.e2e.test.ts)` and `(cd packages/app && bun test tests/workflow/idea-pipeline-routing.test.ts)`; both pass, and `spur task gate 1659 light` passes.

### Solution

| File | What / Why |
| --- | --- |
| `apps/cli/tests/fixtures/decision-reliability-evaluation.json:1` | Frozen 21-row closed-day ledger snapshot: invocation ID, evidence digest, source, reason, confidence, redacted bounded instructions, independently derived label, rescue eligibility, artifact state and controlled fixture answer. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:762` | Task 1659 daily reliability harness extension: isolated case builder, wire-fixture replay, report export. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:858` | `buildDailyCases` derives labels from bounded input/artifacts (never confidence/outcome), marks missing/truncated input, reports per-decision low-confidence/error accounting and unnecessary invocations. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:956` | `dailyDeterministic` deterministic routing baseline: declared fallback for failure-class, parsed idea recommendation / needs_design boolean for idea decisions. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:1027` | `decisionWithWire` replays eligible cases through the real CLI decision service in isolated temp projects over a local controlled wire backend; actual production ledger rows stay scored separately. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:1107` | AC1 accounting test (21 rows, 11/3/5 low-confidence, 2 error, 10 truncated idea inputs, 21/21 label coverage, 10 unnecessary maker invocations) and synthetic missing/truncated label exclusion. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:1170` | AC2/AC4 scoring test: deterministic baseline 21/21, controlled accepted 10/11 correct + 1 wrong, low-confidence/error fallback probes, rejected probe, latency p50/p95, separate actual-ledger metrics, deferral recommendations and `P2_DECISION_EVAL_DIR` report.json/report.md merge with reproducible input IDs. |
| `apps/cli/tests/commands/decision-evaluation.e2e.test.ts:1463` | AC3 candidate-path test: valid/malformed idea precedence, low-confidence/error fallbacks, actionable/environmental gate classification, unchanged criteria/0.8 floor/operator gates, and shipped decide skipWhenEvidenceEmpty end-to-end (0-byte findings = 0 maker calls; non-empty = 1 call). |
| `packages/app/tests/workflow/idea-pipeline-routing.test.ts:459` | Projection test helper carries explicit reason; low-confidence/error default sources join disabled in the rescue-only projection matrix. |

No production code, catalog, workflow or policy files were changed. Measured evidence: all 11 failure-class rows fell back (0.031–0.1154 confidence, 0.8 floor) while matching the declared `fix` fallback 11/11; all 10 idea invocations had a valid deterministic parse (proceed/design) yet still called `kev-local` (0 accepted). The bounded correction (skip the idea maker when deterministic output already answered) is a workflow policy edit requiring existing operator authorization, so it is recorded as an evidence-backed deferral with owner in the exported report rather than applied here.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | decision reliability daily replay (task 1659) > AC1: the isolated case builder accounts for all 21 closed-day rows (pass) |
| R2 | MET | decision reliability daily replay (task 1659) > AC2/AC4: deterministic and controlled replay score identical cases with separate denominators (pass) |
| R3 | MET | decision reliability daily replay (task 1659) > AC3: deterministic idea precedence, fallbacks, operator gate and empty findings (pass) |
| R4 | MET | decision reliability daily replay (task 1659) > AC2/AC4: deterministic and controlled replay score identical cases with separate denominators (pass) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | decision reliability daily replay (task 1659) > AC1: the isolated case builder accounts for all 21 closed-day rows (pass) |
| AC2 | MET | test | decision reliability daily replay (task 1659) > AC2/AC4: deterministic and controlled replay score identical cases with separate denominators (pass) |
| AC3 | MET | test | decision reliability daily replay (task 1659) > AC3: deterministic idea precedence, fallbacks, operator gate and empty findings (pass) |
| AC4 | MET | test | decision reliability daily replay (task 1659) > AC2/AC4: deterministic and controlled replay score identical cases with separate denominators (pass) |
| AC5 | MET | test | decision reliability daily replay (task 1659) > AC1: the isolated case builder accounts for all 21 closed-day rows (pass), decision reliability daily replay (task 1659) > AC2/AC4: deterministic and controlled replay score identical cases with separate denominators (pass), decision reliability daily replay (task 1659) > AC3: deterministic idea precedence, fallbacks, operator gate and empty findings (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | apps/cli/tests/commands/decision-evaluation.e2e.test.ts:1323 | The bounded idea skip-maker correction is deferred rather than applied because it needs a workflow policy edit. | Accept the evidence-backed deferral and request operator authorization before editing the idea-pipeline workflow definition. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-21T20:23:03.368Z todo → wip (system)
- 2026-12-21T20:23:59.698Z wip → testing (system)
- 2026-12-21T20:24:01.143Z testing → done (system)

