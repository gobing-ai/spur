---
schema_version: 1
name: Delete the cycle-only evolution modules and keep data, canary and aggregator callers
status: done
template: feature-impl
created_at: 2026-12-03T00:38:51.194Z
updated_at: "2026-12-04T08:12:35.496Z"
feature_id: I626
priority: P2
tags:
  - app
  - rsi
  - i626

dependencies: ["1523"]
estimate_hours: 6
done_forced: "false"
done_reason: unforced close
---

## 1524. Delete the cycle-only evolution modules and keep data, canary and aggregator callers

### Background

Implements: R1 — The evolution caller audit is recorded before any deletion; R2 — Cycle-only evolution modules are deleted and the cycle degrades to not-configured; R3 — Evolution data, canary settlement and projects signals keep working

Blocked on consent EV. The audit in the satellite shows rsi-loop-service, ratchet-runner, gepa-skill-optimizer, autonomy-policy and tier-promotion (1,737 lines) have no production caller outside rsi-loop, except isSpurSourceRepo (packages/app/src/workflow/actions/evolution.ts:9,111). evolution.cycle already skips as not-configured when loopService is absent (actions/evolution.ts:127-133). Kept callers: apps/server/src/serve.ts:11,543 (canary), apps/cli/src/commands/projects.ts (projects signals), config/workflows/history-anatomy.yaml (proposal-ingest, memory).

Design: docs/design/rsi-cross-project-compounding-and-gepa.md § Freeze to live callers (I626, proposed); eval report .spur/run/fbfe2f9c-a783-424f-b535-38ec4aa1919a-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- The audit holds: the five modules total 1,737 lines (172/540/404/245/376).
- Defect: the satellite audit and R3 missed that `rsi-loop-service.ts` also owns the single-flight lease.
  - `acquireRsiLoopLease`/`releaseRsiLoopLease` (`:156-172`, with `RSI_LOOP_RESOURCE` and `RSI_LEASE_GRACE_MS`) back the `evolution.lease`/`evolution.release` actions (`workflow/actions/evolution.ts:4-7,58,168`).
  - `rsi-loop.yaml` keeps running those actions as an opt-in workflow (1523).
  - Deleting the file whole would break the kept workflow. The lease, about 20 lines over `ResourceLeaseDao`, moves into `workflow/actions/evolution.ts` (its only production caller) before deletion.
- Other dependents the task did not name:
  - `EvolutionActionsDeps.caps` types against `ratchet-runner` (`actions/evolution.ts:32`).
  - `packages/app/tests/evolution/cross-project-tier2.test.ts:10` imports `tier-promotion`.
  - `packages/app/tests/workflow/actions/evolution.test.ts:17` imports `RsiLoopService`.
  - `production-deps.test.ts`/`production-deps-branches.test.ts` cover the `loopService` wiring (`production-deps.ts:165,505-567`).
  - `plugins/sp/tests/skill-structure.test.ts:2688` asserts the `AUTONOMY_TIER_RULES` line in `dev-rsi.md`.
- `isSpurSourceRepo` (`tier-promotion.ts:169`) has two production callers: `actions/evolution.ts:111` and the re-export at `packages/app/src/index.ts:227`. No coverage threshold names the deleted files.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [x] R1. Re-run the satellite caller audit against the tree. Record the lease dependency (the correction above) in `docs/design/rsi-cross-project-compounding-and-gepa.md` § Freeze to live callers, and record consent EV.
- [x] R2. Move `isSpurSourceRepo` into `packages/app/src/evolution/cross-project-aggregator.ts`. Move `acquireRsiLoopLease`, `releaseRsiLoopLease`, `RSI_LOOP_RESOURCE` and `RSI_LEASE_GRACE_MS` into `packages/app/src/workflow/actions/evolution.ts`. Repoint the importers and the index export.
- [x] R3. Delete `rsi-loop-service.ts`, `ratchet-runner.ts`, `gepa-skill-optimizer.ts`, `autonomy-policy.ts` and `tier-promotion.ts`. Delete their tests (`rsi-loop-service`, `ratchet-runner`, `ratchet-runner-cross`, `gepa-skill-optimizer`, `gepa-skill-branches`, `autonomy-policy`, `tier-promotion`) and their `packages/app/src/index.ts` exports. Drop `loopService`/`caps` from `production-deps.ts` and `EvolutionActionsDeps`. Trim `production-deps*.test.ts` and `cross-project-tier2.test.ts` to the kept behaviour, and move the lease tests to the actions test.
- [x] R4. `evolution.cycle` returns `{ skipped: 'evolution-not-configured' }` with `__rsiStopReason=not-configured`. `evolution.lease`/`evolution.release` still admit, refuse and release exactly as before.
- [x] R5. `workflow proposals|proposal-ingest|memory|trial-record`, serve canary settlement and `projects signals` keep their output and exit codes. No evolution rows are deleted, and there is no schema or migration change.
- [x] R6. `plugins/sp/commands/dev-rsi.md` no longer cites `AUTONOMY_TIER_RULES`, and `skill-structure.test.ts:2688` changes with it. `spur decision` is untouched.

### Acceptance Criteria

- [x] AC1 — The evolution caller audit is recorded before any deletion (req: R1)
  Given the tree before deletion, when the audit is re-run with `rg` for each module's exported symbols, then the satellite table lists every production caller, including the lease consumers in `workflow/actions/evolution.ts`, and consent EV is recorded. Evidence: the satellite diff; `rg` output in Solution.
- [x] AC2 — Cycle-only evolution modules are deleted and the cycle degrades to not-configured (req: R2, R3, R4, R6)
  Given the five files are deleted, when `rg -n "rsi-loop-service|ratchet-runner|gepa-skill-optimizer|autonomy-policy|tier-promotion" packages apps plugins` runs, then it matches only doc history. When `evolution.cycle` runs with production deps, it returns `evolution-not-configured`, while lease admit/refuse/release still pass. Tests: `packages/app/tests/workflow/actions/evolution.test.ts`, `plugins/sp/tests/skill-structure.test.ts`.
- [x] AC3 — Evolution data, canary settlement and projects signals keep working (req: R5)
  Given an evolution DB with proposals and trials, when the proposal verbs, canary settlement and `projects signals` run, then output and exit codes match the pre-deletion baseline and row counts are unchanged. Tests: `packages/app/tests/evolution/canary-watch.test.ts`, `packages/app/tests/evolution/cross-project-aggregator.test.ts`, `packages/app/tests/evolution/production-deps.test.ts`, `apps/cli/tests/commands/projects-signals.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:39:07.399Z

- **Where does the lease go?** Into `workflow/actions/evolution.ts`, its only production caller. A new module for about 20 lines is not warranted.
- **Ordering with 1523:** independent files; land 1523 first so `rsi-loop.yaml`'s new location is settled before its cycle step goes inert.

#### Q&A entry — 2026-12-03T04:53:02.697Z

**Operator consent (2026-12-02): EV (freeze, option b) granted.** Delete the cycle-only evolution modules after the lease move (plan §5). The block on EV is lifted.

### Design

Chosen: delete the cycle engine and keep the existing not-configured skip as the degraded path. The lease and `isSpurSourceRepo` move to their surviving callers first.

Rejected:
- Stubbing the modules (dead code kept under coverage).
- Extracting a plugin package (more work, no consumer).

Invariants:
- No schema or migration change; the evolution tables keep their data.
- The opt-in `rsi-loop` workflow still validates and runs lease → settle → skip → release.

### Plan

1. Step 0: confirm consent EV, a clean tree and a booting CLI; re-run the audit (R1). Failure cases: a remaining import of a deleted module, lease behaviour lost, `isSpurSourceRepo` export broken, `production-deps` tests asserting `loopService`, the dev-rsi assertion.
2. Move the lease and `isSpurSourceRepo`; move the lease tests (R2).
3. Delete the modules, tests and exports; trim `production-deps`, `EvolutionActionsDeps` and the dependent tests (R3, R4).
4. Update `dev-rsi.md` and its assertion (R6).
5. Run `rg` (AC2), then `(cd packages/app && bun test tests/evolution tests/workflow/actions/evolution.test.ts)`, `(cd apps/cli && bun test tests/commands/projects-signals.test.ts)`, `(cd plugins/sp && bun test tests/skill-structure.test.ts)` and `spur workflow validate rsi-loop.yaml --json` (registered), then `bun run spur-check`.

### Solution

- Caller audit & design record (R1): re-ran `rg -n "rsi-loop-service|ratchet-runner|gepa-skill-optimizer|autonomy-policy|tier-promotion" packages apps plugins config` before deletion, confirming the only production callers outside the cycle engine were `acquireRsiLoopLease`/`releaseRsiLoopLease` (`rsi-loop-service.ts`), `RatchetCaps` (`EvolutionActionsDeps.caps`), and `isSpurSourceRepo` (`tier-promotion.ts`). Updated `docs/design/rsi-cross-project-compounding-and-gepa.md` § Freeze to live callers to `accepted, consent EV granted (2026-12-02)` and documented the lease dependency.
- Relocated surviving callers (R2): moved `isSpurSourceRepo` into `packages/app/src/evolution/cross-project-aggregator.ts` and re-exported from `packages/app/src/index.ts`; moved `RSI_LOOP_RESOURCE`, `RSI_LEASE_GRACE_MS`, `acquireRsiLoopLease`, and `releaseRsiLoopLease` into `packages/app/src/workflow/actions/evolution.ts`; replaced `EvolutionActionsDeps.caps` with `maxWallClockMsPerCycle?: () => number` and removed `loopService`.
- Deleted cycle-only modules & tests (R3, R4): deleted `packages/app/src/evolution/{rsi-loop-service,ratchet-runner,gepa-skill-optimizer,autonomy-policy,tier-promotion}.ts` and `packages/app/tests/evolution/{rsi-loop-service,ratchet-runner,ratchet-runner-cross,gepa-skill-optimizer,gepa-skill-branches,autonomy-policy,tier-promotion,production-deps-branches}.test.ts`; trimmed `packages/app/src/index.ts`, `packages/app/src/evolution/production-deps.ts` (preserving `getDb`, `maxWallClockMsPerCycle`, `settleCanaries`, `crossProjectEnabled`, `ingestCrossProject`), `config/rules/strict/runtime-boundaries.yaml`, `config/workflows-optional/rsi-loop.yaml`, and `packages/app/tests/evolution/{production-deps,cross-project-tier2}.test.ts` + `packages/app/tests/workflow/actions/evolution.test.ts`. `EvolutionCycleActionRunner` returns `{ skipped: 'evolution-not-configured' }` with `setVars: { __rsiStopReason: 'not-configured' }`.
- Data & doc boundary (R5, R6): no schema or migration changes; `canary-watch`, `cross-project-aggregator`, `projects signals`, and `evolution-service` remain intact. Updated `plugins/sp/commands/dev-rsi.md` to drop `AUTONOMY_TIER_RULES` and updated `plugins/sp/tests/skill-structure.test.ts:2688`.
- Post-deletion audit: `rg -n "rsi-loop-service|ratchet-runner|gepa-skill-optimizer|autonomy-policy|tier-promotion" packages apps plugins config` returned 0 matches.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/design/rsi-cross-project-compounding-and-gepa.md:68-81` (accepted, consent EV; lease dependency row at :81) |
| R2 | MET | `packages/app/src/evolution/cross-project-aggregator.ts:22` (`isSpurSourceRepo`), `packages/app/src/workflow/actions/evolution.ts:7-31` (lease constants and acquire/release), `packages/app/src/index.ts:163` |
| R3 | MET | `ls packages/app/src/evolution/` → canary-cohort, canary-watch, cross-project-aggregator, production-deps, snapshot only; `rg -n "rsi-loop-service\|ratchet-runner\|gepa-skill-optimizer\|autonomy-policy\|tier-promotion" packages apps plugins config` → 0 source matches |
| R4 | MET | `packages/app/src/workflow/actions/evolution.ts:141-152` (cycle → `evolution-not-configured`, `__rsiStopReason=not-configured`), lease admit/refuse at :66-93, release at :155-174; `packages/app/tests/workflow/actions/evolution.test.ts` pass |
| R5 | MET | No migration/schema files in commit 734f12adb scope; `packages/app/tests/evolution` + `apps/cli/tests/commands/projects-signals.test.ts` pass |
| R6 | MET | `rg AUTONOMY_TIER_RULES plugins` → 0; `plugins/sp/tests/skill-structure.test.ts:2671-2676` pass |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — The evolution caller audit is recorded before any deletion | MET | command | `rg -n "acquireRsiLoopLease\|isSpurSourceRepo\|consent EV" docs/design/rsi-cross-project-compounding-and-gepa.md` matches the audit table (`docs/design/rsi-cross-project-compounding-and-gepa.md:70-81`); post-deletion `rg` over packages/apps/plugins/config → 0 module matches |
| R2 — Cycle-only evolution modules are deleted and the cycle degrades to not-configured | MET | test | `packages/app/tests/workflow/actions/evolution.test.ts` pass; `rg` audit 0 matches |
| R3 — Evolution data, canary settlement and projects signals keep working | MET | test | `packages/app/tests/evolution/canary-watch.test.ts`, `packages/app/tests/evolution/cross-project-aggregator.test.ts`, `packages/app/tests/evolution/production-deps.test.ts`, `apps/cli/tests/commands/projects-signals.test.ts` pass |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature I626 (R1–R3); `docs/design/rsi-cross-project-compounding-and-gepa.md` § Freeze to live callers.
- Depends on 1523.

### History

- 2026-12-04T00:08:50.427Z todo → wip (system)
- 2026-12-04T00:43:33.199Z wip → testing (system)
- 2026-12-04T00:43:34.844Z testing → done (system)

