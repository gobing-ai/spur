---
kind: design
title: SpurOp — typed fleet operations over A2A
status: proposed
created_at: 2026-12-13
updated_at: 2026-12-13
related:
  - docs/features/G84_spurop-typed-fleet-operations-over-a2a-for-task-and-feature-driven-execution.md
  - docs/00_ADR.md#adr-161-fleet-work-travels-as-a-registered-spurop-over-the-one-a2a-task-service
  - docs/design/unified-mcp-a2a-orchestration.md
  - docs/design/a2a-member-transport.md
  - docs/design/fleet-orchestration-lanes.md
  - docs/design/inter-agent-control-plane.md
  - docs/reports/2026-12-13-fleet-orchestration-readiness.md
tags: [G84, agent, a2a, fleet]
---

# SpurOp — typed fleet operations over A2A

## 1. Issue and scope

The fleet already has one dispatch plane, `A2aTaskService` (G81, ADR-160). What it carries is
still untyped:

- **GTD sends free text.** A whole-task dispatch is `/sp:dev-run <wbs> --auto` plus an English
  lane instruction (`packages/app/src/services/strategy-runtime.ts:666`). The receiving agent must
  read the prose correctly; the readiness pilot showed a fleet-assigned task whose review stage was
  not fleet-adjudicated.
- **Stage dispatch sends a local path.** The typed work item is written to a sidecar file and the
  message names its path (`packages/app/src/workflow/fleet-work-item.ts`). A peer on another
  machine cannot read it.
- **There is no per-instance action control.** A sender cannot pin one action to one instance, and
  a receiver cannot declare which actions it takes.

Feature G84 introduces **SpurOp**: one registered operation primitive for task- and
feature-driven work on local and remote members. This design is **proposed**; nothing below is
implemented unless marked.

## 2. Context and constraints

- `A2APart` already admits `{ data, mediaType? }` (`a2a-task-mapping.ts:36`), but the inbound HTTP
  route reads text parts only (`apps/server/src/modules/a2a/index.ts:248`). Typed **output**
  artifacts already exist (`spur.delegation-result/v1`, `spur.handoff/v1`, ADR-160); SpurOp is the
  matching typed **input**.
- Fleet members already carry `a2a:` (Agent Card host or URL), `project`/`member`, `authEnv` /
  `tokenCommand` (`packages/config/src/index.ts:540-577`). Cross-machine addressing needs no new
  field.
- The Agent Card already lists one role skill per member (`a2a-task-service.ts:684`) and the
  write-fencing extension when a lane exists.
- Capability preflight before enqueue already shipped (G761 task 1575).
- Constraints: reuse `/sp:dev-*` slash commands as the execution contract; reuse the corpus as the
  definition of done; no new table, transport, SDK, or pipeline FSM change (ADR-160 out-of-scope
  list stands). A new `(type, action)` row is a public surface (ADR-051 consent).

## 3. Solution

```text
sender (GTD tick | pipeline stage | MCP | CLI)
  │  build SpurOp ──► registry.validate(type, action, payload)      ✗ → refuse, nothing enqueued
  │  resolve target: `to` pinned  |  role + capability + accepts filter
  ▼
A2aTaskService.send(member, message{ parts: [text summary, data: SpurOp] })
  │  local: in-process inbox row       remote: HTTP POST message:send (card URL from `a2a:`)
  ▼
receiving A2aTaskService.send (before any inbox write)
  │  accepts(type.action)?  cross-machine && row mutates code && !writeFenced?  ✗ → refused, nothing enqueued
  │  body := render(row, op) → `/sp:dev-run 1579 --auto --continue`; op JSON kept in inbox_messages.op
  ▼
agent turn (existing member drain, unchanged) ──► A2A task terminal state  (= turn finished)
  ▼
A2A task projection evaluates row.done against the corpus → metadata.opDone (= work done)
```

**Ownership.**

| Concern | Owner |
| --- | --- |
| Envelope schema and registry table | `packages/app` (new `spur-op.ts`), exported type in `packages/contracts` only if a transport needs it |
| Validate, resolve, send, read state | `A2aTaskService` (unchanged plane) |
| `accepts` enforcement, rendering | `A2aTaskService.send` at enqueue (drains consume the rendered body unchanged) |
| Done evaluation | the A2A task projection (`metadata.opDone`), through existing task status / `readVerdict` / task check services |
| HTTP binding | `apps/server/src/modules/a2a` — reads the data part and passes the row's `work` to the existing mutation guard |
| Storage | one additive nullable `inbox_messages.op` column (next migration); part of the request-key sameness check. No new table |

## 4. Contract and compatibility

### 4.1 Envelope

```ts
interface SpurOp {
    schema: 'spur.op/v1';   // same convention as spur.handoff/v1
    to?: string;            // local member id or fleet peer alias; absent = resolver chooses
    type: string;           // task | feature (registry-closed)
    id: string;             // task WBS | feature id
    action: string;         // registry-closed per type
    payload?: {
        flags?: Record<string, string | boolean>; // only flags the row declares
        vars?: Record<string, string>;            // workflow vars, e.g. deferFeatureSync
        workItem?: FleetWorkItem;                 // stage dispatch only (replaces the sidecar path)
    };
}
```

- Carried as an A2A data part with `mediaType: application/vnd.spur.op+json`, plus a text part
  (`task.run 1579 → /sp:dev-run 1579 --auto`) for non-Spur readers.
- **Not in the body:** project (the A2A route is the address), request id (A2A `messageId` stays the
  idempotency key, `a2a:<instanceId>:<messageId>`), status (A2A task state).
- The operator's draft used `v: 1`; `schema: 'spur.op/v1'` keeps one convention with existing
  typed artifacts.

**Landed (task 1580):** `packages/app/src/services/spur-op.ts` owns `SPUR_OP_SCHEMA_ID`,
`SPUR_OP_MEDIA_TYPE`, `SpurOpSchema`, `SPUR_OP_REGISTRY`, `findSpurOpRow`, `validateSpurOp` and
`renderSpurOp`. `A2aTaskService.send` validates before admission, stores the rendered body plus the
op JSON (`inbox_messages.op`, migration `0064`), and the projection echoes the op as a data part and
`metadata.op`. Inbound HTTP accepts the data part (text optional beside it), refuses an `internal`
row, and answers `400 INVALID_ARGUMENT` for `op.unregistered` / `op.invalid`. Targeting (`to`,
`accepts`) and done evaluation are tasks 1581/1582.

### 4.2 Action registry (initial rows)

| type.action | Renders to | Mutates | Done when |
| --- | --- | --- | --- |
| `task.run` | `/sp:dev-run {id} --auto [--continue]` | code | task status `done` and a PASS verdict |
| `task.refine` | `/sp:dev-refine {id} --auto [--depth <v>]` | corpus | `spur task check {id} --as todo` passes |
| `task.verify` | `/sp:dev-verify {id}` | corpus | verdict artifact for `{id}` reads PASS |
| `task.review` | `/sp:dev-review {id}` | corpus | task `## Review` section non-placeholder |
| `feature.refine` | `/sp:dev-refine --all --feature {id} --auto [--depth <v>]` | corpus | no task of `{id}` left in `backlog` (`feature check` passes even when every task is unrefined) |
| `stage.run` | stage work item (pipeline-internal; refused over HTTP) | code | parent pipeline guard (unchanged) |

- Unknown pair, undeclared flag, or a non-string var → refused **before** enqueue (no inbox row,
  no coordination run).
- Adding a row requires operator consent (ADR-051); the table is the only place a new action lands.
- `feature.run` is intentionally absent. `/sp:dev-run --all --feature <id>` exists; adding the row still needs operator consent.

### 4.3 Targeting and acceptance

- **Pinned:** `to` resolves through the existing member-address resolver (local id or peer alias;
  peers use `a2a:` / `project`+`member`). A refusal fails the op; it never reroutes.
- **Selected:** no `to` → existing role and capability resolution, then the `accepts` filter.
  Skipped members are named in the resolution diagnostic.
- Send a typed initial request to the authenticated project route `POST /a2a/message:send`.
  A pin resolves a local ID or instance ID. Without a pin, the registry supplies the role and
  selection checks the member's executor or peer address, allowlist, and any required write
  fence. The response's `routing.member` identifies the member for subsequent GetTask or
  continuation calls, and `routing.skipped` explains rejected candidates. A project message ID
  keys one inbox request even if a replay resolves a different member.
- The existing member-addressed route rejects a pin for a different member. When a local alias
  resolves to a peer, the outbound member URL carries that address and the peer receives the
  typed operation without the sender's local alias. Peer credentials come from the declared
  `authEnv` or token command.
- **`accepts`** (new optional fleet-member field): glob list over `type.action`, e.g.
  `["task.*"]`. Absent = today's behavior (accepts every registered row) for compatibility.
  Advertised as Agent Card `skills` (one per accepted row); senders may pre-filter on the card; the
  receiver check is authoritative.
- **Remote mutation guard:** on the two cross-machine paths (inbound HTTP and the remote-member
  turn) a `code` row maps to `work: {requireDiff: true}` and the existing `a2aMutationReason`
  refuses it unless the target is write-fenced; remote members are never fenced until task 1579.
  Corpus and none rows pass. Local in-project sends are unchanged (a non-lane GTD `task.run` must
  not be refused).

**Landed (task 1581):** `acceptsRow`, `workForRow`, `opSkillId`, `validateAcceptGlobs` and
`parseStoredSpurOp` live in `spur-op.ts`; `FleetMemberSchema.accepts` is validated at fleet load; the
served address and the resolved member both carry it; `A2aTaskService.send` refuses `op.not-accepted`
before the write and `card()` advertises one `spur.op:<type>.<action>` skill per accepted,
non-internal row. The wire answers `400 OP_NOT_ACCEPTED` before the mutation guard, and
`400 OP_NOT_WRITABLE` for a `code` row on an unfenced member; the remote turn derives the same work
shape when the caller passed none and forwards the stored public operation beside the text. GTD selection and `resolveMembers` skip a non-accepting member and
name it (`member-does-not-accept`, or `no candidate accepts <row>`).

### 4.4 Done

An A2A terminal state reports only that the turn ended. The A2A task projection evaluates the
row's done condition on read and reports `metadata.opDone: turn-finished-not-done` until it holds
in the corpus; an evaluation error never reports `done`. No new receipt schema.
For a remote member, the corpus check runs against the receiver's reported task state until 1579
binds an exact commit.

**Landed (task 1582):** `evaluateSpurOpDone(op, deps)` in `packages/app/src/services/spur-op.ts`
reads the row's condition through injected readers (`taskStatus`, `taskReady`, `verdictPass`,
`reviewWritten`, `featureHasBacklog`). The A2A task projection evaluates it lazily whenever a stored
op task is `TASK_STATE_COMPLETED` and sets `metadata.opDone` (`done` |
`turn-finished-not-done`) plus `metadata.opDoneDetail` naming the observed fact. An evaluation error,
an unreadable reader and a context without readers all leave the task not-done (or carry no
`opDone`), never `done`; no evaluation is persisted, so a task that lands later flips on the next
get. Verdict-backed operations prefer the current run artifact and read the task's recorded
Testing verdict when that artifact is absent, as it can be after a task lands in another checkout.

### 4.5 Migration

| Today | After |
| --- | --- |
| GTD body `/sp:dev-run <wbs> --auto` + prose lane line | `task.run` SpurOp, `payload.vars.deferFeatureSync="true"` |
| Stage message naming a sidecar path | `stage.run` SpurOp with `payload.workItem` inline (input only; routing/result files stay local until 1579) |
| Text-only inbound message | still accepted (legacy path) for one release; logged as untyped |

**Landed (task 1583):** GTD (`strategy-runtime.ts`) builds the `task.run` op and sends
`renderSpurOp(op)` as the body, so the text a member reads is byte-identical to the pre-1583 string
while the inbox row carries the typed op. `writeFleetWorkItem` returns the envelope it wrote,
`agent-run.ts` passes it to `dispatchToFleet`, and `dispatchToMember` attaches it as
`stage.run` + `payload.workItem`; `runFleetWorkItem` prefers that payload and falls back to the
sidecar, with the removal condition on the fallback comment. A stage op is only sent on the local
dispatch path — `stage.run` stays refused over the inbound HTTP route (1580 R4).

### 4.6 Readiness follow-ups carried by G84

- **Fleet as default delegated surface.** With `agent.fleet.enabled` and no `executor` var,
  `agent.run` selects `fleet`; `host` stays explicit; subprocess stays for fleet-less projects.
  Staged: default flip first, subprocess-path removal later and separately consented.
  **Landed (task 1584):** `fleetDefaultExecutorVar` in `workflow-run-vars.ts` is merged at the
  run-ops var seam beside `agent.default`; it injects nothing when the caller set `executor`/`agent`,
  when `SPUR_SPEC_ID` marks a process already inside a member, or when the fleet is off/undeclared.
  The injected value lands in the run's persisted `effectiveVars`, so the choice is auditable.
- **Durable pipeline handle.** Shipped by task 1578: `sp_workflow_run` with `background: true`
  returns the run handle at acceptance; observation is `workflow status` / `trace`.
- **Reviewer eligibility before lane claim.** GTD holds a P0/P1 task when no fresh,
  distinct-profile reviewer is eligible, before opening a lane or claiming a slot.
  **Landed (task 1586):** `freshReviewerAvailable(members, coder)` in `fleet-dispatch.ts` is the one
  predicate (ADR-121 freshness + a different executor profile from the coder); `resolveMembers` uses
  the same freshness filter, and GTD admission holds a P0/P1 task with `reviewer-unavailable`
  (detail names each candidate and why it failed) before the lane opens or a slot is claimed. The
  picked member returns to the idle pool. An empty reviewer roster also blocks P0/P1 write lanes.
  P2/P3 tasks and lane-less fleets keep today's admission.
- **Precheck rerun safety.** Shipped by task 1577: `precheck` declares `resumeRerun: true` and each
  side effect is guarded.
- **Auth posture (document only).** Set `SPUR_A2A_TOKEN` / `SPUR_MCP_TOKEN` and turn
  `allowUnauthenticated` off; with it on and no token, any local process can enqueue work.

## 5. Tradeoffs and open questions

- **Why a closed registry, not free payload:** a free `{type, action, payload}` is an RPC that
  bypasses public-surface consent and receiver-side safety. The registry keeps mutation class and
  done condition next to the command.
- **Why globs, not a bitmask:** new types do not renumber anything.
- **Why no central instance registry:** the sender's peer alias plus the card URL is unique enough;
  revisit if more than a handful of machines join.
- **Rejected:** CloudEvents adoption (event spec, A2A already supplies id/time); a new A2A table;
  an external A2A SDK.
- **Open:** the exact `task.review` done signal (section presence vs review verdict artifact) —
  settle in the registry task. Whether `feature.run` maps to a batch `/sp:dev-run` — settle when a
  feature-scoped flag is confirmed.
