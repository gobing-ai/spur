---
kind: plan
title: CLI surface convergence, phase 2 — brainstorm
status: proposed
created_at: 2026-12-14
updated_at: 2026-12-14
related:
  - docs/plans/2026-12-02-capability-convergence-simplification.md
  - docs/features/A37_hide-cli-plumbing-verbs-behind-mcp-tools-and-builtins.md
tags: [plan, brainstorm, cli, mcp, spur-cli]
needs_design: true
run_id: e30927a1-10d7-4104-8b25-83384bb35709
---

# CLI surface convergence, phase 2 — brainstorm

## Overview

Ask: land the rest of the convergence plan's surface work (C1 step 2, C7) plus `sp:spur-cli`
slimming. The evaluation report for idea run `e30927a1` holds the requirement inventory (I1–I20).

Discovery facts that reshape the ask:

- **C1 step 2 has nothing to move.** `task verdict` and `task record` appear only in comments in
  `config/workflows/task-pipeline.yaml` (lines 5, 17, 23, 60). `run-link`, `verifyall-aggregate`,
  `commit-guard-*` and `persist-*` have no matches under `config/workflows`. Their 300–4,800 calls
  come from agents following `plugins/sp` prose (28 files name `task record`, 17 name `task verdict`).
- **Read views have separate implementations.** Under `apps/cli/src/commands/history`, only
  `report.ts` imports an app service (`runHistoryReport`), so merging `summary`/`timeline` into
  `report` needs an audit first. `workflow progress` uses `projectWorkflowProgress`.
- **The usage evidence has a gap.** `history_tool_call.started_at` is NULL for every claude, codex
  and agy row, so any time-windowed count silently drops those sources.

## Approaches

| | A. One feature, reshaped (recommended) | B. Slimming only | C. Split into three features |
|---|---|---|---|
| Scope | C7 folds + per-verb visibility decision for the hot hidden verbs + spur-cli slimming and retirement preconditions | Only I12–I14 | C7; spur-cli slimming as an A37 increment; hot-verb visibility as its own feature |
| Pros | One consent round and one caller sweep; the parity tests are touched once | Smallest diff, no public-surface change | Smaller reviews |
| Cons | Larger feature (about 5–7 tasks) | Agents keep guessing verbs; the hidden-but-hot gap stays | Three sweeps over the same reference files and AGENTS.md; ordering conflicts |
| Evidence | Plan §3 C7; `mcp-tools.md` §CLI-only | `docs/design/mcp-agent-adoption.md` §2 | A37 scope defers C1 step 2 to "a later A37 increment" |

## Recommendation

Approach A. The verb folds and the skill slimming both rewrite the same reference files and the
same parity tests, so doing them together avoids a second sweep. The Claude Code adoption refresh
belongs to B92, and the timestamp gap gets its own follow-up feature.

## Design Summary

- **Surviving verbs gain flags; old verbs become hidden aliases** registered on the same service
  call, so `--json` is byte-identical by construction. Proof: one fixture comparison per alias.
- **Visible-verb rule:** a verb stays visible only when it reads a different model, has different
  side effects or serves a different caller. The per-row audit result is recorded in the task
  before code changes.
- **Hot hidden verbs:** one per-verb decision, either "reclassify as a visible agent-stage verb"
  or "stay hidden, every skill caller cites it". Both need ADR-051 consent; no new MCP tools.
- **spur-cli references:** generated inventory regions (A37 1518) stay generated. Hand-written
  catalog prose for MCP-covered operations shrinks to an `sp_*` pointer plus the CLI fallback.
  Authoring guides, the receipt contract and the output contract stay.
- **Retirement preconditions** are written into `plugins/sp/skills/spur-cli/SKILL.md` as a checklist
  that cites the commands that prove each one.
- **Touch points:** `apps/cli/src/commands/{workflow,agent,history,self}`, `docs/help`,
  `plugins/sp/**` prose, `AGENTS.md` plus the template and fixture, the parity tests, owning design
  satellites (`cli-contracts.md`, `embedded-mcp-server.md` when the verb map changes).
- **needs_design: true** — this changes the CLI public surface across several nouns and changes a
  cross-cutting skill convention.

## Next Steps

idea-eval gate → feature-create → acceptance criteria → system-design → decompose.
