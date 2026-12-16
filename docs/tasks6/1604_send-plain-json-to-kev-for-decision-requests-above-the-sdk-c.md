---
schema_version: 1
name: Send plain JSON to Kev for decision requests above the SDK compression threshold
status: done
template: issue
created_at: 2026-12-16T06:30:52.750Z
updated_at: "2026-12-16T06:33:27.612Z"

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1604. Send plain JSON to Kev for decision requests above the SDK compression threshold

### Background

Task 1579's gate fell back to fix after Kev returned HTTP 400. The same SDK request to the local Kev server returns HTTP 400 with Content-Encoding zstd and HTTP 200 with compression disabled. The SDK compresses JSON requests of at least 1 KiB, so the smaller liveness probe still passes.

### Requirements

- [x] R1. The Kev provider sends plain JSON even when a decision body exceeds 1 KiB, while hosted TypeSafe retains SDK defaults and the configured fallback remains available.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Large Kev request reaches model and an outage still falls back (req: R1)
  Given a local Kev endpoint that accepts JSON and rejects encoded request bodies
  When Spur sends a decision with more than 1 KiB of gate evidence
  Then the endpoint receives the intact instructions and Spur serves its model response
  And when Kev is unavailable Spur serves the declared fallback
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

### Design

<!-- Fix approach and tradeoffs. Keep this short unless the issue changes architecture. -->

### Plan

Reproduce the HTTP 400 with the shipped failure-class decision; patch the Kev provider to disable SDK compression; verify the real decision path.

### Root Cause

The Kev provider used the TypeSafe SDK's default request compression. The SDK uses zstd when the serialized request reaches 1 KiB, and Kev's local HTTP endpoint expects plain JSON.

### Solution

The pinned decision dependency patch passes compression: false only for Kev through the shared TypeSafe provider. The local HTTP regression fixture rejects encoded requests and checks the long gate evidence arrives intact.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `patches/@gobing-ai%2Fts-ai-decision@0.9.5.patch:9` disables compression for Kev. The shared provider forwards the optional setting at line 31, so callers that omit it retain the SDK default. `packages/app/tests/decision/decision-service.test.ts:661` verifies the large request and outage fallback. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Large Kev request reaches model and an outage still falls back | MET | test | `packages/app/tests/decision/decision-service.test.ts:661` reproduced HTTP 400 before the patch and passed after it. All 35 decision-service tests passed. The rebuilt linked CLI received a response from live Kev, then served the configured fallback due to low confidence. See `.spur/run/1604-kev-live.json:5`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to failing logs, related issues, tasks, docs, or external references. -->

### History

- 2026-12-16T06:32:34.155Z todo → wip (system)
- 2026-12-16T06:33:01.815Z wip → testing (system)
- 2026-12-16T06:33:27.329Z testing → done (system)

