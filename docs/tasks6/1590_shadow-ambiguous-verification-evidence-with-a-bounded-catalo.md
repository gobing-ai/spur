---
schema_version: 1
name: Shadow ambiguous verification evidence with a bounded catalog decision
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.693Z
updated_at: "2026-12-14T06:59:21.547Z"
feature_id: L
priority: P2
estimate_hours: 5

dependencies: ["1589"]
---

## 1590. Shadow ambiguous verification evidence with a bounded catalog decision

### Background

Implements R3 — Ambiguous evidence receives a bounded decision without completion authority; R4 — Pipeline-local catalog policy respects project overrides.

### Requirements

- [ ] R1. Add a pipeline-local DecisionService choice for ambiguous evidence with supports, contradicts and insufficient outcomes. Record the invocation and keep certification independent of the shadow result.
- [ ] R2. Treat disabled or unavailable decisions and older basename overrides as insufficient for the shadow run. Document the catalog extraction trigger.

### Acceptance Criteria

- [ ] AC1 — Ambiguous evidence receives a bounded decision without completion authority (req: R1)
- [ ] AC2 — Pipeline-local catalog policy respects project overrides (req: R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:05.665Z

- Q: Where does the policy live? A: Keep it in task-pipeline.yaml while pipeline-local. Extract it when another verifier uses it or several verification decisions warrant independent evaluation.
- Q: What happens when the maker or catalog entry is unavailable? A: The shadow result is insufficient and certification follows its existing path.

### Design

Use the existing catalog action in packages/app/src/workflow/actions/decide.ts:390 and the shared DecisionService. Put the new choice beside failure-class in config/decisions/task-pipeline.yaml:18. Pass only bounded evidence for the criterion; bypass the call for exact checks and preserve completion authority. A missing decision in an old override degrades the optional call. Move to task-verification.yaml once a second consumer or multiple independently evaluated verification decisions justify it.

### Plan

1. Write an E2E proof using a controlled maker for all three choices, disabled and fallback modes, and an older project override.
2. Wire the optional shadow stage after workflow-edit authorization and capture decision outcome and provenance without modifying certification.
3. Document the basename replacement behavior and extraction trigger.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
