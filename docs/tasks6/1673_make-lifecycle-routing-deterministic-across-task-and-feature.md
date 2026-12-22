---
schema_version: 1
name: Make lifecycle routing deterministic across task and feature frontiers
status: wip
template: standard
created_at: 2026-12-22T08:12:04.540Z
updated_at: "2026-12-22T08:39:11.196Z"
feature_id: I34

---

## 1673. Make lifecycle routing deterministic across task and feature frontiers

### Background

Captured from the creation title: "Make lifecycle routing deterministic across task and feature frontiers".

### Requirements

Move deterministic candidate resolution, dependency admission, frozen-set identity, and route reasons onto existing Spur task preflight and batch-plan surfaces. Keep next-router as the semantic consumer and preserve command names. Acceptance criteria: task and feature route decisions name their evidence and reason, selectors freeze before execution, dependencies and status filters use live CLI contracts, and focused route tests pass.

### Acceptance Criteria

- [ ] AC1 — A task route records the selected operation and operation-aware preflight action/reason payload before dispatch.
- [ ] AC2 — A feature route freezes the complete candidate set, applies live preflight admission, and selects deterministically by the documented frontier order.
- [ ] AC3 — Stop rows and unmet dependencies remain explicit route outcomes; no second readiness predicate or silent candidate choice is introduced.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use `spur task preflight <wbs> --operation <refine|run|verify> --json` as the command-aware
admission source for lifecycle routes. Keep the no-operation preflight form for batch TABLE-A
launch admission. For feature routes, resolve the candidate set once, preserve each candidate's
operation and preflight payload, and apply the existing stable frontier ordering. This keeps
next-router as a semantic consumer of the routing tables and avoids a second lifecycle FSM.

### Plan

Map next-router and next-feature call sites to live task preflight and batch-plan services. Remove duplicated or stale parsing where the backend already owns it. Add a focused route contract fixture. Run plugin parity tests and CLI checks.

### Solution

| File | Change |
| --- | --- |
| `plugins/sp/skills/next-router/SKILL.md:65` | Makes lifecycle admission use the existing operation-aware `spur task preflight` contract and freezes feature candidates before stable WBS selection. |
| `plugins/sp/skills/next-router/references/routing-table.md:35` | Records the preflight action, reason, and unmet-dependency payload as the route plan's sole readiness evidence. |
| `plugins/sp/tests/next-router-contract.test.ts:8` | Locks the operation-aware admission and frozen feature-frontier wording against future drift. |

No new public CLI verb or second routing FSM was introduced. The router remains the semantic
consumer of TABLE A/B; `task preflight` supplies command-aware admission, while its no-operation
form remains reserved for batch launch checks.

### Testing

- `plugins/sp`: `bun test tests/next-router-contract.test.ts` — 2 passed, 0 failed, 9 assertions.
- The focused combined plugin contract run also passed: 8 tests, 0 failed.

Coverage: N/A for this documentation/contract slice; route execution and the integrated feature
gate remain deferred to the parent integration branch.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:38:46.595Z backlog → todo (system)
- 2026-12-22T08:39:11.196Z todo → wip (system)

