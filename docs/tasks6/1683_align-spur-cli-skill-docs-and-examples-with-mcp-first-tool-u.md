---
schema_version: 1
name: Align spur-cli skill docs and examples with MCP-first tool use
status: backlog
template: standard
created_at: 2026-12-22T20:29:26.039Z
updated_at: "2026-12-24T00:35:14.328Z"

dependencies: ["1681", "1682"]
priority: P2
estimate_hours: 4
feature_id: B92
---

## 1683. Align spur-cli skill docs and examples with MCP-first tool use

### Background

Agents rarely use Spur's MCP tools even where they are available. This task finds out whether skill docs are a cause and fixes only what the data supports.

Baseline, 2026-11-29 to 2026-12-22, before the 1681 and 1682 fixes:

| Source | Result |
| --- | --- |
| Imported history, sessions with this repo as `cwd` | Claude: 1,148 tool calls containing a `spur` corpus command, 0 `sp_*` calls. pi: 200 and 0 |
| `system_events` MCP rows | 239: Codex 214, pi 17, others 8 |

The history figures are lower bounds. Codex rows have no `cwd`, about half of Claude's have none, and the ledger holds pi calls that history does not show.

**Refine corrections (2026-12-22)**

- "Docs mostly show CLI examples" is only partly true → the MCP-first rule is already in `spur-cli/SKILL.md`, `cross-cutting.md` and `AGENTS.md`, and the spur-cli verb tables list the MCP tool first (task 1394) → scope narrowed to the procedural docs.
- "Align the examples" conflicts with task 1394, which decided not to rewrite CLI examples → replaced by short pointers, added only if the measurement supports them.
- "CLI examples cause the low use" is unproven → now a hypothesis; tool availability is checked first.
- `mcp-tools.md` says 41 tools but lists 45 → added as R2.

### Requirements

- [ ] R1. Measure MCP and CLI use per agent for the corpus operations that have an `sp_*` tool, counting only sessions where the tools were available, over at least 7 days after the 1681/1682 build went live (2026-12-22). Record the query, window and exclusions.
- [ ] R2. The tool count in `plugins/sp/skills/spur-cli/references/mcp-tools.md` cannot disagree with its table.
- [ ] R3. For each agent with low MCP use, record the most likely cause with evidence: tools not available, tools not permitted by the command, or tools available but the CLI chosen.
- [ ] R4. Only if R3 finds "available but the CLI chosen", procedural docs that lead with a CLI corpus command point to the MCP-first rule at that place. The rule text stays in `cross-cutting.md`.
- [ ] R5. Every MCP-covered operation keeps its CLI fallback, and no guidance branches on agent identity.
- [ ] R6. If R4 changed docs, repeat R1 over an equal window and report the difference, including no change.

### Acceptance Criteria

- [ ] AC1 — Use is measured per agent (req: R1)
  - Given 7 days of data after the fix, when the recorded query runs, then it reports MCP calls, CLI calls and sessions with tools per agent, and lists what it cannot attribute. Observed by rerunning the query in `docs/reports/`.
- [ ] AC2 — The tool map states no wrong count (req: R2)
  - Given the map, then its prose carries no hand-written total. Observed by `plugins/sp/tests/mcp-tool-map-parity.test.ts`, which already checks the rows against the server.
- [ ] AC3 — Each low-use agent has an evidenced cause (req: R3)
  - Given the report, then each agent below 50% MCP share has one cause with a session or receipt reference, or is marked unknown.
- [ ] AC4 — Doc changes follow the evidence (req: R4)
  - Given no agent with "available but the CLI chosen", then no procedural doc changes; otherwise each changed file links the shared rule without repeating it. Observed by diff review and `plugins/sp/tests/bootstrap-budget.test.ts`.
- [ ] AC5 — The CLI fallback is intact (req: R5)
  - Given the final docs, then `mcp-tool-map-parity`, `cli-surface-parity` and `help-docs-parity` tests and `bun run plugin-smoke` pass.
- [ ] AC6 — The effect is reported (req: R6)
  - Given changed docs and a second equal window, then the report shows before and after per agent; given no doc change, then it says so.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-22T20:49:38.261Z

- **Rewrite CLI examples as MCP calls?** Closed: no. Task 1394 keeps the CLI as source of truth and fallback, with the map as the single bridge.
- **Add a public `spur` command for the measurement?** Closed: no. A recorded read-only query is enough.
- **What counts as low use?** Closed: under 50% of MCP-covered operations in sessions with the tools. This is a working threshold, not a measured one.
- **Drop the CLI fallback once MCP use is high?** Closed: out of scope; `spur-cli/SKILL.md` lists the retirement preconditions.

### Design

**Approach:** measure, find the cause, then make the smallest doc change the cause supports. Editing docs first was rejected because the effect could not be told apart from the 1681/1682 fixes.

- **Data:** MCP calls come from `system_events` (`mcp.tool.called` / `mcp.tool.failed`, by `actor`). CLI calls come from `history_tool_call.args_raw` joined to `history_message`. Count only verbs in the tool map.
- **Attribution:** `cwd` is missing for Codex and many Claude rows, so resolve the project per session and report the unattributed share. Do not treat missing rows as zero use.
- **Availability:** use the interop receipt, `docs/design/mcp-agent-adoption.md` and session tool lists. Command `allowed-tools` lists were seen to omit MCP tools; whether that blocks them is unverified and belongs to R3.
- **Candidate docs for R4:** `spur-dev/references/{execution-workflow,planning-workflow,dev-operations,execution-batch}.md`, `code-verification/SKILL.md`, `code-implementation/SKILL.md`, `spec-decomposition/references/decomposition.md`. One pointer per file, before its first CLI corpus command.
- **Leave alone:** shell blocks that pipe `--json`, CLI-only operations, and `wayfinder/SKILL.md`, which rules out MCP tools on purpose.
- **R2:** remove the number from the prose; the parity test already guards the rows.
- **If the cause is availability or permissions:** record it and propose a separate task. This one changes docs only.

### Plan

- [ ] Confirm 1681 and 1682 are done and 7 days of data exist after 2026-12-22.
- [ ] Remove the hand-written tool count from `mcp-tools.md`.
- [ ] Write and run the per-agent query; save the query and results in `docs/reports/`.
- [ ] Record a cause for each low-use agent.
- [ ] If the evidence supports it, add the pointers to the candidate docs.
- [ ] Run the parity and budget tests, `bun run plugin-smoke` and `bun run spur-check`.
- [ ] If docs changed, measure a second equal window and report the difference.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Tasks 1394 (MCP-first guidance), 1681 (Observability accuracy), 1682 (Codex MCP access)
- `docs/design/mcp-agent-adoption.md`, `docs/reports/mcp-agent-interop-receipt.json`
- `plugins/sp/skills/spur-cli/references/mcp-tools.md`

### History
