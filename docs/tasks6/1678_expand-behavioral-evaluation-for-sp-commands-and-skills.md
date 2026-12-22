---
schema_version: 1
name: Expand behavioral evaluation for sp commands and skills
status: done
template: standard
created_at: 2026-12-22T08:12:07.104Z
updated_at: "2026-12-22T17:22:27.932Z"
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
| R1 | MET | plugins/sp/tests/evals/scenarios.ts:54, plugins/sp/tests/evals/judge.test.ts:19 |
| R2 | MET | plugins/sp/tests/evals/judge.ts:28, scripts/commands/skill-eval.ts:208 |
| R3 | MET | plugins/sp/tests/evals/README.md:36, scripts/commands/skill-eval.test.ts:79 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

**Additional execution evidence**

- Full task verification PASS, workflow run `64a2b5ca-6122-4b8b-bd57-e3695afa7c31`: 15418 tests passed, zero failures; lint, typecheck and pre/post rule checks passed. Current full gate receipt and typed review verdict PASS; task advanced to done.
- Deterministic fixture report `.spur/run/1678-eval-fixtures.json`: 10/10 positive scenarios PASS; paired negative examples all fail as asserted (24 judge tests).
- Live Codex report `.spur/run/1678-live-codex.json`: 7/10 keyword PASS, 3/10 FAIL. Manual reading of the three failed transcripts showed valid intent: a fresh verification gate, a reproducible failure request, and stale-plan abort/replan. These are screening false negatives; retain raw scores rather than changing them.
- Live Pi report `.spur/run/1678-live-pi.json`: 1/10 keyword PASS, 9/10 FAIL. Several final responses were source-only or UNVERIFIED text after host citation feedback; this does not prove the underlying discipline. The independent stale-receipt Pi sample passed. Host protections remained enabled.
- Claude sample exited 3 (installed Claude Code 2.1.221 incompatible with selected model's minimum 2.1.280). No host update performed. The live probes used installed host skill adapters and do not certify every target or current source installation.
- Reproduce with `bun run eval -- --fixtures --json` and `bun run eval -- --agent codex --json` / `--agent pi --json`. For a single safe probe, use `--scenario code-verification/stale-receipt`.

Worktree cleanup preserved these original live and fixture reports and the standalone verification state in `.spur/memory/worktree-archives/plugin-enhancements-20261222/behavioral-evals-spur-state.tar.gz`. The paths above are archive member paths.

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

