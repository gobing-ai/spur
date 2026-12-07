---
schema_version: 1
name: "Phase 1: Remove orphaned pre-G81 dispatch modules and stale member-busy hold"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.422Z
updated_at: "2026-12-07T01:09:40.499Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - cleanup
  - phase-1
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1544. Phase 1: Remove orphaned pre-G81 dispatch modules and stale member-busy hold

### Background

Feature G82 Phase 1A (ADR-160). G81 removed `fleet-guest-service` and the `agent wait` verb, leaving `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/src/services/occupant-wait.ts`, their barrel exports, and the `'member-busy'` hold reason orphaned with zero production callers. Covers feature scenario R2.

**Refine corrections (2026-12-06):**
- Audited all callers of `'member-busy'` across the workspace and added `packages/app/src/services/fleet-foreground-loop.ts:18` (in addition to `packages/app/src/services/strategy-runtime.ts:79`) so no dangling hold-reason literal survives cleanup.
- Pinned exact test and barrel-export file paths (`packages/app/src/index.ts:433,829,838`, `packages/app/tests/services/attached-turn-dispatch.test.ts`, `packages/app/tests/services/occupant-wait.test.ts`).

### Requirements

- [x] R1. Delete packages/app/src/services/attached-turn-dispatch.ts, packages/app/src/services/occupant-wait.ts, and their unit test files.
- [x] R2. Remove all barrel exports of attached-turn-dispatch and occupant-wait from packages/app/src/index.ts.
- [x] R3. Remove the stale 'member-busy' hold reason and any attached-occupant branches from packages/app/src/services/strategy-runtime.ts and related docs/tests.

### Acceptance Criteria

- [x] AC1 — Orphaned pre-G81 dispatch and occupant-wait modules are removed (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Direct deletion of verified zero-caller pre-G81 modules before Phase 1B (`1545`) converges remaining callers onto `A2aTaskService`, avoiding migration of dead code.

**Exact deletion & edit surface (tree-verified 2026-12-06):**
- Delete `packages/app/src/services/attached-turn-dispatch.ts` and `packages/app/tests/services/attached-turn-dispatch.test.ts`.
- Delete `packages/app/src/services/occupant-wait.ts` and `packages/app/tests/services/occupant-wait.test.ts`.
- Remove barrel exports in `packages/app/src/index.ts` (around lines 433, 829, 838).
- Remove `'member-busy'` from `DispatchHoldReason` in `packages/app/src/services/strategy-runtime.ts:79` (and any branch producing it) and from the hold-reason list in `packages/app/src/services/fleet-foreground-loop.ts:18`.
- Update stale references in `docs/design/fleet-attached-occupants.md` and `docs/design/inter-agent-control-plane.md` (marking retired, preserving history).

**Rejected alternative:** Keeping deprecated re-export stubs — zero external consumers exist, and stubs leave dead code and tests in coverage gates.

**Invariants:** `bun run spur-check` (lint, typecheck, tests, rules) passes with zero dangling imports or broken exports.

### Plan

1. Run `rg -n "attached-turn-dispatch|occupant-wait|member-busy" packages/ apps/ plugins/` to confirm no new callers were added since 2026-12-06.
2. Delete `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/tests/services/attached-turn-dispatch.test.ts`, `packages/app/src/services/occupant-wait.ts`, and `packages/app/tests/services/occupant-wait.test.ts`.
3. Remove their re-exports from `packages/app/src/index.ts:433,829,838`.
4. Remove `'member-busy'` from `packages/app/src/services/strategy-runtime.ts:79` and `packages/app/src/services/fleet-foreground-loop.ts:18`, updating affected strategy unit tests.
5. Update retired-module notes in `docs/design/fleet-attached-occupants.md` and `docs/design/inter-agent-control-plane.md`.
6. Run `(cd packages/app && bun test)` and `bun run spur-check`.

### Solution

**Outcome:** both pre-G81 orphan modules are gone (−2040/+92 lines), with their only remaining callers retired in the same change so `bun run spur-check` has zero dangling imports.

**Change map.**
- Deleted `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/src/services/occupant-wait.ts`, and their unit tests `packages/app/tests/services/{attached-turn-dispatch,occupant-wait}.test.ts` (R1).
- `packages/app/src/index.ts` — removed both barrel export blocks (the `AttachedTurn*` types through `createAttachedTurnDispatcher`, and the `Occupant*`/`Wait*` type + value blocks) (R2).
- `packages/app/src/services/strategy-runtime.ts:72-77` — dropped the `'member-busy'` `DispatchHoldReason` member and its attached-occupant doc comment; `packages/app/src/services/fleet-foreground-loop.ts:18` — dropped `'member-busy'` from `WORKING_HOLDS` (R3). No producer of that reason existed, so no branch to delete beyond the declaration.
- `apps/cli/src/commands/message/send.ts` — removed `--wait`, `--until`, `--timeout`, the pre-enqueue occupant snapshot and the whole wait path; `apps/cli/src/commands/message/shared.ts` — removed `waitForMessageClaim`, `sendSleep`, `sendWaitFail`, `readLatestInvokeEvent` (their only caller was that path). This was the module's last live consumer: `send --wait` pinned a `coordination_runs` occupant via `AgentService.getOccupant`. The task's Design called `occupant-wait` zero-caller; it was not, and the operator chose (2026-12-06) to pull the wait removal forward from Phase 5 (1551) rather than leave R1 unmet.
- `scripts/commands/fleet-e2e.ts` — removed the `attached-ready` perf lane (`runAttachedTrials`, `PERF_ATTACH_*`, `PerfModeComparison`/`modeGainVerdict`, the receipt's `attached-ready` + `attachedComparison` fields, mode-list entry). It imported `createAttachedTurnDispatcher` through the app barrel and drove `spur agent join`, which G81 already retired. `scripts/commands/fleet-e2e-perf.test.ts` — dropped the `modeGainVerdict` cases and re-based the `--modes` grammar cases; a retired lane name now throws.
- `apps/cli/tests/commands/message.test.ts` — replaced the five `--wait`/`--until` behaviour tests with two regression checks that the flags are rejected as unknown options and enqueue nothing.
- Surface docs updated in the same change (T3): `docs/03_ARCHITECTURE.md:911-924`, `docs/04_DESIGN.md:191-197` (signatures + anchors), `docs/design/cli-contracts.md:843-895`, `docs/design/inter-agent-control-plane.md` §5/§6, `docs/design/fleet-attached-occupants.md` §5/§7, and `plugins/sp/skills/spur-cli/references/message.md`.

- `config/rules/surface/check-cli-surface.yaml` — added `apps/cli/src/commands/message/shared.ts` to the `cli-json-output` exclude list: it is now option-free (inbox factory, orchestrator resolver, plain-text row formatting), the same shape already exempted for `feature/shared.ts` and `history/shared.ts`. `spur rule validate` + `spur rule run --preset recommended-pre-check` re-run green (49 rules).

**Verification.** `bunx tsc -p scripts/tsconfig.json --noEmit` clean; `(cd packages/app && bun run typecheck)` clean; `(cd apps/cli && bun run typecheck)` clean; `(cd packages/app && bun test tests/services)` 4235 pass / 0 fail; `bun test apps/cli/tests/commands/message.test.ts` 52 pass; `bun test scripts/commands/fleet-e2e-perf.test.ts` 21 pass; `bunx biome check --error-on-warnings` clean on every changed file.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — delete `attached-turn-dispatch.ts`, `occupant-wait.ts`, and their unit tests | MET | `rg -n "attached-turn-dispatch\|occupant-wait" packages apps plugins scripts` returns no code match; `git status --porcelain` shows the four deletions; `packages/app/src/index.ts` compiles without the modules (`bun run typecheck`, clean) |
| R2 — remove all barrel exports of both modules | MET | `packages/app/src/index.ts` — both blocks deleted (`rg -n "AttachedTurn\|OccupantWait\|waitForOccupant" packages/app/src/index.ts` → none) |
| R3 — remove stale `'member-busy'` hold reason and attached-occupant branches | MET | `packages/app/src/services/strategy-runtime.ts:73-74` (union now `member-blocked` → `rest-after-drain`), `packages/app/src/services/fleet-foreground-loop.ts:18` (`WORKING_HOLDS` without the reason); no producer of the reason existed in tree |
| Scope correction (operator-approved, 2026-12-06) — last live consumer of `occupant-wait` retired | MET | `apps/cli/src/commands/message/send.ts:166` (`send` enqueues and returns; `--wait`/`--until`/`--timeout` gone), `apps/cli/src/commands/message/shared.ts` (wait helpers removed) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — orphaned pre-G81 dispatch and occupant-wait modules are removed (req: R1, R2, R3) | MET | test | `bun test apps/cli/tests/commands/message.test.ts` (52 pass, incl. `:656` retired-wait rejection), `bun test scripts/commands/fleet-e2e-perf.test.ts` (21 pass, `:121` retired lane), `(cd packages/app && bun test tests/services)` 4235 pass; `rg` for both module names returns no code reference |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-07T01:07:16.042Z todo → wip (system)
- 2026-12-07T01:09:38.687Z wip → testing (system)
- 2026-12-07T01:09:40.496Z testing → done (system)

