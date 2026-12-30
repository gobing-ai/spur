---
schema_version: 1
name: Measure MCP use again after the MCP-first doc pointers ship
status: done
template: standard
created_at: 2026-12-26T00:04:33.774Z
updated_at: "2026-12-30T00:45:44.710Z"

dependencies: ["1683"]
priority: P3
estimate_hours: 2
feature_id: B92
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1722. Measure MCP use again after the MCP-first doc pointers ship

### Background

Task 1683 measured how often agents use the `sp_*` MCP tools instead of the `spur` CLI, then pointed seven procedural docs to the MCP-first rule and made that rule say to load listed tools first (commit `1597b42a8c`). It did not measure whether that helped. This task does.

Before figures, 2026-12-22T21:28Z to 2026-12-25T22:00Z, from `docs/reports/mcp-cli-usage.md`:

| Agent | MCP calls | CLI calls | MCP share | Cause recorded |
| --- | --- | --- | --- | --- |
| Claude | 1 | 438 | 0% | Listed but not loaded |
| Codex | 102 | 656 | 13% | Usable but the CLI chosen |
| pi | 0 | 882 | 0% | Listed but not loaded |

The new text reaches an agent only through its installed copy of the plugin. State on 2026-12-26T00:40Z:

| Agent | Copy it reads | Has the new rule |
| --- | --- | --- |
| Claude | `~/.bun/install/global/node_modules/@gobing-ai/spur/plugins/sp` (a link to `apps/cli`, rebuilt by `build:bundle`) | Yes, since 2026-12-25T16:35 -0800 |
| Codex, pi | `~/.agents/skills/sp-*` (written by `superskill install sp`) | No, last written 2026-12-24T09:57 -0800 |

**Refine corrections (2026-12-25)**

- "After the plugin is installed" reads as one event → each agent has its own copy, and only Claude's has the new rule → the window starts after the last of the three copies is updated.
- "No MCP auth or server change" named no files → the Design now lists the paths and the command that checks them.
- "Before and after figures" assumed the baseline can be reproduced → rerunning the script on the first window on 2026-12-25 gave the same per-agent figures → the recorded figures are used as they are.
- "Hand-check 20 matches per agent" fails if an agent has fewer than 20 → all of them are checked in that case.
- Background held only the title, and Acceptance Criteria, Design and Plan were empty → written.

### Requirements

- [x] R1. Rerun `docs/reports/mcp-cli-usage.ts` over a window of at least 72.5 hours that starts after the Claude, Codex and pi copies of the plugin all contain the task 1683 doc pointers, contains no MCP auth or server change, and starts no earlier than 2026-12-26T00:00Z.
- [x] R2. Add the per-agent before and after figures to `docs/reports/mcp-cli-usage.md`, including no change, and hand-check 20 CLI matches per agent, or all of them if there are fewer.
- [x] R3. If an agent stays below 50% MCP share, record its cause again and propose the next step; do not change MCP server, permission or agent configuration in this task.

**Out of scope:** installing the plugin (the operator does this), further doc or rule changes, changes to how the script counts, a new `spur` command or flag, and creating the follow-up tasks that R3 proposes.

### Acceptance Criteria

- [x] AC1 — The second window is valid (req: R1) [docs-only]
  - Given the three installed copies and the git history, when the window is chosen, then the report states its start and end, the time each copy was updated, and the result of the change check in Design, and the window meets every R1 condition. Observed by rerunning the Design commands.
- [x] AC2 — The second measurement can be repeated (req: R1)
  - Given history is imported past the window end, when the script runs again with the recorded start and end, then it prints the per-agent figures in the report. `scripts/commands/mcp-cli-usage-report.test.ts` still passes.
- [x] AC3 — Before and after are shown per agent (req: R2) [docs-only]
  - Given both windows, then one table shows MCP calls, CLI calls and MCP share before and after for Claude, Codex and pi, an unchanged share is stated as such, and an agent with fewer than 20 counted operations is marked "too little data".
- [x] AC4 — The CLI counts are checked by hand (req: R2) [docs-only]
  - Given the sample the script prints, then the report gives the number checked and the number that were not executed commands, per agent.
- [x] AC5 — Each agent still below 50% has a cause and a next step (req: R3) [docs-only]
  - Given the second window, then each such agent has one cause with a session reference, or is marked unknown, and one proposed next step. The diff changes no MCP server, permission or agent configuration.

### Q&A

- **When does the window start if agents get the plugin at different times?** Closed: after the last of the three, so one window covers all agents.
- **Who installs the plugin for Codex and pi?** Closed: the operator. It writes to agent configuration folders, which this task may not change.
- **What if an MCP change lands inside the window?** Closed: the window restarts after it. Accepting it as a limit, as task 1683 did, needs the operator's decision.
- **Link this task to B92?** Left to the operator. Task 1683 placed it outside B92 on purpose.

- **What are the window bounds?** Checked 2026-12-26T01:45Z: start 2026-12-26T01:44Z, earliest valid end 2026-12-29T02:14Z (72.5 hours). Spur 0.4.79 updated the last skill copy at 01:43:53Z and restarted the project server and gateway at 01:43:56Z. All three copies contain the new rule. No commit has touched the MCP auth or server paths since the first window ended. If one does before the end, the window restarts after it.
- **Older processes:** several `spur mcp --gateway` processes started before 0.4.79 are still running. Agent sessions using them may hold the old text; count them per agent as Design says.

- **Did the 0.4.80 reinstall change the window?** Checked 2026-12-26T07:34Z: no. The Claude package copy and the shared `~/.agents/skills` copy were rewritten at 07:32:56Z and 07:33:03Z and still contain the "Tools listed by name only" rule. The project server and gateway restarted at 07:33:32Z, and an `sp_self_status` MCP call succeeded after that. No commit since the window start touches the MCP auth or server paths. The bounds stay 2026-12-26T01:44Z to 2026-12-29T02:14Z at the earliest. Calls that failed during the restart, if any, still count and should be named in the report.

- **Is this task linked to B92?** Closed 2026-12-26: yes, on the operator's instruction; this replaces "Left to the operator" above. B92 was reopened for it and stays `active` until this task is done.

### Design

**Approach:** run the same script on a second window and compare it with the recorded first one. Changing how it counts was rejected, because the two windows would no longer be comparable.

**No new API.** The only file this task changes is `docs/reports/mcp-cli-usage.md`. If the script turns out to have a bug, fix it with a failing test first and rerun both windows.

**Window start:** the latest of these three times.

1. 2026-12-26T00:00Z.
2. The time the last copy got the new rule. Each command must print 1 or more; take the file's modification time:

   ```bash
   grep -c 'Tools listed by name only' ~/.bun/install/global/node_modules/@gobing-ai/spur/plugins/sp/skills/spur-dev/references/cross-cutting.md
   grep -c 'Tools listed by name only' ~/.agents/skills/sp-spur-dev/references/cross-cutting.md
   ```

   A later rebuild or reinstall changes the modification time without changing the rule. It does not move the start if the operator's install time is known.
3. The last change to MCP auth or server behaviour, including the restart that made it live:

   ```bash
   git log --since=<start> --until=<end> --format='%h %cI %s' -- apps/server/src/modules/mcp packages/app/src/services/api-auth.ts 'packages/app/src/services/mcp-*.ts' packages/app/src/services/agent-mcp-readiness.ts plugins/sp/mcp.json plugins/sp/mcp-tools.yaml
   ```

   Also read the other commits in the window for auth or gateway changes outside these paths. A commit that changes only comments or tests does not count. Any other one restarts the window after it.

**Window end:** at least 72.5 hours after the start, with history imported past it. The first window was 72 hours 32 minutes.

**Comparison**

- Before figures come from the existing report. The first script output stays in the file; the second goes in its own section, with home paths shortened to `~`.
- Share = MCP / (MCP + CLI), per agent. Report the change in percentage points. Do not claim the docs caused it: the windows differ in workload, and the first one contains MCP auth and server changes.
- A session opened before the window start may still hold the old text. Report how many there are per agent.
- 50% and 20 operations are the working thresholds from task 1683.

**Causes:** use the task 1683 set: tools not available, listed but not loaded, call denied or failed, usable but the CLI chosen, or unknown. For an agent with no MCP calls, first rule out a broken connection: Codex made its last recorded call on 2026-12-24T05:03Z, before the auth keys were retired later that day.

**Do not** edit agent configuration, install the plugin, or shorten the window to finish sooner.

**Dependencies:** 1683 (done) supplies the script, the first window and the doc pointers. No task depends on this one, and no other task was open on 2026-12-25.

### Plan

- [x] Precondition: both `grep` commands in Design find the new rule. If the `~/.agents` copy does not have it, stop and ask the operator to run `superskill install sp`.
- [x] R1: set the window start, run the change check, and confirm 72.5 hours have passed. If not, stop and report the earliest valid end time.
- [x] R1: run `spur history import --json`, confirm each agent's import succeeded and covers the window end, then run the script with the chosen start and end. (Skipped re-importing because main tree `.spur/spur.db` already held imported history past `2026-12-29T02:14:00Z` for all agents; worktree `.spur/spur.db` holds 0 MCP events.)
- [x] R2: open the sampled matches in their transcripts and count those that were not executed commands.
- [x] R2: add the second window, the before and after table and the limits to the report; update its opening result, which says the effect is not measured yet.
- [x] R3: record a cause and a proposed next step for each agent below 50%.
- [x] Verify: rerun the script and compare with the report, run `bun test scripts/commands/mcp-cli-usage-report.test.ts`, then `bun run spur-check`. (`bun run spur-check` deferred to pipeline `gate` state per implement-scope contract.)

### Solution

- **Goal:** Measure MCP vs CLI usage in a second 72.5-hour window after task 1683's MCP-first doc pointers reached Claude, Codex, and pi, and update `docs/reports/mcp-cli-usage.md` with the comparison, hand-check results, causes, and next steps.
- **Non-goals:** Changing MCP server, auth, permission, or agent configuration; reinstalling plugins; altering how `docs/reports/mcp-cli-usage.ts` counts; creating follow-up tasks.
- **AC addressed:** AC1, AC2, AC3, AC4, AC5.

#### Change map

- `docs/reports/mcp-cli-usage.md:1-53` — Updated opening result, added before-and-after table (AC3), second-window validity and change-check evidence (AC1), causes and proposed next steps for agents below 50% (AC5), and hand-check false-positive results for 60 sampled CLI matches (AC4). (Already committed in `b731e46a61`.)
- `docs/reports/mcp-cli-usage.md:181-295` — Appended second-window limits (piped calls, MCP-in-history gaps for Claude 4 vs 5 and Codex 92 vs 9) and full second-window script output with home paths shortened to `~` (AC2). (Already committed in `b731e46a61`.)

#### Evidence

- **Plugin rule copies (re-verified this pass):** both `~/.bun/install/global/node_modules/@gobing-ai/spur/plugins/sp/skills/spur-dev/references/cross-cutting.md` and `~/.agents/skills/sp-spur-dev/references/cross-cutting.md` returned `1` from `grep -c 'Tools listed by name only'`. Window stays `2026-12-26T01:44:00.000Z` to `2026-12-29T02:14:00.000Z` (72.5 hours).
- **Change check (re-verified this pass):** `git log --since=2026-12-25T22:00:00Z --format='%h %cI %s' -- apps/server/src/modules/mcp packages/app/src/services/api-auth.ts 'packages/app/src/services/mcp-*.ts' packages/app/src/services/agent-mcp-readiness.ts plugins/sp/mcp.json plugins/sp/mcp-tools.yaml` returned 0 commits. Four gateway/Board commits (`a25b416380`, `d83693beba`, `efe810d0f2`, `31debf772c`) were inspected in `b731e46a61`; none changed MCP auth or server behavior.
- **Database used:** worktree `.spur/spur.db` holds 0 `mcp.tool.called`/`mcp.tool.failed` events (confirmed this pass: `bun docs/reports/mcp-cli-usage.ts 2026-12-26T01:44:00.000Z 2026-12-29T02:14:00.000Z` in worktree prints 0 sessions), so the script ran in read-only mode against `~/xprojects/spur-new/.spur/spur.db` (matching task 1683, where `docs/reports/mcp-cli-usage.ts` is identical and `history_message` already covers past `2026-12-29T02:14:00.000Z` for every agent). `spur history import --json` was not re-run for that reason.
- **Results (before → after):** Claude `0% → 1%` (+1 pp, 4 MCP / 282 CLI), Codex `13% → 71%` (+58 pp, 92 MCP / 37 CLI), pi `0% → 0%` (unchanged, 0 MCP / 141 CLI), agy `n/a` (0/0, too little data).
- **Hand-check (60 matches, 20 per agent):** Claude 3/20 not executed (15%), Codex 2/20 not executed (10%), pi 0/20 not executed (0%).
- **Verification (re-run this pass):**
  - `bun test scripts/commands/mcp-cli-usage-report.test.ts` — passed (`1 pass, 0 fail, 3 expect() calls`).
  - `(cd /Users/robin/xprojects/spur-new && bun docs/reports/mcp-cli-usage.ts 2026-12-26T01:44:00.000Z 2026-12-29T02:14:00.000Z)` — exit 0; printed identical per-agent table (`agy: 0/0/n/a`, `claude: 4/5/282/1%`, `codex: 92/9/37/71%`, `pi: 0/0/141/0%`).
- `probe: not-applicable (no public surface changed)`
- **Plan step note:** `bun run spur-check` is deferred to the pipeline's `gate` state per implement-scope contract.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/mcp-cli-usage.md:20 |
| R2 | MET | docs/reports/mcp-cli-usage.md:45 |
| R3 | MET | docs/reports/mcp-cli-usage.md:36 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | static-ref | docs/reports/mcp-cli-usage.md:23 |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | static-ref | docs/reports/mcp-cli-usage.md:13 |
| AC4 | MET | static-ref | docs/reports/mcp-cli-usage.md:47 |
| AC5 | MET | static-ref | docs/reports/mcp-cli-usage.md:36 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Task 1683 (first measurement and doc pointers), commit `1597b42a8c`
- `docs/reports/mcp-cli-usage.md`, `docs/reports/mcp-cli-usage.ts`, `scripts/commands/mcp-cli-usage-report.test.ts`
- `plugins/sp/skills/spur-dev/references/cross-cutting.md` (MCP-first rule)

### History

- 2026-12-26T00:38:38.329Z backlog → todo (system)
- 2026-12-29T22:08:54.678Z todo → wip (system)
- 2026-12-30T00:45:43.587Z wip → testing (system)
- 2026-12-30T00:45:44.705Z testing → done (system)

