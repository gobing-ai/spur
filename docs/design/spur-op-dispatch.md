---
kind: design
title: SpurOp — typed fleet operations over A2A
status: implemented
created_at: 2026-12-13
updated_at: 2026-12-31
related:
  - docs/features/G84_spurop-typed-fleet-operations-over-a2a-for-task-and-feature-driven-execution.md
  - docs/00_ADR.md#adr-161-fleet-work-travels-as-a-registered-spurop-over-the-one-a2a-task-service
  - docs/features/G85_one-operation-core-behind-cli-rest-mcp-a2a-and-gtd.md
  - docs/00_ADR.md#adr-163-one-operation-catalog-behind-every-surface-with-direct-and-agent-work-execution
  - docs/design/unified-mcp-a2a-orchestration.md
  - docs/design/a2a-member-transport.md
  - docs/design/fleet-orchestration-lanes.md
  - docs/design/inter-agent-control-plane.md
  - docs/reports/2026-12-13-fleet-orchestration-readiness.md
tags: [G84, G85, agent, a2a, fleet]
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
feature-driven work on local and remote members. Sections 1–5 are implemented (tasks 1580–1586)
except where a passage names later work. Section 6 designs the operation catalog that will own these
rows (G85); it is not implemented.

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
| `task.publish` | `Publish the approved result of task {id}.` | external | never claimed by Spur; needs external confirmation |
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
  A managed pull member may take a `code` row when its trusted policy names that operation exactly;
  a wildcard is not enough, and the member owns its own tree.
  Corpus and none rows pass. Local in-project sends are unchanged (a non-lane GTD `task.run` must
  not be refused).
- **Plain text:** to retain plain-text requests, including `bot_agent_send`, add `text.request` to
  `agent.fleet.policies.<policyRef>.operations` for each intended managed recipient. Wildcards do
  not grant this permission. Accepted text grants no typed operation.
- **Publication:** an `external` row requires both an exact policy grant and an approved decision.
  Unmanaged members have no grant, so approval alone cannot authorize publication. HTTP and MCP
  cannot supply the approval today and refuse every `task.publish` request.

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
- **Auth posture (document only).** Name the operator token variable in `server.auth.tokenEnv`
  (shipped default `SPUR_MCP_TOKEN`) and keep `server.auth.localApi` at its `require` default; the
  unified token authenticates A2A and MCP, and uncredentialed external calls are refused.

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

## 6. Operation catalog (G85, ADR-163) — pilot landing

Shipped by G85. Section 6.5 describes the isolated parity and live GTD checks.

The catalog module (`packages/app/src/services/operation-catalog.ts`) with the closed
list, `findOperation`, `renderOperationCommand`, `checkOperationSurface` and the `task.transition`
row; `SPUR_OP_REGISTRY` derived from its `agent-work` rows; the Board `run`, `refine`, `verify` and
`evaluate` actions and the planning, readiness and handoff callers rendered from it; `verify` and
`review` render with `--auto` and `--tasks`. The registry table in §4.2 still describes the rows;
its source of truth is the catalog.

### 6.1 Catalog

`packages/app/src/services/operation-catalog.ts` holds one closed list. The agent-work rows of §4.2
move there and `SPUR_OP_REGISTRY` becomes its `agent-work` rows only, so direct operations never reach
`accepts` globs, Agent Card skills or the inbox, and the A2A wire form and its
validators stay in `spur-op.ts`.

| Field | Meaning |
| --- | --- |
| `id` | `task.run`, `task.transition`, … |
| `kind` | `agent-work` or `direct` |
| `effect` | `read`, `corpus`, `code` or `external` |
| `input`, `result` | Zod schemas; a refusal names the operation or field |
| `surfaces` | Closed list of `cli`, `rest`, `mcp`, `a2a`, `gtd`, `pipeline` |
| `command`, `flags`, `vars`, `done`, `role` | Agent-work rows only, as in §4.2 |
| handler | Direct rows only; agent-work rows go to their existing starter (§6.3) |

| Refusal | When |
| --- | --- |
| `op.unregistered`, `op.invalid` | As today, before any write |
| `op.surface-denied` | The calling surface is not listed; checked before the handler |

`internal` is derived: a row that does not list `a2a` is refused on the inbound HTTP route, which keeps
its published reason `OP_INTERNAL`.

**One command text.** `task.verify` and `task.review` render with `--auto`, because every catalogued
caller is unattended. `task.review` names its task with `--tasks`, since the positional form is
deprecated. The Board actions `run`, `refine`, `verify` and `evaluate` (→ `task.review`)
render from the catalog. `plan`, `decompose` and `brainstorm` stay in the action maps, uncatalogued.
The web bundle cannot import `packages/app` (ADR-021), so its one retry string stays and a check
compares it with the catalog.

### 6.2 Call context

Landed (task 1685): `operation-context.ts` (type, `parseOperationContext`, `resolveOperationContext`), `SPUR_OPERATION` registered as an internal env var and set beside `SPUR_ROLE`/`SPUR_SPEC_ID`, the run row's `$.operation` stamped at creation, the REST job payload carrying it, the MCP foreground run option and background launcher variable, and the member loop building it from one claimed row. Idempotency stays with the inbox `requestKey`.

`{ operationId, op, target, origin, caller, idempotencyKey?, parentOperationId? }`

- **Minting.** A2A and GTD use the inbox message ID as the operation ID. Every other start mints one.
- **Children** receive the context in one environment variable, `SPUR_OPERATION`, set at the same
  seam as `SPUR_ROLE` (`agent-run-executor.ts:140`).
- **Inheritance.** Starting the same `op` on the same `target` reuses the inherited ID. Any other
  operation mints its own ID and records the inherited one as `parentOperationId`. One request is
  therefore one distinct operation ID, however many runs it starts.
- An in-process start (foreground MCP) passes the context as a run option. A server never adopts its own
  inherited variable as a caller's.
- A turn that merges several messages gets no context.
- A malformed inherited value is ignored with a warning that does not echo it; it never blocks a run.
- MCP mints a `task.run` context only for the task pipeline. Another workflow given a `wbs` gets none.
- The context is lineage, not authorization. Claims, tokens and write fences still decide access.

### 6.3 `task.run` (agent work)

Landed (task 1685): a task-pipeline start with a claimed `wbs` records the `task.run` context on `runs.metadata_json.$.operation` at creation — CLI/host, MCP (foreground option, background `SPUR_OPERATION`) and the REST task action (minted at enqueue); A2A and GTD use the inbox message id as the operation id. A dry run records none.

| Entry point | Existing starter | Identity recorded on |
| --- | --- | --- |
| CLI, host session | `spur workflow run` on the task pipeline with `wbs` | `runs.metadata_json.$.operation` |
| MCP | `sp_workflow_run`, foreground or background | same |
| REST | task action → `task-action` job → agent subprocess | job payload, then the nested run |
| A2A, GTD | `A2aTaskService.send` | `inbox_messages.op` and message ID, then the nested run |

- The run identity is written when the row is created, with the definition digest
  (`workflow-run-recording.ts:270`), so a paused or crashed run still has it. It is immutable.
- It applies when the workflow is the task pipeline and a `wbs` is claimed, including one inherited by a
  rerun; a rerun is a new run and resolves its context like any other start.
- Done is always `evaluateSpurOpDone`. A queued job, an ended turn or a finished run is not done.
- **Idempotency** stays with the inbox `requestKey`, which already replays or refuses. CLI, REST and
  MCP accept no key today; adding one is a public-surface change and is not part of G85.

### 6.4 `task.transition` (direct)

Landed (task 1686): `task-transition-op.ts`, called by `spur task update`, the REST transition route
and `sp_task_transition`.

One handler assembles the claim, structural and verdict checks around `transitionTaskGuarded`.
Transports pass input and context only.

- The CLI keeps its lifecycle adapter, `--force-done` and `--verdict-dir`; these are explicit
  handler inputs, and the structural check still runs once.
- The claim is checked once, in the handler, with the caller's token and identity, so a claim
  holder's own transition is not refused by a second check that lacks the token.
- One shared mapping turns `already-claimed` into `CONFLICT` and other claim codes into `GUARD_DENIED`
  on all three surfaces. REST returns 409 for both, with the code in `error.code`. The CLI sends no caller identity.
- REST has no token field; a live claim refuses it, as today.
- The operation context is added to the existing `task.transitioned` event as `data.operation`. No inbox row is written.

### 6.5 Acceptance proof

Landed (task 1687): `apps/server/tests/operation-parity.heavy.test.ts` starts each operation through
its real transport in an isolated project with a file database and stub agents.

- `task.run` goes through CLI, REST, MCP, A2A and GTD. `task.transition` goes through CLI, REST and
  MCP: one accepted move, `done` without a verdict, and a move on a task someone else has claimed.
- Each row in `.spur/run/operation-parity.json` is `{ op, case, surface, effect, refusalCode, record }`.
  `effect` is what changed on disk, and `record` is read from the stored run or event.
- A difference fails and names the surface and field. Two runs in fresh projects give equal rows.
- Exit codes, HTTP statuses and message wording belong to the transport and are not compared.
- The Board job resolves its agent from the project's `agent` config and roles, as the CLI does. The proof
  checks that REST, A2A and GTD each prompted the configured agent once.

The live GTD check runs a ready task with a real coder in a separate local project. It reads the
stored operation and its member run, observes the completion predicate before landing, and reads
the A2A task projection after the landed corpus reaches `done` with a PASS verdict. Task 1687
records the run evidence for R12.

### 6.6 Tradeoffs

- **One environment variable, not a lookup by parent run:** works for host and subprocess children
  without a database read. The member loop sets it per turn. A turn Spur does not launch, such as one on a
  remote A2A peer, receives none and keeps only its message ID.
- **No key on CLI, REST or MCP:** a repeated call there starts a new operation. Existing claims
  prevent two writers on one task.

### 6.7 Remaining duplication (G86)

Checked against the code on 2026-12-22, after the two pilots were chosen. Only shown duplication migrates.

| Operation | Finding | Action |
| --- | --- | --- |
| `feature.transition` | Two enforcers of one graph: in-process on the server, lifecycle adapter on the CLI. Server sync uses neither | Migrate |
| Task claim (`todo → wip`) | The CLI applies the `wip` check; the server does not. Of its three wirings, one claims and two only check claims | One server wiring |
| `task record --transition` | CLI only. It checks the claim token and requires PASS for `done` | Keep |
| Task and feature create | Every surface calls the same service. Only the CLI starts ready preparation, by design | Keep |
| `plan`, `decompose`, `brainstorm` | One caller each (Board) | Keep |

`feature.transition` is a direct row for `cli`, `rest` and `mcp`. Its handler receives one enforcer:

- **CLI:** the lifecycle adapter already inside the write service, which also runs verification on
  entering `verifying`. The handler only requires that it exists and commits once; calling it directly
  would run verification twice.
- **Server:** the in-process guard, which refuses `verifying` and names the CLI command (ADR-021).

An unresolved graph is a refusal on both. Every feature sync hop uses the handler, so a REST or MCP
sync can no longer write `verifying`. Sync reads receipts from the same run directory and run store as
the transition. A task change that reopens a `verifying` feature uses the handler too.

Landed (task 1691): `transitionFeatureOperation` in `packages/app/src/services/feature-transition-op.ts`.
The parity proof in §6.5 covers `feature.transition` over CLI, REST and MCP: an accepted move, an
undeclared edge and `done` without a receipt.

A claim stays outside the catalog: it is one guarded
`task.transition` hop with a lease, and it is refused when the readiness check is unavailable.

Landed (task 1692): the server builds one claim service, `ServerContext.claimService()` in
`apps/server/src/context.ts`, and both MCP modules use it. `sp_task_claim` refuses an unready task
with `GUARD_DENIED`, where it used to succeed; the CLI already refused and now reports the same code
in its JSON error envelope. The task stays `todo` and no claim is left. The parity proof in §6.5
compares a ready and an unready claim over CLI and MCP.
