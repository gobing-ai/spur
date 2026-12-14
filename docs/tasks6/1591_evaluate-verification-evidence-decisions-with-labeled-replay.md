---
schema_version: 1
name: Evaluate verification evidence decisions with labeled replay
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.694Z
updated_at: "2026-12-14T07:05:28.253Z"
feature_id: P2
priority: P2
estimate_hours: 4

dependencies: ["1590"]
---

## 1591. Evaluate verification evidence decisions with labeled replay

### Background

Implements P2 R4 after P13 task 1590 provides the shadow result contract. F97 task 1589 supplies the deterministic baseline. The existing P2 evaluation uses real CLI and ledger wiring with controlled fixture answers, so it proves the evaluation mechanics and cannot establish live maker quality. See apps/cli/tests/commands/decision-evaluation.e2e.test.ts:11 and docs/design/decision-observability-and-adoption.md:434.

**Refine corrections (2026-12-13)**

- Separate controlled wire fixtures from labeled cases scored against an actual maker. Unknown availability and missing labels stay visible in the report.
- Define the comparator as the deterministic certification outcome from 1589 on the identical case. Score model contribution counterfactually on eligible ambiguous cases and never alter completion.

### Requirements

- [ ] R1. Score the deterministic baseline and the candidate on the same independently labeled valid, irrelevant, stale, fabricated, and ambiguous evidence cases. Report false MET, unnecessary blocks, fallbacks, and attributed latency with explicit denominators.
- [ ] R2. Export a repeatable report with case provenance and separate fixture, maker-replay, and passive shadow observations. Keep evaluation out of production reliability. Any future adoption decision must cite the report and name remaining evidence gaps.

### Acceptance Criteria

- [ ] AC1 — Labeled replay and shadow observations inform adoption (req: R1, R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:06.067Z

- Q: What determines whether the decision can advance? A: Compare against independently labeled examples and the deterministic baseline, prioritizing false MET, with unnecessary blocks and latency also reported. A future adoption decision owns any authority change.

#### Q&A entry — 2026-12-14T07:02:51.339Z

- Q: What is the baseline? A: The deterministic result produced by 1589 for the same case. The declared insufficient fallback is also reported when served.
- Q: Can wire fixtures or agreement prove accuracy? A: Fixtures verify the evaluation. Accuracy needs independently labeled evidence and actual maker output.

### Design

**Cases and baseline.** Add task-evidence-support cases beside the existing CLI evaluation fixtures. Each case carries a stable ID, criterion, redacted evidence or fixture receipt, independently authored expected support, and expected deterministic eligibility. Freeze labels before querying any maker. Run task verdict against the same case for the baseline. Exact rejects, foreign/stale proof, and missing executable proof bypass the maker and remain rejected in the counterfactual candidate. For eligible ambiguous rows only, project supports as proposed MET and contradicts or insufficient as held. Compare both outcomes to the label on the same case. Count a proposed MET without a support label agreement as false MET only for a known negative label. Count a held case with a known support label as an unnecessary block. Unlabeled observations do not enter accuracy denominators.

**Evidence and report.** Extend apps/cli/tests/commands/decision-evaluation.e2e.test.ts and use its real CLI plus controlled HTTP fixture for repeatable E2E checks. Reuse its temporary project and isolated decision ledger for replay. Use the existing P2_DECISION_EVAL_DIR export seam for report.json and report.md. Keep case ID and label, gate eligibility, deterministic and candidate outcomes, fallback/source, attributable invocation and model when present, fixture digest, run mode and version. Report eligible, attempted, labeled and fallback denominators, false MET, unnecessary blocks and p50/p95 end-to-end time per mode. Sample passive pipeline records from 1590 separately and treat unlabeled events as latency/fallback observations only.

**Adoption boundary.** Controlled fixture responses test accounting and routing. An actual maker replay requires an available, authorized backend and must use the same frozen redacted cases. Mark live accuracy unmeasured when none ran. Keep reports separate from production counters, and keep verdict policy changes outside this task.

### Plan

1. [R1] Author the redacted cases and labels first, including exact rejects, ambiguous positive and negative cases, and unavailable or low-confidence maker responses. Freeze expected score counts and denominators before implementing the report.
2. [R1, R2] Extend the existing CLI evaluation E2E harness. Verify deterministic baseline and eligible candidate comparisons, fallback accounting, missing labels and export produced through P2_DECISION_EVAL_DIR. Exercise the commands in an isolated test project and assert production logs are not used.
3. [R2] Record the repeatable apps/cli workspace command and report. Where approved maker replay or labeled production observations exist, include their attributable results separately. Otherwise record which adoption evidence is missing.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
