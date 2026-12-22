---
schema_version: 1
name: Make testing guidance portable across Rust, Java, and unknown stacks
status: backlog
template: standard
created_at: 2026-12-22T08:26:06.372Z
updated_at: "2026-12-22T08:26:06.422Z"
feature_id: I34

---

## 1680. Make testing guidance portable across Rust, Java, and unknown stacks

### Background

Captured from the creation title: "Make testing guidance portable across Rust, Java, and unknown stacks".

### Requirements

- [ ] R1. Rust and Java projects have project-native test and coverage discovery guidance with no assumed Spur-specific paths.\n- [ ] R2. Unknown stacks use repository evidence and installed tooling before proposing a new adapter.\n- [ ] R3. Portable guidance preserves the existing bounded fallback and does not add dependencies.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Inspect code-testing and its stack-specific references plus existing portability contracts.\nAdd Rust and Java project-native discovery recipes and an evidence-first unknown-stack fallback.\nAdd contract tests for portable routing and run the focused plugin gate.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
