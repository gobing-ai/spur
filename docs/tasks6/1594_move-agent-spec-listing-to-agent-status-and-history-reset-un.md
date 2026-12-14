---
schema_version: 1
name: Move agent-spec listing to agent status and history reset under self maintain
status: todo
template: feature-impl
created_at: 2026-12-14T07:50:06.009Z
updated_at: "2026-12-14T16:53:29.846Z"
feature_id: A372
priority: P2
tags:
  - cli
  - agent
  - history

dependencies: ["1592"]
estimate_hours: 4
---

## 1594. Move agent-spec listing to agent status and history reset under self maintain

### Background

Covers A372 R3, R4, R11. `agent list --specs` duplicates the spec view that `agent status` owns. `history reset` is a destructive maintenance action listed on the read-mostly history noun.

**Refine corrections (2026-12-14)**

- **"agent status must be extended to report specs."** Reality: it already lists every spec with live status and member session, and degrades to `stopped` when the server is unreachable (`apps/cli/src/commands/agent/status.ts:15-37,71`). `list --specs` runs its own copy of that logic (`agent/list.ts:20-45`). Resolution: R3 hides the `--specs` option and points callers at `status`; no status change. `sp_agent_status` reads `listAgentSpecs()` directly (`apps/server/src/modules/mcp/tools-coordination.ts:26-28`), so the MCP tool is untouched by construction.
- **"The reset guard lives in the shared service."** Reality: the `--yes` guard is CLI-side (`history/reset.ts:20-36`); `HistoryService.resetHistory()` has no guard. Resolution: Design extracts the guard and render into one exported CLI function that both spellings call. The service stays guard-free.
- **Flag name for the new spelling was not frozen.** Resolution: `spur self maintain --reset-history --yes`, matching the existing boolean flags `--vacuum` and `--retention` (`self/maintain.ts:35-36`).

### Requirements

- [ ] R3. Hide the `agent list --specs` option from help (commander `Option.hideHelp()`); it stays accepted for one release and its output is unchanged.
  - `agent list` help says it lists detected coding agents only.
  - `agent status` output is unchanged.
  - `sp_agent_status` output is unchanged.
- [ ] R4. `spur self maintain --reset-history --yes [--json|--json-envelope]` performs the same wipe as `history reset --yes`, with identical output.
  - Without `--yes`, it refuses with the same message, JSON error and exit 1.
  - `--reset-history` cannot be combined with `--vacuum` or `--retention`; the combination exits 2 with a usage error.
  - `history reset` stays registered with `{ hidden: true }`.
- [ ] R11. Live callers name the surviving spelling:
  - `plugins/sp/agents/expert-spur.md:95`
  - `plugins/sp/skills/spur-doctor/SKILL.md:51,61`
  - `plugins/sp/tests/skill-structure.test.ts:2408,2441`
  - `plugins/sp/skills/spur-cli/references/{agent,history,self,serve}.md`
  - `docs/design/{history-cli-contracts,cli-contracts}.md`
  - Other `docs/design/*` mentions that describe live behaviour
- Out of scope:
  - Changing `HistoryService.resetHistory` or `FleetService.listAgentSpecs`
  - Removing the aliases (A371)
  - Dated history rows

### Acceptance Criteria

- [ ] AC1 — agent status owns agent-spec listing and agent list keeps detected agents only (req: R3)
- [ ] AC2 — history reset moves under self maintain with a hidden alias (req: R4)
- [ ] AC3 — Callers and docs follow each surface change in the same task (req: R11)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T16:53:17.027Z

- **Where the reset guard lives:** in a shared CLI function, not in the service. Only the CLI exposes reset.
- **Flag spelling:** `--reset-history`, a boolean like the existing maintain flags. A subcommand (`self maintain reset-history`) was rejected because maintain has no subcommands.

### Design

**Precondition:** task 1592 grants rows (b) and (c). For each refused row, drop that row's R-item and record the drop in the correction block.

**Frozen names**
- Flag `--reset-history` on `self maintain`, used with the existing `--yes` semantics. `self maintain` does not have `--yes` today, so add `--yes` to `self maintain`.
- Exported function `runHistoryReset(context, opts: { yes: boolean; json?: boolean; jsonEnvelope?: boolean })` in `apps/cli/src/commands/history/reset.ts`. It is the current `.action` body, moved without change.
- Option `--specs` on `agent list` becomes `new Option('--specs', …).hideHelp()`.

**Where**
- `history/reset.ts`: extract `runHistoryReset` and register the command with `{ hidden: true }`.
- `self/maintain.ts`: when `options.resetHistory` is set, reject `--vacuum` and `--retention` with exit 2, then `return runHistoryReset(...)`.
- `agent/list.ts:96-99`: change the description and hide the option.

**Why output stays identical:** both spellings call one function.

**Anti-patterns**
- Do not add the guard to `HistoryService`, because MCP and the app layer have no reset path to protect.
- Do not merge `list --specs` into status code.
- Do not drop `--specs` parsing.

**Handoff:** task 1596 documents the final spellings.

### Plan

0. Confirm the 1592 grants for rows (b) and (c).
1. Write the failing tests first.
   - `apps/cli/tests/commands/self/maintain.test.ts` (in-memory DB):
     - `--reset-history --yes --json` equals `history reset --yes --json`.
     - Without `--yes`, it exits 1 with the same JSON error.
     - With `--vacuum`, it exits 2.
   - `commandSurface` marks `history reset` hidden.
   - `apps/cli/tests/commands/agent/list.test.ts`:
     - `--help` omits `--specs`.
     - `--specs --json` output is unchanged.
2. Implement R4, then R3.
3. Sweep the R11 files.
4. Run `(cd apps/cli && bun test tests/commands/self tests/commands/agent tests/commands/history)`, `bun test plugins/sp/tests`, `bun run reference-inventory-check` and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
