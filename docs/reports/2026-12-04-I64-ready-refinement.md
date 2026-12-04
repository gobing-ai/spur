---
kind: report
title: I64 ready-depth task refinement
created_at: 2026-12-04
related: [I64, "1531", "1532", "1533", "1534"]
tags: [refine, ready, planning]
---

# I64 ready-depth task refinement

Requested operation: sp-dev-refine --all --feature I64 --auto --agent inline --depth ready.
Batch verdict: clean. Scope was frozen at kickoff and processed in dependency order.
This is specification refinement, not implementation or software verification.

## Outcomes

| Task | Outcome | Corrections | Status | Execution readiness |
| --- | --- | --- | --- | --- |
| 1531 | refined | 5 | todo → todo | unblocked |
| 1532 | refined | 5 | todo → todo | waiting-prerequisites |
| 1533 | refined | 7 | todo → todo | waiting-prerequisites |
| 1534 | refined | 5 | todo → todo | waiting-prerequisites |

All four retain feature_id I64, P2 priority, original estimates (6h/8h/8h/8h), and original dependencies.
No issue was cancelled, no feature link was changed and no implementation was started. Task-local AC
numbering was enabled to check every requirement binding while retaining feature scenario titles.

## Material refinements

- Named typed profile/config/preparation APIs, merge semantics and composition ownership; reuse ADR-027 and the existing normalizer.
- Separate stable semantic identity from run-specific engine hashes; protect generated resolution/bindings and make partial artifacts fail closed.
- Freeze the JSON-callable timing protocol, units, sample/aggregation and noise policy without inventing a universal minimum gain.
- Freeze the candidate-content JSON model bridge, hard correctness versus task accuracy, bounded case counts, cost limits and process cleanup.
- Protect bridge dependencies nested in bindings; the old outer argv validator cannot infer them.
- Preserve explicit/edit/resume paths, clarify ready-for-calibration, and require actual host dogfood instead of mocked UX claims.
- Remove circular distribution-test assumptions: adapter tasks use preparation API plus installed contract-only workflow before new goal entry exists.

## Per-task ready checklist

### 1531: Resolve and persist qualified improvement profiles

Planning digest: c02f736d9d3031c3f8355d6a2cc38d62ac1371d0790f47a493d127c06703095a

| id | pass | evidence |
| --- | --- | --- |
| requirements | true | Observable R-items, explicit scope/non-goals and named owner seams; all request-to-AC bindings pass native check with task-local numbering. |
| design | true | Future names, protocols, paths, algorithms and anti-patterns frozen in task Design and docs/design/goal-first-measured-improvement.md section8; resolver/config and hash ownership explicit. |
| plan | true | Ordered E2E/failure-first steps, owning test paths, current engine/process observability, packaging and required gates are stated. No implementation or unit tests were written during refinement. |
| ac | true | Exact I64 scenario titles retained; native AC/requirement coverage enabled and task check --as todo passes. |
| decisions | true | Dated corrections and closed Q&A freeze inputs, ownership, hash meaning, evaluator semantics and unsupported cases; no unresolved placeholder remains. |
| dependencies | true | Existing edges unchanged: none. Design states predecessor contracts and dependent handoff; pending implementation prerequisites remain execution blockers. |
| premises | true | Verified current-tree anchors: config/workflows/measured-improvement.yaml:12; packages/app/src/workflow/actions/measured-improvement.ts:674; plugins/sp/skills/measured-improvement/references/contract-guide.md:9. Current runtime owns normalization, protected-file hashes, finite score/passed output and outer deadline; proposed APIs are explicitly future work. Environment versions verified from workspace manifests; no concurrent wip task or secondary worktree was present. |

### 1532: Execute qualified code latency improvement scenarios

Planning digest: 1a518af8e775efc3cfd7a978c5b4b22a40f2259e81fc633b399f35cd61a00945

| id | pass | evidence |
| --- | --- | --- |
| requirements | true | Observable R-items, explicit scope/non-goals and named owner seams; all request-to-AC bindings pass native check with task-local numbering. |
| design | true | Future names, protocols, paths, algorithms and anti-patterns frozen in task Design and docs/design/goal-first-measured-improvement.md section8; 1531 API consumption and scenario/integration ownership explicit. |
| plan | true | Ordered E2E/failure-first steps, owning test paths, current engine/process observability, packaging and required gates are stated. No implementation or unit tests were written during refinement. |
| ac | true | Exact I64 scenario titles retained; native AC/requirement coverage enabled and task check --as todo passes. |
| decisions | true | Dated corrections and closed Q&A freeze inputs, ownership, hash meaning, evaluator semantics and unsupported cases; no unresolved placeholder remains. |
| dependencies | true | Existing edges unchanged: 1531. Design states predecessor contracts and dependent handoff; pending implementation prerequisites remain execution blockers. |
| premises | true | Verified current-tree anchors: packages/app/src/workflow/actions/measured-improvement.ts:761; config/workflows/measured-improvement.yaml:27; plugins/sp/skills/measured-improvement/references/best-practices.md:21. Current runtime owns normalization, protected-file hashes, finite score/passed output and outer deadline; proposed APIs are explicitly future work. Environment versions verified from workspace manifests; no concurrent wip task or secondary worktree was present. |

### 1533: Execute qualified structured prompt improvement scenarios

Planning digest: f692d513c885857e24f5c406141815cb65ccbb2dbdbecb564214c76e7831ca04

| id | pass | evidence |
| --- | --- | --- |
| requirements | true | Observable R-items, explicit scope/non-goals and named owner seams; all request-to-AC bindings pass native check with task-local numbering. |
| design | true | Future names, protocols, paths, algorithms and anti-patterns frozen in task Design and docs/design/goal-first-measured-improvement.md section8; 1531 API consumption and scenario/integration ownership explicit. |
| plan | true | Ordered E2E/failure-first steps, owning test paths, current engine/process observability, packaging and required gates are stated. No implementation or unit tests were written during refinement. |
| ac | true | Exact I64 scenario titles retained; native AC/requirement coverage enabled and task check --as todo passes. |
| decisions | true | Dated corrections and closed Q&A freeze inputs, ownership, hash meaning, evaluator semantics and unsupported cases; no unresolved placeholder remains. |
| dependencies | true | Existing edges unchanged: 1531. Design states predecessor contracts and dependent handoff; pending implementation prerequisites remain execution blockers. |
| premises | true | Verified current-tree anchors: plugins/sp/skills/measured-improvement/SKILL.md:140; packages/app/src/workflow/actions/measured-improvement.ts:674; plugins/sp/skills/measured-improvement/references/best-practices.md:32. Current runtime owns normalization, protected-file hashes, finite score/passed output and outer deadline; proposed APIs are explicitly future work. Environment versions verified from workspace manifests; no concurrent wip task or secondary worktree was present. |

### 1534: Deliver goal-first improvement entry with readiness and UX proof

Planning digest: bfed5c4b0ce1b84f86a8c27bcd6ba936e59d6e8fa5bd1f928011cbe5746de36f

| id | pass | evidence |
| --- | --- | --- |
| requirements | true | Observable R-items, explicit scope/non-goals and named owner seams; all request-to-AC bindings pass native check with task-local numbering. |
| design | true | Future names, protocols, paths, algorithms and anti-patterns frozen in task Design and docs/design/goal-first-measured-improvement.md section8; 1531 API consumption and scenario/integration ownership explicit. |
| plan | true | Ordered E2E/failure-first steps, owning test paths, current engine/process observability, packaging and required gates are stated. No implementation or unit tests were written during refinement. |
| ac | true | Exact I64 scenario titles retained; native AC/requirement coverage enabled and task check --as todo passes. |
| decisions | true | Dated corrections and closed Q&A freeze inputs, ownership, hash meaning, evaluator semantics and unsupported cases; no unresolved placeholder remains. |
| dependencies | true | Existing edges unchanged: 1531,1532,1533. Design states predecessor contracts and dependent handoff; pending implementation prerequisites remain execution blockers. |
| premises | true | Verified current-tree anchors: plugins/sp/commands/dev-improve.md:34; config/workflows/measured-improvement.yaml:12; packages/app/src/workflow/actions/measured-improvement.ts:761; plugins/sp/skills/measured-improvement/references/contract-guide.md:9. Current runtime owns normalization, protected-file hashes, finite score/passed output and outer deadline; proposed APIs are explicitly future work. Environment versions verified from workspace manifests; no concurrent wip task or secondary worktree was present. |

## Cross-task proposals and validation

Retain the existing dependency graph:1531 →1532/1533 →1534 (1534 also directly depends on1531).
No merge or orphan-feature-link proposal is needed: scenario protocols are independently reviewable,
while shared config/materialization belongs to1531 and shared goal/workflow entry belongs to1534.
Shared-tree parallel writes remain forbidden; any future parallel execution requires isolated lanes.

All four task checks --as todo pass. Later-task prerequisite-not-done findings are expected warnings
for planning and remain real execution blockers; none was bypassed or marked done. I64 feature
coverage and task/feature bindings pass. The current tree has no wip task or second worktree.
Workspace Bun1.4.3/YAML2.9.1/Zod4.4.3/ts-runtime0.9.1 were inspected without changes.

Machine checklist/digests: .spur/run/i64-refine-ready-report.json. This report supersedes the old
idea-ready evidence only for the refined specification; historical pipeline receipts were not rewritten.
The source of the frozen proposed design is docs/design/goal-first-measured-improvement.md section8.

## Limits

The new APIs/adapters remain proposed. No runtime tests, build, live-model benchmark, dependency
installation, implementation, push or publication was performed. Preparation/protocol behavior must
be established by the specified E2E checks when each task is implemented.
