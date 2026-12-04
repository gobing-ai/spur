---
kind: plan
title: Measured improvement proposal and memory lineage
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I66, I64, I622, I625]
tags: [brainstorm, I66, workflow]
needs_design: true
run_id: d50fc1e0-319b-46d5-89a4-432c41b13a45
---

# Measured improvement proposal and memory lineage

## 1. Objective and outcome
Plan I66 using the existing proposal/SIM ledger. Bind explicit proposals and compatible recall to experiments, then record one justified terminal outcome after an explicit recording request. The operator selected automatic planning approval; implementation is outside this run.

## 2. Premises and dependencies
EvolutionService.lookupMemory already reads both signs of history (packages/app/src/services/evolution-service.ts:183). Its recordTrial creates fresh ids (:345); current atomic DAO writes do not deduplicate retries. Direct task lookup confirms I625 task 1509 is done, while I64 task 1534 is todo. The I625 feature roster still said testing and was not authoritative for task status. Both are execution prerequisites for lineage preparation. Current finalization can pass an unchanged incumbent (packages/app/src/workflow/actions/measured-improvement.ts:1059); neither done nor accepted proves adoption.

A separate I64 worktree at /Users/robin/xprojects/spur-new-runall-i64-4f2c contains active preparation changes. Keep this planning work on main, preserve that lane, and reconcile against delivered I64 interfaces before implementation.

## Design Summary
Extend I64 preparation with optional proposal/context binding and a frozen advisory SIM snapshot. Use EvolutionService for all ledger reads/writes. Store experiment context in namespaced measured_delta_json on a justified terminal trial. Deduplicate a run/proposal terminal decision with a deterministic trial primary key and atomic proposal-state guards. Record promoted only after a separate verified adoption receipt; per-candidate losses, no-gain, cancellation and infrastructure failures create no SIM trial.

## 3. Options and decision
1. Manual evidence notes and trial-record: smallest current workaround, but retry safety and proof mapping remain operator obligations.
2. Extend current preparation and EvolutionService: selected, because it adds the missing guarantees without another ledger or optimizer.
3. A generic event/lineage subsystem or automatic recording: more coupling and an unnecessary persistence plane; excluded.

## 4. Execution sequence and verification
Freeze the context, adoption and idempotency contracts in [the I66 design](../design/measured-improvement-lineage.md). Decompose into optional lineage/recall integration and the explicit atomic outcome recorder. Each includes failure-first E2E and installed-package evidence. Stop at native handoff.

Self-review: preserve pr-opened as its existing prior-success category, not adopted proof; legacy context stays advisory; outcome recording uses fresh verification evidence rather than assuming source hashes may match both before and after adoption. No global config, evaluator identity or target scope is inferred from historical memory. No new dependency, public CLI noun/verb, schema migration or automatic source adoption is required.

## 5. Planning outcome and verification

Native idea-pipeline run `d50fc1e0-319b-46d5-89a4-432c41b13a45` reached terminal `handoff`.
It reused I66 and created two ordered, 8-hour tasks:

| Task | Deliverable | Prerequisites |
| --- | --- | --- |
| [1537](../tasks5/1537_bind-experiment-proposals-and-qualified-sim-recall.md) | Optional proposal binding and context-qualified SIM recall | 1534 (todo), 1509 (done) |
| [1538](../tasks5/1538_record-evidence-qualified-improvement-outcomes-idempotently.md) | Evidence-qualified, idempotent terminal recording | 1537 |

Sizing: parent E16 D2 L3 C1 R1 = 23; children E8 D1 L2 C1 R1 = 13 and
E8 D1 L3 C1 R1 = 14. Read-only binding and transactional recording are separate reviewable
deliverables; each retains its integration, guidance and installed-package proof. Shared surfaces
require serial editing. No unrelated worktree or prerequisite task was changed.

All seven core scenarios are covered. Feature strict/inventory, task todo/precheck, seven-row ready
evidence with planning digests and verified premise citations, reference inventory and local links
passed. Strict task checks fail solely on unfinished prerequisites: 1534 for 1537, then 1537 for
1538. The native handoff's READY label means planning content is ready, not execution admission.
Complete I64 before using its I66 run command.

Direct task lookup corrected the stale I625 feature roster's testing label for task 1509 to done.
Readiness evidence and the native handoff were regenerated after that correction. The original
operator input remains unchanged. Detailed local/ignored receipts live under `.spur/run/`.

No implementation, code tests, build, live outcome recording or feature delivery verification ran.
Actual adoption checks, concurrent retry safety and installed-package behavior remain mandatory
implementation evidence; the design does not assert they already work.
