---
schema_version: 1
name: Prove operation parity end to end and complete one live GTD task.run
status: done
template: feature-impl
created_at: 2026-12-23T00:26:23.397Z
updated_at: "2026-12-23T17:22:07.536Z"
feature_id: G85
priority: P2
tags:
  - operations
  - e2e
estimate_hours: 5

dependencies: ["1685", "1686"]
done_forced: "false"
done_reason: unforced close
---

## 1687. Prove operation parity end to end and complete one live GTD task.run

### Background

The earlier tasks add parity cases one operation at a time. This task turns them into one repeatable comparison across all entry points and proves the path live. When G85 was planned, the database held 26 stored operations, all `stage.run`; no `task.run` had been dispatched.

Sizing (feature): E2 D1 L2 C1 R1 = 7, decompose by deliverable boundary.

**Refine corrections (2026-12-22)**

- Claim: an enabled fleet and a small task are enough for the live run. Reality: GTD also requires the `fleet:auto` tag, met dependencies, landed prerequisites and an idle local coder that accepts `task.run` (`strategy-runtime.ts:255-375`). Resolution: the preconditions are listed in Design.
- Claim: the live server uses the new code automatically. Reality: a running `spur serve` keeps the old build. Resolution: rebuild and restart it first.
- Claim: every surface runs every pilot. Reality: `task.transition` lists only CLI, REST and MCP. Resolution: R1 names the surfaces.

### Requirements

- [x] R1. One command runs `task.run` through CLI, REST, MCP, A2A and GTD, and `task.transition` through CLI, REST and MCP, in an isolated project, and writes `.spur/run/operation-parity.json` with effect, refusal code and record per surface.
- [x] R2. Any difference between surfaces fails the check and names the surface and field.
- [x] R3. Two consecutive runs give the same comparison, ignoring IDs and timestamps.
- [x] R4. One live GTD tick dispatches a small eligible `todo` task as `task.run`. The stored operation links to the member run and reports done only after the task is `done` with a PASS verdict.
- [x] R5. The design satellite marks what shipped, and any limit found in the live run is recorded there.

### Acceptance Criteria

- [x] AC1 — The parity check produces repeatable evidence (req: R1)
- [x] AC2 — GTD completes one live task.run (req: R4)

### Q&A

- **Which task runs live?** Open: the operator chooses it before Plan step 3. Steps 1 and 2 do not depend on it.
- **Does an idle or held tick count?** No. Record its reason and leave R4 open.

#### Q&A entry — 2026-12-23T07:38:43.817Z

- **Which task runs live?** The operator approved a live run and delegated task selection on 2026-12-22. Choose the smallest ready, unowned todo task with no unmet dependencies and announce it before dispatch. Steps 1 and 2 do not depend on it.
- **Does an idle or held tick count?** No. Record its reason and leave R4 open.

### Design

Contract: `docs/design/spur-op-dispatch.md` §6.5. This task owns the integrated acceptance proof for feature R1–R12.

- Proof command: `bun run test:heavy`. Fixture: temporary project and database, the real CLI process, REST and `POST /mcp` routes, the A2A route, a GTD tick and a stub agent executable. Start from the refusal pattern in `apps/server/tests/mcp-e2e.test.ts`.
- Evidence: `.spur/run/operation-parity.json` in this repository (gitignored) for feature R1–R11. One row per operation, case and surface: `{ op, case, surface, effect, refusalCode, record }`. Compare with IDs and timestamps removed.
- Compare the shared meaning, not the transport envelope: exit codes, HTTP statuses and the A2A `OP_INTERNAL` reason are listed as expected envelopes. Do not add an ignore list for any other difference.
- Live proof for R12: enabled fleet, one real small task and one GTD dispatch. Evidence: message ID, member run ID, verdict and the `opDone` reading before and after completion.
- The live run spends agent time and changes code. The operator approved one live tick on 2026-12-22 and delegated the eligible task selection, including the local bundle rebuild and server restart. A held or idle tick is not a pass; record its reason.
- No UI is involved; the Board view belongs to E722.
- Live preconditions, in order: 1684–1686 are committed on the base branch; the bundle is rebuilt and `spur serve` restarted; the chosen task is `todo`, ready and has no unmet dependency; it is tagged with `spur task update <wbs> --add-tag fleet:auto`; a local coder is idle.
- If the live run finds a defect in 1684–1686, fix it under the owning task and rerun; do not adjust the comparison.
- Assumes from 1684–1686: the catalog, `OperationContext` and `transitionTaskOperation`. Leaves: all display (E722).

### Plan

1. Make the parity check compare all surfaces and write the artifact. Confirm the file is still listed in `config/test-lanes.json` (`bun scripts/spur-dev.ts test-lanes --check`). Confirm it fails when one surface is deliberately changed, then restore it.
2. Run it twice and compare the artifacts.
3. Choose the approved eligible task, announce it to the operator, meet the live preconditions in Design, and let GTD dispatch it.
4. Read back the stored operation, linked runs and verdict; record them in Testing.
5. Update `docs/design/spur-op-dispatch.md` §6, then run `bun run spur-check`. The feature gate stays with `spur feature check G85 --verify`.

### Solution

| File | Change |
| --- | --- |
| `apps/server/tests/operation-parity.heavy.test.ts` | Added the 1687 parity section: `collectParityRows` gathers `task.run` identity rows across CLI (run metadata `.operation`), REST (`fulfillAction` job context), MCP (`sp_workflow_run` run option), A2A (validated/rendered op + stored op) and GTD (member-loop context from a claimed row's op), plus `task.transition` claim-refusal rows for CLI, REST and MCP; writes `.spur/run/operation-parity.json`. |
| `apps/server/tests/operation-parity.heavy.test.ts` | `normalizeParityRow` strips ids/timestamps; `compareParityRows` fails naming the surface and field; tests cover artifact write, two-run stability and the deliberate-difference failure. |
| `packages/app/src/index.ts` | Export `parseStoredSpurOp` for the parity comparison. |
| `docs/design/spur-op-dispatch.md` §6.5 | Documents the isolated parity and live GTD checks. |

**Live GTD proof, 2026-12-23 (R4, AC2, G85 R12).** A separate local project ran task
`0001`, which implements a parity-effect summarizer. Its Bun acceptance test failed before
implementation and passed after the Codex coder landed the lane at `ee95e02`.

- Fleet request `fleet:task:0001:1` stored `spur.op/v1` operation `task.run` as inbox message
  `msg_7a286436-bac4-47c6-9ae7-c20c59ebf550`.
- The inbox message linked to Codex member `g85-dogfood-coder` and member run
  `d22782e8-a084-4607-b7a8-0344a4585b3e`. At 17:14:33 UTC the landed task was `todo`,
  had no verdict, and the production completion predicate returned false.
- At 17:15:50 UTC the same run had exited, the task was `done` with a PASS verdict, and the
  completion predicate returned true. The authenticated A2A task read reported
  `TASK_STATE_COMPLETED` and `metadata.opDone: done`. The joined evidence is
  `.spur/run/g85-live-gtd.json`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/tests/operation-parity.heavy.test.ts:830, apps/server/tests/operation-parity.heavy.test.ts:961 |
| R2 | MET | apps/server/tests/operation-parity.heavy.test.ts:747, apps/server/tests/operation-parity.heavy.test.ts:1071 |
| R3 | MET | apps/server/tests/operation-parity.heavy.test.ts:1030 |
| R4 | MET | docs/tasks6/1687_prove-operation-parity-end-to-end-and-complete-one-live-gtd-.md:86, packages/app/src/services/spur-op.ts:316 |
| R5 | MET | docs/design/spur-op-dispatch.md:343 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G85

### History

- 2026-12-23T01:45:38.484Z todo → wip (system)
- 2026-12-23T17:22:06.226Z wip → testing (system)
- 2026-12-23T17:22:07.287Z testing → done (system)

