---
schema_version: 1
name: Close feature verification receipts and parent status drift from the conflict audit
status: done
template: standard
created_at: 2026-12-23T23:17:28.930Z
updated_at: "2026-12-24T05:42:17.758Z"

feature_id: I628
ac_altitude: task-local
ac_numbering: task-local
priority: P3
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1702. Close feature verification receipts and parent status drift from the conflict audit

### Background

The 2026-12-23 conflict audit found active features whose tasks are done but which have no valid verification receipt, done features with open children, one task without a feature and one feature without a task.

**Refine corrections (2026-12-23)**

- "The cause of G92's FAIL is unknown" → already fixed. Every stage of run_cb27244b passed, and the old verdict had only one other way to fail: a checked input changing during the run. That was not logged at the time, so this is by elimination and the changed file is unknown. Commit `377e71a83d` now names that condition and refuses to certify. R1 is removed; its number stays unused.
- "This task records G92's receipt" → owned elsewhere. G92 cannot close before task 1701, so its receipt moved to 1701's handoff. R2 now covers E5 and D9612 only.
- I628's receipt is recorded when I628 closes. This task belongs to I628, so it cannot be required here.
- "Parent status drift" → no checker rule found forbids a done feature with an open child. The search was limited, so R3 treats this as a policy question and not a defect.
- The title still says "receipts and parent status drift"; the CLI cannot rename a task.

### Requirements

- [x] R2. E5 and D9612 each have a current PASS receipt and are done, or have a recorded reason for staying active.
- [x] R3. Each done parent with an open child (A34/A342, D961/D9612, E/E5, G9/G92, I62/I628) has a recorded disposition.
- [x] R4. Task 1683 has a feature, or a recorded reason for having none.
- [x] R5. Feature A342 is planned into tasks, or explicitly deferred with an owner.

**Out of scope:** receipts for G92 (task 1701) and I628 (its own close); implementing 1683 or A342; new checker rules; fixing product defects that a verification run exposes (file those separately).

### Acceptance Criteria

```gherkin
Scenario: AC1 — E5 and D9612 are settled by a real run (req: R2)
  Given a working tree that nobody else is editing
  When `spur feature check <id> --verify` has run for E5 and then D9612
  Then each feature with a PASS receipt passes `feature check --as done` and is done
  And each feature without one stays active with the failing stage recorded in Testing

Scenario: AC2 — Every done parent has a disposition (req: R3)
  Given the five done parents with open children
  When the review is finished
  Then Solution lists each pair with its current statuses, the disposition and the reason

Scenario: AC3 — Task 1683 is accounted for (req: R4)
  Given B92, the natural owner of 1683, is done
  When this task closes
  Then 1683 is linked to a feature or Solution records why it is not

Scenario: AC4 — A342 is accounted for (req: R5)
  Given A342 is in backlog without a task
  When this task closes
  Then A342 has a linked task or its Notes record the deferral and its owner
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-23T23:25:47.513Z

**Q1. Reopen done parents that have an open child? — Closed: no.** The children are follow-ups added after the parent shipped. Reopening would void valid completions. Record the pair and leave the parent done, unless the review finds that a parent's own acceptance criteria depend on the child.

**Q2. Reopen B92 so 1683 can link to it? — Deferred, owner: Robin.** Asked on 2026-12-23, not answered. Default: leave 1683 unlinked and record this reason, which satisfies R4. 1683 needs seven days of data from 2026-12-22, so nothing is lost before about 2026-12-29.

**Q3. Plan A342 now? — Deferred, owner: Robin.** Its Goal and Scope are empty and it is P2. Default: record the deferral. Planning it needs product intent that is not in the repository.

**Q2. Reopen B92 so 1683 can link to it? — Closed: yes.** Decided by Robin on 2026-12-23. B92 stays active until 1683 is done, not before about 2026-12-29.

**Q3. Plan A342 now? — Closed: deferred.** Decided by Robin on 2026-12-23. It stays in backlog; the reason is in its Notes.

### Design

**What:** operate existing gates and record dispositions. No source change and no new API.
**Why:** the missing receipts are missing runs, not a product defect.

**Rules**
- Receipts come only from `spur feature check <id> --verify`; `spur-check-feature` alone records nothing.
- Run one feature at a time on a quiet tree. Any edit to a checked input during a run refuses certification, and a later one makes the receipt stale.
- If a run fails on a product defect, file a task, leave the feature active and record the stage. Do not weaken the check.
- Close each feature right after its PASS, before other corpus writes.

**Where:** features E5, D9612 and A342 through `spur feature`; task 1683 only if Robin answers Q2 with yes. Dispositions go in this task's Solution and run results in Testing.

**Do not** hand-edit corpus files, edit receipts, or reopen a parent to make a table look consistent.

**Handoff:** I628 can close only after this task and 1703, and then needs its own fresh receipt.

### Plan

- [x] 1. Confirm that no other writer is active and the tree is committed or stable. (R2)
- [x] 2. Verify E5; close it on PASS, otherwise record the stage. (R2)
- [x] 3. Do the same for D9612. (R2)
- [x] 4. Check the five parents' own criteria against their open children and record each disposition. (R3)
- [x] 5. Apply Robin's answers for 1683 and A342, or the defaults in Q&A. (R4, R5)
- [x] 6. Run `bun run corpus-check` and record the remaining warnings. No unit tests: nothing executable changes.

### Solution

**Feature receipts (R2).** E5 first passed on main in `run_406f9a2d-335d-4201-b4fd-d0e72a38de50` and advanced to `done`. Later source edits made that receipt stale. D9612 passed on the new snapshot in `run_0cd8cb5e-4f7f-427a-b7b8-530ad881928a`. E5 then recorded a current receipt in `run_f1dad372-9bca-44d1-a006-a325e7216e10` through Spur’s same-tree reuse. Both passed the strict completion check and are `done`.

**Parent audit dispositions (R3).** Each parent stays done because its acceptance criteria are independent of the child. Child statuses are as of the task verification.

| Parent (done) | Child | Reason |
| --- | --- | --- |
| A34 | A342 (backlog) | A34 covers `spur self search` and the Board search module. A keyboard shortcut is not in its scope; A342 is a later follow-up. |
| D961 | D9612 (done) | D961 covers the decision catalogs and the `spur decision` noun. It places reliability and adoption work in child features. |
| E | E5 (done) | E covers history import and analytics. E5 is a later rewrite of the forensics report. |
| G9 | G92 (active) | G9 covers the cross-machine A2A transport. G92 is the later worker hub built on it. |
| I62 | I628 (active) | I62 accepts on I621–I624 only. I628 was added afterwards. |

**1683 (R4).** Linked to B92, `docs/features/B92_mcp-as-the-primary-agent-interface-guarded-corpus-write-tools-and-adoption.md`, which Robin agreed to reopen. B92 stays active until 1683 is done.

**A342 (R5).** Deferred by Robin; the reason and owner are in `docs/features/A342_global-command-palette-shortcut-for-board-search.md`, Notes.

**Corpus audit.** `bun run corpus-check` reported zero errors and 72 warnings, including 71 `L4.prerequisite-not-done` warnings and one `L4.orphan-scenarios` warning.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R2 | MET | docs/tasks6/1702_close-feature-verification-receipts-and-parent-status-drift-.md:110, .spur/run/session-review-final-E5-strict.json:8, .spur/run/session-review-final-D9612-strict.json:8 |
| R3 | MET | docs/tasks6/1702_close-feature-verification-receipts-and-parent-status-drift-.md:112, docs/tasks6/1702_close-feature-verification-receipts-and-parent-status-drift-.md:120 |
| R4 | MET | docs/tasks6/1702_close-feature-verification-receipts-and-parent-status-drift-.md:122, docs/tasks6/1683_align-spur-cli-skill-docs-and-examples-with-mcp-first-tool-u.md:12 |
| R5 | MET | docs/tasks6/1702_close-feature-verification-receipts-and-parent-status-drift-.md:124, docs/features/A342_global-command-palette-shortcut-for-board-search.md:41 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-23T23:26:06.318Z backlog → todo (system)
- 2026-12-24T00:35:11.503Z todo → wip (system)
- 2026-12-24T04:54:17.933Z wip → testing (system)
- 2026-12-24T04:54:19.639Z testing → done (system)

