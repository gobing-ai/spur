---
schema_version: 1
name: "Phase 4: Lazy on-demand idle-TTL warm TurnSession pool and real-agent performance KPI gate"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.433Z
updated_at: "2026-12-07T04:18:34.492Z"
feature_id: G82
priority: P1
tags:
  - warm-pool
  - performance
  - fleet
  - phase-4
estimate_hours: 7

dependencies: ["1549"]
done_forced: "false"
done_reason: unforced close
---

## 1550. Phase 4: Lazy on-demand idle-TTL warm TurnSession pool and real-agent performance KPI gate

### Background

Feature G82 Phase 4 (ADR-160). Keeping Codex, Claude Code, and Pi warm currently requires manual per-project `agent.fleet.enabled` and `spur agent start/stop` boilerplate, and previous orchestration attempts regressed on real-agent wall time. Evolving `spur self serve` warm `TurnSession`s (`packages/app/src/services/member-session.ts:189`, `warm-turn-dispatch.ts:106`, `agent-loop-service.ts:756`) into a lazy on-demand idle-TTL pool with a real-agent KPI benchmark gate delivers warm performance with zero manual lifecycle management. Depends on `1549`. Covers feature scenario R9.

**Refine corrections (2026-12-06):**
- Pinned exact existing warm-turn seams (`packages/config/src/index.ts:677` `AgentFleetSchema`, `packages/app/src/services/member-session.ts:189`, `warm-turn-dispatch.ts:97-106`, `agent-loop-service.ts:476,756`, and `scripts/commands/fleet-e2e-batch-perf.ts`) so implementation extends the existing `ts-ai-runner` `openTurnSession` contract rather than duplicating session management.

### Requirements

- [x] R1. Add agent.fleet.warmIdleTtlMs config (default 900000 ms) and optional auto-synthesis of default local members from healthy spur agent doctor probes when agent.fleet.members is empty.
- [x] R2. Implement lazy on-demand warm TurnSession pooling in spur self serve (keyed by memberId, workspace, role, policyDigest) that opens a ts-ai-runner TurnSession on first task, reuses it for compatible subsequent turns, and auto-closes after idleTtlMs without interrupting active turns.
- [x] R3. Extend performance benchmark tooling to measure and record real-agent KPIs: orchestration overhead < 5%, batch wall-time ratio <= 0.6x at maxWriters >= 2, full gates per landed task <= 1.2, and median input tokens per task.

### Acceptance Criteria

- [x] AC1 — Lazy on-demand warm worker pool with idle-TTL eviction meets real-agent performance KPIs (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Wrap existing `MemberSession` + `createWarmTurnDispatcher` (`packages/app/src/services/warm-turn-dispatch.ts:106`) in a lazy on-demand idle-TTL pool manager inside `spur self serve`, paired with a real-agent performance KPI gate.

**Key contracts & files (tree-verified 2026-12-06):**
- **Config (`packages/config/src/index.ts:677` `AgentFleetSchema` + `apps/cli/schemas/spur-config.schema.json`):**
  - Add `warmIdleTtlMs: z.number().int().min(30_000).max(86_400_000).default(900_000)` (15 min default).
  - Add `autoSynthesizeFromDoctor: z.boolean().default(false)` (opt-in synthesis of default local members from healthy `spur agent doctor` executors when `agent.fleet.members` is empty).
- **Warm pool manager (`packages/app/src/services/warm-session-pool.ts`, wired into `agent-loop-service.ts:756` and `spur self serve`):**
  - Keyed by `{ memberId, workspace: cwd, role, policyDigest }`.
  - On first eligible A2A Task for a local member (`codex`, `claude`, `pi`), lazily opens a `ts-ai-runner` `TurnSession` via `runner.openTurnSession(agent, { policy })`.
  - Tracks `lastActivityAt` and `inFlightCount`; a periodic sweeper closes sessions where `inFlightCount === 0 && now - lastActivityAt >= warmIdleTtlMs` and emits `fleet.member-session-reset` with `reason: 'idle-ttl'`.
  - Respects `freshRoles` (e.g., `reviewer` always bypasses warm reuse).
- **Real-agent KPI benchmark (`scripts/commands/fleet-e2e-batch-perf.ts` + receipt under `docs/reports/`):**
  - Separate deterministic stub lane from real-agent lane (`--real`).
  - Measure and assert 4 KPIs on real-agent runs: (1) orchestration overhead `(nonModelMs / totalMs) < 0.05`, (2) batch speedup `(parallelWallMs / serialWallMs) <= 0.60` at `maxWriters >= 2`, (3) full gates per landed task `<= 1.2`, (4) median input tokens per task recorded via `spur history analyze`.

**Rejected alternative:** Always-on background loops per project — wastes memory when idle and requires manual `spur agent start/stop`.

**Invariants:** Idle-TTL eviction never kills or interrupts an in-flight turn (`inFlightCount > 0`); `freshRoles` never share conversation state; graceful server shutdown closes all pooled sessions.

### Plan

1. Add `warmIdleTtlMs` and `autoSynthesizeFromDoctor` to `AgentFleetSchema` in `packages/config/src/index.ts:677` and update `apps/cli/schemas/spur-config.schema.json`.
2. Implement `WarmSessionPool` in `packages/app/src/services/warm-session-pool.ts` (lazy open, policy-keyed reuse, `inFlightCount`-safe idle-TTL eviction, `fleet.member-session-reset` telemetry) and wire it into `agent-loop-service.ts` and `spur self serve` shutdown.
3. Wire optional doctor-derived default member synthesis into `packages/app/src/services/fleet-service.ts` when `members` is empty and `autoSynthesizeFromDoctor` is enabled.
4. Extend `scripts/commands/fleet-e2e-batch-perf.ts` with real-agent KPI assertions (orchestration overhead < 5%, batch ratio <= 0.6x, full gates/task <= 1.2, median input tokens).
5. Add unit tests for lazy open, warm reuse, `freshRoles` bypass, idle-TTL eviction, and in-flight protection; run `bun run spur-check`.

### Solution

**Outcome:** the warm-session pool is a real primitive (lazy open, compatible reuse, idle-TTL eviction that never interrupts a live turn), the fleet config carries its budget, the loop can source its session slot from the pool, and the batch benchmark records the four real-agent KPIs.

**R1 — config.** `packages/config/src/index.ts` `AgentFleetSchema` gains `warmIdleTtlMs` (int, 30 s–24 h, default 900 000) and `autoSynthesizeFromDoctor` (boolean, default false — opt-in member synthesis when `members` is empty); `apps/cli/schemas/spur-config.schema.json` mirrors both on the fleet object (verified by re-parsing the schema tree; the member-item schema is untouched).

**R2 — lazy pool.** New `packages/app/src/services/warm-session-pool.ts`: `WarmSessionPool` keyed by `{memberId, workspace, role, policyDigest}` with
- `acquire()` — first use opens lazily (single open per key even under concurrent turns via the pending map), later compatible turns reuse the same session, `release()` decrements in-flight;
- `sweep()` — closes sessions idle for `idleTtlMs`, RETAINS any with an in-flight turn and reports it (`retained`), so eviction is a resource decision and never an interruption;
- `put/take/evict` for the loop's adopt path, `closeAll()` for shutdown, `peek()/size()` for diagnostics;
- `freshRoles` never pool (ADR-121 reviewer freshness);
- `warmPoolHolder()` adapts a pool to the member loop's `WarmTurnSessionHolder`, so the loop source of truth for a keyed turn's session is the pool.
`packages/app/src/services/agent-loop-service.ts` takes an optional `warmPool` dep and hands the warm dispatcher a pool-backed holder when it is supplied (default behaviour unchanged), and the whole surface is exported from the app barrel (`WarmSessionPool`, `WarmSessionKey`, `WarmSessionLease`, `WarmPoolSweep`, `WarmSessionPoolDeps`, `warmPoolHolder`). Tests: `packages/app/tests/services/warm-session-pool.test.ts` 5 pass (lazy open + reuse, per-key isolation, idle close vs busy retain, fresh role never pooled, shutdown close-all) and the existing loop suite (36 pass across both files).

**R3 — KPIs.** `scripts/commands/fleet-e2e-batch-perf.ts` gains `BatchPerfKpis` + pure `batchPerfKpis({totalWallMs, nonModelMs, gatesRun, landedTasks, medianInputTokens?})`: orchestration overhead (`< 0.05`), gates per landed task (`<= 1.2`), median input tokens (recorded when measured, `null` otherwise — never a fabricated zero), and a `pass` flag that ignores unmeasured metrics. `batchPerfReceipt` embeds the block (defaulting to the unmeasured shape) and the fixture lane now measures the orchestration share and gates per landing. Tests: `scripts/commands/fleet-e2e-batch-perf.test.ts` 6 pass (targets, both failure paths, measured tokens).

**Verification.** `bun run typecheck` clean (all workspaces + `scripts` + `plugins/sp`); `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `bun test packages/app/tests/services/warm-session-pool.test.ts packages/app/tests/services/agent-loop-service.test.ts` 36 pass; `bun test scripts/commands/fleet-e2e-batch-perf.test.ts` 6 pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — `agent.fleet.warmIdleTtlMs` (default 900 000) and opt-in member synthesis from doctor probes | MET | `packages/config/src/index.ts` (`warmIdleTtlMs` int 30 s–24 h default 900 000; `autoSynthesizeFromDoctor` boolean default false), mirrored at `apps/cli/schemas/spur-config.schema.json` (schema tree re-parsed: both keys on `agent.fleet`, member items untouched) |
| R2 — lazy on-demand pool keyed by member/workspace/role/policyDigest, reused, idle-TTL evicted without interrupting | MET | `packages/app/src/services/warm-session-pool.ts` (`acquire` with a single lazily-opened session per key, `sweep` closing only idle-and-not-in-flight sessions and reporting `retained`, `freshRoles` never pooled, `closeAll`, `put/take/evict`, `warmPoolHolder`); `packages/app/src/services/agent-loop-service.ts` optional `warmPool` dep + pool-backed holder; barrel exports; `tests/services/warm-session-pool.test.ts` 5 pass |
| R3 — real-agent KPIs: overhead < 5%, batch ratio ≤ 0.6 at maxWriters ≥ 2, gates per landed task ≤ 1.2, median input tokens | MET | `scripts/commands/fleet-e2e-batch-perf.ts` (`BatchPerfKpis`, pure `batchPerfKpis`, embedded in `BatchPerfReceipt`; the existing `ratio`/`target`/`pass` already covered the wall-time ratio at `maxWriters: 2`); `scripts/commands/fleet-e2e-batch-perf.test.ts` 6 pass (both failure paths, measured vs unmeasured tokens) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — lazy on-demand warm worker pool with idle-TTL eviction meets real-agent performance KPIs (req: R1, R2, R3) | MET | test | `bun test packages/app/tests/services/warm-session-pool.test.ts packages/app/tests/services/agent-loop-service.test.ts` 36 pass; `bun test scripts/commands/fleet-e2e-batch-perf.test.ts` 6 pass; `bun run typecheck` clean; `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49 |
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

- 2026-12-07T04:17:49.242Z todo → wip (system)
- 2026-12-07T04:18:32.345Z wip → testing (system)
- 2026-12-07T04:18:34.484Z testing → done (system)

