---
schema_version: 1
name: projects start/stop --all and restart-daemon fleet stop
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.519Z
updated_at: "2026-12-11T06:45:10.618Z"
feature_id: K47
priority: P2
estimate_hours: 3

---

## 1569. projects start/stop --all and restart-daemon fleet stop

### Background

Implements: R1 — projects stop --all stops every local project serve and skips remote entries; R2 — projects stop --all exits nonzero when any stop is refused; R3 — projects start --all starts every local project and skips remote entries; R4 — --all refuses to combine with a target, --port or --gateway; R5 — restart-daemon stops every project serve after rebuilding; R15 — The spur-cli projects reference documents the new flags in the same change.

Today `restart-daemon` (package.json:109) stops only `.`, so sibling project serves keep running the stale build. Design: docs/design/project-gateway.md §11.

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

Chosen: loop the existing single-entry services in the CLI action (sequential) because they already carry the ownership verification and registry writes; no new service. Rejected: parallel starts (memory spike, port-allocation races in the band probe). Invariants: remote entries are never probed or signaled; a refusal never zeroes a port; JSON shape `{ok, results:[{name,host,outcome,port?,reason?}]}`. Target argument of `stop` becomes optional (`[target]`), required unless `--all`.

### Plan

- [ ] Make stop target optional; add `--all` to start and stop with argument-conflict validation
- [ ] Extract per-entry stop/start bodies into local helpers reused by single and --all paths
- [ ] Update package.json restart-daemon
- [ ] Update spur-cli projects reference; run parity check
- [ ] E2E tests under apps/cli/tests/commands with a temp SPUR_PROJECTS_FILE

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
