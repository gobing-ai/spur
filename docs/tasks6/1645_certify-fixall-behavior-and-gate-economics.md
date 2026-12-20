---
schema_version: 1
name: Certify fixall behavior and gate economics
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:00.227Z
updated_at: "2026-12-20T19:12:01.165Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

dependencies: ["1644"]
---

## 1645. Certify fixall behavior and gate economics

### Background

Feature D68 R5; depends on 1644, transitive 1643/1642/1637. pipeline-eval.ts:885-902 invokes workflow YAML with seeded tasks; legacy direct command must be measured through real invocation. config/pipeline-budgets.json:4 separates definition stages and observed cost. D67 not yet landed.

**Refine corrections (2026-12-20)**
- Pin matched actual command fixtures and adapter/executor identity; compare comparable direct and candidate runs, available metrics only.
- Separate full gates, targeted probes and internal transient retries; healthy one full gate/zero repair and parent zero leaf full gates, no false PASS or scope violation.
- Feature receipt follows task completion; no circular done prerequisite.

### Requirements

- [ ] R1. Replay pinned 1642 fixture matrix against actual integrated candidate on equivalent isolated inputs, runner/model/config and gate command. Record expected/actual verdict, full/targeted gate and model counts, elapsed and available tokens/cost, raw trace and digests.
- [ ] R2. Require no false PASS, scope escape, duplicate unchanged full gate, healthy one full gate and zero repair dispatch, repair-only zero full child gates, bounded attempts, correct custom exit/coverage/no-progress/resume cases. Compare p50 and sample counts at least three healthy observations per available surface; explain regressions or unmeasured data before adoption.
- [ ] R3. Verify real host/subprocess/source and temporary installed adapter, workflow validate/dry-run, composition budget and task-local lint/type/test/rules/build gates; publish measured adoption report, feature-wide receipt after all tasks close.

### Acceptance Criteria

- [ ] AC1 — Fixall repair economy is measured against the baseline (req: R1, R2, R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D68

### History
