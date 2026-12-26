---
schema_version: 1
name: "Correct history analytics: failure reasons, cache-waste context and phase support"
status: done
template: standard
created_at: 2026-12-26T03:52:25.423Z
updated_at: "2026-12-26T08:20:46.126Z"

done_forced: "false"
done_reason: unforced close
feature_id: E5
ac_altitude: task-local
---

## 1725. Correct history analytics: failure reasons, cache-waste context and phase support

### Background

Captured from the creation title: "Correct history analytics: failure reasons, cache-waste context and phase support".

### Requirements

- [x] R1. Each failed run in an engineering failure cluster carries its recorded `failureReason`, redacted and bounded. Cluster keys and grouping do not change.
- [x] R2. Each cache-waste step shows the previous model and the time gap since the previous reply, or null when the session ID is the shared `session` value.
- [x] R3. Phase support is `unsupported` when no valid or invalid phase was extracted.

### Acceptance Criteria

- [x] AC1 — A failed run in a cluster carries its recorded reason, redacted and at most 300 characters, and cluster keys and counts stay the same (req: R1)
- [x] AC2 — A cache-waste step shows the previous model and time gap, and shows neither for the shared `session` ID (req: R2)
- [x] AC3 — A session whose todo calls yield no valid or invalid phase reports `unsupported` (req: R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- **The reason goes on the failed-run reference, not into the cluster key**, so grouping and history comparisons do not change.
- **Previous step means the session's last earlier assistant message with a different request ID.** Rows of one reply are not their own predecessor.
- **No previous step for shared IDs** (`session`, `unknown`, empty): those rows come from unrelated files. Task 1726 fixes the IDs.
- **Invalid phases still count as supported**: data existed and was rejected, which differs from no data.

### Plan

1. Failing DAO/analytics tests for each requirement.
2. Extend the existing queries and renderers.
3. Rebuild one real daily artifact and check the new fields.

### Solution

| File | What / why |
| --- | --- |
| `packages/domain/src/analytics/failure-clusters.ts:191` | Reads `failureReason` from the run metadata, redacts it and cuts it to 300 characters (R1). |
| `packages/domain/src/analytics/forensic-query.ts:1235` | Adds the previous model and gap to the cache-waste query (R2). |
| `packages/domain/src/analytics/artifact.ts:158` | New optional fields on the step row (R2). |
| `packages/domain/src/analytics/render-forensics.ts:383` | Shows both columns in the report (R2). |
| `packages/domain/src/analytics/derived.ts:326` | Phase support depends on whether any phase was extracted (R3). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/domain/src/analytics/failure-clusters.ts:191, packages/domain/tests/analytics/failure-clusters.test.ts:233 |
| R2 | MET | packages/domain/src/analytics/forensic-query.ts:1235, packages/domain/tests/analytics/forensic-query.test.ts:978 |
| R3 | MET | packages/domain/src/analytics/derived.ts:326, packages/domain/tests/analytics/derived.test.ts:422 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Improvement review finding `workflow:task-pipeline:pipeline:79e0921472`, target `config/workflows/task-pipeline.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `performance:cache-waste:same-model-zero-cache-steps`, target `packages/app/src/services/history-service.ts` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `performance:cache-waste:same-model-zero-cache-steps`, target `packages/app/src/services/history-service.ts` (review `ir-9d7fa826db4d55c41c1a503a1`)
- Improvement review finding `telemetry:derived-phases:supported-without-task-list-calls`, target `packages/domain/src/analytics/forensic-query.ts` (review `ir-9d7fa826db4d55c41c1a503a1`)

### History

- 2026-12-26T04:54:52.881Z backlog → todo (system)
- 2026-12-26T04:54:53.727Z todo → wip (system)
- 2026-12-26T04:54:59.588Z wip → testing (system)
- 2026-12-26T05:30:19.134Z testing → done (system)

