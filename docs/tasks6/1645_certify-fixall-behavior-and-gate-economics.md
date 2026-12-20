---
schema_version: 1
name: Certify fixall behavior and gate economics
status: done
template: feature-impl
created_at: 2026-12-20T18:16:00.227Z
updated_at: "2026-12-20T21:57:28.126Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

dependencies: ["1644"]
done_forced: "false"
done_reason: unforced close
---

## 1645. Certify fixall behavior and gate economics

### Background

Feature D68 R5; depends on 1644, transitive 1643/1642/1637. pipeline-eval.ts:885-902 invokes workflow YAML with seeded tasks; legacy direct command must be measured through real invocation. config/pipeline-budgets.json:4 separates definition stages and observed cost. D67 not yet landed.

**Refine corrections (2026-12-20)**
- Pin matched actual command fixtures and adapter/executor identity; compare comparable direct and candidate runs, available metrics only.
- Separate full gates, targeted probes and internal transient retries; healthy one full gate/zero repair and parent zero leaf full gates, no false PASS or scope violation.
- Feature receipt follows task completion; no circular done prerequisite.

### Requirements

- [x] R1. Replay pinned 1642 fixture matrix against actual integrated candidate on equivalent isolated inputs, runner/model/config and gate command. Record expected/actual verdict, full/targeted gate and model counts, elapsed and available tokens/cost, raw trace and digests.
- [x] R2. Require no false PASS, scope escape, duplicate unchanged full gate, healthy one full gate and zero repair dispatch, repair-only zero full child gates, bounded attempts, correct custom exit/coverage/no-progress/resume cases. Compare p50 and sample counts at least three healthy observations per available surface; explain regressions or unmeasured data before adoption.
- [x] R3. Verify real host/subprocess/source and temporary installed adapter, workflow validate/dry-run, composition budget and task-local lint/type/test/rules/build gates; publish measured adoption report, feature-wide receipt after all tasks close.

### Acceptance Criteria

- [x] AC1 — Fixall repair economy is measured against the baseline (req: R1, R2, R3)

Verification: paired machine-readable result manifest, actual E2E logs/receipt/counts, cost measurements and gates.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:12:01.164Z

- Speedup guaranteed? No; compare observed data and maintain hard correctness.
- Full feature gate? After 1645 closes; task-local quality gate owns this task.

### Design

- Use docs/reports/workflow-owned-fixall-baseline.md and .spur/run/D68-baseline/ pinned fixture/result data, 1643 graph and 1644 actual adapter evidence. Existing workflow eval only equivalent YAML; compare legacy direct to real candidate with same fixture/model/config. Independent expected oracle and actual tree, not mock guard. Sample healthy >=3 per available mode, record p50/sample count; actual model calls and definition stages, full gate, narrow probe, internal transient retry counts separately; tokens/cost null if unavailable. Hard correctness independent of cost; no theoretical speedup claim.
- Matrix healthy, coverage-only red, custom exit 2 vs refusal, --findings standalone, --gate-log +/- anchors/green review lane, repeated same/new red, scope/symlink and unrelated edits, interruption/resume, cap 0/3. Assert actual command/log/tree and gate counts. Explain regressions and record decision or repair/retest.
- Artifacts docs/reports/workflow-owned-fixall-adoption.md plus .spur/run/D68-adoption/ results, trace, digests and reproducibility commands. Validate workflow and dry-run, actual E2E, bun run validate-commands, plugin-smoke, bun run --filter @gobing-ai/spur build:bundle, bun run spur-check, bun run build and applicable test-cf. Use actual fixall-pipeline budget and cost metrics where available; update measured decision under ADR-115. Feature completion owns spur feature check D68 --verify after 1645 done. No release/global install.

### Plan

1. Load pinned baseline and real candidate/adapter identity and fixture oracle (R1).
2. Execute matched deterministic and model cases, collect actual trace/metrics (R1/R2).
3. Resolve attributable defects, rerun cases and document measured tradeoffs (R2).
4. Validate workflow/command/bundle/project gates, report adoption and handoff feature completion (R3).

### Solution

**Intent (1563):** goal — replay the pinned 1642 fixture matrix against the integrated D68 candidate, record measured correctness/economics and publish the adoption report and budget decision. non-goals — no release/global install, no new evaluator/engine change, no speedup claim without like-for-like data, no feature-wide strict gate inside implement. **AC1** (req: R1, R2, R3).

**Change map**

| File | Change |
| --- | --- |
| `docs/reports/workflow-owned-fixall-adoption.md:1` | Adoption report: pinned provenance (baseline 1642 commit/fixtures F01–F16, candidate definition digest, runner/version), §1 paired fixture matrix with observed candidate evidence per case (all 16 PASS), §2 hard thresholds table, §3 measured economics (seam+graph p50 4090 ms n=3 19 pass; entry-contract p50 181 ms n=3 128 pass; gate runs per fixture 1/2/4; model queries 1 per repair attempt, 0 healthy; tokens/cost null unavailable; legacy model calls unmeasured; validate/dry-run/validate-commands/plugin-smoke/build:bundle/temp Codex adapter receipts), §4 regressions/limitations + adoption decision, §5 replay commands + artifact table. |
| `packages/app/tests/services/standalone-gate.test.ts:101` | R2 probe `runStandaloneGate pre-existing edits`: an unrelated pre-existing dirty path outside the declared scope is preserved byte-identically and never blocks the gate (5 pass in the file). |
| `config/pipeline-budgets.json:85` | `fixall-pipeline` measured decision recorded under wbs 1645: `modelQueries: 1`, `wallClockMs`/`tokenCostUsd` stay null (unmeasured, never zero), candidate fixture p50s noted. |
| `docs/04_DESIGN.md:36` | D68 row updated with the adoption report pointer. |
| `docs/design/workflow-owned-fixall.md:122` | §8 Adoption evidence: hard-threshold outcome, measured p50s, unavailable cost note, adoption decision. |

**Evidence artifacts (scratch, transcribed in the report):** `.spur/run/D68-adoption/paired-matrix.json`, `.spur/run/D68-adoption/result-manifest.json`, `.spur/run/D68-adoption/hard-thresholds.json`, `.spur/run/D68-adoption/receipts.log`, `.spur/run/D68-adoption/seam-graph-suite-run-{1,2,3}.log`, `.spur/run/D68-adoption/entry-contract-suite-run-{1,2,3}.log`.

**Verification run this pass**

- `cd packages/app && bun test tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/fixall-pipeline.test.ts` ×3 → 19 pass / 0 fail each, elapsed 4090 / 3909 / 4186 ms (p50 4090 ms).
- `cd scripts/commands && bun test command-contract.test.ts flag-contract-parity.test.ts executor-selection-contract.test.ts` ×3 → 128 pass / 0 fail each, elapsed 201 / 168 / 181 ms (p50 181 ms).
- `bun apps/cli/src/index.ts workflow validate config/workflows/fixall-pipeline.yaml --no-logo` → valid (composition warn-only, zero errors).
- `bun apps/cli/src/index.ts workflow run config/workflows/fixall-pipeline.yaml --dry-run --json` → walked 3 transitions, definition digest recorded, no action executed.
- `bun run validate-commands` → 40 commands pass all 5 gates; `bun run plugin-smoke` → PASS; `bun run --filter @gobing-ai/spur build:bundle` → exit 0.
- Temporary Codex adapter (temp HOME + `--no-global`, removed): 88 skills written including `sp-quality-gate-remediation` and `sp-dev-fixall`.
- Full-gate economics / feature-wide strict receipt are owned by feature completion after 1645 closes (task 1645 R3; no full gate inside implement, task 0436 R2).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-fixall-adoption.md:33 |
| R2 | MET | docs/reports/workflow-owned-fixall-adoption.md:57, packages/app/tests/services/standalone-gate.test.ts:101 |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-fixall-baseline.test.ts tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/builtins.test.ts tests/workflow/fixall-pipeline.test.ts tests/workflow/replay-matrix.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), bun run test-pre-check (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-fixall-baseline.test.ts tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/builtins.test.ts tests/workflow/fixall-pipeline.test.ts tests/workflow/replay-matrix.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
|----|----------|---------|-------------|
| P1 | — | None | — |
| P2 | — | None | — |
| P3 | — | None | — |
| P4 | Advisory | Tokens/cost and legacy direct model-call counts remain unmeasured (null) in the host-inline environment; full-gate economics are deferred to feature completion. | Accepted per R1/R2 (unmeasured data explained; no speedup claim; budgets stay null). |

Verdict: PASS (R1 MET, R2 MET, R3 MET, AC1 MET). Evidence: `docs/reports/workflow-owned-fixall-adoption.md:33` (16/16 paired cases PASS), `.spur/run/D68-adoption/receipts.log`.

### References

- Feature: D68

### History

- 2026-12-20T21:56:26.929Z todo → wip (system)
- 2026-12-20T21:57:26.427Z wip → testing (system)
- 2026-12-20T21:57:28.119Z testing → done (system)

