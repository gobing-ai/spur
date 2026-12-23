---
schema_version: 1
name: Prove operation parity end to end and complete one live GTD task.run
status: wip
template: feature-impl
created_at: 2026-12-23T00:26:23.397Z
updated_at: "2026-12-23T07:38:48.166Z"
feature_id: G85
priority: P2
tags:
  - operations
  - e2e
estimate_hours: 5

dependencies: ["1685", "1686"]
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

- [ ] R1. One command runs `task.run` through CLI, REST, MCP, A2A and GTD, and `task.transition` through CLI, REST and MCP, in an isolated project, and writes `.spur/run/operation-parity.json` with effect, refusal code and record per surface.
- [ ] R2. Any difference between surfaces fails the check and names the surface and field.
- [ ] R3. Two consecutive runs give the same comparison, ignoring IDs and timestamps.
- [ ] R4. One live GTD tick dispatches a small eligible `todo` task as `task.run`. The stored operation links to the member run and reports done only after the task is `done` with a PASS verdict.
- [ ] R5. The design satellite marks what shipped, and any limit found in the live run is recorded there.

### Acceptance Criteria

- [ ] AC1 — The parity check produces repeatable evidence (req: R1)
- [ ] AC2 — GTD completes one live task.run (req: R4)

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
| `docs/design/spur-op-dispatch.md` §6.5 | Landing status and the open R4 round-trip limit recorded. |

Limit: R4 (live GTD `task.run`) stays open — the isolated worktree could not meet its preconditions; the operator subsequently approved the live tick and delegated selection. Live dispatch is still pending.

### Testing

- `bun test tests/operation-parity.heavy.test.ts` in `apps/server`: 28 pass, 0 fail (includes 1684, 1685, 1686 and 1687 sections).
- Artifact: `.spur/run/operation-parity.json` written by the parity test (schemaVersion `operation-parity/v1`, one row per `{op, case, surface}` with effect, refusalCode, record).
- R1–R3: covered by the heavy test — surfaces agree, two consecutive runs compare equal after stripping ids/timestamps, a tampered row fails naming `surface mcp differs from cli in effect`.
- R4 / AC2 OPEN: the live GTD-dispatched `task.run` was not run. Preconditions (base-branch commits, rebuilt bundle, restarted `spur serve`, operator-approved `todo` task tagged `fleet:auto`, idle coder) cannot be met in the isolated worktree; the proof was left open during the isolated worktree run. The operator subsequently approved one live tick and delegated task selection; the live run remains pending until a suitable unowned task is available.
- R5: `docs/design/spur-op-dispatch.md` §6.1–§6.5 updated with landing status and the open R4 limit.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G85

### History

- 2026-12-23T01:45:38.484Z todo → wip (system)

