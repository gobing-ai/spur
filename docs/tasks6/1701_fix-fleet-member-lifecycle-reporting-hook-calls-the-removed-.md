---
schema_version: 1
name: "Fix fleet member lifecycle reporting: hook calls the removed spur agent report verb"
status: todo
template: issue
created_at: 2026-12-23T23:17:28.536Z
updated_at: "2026-12-23T23:25:54.704Z"
feature_id: G92

ac_altitude: task-local
ac_numbering: task-local
priority: P1
estimate_hours: 4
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

- [ ] R1. Robin's restore-or-retire decision is recorded in Q&A before implementation starts. The items below specify option (a), restore; option (b) needs a new refine.
- [ ] R3. When the hook runs for a fleet member, the member's state is stored as one `agent.lifecycle.changed` ledger row, a stale or repeated sequence writes nothing, and the strategy runtime holds work for a member whose latest state is `blocked`.
- [ ] R5. An end-to-end check runs the real hook against the real CLI and a temporary project database, and is shown failing before the fix.
- [ ] R6. A failed report leaves its error text in a project log file, while the hook still exits 0 and does not wait for the child.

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

- [ ] 1. Record Robin's answer to Q1. If it is (b), stop and refine again. (R1)
- [ ] 2. Add the AC2 end-to-end check in `plugins/sp/tests/hooks/agent-lifecycle.test.ts` and record it failing. (R5)
- [ ] 3. Add the hidden verb and update the visibility test. AC2 and AC3 pass. (R3)
- [ ] 4. Prove AC4 in the strategy-runtime tests, starting from a row written by the CLI report. (R3)
- [ ] 5. Add the AC5 check with a failing `spur`, then the stderr log. (R6)
- [ ] 6. Update the four documents and rebuild the bundle.
- [ ] 7. Run the plugin, agent-command and strategy tests, then `bun run spur-check`.

### Root Cause

Task 1512 deleted `apps/cli/src/commands/agent/report.ts` (commit `734f12adb3`) but missed its one production caller, `plugins/sp/scripts/hooks/agent-lifecycle.ts:113`. `spur agent report` now fails with "unknown command 'report'", exit 1.

It stayed hidden for two reasons: the hook starts the child detached with `stdio: 'ignore'`, so the error goes nowhere, and the hook tests use a stand-in `spur` that accepts any arguments.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
