---
schema_version: 1
name: Close post-release GTD fleet admission and gate receipt gaps
status: done
template: standard
created_at: 2026-12-11T05:16:23.587Z
updated_at: "2026-12-11T05:44:59.691Z"

ac_altitude: task-local
ac_numbering: task-local
feature_id: G68
done_forced: "false"
done_reason: unforced close
---

## 1568. Close post-release GTD fleet admission and gate receipt gaps

### Background

Captured from the creation title: "Close post-release GTD fleet admission and gate receipt gaps".

### Requirements

- [x] R1. Resolve managed GTD admission from the actual project fleet listing and project-local configuration, preserving single-owner dispatch and failing closed when evidence is missing.
- [x] R2. Preserve the quality gate lock when a live claim is partly written and defer the holder receipt until its identity is readable.
- [x] R3. Register the task-file-policy hook test in the subprocess lane manifest so release-level verification matches the shipped test tree.

### Acceptance Criteria

```gherkin
Scenario: AC1 — GTD admission uses the live registry and local declaration (req: R1)
  Given an enabled registered fleet with a bound orchestrator and a standard writer
  When the controller checks the 0.4.61 registry and the project fleet declaration
  Then it can select managed GTD when both strategy values are gtd and a writer cap is configured

Scenario: AC2 — A live torn claim gets a complete holder receipt (req: R2)
  Given a live lock owner whose marker temporarily contains incomplete JSON
  When another process waits for that owner and the marker becomes readable
  Then it waits without reclaiming or running and logs the actual owner once before proceeding

Scenario: AC3 — The shipped task-file-policy test is classified (req: R3)
  Given the released task-file-policy test spawns a child process
  When the repo-wide test-lane contract checks the manifest
  Then the manifest includes that test and the check passes
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Keep project fleet policy in the registered root's project-only declaration. Take resolved members, live binding and persisted strategy from the registry. Keep PID fallback for liveness and dead-claim recovery, but publish the identity line only after the marker has readable metadata.

### Plan

- [ ] Reproduce both gaps against 0.4.61.
- [ ] Correct the shared delivery reference and gate locker with focused regression coverage.
- [ ] Record and verify closeout, then refresh feature receipts.

### Solution

Use the live registry row for resolved members, persisted strategy and the orchestrator binding. The project layer owns the declared strategy and writer cap. Both delivery controllers now use the same admission procedure. A readable lock marker reports the holder identity; an unreadable marker retains PID-based waiting and stale-owner recovery without consuming that identity line.

Restored the generated subprocess-lane entry for the task-file-policy hook test. The release's changes to that test added a spawn but did not update the manifest.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Installed 0.4.61 registry and project server report declared/persisted GTD, bound-online, one lane, and a write-capable standard pi executor in .spur/run/1568-fleet-admission-proof.json. The native write probe exited zero with the expected file. The shared admission contract regression, plugin installation smoke, and fleet tests passed. |
| R2 | MET | The spawned task-gate regression reproduced the anonymous holder against the original implementation. The fixed implementation passed the full lock suite, including overlapping gates, live torn claims, and dead-claim reclaim. |
| R3 | MET | The released lane check failed with one missing entry for plugins/sp/tests/hooks/task-file-policy.test.ts. The regenerated entry passes the lane check and the full repo-wide slice. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Scenario: AC1 — GTD admission uses the live registry and local declaration (req: R1) | MET | command | .spur/run/1568-fleet-admission-proof.json confirms live and declared prerequisites. plugins/sp/tests/gtd-sweep-contract.test.ts verifies both controllers share the admission contract. |
| Scenario: AC2 — A live torn claim gets a complete holder receipt (req: R2) | MET | test | plugins/sp/tests/quality-gate-lock.heavy.test.ts:297 proves the real task gate waits, preserves the live marker, emits the full identity once, and runs after release. |
| Scenario: AC3 — The shipped task-file-policy test is classified (req: R3) | MET | test | The repo-wide suite passes the existing test-lane manifest equality regression after adding the generated entry. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

The admission preflight preserves the existing dispatch-owner fence. It uses the canonical registry row, declared writer capacity, and resolved writers. The project-only filesystem write attestation follows a successful native pi probe on a disposable repository. The gate change leaves PID-based liveness and stale-claim reclaim intact. The new regression exercises the shipped task gate command in a separate process and proves that it waits through a torn live marker without misattributing the actual holder.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-11T05:18:02.437Z backlog → todo (system)
- 2026-12-11T05:18:04.035Z todo → wip (system)
- 2026-12-11T05:20:10.324Z wip → testing (system)
- 2026-12-11T05:44:59.585Z testing → done (system)

