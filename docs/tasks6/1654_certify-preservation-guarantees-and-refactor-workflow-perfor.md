---
schema_version: 1
name: Certify preservation guarantees and refactor workflow performance
status: todo
template: feature-impl
created_at: 2026-12-20T18:17:08.375Z
updated_at: "2026-12-20T19:22:00.696Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1653"]
---

## 1654. Certify preservation guarantees and refactor workflow performance

### Background

Feature D97 R5; depends on 1653 plus 1652/1651/1650/1637. Current workflow eval drives YAML with fixture WBS (packages/app/src/workflow/pipeline-eval.ts:885-902), so direct legacy command comparison requires real matched isolated Git runs. Config/pipeline-budgets.json:4 records stage/cost semantics; existing project gates manifest supplies actual commands.

**Refine corrections (2026-12-20)**
- Pin baseline/candidate fixture and source/adapter identities, actual model/check counts and elapsed/cost with unavailable values explicit; no theoretical speedup.
- Hard preservation oracle includes exact approval, no model verify execution, source/index/scope drift, same-file prior staged/unstaged and earlier applied edits, verified rollback/recheck and interrupted unknown status. No duplicate unchanged gate except purposeful rollback restoration proof where current digest changed.
- Feature-wide receipt follows task completion; task-local gate and adoption evidence belong here, no circular completion dependency.

### Requirements

- [ ] R1. Replay 1650 pinned fixture matrix via actual integrated source workflow/installed adapter, equivalent isolated real Git inputs, check command, model/executor and recorded identities; record actual gate/model/repair counts, outcomes, elapsed and available tokens/cost and artifact digests.
- [ ] R2. Require no false applied/reverted/green, no unapproved or out-of-scope source changes, no test weakening, no prior edit/index loss, no model verify execution, no duplicate unchanged check, one baseline, independent per applied change and verified restored tree after rollback. Compare measured p50/sample counts and cost, resolve regressions or document adoption decision.
- [ ] R3. Execute actual workflow host/subprocess, source/temporary adapter, validate/dry-run and budget, task-local lint/type/test/rules/bundle/build and applicable CF gates; publish paired report and design/budget decision; feature-wide verification after task close. No release/global plugin install.

### Acceptance Criteria

- [ ] AC1 — Refactoring reliability and cost are proven against matched fixtures (req: R1, R2, R3)

Verification: paired machine-readable evidence, actual Git content/index and approval/check/rollback receipts, observed performance and full owning task gate.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:22:00.695Z

- Is speedup guaranteed? Measure; correctness and preservation mandatory.
- Feature-wide verification? After 1654 done, task-local gate owns this task.

### Design

- Use docs/reports/workflow-owned-refactor-baseline.md plus .spur/run/D97-baseline/ fixtures and expected outcomes; landed 1651 schema/1652 graph/1653 adapter evidence. Real isolated Git fixture, exact before/after working tree and index snapshot, controlled check exit independent of model, actual engine/host/subprocess and temporary installed Codex invocation. Cases report-only/red baseline, focus globs and explicit scope, malformed/duplicate conflicting findings, out-of-scope symlink/line, model verify injection, no-prompt auto vs explicit taste yes/reject/headless defer, stale approvals after earlier finding, successful apply, failed check same file prior staged/unstaged and earlier finding, rollback conflict and restored gate red, process interruption before/after mutation, external drift, source-writing check and blocked residual. Assert actual file modes/content/index and report statuses, no mock of guard under test. Unsupported change deferred truthfully.
- Compare actual legacy and candidate direct/host runs with pinned fixture source and adapter/model/config, deterministic expected outputs separately from real model runs. At least three matched healthy observations per available surface, sample/p50, actual full baseline/per-finding/restoration gate count, targeted probes and model calls, elapsed and tokens/cost nullable. Required restoration proof is distinct check of restored current tree, not redundant blind gate. Hard correctness thresholds mandatory; explain measured regression or fix and remeasure.
- Adoption report docs/reports/workflow-owned-refactor-adoption.md and .spur/run/D97-adoption/ machine-readable results, raw trace/digests/repro commands. Validate workflow/dry-run, actual E2E, bun run validate-commands, plugin-smoke, bun run --filter @gobing-ai/spur build:bundle, bun run spur-check, bun run build and applicable test-cf. Existing workflow cost --workflow refactor-pipeline --json and budget when populated; justify model query/budget changes under ADR-115. Feature completion owns spur feature check D97 --verify after task closes. No external writes/global adapter release.

### Plan

1. Consume pinned 1650 baseline and actual 1653 adapter/graph proof, confirm fixture/identity parity (R1).
2. Execute paired actual model and controlled deterministic Git/engine fixtures; collect raw results and metrics (R1/R2).
3. Resolve attributable defects and rerun affected cases; document adoption decision, hard thresholds and measured tradeoffs (R2).
4. Run workflow, plugin, bundle/build and task-local gates, publish adoption report and feature completion handoff (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D97

### History
