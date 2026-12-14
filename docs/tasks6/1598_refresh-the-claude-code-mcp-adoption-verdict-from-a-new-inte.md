---
schema_version: 1
name: Refresh the Claude Code MCP adoption verdict from a new interop receipt
status: todo
template: feature-impl
created_at: 2026-12-14T07:54:10.699Z
updated_at: "2026-12-14T18:25:13.117Z"
feature_id: B92

priority: P3
estimate_hours: 1
---

## 1598. Refresh the Claude Code MCP adoption verdict from a new interop receipt

### Background

B92 is in verifying, and its tasks 1392, 1393, 1394 and 1445 are done. `docs/design/mcp-agent-adoption.md` §2 still rates Claude Code `cli-only` from the 2026-11-22 receipt. On 2026-12-14 this Claude Code session had `mcp__spur__sp_*` tools loaded, so that verdict is probably out of date. This was found during the A372 idea run (inventory item I15).

**Refine corrections (2026-12-14)**

- **"Regenerated, never hand-edited" was wrong.** No generator exists for `docs/design/mcp-agent-adoption.md`: task 1393's change map shows it was hand-authored from the receipt. Its only code consumer, `packages/app/src/services/agent-mcp-readiness.ts:46,87,324`, cites it in strings and does not parse it. Resolution: the Claude Code rows are hand-edited from the new receipt's fields, and every cell is copied from the receipt.
- **A partial run keeps the other rows.** `--agents=claude` merges the existing rows (`scripts/commands/mcp-agent-interop.ts:624-640`) and rewrites `docs/reports/mcp-agent-interop-receipt.json` (`:33`). Resolution: only the Claude rows and their dates change. The doc's "Checked" line must show that the other rows are still from 2026-11-22.
- **Stronger evidence than "tools were loaded".** Claude Code is now 2.1.346; the receipt saw 2.1.221. `claude mcp list` reports `spur: spur mcp --gateway - ✔ Connected`, a stdio bridge. The MCP server code is unchanged since 2026-11-22 (no commits under `apps/server/src/modules/mcp`), and the protocol floor is still `2026-07-28` (`protocol.ts:192`). So Claude Code over direct HTTP stays rejected. Claude Code can move only to `mcp-stdio-bridge`, and only if the run records a completed call; loaded tools are not a completed call.
- **R3 is probably a no-op.** The spur-cli MCP-first section (`plugins/sp/skills/spur-cli/SKILL.md:72`) applies only when tools are present and doesn't name any agent. `references/mcp-tools.md:9` only links the matrix. Resolution: R3 is a consistency check that edits only if a sentence contradicts the new verdict.

### Requirements

- [ ] R1. The operator runs `bun run mcp-agent-interop --agents=claude`, which makes billable model turns. The rewritten `docs/reports/mcp-agent-interop-receipt.json` carries a new Claude Code row, and the other rows are byte-identical to the previous receipt.
- [ ] R2. The Claude Code row in each of these places in `docs/design/mcp-agent-adoption.md` is updated from the receipt: §1 Matrix (line 16), §2 Verdicts (line 51), the §3 cause note (line 67), and the Claude Code version in §1a (line 41).
  - Each cites the receipt path and the new `generatedAt`.
  - The "Checked" line names both dates.
  - The verdict becomes `mcp-stdio-bridge` only when the receipt records a completed stdio call. Otherwise it stays `cli-only`, with the new cause.
- [ ] R3. `plugins/sp/skills/spur-cli/SKILL.md` §"MCP-first when the tools are present" and `references/mcp-tools.md` contain no sentence that contradicts the new verdict.

### Acceptance Criteria

- [ ] AC1 — Adoption matrix records verified MCP support per agent (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T18:25:07.351Z

- **Who runs the proof.** The operator; it makes billable model turns. The task waits for the receipt.
- **Is HTTP possible?** Not while the server keeps the `2026-07-28` protocol floor. Only the stdio-bridge verdict can change.

### Design

**Evidence-only refresh.** No code change. The single input is the receipt from the operator's interop run.

**Edit rule.** Copy each changed cell from the receipt's Claude Code row: discovery, protocol, call outcome, tool counts and `generatedAt`. Do not infer anything from this session's tool list.

**Verdict rule** (same rule as the 2026-11-22 run, §3):
- A completed stdio call → `mcp-stdio-bridge`.
- A completed direct HTTP call → `mcp-http`. This is not expected while the server rejects protocol revisions older than `2026-07-28`.
- No completed call → `cli-only`.

**Anti-patterns.**
- Do not run the interop proof yourself; it makes billable turns.
- Do not edit other agents' rows.
- Do not change verdict wording in `agent-mcp-readiness.ts` unless a quoted fact changes.

### Plan

1. Ask the operator to run `bun run mcp-agent-interop --agents=claude` and hand back the result.
2. Confirm with `git diff docs/reports/mcp-agent-interop-receipt.json` that only the Claude Code row changed.
3. Update the four Claude Code places and the "Checked" line in `mcp-agent-adoption.md` (R2).
4. Re-read the `spur-cli` `SKILL.md:72` section and `mcp-tools.md`, and fix any sentence that contradicts the new verdict (R3).
5. Run `(cd packages/app && bun test tests/services/agent-mcp-readiness.test.ts)`, `bun test plugins/sp/tests/help-docs-parity.test.ts` and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T18:25:13.117Z backlog → todo (system)

