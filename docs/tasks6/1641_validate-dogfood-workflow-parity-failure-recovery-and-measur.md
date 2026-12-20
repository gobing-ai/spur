---
schema_version: 1
name: Validate dogfood workflow parity, failure recovery and measured cost
status: done
template: feature-impl
created_at: 2026-12-20T18:15:23.530Z
updated_at: "2026-12-20T23:07:07.617Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 4

dependencies: ["1640"]
done_forced: "false"
done_reason: unforced close
---

## 1641. Validate dogfood workflow parity, failure recovery and measured cost

### Background

Feature H41 R5; depends on 1640, transitive 1639/1638/1655/1637. Existing report protocol @1.2 estimator uses chars/4 heuristics, unknown chained usage excluded (monitor-ledger.md:106-165); current validateReport shape-only cannot establish invocation/dual sink identity. workflow eval packages/app/src/workflow/pipeline-eval.ts:885-902 runs YAML seeded task; actual legacy direct dogfood baseline separately measured. No D67 candidate yet.

**Refine corrections (2026-12-20)**
- Pair actual legacy/candidate and controlled fixture runs on same real testee/inputs, driver/testee costs separately, estimated context reuse never provider cache measurement, unknown not zero.
- Hard oracle distinguishes validated complete report from successful testee; exact plan/attempt outcomes, dual readback receipt, duplicate labels/partial plan/collision, proof window, same dirty path drift and unknown mutation replay.
- Feature completion owns repo-wide receipt after 1641 done; task-local gate and adoption report now, no circular gate.

### Requirements

- [x] R1. Replay pinned 1638 baseline fixtures through actual integrated source/installed host driver and real shell/skill/workflow testee with equivalent isolated input, runner/model/command identities; record actual step/attempt outcomes, testee/driver gates, model calls, elapsed and usage/cost where observable, raw artifact provenance and digest.
- [x] R2. Require no false complete, no fabricated PASS/FIXED, no duplicate/unknown mutating invocation replay or duplicate task sink, correct explicit admission, testee agent/chain/proof-window/drift/dual-publication identity, no duplicate unchanged gate. Compare measured model/gate counts/p50 and sample count, separate driver/testee observed usage and heuristic estimates, no claim savings without data. Fix attributable failures or record measured tradeoff honestly.
- [x] R3. Verify actual engine and temporary installed adapter, validate/dry-run, composition budget, task-local lint/type/test/rules/bundle/build and applicable CF checks; publish reproducible adoption result and design/budget evidence. Feature verifier after task closes. No external mutations or global install.

### Acceptance Criteria

- [x] AC1 — Dogfood workflow cost and integrity are measured (req: R1, R2, R3)

Verification: paired machine-readable fixture/trace and dual publication/ledger receipts, actual driver/testee counts and cost where observable, source/adapter and task gates.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:28:01.532Z

- Complete report equals testee PASS? No, finalized truthful unresolved results allowed.
- Measured cache improvement guaranteed? No, distinguish heuristic reuse from observed provider usage.
- Feature receipt? After 1641 closes.

### Design

- Inputs docs/reports/workflow-owned-dogfood-baseline.md, .spur/run/H41-baseline/ pinned fixtures and 1639/1640 actual graph/adapter identity. Test actual host driver independent top-level workflow testee and local shell/skill fixtures, no production mutation. Controlled fixture outcomes separate from real model runs. Cases legacy/new mutation gate aliases, default/zero/invalid outer retry, quoted inner flags, unknown testee, unsupported/explicit/omitted testee agent, report-only negatives, complete report with unresolved testee, partial/duplicate/mismatched plan/status/path, cost arithmetic/unknown, same-day slug collision, partial dual publication/crash/recovery, same dirty path content drift, proof-window tracked mirror freeze, --next boundary and chain-follow read-only, exhausted/unchanged/unknown mutation resume, explicit task sink once. Assert actual testee invocation/run IDs and file bytes/receipt, not mocked guard.
- Use actual legacy direct/candidate matched fixture comparisons; workflow eval only for equivalent YAML. At least three matched healthy observations per available surface, record p50/sample count, actual driver/testee model/gate/step/repair counts and elapsed, observed provider usage/cost separately from chars/4 heuristic; unknown chained rows never zero, no causal cache claim. Hard correctness/duplicate operation and gate constraints; explain measured regressions or repair/retest, no theoretical performance claim.
- Artifacts docs/reports/workflow-owned-dogfood-adoption.md and .spur/run/H41-adoption/ paired results/log/trace/digest/repro. Validate workflow/dry-run, actual host testee E2E, bun run validate-commands, plugin-smoke, bun run --filter @gobing-ai/spur build:bundle, bun run spur-check, bun run build and applicable bun run test-cf; actual workflow cost/budget dogfood-pipeline when populated, explicit budget/model stage decision under ADR-115. Feature completion owns spur feature check H41 --verify after 1641 done; preserve completed task 1655. No release/global installation.

### Plan

- [x] Read pinned baseline and current candidate identities/fixture oracle, confirm comparable isolated inputs (R1).
- [x] Execute paired controlled and real testee/driver cases with actual host execution, capture receipts and metrics (R1/R2).
- [x] Resolve attributable defects or record measured tradeoff, rerun affected cases and verify hard evidence constraints (R2).
- [x] Run workflow/plugin/bundle/project task-local gates, publish adoption and handoff feature completion (R3).

### Solution

Goal: replay the 1638 baseline against the integrated 1639/1640 candidate on the actual host driver and gates, record paired parity/recovery/cost evidence and adopt the workflow with honest unmeasured gaps.
Non-goals: real model-driven paired runs, feature-level verification receipt, release or global installation.
Addresses AC1 (R1, R2, R3).

| Site | Change |
| --- | --- |
| `docs/reports/workflow-owned-dogfood-adoption.md:1` | Adoption report: identities, paired admission (34 cases: 20 match / 14 changed-by-design residual mutations), validator 9/9 match, 10 host-driver fixture cases ×3 p50/terminal/artifact facts, collision 3/3 distinct, measured counts/cost table, gates, limitations (no real model run, host contention, spur-check exit-status caveat), reproduction. |
| `.spur/run/H41-adoption/paired-results.json:1` | Machine-readable paired manifest (admission/report rows, workflow samples with samples+p50, collision results, identity incl. workflow sha256). |
| `.spur/run/H41-adoption/gates/` | Gate evidence logs: validate-commands, plugin-smoke, build-bundle, workflow-validate.json (valid true, 0 errors, 2 accepted advisories), workflow-dry-run.json, build, test-cf, spur-check.log (exit 0: lint/typecheck, 49 pre rules, 14,945 pass/0 fail, 3 post rules), focused-tests.log (540 pass/0 fail; subset coverage-threshold exit artifact). |
| `config/pipeline-budgets.json:85` | Add `dogfood-pipeline` budget entry: `modelQueries: 2` (the two host work-item states), `wallClockMs: null`, `tokenCostUsd: null` (unmeasured, unenforced), accepted `agent-run-chars` advisory rationale + 1641 decision note. |
| `packages/app/tests/workflow/replay-matrix.test.ts:76` | Register `dogfood-pipeline` in the canonical replay matrix (no rerun-enter/pause states; initial-state class repeatable). |
| `docs/help/cmd_agent.md:313` | Document the hidden `spur agent dogfood-run` verb and all its flags (docs/help flag-set parity). |
| `docs/help/spur-cli-matrix.md:107` | Agent noun count 11 → 12 with `dogfood-run` named. |
| `packages/app/tests/services/dogfood/workflow.test.ts:393` | Coverage fixtures for ledger/publish edge branches (outer argv forms, blocked plan branches, attempt/route caps, monitor fallback drift, chain-follow N/A, FIXED report branch, publish guard branches) raising `workflow.ts` to the per-file 94.51 % funcs / 91.57 % lines threshold. |
| `packages/app/tests/services/dogfood/workflow-cli.test.ts:154` | Real temp-git runner cycles (healthy chain-follow + proof-window routes, bounded repair cycle, missing-plan routes) covering `workflow-cli.ts` to 100 % funcs / 99.49 % lines. |
| `apps/cli/tests/commands/agent/dogfood.test.ts:103` | CLI transport test for `spur agent dogfood-run` (preflight route plan, usage error) covering `commands/agent/dogfood.ts` to 100 % / 100 %. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-dogfood-adoption.md:14, docs/reports/workflow-owned-dogfood-adoption.md:26 |
| R2 | MET | docs/reports/workflow-owned-dogfood-adoption.md:50, docs/reports/workflow-owned-dogfood-adoption.md:88 |
| R3 | MET | docs/reports/workflow-owned-dogfood-adoption.md:105, config/pipeline-budgets.json:85 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/workflow-run-log-sink.test.ts tests/services/dogfood/admission-residual.test.ts tests/services/dogfood/pipeline-detect.test.ts tests/services/dogfood/workflow-cli.test.ts tests/services/dogfood/workflow.test.ts tests/services/workflow-cancel-external-service.test.ts tests/services/workflow-cancel-external.test.ts tests/services/workflow-catalog-scan.test.ts tests/services/workflow-clean-ops.test.ts tests/services/workflow-engine-continuation-production.test.ts tests/services/workflow-engine-evolution.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-handoff-dispatch.test.ts tests/services/workflow-handoff-production.test.ts tests/services/workflow-host-executor.test.ts tests/services/workflow-inspect-ops.test.ts tests/services/workflow-member-runner.test.ts tests/services/workflow-receipt-claim-race.test.ts tests/services/workflow-resume-ops.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-run-vars.test.ts tests/services/workflow-service.test.ts tests/services/workflow-trace-projection.test.ts tests/services/workflow-worktree-lease.test.ts tests/workflow/dogfood-pipeline.test.ts tests/workflow/replay-matrix.test.ts tests/workflow/workflow-catalog-parity.test.ts tests/workflow/workflow-eval-improvement-e2e.test.ts tests/workflow/workflow-inventory.test.ts tests/workflow/workflow-resolver.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/dogfood.test.ts tests/commands/surface-visibility.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1641

**Scope:** task 1641 validation/adoption diff (adoption report, .spur/run/H41-adoption paired matrix + gate logs, budget/replay-matrix/help-doc docs, coverage fixtures)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture (focus all)
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition | Enforce |
|---|----------|-----------|---------|----------|-------------|---------|
| 1 | P2 (major) | correctness | Earlier `bun run spur-check` exited 1 with 0 failing assertions: per-file 90/90 coverage threshold (`bunfig.toml`) on the newly measured modules `workflow.ts`, `workflow-cli.ts`, `commands/agent/dogfood.ts`. | `bunfig.toml:15` | RESOLVED (coverage fixtures added; per-file 94.51/91.57, 100/99.49, 100/100; full run exit 0, 14,945 pass / 0 fail) | test |
| 2 | P4 (advisory) | correctness | Paired workflow p50 values were observed under host load average ≈ 40–45 and are labeled observed-under-contention; no performance or savings claim is made, and model-driven cost stays unmeasured (null). | `docs/reports/workflow-owned-dogfood-adoption.md:50` | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 | MET | `docs/reports/workflow-owned-dogfood-adoption.md:14` identities; `docs/reports/workflow-owned-dogfood-adoption.md:26` paired admission/validator matrix |
| R2 | MET | `docs/reports/workflow-owned-dogfood-adoption.md:50` host-driver fixture outcomes; `docs/reports/workflow-owned-dogfood-adoption.md:88` measured count/cost comparison |
| R3 | MET | `docs/reports/workflow-owned-dogfood-adoption.md:105` gates; `config/pipeline-budgets.json:85` budget entry |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Dogfood workflow cost and integrity are measured | MET | command | gate test packages/app (PASS) (`gate:test:packages/app`); gate test apps/cli (PASS) (`gate:test:apps/cli`); gate test scripts (PASS) (`gate:test:scripts`); bun run test-pre-check (PASS) (`gate:rules:pre`) |

**Next:** none — approval decision point closes the task; feature completion owns `spur feature check H41 --verify`.

Verdict: PASS

### References

- Feature: H41

### History

- 2026-12-20T22:46:29.947Z todo → wip (system)
- 2026-12-20T23:07:06.024Z wip → testing (system)
- 2026-12-20T23:07:07.609Z testing → done (system)

