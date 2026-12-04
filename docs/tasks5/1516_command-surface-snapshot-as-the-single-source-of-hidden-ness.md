---
schema_version: 1
name: Command-surface snapshot as the single source of hidden-ness for the surfacing gates
status: done
template: feature-impl
created_at: 2026-12-03T00:29:30.295Z
updated_at: "2026-12-04T06:34:37.928Z"
feature_id: A37
priority: P2
tags:
  - cli
  - surface
  - a37

estimate_hours: 6
dependencies: ["1529"]
done_forced: "false"
done_reason: unforced close
---

## 1516. Command-surface snapshot as the single source of hidden-ness for the surfacing gates

### Background

Implements: R2 — One command-surface snapshot is the single source of hidden-ness; R3 — A verb hidden in code but absent from the snapshot-driven gates fails the gate

Today hidden-ness is encoded twice and inconsistently: PLUMBING_MARKER is parsed only from table-format references (plugins/sp/tests/cli-surface-parity.test.ts:46,289) while fence rows hard-code hidden:false (:313), and HIDDEN_VERBS is a hardcoded map (plugins/sp/tests/help-docs-parity.test.ts:39) over a help-text capture that cannot see hidden commands (plugins/sp/tests/helpers/cli-surface.ts:45-53). apps/cli/tests/workflow-transport.test.ts:16 matches a plumbing verb in help text. Lands first so hiding verbs is data, not gate edits.

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Plan step 3 said "demote PLUMBING_MARKER to optional prose", which contradicts R4 and feature A37 R3. The marker is the reference's claim and has to be checked against the snapshot, not dropped. R2 and the Plan now say this.
- R1's placement is frozen. The snapshot is emitted by the existing one-boot child `plugins/sp/tests/helpers/cli-surface-capture.ts`, which already imports `main` from `apps/cli/src/index`. This avoids a second CLI boot.
- Detecting hidden commands uses the public commander API, as `apps/cli/tests/commands/agent/help-visibility.test.ts` already does: `cmd.commands` minus `new Help().visibleCommands(cmd)`. It does not read commander's private `_hidden`.
- `HIDDEN_ALIASES` (`plugins/sp/tests/help-docs-parity.test.ts:37`) maps the legacy docs pages `cmd_init/maintain/migrate/serve/status.md` to the `self` noun. That is a page→noun mapping, not verb hidden-ness, so it is out of scope (Q&A).
- Overlap: G81 task 1512 deletes the hidden agent verbs listed in `HIDDEN_VERBS`. If 1516 lands first, the snapshot absorbs that deletion with no gate edit.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a clean tree.
- All citations confirmed: `cli-surface-parity.test.ts:46,289,313`, `help-docs-parity.test.ts:39`, `helpers/cli-surface.ts`, `workflow-transport.test.ts:16`, `help-doc-parity.test.ts:33-46`.

### Requirements

- [x] R1. Add `apps/cli/src/command-surface.ts` exporting `commandSurface(program: Command): CommandSurfaceRow[]`. Each row is `{noun, verb, summary, flags, hidden}` and covers every registered noun and verb, hidden ones included. A command is hidden when it is in `cmd.commands` but not in `new Help().visibleCommands(parent)`. `cli-surface-capture.ts` emits the snapshot alongside its help map from the same `buildProgram` boot, with a stub output sink and no project DB.
- [x] R2. `cli-surface-parity` reads hidden-ness from the snapshot for both table and fence references. A table row's `*Plumbing (hidden).*` marker stays as the reference's claim and must equal `snapshot.hidden`. Fence rows have no claim; they take hidden-ness from the snapshot, replacing the hard-coded `hidden: false` at `:313`.
- [x] R3. `help-docs-parity` deletes `HIDDEN_VERBS` and reads hidden-ness from the snapshot. A hidden verb is still asserted registered and flag-checked against the snapshot's flags, which the help capture cannot see. `HIDDEN_ALIASES` is unchanged.
- [x] R4. When a reference row's marker disagrees with the snapshot in either direction (public claim for a hidden verb, or hidden claim for a public one), the gate fails with a message naming noun, verb and reference file.
- [x] R5. `apps/cli/tests/workflow-transport.test.ts:16` asserts that `commit-guard-start` is registered (in `workflow.commands`) instead of checking help-text membership.

### Acceptance Criteria

- [x] AC1 — One command-surface snapshot is the single source of hidden-ness (req: R1, R2, R3, R5)
  Given the current tree with `mcp` and agent `join/leave/wait/report/loop` registered hidden, when `commandSurface(buildProgram(...))` runs, then those rows have `hidden: true` and every visible noun/verb has `hidden: false`. When both parity suites run, they pass with no reference edits, and `rg HIDDEN_VERBS plugins/sp/tests` returns nothing. Test: `apps/cli/tests/command-surface.test.ts`, plus the existing `plugins/sp/tests/cli-surface-parity.test.ts`, `plugins/sp/tests/help-docs-parity.test.ts` and `apps/cli/tests/workflow-transport.test.ts`.
- [x] AC2 — A verb hidden in code but absent from the snapshot-driven gates fails the gate (req: R2, R4)
  Given a fixture reference whose table row claims a hidden verb is public, or marks a public verb `*Plumbing (hidden).*`, when the parity check runs on the fixture, then it fails naming noun, verb and file. Given a fence row for a hidden verb, the check passes only when the verb is registered. Test: a negative fixture case in `plugins/sp/tests/cli-surface-parity.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:30:09.014Z

- **Is PLUMBING_MARKER removed?** No. It is the reference's claim and is checked against the snapshot (R2/R4). Removing it would leave nothing for feature A37 R3 to fail on.
- **Does a second CLI boot emit the snapshot?** No. It comes from the existing `cli-surface-capture.ts` child, which keeps one boot per suite (task 1475 R2 cost constraint).
- **Is HIDDEN_ALIASES in scope?** No. It maps docs pages to the `self` noun and does not encode verb hidden-ness. A follow-up may derive it from the snapshot if the self verbs become uniformly hidden.
- **Overlap with G81 task 1512:** whichever task lands second edits a known set (`HIDDEN_VERBS`, the `help-visibility` PLUMBING list and the `agent.md` rows). This is recorded in both tasks; no merge.

### Design

Chosen: one tree-derived snapshot, reused by both gates. The approach follows the precedent of `apps/cli/tests/help-doc-parity.test.ts:33-46`, which already walks `buildProgram` offline.

- `apps/cli/src/command-surface.ts` is pure: it takes a `Command` and returns rows.
- `cli-surface-capture.ts` calls it once on the program it already builds and adds `"__surface__": rows` to its JSON output.
- `helpers/cli-surface.ts` exposes the rows to both suites.
- Hidden detection uses the public `Help.visibleCommands`, not commander's private fields.

Rejected: growing PLUMBING_MARKER and HIDDEN_VERBS to 47 entries each. That keeps two lists, and fence references cannot express hidden-ness at all.

Invariants:
- No CLI behaviour or help output changes in this task.
- The existing hidden agent verbs and the `mcp` noun come out of the snapshot unchanged.
- The capture stays one boot.

Callers: `cli-surface-parity.test.ts`, `help-docs-parity.test.ts`, and later 1518's inventory generator, which consumes the same rows.

### Plan

- [x] Step 0: start from a tree clean of other tasks' changes; `bun run apps/cli/src/index.ts --help` exits 0. List the failure cases first: fence-format hidden row; hidden verb missing from the help capture; public claim for a hidden verb; hidden claim for a public verb; deleted verb still in a reference.
- [x] Add `apps/cli/src/command-surface.ts` and `apps/cli/tests/command-surface.test.ts` (R1).
- [x] Emit the rows from `cli-surface-capture.ts` and expose them through `helpers/cli-surface.ts` (R1).
- [x] Switch `cli-surface-parity` to the snapshot: the table marker is compared to `snapshot.hidden`, fence rows read from the snapshot. Add the negative fixture (R2, R4).
- [x] Delete `HIDDEN_VERBS` from `help-docs-parity`; flag-check hidden verbs from the snapshot (R3).
- [x] Fix `workflow-transport.test.ts:16` (R5).
- [x] Run `(cd apps/cli && bun test tests/command-surface.test.ts tests/workflow-transport.test.ts)` and `(cd plugins/sp && bun test tests/cli-surface-parity.test.ts tests/help-docs-parity.test.ts)`, then `bun run spur-check`.

### Solution

- `apps/cli/src/command-surface.ts` (`commandSurface`): walks a built Commander `Command` using `Help.visibleCommands` and emits `{noun, verb, summary, flags, hidden}` rows for all registered nouns and verbs.
- `apps/cli/tests/command-surface.test.ts`: verifies `mcp` and hidden `agent` verbs (`join`, `leave`, `wait`, `report`, `loop`) report `hidden: true` and visible commands report `hidden: false` with flags.
- `plugins/sp/tests/helpers/cli-surface-capture.ts` & `plugins/sp/tests/helpers/cli-surface.ts` (`captureCommandSurface`): emits `__surface__` from the same single-boot capture child with a stub output sink and no project DB.
- `plugins/sp/tests/cli-surface-parity.test.ts`: validates table `*Plumbing (hidden).*` claims against `snapshot.hidden` in both directions (`hiddenClaimMismatches`), reads fence row `hidden` from the snapshot, and adds the AC2 negative fixture.
- `plugins/sp/tests/help-docs-parity.test.ts`: deleted `HIDDEN_VERBS` and switched hidden-verb registration/flag checks to `captureCommandSurface()`.
- `apps/cli/tests/workflow-transport.test.ts:16`: asserts `commit-guard-start` is registered in `workflow.commands` instead of checking help text.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/command-surface.ts:26-48` (Help.visibleCommands hidden detection), `plugins/sp/tests/helpers/cli-surface-capture.ts:51-53` (`__surface__` from the same boot, stub output), `plugins/sp/tests/helpers/cli-surface.ts:140` |
| R2 | MET | `plugins/sp/tests/cli-surface-parity.test.ts:322-323` (fence rows read snapshot hidden), `plugins/sp/tests/cli-surface-parity.test.ts:331-343` (table claim vs snapshot) |
| R3 | MET | `plugins/sp/tests/help-docs-parity.test.ts:40-44` (hiddenSnapshot replaces HIDDEN_VERBS), `plugins/sp/tests/help-docs-parity.test.ts:306-311` (hidden verb registered + flag-checked); `rg HIDDEN_VERBS plugins/sp/tests` exit 1 (no match); HIDDEN_ALIASES unchanged at `plugins/sp/tests/help-docs-parity.test.ts:37` |
| R4 | MET | `plugins/sp/tests/cli-surface-parity.test.ts:343` (message names file, noun, verb, both directions) |
| R5 | MET | `apps/cli/tests/workflow-transport.test.ts:16` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/command-surface.test.ts:7`, `plugins/sp/tests/cli-surface-parity.test.ts:440`, `plugins/sp/tests/help-docs-parity.test.ts:306`, `apps/cli/tests/workflow-transport.test.ts:16` — 7/7 apps/cli + 41/41 plugins/sp pass (2026-12-03 rerun) |
| AC2 | MET | test | `plugins/sp/tests/cli-surface-parity.test.ts:554-584` (both mismatch directions name noun/verb/file; fence hidden row from snapshot) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature A37 (R2, R3); design `docs/design/harness-surface-governance.md` §4 (A37 row, proposed, pending consent C1).
- Successors: 1517 (hide the 47 verbs), 1518 (generated inventory regions).
- Overlap: G81 task 1512 (`HIDDEN_VERBS.agent`).
- Code: `plugins/sp/tests/cli-surface-parity.test.ts:46,289,313`, `plugins/sp/tests/help-docs-parity.test.ts:37,39`, `plugins/sp/tests/helpers/cli-surface-capture.ts`, `apps/cli/tests/help-doc-parity.test.ts:33-46`, `apps/cli/tests/commands/agent/help-visibility.test.ts`.

### History

- 2026-12-03T21:30:34.111Z todo → wip (system)
- 2026-12-03T21:32:08.970Z wip → testing (system)
- 2026-12-03T21:32:11.084Z testing → done (system)

