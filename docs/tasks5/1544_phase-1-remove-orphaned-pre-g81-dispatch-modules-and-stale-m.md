---
schema_version: 1
name: "Phase 1: Remove orphaned pre-G81 dispatch modules and stale member-busy hold"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.422Z
updated_at: "2026-12-07T00:43:07.745Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - cleanup
  - phase-1
estimate_hours: 3

---

## 1544. Phase 1: Remove orphaned pre-G81 dispatch modules and stale member-busy hold

### Background

Feature G82 Phase 1A (ADR-160). G81 removed `fleet-guest-service` and the `agent wait` verb, leaving `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/src/services/occupant-wait.ts`, their barrel exports, and the `'member-busy'` hold reason orphaned with zero production callers. Covers feature scenario R2.

**Refine corrections (2026-12-06):**
- Audited all callers of `'member-busy'` across the workspace and added `packages/app/src/services/fleet-foreground-loop.ts:18` (in addition to `packages/app/src/services/strategy-runtime.ts:79`) so no dangling hold-reason literal survives cleanup.
- Pinned exact test and barrel-export file paths (`packages/app/src/index.ts:433,829,838`, `packages/app/tests/services/attached-turn-dispatch.test.ts`, `packages/app/tests/services/occupant-wait.test.ts`).

### Requirements

- [ ] R1. Delete packages/app/src/services/attached-turn-dispatch.ts, packages/app/src/services/occupant-wait.ts, and their unit test files.
- [ ] R2. Remove all barrel exports of attached-turn-dispatch and occupant-wait from packages/app/src/index.ts.
- [ ] R3. Remove the stale 'member-busy' hold reason and any attached-occupant branches from packages/app/src/services/strategy-runtime.ts and related docs/tests.

### Acceptance Criteria

- [ ] AC1 — Orphaned pre-G81 dispatch and occupant-wait modules are removed (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Direct deletion of verified zero-caller pre-G81 modules before Phase 1B (`1545`) converges remaining callers onto `A2aTaskService`, avoiding migration of dead code.

**Exact deletion & edit surface (tree-verified 2026-12-06):**
- Delete `packages/app/src/services/attached-turn-dispatch.ts` and `packages/app/tests/services/attached-turn-dispatch.test.ts`.
- Delete `packages/app/src/services/occupant-wait.ts` and `packages/app/tests/services/occupant-wait.test.ts`.
- Remove barrel exports in `packages/app/src/index.ts` (around lines 433, 829, 838).
- Remove `'member-busy'` from `DispatchHoldReason` in `packages/app/src/services/strategy-runtime.ts:79` (and any branch producing it) and from the hold-reason list in `packages/app/src/services/fleet-foreground-loop.ts:18`.
- Update stale references in `docs/design/fleet-attached-occupants.md` and `docs/design/inter-agent-control-plane.md` (marking retired, preserving history).

**Rejected alternative:** Keeping deprecated re-export stubs — zero external consumers exist, and stubs leave dead code and tests in coverage gates.

**Invariants:** `bun run spur-check` (lint, typecheck, tests, rules) passes with zero dangling imports or broken exports.

### Plan

1. Run `rg -n "attached-turn-dispatch|occupant-wait|member-busy" packages/ apps/ plugins/` to confirm no new callers were added since 2026-12-06.
2. Delete `packages/app/src/services/attached-turn-dispatch.ts`, `packages/app/tests/services/attached-turn-dispatch.test.ts`, `packages/app/src/services/occupant-wait.ts`, and `packages/app/tests/services/occupant-wait.test.ts`.
3. Remove their re-exports from `packages/app/src/index.ts:433,829,838`.
4. Remove `'member-busy'` from `packages/app/src/services/strategy-runtime.ts:79` and `packages/app/src/services/fleet-foreground-loop.ts:18`, updating affected strategy unit tests.
5. Update retired-module notes in `docs/design/fleet-attached-occupants.md` and `docs/design/inter-agent-control-plane.md`.
6. Run `(cd packages/app && bun test)` and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
