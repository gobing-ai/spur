---
schema_version: 1
name: Slim spur-cli references to sp_* pointers and write retirement preconditions
status: todo
template: feature-impl
created_at: 2026-12-14T07:50:06.010Z
updated_at: "2026-12-14T16:53:31.757Z"
feature_id: A372
priority: P3
tags:
  - plugin
  - skill
  - docs

dependencies: ["1592", "1593", "1594", "1595"]
estimate_hours: 4
---

## 1596. Slim spur-cli references to sp_* pointers and write retirement preconditions

### Background

Covers A372 R7, R9, R10, R11 and R12. This task runs last, so the references describe the final surface. MCP covers about half the CLI by design and is off by default, so the skill stays. Only the hand-written catalog prose for MCP-covered operations shrinks.

**Refine corrections (2026-12-14)**

- **Missing verbs in R7.** R7 did not name the verbs it keeps. Resolution: the Design freezes the list. It adds `workflow profile`, `workflow cost` and `workflow summary`, which task 1593 kept after dropping their fold.
- **Missing file list in R12.** R12 did not name the files that only mention "spur-cli". Resolution: the Design freezes the list from the retirement audit. These files use "spur-cli" as the npm package name or as a session-type label, not as the skill.
- **Baseline before the edits.** The skill is 3,403 lines today: `plugins/sp/skills/spur-cli/SKILL.md` plus `references/*.md`, measured on 2026-12-14. Generated inventory regions are owned by `scripts/commands/reference-inventory.ts` and are checked by `bun run reference-inventory-check` (`package.json:96`).

### Requirements

- [ ] R9. In `plugins/sp/skills/spur-cli/references/*.md`, rewrite the hand-written prose for each operation that has an `sp_*` tool in `references/mcp-tools.md`. It becomes the tool name plus a one-line CLI fallback.
  - Keep the CLI-only verbs, the authoring guides, the host work-item receipt contract and the machine-output contract.
  - Record the `wc -l` delta against the 3,403-line baseline.
- [ ] R10. `plugins/sp/skills/spur-cli/SKILL.md` lists the retirement preconditions, each with the command or file that proves it:
  - MCP is on by default, or the CLI fallback has moved.
  - `bun run mcp-agent-interop` passes for every supported platform (B92 task 1598).
  - The authoring references have moved.
  - The parity tests and the reference generator point to the new home.
- [ ] R7. A `commandSurface` snapshot taken before and after shows these verbs unchanged in visibility and flags:
  - `task resolve`, `task path`
  - `decision outcome`
  - `feature advance`, `feature handoff`
  - `builder pr-open`
  - `workflow eval`, `workflow profile`, `workflow cost`, `workflow summary`
  - `agent usage`
- [ ] R12. `git diff` from this feature touches none of: `.gitignore`, `biome.json`, `.github/workflows/publish.yml`, `packages/config/src/bundled-config.ts`, `scripts/commands/spawn-cost-preload.ts`, `packages/{app/src/services,domain/src/analytics}/task-attribution.ts`, `packages/domain/src/dao/task-session-dao.ts`.
- [ ] R11. `plugins/sp/tests/cli-surface-parity.test.ts`, `help-docs-parity.test.ts`, `apps/cli/tests/spur-cli-parity.test.ts` and `bun run reference-inventory-check` pass.
- Out of scope: retiring the skill; moving the authoring references; changing any CLI verb.

### Acceptance Criteria

- [ ] AC1 — spur-cli references point at sp_* tools for MCP-covered operations and keep CLI-only knowledge (req: R9)
- [ ] AC2 — spur-cli retirement preconditions are written and checkable (req: R10)
- [ ] AC3 — Verbs kept on purpose stay visible and unchanged (req: R7)
- [ ] AC4 — Name-only spur-cli matches are left unchanged (req: R12)
- [ ] AC5 — Callers and docs follow each surface change in the same task (req: R11)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T16:53:21.603Z

- **Retire the skill now?** No. MCP is off by default, and about half the CLI has no `sp_*` tool by design. This task writes the preconditions instead.

### Design

**Scope and inputs.** Prose only. No new API and no code changes. The `sp_*` ↔ verb mapping SSOT is `plugins/sp/skills/spur-cli/references/mcp-tools.md`. Only rows listed there become pointers.

**Pointer row shape (frozen).** Each pointer row reads `` `sp_<tool>` (MCP) — CLI fallback: `spur <noun> <verb> … --json` ``. Keep the existing table column layout so parity parsers still read it.

**Where.**
- `references/{tasks,features,rules,workflows,decision,agent,history,self,builder,projects,serve}.md` (hand-owned regions only).
- `SKILL.md` (new "Retirement preconditions" section).

**Dependencies.** Tasks 1593 to 1595 have landed. Their final spellings (`trace --view progress`, `self maintain --reset-history`, unhidden `task record`/`verdict`) are what this task documents.

**Anti-patterns.**
- Do not edit generated inventory regions.
- Do not delete CLI-only verb docs because they seem rarely used.
- Do not touch the R12 files.
- Do not remove the CLI fallback line: MCP is opt-in.

### Plan

1. Capture the baselines: the `commandSurface` JSON and `wc -l` of the skill (3,403).
2. R9: for each reference, rewrite the prose for the operations mapped in `mcp-tools.md` into pointer rows.
3. R10: add the retirement preconditions to `SKILL.md`.
4. R7: diff the `commandSurface` JSON for the kept verbs. R12: run `git diff --stat` and confirm none of the R12 files appear.
5. R11: run the parity tests, `bun run reference-inventory-check` and `bun run spur-check`, and record the line delta in Solution.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
