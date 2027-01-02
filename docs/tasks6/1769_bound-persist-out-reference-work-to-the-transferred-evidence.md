---
schema_version: 1
name: Bound persist-out reference work to the transferred evidence and replay set
status: done
template: issue
created_at: 2027-01-02T08:54:22.929Z
updated_at: "2027-01-02T17:34:26.431Z"

done_forced: "false"
done_reason: unforced close
feature_id: E71
---

## 1769. Bound persist-out reference work to the transferred evidence and replay set

### Background

A single hosted Knowledge Kit run reportedly took more than 55 seconds and reached 2.6 GB of resident memory during persist-out into an 8.7 GiB target. Investigate the target-side reference redirect with synthetic data only. No live target scan, production migration, host installation or evidence deletion is authorized.

### Requirements

- [x] R1. Given one copied run and a large target, redirect transferred and replayed run references without materializing unrelated action results or rewriting unrelated history checkpoints. Empty move sets must perform no reference work.
- [x] R2. Preserve live-consumer refusal, transactional rollback, path-only rewrites, idempotent replay and full migration history progress.

### Acceptance Criteria

- [x] AC1 — When persisting a small transfer twice, the target adapter never returns unrelated terminal action payloads, and previously imported unrelated checkpoints are not rewritten. Empty moves perform no storage work. (req: R1)
- [x] AC2 — When a reference belongs to live work, refuse without partial updates. Copied references and replayed owner records resolve correctly, and full migration retains source identity and checkpoint progress. (req: R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use existing run identity columns and indexed child lookups for the transfer path. Preserve eligibility of existing IDs during recovery. Keep live consumers protected outside the transfer set. Retain the project-wide migration path. Validate actual row traffic with a bounded in-memory database rather than relying on timing thresholds.

### Plan

1. [x] Reproduce excess reads against an isolated target and count payloads crossing the adapter.
2. [x] Scope the transfer by copied and replayed identities. Retain ownership checks and the full migration path.
3. [x] Verify small and large synthetic transfers, evidence consistency and the required task gate.

### Root Cause

packages/domain/src/dao/run-storage-reference-dao.ts:59–90 previously loaded all closed-run JSON payloads, then normalized all importer history and rebuilt every checkpoint even when the export moved no imported files. The caller had already identified the copied runs.

### Solution

packages/app/src/services/worktree-persist.ts:423,487 passes new and replayed owner IDs. packages/domain/src/dao/run-storage-reference-dao.ts:19–104 skips empty input, binds owner IDs for indexed reads, retains live guards, and reserves full importer normalization for global migration. The transfer path at packages/domain/src/dao/run-storage-reference-dao.ts:104 redirects only matching imported sessions and merges checkpoint collisions by highest line. The regression test rejects deletion of unrelated checkpoints during transfer and replay. packages/domain/tests/dao/run-storage-reference-dao.test.ts:10,52 and packages/app/tests/services/persist-worktree-runs.test.ts:80 cover transfer isolation, replay and history progress. docs/design/disposable-run-storage.md §4 records scope.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/worktree-persist.ts:487, packages/domain/src/dao/run-storage-reference-dao.ts:19, packages/domain/src/dao/run-storage-reference-dao.ts:104, packages/domain/tests/dao/run-storage-reference-dao.test.ts:10, packages/domain/tests/dao/run-storage-reference-dao.test.ts:52 |
| R2 | MET | packages/domain/src/dao/run-storage-reference-dao.ts:81, packages/domain/tests/dao/run-storage-reference-dao.test.ts:135, packages/app/tests/services/persist-worktree-runs.test.ts:80 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Regression first: no-op returned 104 rows, and transfer hit an unrelated SQLite checkpoint delete trigger. After the fix, 16 DAO tests (69 assertions) and 93 service tests (379 assertions) passed. An in-memory fixture with 3,000 unrelated 8 KiB action payloads and 500 unrelated checkpoints reduced queryAll rows from 3,502 to 1, result bytes from 24,582,052 to 50 and SQLite writes from 1,001 to 1. EXPLAIN QUERY PLAN used idx_action_runs_run_id and the runs primary key. Synthetic data only. Focused coverage N/A.

The full task gate passed 16,389 tests across 1,172 files, 82,297 assertions and both post-check rules on tree 142861bea247ef11b8a20277f8cff42c481f7fce. DAO function and line coverage were 100%. The service reached 96.43% function and 93.35% line coverage. The host completed local verification under the autonomous repair request. The installed release and live databases were untouched.

The follow-up regression at packages/domain/tests/dao/run-storage-reference-dao.test.ts:52 reproduced deletion of an unrelated checkpoint when the transferred session already had an import checkpoint. After the fix, transfer and replay preserved the unrelated row, the higher imported line and the ledger hash. The full gate passed 16,395 tests on dab1f3e9b193df72b53b87414fecc25707f27381.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2027-01-02T08:58:01.886Z todo → wip (system)
- 2027-01-02T09:03:24.999Z wip → testing (system)
- 2027-01-02T09:03:26.261Z testing → done (system)
