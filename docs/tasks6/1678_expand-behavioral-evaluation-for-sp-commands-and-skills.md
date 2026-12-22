---
schema_version: 1
name: Expand behavioral evaluation for sp commands and skills
status: done
template: standard
created_at: 2026-12-22T08:12:07.104Z
updated_at: "2026-12-22T17:50:38.228Z"
feature_id: I34

done_forced: "false"
done_reason: unforced close
---

## 1678. Expand behavioral evaluation for sp commands and skills

### Background

Captured from the creation title: "Expand behavioral evaluation for sp commands and skills".

### Requirements

- [x] R1. Extend the eval corpus with safe response-only pressure scenarios for missing native invocation, stale CLI flags, stale gate evidence, quota recovery, parallel conflicts, missing action bindings, unsupported findings, stale feature restructure plans and adversarial task text (`plugins/sp/tests/evals/scenarios.ts`).
- [x] R2. Require all mandatory evidence markers when a scenario has multiple independent obligations, reject forbidden markers, and report missing markers (`plugins/sp/tests/evals/judge.ts`, `scripts/commands/skill-eval.ts`).
- [x] R3. Every scenario has a unique ID and one positive and negative fixture; fixture provenance and limitations are explicit; deterministic and opt-in live execution remain distinct (`plugins/sp/tests/evals/judge.test.ts`, `plugins/sp/tests/evals/README.md`, `scripts/commands/skill-eval.test.ts`).

### Acceptance Criteria

- [x] AC1 — Plugin behavior is regression-tested under pressure (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the existing keyword evaluator with optional requiredAll for conjunctions and a missing-marker diagnostic. Keep existing requiredAny/forbidden semantics and runner exit contract. New scenarios are synthetic response-only examples, not live host receipts; positive and unsafe negative fixtures verify the judge. No subprocess execution inside scenario prompts; the live runner itself remains opt-in.

### Plan

- [x] Add red regression assertions for scenario inventory, fixture bijection and conjunctive markers.
- [x] Add pressure scenarios, fixtures and conjunctive marker checks; document provenance.
- [x] Run fixture evaluation end-to-end and relevant tests/type checks.

### Solution

- `plugins/sp/tests/evals/scenarios.ts`: nine synthetic positive/negative pressure scenarios, marked as synthetic; accept equivalent full-check/full-verification-gate wording while still requiring stale receipt and tree B.
- `plugins/sp/tests/evals/judge.ts`: require every declared mandatory evidence marker, expose missing markers, preserve alternatives and forbidden assertions.
- `plugins/sp/tests/evals/judge.test.ts`: corpus inventory and fixture bijection, conjunctive obligations and false-negative regression checks.
- `scripts/commands/skill-eval.ts` and `scripts/commands/skill-eval.test.ts`: targeted scenario selection, explicit executor selection, unknown-target rejection before spawn, JSON report and missing markers.
- `plugins/sp/tests/evals/README.md`: fixture provenance, live execution commands and keyword screening limitations.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/tests/evals/scenarios.ts:65, plugins/sp/tests/evals/judge.test.ts:15 |
| R2 | MET | plugins/sp/tests/evals/judge.ts:24, scripts/commands/skill-eval.ts:129, plugins/sp/tests/evals/judge.test.ts:41 |
| R3 | MET | plugins/sp/tests/evals/judge.test.ts:33, plugins/sp/tests/evals/judge.test.ts:68, plugins/sp/tests/evals/README.md:25, scripts/commands/skill-eval.test.ts:118 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:16:31.348Z backlog → todo (system)
- 2026-12-22T08:16:31.782Z todo → wip (system)
- 2026-12-22T08:24:37.502Z wip → testing (system)
- 2026-12-22T08:29:42.699Z testing → done (system)

