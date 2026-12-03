---
schema_version: 1
name: Fingerprint identity and a persisted supervisor ledger in SupervisorService
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.922Z
updated_at: "2026-12-03T00:34:22.025Z"
feature_id: K46
priority: P2
tags:
  - app
  - process
  - k46

---

## 1519. Fingerprint identity and a persisted supervisor ledger in SupervisorService

### Background

Implements: R1 — The process matrix is recorded before consolidation; R2 — Every supervised entry carries a pid and start-time fingerprint; R3 — Supervised entries survive a serve crash

SupervisorService keeps entries only in memory (packages/app/src/services/supervisor-service.ts:139-194), so a member is forgotten when serve dies. The only PID-reuse-safe identity, ProcessFingerprint (packages/app/src/services/process-identity.ts:94), has one consumer (guest-lease-renewer.ts) that G81 task 1512 deletes; this task makes SupervisorService its consumer, so 1512 must keep process-identity.ts.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

### Requirements

- [ ] R1. Each supervised entry records pid plus startedAt from createPsProcessIdentityReader, and owner pid plus owner startedAt.
- [ ] R2. Entries persist to <project>/.spur/run/supervised.json through an atomic temp-file-plus-rename write; clean exit removes the entry.
- [ ] R3. Liveness uses sameProcess() only; a live pid with a different startedAt is reported as not this entry.
- [ ] R4. A restarted SupervisorService loads the ledger and reports entries whose owner fingerprint is dead as orphaned.
- [ ] R5. The §15 matrix in docs/design/project-switcher.md is re-checked against the tree and corrected if drifted.

### Acceptance Criteria

- [ ] AC1 — The process matrix is recorded before consolidation
- [ ] AC2 — Every supervised entry carries a pid and start-time fingerprint
- [ ] AC3 — Supervised entries survive a serve crash

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: extend SupervisorService with a small ledger reader/writer next to it, reusing process-identity.ts. Rejected: a new ProcessSupervisor module (second supervisor) and a DB table (serve may not own a DB when started by projects start). Invariant: spawn mechanics and process.* events are unchanged; the ledger is bookkeeping only.

### Plan

1. List failure cases first: pid reuse, torn ledger write, owner dead but child alive, ledger missing or corrupt (treated as empty, logged).
2. Add the ledger type and atomic write.
3. Record fingerprints in start(); remove on exit and stop().
4. Load and classify on construction.
5. (cd packages/app && bun test tests/services/supervisor-service.test.ts).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
