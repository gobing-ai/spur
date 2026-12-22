---
schema_version: 1
name: Consolidate history diagnostics around scoped typed artifacts
status: backlog
template: standard
created_at: 2026-12-22T08:12:05.567Z
updated_at: "2026-12-22T08:12:05.586Z"
feature_id: I34

---

## 1675. Consolidate history diagnostics around scoped typed artifacts

### Background

Captured from the creation title: "Consolidate history diagnostics around scoped typed artifacts".

### Requirements

Make issue-finding, history-anatomy, daily-summary and session-review use the live history import/analyze/report contracts consistently. Preserve source provenance, narrow artifact selection, and explicit fallback behavior. Acceptance criteria: supported CLI flags are used, downstream projects can resolve an installed binary, reports identify their source artifact, and broad raw parsing is never used when typed data is available.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inventory history skill invocations and live CLI help. Align stale recipes with the history facade. Add focused contract assertions for source, selector and artifact provenance. Run history and plugin tests.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
