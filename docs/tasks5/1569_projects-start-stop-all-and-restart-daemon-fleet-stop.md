---
schema_version: 1
name: projects start/stop --all and restart-daemon fleet stop
status: done
template: feature-impl
created_at: 2026-12-11T06:45:10.519Z
updated_at: "2026-12-11T07:42:28.219Z"
feature_id: K47
priority: P2
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1569. projects start/stop --all and restart-daemon fleet stop

### Background

Implements: R1 — projects stop --all stops every local project serve and skips remote entries; R2 — projects stop --all exits nonzero when any stop is refused; R3 — projects start --all starts every local project and skips remote entries; R4 — --all refuses to combine with a target, --port or --gateway; R5 — restart-daemon stops every project serve after rebuilding; R15 — The spur-cli projects reference documents the new flags in the same change.

Today `restart-daemon` (package.json:109) runs `launchctl kickstart -k …gateway` then `projects stop .`, so sibling project serves keep running the stale build. Design: docs/design/project-gateway.md §11.

**Refine corrections (2026-12-10)**
- "CLI parity check" was unnamed: the concrete gates are `apps/cli/tests/spur-cli-parity.test.ts`, `apps/cli/tests/help-doc-parity.test.ts`, `apps/cli/tests/shared-option-parity.test.ts` and `plugins/sp/tests/cli-surface-parity.test.ts`.
- `--all` appears on two verbs, so it is declared once in `apps/cli/src/commands/shared-options.ts` (SHARED_OPTIONS) like `portProjects`, per shared-option-parity.
- Verified premises: `stopRegisteredProject` (packages/app/src/services/project-stop.ts:172) verifies ownership by listener PID + project-path identity, returns `{stopped:true}` for port<=0 or a dead port, and `{stopped:false, reason}` on refusal; `registry.setPort` (project-registry.ts:480); `SPUR_PROJECTS_FILE` override (packages/config/src/projects.ts:144) isolates tests.
- Added: a dead-but-nonzero port is reported `stopped` and reset to 0 (heals stale registry); text mode prints one line per row (today single-target stop is silent on success).

### Requirements

- [x] R1. `spur projects stop --all` stops every local entry via `stopRegisteredProject`, resets ports, skips remote entries, emits one result row per entry and exits 1 if any row failed.
- [x] R2. `spur projects start --all` starts every local entry via `startRegisteredProject`, reports alreadyRunning/started/skipped/failed rows, continues past failures and exits 1 if any failed.
- [x] R3. `--all` with `<target>` (either verb), `--port` or `--gateway` (start) is refused before any side effect.
- [x] R4. `restart-daemon` calls `projects stop --all`.
- [x] R5. The sp:spur-cli projects reference documents `--all` and the CLI parity check passes.

### Acceptance Criteria

- [x] AC1 — projects stop --all stops every local project serve and skips remote entries
- [x] AC2 — projects stop --all exits nonzero when any stop is refused
- [x] AC3 — projects start --all starts every local project and skips remote entries
- [x] AC4 — --all refuses to combine with a target, --port or --gateway
- [x] AC5 — restart-daemon stops every project serve after rebuilding
- [x] AC6 — The spur-cli projects reference documents the new flags in the same change

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: loop the existing single-entry services in the CLI action, sequentially, because they already carry ownership verification and registry writes; no new service. Rejected: parallel starts (memory spike; `allocatePort` band-probe races between concurrent starts).

Contract:
- `stop [target]`: target becomes optional, required unless `--all`. `--all` iterates `registry.list()`; remote entries (`!isLocalHost(host)`) → `skipped` (never probed/signaled); local → `stopRegisteredProject(entry)`; `stopped:true` → `setPort(path, 0, host)` and row `stopped`; `stopped:false` → row `failed` with the service `reason`, port preserved.
- `start [target] --all`: local entries → `startRegisteredProject(registry, path, {entry, reservedPorts:{gatewayPort}})` (same reserved set as projects.ts:274/552); result `alreadyRunning` → row `alreadyRunning`, else `started` with port; thrown error → `failed` with message, loop continues; remote → `skipped`.
- Conflicts (`--all` + target, `--all` + `--port`, `--all` + `--gateway`) fail with a usage error and exit 1 before reading/writing the registry.
- Output: JSON `{ok, results:[{name,host,outcome,port?,reason?}]}` with `ok=false` iff any `failed`; text one line per row `<outcome> <name> [port] [reason]`. Exit 1 iff any `failed`. Empty registry → `ok:true, results:[]`, exit 0.
- `restart-daemon`: replace `projects stop .` with `projects stop --all`.

Invariants: remote entries never probed or signaled; a refusal never zeroes a port; single-target behavior unchanged.

### Plan

- [ ] Write E2E tests first in apps/cli/tests/commands/projects-all.test.ts with a temp `SPUR_PROJECTS_FILE`: stop --all with a stub-listener local entry + remote entry; refused stop exits 1 and keeps port; start --all rows; conflict refusals with no registry write; empty registry
- [ ] Add `--all` to SHARED_OPTIONS; make stop target `[target]`; argument-conflict validation
- [ ] Extract per-entry stop/start bodies into local helpers reused by single-target and --all paths
- [ ] Update package.json `restart-daemon` to `projects stop --all`
- [ ] Update plugins/sp/skills/spur-cli/references/projects.md; run the four parity tests

### Solution

Fleet lifecycle shipped as a loop in the CLI action over the existing single-entry services; no new service, no FSM.

| File | Change |
| --- | --- |
| `apps/cli/src/commands/projects.ts:36` | `FleetRow` — the one `--all` result row shape (`name`, `host`, `outcome`, `port?`, `reason?`). |
| `apps/cli/src/commands/projects.ts:62` | `writeFleetRows` — JSON `{ ok, results }` (`ok` false iff any row failed) or one text line per row. |
| `apps/cli/src/commands/projects.ts:91` | `startOne` — extracted start body shared by single-target and `--all`; carries `reservedPorts` (the gateway port) into `startRegisteredProject` so the band can never hand it to a serve. |
| `apps/cli/src/commands/projects.ts:112` | `stopOne` — extracted ownership-verified stop shared by both paths; writes `port: 0` only on a verified stop, so a refusal preserves the port. |
| `apps/cli/src/commands/projects.ts:585` | `start`: `--all` declared, conflict validation (target / `--port` / `--gateway`) before the registry read, sequential sweep of `registry.list()` with `skipped` rows for remote entries and `failed` rows that never abort the sweep. |
| `apps/cli/src/commands/projects.ts:728` | `stop`: target relaxed to `[target]`, `--all` declared, same conflict validation, sequential sweep reusing `stopOne`. |
| `apps/cli/src/commands/shared-options.ts:80` | `--all` entered `SHARED_OPTIONS` (`allProjects` + the four pre-existing per-site entries for `feature sync`, `feature refresh`, `builder bump-ver`, `builder drop-tags`), so a literal re-declaration now trips `shared-option-parity`. |
| `apps/cli/src/commands/{feature/sync,feature/refresh,builder/bump-ver,builder/drop-tags}.ts` | Those four literal `--all` declarations migrated to their registry entries; help text byte-identical. |
| `apps/cli/tests/shared-option-parity.test.ts:33` | Pinned `SHARED_OPTION_FLAGS` count 26 → 27 (the `--all` flag string). |
| `package.json:109` | `restart-daemon` now runs `projects stop --all`, so a rebuild rolls every project serve onto the new binary. |
| `apps/cli/tests/commands/projects-all.test.ts` | E2E coverage: stop sweep + remote skip, refused stop keeps its port and exits 1, start sweep (`started`/`alreadyRunning`/`skipped`), failure continuation, all four conflict refusals with no spawn and no registry write, empty registry, and the `restart-daemon` script. |
| `plugins/sp/skills/spur-cli/references/projects.md` | `--all` documented on both verbs (result-row shape, exit contract, conflict refusals) and the generated verb inventory regenerated. |
| `docs/help/cmd_projects.md` | `--all` rows under both verbs; `stop` usage relaxed to `[target]`. |

Rejected: parallel starts (memory spike; `allocatePort` band-probe races between concurrent starts). Invariants held: remote entries are never probed or signaled, a refusal never zeroes a port, single-target behavior unchanged (its errors and silent text success are preserved).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | stop --all stops every local entry via the shared ownership-verified stop, resets each port to 0, reports remote entries `skipped`, emits one row per entry, exits 1 when any row failed — `apps/cli/src/commands/projects.ts:112`, `apps/cli/src/commands/projects.ts:741`, test `apps/cli/tests/commands/projects-all.test.ts:99`, test `apps/cli/tests/commands/projects-all.test.ts:155` |
| R2 | MET | start --all starts every local entry via `startRegisteredProject` and reports `started`/`alreadyRunning`/`skipped`/`failed` rows, continues past a failed start, exits 1 when any row failed — `apps/cli/src/commands/projects.ts:91`, `apps/cli/src/commands/projects.ts:642`, test `apps/cli/tests/commands/projects-all.test.ts:189`, test `apps/cli/tests/commands/projects-all.test.ts:224` |
| R3 | MET | `--all` with `<target>` on either verb, and `start --all` with `--port` or `--gateway`, is refused before the registry is read or anything is spawned — `apps/cli/src/commands/projects.ts:597`, test `apps/cli/tests/commands/projects-all.test.ts:254` (asserts zero spawns and an unchanged registry) |
| R4 | MET | `restart-daemon` runs `projects stop --all` after the rebuild and gateway kickstart — `package.json:109`, test `apps/cli/tests/commands/projects-all.test.ts:300` |
| R5 | MET | the sp:spur-cli projects reference and the help page document `--all` on both verbs, and the CLI parity checks pass — `plugins/sp/skills/spur-cli/references/projects.md:26`, `plugins/sp/skills/spur-cli/references/projects.md:109`, `docs/help/cmd_projects.md:74`, `docs/help/cmd_projects.md:95`, command `apps/cli/tests/spur-cli-parity.test.ts`, command `apps/cli/tests/help-doc-parity.test.ts`, command `apps/cli/tests/shared-option-parity.test.ts`, command `plugins/sp/tests/cli-surface-parity.test.ts` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | features R1: stop --all stops locals and skips the remote entry — `apps/cli/tests/commands/projects-all.test.ts:99` |
| AC2 | MET | test | features R2: a refused stop exits 1 and keeps its port — `apps/cli/tests/commands/projects-all.test.ts:155` |
| AC3 | MET | test | features R3: start --all starts locals, reports `alreadyRunning`, skips remote — `apps/cli/tests/commands/projects-all.test.ts:189` |
| AC4 | MET | test | features R4: all four `--all` conflict refusals with no side effect — `apps/cli/tests/commands/projects-all.test.ts:254` |
| AC5 | MET | test | features R5: restart-daemon stops every project serve — `apps/cli/tests/commands/projects-all.test.ts:300` |
| AC6 | MET | command | features R15: the reference documents the flags and the parity checks pass — `apps/cli/tests/help-doc-parity.test.ts`, `apps/cli/tests/spur-cli-parity.test.ts`, `plugins/sp/tests/cli-surface-parity.test.ts` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Reviewed against `main` @ `474cd8790` over `projects.ts`, `shared-options.ts`, the four migrated `--all` sites, `package.json`, the new E2E file, both reference/help docs, and the parity tests.

**P1/P2:** none.

**P3** — `stop --all` reads the registry through `registry.list()`, which also performs the supervised-ledger sweep (orphan classification/termination) over registered local roots. That is the same read the `list` verb performs and the mechanism K47's design names, but it means a fleet stop can terminate a governed orphan in another project root. Residual risk, not introduced by this task.

SECUA notes: no new listener/socket/shell path; remote entries are never probed or signaled on either verb, preserving the 1156 ownership-verified stop (a refusal never zeroes a port); every per-entry failure becomes a `failed` row and the exit code shares the `ok` predicate, so JSON and exit never disagree; sequential by design (parallel starts race on the allocation band probe).

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-11T07:37:37.140Z todo → wip (system)
- 2026-12-11T07:40:47.272Z wip → testing (system)
- 2026-12-11T07:42:28.212Z testing → done (system)

