---
kind: plan
title: Opt-in bounded measured improvement campaigns
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I67, I64, I66]
tags: [brainstorm, I67, workflow]
needs_design: true
run_id: 6d7520f5-b923-4f78-869d-74ef1fff2288
---

# Opt-in bounded measured improvement campaigns

## 1. Objective and outcome
Plan finite, explicitly activated campaigns over the existing experiment and proposal owners. Definitions and ordinary task execution remain inert. Recurring ticks share one lifetime admission ledger; none can reset credits or adopt a candidate.

## 2. Premises and dependencies
The configured scheduler already enqueues scheduler.custom jobs (packages/app/src/services/scheduler-custom-job-service.ts:18; apps/server/src/serve.ts:394). Queue single-flight protects a job name, not aggregate campaign budgets or proposal claims. Workflow run accepts a reserved run id (packages/app/src/services/workflow-service.ts:75). Released leases expire, so a durable SQLite arbiter remains necessary.

I64 task 1534 and I66 task 1538 are todo by direct task lookup. The separate I64 implementation lane is preserved. No current campaign controller is assumed.

## Design Summary
Add a bundled improvement-campaign workflow backed by a narrow application controller and domain campaign/admission tables in the existing project DB. An activation freezes definition, expiry and budgets. Each tick discovers a bounded retained proposal set, reconciles prior children, reserves worst-case experiment credits, and dispatches at most one existing measured-improvement child using a persisted stable id. Explicit existing scheduler jobs may invoke later ticks; no scheduler is installed, enabled or edited automatically. Monitoring reads workflow/I66/canary evidence and never adopts or auto-records outcomes.

## 3. Options and decision
1. Cron plus repeated dev-improve: fewer changes, but fails aggregate budgets and crash-safe dispatch.
2. Existing scheduler/workflows plus a durable campaign controller: selected for bounded, recoverable behavior with current owners.
3. New scheduler/optimizer or retired RSI engine: higher coupling and explicitly outside scope.

## 4. Sequence and verification
Freeze contracts in [the campaign design](../design/measured-improvement-campaigns.md). Plan three vertical deliveries: explicit activation/admission, child dispatch/recovery, then recurring monitoring integration. Include real SQLite concurrency and installed CLI evidence, not only mocked child launchers. Stop at planning handoff.

Self-review: discovery v1 scans retained proposals; it does not launch fresh model analysis. Campaign wall/attempt credit reservations are conservative and distinct from actual cost. Unknown full LLM spend cannot support a hard monetary cap. Paused children remain owned by native workflow continue/cancel; ticks never auto-answer gates. Expired leases do not imply an old child is dead.

## 5. Planning outcome and verification

Native idea-pipeline run `6d7520f5-b923-4f78-869d-74ef1fff2288` reached terminal `handoff`, reusing
I67 and creating this ordered batch:

| Task | Deliverable | Estimate | Prerequisites |
| --- | --- | --- | --- |
| [1539](../tasks5/1539_activate-campaigns-with-atomic-lifetime-admission.md) | Explicit activation and atomic lifetime admission | 8h | 1534, 1538 |
| [1540](../tasks5/1540_dispatch-and-recover-reserved-campaign-experiments.md) | Stable child dispatch and interruption recovery | 8h | 1539 |
| [1541](../tasks5/1541_reconcile-campaign-monitoring-and-opt-in-scheduler-ticks.md) | Existing-owner monitoring and opt-in recurrence | 6h | 1540 |

Parent rubric E22 D3 L3 C1 R1 = 30 requires decomposition above 16 hours. Child scores are 14,
13 and 11 respectively, with distinct observable capabilities. Each retains its E2E/guidance work;
shared schema/workflow call sites are edited serially. ADR-158 records why durable admission must
outlive scheduler retries and expiring leases; current architecture labels this as planned.

Feature strict/inventory validation covers all eight core scenarios. All three task todo/precheck
gates, seven-row readiness evidence with bound planning digests and verified premise citations,
reference inventory, local links and whitespace checks passed. Strict task checks fail solely on
unfinished dependencies: 1534 and 1538 for 1539, then 1539 and 1540 for their successors. Native
READY means planning content is ready; execute only after I64 and I66 prerequisites are done.

The native handoff and detailed receipts live in local/ignored `.spur/run/` artifacts. No source
implementation, database migration execution, code tests, build, real campaign activation or live
scheduler/config change occurred. Real SQLite concurrency, native child recovery and installed
operation remain mandatory implementation evidence. The separate I64 worktree is unchanged.
