---
kind: design
title: Workflow-owned dogfood execution, mutation admission and evidence publication
status: proposed
created_at: 2026-12-20
updated_at: 2026-12-20
related: [H41, D67, D65, D66]
tags: [contract, workflow, dogfood]
---

# Workflow-owned dogfood execution, mutation admission and evidence publication

## 1. Decision and scope

The agent derives steps, manages retry and ledger state, mirrors reports, and is told to finalize on all exits. Phase 4 sets complete before validation and report mirroring; interruption can expose an uncertified complete report. The immediate detector repair covers review-session auto/triage, review triage, fixall/fixgha and installed aliases. The remaining workflow must consume the corrected gate rather than reproduce it.

| Alternative | Tradeoff |
| --- | --- |
| Improve prose alone | Small diff; execution guards and retry state still dependent on agent. |
| Deterministic service only | Good for isolated operations; lacks full durable execution and recovery. |
| Dedicated workflow with shared operations (selected) | Explicit states and guards, existing executor and receipts; additional integration cost. |

This design applies ADR-140 and ADR-115. No new engine or new public CLI verb is assumed. D67 is a prerequisite for shared operation decisions; do not duplicate its in-progress implementation.

## 2. Current evidence

- `plugins/sp/skills/dogfood-testing/SKILL.md:97`
- `plugins/sp/skills/dogfood-testing/SKILL.md:152`
- `plugins/sp/skills/dogfood-testing/SKILL.md:204`
- `apps/cli/src/commands/agent/dogfood.ts:28`
- `packages/app/src/services/dogfood/report.ts:223`

## 3. Proposed lifecycle and ownership

Keep the driver/testee authority boundary and execute the actual user-facing testee. Use a persisted dogfood-pipeline.yaml with dynamic step cursor and bounded per-step retry. Plan/derive semantic steps in one work item, freeze actual invocation/args and gate classification; testee execution/repair may be model work where necessary. The workflow driver uses the host executor exclusively. Its host work item pauses and returns control before running an actual testee as an independent top-level invocation, then resumes on an identity-pinned receipt. The nested-run guard in apps/cli/src/commands/workflow/run.ts:61-69 rejects descendant workflow launches. Testee --agent selects the testee executor only; omit it when unspecified or unsupported. No nested workflow run or automatic dispatch recursion; support existing safe step-split/observe semantics. Keep raw output/exit status, write run-scoped ledger after each step attempt, guard workspace drift, freeze tracked mirror during proof windows, stage and certify final report content before per-file atomic replacement, then record a terminal receipt only after both live and tracked report paths read back with matching digests; incomplete publication remains resumable. A complete report can contain unresolved testee failures. Preserve default 2, explicit retry for mutating/pipeline testees, --max-retry 0 driver-only and every current flag. Broaden command-aware mutation classification for verified omitted modes and aliases (dev-unit, dev-simplify, dev-debug, dev-gtd, dev-run, dev-verify, dev-feature-change --apply, dev-gitmsg --commit and dev-pr-review fix). Baseline confirms actual flag-dependent behavior; unknown shell operations require acknowledgement when mutation cannot be ruled out. Preserve task 1655 and legacy gate diagnostics; classify heavyweight advisories independently. Optimize by reusing actual gate/trace evidence and not driving implement-heavy testees repeatedly.

Workflow controls deterministic preflight, guard results, bounded retries, persisted work items and evidence, terminal classification and final reporting. The skill owns semantic reasoning and authorized scoped edits. Separate author/independent certifier; consolidate compatible model work; run long deterministic checks outside model calls. Reuse current workflow resolution and source-local CLI. Do not allow model assertions, missing output or stale receipt to publish success. Preserve existing command semantics and explicit authorization.

The existing report validator checks shape and declared execution counts. A running status, partial derived plan, duplicate step label or mismatched report_path can still pass its legacy validation. Preserve that interface and add a workflow certification check against frozen stable step IDs, current run identity, actual attempt evidence and both reserved report paths. Reserve report names with a collision-safe suffix, retain them on resume, and never infer a provider cost from textual estimates. Track per-path content fingerprints for already-dirty and newly changed files, excluding only explicitly attributed changes. The live ledger remains authoritative throughout the proof window; defer tracked mirroring until proof-sensitive actions finish. Persist recovery state for interrupted publication without claiming a two-file atomic transaction.

## 4. Command and skill quality

Keep the existing public command, selectors, defaults, aliases and execution-surface behavior. Thin entry resolves existing flags and invokes host run/continue. Testee invocation uses its own supported execution surface; observe derived steps from actual traces, invoke the real testee once per authorized attempt, and read existing chained-leg evidence only under --chain-follow. Semantic skills document work item role, exact inputs and outputs, scope, focused diagnosis, fallback, residual blockers and validation evidence. Remove duplicated orchestration prose, fix contradictory stop and retry instructions. Distinguish observe-only and mutating modes; preserve existing independent review and pipeline leaf callers. Use typed outputs where existing schemas permit, fail closed on malformed or missing output. No speculative options or new model calls absent a measured requirement.

## 5. Verification and adoption

Before migration pin and execute the actual legacy direct command, real installed adapter/CLI and fixture inputs. Record the baseline in docs/reports/workflow-owned-dogfood-baseline.md and .spur/run/H41-baseline/; publish matched candidate evidence in docs/reports/workflow-owned-dogfood-adoption.md. Source fixtures exercise actual workflow engine and deterministic service/CLI with controlled external/model outcomes, not a mock of the guard being tested. Measure matched healthy and recovery cases, actual gate invocations, model calls, elapsed, available tokens/cost; unknown metrics remain unknown. Require no false success, no skipped required gate, no duplicate unchanged gate or side effect, current evidence and parity of authorized behavior. Use existing workflow validation, dry-run, composition budget, plugin smoke, bundle and task-local project checks; feature verification after all tasks close. No global adapter install, external write or release in this scope.

## 6. Delivery sequence

1. Freeze dogfood baseline, admission and ledger contracts — Audit corrected dogfood gate, report validator, testee selector, flags, report schema, proof windows and run identity. Freeze fixtures with actual CLI history/output, reproduce interruption/complete publication gap, distinguish driver versus testee mutation, preserve existing legacy aliases and no unsupported claim.
2. Compose dogfood workflow and guarded ledger publication — Build canonical dogfood-pipeline.yaml using existing host receipt and command.gate; freeze ordered step list, cursor, attempt/failure counters, status and run artifacts, scope/drift gate, real testee outcome, bounded reentry, per-file atomic publication using existing validate-report service and frozen-plan/identity/dual-readback certification. Independent inspectable aborted result and no rerun of committed steps.
3. Refine dev-dogfood command and semantic driver skills — Preserve command signatures and testee --agent ownership, observe-only/fix default and mutation warnings, supported shell/skill/slash cases. Clarify skill work items, input/output schema, evidence limits, proof window, stop/resume and no duplicate runs. Reuse workflow engine and avoid recursive testee dispatch.
4. Validate dogfood workflow parity, failure recovery and measured cost — Run baseline/candidate matched fixtures and actual temporary installed adapter, including malformed report, interruption, drift, mutation acknowledgement and retry cap. Confirm zero false complete, no duplicate testee writes or duplicate full gates. Validate workflow, command, plugin smoke, bundle and project gate; record comparative report.

Detailed task requirements and evidence criteria are owned by feature H41's task corpus. Task 1655 is complete. Task 1638 is independent of D67 and ready for baseline capture. Tasks 1639–1641 require the actual landed D67 task 1637 contract and preceding H41 artifacts; re-audit those premises before implementation. Planning only; implementation handoff remains manual.
