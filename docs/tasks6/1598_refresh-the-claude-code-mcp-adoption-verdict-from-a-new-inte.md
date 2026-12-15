---
schema_version: 1
name: Refresh the Claude Code MCP adoption verdict from a new interop receipt
status: done
template: feature-impl
created_at: 2026-12-14T07:54:10.699Z
updated_at: "2026-12-15T01:37:47.631Z"
feature_id: B92

priority: P3
estimate_hours: 1
done_forced: "false"
done_reason: unforced close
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

- [x] R1. The operator runs `bun run mcp-agent-interop --agents=claude`, which makes billable model turns. The rewritten `docs/reports/mcp-agent-interop-receipt.json` carries a new Claude Code row, and the other rows are byte-identical to the previous receipt.
- [x] R2. The Claude Code row in each of these places in `docs/design/mcp-agent-adoption.md` is updated from the receipt: §1 Matrix (line 16), §2 Verdicts (line 51), the §3 cause note (line 67), and the Claude Code version in §1a (line 41).
  - Each cites the receipt path and the new `generatedAt`.
  - The "Checked" line names both dates.
  - The verdict becomes `mcp-stdio-bridge` only when the receipt records a completed stdio call. Otherwise it stays `cli-only`, with the new cause.
- [x] R3. `plugins/sp/skills/spur-cli/SKILL.md` §"MCP-first when the tools are present" and `references/mcp-tools.md` contain no sentence that contradicts the new verdict.

### Acceptance Criteria

- [x] AC1 — Adoption matrix records verified MCP support per agent (req: R3)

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

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/reports/mcp-agent-interop-receipt.json:3` is the completed operator-run receipt. The Git diff and a byte-preserving serialized comparison confirmed all 18 non-Claude rows stayed identical. The global config integrity check passed. |
| R2 | MET | `docs/design/mcp-agent-adoption.md:16` and `docs/design/mcp-agent-adoption.md:52` agree with the receipt. The version and cause notes now link and date the exact receipt. The CLI-only verdict follows the failed stdio call, despite 38 tools being listed. |
| R3 | MET | `plugins/sp/skills/spur-cli/SKILL.md:74` gates MCP on actual tool availability and `plugins/sp/skills/spur-cli/references/mcp-tools.md:9` links the matrix. The receipt audit and MCP readiness tests passed; Claude Code remains cli-only. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R3 — Adoption matrix records verified MCP support per agent | MET | test+command | `plugins/sp/skills/spur-cli/SKILL.md:74` gates MCP on actual tool availability and `plugins/sp/skills/spur-cli/references/mcp-tools.md:9` links the matrix. The receipt audit and MCP readiness tests passed; Claude Code remains cli-only. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | repo-wide-gate | — | Lint, typecheck, and 49 pre-check rules passed. The canonical test runner declined concurrent coverage publication because run adc901aa holds the workspace lock. No full-suite PASS is claimed. |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T18:25:13.117Z backlog → todo (system)
- 2026-12-14T23:34:33.703Z todo → wip (system)
- 2026-12-15T01:37:46.687Z wip → testing (system)
- 2026-12-15T01:37:47.540Z testing → done (system)

