---
schema_version: 1
name: Service qualified workflow comparisons at a clean top-level boundary
status: done
template: feature-impl
created_at: 2026-12-04T21:16:43.184Z
updated_at: "2026-12-06T17:14:10.527Z"
feature_id: I68
priority: P2
tags:
  - measured-improvement
  - workflow-eval
estimate_hours: 10

dependencies: ["1534"]
done_forced: "false"
done_reason: unforced close
---

## 1542. Service qualified workflow comparisons at a clean top-level boundary

### Background

I68 needs an actual clean top-level comparator boundary with immutable request/receipt identity. Implements: R1 — Service comparison only at a supported top-level boundary; R2 — Execute the frozen candidate workflow and fixtures; R3 — Gate repeated timing gains on real correctness; R6 — Refuse foreign or changed evidence and preserve unknown cost; R7 — Preserve legacy evaluation and installed experiment operation. Existing assertNotNested at packages/app/src/workflow/pipeline-eval.ts:845 checks the eval-descendant marker, HEAD worktrees start at :397, checkout CLI fallback is :103, and splitPassRate at :241 counts exits only. Those facts do not prove candidate execution or hard correctness.

Depends on I64 task 1534 (todo); preserve its separate active worktree and consume delivered request/config seams. ADR-159 is accepted design, not delivered behavior. Public existing-verb request mode is proposed by the auto-approved I68 design; no new noun/comparator/provider is required.

Rubric: parent E22 D2 L3 C1 R1 = 29, force split above 16h into top-level servicing and parent-loop integration. This child E10 D1 L3 C1 R1 = 16. Exceeds the usual 8h target because request validation, actual candidate loading and evidence publication share one inseparable trust/recovery boundary; below the 16h force-split limit. No separate schema/testing/packaging task.

### Requirements

- [x] R1. Add strict request/receipt schemas and proposed --improvement-request mode to existing workflow eval, refusing nested/known workflow-child callers and invalid parent/request context before worktree or fixture spending without removing markers.
- [x] R2. Reuse existing comparator execution with pinned source ref, explicit installed CLI argv and frozen candidate/config/fixture overlays, proving actual resolved workflow/fixture/comparator identities for every observation.
- [x] R3. Validate complete repeated observations, native PASS verdicts and required gates; compute the declared raw wall-time aggregation and variability while preserving partial cost as unknown.
- [x] R4. Use an exclusive immutable request claim and atomically published receipt, blocking ambiguous servicing crashes or conflicting replays rather than rerunning fixtures; retain owned cleanup evidence.
- [x] R5. Preserve legacy direct eval output/behavior and deliver real installed/native positive and refusal proof from a genuine clean host, with no source adoption.

### Acceptance Criteria

- [x] AC1 — Service comparison only at a supported top-level boundary (req: R1)
- [x] AC2 — Execute the frozen candidate workflow and fixtures (req: R2)
- [x] AC3 — Gate repeated timing gains on real correctness (req: R3)
- [x] AC4 — Refuse foreign or changed evidence and preserve unknown cost (req: R3;R4)
- [x] AC5 — Preserve legacy evaluation and installed experiment operation (req: R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Implement docs/design/workflow-eval-improvement.md §§3–5 and 7, plus ADR-159. Config owns WorkflowEvalMeasurementRequest/Receipt and bindings; app workflow/improvement/workflow-eval/{request,service,receipt}.ts owns servicing. Existing pipeline-eval.ts retains fixture/worktree/pipeline/verdict mechanics with optional typed request context; existing eval CLI performs actual candidate capability preflight and supplies installed argv. Use stable fixture/repetition/native child ids and actual resolved workflow digest, not HEAD/source intent. Exclusive claim create blocks duplicate or abandoned claims; published receipts bind all consumed files.

Decisions: no comparator copy, marker scrub, replacement engine, cost metric, queue/daemon or automatic retry after uncertain fixture execution. A fast incorrect candidate may have real timing with passed:false. Missing/malformed observations have no successful score. The following task supplies real parent pending requests; service qualification can use strict test parent/request fixtures without pretending they are delivered loop integration.

### Plan

1. After 1534 completes, inspect its delivered config/contract/facade interfaces and existing comparator/preflight callers; establish an actual clean host for positive proof, retaining any pipeline-context handoff blocker.
2. Before production edits write packages/app/tests/workflow/improvement/workflow-eval/{request,receipt,service,pause}.test.ts (+ service.heavy.test.ts) and CLI request-mode cases: nested origin, wrong parent, candidate substitution, pinned ref/fixtures, capability failure, duplicate/abandoned claim, incomplete observations, bad gates, timeout and cleanup.
3. Add strict request/receipt handling and optional comparator context without changing legacy record meaning; overlay actual candidate/support/config into owned worktrees and pass explicit installed CLI argv.
4. Add proposed request CLI mode with exclusive grammar, guard/preflight before spending, native child identity evidence and atomic receipt publication; preserve unknown cost and existing direct eval.
5. Run an installed temporary-project comparison from the clean host using distinct good/bad workflows; retain exact commands, hashes, actual child traces, raw reports/observations and negative cleanup evidence. Never clear markers to manufacture a root.
6. Run focused owning-workspace checks and task gates. Keep delivery incomplete if clean-host positive proof is unavailable; hand strict request/receipt and failure contracts to the loop task.

### Solution

Delivered in commits 78c515e86 (CLI mode), c42d808ba (servicing) and 1c6c64497 (domain analytics); completed in this change set (test split, coverage, lane manifest).

- R1 boundary: `serviceWorkflowEvalRequest` at packages/app/src/workflow/improvement/workflow-eval/service.ts:76 refuses `WORKFLOW_EVAL_ORIGIN_MARKERS` (service.ts:28) and bad parent/request identity before any worktree or fixture spend, and never clears a marker. CLI `--improvement-request` at apps/cli/src/commands/workflow/eval.ts:59-125,140-148 is exclusive with legacy operands (exit 2), runs the real capability preflight and passes the installed argv.
- R1/R2 request: `writeWorkflowEvalRequest`/`loadWorkflowEvalRequest` at packages/app/src/workflow/improvement/workflow-eval/request.ts:89,177. Ids are deterministic (request.ts:55), paths are managed (request.ts:36,41), and candidate/support/config/fixture bytes are frozen and hash-checked (`hash-mismatch` on drift).
- R2 execution: `runEvalRequest` in packages/app/src/workflow/pipeline-eval.ts copies the frozen overlay into owned worktrees at the pinned ref (pipeline-eval.ts:430-441). It gives every child a stable `--run-id` and records the resolved definition digest per observation (pipeline-eval.ts:533,620 via domain `readRunDefinitionDigest`). An injectable `comparator` seam is in service.ts.
- R3 aggregation: `aggregateWorkflowEvalObservations` at packages/app/src/workflow/improvement/workflow-eval/receipt.ts:60 needs complete repetitions, native PASS verdicts and the required gates; the score is the raw wall-time median plus spread. Partial cost stays unknown (`WORKFLOW_EVAL_COST_LIMITATION`, receipt.ts:20).
- R4 claim/receipt: an exclusive `claim.json` is written before spending, and the receipt is published atomically (receipt.ts:127). A replay returns `replayed`; an uncertain mid-run comparator failure publishes a refused receipt and is never rerun. Owned worktree cleanup warnings are retained.
- R5: legacy direct eval is unchanged (existing eval.test.ts cases). The installed clean-host proof is docs/report/2026-12-05-workflow-eval-clean-host/ (run.sh, README, run/ with provenance, requests, receipts and refusals).

Tests (written against the contract; the old workflow-eval-request-e2e files were split into owning-module tests):
packages/app/tests/workflow/improvement/workflow-eval/{request,receipt,service,pause}.test.ts, service.heavy.test.ts (real git worktrees and `spur workflow run` children; serial heavy lane in config/test-lanes.json), packages/app/tests/workflow/pipeline-eval.test.ts (request-mode comparator), apps/cli/tests/commands/workflow/eval.test.ts (exclusivity, refusal codes, nested origin, serviced JSON/text output).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/improvement/workflow-eval/service.ts:28`, `packages/app/src/workflow/improvement/workflow-eval/service.ts:76`, `apps/cli/src/commands/workflow/eval.ts:59`; tests `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:100`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:110`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:116`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:126`, `apps/cli/tests/commands/workflow/eval.test.ts:326`, `apps/cli/tests/commands/workflow/eval.test.ts:349` |
| R2 | MET | `packages/app/src/workflow/improvement/workflow-eval/request.ts:89`, `packages/app/src/workflow/pipeline-eval.ts:430`, `packages/app/src/workflow/pipeline-eval.ts:620`; tests `packages/app/tests/workflow/improvement/workflow-eval/request.test.ts:80`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:156`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:186`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:193`, `packages/app/tests/workflow/improvement/workflow-eval/service.heavy.test.ts:79`, `packages/app/tests/workflow/pipeline-eval.test.ts:704` |
| R3 | MET | `packages/app/src/workflow/improvement/workflow-eval/receipt.ts:60`, `packages/app/src/workflow/improvement/workflow-eval/receipt.ts:20`; tests `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:42`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:53`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:65`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:75`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:93`, `packages/app/tests/workflow/improvement/workflow-eval/service.heavy.test.ts:112` |
| R4 | MET | `packages/app/src/workflow/improvement/workflow-eval/receipt.ts:127`; tests `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:203`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:210`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:218`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:248`, `packages/app/tests/workflow/improvement/workflow-eval/service.heavy.test.ts:120` |
| R5 | MET | legacy eval cases `apps/cli/tests/commands/workflow/eval.test.ts:83`, `apps/cli/tests/commands/workflow/eval.test.ts:137` unchanged and green; installed clean-host proof `docs/report/2026-12-05-workflow-eval-clean-host/README.md` (run.sh, run/provenance.txt) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Service comparison only at a supported top-level boundary | MET | test | `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:100`, `apps/cli/tests/commands/workflow/eval.test.ts:349`, `apps/cli/tests/commands/workflow/eval.test.ts:326` |
| Execute the frozen candidate workflow and fixtures | MET | test | `packages/app/tests/workflow/improvement/workflow-eval/service.heavy.test.ts:79`, `packages/app/tests/workflow/improvement/workflow-eval/request.test.ts:80`, `packages/app/tests/workflow/pipeline-eval.test.ts:704` |
| Gate repeated timing gains on real correctness | MET | test | `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:65`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:75`, `packages/app/tests/workflow/improvement/workflow-eval/service.heavy.test.ts:112` |
| Refuse foreign or changed evidence and preserve unknown cost | MET | test | `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:163`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:210`, `packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:218`, `packages/app/tests/workflow/improvement/workflow-eval/receipt.test.ts:102` |
| Preserve legacy evaluation and installed experiment operation | MET | command | `docs/report/2026-12-05-workflow-eval-clean-host/run.sh` installed-tarball run (README Results); legacy `apps/cli/tests/commands/workflow/eval.test.ts:137`; spur-check exit 0 (13939 pass / 0 fail, per-file coverage gate clean); test:heavy exit 0 (73+89 pass / 0 fail) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-06T17:10:27.029Z todo → wip (system)
- 2026-12-06T17:10:28.129Z wip → testing (system)
- 2026-12-06T17:12:01.143Z testing → wip (system)
- 2026-12-06T17:14:08.340Z wip → testing (system)
- 2026-12-06T17:14:10.435Z testing → done (system)

