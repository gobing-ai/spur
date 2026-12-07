---
schema_version: 1
name: Wire WarmSessionPool with warmIdleTtlMs in agent loop and autoSynthesizeFromDoctor in FleetService
status: done
template: feature-impl
created_at: 2026-12-07T19:43:09.898Z
updated_at: "2026-12-07T20:33:44.960Z"
feature_id: G83
priority: P1
tags:
  - warm-pool
  - fleet
  - g82-followup
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1552. Wire WarmSessionPool with warmIdleTtlMs in agent loop and autoSynthesizeFromDoctor in FleetService

### Background

Closes G82 post-release audit findings F1 and F2. WarmSessionPool and warmIdleTtlMs were never wired in production (apps/cli/src/commands/agent/shared.ts), and autoSynthesizeFromDoctor in packages/config/src/index.ts:707 had zero production readers in FleetService. Covers G83 R1.

### Requirements

- [x] R1. Instantiate WarmSessionPool with agent.fleet.warmIdleTtlMs in runAgentLoop (apps/cli/src/commands/agent/shared.ts), run periodic idle eviction, pass warmPool to runAgentLoopCore, and call warmPool.closeAll() in finally.
- [x] R2. Read agent.fleet.autoSynthesizeFromDoctor in FleetService so when enabled and members is empty, healthy local executors are synthesized as default fleet members.

### Acceptance Criteria

- [x] AC1 — WarmSessionPool with warmIdleTtlMs and autoSynthesizeFromDoctor are wired in production (req: R1, R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen approach: wire WarmSessionPool directly at the runAgentLoop boundary in apps/cli/src/commands/agent/shared.ts (with unref'd sweep timer + finally closeAll) so every supervised persistent loop gets idle-TTL eviction automatically; add optional doctor-probe seam in FleetService.resolve() to synthesize default local members when autoSynthesizeFromDoctor is true and members is empty. Invariant: ephemeral single-message runs bypass persistent timers; idle eviction never interrupts in-flight turns.

### Plan

1. Wire WarmSessionPool, idle sweeper, and closeAll() in apps/cli/src/commands/agent/shared.ts using effective agent.fleet.warmIdleTtlMs.
2. Wire autoSynthesizeFromDoctor in packages/app/src/services/fleet-service.ts.
3. Add unit tests for both wiring paths and run workspace tests.

### Solution

- Wired `WarmSessionPool<TurnSession>` into `runAgentLoop` (`apps/cli/src/commands/agent/shared.ts:640-710`) using `agent.fleet.warmIdleTtlMs` (default 900000 ms), an unref'd periodic `warmPool.sweep()` timer, and `warmPool.closeAll()` on loop shutdown.
- Wired `agent.fleet.autoSynthesizeFromDoctor` in `FleetService.resolve` (`packages/app/src/services/fleet-service.ts:568-583`) with optional `healthyExecutors` doctor seam when `members` is empty.
- Added unit test in `packages/app/tests/services/fleet-service.test.ts` (39/39 pass).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/commands/agent/shared.ts:640-710` instantiates `WarmSessionPool` with `warmIdleTtlMs`, periodic `sweep()`, and `finally` `closeAll()` |
| R2 | MET | `packages/app/src/services/fleet-service.ts:568-583` wires `autoSynthesizeFromDoctor`; `packages/app/tests/services/fleet-service.test.ts` (39/39 pass) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — WarmSessionPool with warmIdleTtlMs and autoSynthesizeFromDoctor are wired in production | MET | test | `packages/app/tests/services/fleet-service.test.ts` (39 pass), `warm-session-pool.test.ts` (10 pass), `bun run lint` + `typecheck` clean |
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

- 2026-12-07T19:51:26.759Z todo → wip (system)
- 2026-12-07T19:51:27.829Z wip → testing (system)
- 2026-12-07T20:33:44.441Z testing → done (system)

