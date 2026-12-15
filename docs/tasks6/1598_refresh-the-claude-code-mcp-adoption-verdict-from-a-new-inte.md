---
schema_version: 1
name: Refresh the Claude Code MCP adoption verdict from a new interop receipt
status: wip
template: feature-impl
created_at: 2026-12-14T07:54:10.699Z
updated_at: "2026-12-15T00:51:24.946Z"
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
- **Stronger evidence than "tools were loaded".** Claude Code is now 2.1.346; the receipt saw 2.1.221. `claude mcp list` reports `spur: spur mcp --gateway - ✔ Connected`, a stdio bridge. The protocol floor is still `2026-07-28` (`apps/server/src/modules/mcp/protocol.ts:21`) and the 2026-12-14 receipt records `serverProtocolFloor: 2026-07-28`; note the MCP server code HAS changed since 2026-11-22 (10 commits, latest `990231ec9` 2026-12-13), so that older premise is corrected here. So Claude Code over direct HTTP stays rejected. Claude Code can move only to `mcp-stdio-bridge`, and only if the run records a completed call; loaded tools are not a completed call.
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

**Change map**

- `docs/reports/mcp-agent-interop-receipt.json:3,49-50,81,96-97,131,135` — rewritten by the operator's `bun run mcp-agent-interop --agents=claude` run: new `generatedAt`, Claude Code 2.1.346 rows (HTTP `404`, stdio `toolsSeen`/`toolCount` 38, error excerpt `Not logged in · Please run /login`); every other agent row is untouched.
- `docs/design/mcp-agent-adoption.md:5` — the "Checked" line names both dates (Claude Code 2026-12-14, others still 2026-11-22).
- `docs/design/mcp-agent-adoption.md:16` — §1 matrix Claude Code row copies the receipt cells (10 → 38 tools, new `generatedAt`).
- `docs/design/mcp-agent-adoption.md:42-43` — §1a keeps the 2.1.221 check and records 2.1.346 / 38 tools from the new receipt.
- `docs/design/mcp-agent-adoption.md:52` — §2 verdict stays `cli-only` with the new receipt date.
- `docs/design/mcp-agent-adoption.md:68` — §3 cause note records the unauthenticated isolated `CLAUDE_CONFIG_DIR`, unchanged server code, and the unchanged `2026-07-28` protocol floor.

**Notes**

R3 needed no edit: `plugins/sp/skills/spur-cli/SKILL.md`'s MCP-first section and `references/mcp-tools.md` name no agent and contradict nothing. Evidence-only refresh — no code changed.

### Testing

Implemented: evidence-only refresh; the gate was NOT green on the full suite.

- `(cd packages/app && bun test tests/services/agent-mcp-readiness.test.ts)` — 10 pass.
- `bun test plugins/sp/tests/help-docs-parity.test.ts` — 3 pass.
- `bun apps/cli/src/index.ts self exec check` (run `dev-run-1598-51dd`) — FAIL, 2 of 14437 tests: `apps/cli/tests/commands/agent/fleet-runtime-production.test.ts:398` (expected `verifying`, got `active`) and `packages/app/tests/services/strategy-runtime-feature-production.test.ts:392` (`fleet.task.integrated` count 0, expected 1). Both pass in isolation on this same tree and are unrelated to this docs-only change — known 1555 full-suite cross-file interference. Two full-gate runs failed identically; receipts at `.spur/run/1598-check-receipt.fail-{flake-1555,run2}-20261214.json` and `.spur/run/1598-report.txt`.

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T18:25:13.117Z backlog → todo (system)
- 2026-12-14T23:34:33.703Z todo → wip (system)

