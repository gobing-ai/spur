---
schema_version: 1
name: projects clean sweeps fingerprint-matched orphans of every supervised kind
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.932Z
updated_at: "2026-12-03T00:34:52.110Z"
feature_id: K46
priority: P2
tags:
  - app
  - cli
  - process
  - k46

dependencies: ["1519", "1520"]
---

## 1521. projects clean sweeps fingerprint-matched orphans of every supervised kind

### Background

Implements: R4 — projects clean finds zero orphans after kill -9 of each process kind

projects clean today terminates only listeners on ports of removed projects (packages/app/src/services/project-registry.ts:98-113; apps/cli/src/commands/projects.ts:127-208). With the ledger from tasks 1 and 2, it can find every orphaned project server and member.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

### Requirements

- [ ] R1. projects clean reads every registered project ledger and terminates entries whose own fingerprint is live and owner fingerprint is dead, using the SIGTERM then SIGKILL ladder of supervisor-service.ts:333-351.
- [ ] R2. Terminated entries are reported in the existing terminatedProcesses output and removed from the ledger.
- [ ] R3. A fingerprint mismatch (pid reused) is never signalled.
- [ ] R4. --no-terminate-processes still reports orphans without signalling.
- [ ] R5. A kill -9 fixture per kind (project server, member) proves zero survivors; the K3/K4 E2E lanes stay green.

### Acceptance Criteria

- [ ] AC1 — projects clean finds zero orphans after kill -9 of each process kind

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: extend the existing clean path with a ledger sweep. Rejected: a separate projects sweep verb (new public surface). Invariant: the port-based removal sweep keeps working for entries with no ledger.

### Plan

1. Failure cases first: pid reuse, owner alive, ledger of an unregistered project, permission denied on signal.
2. Add the ledger sweep to clean.
3. Fixture: spawn child under a throwaway owner, SIGKILL owner, run clean.
4. (cd packages/app && bun test tests/services/project-registry.test.ts); (cd apps/cli && bun test tests/commands/projects.test.ts); bun run test:heavy for the kill -9 fixture.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
