---
kind: design
title: Named-agent dispatch with A2A as a hidden member transport
status: accepted
created_at: 2026-11-14
updated_at: 2026-12-26
related:
  - docs/features/G8_a2a-outbound-executor-edge-for-workflow-agent-run.md
  - docs/features/G9_cross-machine-fleet-spur-serve-speaks-a2a.md
  - docs/plans/2026-11-14-a2a-agent-orchestration-brainstorm.md
  - docs/design/inter-agent-control-plane.md
  - docs/design/fleet-task-turn-execution.md
  - docs/features/G81_a2a-task-as-the-single-agent-dispatch-contract-over-the-inbox.md
  - docs/design/fleet-config-declaration.md
tags: [a2a, agent, fleet, dispatch]
---

# Named-agent dispatch with A2A as a hidden member transport

## 1. Issue and scope

Two problems, in the operator's order of importance:

1. **Fleet is too heavy for daily use.** A dispatch needs `spur self serve` running, a started member
   (`spur agent start <spec-id>`), and a model of spec ids, occupants, roles, executors, strategy and
   guests. This repository's own `.spur/config.yaml` ships `agent.fleet.enabled: false`.
2. **Spur cannot reach an agent it does not run itself** — another machine, another project, or an
   agent without a native driver.

This design is **accepted** for features G8 and G9 under ADR-148. The G9 listener (§3.5) is built;
task 1333 landed the named-member rung and the default cold fallback (§3.1, §3.2, §4.3), 1334 built
the A2A turn itself (§3.3), and 1335 hid the fleet plumbing verbs, so the sender half of G8 is in.
Task 1337 added the two-install proof and conditional write fencing (§3.5, §4.3).
The user learns one thing: *give a task to an agent by name*, manually or automatically.
How the work travels — warm inbox turn, Agent2Agent
(A2A) v1.0, or a cold subprocess — is Spur's choice and is never selected by the user.

Out of scope: replacing the inbox or the fleet dispatcher; routing same-machine members over A2A;
push notifications, gRPC/JSON-RPC bindings; new `spur` nouns or verbs
(four plumbing verbs are hidden from default help, none removed);
pipeline performance work (done in 0.4.34–0.4.35; the real-agent baseline is task 1331, P3, and
blocks nothing here).

## 2. Context and constraints

- **One dispatch plane, one receipt.** `A2aTaskService`
  (`packages/app/src/services/a2a-task-service.ts`) writes one keyed inbox request and projects the
  `coordination_runs` receipt as an `A2aTaskOutcome`; the retired `FleetDispatcher` was folded into
  it by G82 1545. Uncertainty is the `metadata.outcome` marker (`not-started` | `outcome-unknown`):
  a timeout is `outcome-unknown`, and only a definite `failed`/`not-started` allows a retry or
  fallback (ADR-126 A4).
- **The inbox is the ledger, not just a pipe.** It gives idempotent delivery (`request_key`), claim
  leases and a durable receipt (ADR-143). A2A defines none of these, so A2A sits *under* the inbox as
  a delivery hop, not beside it.
- **A member turn is already pluggable.** The member loop drains the inbox and runs one turn through
  `ts-ai-runner` (`packages/app/src/services/agent-loop-service.ts`, ADR-145).
- **Local cold fallback is the default.** A definitely unavailable local member can drop to its
  subprocess executor unless the run explicitly selects a different fallback policy
  (`packages/app/src/workflow/actions/agent-run.ts`).
- **`a2a server --exec` cannot front a local agent well.** It spawns `sh -c` per request with the
  message on stdin, keeps tasks in memory, has no session reuse and listens on TCP only
  (`vendors/a2a-cli/internal/localsrv/serve_exec.go`). For same-machine members it is strictly worse
  than the warm inbox turn, so local members stay on the inbox.
- **Native client.** Remote members use `A2aHttpClient` over Bun fetch; Spur does not require an
  external `a2a` binary. Independent interoperability tests may use an external client.

## 3. Solution

### 3.1 What the user sees

```yaml
agent:
  fleet:
    members:
      - { id: coder,    executor: codex }                  # a local agent
      - { id: reviewer, a2a: http://mac-mini.local:3008 }  # any A2A v1.0 agent
```

```bash
spur agent run --agent coder "/sp:dev-run 1332 --auto"   # manual
spur agent status                                         # who is busy, who is idle
```

Automatic dispatch keeps its existing entry points: a workflow step or `/sp:dev-run --all` naming a
member, and the `gtd` strategy for tasks tagged `fleet:auto`. Nothing in these commands names a
transport, a surface or a daemon.

### 3.2 Delivery ladder (Spur's choice, per dispatch)

```text
dispatch to <member>
  ├─ member is live under spur self serve      → keyed inbox request → warm turn          (today's fleet)
  ├─ member declares `a2a`                → keyed inbox request → A2A turn           (new)
  │                                         or, with no serve, the A2A turn in-process
  └─ member is local and not live         → cold subprocess with the member's executor (default-on)
every rung ends in the same receipt, gates and trace
```

The third rung is the daily-use fix: a dispatch with no daemon running works, slower, instead of
failing. `spur self serve` becomes an accelerator, not a prerequisite. The ladder falls through only on a
definite `not-started`; it never re-dispatches after `outcome-unknown`.

### 3.3 The A2A turn

A member with `a2a` is an ordinary fleet member whose turn driver is A2A instead of a local CLI:

```text
claimed inbox message (request_key K)
  │  native HTTP POST message:send
  │    {message:{messageId: K, role:'user', parts:[{text}]},
  │     configuration:{returnImmediately:true}}
  │  → taskId, contextId   ── stored on the coordination run BEFORE any wait
  │  native HTTP GET tasks/<taskId>   every pollMs until terminal or deadline
  ▼
task state → run receipt (§4.2)
```

The native request carries `configuration.returnImmediately: true` and the caller's message ID.
The transport does not shell out or delegate message identity generation to an external CLI.

`A2aMemberTransport` (`packages/app/src/services/a2a-member-transport.ts`) is the only module that
owns card fetch, message send, task get and task cancel. With no `spur self serve`, the dispatch command
claims the just-enqueued message by id and runs that function in-process; a live member runs the same
function for its claimed messages. A stored `remote_task_id`/`remote_context_id` on the existing
`coordination_runs` row (migrations 0055/0056) suppresses `send` on every restart, and the loop's local
orphan reaper deliberately skips rows carrying a remote task id.

**Refresh on read (1396).** A turn's poll ends at `timeoutMs` (default 600 s) with
`outcome-unknown`; the row keeps its `remote_task_id`, and only a restarted live loop used to
re-attach. `A2aMemberTransport.refresh(runId)` closes that gap without a poller: for a `running` row
carrying a remote task id it performs exactly ONE `task get`, applies the §4.2 mapping, and writes the
receipt (completed → `exited`, failed → `errored`, still working → unchanged). It never sends, a
terminal row costs no network call, and a failure leaves the last known receipt intact with the cause
reported. `spur agent trace` calls it once per delegated row (and on every `--follow` poll) and renders
`member`, `remoteTaskId`, `remoteContextId`, `remoteState`, `remoteBranch` and `refreshError`; raising
the timeout would only move the cliff, so it stays at 600 s.

**Idea → task → feature chaining (G82 1548).** A planning run emits `spur.handoff/v1`
(`packages/app/src/workflow/handoff-schema.ts`, JSON Schema at `apps/cli/schemas/handoff-v1.schema.json`)
beside its Markdown report: `{schema, runId, featureId, ready[], recommendedNext, summary,
autoEligible}`. `idea-pipeline` then chains by `handoffMode` — `manual` stops at the report, `confirm`
asks once and dispatches on `yes`, `auto` (and the unset default under `--auto`) tags the READY tasks
`fleet:auto` so the running strategy dispatches them through worktree lanes; UNREADY tasks are never
tagged — their next step stays the refineall command in the report. On the other end,
`fleet-integration-queue` syncs each feature once after its last un-landed slice, and
`FeatureService.syncFeature` applies the multi-hop `verifying → done` transition when the verification
receipt passes.

**Typed artifacts, streaming, skills and the input bridge (G82 1547).**
- *Typed artifacts.* A completed run's files under `<runDir>/<runId>/artifacts/*.json` ride the task
  as A2A **data parts** (`{ data, mediaType: 'application/json' }`) beside the text answer, bounded to
  16 files of ≤256 KB each; a malformed or oversized file is skipped, never fatal. The sender copies
  a completed remote task's data parts into the DISPATCHING run's `artifacts/` directory
  (`<runDir>/<parentRunId>/artifacts/<artifactId>.json`), so a workflow reads a structured result
  instead of scraping a reply.
- *Streaming.* When a card advertises `capabilities.streaming`, the wait follows
  `POST /tasks/<id>:subscribe` (SSE); a closed or errored stream can fall back to polling.
  Preflight, credential helpers, fetch, response bodies and stream reads share the dispatch's
  absolute deadline and cancellation signal. A silent stream reserves time for polling; neither
  fallback nor a 401 token refresh resets the remaining budget. Expiry after acceptance preserves
  the task identity as `outcome-unknown`.
- *Skill matching.* A card's `skills[].id` / `skills[].tags` are an ADDITIVE selector beside the
  declared `role` (cached for 5 min). A declared-role match still wins on its own; an unreachable card
  yields no skills, so resolution never silently re-points a role dispatch.
- *Input bridge.* The transport does not cancel `TASK_STATE_INPUT_REQUIRED`; it persists the
  question/context and `agent.run` writes `.spur/run/<wbs>-question.md`, then enters the workflow's
  bounded escalation path while retaining the original writing lane. An answer carries the
  original protocol task/context, member, run and question round. The receiver validates those
  identities before enqueueing, and duplicate answers replay their durable request across restart.
  Local members use the nested member workflow's in-process resume port, preserving captured
  output and artifacts across repeated questions; only persisted remote members use HTTP.
  `TASK_STATE_AUTH_REQUIRED` still fails closed.

Historical findings: G82/G83 review (pruned; `git show fb7aa4581b^:docs/reports/2026-12-07-g82-g83-post-release-review.md`).

**Native HTTP+JSON client (G82 1546).** The transport speaks A2A v1.0 directly through Bun `fetch` —
`GET /.well-known/agent-card.json`, `POST /message:send`, `GET /tasks/<id>`,
`POST /tasks/<id>:cancel` — so no external `a2a` binary and no credential-helper file exist on the
send path. Auth is per request and per member: `authEnv` names an environment variable, or
`tokenCommand` is an argv executed WITHOUT a shell (Cloud Run OIDC, AWS STS, Vault — one uniform
mechanism, zero cloud SDKs). The resolved token is cached in memory for `TOKEN_TTL_MS` (5 min),
re-minted once on a 401, and redacted from every error string; nothing is written to disk. Card
discovery stays public, so the first request of a turn carries no credential.

Artifact text lands at `.spur/run/<runId>/a2a-result.md`, and both warm and in-process commands read it
back as the turn output.

**Proof.** `bun run a2a-member-e2e` drives a real remote Spur over HTTP+JSON: cold, live loop, real
workflow `agent.run`, timeout → orphan sweep → fresh-transport re-attach, missing auth, unreachable
card, doctor, and read-only refusal. Each run writes `docs/reports/a2a-member-e2e-receipt.json` (not kept in the tree).
Unit-level proof of the wire shape (paths, bearer header, token cache/refresh, redaction) is
`packages/app/tests/services/a2a-http-client.test.ts`, which runs against a real local HTTP server.

A restarted loop that finds a stored `taskId` reads that task; it never sends again. The same
function runs in-process when no `spur self serve` is up.

### 3.4 Ownership

| Piece | Owner | Note |
| --- | --- | --- |
| Member declaration | `FleetMemberSchema` in `packages/config` | gains `a2a` and `authEnv`; `a2a` and `executor` are mutually exclusive. `accepts` (optional, `<type>.<action>` globs) restricts which SpurOps the receiver takes; absent accepts every registered row, and a glob matching no row fails load (1581) |
| Name resolution | existing `--agent` resolution | a member id resolves before role/executor/binary |
| Ladder | The dispatch callers' unavailable-fleet branch | fallback to subprocess becomes the default for local members |
| A2A turn (HTTP calls + JSON parsing) | `A2aMemberTransport` and its native `A2aHttpClient` in `packages/app/src/services/a2a-member-transport.ts` | owns the HTTP binding and credential resolution |
| Write admission | the same transport (card extension) + `packages/app/src/workflow/fleet-dispatch.ts` (pre-enqueue gate) | mutating work is admitted only for a card declaring `urn:spur:write-fencing:v1`; an unreachable card is `unavailable`, never an exception |
| Remote task identity | existing `coordination_runs` row | `remote_task_id`, `remote_context_id` (0055/0056) |
| Readiness | `spur agent doctor` | per member: selected route, credential readiness, card reachability and protocol version; no external A2A binary probe |

No new table, verb, executor surface or contract DTO. `ExecutorDispatchSurface` keeps its three
values.

### 3.5 Phase 2 (feature G9): `spur self serve` speaks A2A — contract (task 1336, built)

Each declared, enabled member gets an Agent Card served by `spur self serve`; `SendMessage` becomes a
keyed inbox request (`messageId` → `request_key`) and `GetTask` reads `coordination_runs`. Two Spur
installs then form a cross-machine fleet with A2A as the only wire and the inbox as the ledger at
both ends, and any A2A client can hand work to a Spur member. A card extension lets a Spur member
declare that it fences its own tree, which lifts invariant 3 for that member (G8 side, built by 1337).

The listener is one `apps/server` module (`apps/server/src/modules/a2a/`) — a facade over
`InboxService` and `coordination_runs`, no new table and no second inbox writer (ADR-143).

| Surface | Contract |
| --- | --- |
| Switch | `server.a2a.enabled` (`SPUR_A2A_ENABLED`, default `false`); **off mounts no route at all**, so every path below answers 404 like any unknown path |
| Credential | `server.auth.tokenEnv` (`SPUR_AUTH_TOKEN_ENV`) names the environment variable holding the unified operator bearer token; `enabled: true` requires `tokenEnv` to be declared, because an enabled endpoint with no token can only reject everyone ([`packages/config/src/index.ts`](../../packages/config/src/index.ts)). G94 retired `server.a2a.authEnv` / `server.a2a.allowUnauthenticated` (rejected at config load). Only the NAME is configuration; the value is read at mount and never persisted, echoed, or logged. The shipped default leaves the A2A listener off; the token-required posture and its risk are documented in [`docs/install.md` §2.1](../../docs/install.md) (task 1588) |
| Card | `GET /a2a/members/<member>/.well-known/agent-card.json` — **the one public route**: it answers without a bearer token, because a sender must discover a member before it can hold or present a credential (1421 R3). Every other route on this table still calls `authorize` first and answers `401` + `auth.denied` without a token. The card carries protocol version `1.0`, `HTTP+JSON` as the only interface, `streaming: false`, `pushNotifications: false`, `capabilities.extensions` carrying `urn:spur:write-fencing:v1` (the member fences its own tree), and one `skills` entry derived from the member's declaration: `{id: role ?? 'general', name: role ?? 'general', description: purpose ?? <the card description>, tags: [role ?? 'general']}` — a member with no declared role still offers the `general` skill rather than an empty array (1421 R4). The advertised origin is `http://<x-forwarded-host><x-forwarded-prefix>` when BOTH headers are present, else `new URL(c.req.url).origin` — the gateway rewrites `host` to the upstream loopback authority, so without this the card advertises an ephemeral serve port that dies on the next restart (1395 R4). The upstream binds loopback only, so these headers can come from a local process, and they affect the advertised URL alone, never auth |
| Send | `POST /a2a/members/<member>/message:send` — `{message:{messageId, role, parts:[{text}, {data, mediaType:'application/vnd.spur.op+json'}]}}` → `{task}`. One inbox request, `kind: 'request'`, request key `a2a:<member>:<messageId>`; a repeated `messageId` with the same work replays the same task id, a different body or op is `409 ALREADY_EXISTS`. The text part is display-only beside a SpurOp and optional there; the receiver renders the registry row into the stored body (1580, [spur-op-dispatch.md](spur-op-dispatch.md) §4.1–4.2) |
| Project send | `POST /a2a/message:send` accepts the same envelope for an initial SpurOp and returns `{task, routing}`. `routing.member` identifies the member for follow-up calls. Routing uses either the explicit pin or the registered role and eligible members. The project message key prevents duplicate enqueue if a retry resolves a different member. The same bearer policy applies (1581, [spur-op-dispatch.md](spur-op-dispatch.md) §4.3). |
| Get | `GET /a2a/members/<member>/tasks/<id>` — the task id IS the inbox message id; state comes from the run receipt |
| Cancel | `POST /a2a/members/<member>/tasks/<id>:cancel` — records the cancel intent (`a2a-canceled-<messageId>`, so the state survives a restart). For a queued task (`SUBMITTED`, no run row), atomically claims and settles the inbox request `not-started` before any member loop claims it, returning `TASK_STATE_CANCELED` with `runStopped: false` and `0` `coordination_runs` rows (G81 R9 / 1515 R2). For a `WORKING` task with a `running` row, writes a RUN-scoped request `.spur/run/<runId>/cancel-requested` and waits up to 10s for that run's coordination row to leave `running` (1422); the member's keyed drain polls the file once a second and aborts its own spawned child through ts-runtime's process-group kill (**the member loop is never stopped**, so it claims its next queued request). `runStopped` reports whether the row actually cleared, and `a2a.task.cancelled` names the `runId` beside `member`/`taskId`/`runStopped`. A terminal task or claimed-without-run task is `400 FAILED_PRECONDITION` (`TASK_NOT_CANCELABLE`); a warm turn spawns nothing, so it answers `runStopped: false` rather than pretending |
| Errors | A2A envelope `{error:{code,status,message,details:[{@type:"type.googleapis.com/google.rpc.ErrorInfo",domain:"a2a-protocol.org",reason,metadata}]}}`; missing/wrong token is `401` with `WWW-Authenticate: Bearer` and **writes nothing** |
| member id | the member's inbox address `<projectSlug>-<memberLocalId>`; `FleetService.memberAddresses` resolves it from the declaration alone, so a member whose executor is globally disabled still has an address (its launch is a separate failure) |
| Forwarded identity | the gateway's `proxy` sets `x-forwarded-host` (the authority the client dialed) and `x-forwarded-prefix` (the matched project prefix) on every upstream request, and strips any inbound copy first (1395 R3). The card preserves HTTPS from `x-forwarded-proto` when the forwarded pair is present. For a direct-root request with no forwarded pair, the card uses the registered local project's canonical gateway base from `resolveProjectGatewayUrl`; only an unregistered/remote context falls back to the request origin (1444) |

An accepted CancelTask returns HTTP 200 with the task. Its `metadata.runStopped` matches the
cancellation event and is false if the run has not cleared by the end of the wait.

Receiver-side state mapping (the inverse of §4.2, `projectState`): a cancel intent outranks the
receipt (a stopped run exits `errored`, and the caller must still read `canceled`); then run row
`exited` → `COMPLETED`, `errored` → `FAILED` (with the reason as the status message), `running` →
`WORKING`; with no run row, inbox `claimed` → `WORKING`, `failed` → `FAILED`, else `SUBMITTED`.
`COMPLETED` carries the member's newest inbox reply on the thread as one text artifact and, when the
member works in a Git tree, `metadata.remoteBranch` naming that branch — the branch of the tree the
drain ran in, resolved with the agent loop's own rule `laneForRequestKey(...) ?? projectPath`
(`packages/app/src/services/worktree-lane-service.ts`). With lane mode on, inbound A2A work uses
the member's registered `lane/<local-id>` linked worktree. An absent lane refuses the request
before invoking an executor. A completed turn reports its branch through the A2A receipt and
the workflow trace. A project-addressed peer uses the target member from the declaration, even
when the caller uses a different local alias.

**CSRF exemption.** `/a2a/*` is exempt from the server's CSRF guard
(`apps/server/src/middleware/pipeline.ts`). Every A2A route carries a bearer check except the public
Agent Card — which is a read-only projection of declared identity — so the rule protects nothing
there, and it actively breaks
the client: the unmodified `a2a` CLI sends no `Content-Type` on `task cancel`, which is exactly the
shape `csrf()` rejects.

**Proof.** `bun run a2a-serve-e2e` drives a real `spur self serve` with the real `a2a` CLI
(`card get`, `send --async`, `task get`, `task cancel`) and writes
`docs/reports/a2a-serve-e2e-receipt.json`. The member loop itself is not run there — the
`completed`/`failed` arms seed the run rows a member writes; the two-install dispatch is G9 task
1337.

**Proof.** `bun run a2a-two-install-e2e` drives two real Spur homes plus a deterministic exec worker:
read-only dispatch with durable A/B records, the fencing card, an extension-free refusal, a wrong-token
refusal, fenced mutation with `metadata.remoteBranch`, a real workflow `requireDiff` stage, B down,
and B restart → re-attach with one send, plus a no-fetch/no-merge assertion. Receipt:
`docs/reports/a2a-two-install-e2e-receipt.json` (9/9).

### 3.6 Feature G81: the A2A Task as the single contract (built)

The A2A Task model becomes the contract for every dispatch. The A2A **wire** is still used only across
process trees (§5). One contract replaces the four member-facing ones: warm inbox turn, A2A turn, cold
subprocess and guest occupant.

```text
caller (StrategyRuntime · agent.run · spur agent run · Board A2A thread APIs)
  └─ A2aTaskService.send(card, message)          packages/app — idempotent on messageId
       ├─ local card  → InboxService keyed request → live member loop   (warm, ADR-145)
       │                                           → ephemeral one-task loop if none live
       └─ remote card → A2aHttpClient (native fetch) → remote Spur's A2aTaskService (its own inbox)
  get/cancel → coordination_runs receipt → A2A TaskState (+ runId, outcome-unknown|not-started, remoteBranch)
```

| Concern | Rule |
| --- | --- |
| Service | `A2aTaskService` in `packages/app` owns send/get/cancel/card and the receiver projection that lives in `apps/server/src/modules/a2a/projection.ts` today. The server module becomes HTTP binding only |
| Result | One mapping module produces A2A `TaskState` plus metadata. `outcome-unknown` never re-dispatches; `not-started` is the only state that may step to another member. It replaces `MemberDispatchResult`, `FleetReceiptStatus`, `A2aTurnResult` and `ReceiptExecutor` |
| Ephemeral member | `agent-loop-service` in one-task mode: claim, run the member executor, settle, exit. A non-zero exit becomes `FAILED` with the exit code, a timeout becomes `FAILED` with reason timeout, and partial work is kept. A crash mid-turn becomes `outcome-unknown` after the lease expires |
| Cost gate | Ephemeral p50 ≤ 1.10× cold p50 on `fleet-e2e-turn-perf`. Above that bound, the ephemeral loop runs the subprocess executor as an adapter behind the same contract |
| Removed | `fleet-guest-service`, the guest paths of `occupant-wait`, the hidden `agent join\|leave\|wait\|report` verbs (`report` restored as hook plumbing, task 1701), `agent-coordination-service` (folded into `InboxService`/`FleetService`), and the worktree batch prose |
| Kept | Inbox keyed requests and leases (ADR-143), warm turns (ADR-145), StrategyRuntime, lanes, the integration queue, write fencing (`urn:spur:write-fencing:v1`), and the public card / bearer-only routes |
| Interactive sessions | Use `spur agent run` or workflow dispatch for member work; the Board uses `a2a.threads.*`. Public message MCP tools and guest verbs are retired |
| Proof | The existing stub E2Es, `docs/reports/g81-ephemeral-turn-perf.json` (ephemeral p50 ratio `1.0337 <= 1.10`), and `docs/reports/g81-real-agent-a2a-receipt.json` (real `codex-cli` round trip: send, get, queued-cancel, replay). Both receipts are pruned; read them with `git show fb7aa4581b^:<path>` |

Failure modes:
- A duplicate `messageId` returns the same task.
- If a loop is killed after enqueue but before claim, the next live or ephemeral loop claims the task.
- A write-shaped task sent to a card without fencing is refused before enqueue.
- An unreachable remote card gives `not-started`, and nothing is persisted.

### 3.7 Operational A2A measurement boundary (task 1667, J95 R1/R2)

One cataloged metadata-only event, `a2a.request.completed`, records directional A2A traffic:
`direction` (`inbound`/`outbound`), normalized `operation` (`card`/`send`/`get`/`cancel`/`subscribe` —
never a path), `outcome` (`success`/`failed`/`refused`/`cancelled`/`unknown`), nonnegative
`durationMs`, optional safe peer `member` label, optional `statusCode` and, on a failure without a
status, `reason` (`credential`/`unreachable`/`timeout`/`invalid_response`, task 1681). A member with
no address fails before measurement and records no request. Bodies, bearer/token
values, raw URLs and raw paths never enter the payload; existing `a2a.message.received` /
`a2a.task.cancelled` stay unchanged and are not request counts.

**Outbound boundary (native client).** `A2aHttpClient` measures one event per logical public call —
`card`, `send`, `get` and `cancel` — through the single `request()` funnel, including JSON parsing
and response validation. The 401 `tokenCommand` refresh and `this.token()` minting belong to the
same logical call and emit nothing. `subscribe` measures connection establishment only: one event
when the stream opens or fails; frames and later task outcomes are telemetry-free. Each polling
`get()` is its own call = one event. Outcome mapping: response ok and parsed → `success`; `401`/`403`
→ `refused`; other non-2xx → `failed`; thrown network/timeout/parse error with an aborted signal →
`cancelled`, otherwise `failed` (status code captured when a response existed). The events sink is
optional and best-effort: absent (tests, embeddings without events) produces nothing, and a throwing
sink never changes the protocol outcome.

**Construction roots.** The server listener constructs its continuation transport with
`ctx.eventBus()` (already tapped to the ledger); `WorkflowEngineFactory.buildFleetDispatchDeps`
passes the workflow run's observability bus; CLI roots (`apps/cli/src/commands/agent/shared.ts`
`memberDispatchDeps` / `memberDeliveryRows` / `makeFleetRuntime` / `runAgentLoop`, and
`apps/cli/src/commands/agent/trace.ts`) create a CLI-local `EventBus`, attach it with
`attachSystemEventLedger`, pass it as the sink, and `flush()` + `unsubscribe()` in a `finally` so the
row persists before process exit.

**Inbound counting unit (listener).** Each supported listener route completion records one
`inbound` event: `GET .../agent-card.json` → `card`, `POST /a2a/message:send` and
`POST /a2a/members/:member/message:send` → `send`, `GET .../tasks/:id` → `get`,
`POST .../tasks/:target` (`:cancel`) → `cancel`. Authorization/refusal results are included: `2xx` →
`success`, `401`/`403` → `refused`, other 4xx/5xx → `failed`, aborted without a response →
`cancelled`, otherwise `unknown`, with `statusCode` when a response exists. Emit is awaited and
best-effort (a missing or throwing bus never changes the HTTP response). Spur pull-lane extension
routes (`/a2a/members/:member/worker/{claim,heartbeat,complete}`) are not A2A protocol operations
and emit no request rows. A round-trip may appear twice (outbound on the caller, inbound on the
peer); remote peers' private storage is outside the local denominator.

## 4. Contract and compatibility

### 4.1 Config

| Key | Meaning |
| --- | --- |
| `members[].a2a` | Agent Card host, URL or local card path; presence makes the member an A2A member |
| `members[].project` | alternative to `a2a` (task 1395): a registered LOCAL project — registry name or gateway prefix — whose member this declaration addresses |
| `members[].member` | required with `project`; the target member's local id, so the remote instance id is `<projectRegistryName>-<member>` |
| `members[].a2aEnv` | the NAME of an environment variable holding the card address — the machine-local form of `a2a` (ADR-116 amendment). Resolved into `a2a` at load; unset on a host disables the member there, named by `spur agent doctor`. Exclusive with `a2a`, `executor`, `project` |
| `members[].authEnv` | the NAME of an environment variable holding the credential. Required with `project`; optional with `a2a`. Must match `[A-Za-z_][A-Za-z0-9_]*`; inline values and assignments are invalid |

`a2a`, `project` and `executor` are pairwise mutually exclusive on one member — one target, never two;
`authEnv` is only a variable name, never a credential.

**Project-addressed resolution (1395).** `project` + `member` resolves at DISPATCH time, never cached,
to `http://localhost:<server.gateway.port><prefix>/a2a/members/<registryName>-<member>/.well-known/agent-card.json`
and is handed to `A2aMemberTransport` exactly as a literal `a2a` value would be, so the delivery
ladder, write fencing, receipts and never-resend are unchanged. A remote entry, an unknown or
ambiguous project, a gateway that is not answering, or a foreign listener on the gateway port each
fail as a `not-started` turn whose message says what to do; `spur agent doctor` prints the resolved
URL next to the rung. The address grammar on `--agent` and `spur message` is untouched — a member
declaration names the target, so there is no new public verb.

Existing configs are unchanged. `strategy`, `orchestrator`, `role` and `purpose` keep their
defaults and are not needed for manual dispatch.

### Imported fleet members (G93 1710)

A member projected from a paired peer's inventory (`readImportedProjection`, `packages/app/src/services/peer-imports.ts`)
joins the fleet roster and listing read with its peer origin, owning project route identity, stable
member instance id and availability. Declared members — including a hand-written `a2a`, `a2aEnv`,
`project` + `member` and `authEnv` entry — always win a name conflict; two imported rows sharing an
instance id are ambiguous and refuse dispatch.

- **Address.** An imported member resolves (per dispatch, never cached) only to the local gateway
  route `http://localhost:<gateway.port>/<peer name>-<prefix>/a2a/members/<encoded instance id>/.well-known/agent-card.json`
  (`a2a-member-address.ts`). The transport never learns the peer's host or pair token; the local
  gateway substitutes its pair credential under the 1709 policy.
- **Credential.** Only the local gateway hop carries a credential, and it is the machine-local
  loopback token from the 1705 loopback helper. Declared member auth (`authEnv`, `tokenCommand`) is
  never rewritten or added to an imported request.
- **Outcomes.** An unavailable, missing, shadowed or ambiguous peer member is refused before any
  send (`not-started`, message names the peer). Once a send has left through the gateway, a lost
  response is `outcome-unknown` and the next turn never resends; an answered refusal stays
  `not-started`. `spur agent doctor` reports the imported route, `loopback credential ready` and
  the card answer; `spur agent status` lists `source: "imported"` with `origin` and `available`.

`MACMINI_A2A_URL` / `SPUR_A2A_TOKEN` replacement is optional and operator-driven: after pairing
(`spur projects pair --host <host>`), imported members are usable without either variable. Replace
the declaration by removing the line and its variables from `~/.config/spur/.env`; Spur never edits
operator config. See [fleet config declaration](fleet-config-declaration.md#replacing-an-a2aenv-declaration-with-a-paired-machine-g93-1710).

### 4.2 State mapping (A2A members)

| A2A task state | Receipt | Reason |
| --- | --- | --- |
| `TASK_STATE_COMPLETED` | `completed` | artifact text parts, joined, are the turn output |
| `TASK_STATE_FAILED`, `TASK_STATE_REJECTED` | `failed` | remote state + status message |
| `TASK_STATE_CANCELED` | `failed` | `canceled` |
| `TASK_STATE_INPUT_REQUIRED` | `input-required` | retain task/context, question round and writing lane for correlated continuation |
| `TASK_STATE_AUTH_REQUIRED` | `failed` | `needs-auth`; fail closed |
| deadline or transport error after a task id exists | `outcome-unknown` | carries the task id |
| no task id obtained (card unreachable, binary missing, auth variable unset) | `not-started` | actionable message |

### 4.3 Invariants

1. **Transport is never user-selected.** No flag, step option or run variable names A2A.
2. **Never auto-resend work.** After a task id exists, poll or reattach to that task. A validated
   input answer continues that same identity; it never dispatches the original work again.
3. **A2A work is read-only unless the card declares write fencing.** Work that declares
   `expectFile(s)`, `requireDiff` or owned sections is refused before anything is sent unless the
   card's `capabilities.extensions` contains `urn:spur:write-fencing:v1`. Without the extension,
   behavior is exactly G8's. The sender consults the card both before enqueue and before send.
4. **No secret at rest.** Only the variable name is stored; the value reaches the child process
   environment and is redacted from receipts, traces and logs.
5. **Completed tasks return artifact text and the remote branch.** The member writes its answer as
   an inbox reply, so `GetTask` returns it as an artifact. On completion, `Task.metadata.remoteBranch`
   names the branch of the tree the drain ran in (the agent loop's `laneForRequestKey(...) ??
   projectPath` rule, 1421 R5); the sender records it but never fetches or merges it.
   The same field reaches the named-member result, the workflow receipt and the `spur agent run --json`
   envelope.
6. **Warm turns are untouched.** A live local member behaves exactly as today.
7. **The cold rung is visible.** The receipt records which rung ran and why (`fallbackReason`).

### 4.4 Errors

Failed operations exit nonzero and name the member, the rung attempted, the remote task id when one
exists and the next action.

## 5. Tradeoffs and open questions

- **Local members stay off A2A.** A2A is the wire wherever Spur crosses a process tree it does not
  own; inside one machine the inbox is faster, warm and durable. Uniform A2A for local members would
  mean running one cold `a2a server --exec` per agent and losing ADR-145.
- **Default cold fallback.** Zero-setup dispatch costs a cold start per turn. The alternative
  (auto-starting `spur self serve` from a CLI command) hides a daemon behind a one-shot command.
- **Shelling to `a2a` vs. an SDK.** No new dependency; cost is a process per call and a parser pinned
  by golden fixtures that fails loudly on an unknown shape.
- **Read-only default.** A card without the write-fencing extension takes no coding work at all. The
  restriction lifts only for Spur↔Spur members that declare that they fence their own tree, so the
  sender never reasons about a remote tree it cannot fence.

Operator decisions (2026-11-14, ADR-051 consent):

1. **Accepted** — `--agent <member-id>` resolves to a fleet member; cold fallback is on by default
   (task 1333).
2. **Accepted** — `a2a` / `authEnv` on fleet members; the Homebrew `a2a` binary is an optional
   prerequisite (task 1334).
3. **Accepted, in G8** — `join`, `leave`, `wait` and `report` are hidden from default
   `spur agent --help` and keep working (task 1335). Superseded: G81 1512 removed all four, and task
   1701 restored only the hidden `report`.
4. **Planned as feature G9** — `spur self serve` as an A2A server (tasks 1336, 1337; P3 until a caller
   exists).

## Pull-lane extension — `urn:spur:worker-pull:v1` (task 1656 R3)

Standard A2A `send`/`get`/`cancel` are unchanged. A `remote: 'pull'` fleet member (requires explicit
`id`; mutually exclusive with `executor`, `a2a`, `a2aEnv`, `project`, `authEnv`, `tokenCommand`,
`gtdGitRemote`) has no local executor and no push transport; its Agent Card advertises
`urn:spur:worker-pull:v1`, and its bound worker uses the Spur extension routes
`POST /a2a/members/<id>/worker/{claim,heartbeat,complete}` (same DTOs as the `sp_worker_*` MCP tools,
one `WorkerPullService`). The bearer credential must be `worker`-scoped and bound to the exact member
(this project); anonymous/loopback callers cannot claim, heartbeat or complete. Claim takes at most one
active lease per member (120s TTL); heartbeat renews it every ~40s; complete settles the existing inbox
receipt with the outcome and artifacts. Expiry after claim settles `outcome-unknown` and never resends;
exact duplicate completion is idempotent and a conflicting payload is refused. Lease expiry keeps the
existing `send`/`get`/`cancel` projection, ledger and gates. The worker claim journal is
`worker_pull_claims` (migration 0070). The inbox claim, worker journal and running coordination receipt commit in one transaction. Verified ingress identity is retained in the inbox (migration 0071) and carried into the receipt, separately from the worker identity. Post-claim cancel signals the owner through heartbeat; only acknowledgement or expiry settles the request, and stale/foreign attempts cannot complete.
