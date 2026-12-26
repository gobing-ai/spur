---
schema_version: 1
name: Make failed scheduled jobs visible and catch bad agent models early
status: done
template: standard
created_at: 2026-12-26T03:52:25.023Z
updated_at: "2026-12-26T08:20:43.381Z"

done_forced: "false"
done_reason: unforced close
feature_id: A22
ac_altitude: task-local
---

## 1724. Make failed scheduled jobs visible and catch bad agent models early

### Background

Captured from the creation title: "Make failed scheduled jobs visible and catch bad agent models early".

### Requirements

- [x] R1. For `agy`, `spur agent doctor` reports the configured model as unusable, naming it, when `agy models` does not list it. An unavailable catalog is reported as unknown, not as a failure.
- [x] R2. A deterministic executor-failure rule recognizes an "invalid model selection" error as an executor setup error, not a task defect.
- [x] R3. `spur self status` lists scheduled jobs whose latest run failed, with the time and the actual error instead of import progress lines. No new noun or verb is added.

### Acceptance Criteria

- [x] AC1 — When `agy models` does not list the configured model, doctor marks that executor unusable and names the model; an unreadable catalog leaves it usable with model status `unknown` (req: R1)
- [x] AC2 — An "invalid model selection" error is classified as an executor failure, not a task defect, and similar wording in ordinary output is not (req: R2)
- [x] AC3 — `spur self status` lists each configured scheduled job whose latest finished run failed, with its time and redacted cause; the cause leads even behind import progress (req: R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- **Check the catalog in doctor, not at dispatch.** `agy` starts with an unknown model and fails only later. One `agy models` read covers every executor that pins a model, and none is made when no executor does.
- **An empty or unreadable catalog is unknown.** A slow or changed `agy` must not disable a working executor.
- **R2 needs no new rule.** `INVALID_MODEL_PATTERNS` has recognized this error since commit `4d311f7c81` (2026-12-23), after the failures that prompted this task.
- **The cause is chosen when the job fails.** The stored error now starts with the workflow verdict or first error line, so every reader of the queue benefits.
- **Status reads configured jobs only**, and an unreadable queue reports none, so status itself cannot fail because of it.

### Plan

1. Failing tests for the model check, the rule and the status output.
2. Implement each at its shared owner.
3. Reproduce with the recorded 2026-12-22 and 2026-12-23 failures.

### Solution

| File | What / why |
| --- | --- |
| `packages/app/src/services/agent-doctor-ops.ts:37` | Parses `agy models` output (R1). |
| `packages/app/src/services/agent-doctor-ops.ts:56` | Marks a usable `agy` row unusable when its model is not listed, or unknown when the catalog is empty (R1). |
| `packages/app/src/services/agent-resolver.ts:863` | Role resolution in doctor skips executors already proved unusable (R1). |
| `packages/app/src/services/agent-service.ts:66` | Test seam for the catalog read (R1). |
| `packages/app/src/services/failure-classification.ts:38` | Existing rule that covers R2; unchanged. |
| `packages/app/src/services/scheduler-custom-job-service.ts:239` | `failureCause` puts the verdict or first error line ahead of the output tails (R3). |
| `packages/domain/src/db.ts:649` | Query for jobs whose newest finished run failed (R3). |
| `apps/cli/src/commands/self/status.ts:158` | Adds `failedJobs[]` to the JSON and `Failed job:` lines to the text output (R3). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/agent-doctor-ops.ts:56, packages/app/tests/services/agent-doctor-ops.test.ts:149 |
| R2 | MET | packages/app/src/services/failure-classification.ts:38, packages/app/tests/services/failure-classification.test.ts:93 |
| R3 | MET | apps/cli/src/commands/self/status.ts:158, packages/domain/src/db.ts:649, packages/app/src/services/scheduler-custom-job-service.ts:239 |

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

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-26T04:54:51.653Z backlog → todo (system)
- 2026-12-26T04:54:52.319Z todo → wip (system)
- 2026-12-26T04:54:58.301Z wip → testing (system)
- 2026-12-26T05:30:03.667Z testing → done (system)

