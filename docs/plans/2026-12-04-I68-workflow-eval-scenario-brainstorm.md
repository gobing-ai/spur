---
kind: plan
title: Workflow evaluation at an external measurement boundary
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I68, I64, I621]
tags: [brainstorm, I68, workflow]
needs_design: true
run_id: 0e62f3b3-2fef-477a-ace4-5fec1f449084
---

# Workflow evaluation at an external measurement boundary

## 1. Objective and outcome
Plan I68 as an optional workflow-eval scenario for the existing measured loop. The comparator must run at a clean top-level boundary. Parent requests and external receipts make that boundary observable; no guard flags are removed and no workflow graph is recursively inlined.

## 2. Premises and dependencies
The concrete nesting guard checks SPUR_EVAL_PIPELINE_ACTIVE (packages/app/src/workflow/pipeline-eval.ts:845); this is narrower than an attestation that any arbitrary caller is top-level. Current eval creates HEAD worktrees (:397), uses a checkout fallback (:103), and exit-only split rates (:241), so candidate/installed/correctness qualification needs explicit work. Current immediate score parsing is packages/app/src/workflow/actions/measured-improvement.ts:462; pending receipt handling is proposed. I64 task 1534 is todo by direct task lookup. Its separate implementation worktree is preserved.

## Design Summary
Freeze a measurement request for one snapshot/split/repetition. Pause the parent at the exact measurement operation. A proposed request mode of the existing workflow eval verb validates the request, independently preflights the actual candidate, evaluates frozen bytes through the same comparator, and atomically publishes an identity-bound receipt. Typed native continue re-enters the pending operation and consumes the receipt once. The first supported score is repeated fixture wall time with strict per-record correctness; legacy variance/pass-rate labels and incomplete cost windows are not acceptance evidence.

## 3. Options and decision
1. Invoke comparator inside the evaluator: smallest code path, but breaks the supported boundary.
2. External immutable requests/receipts using the existing comparator: selected; explicit host servicing pays a handoff cost for safe composition.
3. New optimizer/comparator or background broker: unnecessary ownership and runtime expansion.

## 4. Sequence and verification
Freeze schemas, guard behavior, actual candidate overlays and pause/re-entry in [the design](../design/workflow-eval-improvement.md). Plan two cohesive deliverables: top-level qualified servicing and loop/profile integration. Test actual native fixture workflows, installed packaging, foreign/replayed receipts and interrupted comparator claims. Stop at planning handoff.

Self-review: existing guard semantics are stated precisely, not overstated. A generic continue skips entry by default and cannot be treated as measurement consumption. Actual fixture verdicts and gates, not exit-only split rates, decide correctness. Unknown complete cost remains unknown. Ambiguous comparator crashes block rather than resubmit; v1 does not promise unattended campaign integration or auto-adoption.

## 5. Planning outcome and verification

Native idea-pipeline run `0e62f3b3-2fef-477a-ace4-5fec1f449084` reached terminal `handoff`, reused
I68 and created two ordered tasks:

| Task | Deliverable | Estimate | Prerequisite |
| --- | --- | --- | --- |
| [1542](../tasks5/1542_service-qualified-workflow-comparisons-at-a-clean-top-level-.md) | Qualified clean top-level comparator request servicing | 10h | 1534 |
| [1543](../tasks5/1543_integrate-workflow-eval-receipts-with-measured-loop-pause-an.md) | Measured-loop profile and typed pause/re-entry | 12h | 1542 |

Parent rubric E22 D2 L3 C1 R1 = 29 requires decomposition above 16 hours; child scores are 16 and
18. Each stays below the 16-hour force-split size. The estimates exceed the usual 8-hour target
because actual execution/evidence binding and pending-state consumption are two cohesive invariants;
schema, transport and proof cannot be reviewed independently within either. No separate test or
documentation task is filed. ADR-159 records the cross-module execution boundary as accepted design,
with current architecture explicitly labeling it unimplemented.

Feature strict/inventory covers all seven core scenarios. Both task todo/precheck gates, seven-row
readiness evidence with bound planning digests and verified premise citations, reference inventory,
local links and whitespace checks passed. Strict task checks fail solely on unfinished dependencies:
1534 for 1542, then 1542 for 1543. Native READY means planning content is ready, not execution
admission. Complete I64 before the handoff's I68 run command.

The proposed public surface is one existing-verb option, workflow eval --improvement-request;
the installed CLI is unchanged by this plan. Positive servicing proof must run from a genuine clean
host and cannot be manufactured by clearing pipeline markers. The parent stays paused until its
exact receipt is validated; no unattended campaign broker is implied.

Detailed native handoff/receipts are local and ignored under `.spur/run/`; this tracked record
preserves the outcome. No source implementation, code tests, build, comparator/model execution or
live servicing proof ran. Actual candidate loading, cleanup and all pause/recovery paths remain
mandatory implementation evidence. The separate I64 worktree is unchanged.
