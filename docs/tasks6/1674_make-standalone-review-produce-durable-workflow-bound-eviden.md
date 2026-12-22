---
schema_version: 1
name: Make standalone review produce durable workflow-bound evidence
status: backlog
template: standard
created_at: 2026-12-22T08:12:05.057Z
updated_at: "2026-12-22T08:12:05.080Z"
feature_id: I34

---

## 1674. Make standalone review produce durable workflow-bound evidence

### Background

Captured from the creation title: "Make standalone review produce durable workflow-bound evidence".

### Requirements

Extend existing task-pipeline review evidence and verdict artifacts to standalone dev-review and PR review flows without adding a public noun. Preserve report-only and triage authorization boundaries. Acceptance criteria: standalone review records scope identity, review inputs, normalized findings, and completion state; stale evidence is rejected; triage remains bounded and verified.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inspect existing review-evidence capture, task verdict, dev-review and pr-review contracts. Reuse typed artifacts and workflow actions. Add the smallest workflow or skill changes plus contract tests. Run focused review tests and the plugin gate.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
