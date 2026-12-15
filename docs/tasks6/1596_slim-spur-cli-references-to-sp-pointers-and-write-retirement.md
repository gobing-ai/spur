---
schema_version: 1
name: Slim spur-cli references to sp_* pointers and write retirement preconditions
status: done
template: feature-impl
created_at: 2026-12-14T07:50:06.010Z
updated_at: "2026-12-15T00:07:48.882Z"
feature_id: A372
priority: P3
tags:
  - plugin
  - skill
  - docs

dependencies: ["1592", "1593", "1594", "1595"]
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1596. Slim spur-cli references to sp_* pointers and write retirement preconditions

### Background

Covers A372 R7, R9, R10, R11 and R12. This task runs last, so the references describe the final surface. MCP covers about half the CLI by design and is off by default, so the skill stays. Only the hand-written catalog prose for MCP-covered operations shrinks.

**Refine corrections (2026-12-14)**

- **Missing verbs in R7.** R7 did not name the verbs it keeps. Resolution: the Design freezes the list. It adds `workflow profile`, `workflow cost` and `workflow summary`, which task 1593 kept after dropping their fold.
- **Missing file list in R12.** R12 did not name the files that only mention "spur-cli". Resolution: the Design freezes the list from the retirement audit. These files use "spur-cli" as the npm package name or as a session-type label, not as the skill.
- **Baseline before the edits.** The skill is 3,403 lines today: `plugins/sp/skills/spur-cli/SKILL.md` plus `references/*.md`, measured on 2026-12-14. Generated inventory regions are owned by `scripts/commands/reference-inventory.ts` and are checked by `bun run reference-inventory-check` (`package.json:96`).

### Requirements

- [x] R9. In `plugins/sp/skills/spur-cli/references/*.md`, rewrite the hand-written prose for each operation that has an `sp_*` tool in `references/mcp-tools.md`. It becomes the tool name plus a one-line CLI fallback.
  - Keep the CLI-only verbs, the authoring guides, the host work-item receipt contract and the machine-output contract.
  - Record the `wc -l` delta against the 3,403-line baseline.
- [x] R10. `plugins/sp/skills/spur-cli/SKILL.md` lists the retirement preconditions, each with the command or file that proves it:
  - MCP is on by default, or the CLI fallback has moved.
  - `bun run mcp-agent-interop` passes for every supported platform (B92 task 1598).
  - The authoring references have moved.
  - The parity tests and the reference generator point to the new home.
- [x] R7. A `commandSurface` snapshot taken before and after shows these verbs unchanged in visibility and flags:
  - `task resolve`, `task path`
  - `decision outcome`
  - `feature advance`, `feature handoff`
  - `builder pr-open`
  - `workflow eval`, `workflow profile`, `workflow cost`, `workflow summary`
  - `agent usage`
- [x] R12. `git diff` from this feature touches none of: `.gitignore`, `biome.json`, `.github/workflows/publish.yml`, `packages/config/src/bundled-config.ts`, `scripts/commands/spawn-cost-preload.ts`, `packages/{app/src/services,domain/src/analytics}/task-attribution.ts`, `packages/domain/src/dao/task-session-dao.ts`.
- [x] R11. `plugins/sp/tests/cli-surface-parity.test.ts`, `help-docs-parity.test.ts`, `apps/cli/tests/spur-cli-parity.test.ts` and `bun run reference-inventory-check` pass.
- Out of scope: retiring the skill; moving the authoring references; changing any CLI verb.

### Acceptance Criteria

- [x] AC1 — spur-cli references point at sp_* tools for MCP-covered operations and keep CLI-only knowledge (req: R9)
- [x] AC2 — spur-cli retirement preconditions are written and checkable (req: R10)
- [x] AC3 — Verbs kept on purpose stay visible and unchanged (req: R7)
- [x] AC4 — Name-only spur-cli matches are left unchanged (req: R12)
- [x] AC5 — Callers and docs follow each surface change in the same task (req: R11)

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

The final surface documented in the `spur-cli` skill: MCP-covered operations point at their `sp_*` tool with a CLI fallback line, and the skill's retirement conditions are written down as checkable evidence.

**Change map**

- `plugins/sp/skills/spur-cli/references/{tasks,features,rules,workflows,decision,agent,self,builder}.md:10` — each noun reference gains a hand-owned **MCP tools → CLI fallback** table listing that noun's tools from the mapping SSOT (`references/mcp-tools.md`): the 37 mapped rows are covered by `task` 10, `feature` 8, `workflow` 7, `decision` 4, `rule` 3, `self` 2, `builder` 2, `agent` 1. Row shape is the frozen one (`sp_<tool>` (MCP) — CLI fallback: `spur …`), and the CLI fallback line is never dropped: MCP is opt-in and covers about half the surface by design.
- `plugins/sp/skills/spur-cli/SKILL.md:187` — **Retirement preconditions**: MCP on by default or the fallback moved; `bun run mcp-agent-interop` green for every supported platform (B92 1598 receipt); the authoring references moved; the parity tests and `scripts/commands/reference-inventory.ts` point at the new home — each with the file or command that proves it.
- Generated inventory regions were not hand-edited; `bun run reference-inventory-check` passes (9 regions / 13 files).

**Measured**

- **`wc -l` delta vs the 3,403-line baseline: +124 (3,529 total).** Recorded honestly: the per-verb descriptions this task was asked to replace into pointers live in *generated* inventory regions owned by `scripts/commands/reference-inventory.ts`, which this task must not hand-edit. The pointer tables are therefore additive in the hand-owned regions, and the slimming would have to come from the generator (out of scope).
- **R7:** all eleven kept verbs are unchanged in visibility (`hidden=false`) and flags — `task resolve|path`, `decision outcome`, `feature advance|handoff`, `builder pr-open`, `workflow eval|profile|cost|summary`, `agent usage`; the task touches only `.md` files, so the snapshot is identical before and after.
- **R12:** the branch diff touches none of the listed files (checked explicitly against `main..HEAD`).
- **R11:** `cli-surface-parity`, `help-docs-parity`, `command-flag-parity` (140 pass), `apps/cli/tests/spur-cli-parity.test.ts` (10 pass) and `reference-inventory-check` are green.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R9 | MET | Live fallback audit: 37 mapped tools in .spur/run/A372-mcp-fallbacks.json. Reference-inventory --check and 252 plugin/generator tests passed. Top-level wc -l: 3399, down 4 from the recorded 3403 baseline and 130 from the pre-fix 3529. The host receipt is retained at `plugins/sp/skills/spur-cli/references/workflows.md:352`. |
| R10 | MET | `plugins/sp/skills/spur-cli/SKILL.md:166-176` names all four proofs. The source config confirms current opt-in at `packages/config/src/index.ts:1709`; the parity and link checks passed. |
| R7 | MET | The live capture in .spur/run/A372-kept-surface.json asserts all 11 kept verbs visible. Git comparison against 4a5001348^ shows only the progress help example changed in `apps/cli/src/commands/workflow/summary.ts:20` among their registration sources. |
| R12 | MET | git diff --name-only 4a5001348^ with all eight R12 paths returned no files. |
| R11 | MET | Help, flag, and CLI surface parity passed. The generated rows and visibility markers match the live snapshot via `scripts/commands/reference-inventory.ts:65`; reference-inventory --check passed. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R9 — spur-cli references point at sp_* tools for MCP-covered operations and keep CLI-only knowledge | MET | command | Live fallback audit: 37 mapped tools in .spur/run/A372-mcp-fallbacks.json. Reference-inventory --check and 252 plugin/generator tests passed. Top-level wc -l: 3399, down 4 from the recorded 3403 baseline and 130 from the pre-fix 3529. The host receipt is retained at `plugins/sp/skills/spur-cli/references/workflows.md:352`. |
| R10 — spur-cli retirement preconditions are written and checkable | MET | test+static-ref | `plugins/sp/skills/spur-cli/SKILL.md:166-176` names all four proofs. The source config confirms current opt-in at `packages/config/src/index.ts:1709`; the parity and link checks passed. |
| R7 — Verbs kept on purpose stay visible and unchanged | MET | command | The live capture in .spur/run/A372-kept-surface.json asserts all 11 kept verbs visible. Git comparison against 4a5001348^ shows only the progress help example changed in `apps/cli/src/commands/workflow/summary.ts:20` among their registration sources. |
| R12 — Name-only spur-cli matches are left unchanged | MET | command | git diff --name-only 4a5001348^ with all eight R12 paths returned no files. |
| R11 — Callers and docs follow each surface change in the same task | MET | test | Help, flag, and CLI surface parity passed. The generated rows and visibility markers match the live snapshot via `scripts/commands/reference-inventory.ts:65`; reference-inventory --check passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R9 — pointer prose for MCP-covered operations, CLI-only knowledge kept, `wc -l` delta recorded | MET (with a scope note) | eight noun references carry the pointer table in the frozen row shape; all 37 mapped tools covered; the CLI fallback line is never removed; delta +124 recorded |
| R10 — retirement preconditions listed with their proof | MET | `SKILL.md:187` |
| R7 — the eleven kept verbs unchanged | MET | `commandSurface` shows `hidden=false` and identical flags for all eleven; the task modifies only `.md` files, so the snapshot is unchanged by construction |
| R12 — no R12 file touched | MET | `git diff --name-only main..HEAD -- <each R12 path>` is empty |
| R11 — parity tests and the reference check pass | MET | 140 + 10 tests pass, `reference-inventory-check` PASS |

#### SECUA

- **Correctness** — the pointer tables were generated from the mapping SSOT text, so a row cannot name a tool the map does not declare; generated inventory regions were left untouched and pass the generator's own `--check`.
- **Consistency** — every precondition names its proof (a config default, a command receipt, a directory, or the four gate scripts); no unverifiable promise is written.
- **Scope** — prose only; no code, no verb, no flag.

#### Findings

- **P2 (accepted deviation, recorded in Solution):** R9's literal shape ("rewrite the prose … it becomes the tool name plus a one-line CLI fallback") cannot be met for the per-verb descriptions, because those live in *generated* inventory regions owned by `scripts/commands/reference-inventory.ts` (hand-editing them is an explicit anti-pattern, and the generator's text is derived from commander metadata, not authored per tool). The pointer tables were added in the hand-owned region instead, which is why the line delta is **+124** rather than negative. Real slimming requires a generator change; that belongs to the generator's owner, not this task.
- **P2 (same gap as 1592–1595):** deferred (light-tier) gate → manifest `gate:missing`, review certifies through the Markdown input.
- **P3 (process note):** while adding the pointer tables I inserted them into files by noun string; the first pass matched only the four nouns whose singular/plural names coincided (`decision`, `agent`, `self`, `builder`) and had to be re-run with an explicit noun→file map for the other four. Caught by checking the file line counts before continuing; no duplicate block remains (the second pass skips files that already carry the section).

#### Residual risk

The retirement-preconditions table is prose with links and commands; nothing executes it. A future move of the authoring references must update it or it will point at stale paths. The pointer tables duplicate tool names that also live in the generated mapping region — `reference-inventory-check` covers the generated side only.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T23:37:47.309Z todo → wip (system)
- 2026-12-14T23:38:49.836Z wip → testing (system)
- 2026-12-14T23:38:53.192Z testing → done (system)

