---
schema_version: 1
name: Move agent-spec listing to agent status and history reset under self maintain
status: done
template: feature-impl
created_at: 2026-12-14T07:50:06.009Z
updated_at: "2026-12-15T00:07:47.820Z"
feature_id: A372
priority: P2
tags:
  - cli
  - agent
  - history

dependencies: ["1592"]
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1594. Move agent-spec listing to agent status and history reset under self maintain

### Background

Covers A372 R3, R4, R11. `agent list --specs` duplicates the spec view that `agent status` owns. `history reset` is a destructive maintenance action listed on the read-mostly history noun.

**Refine corrections (2026-12-14)**

- **"agent status must be extended to report specs."** Reality: it already lists every spec with live status and member session, and degrades to `stopped` when the server is unreachable (`apps/cli/src/commands/agent/status.ts:15-37,71`). `list --specs` runs its own copy of that logic (`agent/list.ts:20-45`). Resolution: R3 hides the `--specs` option and points callers at `status`; no status change. `sp_agent_status` reads `listAgentSpecs()` directly (`apps/server/src/modules/mcp/tools-coordination.ts:26-28`), so the MCP tool is untouched by construction.
- **"The reset guard lives in the shared service."** Reality: the `--yes` guard is CLI-side (`history/reset.ts:20-36`); `HistoryService.resetHistory()` has no guard. Resolution: Design extracts the guard and render into one exported CLI function that both spellings call. The service stays guard-free.
- **Flag name for the new spelling was not frozen.** Resolution: `spur self maintain --reset-history --yes`, matching the existing boolean flags `--vacuum` and `--retention` (`self/maintain.ts:35-36`).

### Requirements

- [x] R3. Hide the `agent list --specs` option from help (commander `Option.hideHelp()`); it stays accepted for one release and its output is unchanged.
  - `agent list` help says it lists detected coding agents only.
  - `agent status` output is unchanged.
  - `sp_agent_status` output is unchanged.
- [x] R4. `spur self maintain --reset-history --yes [--json|--json-envelope]` performs the same wipe as `history reset --yes`, with identical output.
  - Without `--yes`, it refuses with the same message, JSON error and exit 1.
  - `--reset-history` cannot be combined with `--vacuum` or `--retention`; the combination exits 2 with a usage error.
  - `history reset` stays registered with `{ hidden: true }`.
- [x] R11. Live callers name the surviving spelling:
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

- [x] AC1 — agent status owns agent-spec listing and agent list keeps detected agents only (req: R3)
- [x] AC2 — history reset moves under self maintain with a hidden alias (req: R4)
- [x] AC3 — Callers and docs follow each surface change in the same task (req: R11)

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

Two surface moves granted in 1592 (consent rows (b) and (c)), each built by extracting the existing body into one exported function so both spellings cannot drift.

**Change map**

- `apps/cli/src/commands/history/reset.ts:15` — `runHistoryReset(context, { yes, json, jsonEnvelope })` is the command body moved without change (the `--yes` guard, the refusal JSON error, `svc.resetHistory()`, the cleared/skipped/unknown rendering). `:63` registers `history reset` with `{ hidden: true }`. The guard stays in the CLI: `HistoryService` is left guard-free as the design requires.
- `apps/cli/src/commands/self/maintain.ts:41` — `self maintain` gains `--reset-history` and `--yes`. `:46` routes a reset to `runHistoryReset`; `:53` rejects `--reset-history` combined with `--vacuum` or `--retention` with exit 2. Without `--reset-history`, maintenance behaviour is untouched.
- `apps/cli/src/commands/agent/list.ts:96` — description now names detected coding agents only and points at `agent status`; `:105` hides `--specs` with `.hideHelp()` (still accepted, unchanged output). The `--server` help text dropped its "(with --specs)" parenthetical so help no longer advertises a hidden flag.
- Docs swept (R11): `docs/help/{cmd_maintain,cmd_history,cmd_agent}.md`, `docs/help2/{maintain,history,agent,workflow,daily-development-workflow}.md`, `docs/help/spur-cli-matrix.md` (the two verbs leave the visible matrix and its counts; a note names both hidden aliases), `docs/help/how_to_use_spur_for_daily_software_development.md`, `docs/design/{history-cli-contracts,cli-contracts}.md`, `docs/04_DESIGN.md`, `plugins/sp/skills/spur-cli/references/{agent,history,self,serve}.md`, `plugins/sp/agents/expert-spur.md`, `plugins/sp/skills/spur-doctor/SKILL.md`, `plugins/sp/skills/spur-composer/SKILL.md`, `plugins/sp/tests/skill-structure.test.ts`. The generated reference inventories were regenerated (`reference-inventory`).
- Tests: `apps/cli/tests/commands/self/maintain.test.ts` pins the move — `--reset-history --yes --json` equals `history reset --yes --json`, the refusal without `--yes` is exit 1 with the same message, `--vacuum` is exit 2, and `history reset` is hidden yet registered. `apps/cli/tests/commands/agent/list.test.ts` pins `--specs` hidden in `--help` and still working.

**Not touched, by scope:** `HistoryService.resetHistory`, `FleetService.listAgentSpecs`, the MCP `sp_agent_status` tool (it reads `listAgentSpecs()` directly), alias removal (A371 / C7-b), dated history rows.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R3 | MET | `apps/cli/tests/commands/agent/list.test.ts:94`, `apps/cli/tests/commands/agent/list.test.ts:259` and `apps/cli/tests/commands/agent/list.test.ts:281` passed for legacy specs, status and hidden help. The targeted MCP roster test at `apps/server/tests/modules/mcp-module.test.ts:2204` passed. |
| R4 | MET | `apps/cli/tests/commands/self/maintain.test.ts:152-205` passed for reset parity on isolated migrated SQLite databases, confirmation, exclusion and hidden help. The history reset tests at `apps/cli/tests/commands/history/reset.test.ts:20-67` also passed. |
| R11 | MET | Plugin help, CLI surface, flag and skill parity passed. The canonical examples are in `docs/help/cmd_workflow.md:409`, `docs/help2/workflow.md:253`, and `docs/design/cli-contracts.md:777`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R3 — agent status owns agent-spec listing and agent list keeps detected agents only | MET | test | `apps/cli/tests/commands/agent/list.test.ts:94`, `apps/cli/tests/commands/agent/list.test.ts:259` and `apps/cli/tests/commands/agent/list.test.ts:281` passed for legacy specs, status and hidden help. The targeted MCP roster test at `apps/server/tests/modules/mcp-module.test.ts:2204` passed. |
| R4 — history reset moves under self maintain with a hidden alias | MET | test | `apps/cli/tests/commands/self/maintain.test.ts:152-205` passed for reset parity on isolated migrated SQLite databases, confirmation, exclusion and hidden help. The history reset tests at `apps/cli/tests/commands/history/reset.test.ts:20-67` also passed. |
| R11 — Callers and docs follow each surface change in the same task | MET | test | Plugin help, CLI surface, flag and skill parity passed. The canonical examples are in `docs/help/cmd_workflow.md:409`, `docs/help2/workflow.md:253`, and `docs/design/cli-contracts.md:777`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R3 — hide `agent list --specs` from help, keep it accepted and unchanged; `agent list` help names detected agents only; `agent status` and `sp_agent_status` unchanged | MET | `agent/list.ts:96,105`; `--server`'s help no longer advertises the hidden flag; `list.test.ts` asserts both the omission and the working alias; no change to `agent/status.ts`, `listAgentSpecs`, or `tools-coordination.ts` |
| R4 — `self maintain --reset-history --yes` wipes like `history reset --yes` with identical output; refusal without `--yes`; exit 2 when combined with `--vacuum`/`--retention`; `history reset` hidden | MET | `history/reset.ts:15,63`, `self/maintain.ts:41,46,53`; `maintain.test.ts` compares the JSON payloads across both spellings and pins the refusal and the usage error |
| R11 — live callers name the surviving spellings | MET | docs list in the Solution; `skill-structure.test.ts` updated to require `spur agent status`; help-docs parity, command-flag parity and cli-surface parity all green after regenerating the reference inventories |

#### SECUA

- **Correctness** — the `--yes` guard lives in the one shared function, so `self maintain --reset-history` cannot bypass it; the combination guard runs before the wipe so a usage error can never destroy anything.
- **Usability** — help stops advertising a hidden option, and the hidden `history reset` page says which command owns the wipe now.
- **Consistency** — `docs/help/spur-cli-matrix.md` drops both verbs from the visible matrix and adjusts the counts (history 7→6, workflow 13→12, unique 61→59, cells 86→84); a note names the hidden aliases. Generated reference regions were regenerated, not hand-edited.
- **Scope** — no change to `HistoryService`, `FleetService`, the MCP tool, or alias removal.

#### Findings

- **P2 (recorded, not fixed — same gap as 1592/1593):** this task also ran on the deferred (light-tier) gate lane (`1594-gate-mode.txt` → `deferred`), so the attempt manifest holds only `gate:missing` and the typed cert cannot resolve any gate entry. The review therefore certifies through the Markdown input. The fix belongs to the verdict surface: accept a light/deferred receipt bound to the same captured tree.
- **P3 (fixed during implementation):** `agent list`'s `--server` help still said "(with --specs)", which kept a hidden flag visible in `--help` and failed the omission assertion. The parenthetical is gone; the option text now describes only the live behaviour.

#### Residual risk

`--specs` and `history reset` remain callable and hidden until C7-b removes them; their byte-identity is protected by the shared function and the two new test cases. The matrix note is prose, so a future surface move must remember to update it alongside the counts.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T23:27:27.839Z todo → wip (system)
- 2026-12-14T23:28:35.186Z wip → testing (system)
- 2026-12-14T23:28:41.762Z testing → done (system)

