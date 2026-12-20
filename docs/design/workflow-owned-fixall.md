---
kind: design
title: Workflow-owned standalone quality-gate remediation and focused repair skills
status: proposed
created_at: 2026-12-20
updated_at: 2026-12-20
related: [D68, D67, D65, D66]
tags: [contract, workflow, fixall]
---

# Workflow-owned standalone quality-gate remediation and focused repair skills

## 1. Decision and scope

Standalone fixall is prose-driven: captured log versus discovery, formatter scope, target test loop, max retry and final confirming gate. Task-pipeline already owns its remediate/recheck loop and D67 is introducing shared verifier recovery. A standalone confirmation can uncover a new failure and currently have ambiguous continuation.

| Alternative | Tradeoff |
| --- | --- |
| Improve prose alone | Small diff; execution guards and retry state still dependent on agent. |
| Deterministic service only | Good for isolated operations; lacks full durable execution and recovery. |
| Dedicated workflow with shared operations (selected) | Explicit states and guards, existing executor and receipts; additional integration cost. |

This design applies ADR-140 and ADR-115. No new engine or new public CLI verb is assumed. D67 is a prerequisite for shared operation decisions; do not duplicate its in-progress implementation.

## 2. Current evidence

- `plugins/sp/commands/dev-fixall.md:31`
- `plugins/sp/skills/spur-dev/references/dev-operations.md:741`
- `plugins/sp/skills/spur-dev/references/dev-operations.md:755`
- `config/workflows/task-pipeline.yaml:457`
- `packages/app/src/services/quality-gate.ts:1512`

## 3. Proposed lifecycle and ownership

Use `config/workflows/fixall-pipeline.yaml` for standalone invocation. Only `--gate-log` selects the existing repair-only work item; `--findings` alone seeds standalone diagnosis and retains the final gate. The parent can present empty findings or a previously green gate log containing appended non-PASS review evidence. A declared unreadable log blocks the repair-only invocation. No leaf starts a separate workflow or full gate.

Task 1642 freezes the legacy direct baseline before migration. Task 1643 depends on task 1637 (D67 adoption), whose shared API must be re-audited on landing. Existing `qualityGateMain` requires a WBS (`packages/app/src/services/quality-gate.ts:1821`); standalone fixall needs run-scoped evidence without fabricated task identity. Reuse existing gate/diagnostic, lock, bounded process execution and fingerprint facilities; extract only the confirmed non-task operation gap. The typed `command.gate` outcome maps 0 to PASS, 1 to FAIL and other codes to BLOCKED (`packages/app/src/workflow/actions/command-gate.ts:25`). A trusted arbitrary validation command can complete with exit 2 on a diagnostic failure, so a standalone adapter preserves raw exit/log and distinguishes completed failures from launch/usage/timeouts, without changing the shared action's semantics.

Freeze exact trusted declared/custom command, scope, retry count (default 3), input fingerprint and engine run identity. Preflight → gate → repair → recheck → report; guard on recorded results, preserve complete log, coverage and actual command exit, run targeted checks, and recheck changed inputs. Full proof binds command and relevant inputs, including corpus if authorized; the existing task tree capture excludes corpus by default. Reject scope escape, unrelated edit drift, missing/stale evidence and unchanged identical failure. Count actual repair attempts, keep internal transient retries separate, and stop on genuine residuals or cap. No duplicate unchanged full gate or model-asserted success. Task 1643 owns graph/receipts; 1644 owns wrapper/leaf and focused skill activation; 1645 compares measured baseline/candidate. No new public CLI verbs or flags.

Workflow controls deterministic preflight, guard results, bounded retries, persisted work items and evidence, terminal classification and final reporting. The skill owns semantic reasoning and authorized scoped edits. Separate author/independent certifier; consolidate compatible model work; run long deterministic checks outside model calls. Reuse current workflow resolution and source-local CLI. Do not allow model assertions, missing output or stale receipt to publish success. Preserve existing command semantics and explicit authorization.

## 4. Command and skill quality

Keep the existing positional validation command, `--max-retry`, `--scope`, `--gate-log` and `--findings`. The current command has no executor flag; preserve inline host default and existing parent executor context. The thin entry starts the standalone workflow through existing host run/continue or performs repair-only using the focused `quality-gate-remediation` skill. Semantic skill receives exact captured evidence/scope, repairs the diagnosed root cause and returns actual targeted probe results and residuals. Preserve parent mutation policy, safe formatter, targeted-test-first, coverage and parity sweep, and callers' gate ownership; no recursion or extra repair dispatch on healthy input. Use typed output where existing schemas permit; missing or malformed data fails closed.

## 5. Verification and adoption

Freeze the actual legacy direct command/installed adapter and baseline fixture inputs in `docs/reports/workflow-owned-fixall-baseline.md`; workflow eval drives YAML with a seeded task and can compare equivalent YAML only. Task 1645 publishes `docs/reports/workflow-owned-fixall-adoption.md` with matched observed cases, exact command and adapter identity, elapsed p50/sample count, actual model/full gate/targeted probe/internal transient retry counts and available token/cost. Use real engine fixtures and controlled local commands; no false success, scope escape, redundant unchanged gate, healthy more than one full gate or any repair dispatch, or leaf full gate. Require actual per-case evidence and parity, explain measured regressions/missing data. Use existing workflow validate/dry-run, budget, plugin smoke, bundle and task-local gates; feature verification after all tasks close. No global adapter install, external write or release.

## 6. Delivery sequence

1. Freeze fixall baseline and D67 shared remediation contract — Inventory exact command and mode parity, D67 operation seam (1634/1635), current quality-gate receipt and diagnostics, captured log/coverage cases and existing targeted test loop. Pin baseline direct skill and repeatable fixtures before migration. No duplicate implementation or synthetic WBS.
2. Compose standalone fixall workflow and bounded targeted recovery — Use verify shared operations where applicable, existing command.gate/host receipts; define gate -> repair -> recheck -> report with trusted custom command, scope guard, current tree+diagnostic fingerprint, retry cap, full log/exit/coverage. Gate-log repair-only mode remains existing task-pipeline leaf and never runs own full gate.
3. Refine dev-fixall entry point and focused remediation skill — Move deterministic sequencing to workflow; author concise semantic root cause instructions, scope-safe formatter, evidence-first repairs, code/test/rule/coverage handling, bounded progress and truthful residuals. Preserve flags/executor and no external side effects. Integrate D67/parent repair call sites with no recursion.
4. Certify fixall behavior and gate economics — Run matched baseline/candidate healthy/red/coverage/custom/scope, no-progress, new actionable failure, and parent repair-only fixtures; validate true gate result, no duplicate full gate, bounded retries. Actual installed adapter, workflow validate/dry-run, measured report and owning gate.

Detailed task requirements and evidence criteria are owned by feature D68's task corpus. Planning only; implementation handoff remains manual.
