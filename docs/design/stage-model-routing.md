---
kind: design
title: "Stage-based model routing policy"
status: implemented
created_at: 2026-12-28
updated_at: 2026-12-30
related: [B22, B2, B6, D65]
tags: [contract, B22, agent, config]
---

# Stage-based model routing policy

## 1. Issue and scope

Implemented by feature B22 (tasks 1734–1741) and opt-in: without an `agent.routing` block nothing is
routed. [ADR-166](../00_ADR.md) records the cross-cutting choice, B22 owns the acceptance criteria, and
the trial that decides the default is feature B23.

Strong models should design and verify, cheaper models should implement, and one editable policy should
say so. Today the tier comes from the role alone, so every task gets the same coder tier whatever its
difficulty. Three gaps follow:

- A failed quality gate never raises the tier: only `resource-exhaustion`, `auth` and `timeout` are
  classified automatically (`packages/app/src/services/agent-routing-attribution.ts:10-20`).
- Quota failover excludes every executor that uses the same CLI
  (`packages/app/src/services/agent-resolver.ts:419-443`, and again near `:529-546`). One exhausted `pi`
  provider therefore removes all the others reached through `pi`.
- Task difficulty is not recorded anywhere, and nothing asks for design approval before coding.

Out of scope: an A2A mesh, a new scheduler, parallel lanes, a learned router, new `spur` nouns or verbs,
and making the policy the default before the trial is accepted.

## 2. Context and constraints

- Roles stay closed and an explicit executor pin always wins (ADR-077). No policy means no change in
  behaviour (ADR-078).
- Review runs in a fresh session, and P0/P1 review needs a distinct executor (ADR-097). This is an
  invariant, not a setting.
- `precheck` resolves each role once and pins it for the run (ADR-121,
  `packages/app/src/workflow/actions/doctor-probe.ts`).
- Availability belongs to `agent.executors[].disabled`
  ([executor availability](executor-availability.md)). The policy never stores it.
- The host session (`--agent` omitted or `inline`) does the work itself, so there is nothing to route.
  The policy applies to dispatched runs (`--agent auto`).

## 3. Solution

One `agent.routing` block feeds one pure function. The existing resolver, pins, ladder and events do
the rest.

```text
agent.routing + {stage, scope, complexity, priority, repairs}
      -> resolveStageTier -> tier floor
      -> existing resolver (cheapest eligible at or above the floor)
           usable at the floor tier ------------> dispatch
           floor tier out of quota -------------> decideQuota -> climb | wait | ask
```

### 3.1 Choosing the tier

Precedence, first match wins: explicit executor pin; `agent.routing`; `agent.roles` tier; stage-registry
seed. With the policy active, the resolver derives the stage's ladder from the routed floor (that tier,
then each higher tier), so the seeds in `packages/domain/src/stage-registry/schema.ts` no longer decide
it. Without the policy the seeds are used exactly as today. *(Policy schema, precedence, the resolver
floor and the implement stage: implemented in 1736.)*

### 3.2 Pins under the policy

`precheck` reads priority and complexity before it resolves roles, then pins the coder at the routed
tier. A later stage reuses the pin while its tier meets the stage's floor. When the floor is higher, as
in a climbing repair, the stage resolves again, replaces the pin and starts a fresh session that
receives the gate log and findings. Verification resolves at its first dispatch, because only then is
the actual implementer known.

### 3.3 Task pipeline

Two states go between `precheck` and `implement`, active only when the policy is enabled:

- `design` runs with role `planner` when the task has no completed Design. It writes Design, Plan and
  `complexity` through `spur task update`. A task that arrives ready skips it.
- `design-approval` pauses when the task's priority is in `design.approve` and no approval matches its
  current planning digest. It has no evidence or model binding, so `profile=auto` cannot answer it. The
  approval is stored as `.spur/run/<wbs>-design-approval.json` with `computePlanningDigest`. A changed
  design, or a pruned run directory, asks again.

Feature designs keep the approval gate in `idea-pipeline.yaml`, whose `system-design` stage dispatches
at `design.feature`. An explicit `--auto` on that command keeps its current meaning. *(Task-pipeline
`design` / `design-approval` states and the `system-design` feature-scope routing: implemented in
1737; the hidden `spur task planning-digest` plumbing op binds the gate's approval record.)*

### 3.4 Repair

The repair number is the sum of the gate-lane and review-lane counters. The first `repair.same_tier`
repairs keep the coder's tier; later ones use the higher of that tier and `repair.then`. The existing
attempt caps are unchanged. *(Implemented in 1739: the remediate stage passes `routeStage: repair`;
a floor above an automatic pin re-resolves upward, persists the pin and starts a fresh session; the
climb records `reason: repair-tier` in `.spur/run/<runId>-repair-tier.json` and the `__repairTier` var.)*

### 3.5 Accounts, vendors and verification

- **Account** decides quota exclusion. It is the executor's `account` when set; otherwise the model's
  provider prefix, or the agent's usage-provider slug when there is no prefix. This reuses the mapping in
  `packages/app/src/services/agent-usage-producer.ts`. *(Implemented in 1734.)*
- **Vendor** decides review independence. It is the executor's `vendor` when set; otherwise it comes from
  the model family. Claude served through Antigravity is therefore vendor `anthropic` on account
  `antigravity`. An unrecognised family is `unknown` and never counts as another vendor.
  *(Implemented in 1738: `executorVendor`, `preferOtherVendorExecutors`, `checkVerifierIndependence`,
  late reviewer election and per-run coder identities.)*

Verification prefers an eligible executor whose vendor differs from every vendor that wrote code in the
run, repairs included. If none is available it uses the same vendor and records why. P0/P1 still needs a
different executor from all of the run's coders and fails closed.

Account-based exclusion fixes a defect, so it applies with or without the policy.

### 3.6 Quota

Spur tries every executor on another account at the same tier first. If that tier is configured but out
of quota:

| Stage | Result |
| --- | --- |
| implement, repair (P0/P1) | Climb while the batch cap has room |
| implement, repair (P2/P3, or no priority) | Wait if the reset is known and within `max_wait_minutes`; otherwise climb within the cap |
| design, verify | Use a higher tier if one is available; otherwise wait for a near reset or ask. Never go lower |
| any, with the cap used or nothing available | Wait for a near reset; otherwise ask |

A wait pauses the run and records the reset time. The delayed queue behind `job.await` resumes it when a
queue consumer is running. Otherwise the pause prints the exact `spur workflow continue` command. Resume
resolves the stage again and never assumes the quota came back.

A tier with no configured executor is a configuration gap, not a climb: resolution moves up as today,
records `no-executor-at-tier`, and does not use the cap.

*(Implemented in 1740: `decideQuota`/`nearQuotaReset` in `stage-routing.ts`, optional `resets_at`
through the usage producer, the pending-update row and the config `disabled` object, a durable
`agent.quota.climb` ledger row per climb counted by `batchId` for the cap, and a delayed
`workflow.quota.wait` wake that resumes a paused run. The run var `batchId` scopes the cap; unset
means the run is its own batch. The same decision runs before the first dispatch when the pending
quota rows already show the floor tier exhausted. A wake resumes a run only while its
`.spur/run/<runId>-quota-wait.json` record still names the same state and reset time; a new dispatch
deletes that record, so a late wake is ignored.)*

### 3.7 Measurement

Each `agent.run` trace row gains the routed stage, floor, tier used, vendor, account and reason. Tokens
come from the existing run-to-session mapping and show `unmeasured` when no session matches. The run
shows its repair count. The trial report is a document built from these records, not a new command.
*(Implemented in 1741: `agent.run` records `routeStage`/`routedFloor`/`tierUsed`/`vendor`/`account`/
`routeReason`, plus `vendorFallbackReason` when verification had to reuse the coder's vendor;
`spur workflow trace --json` adds `usageStatus` (`measured`|`unmeasured`) per
`agent.run`, the run's `repairs` count and the batch's `climbs`. The integrated CLI proof is
`apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts`, writing
`.spur/run/b22-routing-proof.json` for the trial. Tasks 1734–1741 are implemented; the policy
stays opt-in until the trial, moved to feature B23 (task 1742), is accepted.)*

## 4. Contract and compatibility

```yaml
agent:
  routing:                 # absent = current behaviour; {} = enabled with these defaults
    enabled: true          # a project can switch off an inherited policy
    design:    { feature: capable-3, task: capable-2, approve: [P0, P1] }
    implement: { simple: standard, normal: capable-1, complex: capable-2 }
    verify:    { default: capable-2, P0: capable-3, P1: capable-3, prefer_other_vendor: true }
    repair:    { same_tier: 1, then: capable-2 }
    quota:     { climb: [P0, P1], max_wait_minutes: 60, max_climbs: 3 }
  executors:
    - { name: codex-sol, agent: codex, account: openai-main, vendor: openai }  # both optional
```

```ts
type StageRequest = {
  stage: 'design' | 'implement' | 'verify' | 'repair';
  scope?: 'feature' | 'task'; complexity?: 'simple' | 'normal' | 'complex';
  priority?: string; repairs?: number; coderTier?: CapabilityTier;
};
resolveStageTier(policy: RoutingPolicy, request: StageRequest): CapabilityTier;
decideQuota(policy: RoutingPolicy, input: {
  request: StageRequest; higherTierAvailable: boolean; resetsAt?: string; climbsUsed: number; now: Date;
}): { action: 'climb' | 'wait' | 'ask'; reason: string; until?: string };
```

| Surface | Change |
| --- | --- |
| Config | Optional `agent.routing`; optional `account` and `vendor` per executor. Maps merge global then project; lists replace. Unknown keys and values fail at load with the key and accepted values *(routing block: implemented in 1736; `account`: 1734)* |
| Task | Optional frontmatter and batch field `complexity`; new flag `spur task update --complexity`. Missing means `normal`, reported as defaulted *(implemented in 1735; ADR-051 consent recorded 2026-12-28 in the task 1735 escalation transcript)* |
| Availability | Optional `resets_at` in the `disabled` object and in the pending-update row (next migration). Runner quota events carry no reset time, so theirs is unknown |
| Events | `agent.invoke.escalated` gains optional `wbs`, `stage`, `batchId` and `reason` |
| Workflow | `agent.run` option `routeStage`; run var `batchId`, set by batch runs. Without it, the run is its own batch |

Invariants:

1. Availability writers never touch `agent.routing`.
2. No stage dispatches below its routed floor.
3. An explicit pin is never replaced by the policy, including during repair.
4. Every quota climb writes one escalation event before dispatch. The cap counts those events by batch.
5. With the policy absent or disabled, elections and pipeline states match today, except for the account
   fix.

## 5. Tradeoffs and open questions

| Candidate | Result |
| --- | --- |
| Policy block read by the existing resolver | **Chosen.** One place to edit, reversible by removing it, and it reuses pins, ladder and events |
| Change `agent.roles` tiers only | Rejected as the end state: it cannot express complexity, priority or repair number. It works as a stopgap |
| Learned or model-based router | Rejected for now: there is not enough comparable outcome data, and it adds a model call to each dispatch |

Costs: P0/P1 batches stop for design approval, and a climbing repair loses the coder's warm session.
Counting climbs from events assumes one writer per batch; parallel lanes would need an atomic reservation.

Open:

- `max_climbs: 3` is a starting value. The trial should set the real one.
- Equal-tier executors keep config order, so Gemini currently precedes Claude and Codex. Changing that is
  an operator config edit, not part of this feature.
- Two CLIs billed to one account are recognised only when the derived names match or `account` is set.
