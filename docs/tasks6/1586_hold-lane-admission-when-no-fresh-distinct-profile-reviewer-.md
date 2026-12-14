---
schema_version: 1
name: Hold lane admission when no fresh distinct-profile reviewer is eligible
status: todo
template: feature-impl
created_at: 2026-12-14T06:45:40.747Z
updated_at: "2026-12-14T06:59:03.052Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 3

---

## 1586. Hold lane admission when no fresh distinct-profile reviewer is eligible

### Background

Readiness follow-up; capability preflight already shipped (G761 task 1575), so scope is reviewer eligibility only. docs/design/spur-op-dispatch.md §4.6.

**Refine corrections (2026-12-13)**

- "Existing reviewer eligibility predicate" is inline, not exported: `resolveMembers` (packages/app/src/workflow/fleet-dispatch.ts:284) filters `FRESH_SESSION_ROLES` (:176, `['reviewer']`) through `hasReusableSession` (:256) and returns an `ADR-121` unavailable reason (:308–316). It is only reached at stage dispatch, after GTD has already claimed a slot and lane.
- GTD admission is strategy-runtime.ts:320–342 (member pick, `executor-unavailable` hold); hold reasons are the union at :75–76.
- Distinct profile = the reviewer member's `executor` differs from the chosen coder member's `executor` (the readiness report's "fresh reviewer with a distinct profile").

### Requirements

- [ ] R1. Extract `freshReviewerAvailable(members, coder): {ok: true} | {ok: false; reason: string}` in fleet-dispatch.ts, reusing `FRESH_SESSION_ROLES` + `hasReusableSession`; `resolveMembers` keeps its behavior by calling the shared candidate filter.
- [ ] R2. GTD admission (strategy-runtime.ts, after member pick and executor check, before `slots.claim`/lane open) holds a P0/P1 task with new hold reason `reviewer-unavailable` when no enabled member with role `reviewer` is fresh and has an `executor` different from the chosen coder's; the hold detail names the candidates and why each failed. The picked coder is returned to the idle pool.
- [ ] R3. P2/P3 tasks and fleets without lanes keep current admission (no new hold).

### Acceptance Criteria

- [ ] AC1 — A write lane is not claimed when no eligible fresh reviewer exists (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:34.725Z

- Q: Which tasks are gated? A: P0/P1 only, matching the report's write-pilot scope; lower priorities keep today's admission.
- Q: "Distinct profile" definition? A: Reviewer member `executor` ≠ coder member `executor`.

### Design

**WHAT.** Lift the inline ADR-121 reviewer filter into one exported predicate and call it at GTD admission.

**WHY.** Fail before claiming a lane instead of after a coder has burned a turn; one predicate keeps stage dispatch and GTD consistent.

**Frozen names.** `freshReviewerAvailable` (fleet-dispatch.ts); hold reason `'reviewer-unavailable'` added to the union at strategy-runtime.ts:75.

**Anti-patterns.** Do not duplicate 1575's capability preflight; do not relax ADR-121 at stage dispatch; do not hold P2/P3.

**Files.** `packages/app/src/workflow/fleet-dispatch.ts` (:256–316); `packages/app/src/services/strategy-runtime.ts` (:75, :320–342). Satellite: spur-op-dispatch.md §4.6, GTD hold table in its owning design doc.

**Handoffs.** Independent.

### Plan

1. Failing tests first: GTD tick, P1 task, coder idle, only reviewer has `session.mode: resume` → hold `reviewer-unavailable`, no slot claimed, no lane; reviewer fresh but same executor as coder → hold; fresh + distinct → dispatched; P3 task with no reviewer → dispatched (unchanged); stage dispatch ADR-121 message unchanged.
2. Extract predicate; refactor `resolveMembers` to use it.
3. Add hold reason + admission check; return coder to idle.
4. Docs; `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:59:03.052Z backlog → todo (system)

