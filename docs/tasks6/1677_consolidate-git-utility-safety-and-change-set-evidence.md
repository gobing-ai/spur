---
schema_version: 1
name: Consolidate Git utility safety and change-set evidence
status: backlog
template: standard
created_at: 2026-12-22T08:12:06.598Z
updated_at: "2026-12-22T08:12:06.617Z"
feature_id: I34

---

## 1677. Consolidate Git utility safety and change-set evidence

### Background

Captured from the creation title: "Consolidate Git utility safety and change-set evidence".

### Requirements

Make commit-message and changelog utilities consume bounded, redacted change-set evidence and preserve partial staging, untracked-file, rename, and secret detection contracts. Reuse existing inline command surfaces unless a backend seam already exists. Acceptance criteria: detected secrets are never emitted as evidence, commit scope remains explicit, and changelog evidence anchors are validated.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inspect dev-gitmsg and dev-changelog contracts plus existing tests. Extract only shared behavior already owned by an application service if available. Add focused safety assertions and run the relevant command tests.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
