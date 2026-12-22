---
schema_version: 1
name: Expand behavioral evaluation for sp commands and skills
status: testing
template: standard
created_at: 2026-12-22T08:12:07.104Z
updated_at: "2026-12-22T08:24:37.502Z"
feature_id: I34

---

## 1678. Expand behavioral evaluation for sp commands and skills

### Background

Captured from the creation title: "Expand behavioral evaluation for sp commands and skills".

### Requirements

- [ ] R1. Extend the eval corpus with safe response-only pressure scenarios for missing native invocation, stale CLI flags, stale gate evidence, quota recovery, parallel conflicts, missing action bindings, unsupported findings, stale feature restructure plans and adversarial task text (`plugins/sp/tests/evals/scenarios.ts`).
- [ ] R2. Require all mandatory evidence markers when a scenario has multiple independent obligations, reject forbidden markers, and report missing markers (`plugins/sp/tests/evals/judge.ts`, `scripts/commands/skill-eval.ts`).
- [ ] R3. Every scenario has a unique ID and one positive and negative fixture; fixture provenance and limitations are explicit; deterministic and opt-in live execution remain distinct (`plugins/sp/tests/evals/judge.test.ts`, `plugins/sp/tests/evals/README.md`, `scripts/commands/skill-eval.test.ts`).

### Acceptance Criteria

- [ ] AC1 — Plugin behavior is regression-tested under pressure (req: R1, R2, R3)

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

- PASS: plugin eval judge — 24 tests, zero failures.
- PASS: runner suite — 12 tests, zero failures; scoped coverage runner functions 100%, lines 94.03%.
- PASS: deterministic report, 10/10 scenarios with positive fixtures; negative fixtures all rejected in judge suite. Reproduce with `bun run eval -- --fixtures --json`.
- PASS: scoped Biome, scripts and plugin TypeScript checks, 40 command wrapper validations.
- Live stale-receipt sample: Pi PASS (run 290eb8af-8050-462b-9f5e-f342508b5147). Two Codex runs had keyword false negatives despite correct decisions; the explicit tree-B and full check/verification gate criterion now passes both saved transcripts (ca5e5a51-7345-445c-873b-1b8dc0fb85da, 18f2c9b3-d35c-422a-94ca-cae92f928e04). Claude run 358fb86d-28d4-4193-8367-2155d52436ca failed due installed version 2.1.221 needing 2.1.280 or newer for selected model. No host toolchain changed.
- Comprehensive live Codex and Pi scenario runs in progress; record actual results separately. Fixture outcomes alone are not behavioral measurements.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:16:31.348Z backlog → todo (system)
- 2026-12-22T08:16:31.782Z todo → wip (system)
- 2026-12-22T08:24:37.502Z wip → testing (system)

