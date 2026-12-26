---
schema_version: 1
name: Align spur-cli skill docs and examples with MCP-first tool use
status: done
template: standard
created_at: 2026-12-22T20:29:26.039Z
updated_at: "2026-12-26T08:22:38.485Z"

dependencies: ["1681", "1682"]
priority: P2
estimate_hours: 4
feature_id: B92
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1683. Align spur-cli skill docs and examples with MCP-first tool use

### Background

Agents rarely use Spur's MCP tools even where they are available. This task finds out whether skill docs are a cause and fixes only what the data supports.

Baseline, 2026-11-29 to 2026-12-22, before the 1681 and 1682 fixes:

| Source | Result |
| --- | --- |
| Imported history, sessions with this repo as `cwd` | Claude: 1,148 tool calls containing a `spur` corpus command, 0 `sp_*` calls. pi: 200 and 0 |
| `system_events` MCP rows | 239: Codex 214, pi 17, others 8 |

The history figures are lower bounds, and history cannot show Codex MCP calls by tool name (see the 2026-12-25 corrections).

After the fixes, 2026-12-22T21:28Z to 2026-12-25: 103 `sp_*` calls in `system_events`, all from Codex, the last at 2026-12-24T05:03Z. Claude made 0 `sp_*` calls against 390 Bash calls containing a `spur` corpus command, in 18 sessions across all projects.

**Refine corrections (2026-12-22)**

- "Docs mostly show CLI examples" is only partly true → the MCP-first rule is already in `spur-cli/SKILL.md`, `cross-cutting.md` and `AGENTS.md`, and the spur-cli verb tables list the MCP tool first (task 1394) → scope narrowed to the procedural docs.
- "Align the examples" conflicts with task 1394, which decided not to rewrite CLI examples → replaced by short pointers, added only if the measurement supports them.
- "CLI examples cause the low use" is unproven → now a hypothesis; tool availability is checked first.
- `mcp-tools.md` says 41 tools but lists 45 → added as R2.

**Refine corrections (2026-12-25)**

- "The build went live 2026-12-22" is not a stable start → MCP began requiring a token later that day (`b6a0e088b8`), and auth keys were retired on 2026-12-24 (G94) → the window now starts 2026-12-26T00:00Z.
- "About half of Claude's rows have no `cwd`" counts messages, not sessions → 187 of 188 Claude sessions since 2026-11-29 have one, so the project is resolved per session.
- "Codex rows have no `cwd`" is true in the database only → the first line (`session_meta`) of each rollout file has it, and `source_file` points there.
- Counting Codex MCP calls by tool name in history finds none → Codex records every call as `exec`, with `tools.mcp__spur__sp_*` inside the script → Codex MCP counts come from `system_events`.
- "Sessions where the tools were available" cannot be read from the database → Claude transcripts list deferred tools in `deferred_tools_delta` attachments, which name `sp_*` tools in the 8 newest sessions for this repo → availability is read from transcripts.
- "Command `allowed-tools` may block MCP tools" is false for Claude Code → the field pre-approves tools and does not restrict them (https://code.claude.com/docs/en/skills.md) → replaced by two other causes: a permission prompt or denial, and tools listed by name only that must be loaded first.
- The wrong count of 41 is also in `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md` and `docs/design/embedded-mcp-server.md` → R2 widened.
- AC2 cited the parity test as proof, but it checks table rows, not prose → AC2 now uses a search.
- The title still says "examples"; the CLI cannot rename a task. The scope is measurement, count fixes and conditional pointers.

### Requirements

- [x] R1. Report MCP and CLI use per agent for the corpus operations that have both an `sp_*` tool and a CLI verb, over 2026-12-22T21:28Z to 2026-12-25T22:00Z. The report includes the script, window, exclusions, and how many sessions had the tools, did not, or are unknown.
- [x] R2. No doc states a hand-written total of `sp_*` tools: `plugins/sp/skills/spur-cli/references/mcp-tools.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md` and `docs/design/embedded-mcp-server.md`. Dated observations, such as "lists 45 tools" in `mcp-agent-adoption.md`, stay.
- [x] R3. Each agent with low MCP use has one recorded cause with evidence: tools not available, tools listed but not loaded, call denied or failed, or tools usable but the CLI chosen. Otherwise it is marked unknown.
- [x] R4. Only if R3 finds "listed but not loaded" or "usable but the CLI chosen", procedural docs that lead with a CLI corpus command point to the MCP-first rule at that place. The rule text stays in `cross-cutting.md`.
- [x] R5. Every operation with both surfaces keeps its CLI fallback, and no guidance branches on agent identity.
- [x] R6. If R4 changed docs, the report says their effect is not measured yet and names the task that measures it over a second window (1722).

**Out of scope:** rewriting CLI examples, a new `spur` command or flag, changes to MCP server, permission or agent configuration, and removing the CLI fallback.

### Acceptance Criteria

- [x] AC1 — Use is measured per agent (req: R1)
  - Given the window has closed and history is imported past its end, when the recorded script runs, then it reports MCP calls, CLI calls and session availability per agent, and lists what it cannot attribute. Observed by rerunning the script saved with the report in `docs/reports/`.
- [x] AC2 — No doc states a tool total (req: R2)
  - Given the four files in R2, when `grep -nE '\b[0-9]+ (built-in )?.?sp_|catalog \([0-9]+ tools'` runs on them, then it finds nothing. Today it finds one line in each.
- [x] AC3 — Each low-use agent has an evidenced cause (req: R3) [docs-only]
  - Given the report, then each agent below 50% MCP share has one cause with a session or receipt reference, or is marked unknown. An agent with fewer than 20 counted operations is marked "too little data".
- [x] AC4 — Doc changes follow the evidence (req: R4)
  - Given no agent with a cause that R4 names, then no procedural doc changes; otherwise each changed file links the shared rule without repeating it. Observed by diff review and `plugins/sp/tests/bootstrap-budget.test.ts`.
- [x] AC5 — The CLI fallback is intact (req: R5)
  - Given the final docs, then the `mcp-tool-map-parity`, `cli-surface-parity` and `help-docs-parity` tests and `bun run plugin-smoke` pass, and diff review finds no agent-specific rule.
- [x] AC6 — The unmeasured effect is stated (req: R6) [docs-only]
  - Given changed docs, then the report shows the before figures per agent, says the effect is not measured yet, and names task 1722.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-22T20:49:38.261Z

- **Rewrite CLI examples as MCP calls?** Closed: no. Task 1394 keeps the CLI as source of truth and fallback, with the map as the single bridge.
- **Add a public `spur` command for the measurement?** Closed: no. A recorded read-only query is enough.
- **What counts as low use?** Closed: under 50% of MCP-covered operations in sessions with the tools. This is a working threshold, not a measured one.
- **Drop the CLI fallback once MCP use is high?** Closed: out of scope; `spur-cli/SKILL.md` lists the retirement preconditions.

#### Q&A entry — 2026-12-25

- **When does the window start?** Closed: 2026-12-26T00:00Z, after the last MCP auth change. Data from 2026-12-22 to 2026-12-25 is context only.
- **Must R2 wait for the window?** Closed: no. It does not depend on the measurement.
- **Match the B92 scenario titles?** Closed: no. The ACs measure and follow up on B92 R4, so the task is marked `ac_altitude: task-local`.
- **Agents with little data?** Closed: under 20 counted operations gives no verdict. Like the 50% line, this is a working threshold.

#### Q&A entry — 2026-12-25T22:40:55.578Z

- **Which CLI calls count in the share?** Closed: only those from this project's sessions, because the MCP events are already limited to `spur-new`. The first version of the script counted CLI calls from every project.
- **Where do pi sessions get their project?** Closed: from `cwd` in the first transcript line, like Codex. Most pi sessions have no `cwd` in the database.
- **Do sibling worktrees count?** Closed: yes. Batch runs use `spur-new-<run>` folders beside the repo, as well as `.spur/worktrees/`.
- **Can the hand-check sample leak secrets?** Closed: no longer. It prints the verb and a transcript reference, not the command text, which resolves the P3 finding in Review.
- **What is Claude Code's `actor` in `system_events`?** Closed: `claude-code`, seen on a real `sp_task_check` call at 2026-12-25T19:16:28Z.

#### Q&A entry — 2026-12-26T00:07:06.850Z

- **Which window does R1 use?** Closed: 2026-12-22T21:28Z to 2026-12-25T22:00Z, replacing the answer of 2026-12-25 ("2026-12-26T00:00Z"). The operator asked to finish the task now. MCP auth and server changes fall inside this window, so the report records them as a limit.
- **Where is the before/after comparison?** Closed: task 1722, outside B92. It needs data from after the changed plugin is installed.
- **Why are AC3 and AC6 marked `[docs-only]`?** Closed: they check what the report says, and no test runs that. AC1 and AC2 have tests.

- **Is task 1722 still outside B92?** Closed 2026-12-26: no, the operator had it linked to B92, which was reopened for it.

### Design

**Approach:** measure, find the cause, then make the smallest doc change the cause supports. Editing docs first was rejected because the effect could not be told apart from the 1681/1682 fixes.

**No new API.** The outputs are `docs/reports/mcp-cli-usage.md`, its read-only script `docs/reports/mcp-cli-usage.ts`, and doc edits. The script opens `.spur/spur.db` with `readonly: true` and takes the window start and end as arguments.

**What counts**

- Operations: rows of the tool map with a CLI verb. The MCP-only tools (`sp_self_actions`, `sp_worker_*`) are left out.
- MCP calls: `system_events` rows named `mcp.tool.called` or `mcp.tool.failed`, with `$.data.origin` = `built-in` and `$.context.project.name` = `spur-new`, grouped by `actor`. This is the only source for Codex. For Claude and pi, compare with `history_tool_call.tool_name` and report any gap.
- CLI calls: `history_tool_call.args_raw` for shell tools (`Bash`, `bash`, Codex `exec`). Count each `spur <noun> <verb>` or `apps/cli/src/index.ts <noun> <verb>`, since one call can hold several. Skip `--help`. Check 20 random matches per agent by hand and report the error rate, because search patterns and heredocs also match.
- Report CLI calls that pipe or redirect output separately. They stay in the share.
- Share = MCP / (MCP + CLI), per agent.

**Which sessions count**

- Project: `history_message.cwd` per session; for Codex, `payload.cwd` in the first line of the rollout at `source_file`. A session with neither is unattributed, not zero use.
- Leave out sessions with a `cwd` under `.spur/run/` or a temp folder: they are test fixtures. Count `.spur/worktrees/` sessions as this project.
- Availability: for Claude, `sp_*` names in the transcript's `deferred_tools_delta` attachments. For pi, the `mcp__spur` namespace in the opening system message. For Codex, and for pi without that line, an `sp_*` call in the session proves the tools were there; without one, the session is unknown. `docs/reports/mcp-agent-interop-receipt.json` gives context per agent, not proof per session.
- `system_events` rows have no session id, so MCP calls join to agents, not to sessions. Report the share over all project sessions, and availability beside it.

**Causes (R3)**

- Listed but not loaded: the Claude transcript names the tools and has no `ToolSearch` call that loads them; for pi, the namespace is listed and no `sp_*` call follows.
- Denied or failed: an error result in the transcript, or an `mcp.tool.failed` row.
- If the cause is availability, denial or failure, record it and propose a separate task. This one changes docs only.

**Docs**

- R2: remove the number from the prose. Do not replace it with 45. The parity test already guards the rows.
- Candidates for R4: `spur-dev/references/{execution-workflow,planning-workflow,dev-operations,execution-batch}.md`, `code-verification/SKILL.md`, `code-implementation/SKILL.md`, `spec-decomposition/references/decomposition.md`. One pointer per file, before its first CLI corpus command. For "listed but not loaded", the rule in `cross-cutting.md` also says to load the tools first.
- Leave alone: shell blocks that pipe `--json`, CLI-only operations, and `wayfinder/SKILL.md`, which rules out MCP tools on purpose.

**Dependencies:** 1681 supplies complete MCP events and 1682 supplies Codex access; both are done. No other task is open or in progress as of 2026-12-25.

### Plan

- [x] R2, any time: remove the hand-written tool totals from the four files; run the AC2 search and `mcp-tool-map-parity`.
- [x] Before measuring, confirm history is imported past the window end. The MCP auth and server changes inside the window are recorded as a limit in the report.
- [x] R1: write and run `docs/reports/mcp-cli-usage.ts`; save the results in `docs/reports/mcp-cli-usage.md`.
- [x] R3: record a cause for each low-use agent.
- [x] R4: if the evidence supports it, add the pointers to the candidate docs.
- [x] R5: run the parity and budget tests, `bun run plugin-smoke` and `bun run spur-check`.
- [x] R6: state in the report that the effect is not measured yet; task 1722 measures it.

### Solution

Goal: measure MCP and CLI use per agent, record why use is low, and point the procedural docs to the MCP-first rule because the evidence supports it.

Result: MCP share is Claude 0% (1 of 439), Codex 13% (102 of 758), pi 0% (0 of 882). Claude and pi list the tools but almost never load them; Codex can use them and mostly chooses the CLI. The effect of the doc change is not measured here; task 1722 does that.

| File | What / why |
| --- | --- |
| `docs/reports/mcp-cli-usage.md:1` | New report: result, causes with session references, limits, hand-check rates and the script output (R1, R3, R6). |
| `docs/reports/mcp-cli-usage.ts:1` | Read-only measurement script (R1). This pass added pi availability from the opening system message, and fixed `--help` and pipe detection inside JSON-encoded commands, which had counted some help calls as use. |
| `scripts/commands/mcp-cli-usage-report.test.ts:1` | Runs the script on a seeded database: window, project, `--help`, later-line pipes and availability (AC1). |
| `plugins/sp/tests/mcp-tool-map-parity.test.ts:71` | New check that the four docs state no tool total (AC2). |
| `plugins/sp/skills/spur-dev/references/cross-cutting.md:22` | The rule now says to load tools that are listed by name only (R4). |
| `plugins/sp/skills/spur-dev/references/execution-workflow.md:11`, `plugins/sp/skills/spur-dev/references/planning-workflow.md:12`, `plugins/sp/skills/spur-dev/references/dev-operations.md:14`, `plugins/sp/skills/spur-dev/references/execution-batch.md:29`, `plugins/sp/skills/code-verification/SKILL.md:86`, `plugins/sp/skills/code-implementation/SKILL.md:23`, `plugins/sp/skills/spec-decomposition/references/decomposition.md:22` | One pointer each to the shared rule, before the first CLI corpus command (R4). |
| `docs/03_ARCHITECTURE.md:1586`, `docs/04_DESIGN.md:111`, `docs/design/embedded-mcp-server.md:93`, `plugins/sp/skills/spur-cli/references/mcp-tools.md:3` | Hand-written tool totals removed (R2, committed earlier). |

Scope change (operator instruction, 2026-12-25): the window moved from 2026-12-26 → 2027-01-02 to 2026-12-22T21:28Z to 2026-12-25T22:00Z, and the before/after comparison moved to task 1722. MCP auth and server code changed inside this window; the report lists that as a limit.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/mcp-cli-usage.md:1, docs/reports/mcp-cli-usage.ts:1, scripts/commands/mcp-cli-usage-report.test.ts:25 |
| R2 | MET | docs/03_ARCHITECTURE.md:1586, docs/04_DESIGN.md:111, docs/design/embedded-mcp-server.md:93, plugins/sp/skills/spur-cli/references/mcp-tools.md:3 |
| R3 | MET | docs/reports/mcp-cli-usage.md:12, docs/reports/mcp-cli-usage.md:13, docs/reports/mcp-cli-usage.md:14 |
| R4 | MET | plugins/sp/skills/spur-dev/references/cross-cutting.md:22, plugins/sp/skills/spur-dev/references/execution-workflow.md:11, plugins/sp/skills/spur-dev/references/planning-workflow.md:12, plugins/sp/skills/spur-dev/references/dev-operations.md:14, plugins/sp/skills/spur-dev/references/execution-batch.md:29, plugins/sp/skills/code-verification/SKILL.md:86, plugins/sp/skills/code-implementation/SKILL.md:23, plugins/sp/skills/spec-decomposition/references/decomposition.md:22 |
| R5 | MET | plugins/sp/skills/spur-dev/references/cross-cutting.md:22 |
| R6 | MET | docs/reports/mcp-cli-usage.md:6 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | static-ref | docs/reports/mcp-cli-usage.md:12, docs/reports/mcp-cli-usage.md:13, docs/reports/mcp-cli-usage.md:14 |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC6 | MET | static-ref | docs/reports/mcp-cli-usage.md:6 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Scope: the working tree changes listed in Solution, plus the four R2 docs committed earlier.

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | — | No open findings | — |

Fixed during this review:

- `docs/reports/mcp-cli-usage.ts:156`: `--help` calls inside JSON-encoded commands were counted as use, and a pipe on a later line marked a call as piped. Fixed, with a test; the Codex count fell from 683 to 656 and the conclusions did not change.
- `config/test-lanes.json:770`: the new test was missing from the generated manifest. Regenerated.
- `plugins/sp/skills/code-implementation/SKILL.md:21`: the new pointer put the file over its size budget. Folded into the intro sentence.

Design conformance: the documented deviations are the earlier window and the before/after comparison moved to 1722 (Solution, scope change).

Checks on the final tree: full gate PASS (15831 pass, 0 fail, 1150 files), which includes the script test, the tool-total test, and the parity and budget tests. Run separately, not captured by the gate: `bun run plugin-smoke` PASS, the AC2 search finds nothing (exit 1), and rerunning the script gives the figures in the report.

Known limits, stated in the report: MCP auth and server code changed inside the window, and the effect of the pointers is not measured yet (task 1722).

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `docs/reports/mcp-cli-usage.md:1`, `docs/reports/mcp-cli-usage.ts:1`, `scripts/commands/mcp-cli-usage-report.test.ts:25` |
| R2 | MET | `docs/03_ARCHITECTURE.md:1586`, `docs/04_DESIGN.md:111`, `docs/design/embedded-mcp-server.md:93`, `plugins/sp/skills/spur-cli/references/mcp-tools.md:3` |
| R3 | MET | `docs/reports/mcp-cli-usage.md:12`, `docs/reports/mcp-cli-usage.md:13`, `docs/reports/mcp-cli-usage.md:14` |
| R4 | MET | `plugins/sp/skills/spur-dev/references/cross-cutting.md:22`, `plugins/sp/skills/spur-dev/references/execution-workflow.md:11`, `plugins/sp/skills/spur-dev/references/planning-workflow.md:12`, `plugins/sp/skills/spur-dev/references/dev-operations.md:14`, `plugins/sp/skills/spur-dev/references/execution-batch.md:29`, `plugins/sp/skills/code-verification/SKILL.md:86`, `plugins/sp/skills/code-implementation/SKILL.md:23`, `plugins/sp/skills/spec-decomposition/references/decomposition.md:22` |
| R5 | MET | `plugins/sp/skills/spur-dev/references/cross-cutting.md:22` |
| R6 | MET | `docs/reports/mcp-cli-usage.md:6` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | `gate:test` |
| AC2 | MET | command | `gate:test` |
| AC3 | MET | static-ref | `docs/reports/mcp-cli-usage.md:12`, `docs/reports/mcp-cli-usage.md:13`, `docs/reports/mcp-cli-usage.md:14` |
| AC4 | MET | command | `gate:test` |
| AC5 | MET | command | `gate:test` |
| AC6 | MET | static-ref | `docs/reports/mcp-cli-usage.md:6` |

Verdict: PASS

### References

- Tasks 1394 (MCP-first guidance), 1681 (Observability accuracy), 1682 (Codex MCP access)
- `docs/design/mcp-agent-adoption.md`, `docs/reports/mcp-agent-interop-receipt.json`
- `plugins/sp/skills/spur-cli/references/mcp-tools.md`

### History

- 2026-12-25T19:17:32.127Z backlog → todo (system)
- 2026-12-25T19:28:24.888Z todo → wip (system)
- 2026-12-26T00:20:18.019Z wip → testing (system)
- 2026-12-26T00:20:19.131Z testing → done (system)

