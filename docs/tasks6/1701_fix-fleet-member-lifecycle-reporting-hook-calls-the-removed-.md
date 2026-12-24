---
schema_version: 1
name: "Fix fleet member lifecycle reporting: hook calls the removed spur agent report verb"
status: done
template: issue
created_at: 2026-12-23T23:17:28.536Z
updated_at: "2026-12-24T00:53:28.691Z"
feature_id: G92

ac_altitude: task-local
ac_numbering: task-local
priority: P1
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1701. Fix fleet member lifecycle reporting: hook calls the removed spur agent report verb

### Background

Fleet members report `working`/`blocked`/`idle` through a host hook, and the strategy runtime holds work for members it sees as blocked. That path has been dead since task 1512 (feature G81) removed `spur agent report`, and nothing noticed because the hook discards the child's output.

**Refine corrections (2026-12-23)**

- "Whether any other production code writes lifecycle rows is unverified" → verified: none does. The only writer path is `FleetService.reportLifecycle` (`packages/app/src/services/fleet-service.ts:1044`) → `recordLifecycle` (`packages/domain/src/dao/member-lifecycle.ts`), and only tests call it. The project database holds 0 `agent.lifecycle.changed` rows. R2 is answered and removed; its number stays unused.
- Old R4 (retire everything) was an alternative to R3, so both could never be met. It moved to Q&A as option (b); its number stays unused.
- "The existing hook tests cover this" → `plugins/sp/tests/hooks/agent-lifecycle.test.ts` checks only the argv against a stand-in `spur`, so it passes while the real verb is missing. R5 covers the gap.
- The member's nanosecond `--seq` exceeds the safe-integer range, so it is rounded to about 256 ns when stored. Hook events are much further apart, so this needs no change.

### Requirements

- [x] R1. Robin's restore-or-retire decision is recorded in Q&A before implementation starts. The items below specify option (a), restore; option (b) needs a new refine.
- [x] R3. When the hook runs for a fleet member, the member's state is stored as one `agent.lifecycle.changed` ledger row, a stale or repeated sequence writes nothing, and the strategy runtime holds work for a member whose latest state is `blocked`.
- [x] R5. An end-to-end check runs the real hook against the real CLI and a temporary project database, and is shown failing before the fix.
- [x] R6. A failed report leaves its error text in a project log file, while the hook still exits 0 and does not wait for the child.

**Out of scope:** `agent join`, `leave` and `wait` stay removed; guest records and binding pins are not restored; no server route or MCP tool; no change to the lifecycle table, event name or Board contract.

### Acceptance Criteria

```gherkin
Scenario: AC1 — The operator's decision is on record (req: R1)
  Given Q&A asks whether to restore or retire lifecycle reporting
  When implementation starts
  Then Q&A names the chosen option, the date and Robin as the decider

Scenario: AC2 — A hook event becomes a stored member state (req: R3; R5)
  Given a temporary project with a migrated database and SPUR_SPEC_ID set to a member id
  And a `spur` on PATH that runs this checkout's CLI
  When the real hook receives a permission-prompt Notification payload
  Then the database gains one agent.lifecycle.changed row for that member with state blocked
  And the same check failed before the fix because no row was written

Scenario: AC3 — A stale report changes nothing (req: R3)
  Given a member whose latest stored sequence is N
  When a report arrives with a sequence of N or lower
  Then no row is added and the command exits 0

Scenario: AC4 — A blocked member is held (req: R3)
  Given a member whose stored state came from the CLI report and is blocked
  When the strategy runtime plans the next dispatch
  Then it holds that member with reason member-blocked

Scenario: AC5 — A failed report is diagnosable and harmless (req: R6)
  Given a `spur` on PATH that prints an error and exits 1
  When the hook runs inside a project that has a .spur directory
  Then the hook exits 0 without waiting for the child
  And the error text appears in .spur/logs/agent-lifecycle.log
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-23T23:25:43.513Z

**Q1. Restore lifecycle reporting or retire it? — OPEN, owner: Robin.** This blocks implementation.

- **(a) Restore a hidden `spur agent report --state <s> --seq <n>` (recommended).** 1512's own Design says member lifecycle records remain, and its consumers still ship. It is the smallest fix. It does put back one verb that 1512 R4 removed with your consent, so it needs your consent again.
- **(b) Retire it.** Remove the hook and its four `hooks.json` entries, the lifecycle DAO, `member-blocked`, the event name, the Board field, the README text and G73's claim. This deletes more code and loses the "member needs a human" signal.

**Q2. Why not a server route or MCP tool? — Closed.** `SPUR_SERVE_URL` is set only by the supervisor, and only when it has one, so a route would miss members started by `agent run`. No MCP tool reports lifecycle, and a hook cannot call one anyway.

**Q1. Restore lifecycle reporting or retire it? — Closed: option (a), restore.** Decided by Robin on 2026-12-23, before implementation: put back a hidden `spur agent report --state --seq` that calls the existing writer. This is the consent the public-surface rule requires.

### Design

Specifies option (a). Do not implement it before Q1 is answered.

**What:** a hidden CLI verb that calls the existing `FleetService.reportLifecycle`.
**Why:** the writer, the stale-sequence guard, the readers and the hook all exist; only the link between them is missing.

**Frozen surface**
- `spur agent report --state <working|blocked|idle> --seq <n> [--json]`, registered with `{ hidden: true }` like `agent loop`.
- The member id comes from `SPUR_SPEC_ID`. A missing id, unknown state or non-numeric sequence is a usage error, exit 2.
- An accepted or stale report exits 0. `--json` returns `{accepted, observation}`.

**File targets**

| File | Change |
| --- | --- |
| `apps/cli/src/commands/agent/report.ts` (new), `agent/index.ts` | the verb and its registration |
| `plugins/sp/scripts/hooks/agent-lifecycle.ts` | send the child's stderr to `.spur/logs/agent-lifecycle.log` when `.spur` exists, otherwise ignore it |
| `apps/cli/tests/commands/agent/help-visibility.test.ts` | move `report` from the retired list to the hidden list; the other three stay retired |
| `plugins/sp/tests/hooks/agent-lifecycle.test.ts` | the end-to-end check |
| `docs/design/cli-contracts.md`, `docs/04_DESIGN.md`, `plugins/sp/README.md`, `plugins/sp/skills/spur-cli/references/agent.md` | describe `report` as hidden hook plumbing |

**Do not**
- copy the old `report.ts` from git: its guest-record and binding-pin branches depend on code 1512 removed;
- put a second stale-sequence check in the CLI: `recordLifecycle` owns it;
- import a package from the hook: plugin scripts must stay standalone;
- edit `apps/cli/plugins/sp/**`: it is generated.

**Handoff:** G92 cannot close while this task is open. Once it is done, close G92 with `spur feature check G92 --verify`; its current receipt is a FAIL.

### Plan

- [x] 1. Record Robin's answer to Q1. If it is (b), stop and refine again. (R1)
- [x] 2. Add the AC2 end-to-end check in `plugins/sp/tests/hooks/agent-lifecycle.test.ts` and record it failing. (R5)
- [x] 3. Add the hidden verb and update the visibility test. AC2 and AC3 pass. (R3)
- [x] 4. Prove AC4 in the strategy-runtime tests, starting from a row written by the CLI report. (R3)
- [x] 5. Add the AC5 check with a failing `spur`, then the stderr log. (R6)
- [x] 6. Update the four documents and rebuild the bundle.
- [x] 7. Run the plugin, agent-command and strategy tests, then `bun run spur-check`.

### Root Cause

Task 1512 deleted `apps/cli/src/commands/agent/report.ts` (commit `734f12adb3`) but missed its one production caller, `plugins/sp/scripts/hooks/agent-lifecycle.ts:113`. `spur agent report` now fails with "unknown command 'report'", exit 1.

It stayed hidden for two reasons: the hook starts the child detached with `stdio: 'ignore'`, so the error goes nowhere, and the hook tests use a stand-in `spur` that accepts any arguments.

### Solution

| File | Change |
| --- | --- |
| `apps/cli/src/commands/agent/report.ts:46` | New hidden verb. Validates state, sequence and `SPUR_SPEC_ID` (exit 2 on a usage error), then calls `FleetService.reportLifecycle`. |
| `apps/cli/src/commands/agent/report.ts:32` | Found during the work: a member in a linked worktree reported into the worktree's own database, which the supervisor and Board never read. The report now goes to the main checkout's ledger. |
| `apps/cli/src/commands/agent/index.ts:10` | Registers the verb. |
| `plugins/sp/scripts/hooks/agent-lifecycle.ts:94` | The child's stderr is appended to `.spur/logs/agent-lifecycle.log`. |
| `plugins/sp/tests/hooks/agent-lifecycle.test.ts:79` | End-to-end checks: real hook, real CLI, temporary database. |
| `apps/cli/tests/commands/agent/report.test.ts:27` | Worktree-lane and usage-error checks. |
| `packages/app/tests/services/strategy-runtime.test.ts:1056` | A stored `blocked` report makes the runtime hold the member. |
| `apps/cli/tests/commands/agent/help-visibility.test.ts:18` | `report` is hidden, not retired. |
| `config/test-lanes.json:14` | Lists the new spawning test file. |
| `docs/design/cli-contracts.md:837`, `docs/04_DESIGN.md:220`, `docs/03_ARCHITECTURE.md:1028`, `plugins/sp/README.md`, `plugins/sp/skills/spur-cli/references/agent.md` | Describe `report` as hidden hook plumbing. |

Not proven: a live fleet run. By reading, the supervisor's `SPUR_SPEC_ID` matches the id that dispatch looks up.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Q&A Q1 closed 2026-12-23 by Robin, option (a), before implementation |
| R3 | MET | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:79`; `packages/app/tests/services/strategy-runtime.test.ts:1056` |
| R5 | MET | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:79`, failing before the fix, passing after |
| R6 | MET | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:120`; `plugins/sp/scripts/hooks/agent-lifecycle.ts:94` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — The operator's decision is on record (req: R1) | MET | command | `rg -n "Closed: option \(a\)" docs/tasks6/1701_*.md` matches the dated decision |
| AC2 — A hook event becomes a stored member state (req: R3; R5) | MET | test | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:79` |
| AC3 — A stale report changes nothing (req: R3) | MET | test | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:79`; `apps/cli/tests/commands/agent/report.test.ts:27` |
| AC4 — A blocked member is held (req: R3) | MET | test | `packages/app/tests/services/strategy-runtime.test.ts:1056` |
| AC5 — A failed report is diagnosable and harmless (req: R6) | MET | test | `plugins/sp/tests/hooks/agent-lifecycle.test.ts:120` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | Coverage | `packages/app/src/services/supervisor-service.ts:357` | Member id matching between the supervisor and the ledger was checked by reading, not by a live fleet run. |

Reviewed inline by the implementing session, not by an independent reviewer. The worktree-lane defect it found was fixed in this task.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-24T00:24:28.711Z todo → wip (system)
- 2026-12-24T00:53:28.038Z wip → testing (system)
- 2026-12-24T00:53:28.568Z testing → done (system)

