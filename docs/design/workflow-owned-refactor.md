---
kind: design
title: Workflow-owned preservation-safe refactoring, verified apply and rollback
status: implemented
created_at: 2026-12-20
updated_at: 2026-12-20
related: [D97, D67, D65, D66, "1651", "1652", "1653", "1654"]
tags: [contract, workflow, refactor]
---

# Workflow-owned preservation-safe refactoring, verified apply and rollback

## 1. Decision and scope

Refactor has model-led scope resolution, lens merge, schema validation, taste approval, per-finding apply/check/rollback and report. The structural validator lives as a pasted snippet with model-driven invocation. Scope and safety gates must be computed before mutation, approvals bound to exact finding/diff, results and rollback verified independently.

| Alternative | Tradeoff |
| --- | --- |
| Improve prose alone | Small diff; execution guards and retry state still dependent on agent. |
| Deterministic service only | Good for isolated operations; lacks full durable execution and recovery. |
| Dedicated workflow with shared operations (selected) | Explicit states and guards, existing executor and receipts; additional integration cost. |

This design applies ADR-140 and ADR-115. No new engine or new public CLI verb is assumed. D67 is a prerequisite for shared operation decisions; do not duplicate its in-progress implementation.

**Activation state (2026-12-20):** landed — deterministic validator/policy/sealed plan
(`packages/app/src/services/refactor-findings.ts`, task 1651), workflow definition
(`config/workflows/refactor-pipeline.yaml`), host guarded-run service
(`packages/app/src/services/refactor-run.ts`) and builtin action
(`packages/app/src/workflow/actions/refactor-pipeline.ts`) (task 1652), and command/skill/lens/owner
doc integration with temporary Codex adapter parity (task 1653). Task 1654 certified preservation
against matched real-Git fixtures and adopted the workflow ([adoption report](../reports/workflow-owned-refactor-adoption.md),
status `adopted`); `config/pipeline-budgets.json` keeps `modelQueries: 2` with
`wallClockMs`/`tokenCostUsd` null until real terminal runs anchor them.

## 2. Current evidence

- `plugins/sp/skills/code-refactoring/SKILL.md:61`
- `plugins/sp/skills/code-refactoring/SKILL.md:98`
- `plugins/sp/skills/code-refactoring/SKILL.md:106`
- `plugins/sp/skills/code-refactoring/references/fix-ladder.md:33`
- `plugins/sp/skills/code-refactoring/references/finding-schema.md:52`
- `docs/design/dev-refactor-command.md` owns the command flags, lens and preservation surface contracts; its projections were reconciled with the landed workflow in task 1653.
- The existing `refactor-finding.schema.json` declares a strict bare array and RF ID pattern; the documented validator at `finding-schema.md:52-78` does not verify unique identifiers, real scoped files, line bounds or current evidence. The merge procedure mentions spans that the schema does not carry. Task 1651 owns deterministic validation of canonical anchor sets and compatible proposals.
- `packages/app/src/services/improvement-review.ts:287,1260-1315` and [improvement review](improvement-review.md) demonstrate sealed exact single-target edits, approval fingerprints and native result validation. Reuse confirmed primitives; these do not by themselves implement arbitrary multi-file rollback. `fix-ladder.md:33-46` currently instructs reverse-owned hunks without independently proving restoration. Commit guard and proof fingerprint operations are available for scope/identity checks.

## 3. Lifecycle and ownership

Use `config/workflows/refactor-pipeline.yaml`: resolve → baseline → analyze → validate → confirm-scope/confirm-batch → select → prepare-patch → seal → approve/defer → apply → check → rollback/record → next → report. Freeze recent working-tree changed paths relative to HEAD (staged/unstaged/untracked) when scope omitted, or explicit canonical repo-contained file/directory; empty scope errors, no implicit whole-repository widening. Ordered first-match lens globs and explicit comma-list order are deterministic; report resolved lens counts before query. Trusted `--check` or the wrapper-bound configured project gate runs before any edit, including report-only (an unbound gate stops `trusted-check-missing`, never a guessed command). Red baseline stops with the report only (findings artifact absent). Consolidate compatible semantic lenses while preserving native judgments and preserved-behavior inventory.

Task 1651 validates the existing strict bare findings array plus actual current file/line/scope, canonical unique ID/focus, severity/preservation/eligibility, initial open status and stale evidence. Canonical anchor set and rung are the merge key only for compatible proposals; preserve differing proposals and stricter eligibility. The model's `verify` string is descriptive only. Structural validation establishes provenance; semantic preservation and actual behavioral checks remain independently reviewed. `none` applies nothing, `blockers-first` applies P1/P2 auto findings only, `all` processes auto then confirm. Cutting/breaking never auto or below P2; explicit operator approval for every confirm including preserving confirm; headless defers; `--auto` skips objective gates only and an interactive `--auto` run still pauses for an explicit host yes.

Task 1652 prepares proposed exact patch/content in run scratch; semantic work item cannot edit live tree. Seal run/finding/scope/preimage/target/check and exact patch digest before approval. Host validates real paths and scope, existing evidence files and declared target envelope; proposed outside-evidence additions or renames require explicit scoped authorization, otherwise defer. Reject unsafe symlink/binary/mode changes without supported bounded proof. Before apply recheck actual preimage/current tree and approval identity; stale approval requires new consent or defer. Reuse existing exact-edit/receipt primitives where compatible and actual D67 APIs after 1637 lands; no speculative generic rollback engine. No public verb or flag additions.

Apply one validated finding at a time via guarded host operation, preserve preexisting staged/unstaged edits and previous findings, do not stage/commit. Independently check actual changed tree using trusted command; only actual PASS marks applied. On failure reverse exact owned hunks or restore exact owned preimage only when verified current postimage still matches; prove restored contents/mode/existence and index state and rerun trusted check before continuing. On concurrent drift, uncertain interrupted mutation or unknown ownership hold and preserve residual diff. Never blind checkout/reset or reverse unverified hunks. Persist run-scoped sealed plan, approval, patch, pre/post snapshots, actual gate log/result and rollback receipt; original bare findings JSON and report reflect host-owned status. Bound iteration by frozen findings/cursor. No duplicate unchanged gate except required restored-state proof; scope proof includes relevant corpus and check identity. The proof also binds a Git alternate-index tree of the complete non-ignored workspace and the real index digest. Apply and interrupted readback verify that only sealed targets changed, and the check must start from the recorded applied postimage. Approval, apply and rollback bind the sealed plan to the recorded run and attempt. Gate cache metadata is published only after stable before/after snapshots, with consistent status and exit code.

Workflow controls deterministic preflight, guard results, bounded retries, persisted work items and evidence, terminal classification and final reporting. The skill owns semantic reasoning and authorized scoped edits. Separate author/independent certifier; consolidate compatible model work; run long deterministic checks outside model calls. Reuse current workflow resolution and source-local CLI. Do not allow model assertions, missing output or stale receipt to publish success. Preserve existing command semantics and explicit authorization.

## 4. Command and skill quality

Keep description, scope, focus, fix, check, agent and auto flag semantics, default host and explicit configured subprocess, existing artifact paths and report shape. Thin entry uses existing run/continue; backing and four taste lens contracts provide grounded native findings and preserved-behavior inventory, plus scoped patch proposal in scratch. Retain native lens principles and other review/simplify consumers. Workflow owns merge, gate decisions, approval, actual apply/rollback and reporting; remove conflicting prose on activation. No new public flags, recursive dispatch, model verification command execution or arbitrary live writes from proposal work item.

**Shipped (task 1653):** `plugins/sp/commands/dev-refactor.md` routes the unchanged flags/vars through
`refactor-pipeline.yaml` (host executor by default; `--agent auto|name` subprocess) and keeps the
`sp:code-refactoring` dispatch; `plugins/sp/skills/code-refactoring/SKILL.md` plus its
`finding-schema`/`fix-ladder`/`focus-detection` references define the two semantic work items
(`analyze`, `prepare-patch`) while the workflow owns validation, gates, sealed approval, apply,
independent check, verified rollback and report; the four taste skills' `## Spur contract` sections
state the semantic review + scoped scratch proposal boundary without changing native principles or
other callers; `docs/design/dev-refactor-command.md`, `flag-glossary.md` and `dev-operations.md` are
reconciled to the same contract. Compatibility matrix and temporary Codex adapter identity are
published to task 1654.

## 5. Verification and adoption

Task 1650 pins actual legacy direct invocation and adapter in `docs/reports/workflow-owned-refactor-baseline.md` (workflow eval is YAML-only for equivalent comparisons). Task 1654 records matched actual results in `docs/reports/workflow-owned-refactor-adoption.md` (adopted, H1–H15 passed), using real isolated Git trees, controlled check commands and actual engine/temporary adapter. Exercise scope/focus, report-only/red baseline, malformed/duplicate/conflicting findings, symlinks/anchors, model verify injection, exact approval and headless defer, stale patch, same-file staged/unstaged and earlier applied changes, failed regression rollback and restored check, rollback conflict/concurrent drift and interruption. Compare exact contents/modes/index and report statuses, actual gate/model calls, elapsed p50/sample count and available token/cost; unavailable observations remain unknown. Require no false status, no unauthorized changes or test weakening, no duplicate unchanged gate or replay, current evidence and preserved behavior. Required restoration check is distinct proof. Use workflow validate/dry-run, composition budget, plugin smoke, bundle and task-local gates; feature verification after all tasks close. No global adapter install, external write or release.

## 6. Delivery sequence

1. Freeze refactor baseline, lens and preservation contracts — Inventory actual finding schema and fix policies, scope/approval rules, current per-finding baseline/check and rollback mechanism, D67 gate seam. Freeze repeatable fixture matrix, adversarial scope/duplicate/id/malformed and prior edit cases, actual baseline measurements.
2. Implement deterministic refactor finding validation and preservation guards — Reuse existing finding schema and documented validator, move structural validation/dedupe/order/eligibility into owned deterministic operation; resolve real paths within scope, validate unique identities and bound approval, separate trusted check commands from model proposals. Preserve report-only and headless semantics.
3. Compose refactor workflow for guarded apply, check and rollback — Create refactor-pipeline.yaml using existing host executor, typed gate, explicit approval and receipt-bound attempts. Freeze baseline/tree and scoped changes, repair-only model work item, deterministic independent gate check and owned-hunk rollback verification; stop on drift/unknown.
4. Refine dev-refactor command and focused taste-lens/repair skills — Preserve selectors, focus, fix/check/scope flags and taste gates; simplify model instructions to explicit structured evidence, review and scoped change proposals, no manual guard sequencing. Preserve existing code-simplification and review consumers; no new unrestricted execution surface.
5. Certify preservation guarantees and refactor workflow performance — Run real engine and Git fixtures for red baseline, report-only, exact approval, headless defer, out-of-scope/no-op, apply PASS, regression rollback and resume/concurrent drift. Compare matched baseline/candidate model/check counts and observed cost, validate bundle, adapter smoke and project gates.

Detailed task requirements and evidence criteria are owned by feature D97's task corpus. Tasks 1650–1654 are shipped; `workflow run --dry-run` remains non-passing at `resolve` (dynamic `refactorRoute` guards) as a recorded non-blocking follow-up.
