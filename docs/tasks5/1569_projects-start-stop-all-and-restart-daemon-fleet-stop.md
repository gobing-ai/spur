---
schema_version: 1
name: projects start/stop --all and restart-daemon fleet stop
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.519Z
updated_at: "2026-12-11T06:55:28.126Z"
feature_id: K47
priority: P2
estimate_hours: 3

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

- [ ] R1. `spur projects stop --all` stops every local entry via `stopRegisteredProject`, resets ports, skips remote entries, emits one result row per entry and exits 1 if any row failed.
- [ ] R2. `spur projects start --all` starts every local entry via `startRegisteredProject`, reports alreadyRunning/started/skipped/failed rows, continues past failures and exits 1 if any failed.
- [ ] R3. `--all` with `<target>` (either verb), `--port` or `--gateway` (start) is refused before any side effect.
- [ ] R4. `restart-daemon` calls `projects stop --all`.
- [ ] R5. The sp:spur-cli projects reference documents `--all` and the CLI parity check passes.

### Acceptance Criteria

- [ ] AC1 — projects stop --all stops every local project serve and skips remote entries
- [ ] AC2 — projects stop --all exits nonzero when any stop is refused
- [ ] AC3 — projects start --all starts every local project and skips remote entries
- [ ] AC4 — --all refuses to combine with a target, --port or --gateway
- [ ] AC5 — restart-daemon stops every project serve after rebuilding
- [ ] AC6 — The spur-cli projects reference documents the new flags in the same change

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
