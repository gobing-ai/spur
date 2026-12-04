---
kind: plan
title: Qualified resource and loaded-skill evaluators
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I64, I65]
tags: [measured-improvement, evaluators]
needs_design: true
run_id: 1b5aa5c7-dd98-4c27-b732-6bd4ac35adcb
---

# Qualified resource and loaded-skill evaluators

## 1. Objective and outcome
Plan I65 as an extension of [I64's proposed preparation contract](../design/goal-first-measured-improvement.md), preserving the existing bounded experiment loop. The operator selected I65 with automatic planning approval; this approves a plan, not implementation or claims of delivered capability.

## 2. Premises and dependencies
I64 tasks 1531–1534 are unfinished. Preparation, catalog and frontdoor integration must be delivered before I65 execution. Existing engine score parsing and source-integrity behavior are in packages/app/src/workflow/actions/measured-improvement.ts:462 and :382. Existing skill-eval fixture replay at scripts/commands/skill-eval.ts:7 does not load a candidate.

Installed Bun exposes subprocess resourceUsage; its [official reference](https://bun.sh/reference/bun/Subprocess/resourceUsage) defines maximum RSS in bytes after exit. This supports a narrow single-process metric, subject to runtime qualification, not total process-tree memory.

## Design Summary
Add code-peak-rss and loaded-skill-behavior profile descriptors and bundled adapters through I64. Peak RSS measures fresh child workloads with deep-equality correctness and repeatability controls. Skill evaluation supplies actual candidate bytes as instructions to an explicitly configured bridge, records their identity, and scores fixed structured outcomes. A correct and broken candidate control pair must demonstrate sensitivity. No global install or installed-name fallback.

## 3. Execution sequence
1. Freeze scenario contracts, failure semantics and E2E evidence in the design satellite.
2. Create two vertical tasks: resource qualification and loaded-skill qualification, with I64 prerequisite edges.
3. Stop at planning handoff; execute later through the task pipeline.

## 4. Risks and verification
Alternative A, hand-authored contracts, remains available but leaves repeated qualification to users. Alternative B, extend the existing I64 catalog, is selected for smallest integration and consistent identity. Alternative C, a universal provider/evaluation subsystem, costs more and weakens locality.

Self-review: RSS is process-local and includes startup; no cross-host comparison. Skill loading means execution of frozen instruction bytes, not native skill-discovery mechanics. Configured bridges are trusted executable evaluators, not cryptographically attested agents. Real host dogfood is mandatory before claiming either profile qualified. No code or dependencies change in this planning run.

## 5. Follow-up
The [I65 design](../design/measured-improvement-evaluator-catalog.md) owns the proposed contract. I66 owns proposal lineage; I67 campaigns; I68 workflow composition. No extra feature is required for these two scenarios.

## 6. Planning outcome and verification

Native idea-pipeline run `1b5aa5c7-dd98-4c27-b732-6bd4ac35adcb` reached terminal `handoff`.
It reused I65 and created two 8-hour tasks:

| Task | Deliverable | Execution prerequisite |
| --- | --- | --- |
| [1535](../tasks5/1535_qualify-process-memory-improvement-through-the-profile-catal.md) | Qualified process-memory profile, worker, guidance and installed proof | I64 task 1534 |
| [1536](../tasks5/1536_qualify-loaded-candidate-skill-behavior-through-the-profile-.md) | Qualified loaded-skill profile, bridge contract, controls and real-host proof | I64 task 1534 |

Sizing: parent E16 D2 L3 C1 R1 = 23; each child E8 D1 L3 C1 R1 = 14. Two independently
reviewable scenario deliveries justify the split. Shared schema changes require serial editing;
there is no internal product dependency. Task 1534 transitively requires I64 tasks 1531–1533.

Feature strict/inventory validation passed with all six core scenarios covered. Both task todo and
precheck gates passed with the expected `L4.prerequisite-not-done` warning. Strict task checks
failed solely because prerequisite 1534 remains todo. Seven-row ready evidence, planning digests
and premise citations were checked by native handoff. Its `READY` label describes planning content;
both tasks remain execution-blocked. Complete I64 before using the handoff's I65 run command.

`bun run reference-inventory-check` and `git diff --check` passed. The native handoff and detailed
run artifacts live under `.spur/run/` and are local/ignored; this tracked plan preserves the essential
outcome. No implementation, code tests, build, real-host skill evaluation or feature delivery
verification was run by this planning operation.
