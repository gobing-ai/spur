---
schema_version: 1
name: Preserve missing result-byte semantics
status: done
template: feature-impl
created_at: 2026-12-31T05:04:09.106Z
updated_at: "2026-12-31T05:55:22.174Z"
feature_id: I82

dependencies: ["1757"]
done_forced: "false"
done_reason: unforced close
---

## 1759. Preserve missing result-byte semantics

### Background

Captured from the creation title: "Preserve missing result-byte semantics".

### Requirements

- [x] R1. Missing result bytes remain null through query, service, artifact, and contract layers
- [x] R2. A measured zero remains distinguishable from an unavailable measurement
- [x] R3. Existing consumers and valid measured values remain compatible

### Acceptance Criteria

- [x] AC1 — Missing result bytes stay missing

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Preserve nullable SQL sums. Count measured calls alongside each sum so partial coverage remains visible in both renderers. Legacy artifacts retain their numeric values.

### Plan

- [x] Trace every resultBytes caller and update the narrowest shared representation
- [x] Add regression coverage for null, zero, and positive values
- [x] Run app, domain, and contract tests

### Solution

| File | Change |
| --- | --- |
| `packages/domain/src/analytics/forensic-query.ts:300` | Preserve nullable SQL sums. Count measured calls alongside each sum so partial coverage remains visible in both renderers. Legacy artifacts retain their numeric values. |
| `packages/app/tests/services/history-service.test.ts:428` | An in-memory SQL analysis distinguishes null, zero and partial output. Both text renderers use the same byte formatter. |

Implementation commit `8fef0673ba`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/domain/src/analytics/forensic-query.ts:300 counts non-null measurements alongside the nullable sum. |
| R2 | MET | packages/app/tests/services/history-service.test.ts:428 distinguishes null, measured zero and partial coverage. |
| R3 | MET | packages/domain/src/analytics/render-report.ts:65 supports old numeric artifacts and new coverage counts. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | Ran Bun tests in packages/app/tests/services/history-service.test.ts:428 — An in-memory SQL analysis distinguishes null, zero and partial output. Both text renderers use the same byte formatter. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: I82
- [Daily review reconciliation](../reports/2026-12-30-improvement-reconciliation.md)

### History

- 2026-12-31T05:23:51.389Z backlog → todo (system)
- 2026-12-31T05:26:57.075Z todo → wip (system)
- 2026-12-31T05:27:09.053Z wip → testing (system)
- 2026-12-31T05:27:10.625Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id N → I82 (system)

