---
schema_version: 1
name: Register project servers and fleet members through the supervisor and list the gateway read-only
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.931Z
updated_at: "2026-12-03T00:34:51.420Z"
feature_id: K46
priority: P2
tags:
  - app
  - process
  - k46

dependencies: ["1519"]
---

## 1520. Register project servers and fleet members through the supervisor and list the gateway read-only

### Background

Implements: R5 — The gateway is inspected through the supervisor but stays owned by launchd

Project servers are spawned by startRegisteredProject (packages/app/src/services/project-start.ts:376) through nohup with lsof/health identity (project-process.ts:27, project-stop.ts:93); fleet members through SupervisorService.start (supervisor-service.ts:194, built at apps/server/src/context.ts:770). The gateway is owned by launchd (gateway-daemon.ts:209, status at :283). This task routes the first two through the ledger from task 1 and lists the third read-only.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

### Requirements

- [ ] R1. startRegisteredProject records a project-server ledger entry in the target project after the serve is verified listening.
- [ ] R2. Fleet member spawns record member entries through the same ledger.
- [ ] R3. The supervisor listing includes the gateway from gatewayDaemonStatus with pid and state; it never bootstraps, boots out or respawns it.
- [ ] R4. LaunchAgent label, plist path (gatewayPlistPath) and log paths (gatewayLogPaths) are byte-unchanged.

### Acceptance Criteria

- [ ] AC1 — The gateway is inspected through the supervisor but stays owned by launchd

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: bookkeeping-only registration at the two existing spawn sites; gateway attached read-only. Rejected: moving project-server spawn into SupervisorService (would change detached lifetime semantics in §9). Invariant: K3/K4 E2E behaviour unchanged.

### Plan

1. Failure cases first: serve fails to bind (no entry written), launchctl absent (gateway row omitted, not an error), entry written for wrong project root.
2. Wire project-start.
3. Wire member spawn.
4. Add the gateway row to the listing.
5. (cd packages/app && bun test tests/services/project-start.test.ts tests/services/supervisor-service.test.ts).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
