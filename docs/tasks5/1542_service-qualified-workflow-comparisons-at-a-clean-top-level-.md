---
schema_version: 1
name: Service qualified workflow comparisons at a clean top-level boundary
status: todo
template: feature-impl
created_at: 2026-12-04T21:16:43.184Z
updated_at: "2026-12-04T21:17:04.092Z"
feature_id: I68
priority: P2
tags:
  - measured-improvement
  - workflow-eval
estimate_hours: 10

dependencies: ["1534"]
---

## 1542. Service qualified workflow comparisons at a clean top-level boundary

### Background

I68 needs an actual clean top-level comparator boundary with immutable request/receipt identity. Implements: R1 — Service comparison only at a supported top-level boundary; R2 — Execute the frozen candidate workflow and fixtures; R3 — Gate repeated timing gains on real correctness; R6 — Refuse foreign or changed evidence and preserve unknown cost; R7 — Preserve legacy evaluation and installed experiment operation. Existing assertNotNested at packages/app/src/workflow/pipeline-eval.ts:845 checks the eval-descendant marker, HEAD worktrees start at :397, checkout CLI fallback is :103, and splitPassRate at :241 counts exits only. Those facts do not prove candidate execution or hard correctness.

Depends on I64 task 1534 (todo); preserve its separate active worktree and consume delivered request/config seams. ADR-159 is accepted design, not delivered behavior. Public existing-verb request mode is proposed by the auto-approved I68 design; no new noun/comparator/provider is required.

Rubric: parent E22 D2 L3 C1 R1 = 29, force split above 16h into top-level servicing and parent-loop integration. This child E10 D1 L3 C1 R1 = 16. Exceeds the usual 8h target because request validation, actual candidate loading and evidence publication share one inseparable trust/recovery boundary; below the 16h force-split limit. No separate schema/testing/packaging task.

### Requirements

- [ ] R1. Add strict request/receipt schemas and proposed --improvement-request mode to existing workflow eval, refusing nested/known workflow-child callers and invalid parent/request context before worktree or fixture spending without removing markers.
- [ ] R2. Reuse existing comparator execution with pinned source ref, explicit installed CLI argv and frozen candidate/config/fixture overlays, proving actual resolved workflow/fixture/comparator identities for every observation.
- [ ] R3. Validate complete repeated observations, native PASS verdicts and required gates; compute the declared raw wall-time aggregation and variability while preserving partial cost as unknown.
- [ ] R4. Use an exclusive immutable request claim and atomically published receipt, blocking ambiguous servicing crashes or conflicting replays rather than rerunning fixtures; retain owned cleanup evidence.
- [ ] R5. Preserve legacy direct eval output/behavior and deliver real installed/native positive and refusal proof from a genuine clean host, with no source adoption.

### Acceptance Criteria

- [ ] AC1 — Service comparison only at a supported top-level boundary (req: R1)
- [ ] AC2 — Execute the frozen candidate workflow and fixtures (req: R2)
- [ ] AC3 — Gate repeated timing gains on real correctness (req: R3)
- [ ] AC4 — Refuse foreign or changed evidence and preserve unknown cost (req: R3;R4)
- [ ] AC5 — Preserve legacy evaluation and installed experiment operation (req: R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/workflow-eval-improvement.md §§3–5 and 7, plus ADR-159. Config owns WorkflowEvalMeasurementRequest/Receipt and bindings; app workflow/improvement/workflow-eval/{request,service,receipt}.ts owns servicing. Existing pipeline-eval.ts retains fixture/worktree/pipeline/verdict mechanics with optional typed request context; existing eval CLI performs actual candidate capability preflight and supplies installed argv. Use stable fixture/repetition/native child ids and actual resolved workflow digest, not HEAD/source intent. Exclusive claim create blocks duplicate or abandoned claims; published receipts bind all consumed files.

Decisions: no comparator copy, marker scrub, replacement engine, cost metric, queue/daemon or automatic retry after uncertain fixture execution. A fast incorrect candidate may have real timing with passed:false. Missing/malformed observations have no successful score. The following task supplies real parent pending requests; service qualification can use strict test parent/request fixtures without pretending they are delivered loop integration.

### Plan

1. After 1534 completes, inspect its delivered config/contract/facade interfaces and existing comparator/preflight callers; establish an actual clean host for positive proof, retaining any pipeline-context handoff blocker.
2. Before production edits write packages/app/tests/workflow/workflow-eval-request-e2e.test.ts and CLI request-mode cases: nested origin, wrong parent, candidate substitution, pinned ref/fixtures, capability failure, duplicate/abandoned claim, incomplete observations, bad gates, timeout and cleanup.
3. Add strict request/receipt handling and optional comparator context without changing legacy record meaning; overlay actual candidate/support/config into owned worktrees and pass explicit installed CLI argv.
4. Add proposed request CLI mode with exclusive grammar, guard/preflight before spending, native child identity evidence and atomic receipt publication; preserve unknown cost and existing direct eval.
5. Run an installed temporary-project comparison from the clean host using distinct good/bad workflows; retain exact commands, hashes, actual child traces, raw reports/observations and negative cleanup evidence. Never clear markers to manufacture a root.
6. Run focused owning-workspace checks and task gates. Keep delivery incomplete if clean-host positive proof is unavailable; hand strict request/receipt and failure contracts to the loop task.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
