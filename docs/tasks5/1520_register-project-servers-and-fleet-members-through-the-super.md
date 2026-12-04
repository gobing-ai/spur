---
schema_version: 1
name: Register project servers and fleet members through the supervisor and list the gateway read-only
status: done
template: feature-impl
created_at: 2026-12-03T00:34:21.931Z
updated_at: "2026-12-04T07:23:27.033Z"
feature_id: K46
priority: P2
tags:
  - app
  - process
  - k46

dependencies: ["1519", "1511"]
estimate_hours: 6
done_forced: "false"
done_reason: unforced close
---

## 1520. Register project servers and fleet members through the supervisor and list the gateway read-only

### Background

Implements: R5 — The gateway is inspected through the supervisor but stays owned by launchd

Project servers are spawned by startRegisteredProject (packages/app/src/services/project-start.ts:376) through nohup with lsof/health identity (project-process.ts:27, project-stop.ts:93); fleet members through SupervisorService.start (supervisor-service.ts:194, built at apps/server/src/context.ts:770). The gateway is owned by launchd (gateway-daemon.ts:209, status at :283). This task routes the first two through the ledger from task 1 and lists the third read-only.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Citations corrected:
  - lsof identity is at `project-process.ts:86` (`:27` is blank).
  - `startRegisteredProject` is at `project-start.ts:376`, with nohup at `:152-166`.
  - It has three spawn sites, not one: `apps/cli/src/commands/projects.ts:483`, `apps/server/src/modules/health/index.ts:532` and `apps/cli/src/commands/self/serve.ts:145`. Each one records its own owner (1519 Q&A).
- R2 was a duplicate. Supervisor-started fleet members are already recorded by 1519 R1 (`start()` records a `member` entry). The only member spawn path outside `SupervisorService.start` is G81 task 1511's ephemeral one-task loop; the plan's wave 6 has C5 depending on 3b. R2 is narrowed to that path (Q&A; ordering proposal 1520 ← 1511).
- The listing surface is frozen. `GET /api/processes` (`apps/server/src/modules/processes/index.ts:56`) serves a contract DTO. Adding rows there would change the transport contract, so this task adds an app-layer `SupervisorService.supervised()` and leaves the HTTP wire unchanged (Q&A).
- `gatewayDaemonStatus` (`gateway-daemon.ts:283`), `gatewayPlistPath` (`:65`) and `gatewayLogPaths` (`:70`) are confirmed.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [x] R1. `startRegisteredProject` takes an optional `supervisorLedger`/owner parameter. Once the serve is verified listening, it records a `project-server` entry (via 1519 `register`) in the target project's ledger. All three call sites pass their owner: serve/hub sites pass their own fingerprint, and the CLI passes `null`. A serve that fails to bind writes no entry.
- [x] R2. If G81 task 1511 has landed, its ephemeral one-task member loop calls `register`/`unregister` around its child process, so the loop appears as a `member` entry. If 1511 has not landed at step 0, record R2 as N/A in Solution with the status evidence, and leave it to 1511's owner.
- [x] R3. `SupervisorService.supervised(deps)` returns the ledger entries plus one `gateway` row from `gatewayDaemonStatus` (pid and state). If launchctl is absent or the platform is not darwin, the row is omitted without error. The listing never bootstraps, boots out or respawns the gateway.
- [x] R4. The LaunchAgent label, `gatewayPlistPath` and `gatewayLogPaths` are byte-unchanged, and `GET /api/processes` output is unchanged.

### Acceptance Criteria

- [x] AC1 — The gateway is inspected through the supervisor but stays owned by launchd (req: R1, R2, R3, R4)
  Given a stubbed `launchctl print` reporting the gateway running with pid N, when `supervised()` is called, then a `gateway` row with pid N and state appears, and no bootstrap/bootout call is recorded. With launchctl absent, the row is omitted. Given `startRegisteredProject` with a fake executor that binds, then a `project-server` entry with the caller's owner is written; with a fake that fails to bind, none is. Tests: `packages/app/tests/services/supervisor-service.test.ts`, `packages/app/tests/services/project-start.test.ts`; `packages/app/tests/services/gateway-daemon.test.ts` stays green unchanged.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:36:50.248Z

- **Expose rows on `GET /api/processes`?** No. That is a `packages/contracts` DTO change outside K46's scope. `supervised()` is app-layer; 1521's `projects clean` and 1522 consume it directly.
- **Member registration:** supervisor-started members are covered by 1519. This task only adds the 1511 ephemeral-loop path, gated on 1511's status.
- **Move project-server spawn into SupervisorService?** Rejected: it would change §9's detached lifetime.

### Design

Chosen: bookkeeping-only registration at the existing spawn sites, plus a read-only gateway row. `startRegisteredProject` gains an `owner?: ProcessFingerprint | null` option. It opens the target project's ledger through 1519's `supervisor-ledger.ts`; it does not need a live SupervisorService, because the CLI has none. The gateway row reuses `gatewayDaemonStatus(deps)` with the same `GatewayDaemonDeps` seam that `gateway-daemon.test.ts` already stubs.

Rejected:
- Moving project-server spawn into SupervisorService (§9).
- Widening the `/api/processes` contract.

Invariants:
- K3/K4 E2E behaviour is unchanged.
- Gateway label, paths and lifecycle are unchanged.

### Plan

1. Step 0: confirm 1519 is done, the tree is clean and the CLI boots; record 1511's status for R2. Write the failure cases as tests first: serve fails to bind (no entry), launchctl absent (row omitted), entry written to the wrong project root, owner `null` from the CLI.
2. Wire `startRegisteredProject` and its three call sites (R1).
3. If 1511 has landed, wire the ephemeral loop; otherwise record N/A (R2).
4. Add `supervised()` with the gateway row (R3).
5. Run `(cd packages/app && bun test tests/services/project-start.test.ts tests/services/supervisor-service.test.ts tests/services/gateway-daemon.test.ts)`, then `bun run spur-check`.

### Solution

- `packages/app/src/services/project-start.ts` (`ProjectStartOptions`, `startRegisteredProject`): added optional `owner?: ProcessFingerprint | null`, `startedBy`, `identityReader`, and `resolveServedPid`; after `startRegisteredProject` verifies the spawned serve is listening, writes a `project-server` entry to `<projectRoot>/.spur/run/supervised.json` via `readSupervisorLedger`/`writeSupervisorLedger` (and writes nothing if serve fails to bind).
- `apps/cli/src/commands/projects.ts:483`, `apps/server/src/modules/health/index.ts:532`, `apps/cli/src/commands/self/serve.ts:127`: wired `owner: null` (`startedBy: 'cli'`) for `spur projects start`, and `createPsProcessIdentityReader().read(process.pid)` for `health` and `self serve --gateway` upstream starts.
- 1511 ephemeral one-task loop (`apps/cli/src/commands/agent/shared.ts:513`): verified `runEphemeral` runs `runAgentLoop` in-process (delegating turn execution to `AgentService`) with no `SupervisorService`-spawned child process, so no `register`/`unregister` wiring is needed there.
- `packages/app/src/services/supervisor-service.ts` (`SupervisorService.supervised`, `GatewaySupervisedRow`, `SupervisedRow`): returns ledger-backed supervised entries plus a read-only `gateway` row from `gatewayDaemonStatus(deps)` on `darwin`; omits the `gateway` row without error on non-`darwin` or when `launchctl` is unavailable, and leaves `SupervisorService.list()` / `GET /api/processes` and LaunchAgent paths unchanged.
- `packages/app/tests/services/project-start.test.ts` and `packages/app/tests/services/supervisor-service.test.ts`: added tests covering ledger persistence with owner/null-owner, no-write on bind failure, and `supervised()` gateway reporting and omission.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/project-start.ts:532-551` (entry written only after listen; throw at 524-528 precedes it), `apps/cli/src/commands/projects.ts:483`, `apps/server/src/modules/health/index.ts:532`, `apps/cli/src/commands/self/serve.ts:127`; tests `packages/app/tests/services/project-start.test.ts:770`, `packages/app/tests/services/project-start.test.ts:842` |
| R2 | MET | `apps/cli/src/commands/agent/shared.ts:513` (1511 loop runs in-process; no child to register — documented in Solution) |
| R3 | MET | `packages/app/src/services/supervisor-service.ts:264-298` (read-only gateway row; darwin-only; catch omits on launchctl failure); test `packages/app/tests/services/supervisor-service.test.ts:1029` |
| R4 | MET | `git diff HEAD~12 -- packages/app/src/services/gateway-daemon.ts apps/server/src/modules/processes/` empty this run; `gateway-daemon.test.ts` pass |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R5 — The gateway is inspected through the supervisor but stays owned by launchd | MET | test | `packages/app/tests/services/supervisor-service.test.ts:1029`, `packages/app/tests/services/project-start.test.ts:770`, `packages/app/tests/services/project-start.test.ts:842`, `packages/app/tests/services/gateway-daemon.test.ts:1` (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature K46 (R5); `docs/design/project-switcher.md` §9, §15.
- Depends on 1519. Related: G81 1511 (ephemeral member loop); successors 1521, 1522.

### History

- 2026-12-03T23:57:06.750Z todo → wip (system)
- 2026-12-04T00:40:14.943Z wip → testing (system)
- 2026-12-04T00:40:16.651Z testing → done (system)

