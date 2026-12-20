---
schema_version: 1
name: Validate dogfood workflow parity, failure recovery and measured cost
status: todo
template: feature-impl
created_at: 2026-12-20T18:15:23.530Z
updated_at: "2026-12-20T19:28:01.533Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 4

dependencies: ["1640"]
---

## 1641. Validate dogfood workflow parity, failure recovery and measured cost

### Background

Feature H41 R5; depends on 1640, transitive 1639/1638/1655/1637. Existing report protocol @1.2 estimator uses chars/4 heuristics, unknown chained usage excluded (monitor-ledger.md:106-165); current validateReport shape-only cannot establish invocation/dual sink identity. workflow eval packages/app/src/workflow/pipeline-eval.ts:885-902 runs YAML seeded task; actual legacy direct dogfood baseline separately measured. No D67 candidate yet.

**Refine corrections (2026-12-20)**
- Pair actual legacy/candidate and controlled fixture runs on same real testee/inputs, driver/testee costs separately, estimated context reuse never provider cache measurement, unknown not zero.
- Hard oracle distinguishes validated complete report from successful testee; exact plan/attempt outcomes, dual readback receipt, duplicate labels/partial plan/collision, proof window, same dirty path drift and unknown mutation replay.
- Feature completion owns repo-wide receipt after 1641 done; task-local gate and adoption report now, no circular gate.

### Requirements

- [ ] R1. Replay pinned 1638 baseline fixtures through actual integrated source/installed host driver and real shell/skill/workflow testee with equivalent isolated input, runner/model/command identities; record actual step/attempt outcomes, testee/driver gates, model calls, elapsed and usage/cost where observable, raw artifact provenance and digest.
- [ ] R2. Require no false complete, no fabricated PASS/FIXED, no duplicate/unknown mutating invocation replay or duplicate task sink, correct explicit admission, testee agent/chain/proof-window/drift/dual-publication identity, no duplicate unchanged gate. Compare measured model/gate counts/p50 and sample count, separate driver/testee observed usage and heuristic estimates, no claim savings without data. Fix attributable failures or record measured tradeoff honestly.
- [ ] R3. Verify actual engine and temporary installed adapter, validate/dry-run, composition budget, task-local lint/type/test/rules/bundle/build and applicable CF checks; publish reproducible adoption result and design/budget evidence. Feature verifier after task closes. No external mutations or global install.

### Acceptance Criteria

- [ ] AC1 — Dogfood workflow cost and integrity are measured (req: R1, R2, R3)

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

1. Read pinned baseline and current candidate identities/fixture oracle, confirm comparable isolated inputs (R1).
2. Execute paired controlled and real testee/driver cases with actual host execution, capture receipts and metrics (R1/R2).
3. Resolve attributable defects or record measured tradeoff, rerun affected cases and verify hard evidence constraints (R2).
4. Run workflow/plugin/bundle/project task-local gates, publish adoption and handoff feature completion (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H41

### History
