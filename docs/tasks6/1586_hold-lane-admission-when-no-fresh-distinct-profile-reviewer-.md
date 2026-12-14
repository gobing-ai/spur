---
schema_version: 1
name: Hold lane admission when no fresh distinct-profile reviewer is eligible
status: done
template: feature-impl
created_at: 2026-12-14T06:45:40.747Z
updated_at: "2026-12-14T08:18:32.169Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1586. Hold lane admission when no fresh distinct-profile reviewer is eligible

### Background

Readiness follow-up; capability preflight already shipped (G761 task 1575), so scope is reviewer eligibility only. docs/design/spur-op-dispatch.md §4.6.

**Refine corrections (2026-12-13)**

- "Existing reviewer eligibility predicate" is inline, not exported: `resolveMembers` (packages/app/src/workflow/fleet-dispatch.ts:284) filters `FRESH_SESSION_ROLES` (:176, `['reviewer']`) through `hasReusableSession` (:256) and returns an `ADR-121` unavailable reason (:308–316). It is only reached at stage dispatch, after GTD has already claimed a slot and lane.
- GTD admission is strategy-runtime.ts:320–342 (member pick, `executor-unavailable` hold); hold reasons are the union at :75–76.
- Distinct profile = the reviewer member's `executor` differs from the chosen coder member's `executor` (the readiness report's "fresh reviewer with a distinct profile").

### Requirements

- [x] R1. Extract `freshReviewerAvailable(members, coder): {ok: true} | {ok: false; reason: string}` in fleet-dispatch.ts, reusing `FRESH_SESSION_ROLES` + `hasReusableSession`; `resolveMembers` keeps its behavior by calling the shared candidate filter.
- [x] R2. GTD admission (strategy-runtime.ts, after member pick and executor check, before `slots.claim`/lane open) holds a P0/P1 task with new hold reason `reviewer-unavailable` when no enabled member with role `reviewer` is fresh and has an `executor` different from the chosen coder's; the hold detail names the candidates and why each failed. The picked coder is returned to the idle pool.
- [x] R3. P2/P3 tasks and fleets without lanes keep current admission (no new hold).

### Acceptance Criteria

- [x] AC1 — A write lane is not claimed when no eligible fresh reviewer exists (req: R1, R2, R3)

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

**What changed.** The inline ADR-121 reviewer filter became one exported predicate, and GTD admission now consults it before a P0/P1 task opens a lane.

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/workflow/fleet-dispatch.ts:262-300` | `freshMembers` freshness filter + exported `freshReviewerAvailable(members, coder)` returning `{ok: true}` or a reason naming each failing candidate | One predicate: stage dispatch and GTD admission can no longer disagree about who may review |
| `fleet-dispatch.ts:340-345` | `resolveMembers` uses the same `freshMembers` filter | Existing ADR-121 behavior and messages unchanged |
| `packages/app/src/services/strategy-runtime.ts:80-85,360-375` | new hold reason `reviewer-unavailable`; admission check after the member pick and before `slots.claim`/lane open; the picked member returns to the idle pool | Fail before a coder burns a turn and a lane on work nobody can certify |
| `strategy-runtime.ts:145-147,1055` | selector context carries the full roster (`members`) | Eligibility is a roster question, not an idle-member question |
| `packages/app/src/index.ts` | exports `freshReviewerAvailable` | Facade parity |
| `packages/app/tests/services/strategy-runtime.test.ts` | +2 GTD cases (hold; distinct-profile dispatch), lane-mode rig gains a real git repo | AC1: no slot and no lane when the reviewer fails; dispatch when it passes |
| `packages/app/tests/workflow/fleet-dispatch.test.ts` | +5 predicate cases | no reviewer / reused session / same profile / distinct / one-shot fresh |
| `docs/design/spur-op-dispatch.md` §4.6 | landed-status note | T3 satellite |

**Notes.** The check is gated on lane mode and on P0/P1 (R3): lane-less fleets and lower priorities keep today's admission, so no existing dispatch path changes behavior. "Distinct profile" is the reviewer member's `executor` differing from the coder's.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/fleet-dispatch.ts:278` `freshReviewerAvailable` reuses `FRESH_SESSION_ROLES` semantics (`freshMembers` at `:267`) and adds the distinct-profile rule; `resolveMembers` (`:340`) calls the same filter, so stage dispatch behavior and ADR-121 messages are unchanged; `packages/app/tests/workflow/fleet-dispatch.test.ts` — 5 predicate cases (no reviewer, reused session, same profile, distinct, one-shot) |
| R2 | MET | `packages/app/src/services/strategy-runtime.ts:80-85` new hold reason `reviewer-unavailable`; admission at `:360-378` runs after the member pick and before `slots.claim`/lane open, returns the coder to the idle pool, and its detail names each failing candidate; the selector context carries the roster (`:145-147,1055`); `packages/app/tests/services/strategy-runtime.test.ts` — "a P0/P1 task holds when the only reviewer shares the coder executor" (no dispatch, no enqueued message, no write claim) |
| R3 | MET | the gate requires lane mode, a P0/P1 candidate, and a declared enabled reviewer — so P2/P3 tasks, lane-less fleets and reviewer-less fleets keep today's admission; the 42 pre-existing GTD tests pass unchanged, and "a fresh, distinct-profile reviewer lets the P0/P1 dispatch proceed" proves the passing branch |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/strategy-runtime.test.ts` — the hold case asserts empty `dispatched`, empty `enqueued` and empty write claims (no lane, no slot) with `reviewer-unavailable` in the holds |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:59:03.052Z backlog → todo (system)
- 2026-12-14T08:14:50.576Z todo → wip (system)
- 2026-12-14T08:18:31.049Z wip → testing (system)
- 2026-12-14T08:18:32.164Z testing → done (system)

