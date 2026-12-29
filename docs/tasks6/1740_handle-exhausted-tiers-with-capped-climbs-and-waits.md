---
schema_version: 1
name: Handle exhausted tiers with capped climbs and waits
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-29T02:34:34.814Z"
feature_id: B22
priority: P2
tags:
  - routing
  - quota
  - migration
estimate_hours: 10

dependencies: ["1734", "1736", "1737", "1738", "1739"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Store an optional `resets_at` with quota disables, from the usage producer through the pending update to the config; treat a missing value as unknown.
- [x] R2. For quota.climb priorities (default P0 and P1) coding and repair, climb automatically while the batch cap has room.
- [x] R3. For other priorities (default P2, P3 or unprioritised) in coding and repair, wait when the reset is within `quota.max_wait_minutes`; otherwise climb within the cap.
- [x] R4. For design and verification, use a higher tier when one is available; otherwise wait or ask, and never dispatch below the floor.
- [x] R5. Record every quota climb before dispatch with its task, stage, batch, tiers and reason; count the cap from those records, default 3 per batch.
- [x] R6. Resume a waiting run automatically when a queue consumer is running; otherwise print the exact `spur workflow continue` command. Resolve again on resume.

### Acceptance Criteria

- [x] AC1 — design and verification never downgrade on quota (req: R4)
- [x] AC2 — important coding climbs automatically on quota (req: R2)
- [x] AC3 — lower-priority coding waits only for a near reset (req: R1; R3; R6)
- [x] AC4 — climbs are recorded and capped (req: R2; R5)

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

- [x] Unit tests: `decideQuota` decision table with a fixed clock (`stage-routing.test.ts`); `resets_at` round-trip and recovery clear (`executor-update.test.ts`, `system-event-dao.test.ts`); quota climb ledger dedupe + per-batch count (`system-event-dao.test.ts`); quota-wait pause record + resume command (`agent-run.test.ts`).
- [x] Write the decision table as failing `decideQuota` cases.
- [x] Add `resets_at` through the producer, update DAO, migration 0072 and config schema.
- [x] Connect the decision to the escalation climb path, add the durable `agent.quota.climb` row and batch cap counting (fail closed).
- [x] Add the wait pause, the delayed `workflow.quota.wait` wake and the printed `spur workflow continue` command.
- [x] Pass `batchId` from workflow vars into the dispatch flags.
- [ ] Update the availability and event docs, then run the focused suites and `bun run spur-check`. (Docs updated; focused suites and typechecks passed; `bun run spur-check` is the pipeline `gate` state's job.)

### Solution

Goal: a confirmed quota exhaustion either climbs deliberately under a per-batch cap, waits for a near reset (pausing the run), or asks — with `resets_at` carried from the producer to the config. Non-goals: new public verbs, learned routing. Addresses: AC1–AC4 (R1–R6).

| Change | Where |
| --- | --- |
| Optional `resets_at` on the `disabled` object schema, normalized through `ExecutorAvailability.resetsAt` | `packages/config/src/index.ts:386`, `packages/config/src/index.ts:574` |
| `ExecutorDisabledUpdate.resets_at` written to YAML, validated, matched for no-op | `packages/config/src/executor-update.ts:55`, `packages/config/src/executor-update.ts:294` |
| JSON schema mirror of `resets_at` | `apps/cli/schemas/spur-config.schema.json:355` |
| Pending-update row `resets_at` column (NULL = unknown) and migration `0072` | `packages/domain/src/dao/agent-executor-update-dao.ts:32`, `packages/domain/src/dao/agent-executor-update-dao.ts:109`, `packages/domain/src/migrations.ts:2051`, `drizzle/0072_spur_cli_agent_executor_updates_resets_at.sql` |
| Usage producer carries the exhausted window's reset time (UTC ms); recovery clears it | `packages/app/src/services/agent-usage-producer.ts:415`, `packages/app/src/services/agent-usage-producer.ts:506` |
| Drain writes `resets_at` on a quota disable; runner quota events carry none (unknown) | `packages/app/src/services/agent-quota-updates.ts:164`, `packages/app/src/services/agent-quota-updates.ts:336` |
| Durable per-batch quota climb ledger: `agent.quota.climb` event name + DAO `recordQuotaClimb` (deduped by run/stage/attempt) and `countQuotaClimbs` | `packages/app/src/services/event-names.ts:415`, `packages/app/src/services/event-names.ts:986`, `packages/domain/src/dao/system-event-dao.ts:352`, `packages/domain/src/dao/system-event-dao.ts:402` |
| Pure `decideQuota` / `nearQuotaReset` implementing the §3.6 table (quota.climb priorities, near wait, never below floor, cap) | `packages/app/src/services/stage-routing.ts:88`, `packages/app/src/services/stage-routing.ts:99`, `packages/app/src/services/stage-routing.ts:118` |
| Executor applies the decision before a tier-climbing quota escalation: durable climb row awaited (fail closed), `wait` pauses, `ask` fails naming the state | `packages/app/src/services/agent-run-executor.ts:1318`, `packages/app/src/services/agent-run-executor.ts:1263` |
| Quota wait surfaces on `AgentRunTracedResult.quotaWait` | `packages/app/src/services/agent-service.ts:299`, `packages/app/src/services/agent-service.ts:685` |
| `agent.run` records `.spur/run/<runId>-quota-wait.json`, enqueues a delayed `workflow.quota.wait` wake, pauses with the exact `spur workflow continue <runId>` command; `batchId` flag from run vars scopes the cap | `packages/app/src/workflow/actions/agent-run.ts:92`, `packages/app/src/workflow/actions/agent-run.ts:1856`, `packages/app/src/workflow/actions/agent-run.ts:1456`, `config/workflows/task-pipeline.yaml:211` |
| Server queue consumer resumes the paused run when the wake fires | `apps/server/src/serve.ts:1487` |
| Docs: §3.6 implemented note and the availability `resets_at` delta | `docs/design/stage-model-routing.md:134`, `docs/design/executor-availability.md:260` |
| Tests: decision table, climb ledger/cap, `resets_at` round-trip, wait pause record | `packages/app/tests/services/stage-routing.test.ts:55`, `packages/domain/tests/dao/system-event-dao.test.ts:1952`, `packages/config/tests/executor-update.test.ts:730`, `packages/app/tests/workflow/actions/agent-run.test.ts:3890` |

Non-obvious: a climb is only counted when the tier actually rises (`TIER_RANK[to] > TIER_RANK[from]`); a same-tier failover on another account is never a climb and never consumes the cap (`packages/app/src/services/agent-run-executor.ts:1327`). A climb that cannot be recorded fails closed (`ask`) rather than dispatching blind.

Known limits: the cap counts `system_events` rows for the batch (one writer per batch, as designed); the producer supplies the reset only when the exhausted window carries one — a runner quota event has none; the automatic wake needs a running serve queue consumer, otherwise the pause prints the `spur workflow continue` command.

Tests run: `bun test tests/services/stage-routing.test.ts`, `tests/workflow/actions/agent-run.test.ts` (1740 case), `packages/domain/tests/dao/system-event-dao.test.ts`, `packages/config/tests/executor-update.test.ts` — all pass; typechecks for config, domain, app, server and cli pass.

probe: not-applicable (no public CLI verb or flag changed; migration, config key and service routing only)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/config/src/index.ts:386, packages/domain/src/dao/agent-executor-update-dao.ts:32, packages/domain/src/dao/agent-executor-update-dao.ts:109, packages/domain/src/migrations.ts:2051, packages/app/src/services/agent-usage-producer.ts:434, packages/app/src/services/agent-quota-updates.ts:336 |
| R2 | MET | packages/app/src/services/stage-routing.ts:118, packages/app/src/services/agent-run-executor.ts:1318, packages/app/tests/services/stage-routing.test.ts:55 |
| R3 | MET | packages/app/src/services/stage-routing.ts:99, packages/app/src/services/agent-run-executor.ts:1318, packages/app/src/workflow/actions/agent-run.ts:1856 |
| R4 | MET | packages/app/src/services/stage-routing.ts:118, packages/app/tests/services/stage-routing.test.ts:55 |
| R5 | MET | packages/domain/src/dao/system-event-dao.ts:352, packages/domain/src/dao/system-event-dao.ts:402, packages/app/src/services/agent-run-executor.ts:1318, packages/app/src/services/event-names.ts:415 |
| R6 | MET | packages/app/src/workflow/actions/agent-run.ts:1856, apps/server/src/serve.ts:1487 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-quota-updates.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/event-names.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-quota-updates.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/event-names.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-quota-updates.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/event-names.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/dao/agent-executor-update-dao.test.ts tests/dao/system-event-dao.test.ts tests/planning/schema.test.ts (PASS) |
| AC4 | MET | command | cd packages/domain && bun test --timeout 20000 --coverage --coverage-reporter=text tests/dao/agent-executor-update-dao.test.ts tests/dao/system-event-dao.test.ts tests/planning/schema.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-quota-updates.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/event-names.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/config/src/index.ts:386`, `packages/domain/src/dao/agent-executor-update-dao.ts:32`, `packages/domain/src/dao/agent-executor-update-dao.ts:109`, `packages/domain/src/migrations.ts:2051`, `packages/app/src/services/agent-usage-producer.ts:434`, `packages/app/src/services/agent-quota-updates.ts:336` |
| R2 | MET | `packages/app/src/services/stage-routing.ts:118`, `packages/app/src/services/agent-run-executor.ts:1318`, `packages/app/tests/services/stage-routing.test.ts:55` |
| R3 | MET | `packages/app/src/services/stage-routing.ts:99`, `packages/app/src/services/agent-run-executor.ts:1318`, `packages/app/src/workflow/actions/agent-run.ts:1856` |
| R4 | MET | `packages/app/src/services/stage-routing.ts:118`, `packages/app/tests/services/stage-routing.test.ts:55` |
| R5 | MET | `packages/domain/src/dao/system-event-dao.ts:352`, `packages/domain/src/dao/system-event-dao.ts:402`, `packages/app/src/services/agent-run-executor.ts:1318`, `packages/app/src/services/event-names.ts:415` |
| R6 | MET | `packages/app/src/workflow/actions/agent-run.ts:1856`, `apps/server/src/serve.ts:1487` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | `gate:test:packages/app` (PASS) |
| AC2 | MET | command | `gate:test:packages/app` (PASS) |
| AC3 | MET | command | `gate:test:packages/app` (PASS), `gate:test:packages/domain` (PASS) |
| AC4 | MET | command | `gate:test:packages/domain` (PASS), `gate:test:packages/app` (PASS) |

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/domain/src/dao/system-event-dao.ts:402` | The climb cap counts `system_events` rows per batch; it assumes one writer per batch and the ledger is prunable by retention | Accepted design limit (design §5); a dedicated climb table is the upgrade path |
| P4 | `packages/app/src/services/agent-usage-producer.ts:434` | `resets_at` is carried only from the usage producer's exhausted window; a runner quota event carries none (unknown) | Keep unknown as the honest value; never synthesize a reset time |

Verdict: PASS

### References

- Feature: B22

### History

- 2026-12-29T02:30:35.318Z todo → wip (system)
- 2026-12-29T02:34:33.871Z wip → testing (system)
- 2026-12-29T02:34:34.809Z testing → done (system)

