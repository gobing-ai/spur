---
kind: design
title: "Event tracking — System Event 5W1H SSOT"
status: implemented
created_at: 2026-08-18
updated_at: 2026-12-21
related: [I6, J9, "0597", "0601", "0602", "0605", "0806", "0807", "1080"]
tags: [contract, I6, J9, observability]
---

# Event tracking — System Event 5W1H SSOT

**Area:** System Event catalog (`SYSTEM_EVENT_CATALOG`), 5W1H payload contract, `*.updated` field-level diff, `workflow.*` legibility.
**Status:** current audit baseline (task 0597) + J9 built (tasks 0601/0602, ADR-066/067/068); J91 table-legibility built (ADR-073/074; task 0605).
**Authority:** elaborates `docs/04_DESIGN.md` §7.9 (authoritative on the catalog surface) and `docs/design/actionable-observability-context.md` (authoritative on the v2 envelope and projection policy). This doc does **not** restate their contracts — it defines the *per-event* contract the other two deliberately leave abstract. Resolve disagreements through the relevant subject owner (constitution §2). The catalog contract governs event identity, and `actionable-observability-context.md` governs envelope mechanics.

## 1. Scope and non-goals

The task-0597 baseline is an **audit + SSOT only**: it changed no emitter, catalog entry, or Board component. J9 now owns the accepted remediation design in §§6–11. This document answers two questions and locks the contract that closes them:

1. Which of the 79 cataloged events actually answer who/what/when/where/why/how?
2. What convention closes the two concrete operator complaints — `task.updated` never says *what* changed, and `workflow.*` renders raw ids?

J9 (0601/0602) shipped that shape: producer enrichment, event-specific presenters, history-read reprojection, and a Board free of event-specific switches. This document remains the per-event SSOT; it is not a second implementation.

## 2. Root cause (verified — do not re-derive)

Three structural defects, all confirmed at `path:line`:

1. **The catalog is source-parameterized, not event-parameterized.** `event-names.ts:254` (`event(name, source, renderer, …)`) builds each entry by spreading `SOURCE_PROFILES[source]` (`event-names.ts:262`). There are 12 sources → **12 distinct `metadataFields` shapes for 74 events**. All six planning events inherit the identical list `entity.kind, entity.id, field, from, to`. An event cannot describe itself when its presentation is inherited from its family.
2. **Descriptions are string-mangled.** `event-names.ts:296` (`describeEvent`) returns `` `${words} lifecycle event.` ``. `task.updated` is documented as *"Task updated lifecycle event."* — zero information, looks authored. Every description in the catalog is generated.
3. **The what-changed payload is never emitted.** `planning-write-service.ts:447-453` constructs every planning event as `{ event, entity{kind,id}, at, from?, to? }`. `from`/`to` are set **only** on a status transition (`planning-write-service.ts:451-452`). `data` exists on `PlanningEvent` (`planning-write-service.ts:115`) and is **never populated**; `PlanningEvent` has **no `field` property**. So the `field` the catalog advertises (`event-names.ts` planning profile, `field('field', 'Field')`) is unpopulatable by construction — a contract lie, not an omission. A `--section Solution` write emits `{event, entity, at}` and nothing else.

## 3. The 5W1H contract

Every cataloged event must answer six questions. "Present" means the payload carries the fact and the catalog/renderer surfaces it; "partial" means the fact exists but is machine-opaque or only sometimes present; "absent" means it is never captured.

| Dimension | Question | Present looks like |
| --- | --- | --- |
| **Who** | Which actor/executor/role did this? | `actor`, `agentId`, `memberId`, `routing.role`, `label` |
| **What** | What specifically changed/occurred (not the noun)? | `field`+`from`/`to`, `kind`, `status`, `phase`, `from`/`to`, `type` |
| **When** | When, and how long? | `at`/occurred_at, `durationMs`, `createdAt` |
| **Where** | Which project/run/task/feature? | `entity.kind`/`entity.id`, `runId`, `jobId`, `threadId`, `cwd` |
| **Why** | What triggered it (command, guard, schedule, human)? | `trigger`, `reason`, `error`, `selection source` |
| **How** | By which mechanism/stage? | `attempt`/`maxRetries`, `exitCode`/`signal`, `from`/`to`, `phase`, `kind` |

**Legend:** `P` present · `~` partial · `–` absent.

## 4. 5W1H matrix (80/80)

> **Alias collapse (task 0869 R2):** the action-boundary aliases
> `workflow.action.start`/`.done` were retired in favour of the verb-form
> `workflow.action.started`/`.finished` (the names existing consumers already
> read). Rows 58 and 60 below are kept only as the audit trail; the retired
> names no longer fire and no longer exist in the catalog (§11).

Scores are family-uniform **by construction** — the defect from §2.1 means presentation is inherited per source, not per event. Emitter lines are the Spur-side emit/wiring point; ts-libs producers stamp the payload upstream and are attributed via the bridge.

| # | Event | Emitter (`path:line`) | Who | What | When | Where | Why | How |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `task.created` | `planning-write-service.ts:447` (CLI) / `planning-events.ts:50` (server) | – | ~ | P | P | – | – |
| 2 | `task.updated` | `planning-write-service.ts:447` | – | ~ | P | P | – | ~ |
| 3 | `task.transitioned` | `planning-write-service.ts:447` | – | ~ | P | P | ~ | P |
| 4 | `feature.created` | `planning-write-service.ts:447` | – | ~ | P | P | – | – |
| 5 | `feature.updated` | `planning-write-service.ts:447` | – | ~ | P | P | – | ~ |
| 6 | `feature.transitioned` | `planning-write-service.ts:447` | – | ~ | P | P | ~ | P |
| 7 | `queue.consumer.started` | `context.ts:411` → ts-infra `QueueConsumer` | – | ~ | P | ~ | – | ~ |
| 8 | `queue.consumer.stopped` | `context.ts:411` → ts-infra `QueueConsumer` | – | ~ | P | ~ | – | ~ |
| 9 | `queue.job.enqueued` | `context.ts:411` → ts-infra `JobQueue` | – | ~ | P | ~ | – | ~ |
| 10 | `queue.job.started` | `serve.ts` (task 0806 R5) → ts-infra `JobQueue` | – | ~ | P | ~ | – | ~ |
| 11 | `queue.job.completed` | `context.ts:411` → ts-infra `JobQueue` | – | ~ | P | ~ | – | P |
| 12 | `queue.job.failed` | `context.ts:411` → ts-infra `JobQueue` | – | ~ | P | ~ | P | P |
| 13 | `queue.job.retrying` | `context.ts:411` → ts-infra `JobQueue` | – | ~ | P | ~ | P | P |
| 14 | `queue.stats` | `context.ts:411` → ts-infra `QueueConsumer` | – | ~ | P | ~ | – | ~ |
| 15 | `scheduler.job.executed` | `context.ts:411` → ts-infra scheduler | – | ~ | P | ~ | – | P |
| 16 | `message.sent` | `inbox-service.ts:335` | ~ | ~ | P | ~ | – | – |
| 17 | `message.replied` | `inbox-service.ts:413` | ~ | ~ | P | ~ | – | – |
| 18 | `process.spawned` | `supervisor-service.ts:244` | ~ | ~ | ~ | – | – | ~ |
| 19 | `process.exited` | `supervisor-service.ts:263` | ~ | ~ | ~ | – | P | P |
| 20 | `process.stopped` | `supervisor-service.ts:353` | ~ | ~ | ~ | – | P | P |
| 21 | `process.started` | `context.ts:474` → ts-runtime `ProcessExecutor` | ~ | ~ | ~ | – | – | ~ |
| 22 | `agent.invoke.start` | `agent-service.ts:709` (bridge) + `event-bridge.ts:43` | ~ | ~ | P | ~ | ~ | ~ |
| 23 | `agent.invoke.exit` | `agent-service.ts:709` (bridge) + `event-bridge.ts:43` | ~ | ~ | P | ~ | ~ | P |
| 24 | `agent.invoke.escalated` | `agent-service.ts:1060` | ~ | P | P | ~ | P | P |
| 25 | `agent.invoke.exhausted` | `agent-run-executor.ts` | ~ | P | P | ~ | P | P |
| 25a | `agent.quota.climb` | `agent-run-executor.ts` (durable ledger row, 1740) | ~ | P | P | ~ | P | P |
| 26 | `agent.started` | `context.ts:460` → ts-ai-runner | ~ | ~ | P | ~ | – | ~ |
| 27 | `agent.stopped` | `context.ts:460` → ts-ai-runner | ~ | ~ | P | ~ | – | ~ |
| 28 | `agent.message.sent` | `context.ts:460` → ts-ai-runner | ~ | ~ | P | ~ | – | ~ |
| 31 | `task.assigned` | `fleet-service.ts:1077` | ~ | ~ | P | ~ | – | ~ |
| 34 | `history.import.completed` | `apps/cli/src/commands/history/daily.ts:149` | – | ~ | P | ~ | ~ | P |
| 35 | `history.analyze.completed` | `apps/cli/src/commands/history/daily.ts:163` | – | ~ | P | ~ | ~ | P |
| 36 | `history.daily.failed` | `apps/cli/src/commands/history/daily.ts:121` / `:175` | – | ~ | P | ~ | P | P |
| 37 | `history.refresh.enqueued` | `apps/cli/src/history-refresh.ts:47` | – | ~ | P | ~ | P | ~ |
| 38 | `rule.run.start` | `rule-service.ts:523` | ~ | ~ | P | ~ | – | ~ |
| 39 | `rule.eval.start` | `rule-service.ts:532` | ~ | ~ | P | ~ | – | ~ |
| 40 | `rule.eval.done` | `rule-service.ts:540` | ~ | ~ | P | ~ | – | P |
| 41 | `rule.eval.error` | `rule-service.ts:548` | ~ | ~ | P | ~ | P | P |
| 42 | `rule.run.done` | `rule-service.ts:557` | ~ | ~ | P | ~ | – | P |
| 43 | `workflow.run.started` | `observability.ts:222` (adapter) / ts-dual-workflow-engine | ~ | ~ | P | P | – | ~ |
| 44 | `workflow.run.done` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | – | P |
| 45 | `workflow.run.failed` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 46 | `workflow.run.finalized` | `observability.ts:230` | ~ | ~ | P | P | – | P |
| 47 | `workflow.escalation.created` | `escalation-packet-sink.ts:211` | ~ | ~ | P | P | P | P |
| 48 | `workflow.escalation.projection_failed` | `escalation-packet-sink.ts:227` | ~ | ~ | P | P | P | P |
| 49 | `workflow.run.paused` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 50 | `workflow.run.resumed` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 51 | `workflow.run.reseeded` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 52 | `workflow.node.enter` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | – | ~ |
| 53 | `workflow.phase` | `observability.ts:242` / ts-dual-workflow-engine | ~ | ~ | P | P | – | ~ |
| 54 | `workflow.node.transition` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | ~ | P |
| 55 | `workflow.transition` | `observability.ts:247` / `observability.ts:265` | ~ | ~ | P | P | ~ | P |
| 56 | `workflow.transition.requested` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | ~ | ~ |
| 57 | `workflow.transition.denied` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 58 | ~~`workflow.action.start`~~ *(retired 0869 → `started`)* | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | – | ~ |
| 59 | `workflow.action.started` | `observability.ts:284` | ~ | P | P | P | – | P |
| 60 | ~~`workflow.action.done`~~ *(retired 0869 → `finished`)* | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | – | P |
| 61 | `workflow.action.finished` | `observability.ts:312` | ~ | P | P | P | – | P |
| 62 | `workflow.action.failed_continue` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | P |
| 63 | `workflow.guard.evaluated` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | P | P | ~ |
| 64 | `workflow.hitl.ask` | `hitl-confirm.ts:29` / `hitl-select.ts:35` / `hitl-input.ts:29` | ~ | ~ | P | ~ | – | ~ |
| 65 | `workflow.hitl.response` | `hitl-confirm.ts:42` / `hitl-select.ts:49` / `hitl-input.ts:42` | ~ | ~ | P | ~ | ~ | ~ |
| 66 | `workflow.hitl.note` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | ~ | ~ | ~ |
| 67 | `workflow.custom` | ts-dual-workflow-engine → `workflow-service.ts:563` | ~ | ~ | P | ~ | – | ~ |
| 68 | `workflow.agent` | `agent-run.ts:260` | ~ | ~ | P | P | – | P |
| 69 | `workflow.steering` | ts-dual-workflow-engine bridge → `workflow-service.ts:563` | ~ | ~ | P | P | ~ | ~ |
| 70 | `api.request.error` | `apps/server/src/middleware/error-handler.ts:198` | – | ~ | P | ~ | P | P |
| 71 | `bus.emit.done` | `context.ts:411` → ts-infra `EventBus` | – | ~ | P | ~ | – | ~ |
| 72 | `bus.emit.noop` | `context.ts:411` → ts-infra `EventBus` | – | ~ | P | ~ | – | ~ |
| 73 | `bus.handler.error` | `context.ts:411` → ts-infra `EventBus` | – | ~ | P | ~ | P | P |
| 74 | `bus.handler.async.enqueued` | `context.ts:411` → ts-infra `EventBus` | – | ~ | P | ~ | – | ~ |
| 75 | `workflow.agent.contract-violation` *(added 0870)* | `agent-run.ts:36` (`contractViolation`) / `observability.ts:272` | ~ | P | P | P | – | P |
| 76 | `decision.start` *(added 1095)* | `decision-events.ts:213` via `decision-service.ts:292` / `workflow/actions/decide.ts:232` | ~ | ~ | P | ~ | – | ~ |
| 77 | `decision.success` *(added 1095)* | `decision-events.ts:226` (`invocation.succeed` ← `decision-service.ts`) | ~ | P | P | ~ | – | – |
| 78 | `decision.failure` *(added 1095)* | `decision-events.ts:231` (`invocation.fail` ← `decision-service.ts`) | ~ | P | P | ~ | P | – |
| 79 | `decision.end` *(added 1095)* | `decision-events.ts:238` (`invocation.end` ← `decision-service.ts` `finally`) | ~ | ~ | P | ~ | ~ | P |
| 80 | `decision.rejected` *(added 1095)* | `decision-events.ts:156` (`decision-service.ts:236,243,262,279,285` / `commands/decision.ts:173,197,205`) | – | ~ | P | ~ | P | – |
| 81 | `decision.outcome` *(added 1263)* | `decision-outcome.ts:73` (`recordDecisionOutcome` → `SystemEventDao.insert`, on the `decision.end` run) | ~ | P | P | P | ~ | – |
| 82 | `message.read` *(added 0204)* | `inbox-service.ts:547` (first read only) | ~ | ~ | P | ~ | – | – |
| 83 | `evolution.promoted` *(added 1495)* | `evolution/canary-watch.ts:158` (`settleCanaries` → settle record + emit) | ~ | P | P | P | ~ | – |
| 84 | `evolution.rollback` *(added 1495)* | `evolution/canary-watch.ts:118` (`settleCanaries` rollback → restore, then emit) | ~ | P | P | P | P | – |

**Tally:** Who — present `0`, partial `54`, absent `25`. What — present `6`, partial `73`, absent `0`. When — present `75`, partial `4`, absent `0`. Where — present `29`, partial `46`, absent `4`. Why — present `22`, partial `13`, absent `44`. How — present `36`, partial `36`, absent `7`.

The most complete dimension is **When** — 75 of 79 payloads carry a timestamp or duration, and the tap stamps `occurred_at` for the rest (`system-event-tap.ts:68`), so no event is ever atemporal. **Who is never fully present** (0 of 79 carry a canonical actor/executor/role; 54 carry a partial machine id such as `agentId`/`pid`/`memberId`/`caller`). **Why is the deepest hole** — 44 of 79 events carry no `trigger`/`reason`, because no payload in the planning, queue, scheduler, message, history, or bus families captures what fired them. The `decision.*` family (1095) closes part of the hole at the boundary: `failure`/`end` carry the fallback `reason` and `rejected` carries a closed `errorKind` + bounded `message`, but the *upstream trigger* (which workflow node or operator asked) remains a `caller` label, not a cause — `start`/`success` still score Why absent.

## 5. Gap list (payload vs presentation — do not conflate)

**Payload gap** = the emitter never captured the fact. **Presentation gap** = the payload has it, but `metadataFields`/`renderer` does not surface it. Conflating these is why the Board looks empty while data exists.

Ranked (highest impact first):

| # | Gap | Class | Evidence |
| --- | --- | --- | --- |
| G1 | `task.updated` / `feature.updated` never carries `field`/`from`/`to` — the Board cannot say *what* changed | **payload** | `planning-write-service.ts:447-453`; `PlanningEvent` has no `field` (`planning-write-service.ts:110-116`). The catalog already advertises `field/from/to` (`event-names.ts` planning profile) — populated → rendered. |
| G2 | `workflow.*` step events render raw ids (`Run <uuid> · Node <uuid>`) — reader cannot tell *which* workflow / *which* step | **payload + presentation** | Engine-native rows carry `runId`/`node`/`actionId` uuids; `workflowName` is resolved only in the adapter envelope (`observability.ts:325-333`) and `nodeLabel` does not exist. The catalog surfaces `runId`/`node`/`kind` (`event-names.ts` workflow profile) but `kind` is populated only on action events. |
| G3 | **Who** is absent across 45/71 events — no actor on planning/history/queue/bus/api | **payload** | `extractSystemEventActor` (`system-event-tap.ts:146-156`) reads `actor`/`agentId`/`memberId`; none of those families set them. |
| G4 | **Why** is absent across 42/71 events — no `trigger`/`reason` on planning, message, queue-start, api, bus | **payload** | Planning payload has no `trigger` (`planning-write-service.ts:447`); `api.request.error` carries `code`/`status` but no command trigger (`error-handler.ts:198`). |
| G5 | Descriptions are string-mangled, not authored — every tooltip reads "…lifecycle event." | **presentation** | `describeEvent` (`event-names.ts:296-299`). The payload is fine; the catalog text is the defect. |
| G6 | `metadataFields` is inherited per source, not per event — 12 shapes for 71 events, so per-event relevance is wrong (e.g. `field/from/to` on `feature.created`) | **presentation** | `event()` spreads `SOURCE_PROFILES[source]` (`event-names.ts:254,262`); 12 `SOURCE_PROFILES` entries. |
| G7 | `buildPresentationFields` caps at 8 fields — `agent` (18 fields) and `history` (18 fields) silently drop the back half | **presentation** | `system-event-envelope.ts:344` `slice(0, 8)`. |

Note the precise split for the two operator complaints: **G1 is purely a payload gap** (the catalog already advertises `field/from/to`; the emitter just never fills them), while **G2 is both** — the id is in the payload (so it renders), but the *human name* is neither emitted (`nodeLabel`) nor reliably threaded (`workflowName` on engine-native rows), so the presentation can only render what the payload carries.

## 6. `*.updated` diff convention

**Defect (G1):** `task.updated`/`feature.updated` fire on every non-transition mutation but carry no field-level diff, so the Board shows "Task updated" and nothing else. Root cause at `planning-write-service.ts:447-453`; the catalog already advertises the fields (`event-names.ts` planning profile) but `PlanningEvent` (`planning-write-service.ts:110-116`) cannot carry them.

**Accepted J9 contract:** section writes use the existing `PlanningEvent.data` carrier rather than adding an opaque tagged `field` string. The write service copies the successful mutation descriptor after validation and before emission:

```ts
interface PlanningSectionMutationData {
    mutation: {
        kind: 'section';
        name: string;
    };
    after?: string;
    diff?: string;
}
```

Rules:

1. `updateSection` emits `data.mutation.kind = 'section'` and the exact canonical `sectionName` as `data.mutation.name`; presenters never parse a synthetic `section:<name>` token.
2. The event may carry either `after` or a safe `diff` when the write path can produce it without a second parse. Projection redacts first and applies the existing string/object bounds; absence is valid.
3. Status transitions keep top-level `from` / `to` and remain `*.transitioned`; J9 does not invent another status event.
4. Other mutation kinds remain generic until separately scoped. `data` is not an arbitrary document dump, and event-specific allow-lists retain only the paths declared for `task.updated` / `feature.updated`.
5. Existing rows without mutation data render a truthful generic task/feature update; history projection never fabricates a section name.

## 7. `workflow.*` naming convention

**Defect (G2):** step events render raw uuids — `Run <runId>` / `Node <node>` / `Action <actionId>`. The adapter threads `workflowName` only for run-start (`observability.ts:222-226`) and resolves it once in `envelope()` (`observability.ts:325-333`), but engine-native rows (`workflow.node.enter`, `workflow.node.transition`, `workflow.transition.*`, `workflow.hitl.*`, `workflow.custom`) go straight through `bridgeEventBus` (`workflow-service.ts:563`) without that enrichment, and no `nodeLabel` exists anywhere.

**Accepted J9 convention — every engine-native and persistence-adapter `workflow.*` payload carries the available human identity in addition to machine correlation:**

```ts
interface WorkflowEventBase {
    runId: string;
    workflowName: string;
    node?: string;
    nodeLabel?: string;
    kind?: string;
}
```

Rules:

1. `WorkflowService` creates one identity decorator from the already-loaded definition and passes it to the typed engine bridge, `ObservableWorkflowAdapter`, built-in action runners, and the steering controller. Thus engine-native events, `workflow.agent`, and `workflow.steering` carry the same `workflowName`; no history lookup occurs per event.
2. Step-bearing events derive `nodeLabel` from the workflow definition (`description` when non-empty, otherwise the declared state/node id). Missing definitions on legacy rows stay missing.
3. Action events retain `kind`; transition events retain `from` / `to`. Machine `runId`, `node`, and `actionId` remain tooltip fields/correlation. J9: they never become the primary summary while a human name or kind exists. J91 (built, 0605): they never become the Summary cell at all — no `runId` / UUID `node` / `kind`-as-step fallback; see [`system-events-human-table.md`](system-events-human-table.md).
4. Every workflow summary begins `[workflow]` and orders identity as `workflowName`, then `nodeLabel` or transition/action semantics. The Board renders the supplied string.

## 8. Tier/policy rules and emitter checklist

Tier/policy rules are owned by `04_DESIGN.md` §7.9 (tier table) and `actionable-observability-context.md` (payload policy). Not restated here; this doc adds the **per-event contract** only.

**Emitter checklist** (for any new or changed event):

1. **Catalog first.** Register in `SYSTEM_EVENT_CATALOG` (`event-names.ts:316`) — an unregistered name is not board-observable (`system-event-tap.ts` subscribes only catalog names; `system-event-emitter.ts:90` no-ops unregistered planning names).
2. **6-dimension self-check.** Payload must satisfy §3: who (`actor`/`agentId`/`memberId`), what (`field`+`from`/`to` or `kind`/`status`), when (`at` or tap-stamped), where (`entity`/`runId`/`jobId`), why (`trigger`/`reason`), how (`attempt`/`exitCode`/`from`/`to`/`phase`).
3. **Per-event `metadataFields`, not per-source.** New events must declare their own retention fields rather than inherit a family profile (closes G6).
4. **Authored description.** A description is a sentence naming the change, not `describeEvent` output (closes G5).
5. **Payload policy by content.** `redacted` for anything with operator context (`workflow.hitl.*`, `workflow.steering`); `metadata-only` for counts/ids/outcomes; `raw-safe` only when no secrets/prompts/commands can ever ride the payload.
6. **Tier by volume.** High-frequency per-chunk/per-interval rows stay `diagnostic`; semantically important low-volume rows stay `default`. Do not grow `inferSeverity` — producers stamp severity at emit time (`event-names.ts:288-294`). The `decision.*` family is the worked example: severity is stamped in the payload by the producer (`decision-events.ts` — `info` for start/success/end, `warning` for failure, `error` for rejected), so `inferSeverity` never needs a decision branch.

## 9. Enforcement recommendation

**Recommendation: two-sided gate against the SSOT, not codegen from it.**

The catalog cannot be *generated from* this doc, because the catalog is TypeScript that carries runtime behavior (tier switches, payload policy, renderer keys, producer attribution overrides like `agent.invoke.escalated`'s `package: 'spur'` at `event-names.ts:380-383`) — a codegen source would have to be a full schema, at which point the catalog is already the SSOT and the doc is a duplicate. Generating the doc *from* the catalog inverts the authority and would silently bless `describeEvent`'s mangle and the 12-shape inheritance.

A **two-sided gate** (corpus-style, mirroring `spur task check --corpus` / `transition-shim-check`) is the right shape:

- **One side:** every `SYSTEM_EVENT_CATALOG` name must appear in `event-tracking.md`'s matrix (§4) with a 5W1H row and an emitter `path:line` — an entry missing from the doc fails.
- **Other side:** every matrix row in §4 must resolve to a catalog name — a row that no longer reproduces fails, so the doc cannot rot into a silent list.
- Optionally: assert the count (74 today) and the "no `describeEvent`-only description / no source-inherited `metadataFields`" invariants once remediation lands.

This is enforceable today as a `spur rule` or a small script the same way `transition-shim-check` (`bun run transition-shim-check`) enforces marker↔manifest parity — and it costs nothing until remediation, because it fails *open* (audit-only) until emitters are fixed.

## 10. Reconciliation (not restated)

- `docs/04_DESIGN.md` §7.9 owns the catalog *surface*: tier table, envelope projection, source families, alias policy, producer invariant. This doc adds the per-event 5W1H contract and the two conventions. **Recommendation:** §7.9 stays authoritative; add one line pointing to `design/event-tracking.md` for the per-event contract, rather than shrinking §7.9 to a pointer (the surface rules are still load-bearing for the tap/SSE implementation).
- `docs/design/actionable-observability-context.md` owns the v2 envelope and projection policy. This doc's diff convention (§6) and naming convention (§7) operate **inside** the envelope `data`/`presentation` it defines; no envelope shape change is proposed here.
- `docs/design/system-events-human-table.md` owns J91 table-cell keys, opaque-id definition, and Agent projection (ADR-073/074). §12 overlays this matrix; it does not replace it.
- `docs/design/workflow-observability.md` owns the workflow runtime contract and envelope-v1 fields (`workflowName`, `runId`, `sequence`). §7 of this doc is the Board-legibility convention layered on top of that runtime contract, not a replacement.

## 11. J9 semantic presenter contract (built — tasks 0601/0602)

`SYSTEM_EVENT_PRESENTERS` is a typed record over `SystemEventName`. The catalog resolves each name to one presenter;
source profiles may still supply producer attribution or remediation defaults, but may not supply descriptions,
retained fields, summaries, or outcome policy.

```ts
interface SystemEventPresentationInput {
    data: Readonly<Record<string, unknown>> | null;
    correlation: Readonly<SystemEventCorrelationContext>;
}

type SystemEventOutcomeSpec =
    | { support: 'derived'; derive(input: SystemEventPresentationInput): string | undefined }
    | { support: 'unsupported' };

interface SystemEventPresenterSpec {
    description: string;
    fields: readonly SystemEventMetadataField[];
    summary(input: SystemEventPresentationInput): string;
    outcome: SystemEventOutcomeSpec;
}

const SYSTEM_EVENT_PRESENTERS = {
    // exactly one entry per SystemEventName
} satisfies Record<SystemEventName, SystemEventPresenterSpec>;
```

Rules:

1. Presenters receive only redacted/bounded `data` plus normalized correlation. The envelope applies output bounds
   again before persistence or response.
2. `description` is an authored diagnostic sentence. Generated `"<event name> lifecycle event"` text fails the gate.
3. `fields` is event-specific. Shared field-array helpers are allowed; implicit inheritance from a source family is not.
4. A `derived` outcome may return `undefined` when an old row lacks its source fact. `unsupported` always omits Outcome.
5. Unknown, unregistered names use the existing bounded generic fallback outside this registry.

The following matrix fixes summary behavior, retained facts, and outcome support. Braces denote carried bounded data;
`—` means explicitly unsupported, not missing design.

| Event | Retained facts | Summary | Outcome source |
| --- | --- | --- | --- |
| `task.created` | `entity.kind`, `entity.id` | `[task] {id} created` | — |
| `task.updated` | `entity.*`, `data.mutation.*`, `data.after`, `data.diff` | `[task] {section}`; old-row fallback `[task] {id}` | — |
| `task.transitioned` | `entity.*`, `from`, `to` | `[task] {id} : {from} -> {to}` | `to` |
| `feature.created` | `entity.kind`, `entity.id` | `[feature] {id} created` | — |
| `feature.updated` | `entity.*`, `data.mutation.*`, `data.after`, `data.diff` | `[feature] {section}`; old-row fallback `[feature] {id}` | — |
| `feature.transitioned` | `entity.*`, `from`, `to` | `[feature] {id} : {from} -> {to}` | `to` |
| `queue.consumer.started` | `queueName`, `startedAt`, polling/concurrency settings | `[queue] {queueName} : consumer started` | `startedAt` → `running` |
| `queue.consumer.stopped` | `queueName`, `stoppedAt`, `drainTimeoutMs`, `inFlightAtStop`, `drained` | `[queue] {queueName} : consumer stopped` | `drained` → `drained` / `timeout` |
| `queue.job.enqueued` | `jobId`, `type`, enqueue/retry timing | `[queue] {type} · job {jobId} enqueued` | — |
| `queue.job.started` | `jobId`, `type`, `name` | `[queue] {type} · job {jobId} started` | — |
| `queue.job.completed` | `jobId`, `type`, `attempt`, `durationMs` | `[queue] {type} · job {jobId} completed` | — |
| `queue.job.failed` | `jobId`, `type`, attempts, `durationMs`, `error` | `[queue] {type} · job {jobId} failed` | `error` |
| `queue.job.retrying` | `jobId`, `type`, attempts, `nextRetryAt`, `error` | `[queue] {type} · job {jobId} retrying` | `attempt` / `maxRetries` |
| `queue.stats` | ready/running/completed/failed counts | `[queue] stats` | — |
| `scheduler.job.executed` | `name`, `durationMs`, `error` | `[scheduler] {name}` | `error` when present; otherwise `completed` |
| `scheduler.job.misfire` | `name`, `scheduledFor`, `delayMs`, `misfireWindowMs`, `jobId` | `[scheduler] {name} misfire caught up` | — |
| `message.sent` | `msgId`, `fromId`, `toId`, `threadId`, `createdAt` | `[message] {fromId} -> {toId}` | — |
| `message.replied` | `msgId`, `fromId`, `toId`, `threadId`, `createdAt` | `[message] {fromId} replied in {threadId}` | — |
| `message.read` | `msgId`, `fromId`, `toId` (reader), `threadId`, `createdAt` (read time) | `[message] {toId} read {msgId}` | — |
| `message.claimed` | `msgId`, `fromId`, `toId` (member), `threadId`, `status`, `createdAt` | `[message] {toId} claimed` | — |
| `message.delivered` | `msgId`, `fromId`, `toId` (member), `threadId`, `status`, `createdAt` | `[message] {toId} delivered` | — |
| `message.failed` | `msgId`, `fromId`, `toId` (member), `threadId`, `status`, `createdAt` | `[message] {toId} delivery failed` | — |
| `message.requeued` | `msgId`, `fromId`, `toId` (member), `threadId`, `status`, `createdAt` | `[message] {toId} requeued` | — |
| `process.spawned` | `label`, `pid`, `agentId` | `[process] {label | pid} spawned` | — |
| `process.exited` | `label`, `pid`, `exitCode`, `signal`, `durationMs`, `reason`, `error` | `[process] {label | pid} exited` | `exitCode` / `signal` / `reason` |
| `process.stopped` | `label`, `pid`, `signal`, `reason` | `[process] {label | pid} stopped` | `reason` |
| `process.started` | `label`, `pid`, `timestamp` | `[process] {label | pid} started` | — |
| `agent.invoke.start` | agent/operation/label, routing, correlation | `[agent] {agent} · {operation}` | — |
| `agent.invoke.exit` | agent/operation/label, routing, `exitCode`, `signal`, `durationMs` | `[agent] {agent} · {operation} exited` | `exitCode` / `signal` |
| `agent.invoke.escalated` | from/to executor+tier, `trigger` | `[agent] {fromExecutor} -> {toExecutor}` | `toTier` / `trigger` |
| `agent.invoke.exhausted` | `stage`, attempted tiers/executors, `attempts` | `[agent] {stage} escalation exhausted` | `attempts` |
| `agent.quota.climb` | batch, wbs, stage, from/to tier+executor, `reason` | `[quota] climb {fromTier} -> {toTier}` | `reason` / `toTier` |
| `agent.started` | `agentId`, `agentType`, `pid` | `[agent] {agentId} started` | — |
| `agent.stopped` | `agentId`, `exitCode` | `[agent] {agentId} stopped` | `exitCode` |
| `agent.message.sent` | `agentId`, `ok` | `[agent] message -> {agentId}` | `ok` |
| `agent.execution` | `kind`, `agent`, `model`, `runId`, `executionId`, `stream`, `outcome`, `durationMs` | `[agent] {agent} · {kind}` | `outcome` |
| `agent.lifecycle.changed` | `member`, `state`, `seq` | `[agent] {member} · {state}` | `state` |
| `strategy.changed` | `projectPath`, `strategy`, `version` | `[strategy] {strategy} (v{version})` | — |
| `fleet.capacity.changed` | `projectPath`, `change`, `holderId` | `[fleet] write slot {change} — {holderId}` | — |
| `fleet.idle-hold` | `source`, `holdKey`, `projectPath` | `[fleet] idle hold ({holdKey}, {source})` | — |
| `fleet.member-session` | `mode`, `id` | `[fleet] member session ({mode})` | — |
| `fleet.member-session-reset` | `mode`, `reason` | `[fleet] member session reset ({reason}, {mode})` | — |
| `fleet.phase.enqueue` | `phase`, `key`, `taskId`, `member`, `monotonicMs` | `[fleet] phase enqueue {key}` | — |
| `fleet.phase.claim` | `phase`, `key`, `member`, `runId`, `executionId` | `[fleet] phase claim {key}` | — |
| `fleet.phase.preflight` | `phase`, `key`, `member` | `[fleet] phase preflight {key}` | — |
| `fleet.phase.accepted` | `phase`, `key`, `member` | `[fleet] phase accepted {key}` | — |
| `fleet.phase.contract-validated` | `phase`, `key`, `ok` | `[fleet] phase contract-validated {key}` | — |
| `fleet.phase.turn-settled` | `phase`, `key`, `turn.mode`, `turn.nativeOutcome`, `turn.requestId`, `turn.attempt` | `[fleet] turn settled (turn-mode={mode}, outcome={nativeOutcome}, req={requestId}, attempt={attempt})` | — |
| `fleet.turn.stale` | `reason`, `turn.memberId`, `turn.requestId`, `turn.attempt` | `[fleet] stale turn evidence: {reason}` | — |
| `fleet.phase.process-ready` | `phase`, `monotonicMs`, `runId`, `executionId` | `[fleet] phase process-ready` | — |
| `fleet.phase.first-output` | `phase`, `monotonicMs`, `runId`, `executionId` | `[fleet] phase first-output` | — |
| `fleet.phase.terminal` | `phase`, `monotonicMs`, `runId`, `executionId` | `[fleet] phase terminal` | — |
| `task.assigned` | member/type/task, `outcome` | `[task] {taskId} assigned to {memberId}` | `outcome` |
| `history.import.completed` | source(s), files/messages, duration, exit code, artifact, `coverage`; + `trigger`/window/`importMode` when a refresh context is present | `[history] import · {source | sources}` | `exitCode` |
| `history.analyze.completed` | source(s), duration, exit code, artifact; + `trigger`/window/`importMode` when a refresh context is present | `[history] analyze · {source | sources}` | `exitCode` |
| `history.daily.failed` | source(s), `detail`, `reason`, `exitCode`; + `trigger`/window/`importMode` when a refresh context is present | `[history] daily failed` | `reason` / `exitCode` |
| `history.refresh.enqueued` | `trigger`/`triggerId`, `jobId`, window, `coalesced`, `outcome` | `[history] refresh · {windowStart} -> {windowEnd}` | `outcome` when coalesced/already-running |
| `rule.run.start` | `runId`, rule count, evaluator | `[rule] run {runId} started` | — |
| `rule.eval.start` | `runId`, `ruleId`, evaluator, index/total | `[rule] {ruleId} evaluating` | — |
| `rule.eval.done` | `runId`, `ruleId`, findings count, duration, severity | `[rule] {ruleId} evaluated` | `findings` |
| `rule.eval.error` | `runId`, `ruleId`, evaluator, `error` | `[rule] {ruleId} error` | `error` |
| `rule.run.done` | `runId`, rules/findings, duration, stoppedEarly, severity | `[rule] run {runId} done` | `findings` / `stoppedEarly` |
| `workflow.run.started` | `runId`, `workflowName`, mode, dryRun | `[workflow] {workflowName} started` | — |
| `workflow.run.done` | `runId`, `workflowName`, `finalState`, transitionsTaken | `[workflow] {workflowName} done` | `finalState` |
| `workflow.run.failed` | `runId`, `workflowName`, `finalState`, `reason` | `[workflow] {workflowName} failed` | `reason` |
| `workflow.run.finalized` | `runId`, `workflowName`, `status` | `[workflow] {workflowName} finalized` | `status` |
| `workflow.escalation.created` | `runId`, `workflowName`, `fingerprint`, `artifactPath`, `decision` | `[workflow] escalation packet created ({workflowName} — {decision})` | `decision` |
| `workflow.escalation.projection_failed` | `runId`, `workflowName`, `error` | `[workflow] escalation packet projection failed` | `error` |
| `workflow.run.paused` | `runId`, `workflowName`, `node`, `nodeLabel`, transitionsTaken | `[workflow] {workflowName} · {nodeLabel} paused` | — |
| `workflow.run.resumed` | `runId`, `workflowName`, `node`, `nodeLabel` | `[workflow] {workflowName} · {nodeLabel} resumed` | — |
| `workflow.run.reseeded` | `runId`, `workflowName`, `fromState`, `toState` | `[workflow] {workflowName} : {fromState} -> {toState}` | `toState` |
| `workflow.node.enter` | `runId`, `workflowName`, `node`, `nodeLabel`, transitionsTaken | `[workflow] {workflowName} · {nodeLabel}` | — |
| `workflow.phase` | `runId`, `workflowName`, `phase`, `status` | `[workflow] {workflowName} · {phase}` | `status` |
| `workflow.node.transition` | `runId`, `workflowName`, `from`, `to`, `trigger` | `[workflow] {workflowName} : {from} -> {to}` | `to` |
| `workflow.transition` | `runId`, `workflowName`, `from`, `to`, `trigger` | `[workflow] {workflowName} : {from} -> {to}` | `to` |
| `workflow.transition.requested` | `runId`, `workflowName`, `from`, `to`, `trigger` | `[workflow] {workflowName} requested {from} -> {to}` | — |
| `workflow.transition.denied` | `runId`, `workflowName`, `from`, `to`, `reason` | `[workflow] {workflowName} denied {from} -> {to}` | `reason` |
| `workflow.action.started` | `runId`, `workflowName`, node identity, action id, `kind` | `[workflow] {workflowName} · {nodeLabel | kind} started` | — |
| `workflow.action.finished` | run/workflow/node/action identity, `kind`, duration, `status`, `ok` | `[workflow] {workflowName} · {nodeLabel | kind} finished` | `status` / `ok` |
| `workflow.action.output` | run/workflow/node/action identity, `kind`, `stream` (diagnostic tier; chunk text never persisted) | `[workflow] {workflowName} · {stream}` | — |
| `workflow.action.failed_continue` | run/workflow/node identity, transitionsTaken, `error` | `[workflow] {workflowName} · {nodeLabel} failed; continuing` | `error` |
| `workflow.guard.evaluated` | `runId`, `workflowName`, `from`, `to`, `kind`, `passed` | `[workflow] {workflowName} guard {from} -> {to}` | `passed` |
| `workflow.hitl.ask` | `runId`, `workflowName`, node identity, `kind` | `[workflow] {workflowName} · {nodeLabel | kind} awaiting input` | — |
| `workflow.hitl.response` | `runId`, `workflowName`, node identity, `ok` | `[workflow] {workflowName} · {nodeLabel} input received` | `ok` |
| `workflow.hitl.note` | `runId`, `workflowName`, node identity | `[workflow] {workflowName} · {nodeLabel} note` | — |
| `workflow.custom` | `runId`, `workflowName`, custom `name` | `[workflow] {workflowName} · {name}` | — |
| `workflow.agent` | run/execution/action identity, `kind`, agent/model/routing, terminal facts | `[workflow] {workflowName} · agent {kind}` | `outcome` only for `kind=finished` |
| `workflow.steering` | run/action/command identity, operation, actor, accepted/state/reason | `[workflow] {workflowName} · steering {operation}` | `accepted` / `state` / `reason` |
| `api.request.error` | `method`, `path`, `status`, `code`, `requestId`, error | `[api] {method} {path}` | `status` / `code` / `error` |
| `bus.emit.done` | `event`, `handlers`, `durationMs` | `[bus] {event} emitted` | `handlers` |
| `bus.emit.noop` | `event`, `handlers`, `durationMs` | `[bus] {event} had no handlers` | `handlers` |
| `bus.handler.error` | `event`, `handlers`, `durationMs`, `error` | `[bus] {event} handler error` | `error` |
| `bus.handler.async.enqueued` | `event`, `handlers` | `[bus] {event} handlers enqueued` | `handlers` |
| `decision.start` | `decisionId`, `type`, `maker`, `makerSource`, `catalogLayer`, `minConfidence` | `[decision] {decisionId} asking {maker}` | unsupported |
| `mcp.tool.called` | `tool`, `argKeys` (names only), `durationMs`, `outcome`, `origin` (`built-in`/`workflow`/`unknown`), `access` (`read`/`write`), `via` (`direct`/`gateway`/`stdio`), `actor` (sanitized `X-Spur-Actor`), `runId`, `wbs` | `[mcp] {tool} ok {durationMs}ms` | `outcome` |
| `mcp.tool.failed` | `tool`, `argKeys`, `durationMs`, `outcome`, `errorCode`, `error` (redacted), `origin`, `access`, `via`, `actor`, `runId`, `wbs` | `[mcp] {tool} failed {durationMs}ms` | `errorCode` |
| `mcp.resource.read` | `uri`, `durationMs`, `outcome`, `errorCode` | `[mcp] read {uri} {durationMs}ms` | `outcome` |
| `mcp.server.discovered` | `namespace`, `via`, `actor`, `durationMs` (diagnostic tier; once per `server/discover`) | `[mcp] discovered via {via} {durationMs}ms` | — |
| `mcp.tools.listed` | `toolCount`, `builtinCount`, `workflowCount`, `namespace`, `via`, `actor`, `durationMs` (diagnostic tier; once per `tools/list`) | `[mcp] listed {toolCount} tools {durationMs}ms` | — |
| `mcp.resources.listed` | `resourceCount`, `via`, `actor`, `durationMs` (diagnostic tier; once per `resources/list`) | `[mcp] listed {resourceCount} resources` | — |
| `auth.denied` | `surface`, `reason`, `path` | `[auth] {surface} denied ({reason})` | `reason` |
| `a2a.message.received` | `member`, `messageId`, `requestKey`, `outcome`, `inboxMessageId` | `[a2a] {member} received {messageId} ({outcome})` | `outcome` |
| `a2a.task.cancelled` | `member`, `taskId`, `runStopped` | `[a2a] {member} cancelled {taskId} ({runStopped})` | `taskId` |
| `a2a.request.completed` | `direction` (`inbound`/`outbound`), `operation` (`card`/`send`/`get`/`cancel`/`subscribe`/`other`), `outcome` (`success`/`failed`/`refused`/`cancelled`/`unknown`), `durationMs`, `member`, `statusCode`, `reason` (`credential`/`unreachable`/`timeout`/`invalid_response`, failures only) | `[a2a] {direction} {operation} ok {durationMs}ms` | `outcome` |
| `decision.success` | `decisionId`, `value`, `confidence`, `maker` | `[decision] {decisionId} answered {value}` | `value` |
| `decision.failure` | `decisionId`, `reason`, `fallbackValue`, `confidence`, `maker`, error | `[decision] {decisionId} fell back ({reason})` | `reason` |
| `decision.end` | `decisionId`, `durationMs`, `value`, `source`, `reason`, `maker`, `confidence` | `[decision] {decisionId} finished via {source}` | `reason` |
| `decision.rejected` | `decisionId`, `errorKind`, `message`, `maker` | `[decision] {decisionId} rejected ({errorKind})` | `errorKind` |
| `decision.outcome` | `decisionId`, `invocationId`, `outcome`, `source` | `[decision] {decisionId} outcome {outcome}` | `outcome` |
| `evolution.promoted` | `proposalId`, `trialId`, `targetPath` | `[evolution] promoted {targetPath} ({proposalId})` | – |
| `evolution.rollback` | `proposalId`, `trialId`, `targetPath` | `[evolution] rolled back {targetPath} ({proposalId})` | – |

The deterministic gate compares matrix event names with `SYSTEM_EVENT_CATALOG` in both directions and validates each
resolved catalog entry has non-generated description text, an explicit field list, a summary function, and exactly one
outcome support branch. It does not generate TypeScript or Markdown from the other side.

`strategy.changed` has two producer paths, both through `StrategyRuntime.setStrategy`
(`packages/app/src/services/strategy-runtime.ts:262`): an explicit strategy change, and the
serve-start reconcile of the declared `agent.fleet.strategy` (`apps/server/src/serve.ts:741`). The second
path is why the reconcile reads before it writes — a restart with an unchanged declaration must not
mint a version or a wake fact (0859).

## 12. J91 table-legibility overlay (built — ADR-073/074; task 0605)

This matrix stays the per-event SSOT for tooltip fields and outcome. J91 overlays three table-cell
rules without adding events:

1. **SUMMARY** for `workflow.*` uses `{workflowName}` and `{nodeLabel}` only; `{nodeLabel|kind}` in
   §11 action rows becomes `{nodeLabel}` (kind moves to `presentation.actionLabel`).
2. **Retain vs fields.** Presenters may declare `retain` paths that join the metadata allow-list
   without occupying a tooltip slot. `workflow.action.*` retain `metadata.agent`, `metadata.role`,
   and `routing.executor`.
3. **Table projector** emits `correlators` / `actionLabel` / `agent`. Shapes:
   [`system-events-human-table.md`](system-events-human-table.md).

## Caller attribution and auth events (task 1656 R2)

`coordination_runs` gains nullable `caller_id` (the verified sender/principal) and `worker_caller_id`
(the pull worker that completed it); historical rows stay NULL as unknown identity. `auth.denied`
carries the surface, structural reason and path; `auth.granted` is emitted for a verified scoped caller
with `callerId`, surface and path. Tokens and hashes never enter events, receipts or logs.
