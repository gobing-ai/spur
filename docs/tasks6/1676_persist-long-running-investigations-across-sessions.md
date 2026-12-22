---
schema_version: 1
name: Persist long-running investigations across sessions
status: backlog
template: standard
created_at: 2026-12-22T08:12:06.077Z
updated_at: "2026-12-22T08:12:06.097Z"
feature_id: I34

---

## 1676. Persist long-running investigations across sessions

### Background

Captured from the creation title: "Persist long-running investigations across sessions".

### Requirements

Extend existing handoff, indexed-context and workflow run artifacts so reverse engineering, conflict audits and Wayfinder investigations can resume with frozen scope, evidence identity, open questions and next actions. Do not add a second state machine. Acceptance criteria: a resumed investigation does not rediscover completed scope, stale source revisions are visible, and incomplete evidence remains unverified.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

Read current handoff and context contracts. Identify one shared durable artifact shape already used by job continuation. Route investigative skills to it with minimal prose changes and add a resume contract fixture. Run handoff, context and plugin tests.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
