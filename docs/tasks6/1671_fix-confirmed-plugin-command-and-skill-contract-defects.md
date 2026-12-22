---
schema_version: 1
name: Fix confirmed plugin command and skill contract defects
status: backlog
template: standard
created_at: 2026-12-22T08:10:59.103Z
updated_at: "2026-12-22T08:10:59.127Z"
feature_id: I34

---

## 1671. Fix confirmed plugin command and skill contract defects

### Background

Captured from the creation title: "Fix confirmed plugin command and skill contract defects".

### Requirements

Fix the confirmed defects from the sp surface review: prevent gitmsg secret evidence from exposing matched values, make issue-finding resolve an installed Spur CLI and use the supported history analyze selector, make spur-init skip documentation customization when minimal scaffolding was requested, resolve next-feature's sibling reference through the installed plugin root, align dev-pr-review agent semantics with the shared executor contract, and make gate/testing guidance prefer project-configured SDLC actions. Preserve existing command names and public CLI surfaces. Acceptance criteria: live CLI flags are used; downstream projects without the Spur checkout can run diagnostics; minimal init does not invoke unavailable docs customization; agent wording matches flag glossary; configurable action bindings remain authoritative; focused regression checks pass.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inspect each confirmed caller and its owning backend. Apply the smallest source or plugin guidance correction. Add focused contract assertions for changed behavior. Run focused plugin tests, command validation, runtime-requires parity, and relevant TypeScript checks. Record evidence and review the diff for scope.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
