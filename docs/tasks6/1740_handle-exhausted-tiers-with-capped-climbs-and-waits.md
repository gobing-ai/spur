---
schema_version: 1
name: Handle exhausted tiers with capped climbs and waits
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-28T22:26:31.800Z"
feature_id: B22
priority: P2
tags:
  - routing
  - quota
  - migration
estimate_hours: 10

dependencies: ["1734", "1736", "1737", "1738", "1739"]
---

## 1740. Handle exhausted tiers with capped climbs and waits

### Background

When a tier is out of quota, the resolver silently moves to a more expensive one, or fails. Climbs must be deliberate, recorded and limited, and design and verification must never drop.

Implements:
- R15 — design and verification never downgrade on quota
- R16 — important coding climbs automatically on quota
- R17 — lower-priority coding waits only for a near reset
- R18 — climbs are recorded and capped

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E10 D1 L4 C1 R2 = 18; forced by risk. Kept whole above 8 hours because climb, wait and cap are one decision table read together.

**Refine corrections (2026-12-28)**

- Usage already exposes resetsAt (agent-usage-producer.ts:114). Escalation emission is fire-and-forget (agent-run-executor.ts:1120) and job-await.ts:125 polls external jobs. Neither alone enforces durable quota accounting or stage replay. Require durable recording and explicit stage re-entry.

### Requirements

- [ ] R1. Store an optional `resets_at` with quota disables, from the usage producer through the pending update to the config; treat a missing value as unknown.
- [ ] R2. For quota.climb priorities (default P0 and P1) coding and repair, climb automatically while the batch cap has room.
- [ ] R3. For other priorities (default P2, P3 or unprioritised) in coding and repair, wait when the reset is within `quota.max_wait_minutes`; otherwise climb within the cap.
- [ ] R4. For design and verification, use a higher tier when one is available; otherwise wait or ask, and never dispatch below the floor.
- [ ] R5. Record every quota climb before dispatch with its task, stage, batch, tiers and reason; count the cap from those records, default 3 per batch.
- [ ] R6. Resume a waiting run automatically when a queue consumer is running; otherwise print the exact `spur workflow continue` command. Resolve again on resume.

### Acceptance Criteria

- [ ] AC1 — design and verification never downgrade on quota (req: R4)
- [ ] AC2 — important coding climbs automatically on quota (req: R2)
- [ ] AC3 — lower-priority coding waits only for a near reset (req: R1; R3; R6)
- [ ] AC4 — climbs are recorded and capped (req: R2; R5)

Focused checks: `agent-quota-updates.test.ts`, `agent-run-executor.test.ts`, `packages/config/tests/executor-availability.test.ts`, the migration suite and a workflow wait/resume check. Cover a reset at exactly the limit, a past reset and a used cap.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.6): pure `decideQuota(policy, input)` in `stage-routing.ts`, called at quota exhaustion, including when no higher tier exists, so both the silent floor climb and the ladder pass through it. Climbs extend `agent.invoke.escalated` with optional `wbs`, `stage`, `batchId` and `reason`. Waiting uses the delayed queue behind `job.await`.

Reason: one decision point covers both climb paths, and events already persist.

Rejected: a climb table (duplicates events); sleeping in the process (holds the run open).

Invariants: same-tier executors on other accounts are tried first; a tier with no configured executor records `no-executor-at-tier` and does not use the cap; events without the new fields still parse; the migration only adds a column and uses the next number.

`batchId` is a run variable passed by the batch driver; without it, the run is its own batch. Known limit: counting from events assumes one writer per batch.

Recheck 1734 account exclusions, 1736 floors, 1737 design, 1738 reviewer eligibility and 1739 quality reasons. Pass exhaustedWindow.resetsAt through agent-quota-events, agent-quota-updates, pending DAO and availability config. Clear it on recovery. Apply §3.6 before initial election, pin replacement and ladder dispatch only for confirmed quota exhaustion. Use the earliest valid future eligible reset with 0 < delta <= max_wait_minutes. quota.climb selects immediate coding priorities. Every quota climb consumes one slot, including design and verify. At cap or with no higher candidate wait for a near reset, otherwise ask. Exclude configuration gaps, quality climbs and non-quota failures. Serialize decisions per batch under the single-writer contract. Await durable event insertion before spawn, deduplicate by run, stage and attempt on replay and fail closed on persistence error. Reuse delayed delivery with a quota wake keyed by run and paused attempt. Resume the same dispatch with refreshed availability, ignoring stale wakes. Preserve manual continuation. Expose records to 1741.

### Plan

1. Use agent-run-executor.test.ts to assert cold and retry decisions, failed persistence, replay and cross-run cap counts. Exercise scheduled and manual resume in apps/cli/tests/commands/workflow/continue-job-await.test.ts with a fake clock and duplicate wake. Round-trip reset and recovery through agent-quota-updates.test.ts and executor-availability.test.ts, including old rows.
2. List the decision table and write it as failing `decideQuota` cases, with a fixed clock.
3. Add `resets_at` through the producer, update DAO, migration and config schema.
4. Connect the decision to both climb paths, then add event fields and cap counting.
5. Add wait, resume and the printed command.
6. Pass `batchId` from the batch-run guidance.
7. Update the availability and event docs, then run the focused suites and `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
