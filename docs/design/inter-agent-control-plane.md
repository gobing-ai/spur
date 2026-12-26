---
kind: design
title: "Inter-agent control plane"
status: accepted
created_at: 2026-08-12
updated_at: 2026-12-25
related: [G4, "0529", "0530", "0531", "0599", "0685", "0820", "1080", "1081", "1271"]
tags: [system, G4, agent]
---

# Inter-agent control plane

**Area:** Occupant identity, coordination-facing run artifacts, pinned wait, caller env.
**Status:** Waves 1–2 **landed** (tasks 0529/0530, 2026-08-13). Wave 3's snapshot-then-follow
helper **landed** (task 0531). Spec addressing extended 0537/0542: `--spec <id>` is the canonical
carrier; drain rewrites to the spec's executor binding (feature B2). Task 0685 adds exact-one
`--role` resolution above the existing occupant pin. First-class member `blocked` **landed** as the
`agent.lifecycle.changed` ledger row (`spur agent report`, 1080); guest occupancy **landed**
(1081, §12).
**Decision:** ADR-057 (retained by ADR-116; its former companion ADR-052 is superseded).
**Feature:** G4.

Ordinary CLI members execute through the installed-agent CLI/resume path; an optional injected warm
pool changes execution transport, not A2A task/run/context identity or artifact-based input-required
continuation. Native approvals and live input streams have a separate evidence boundary. See the
[capability and compatibility contract](fleet-task-turn-execution.md#31-compatibility-and-interactive-limits).

Shapes + Wave-1/2 implementation notes. Rationale: `00` ADR-057 and `03` §17. Wave-2 verbs
(`agent wait`, `send --wait`) **shipped** in task 0530 and are **retired** (G81 1512, G82 1544/1551; see §6); Wave-3 follow helper (`followSystemEventsAfter`)
**shipped** in task 0531. First-class `blocked` **shipped** in task 1080.

## 1. Existing surfaces this design extends

| Surface | Role after this design | Must not become |
| --- | --- | --- |
| `spur message send\|inbox\|reply\|watch` | **retired (G82 1551)** — the operator conversation is an A2A `contextId` thread | Live TUI prompt |
| `spur agent run` / `spur agent loop` | Occupant invoke; loop drains inbox | Peer socket |
| `POST /api/processes/:id/stdin` + process SSE | Operator attach / process pipe | Agent-to-agent command bus |
| `system_events` + EventBus | Wait follow-set after a snapshot sequence | A second EventHub ring |
| Board Inbox `mergeTimeline` | Retired by 0849 with the Inbox module (ADR-116 supersedes ADR-052); its two inputs survive as separate Projects panes | Wait or send authority |

No new CLI noun. No Unix-socket JSON API beside oRPC. No terminal snapshot read. No `send-keys`.

## 2. Occupant identity

A live occupant is this record (app/domain type; Wave 1 shipped — not a transport DTO):

```ts
interface OccupantRef {
    specId: string; // agent.fleet member id — `<projectSlug>-<memberLocalId>` (G72 R2: derived, not a spec file)
    agentKind: string; // coding-agent type, e.g. `codex`
    processId: string | null; // supervisor registry id when supervised
    runId: string; // this invoke / loop iteration
    generation: number; // monotonic per specId; +1 on process replace or occupant change
}
```

`specId` keeps the existing agent-spec alphabet (`[a-z][a-z0-9_-]{1,63}`). `runId` is a UUID minted at invoke start (`agent.invoke.start` already carries correlation `runId` in some paths; Wave 1 makes it the pin).

**Rewrite rule (0537 / 0542):** a spec-addressed run — `--spec <id>` (canonical since 0542 R1), or
the legacy `--agent <specId>` fallback (its warn-once notice retired by task 0849) — rewrites
`--agent` to the
spec's **executor name** when the spec records one (task 0537: restores the operator's
`{ agent, model }` + tier through `resolveExecutor`). A spec without an `executor` field fails at
drain naming the field to add (the `spec-without-executor-field` fallback was removed). A spec whose executor is absent from
`agent.executors` fails loudly at drain, spawning nothing (0537 R5). The occupant record **retains**
`specId`. Wait/send addressing is a concrete spec id or an exact-one `--role` selector; a bare
coding-agent kind remains invalid.

**Pin match:** two refs match when `specId`, `runId`, and `generation` are equal. `agentKind` mismatch or a higher `generation` is `run_replaced` / `occupant_gone`.

**Wave-1 implementation (task 0529, amended 0537):** `drainIntoPrompt` sets `flags['spec-id']` **before**
rewriting `flags.agent` — originally to `spec.type`; since 0537, to the spec's **executor name**
(required; the former fallback to `type` was removed).
`AgentService.executeRun` persists the occupant when a
`spec-id` flag is present (the bare `--agent <binary>` path does not). `generation` is
`max(generation for spec_id) + 1` per run row — monotonic per spec; the process-generation-shared
semantics (one generation per supervised process, reused across iterations) are deferred to
0530 (wait), which is the first consumer of cross-restart pin stability. `processId` is `null`
in Wave 1 (the supervisor registry id is not yet threaded into `executeRun`).

## 3. Caller environment (supervised spawn)

Every `spur agent loop` / supervised `agent run` process receives, in addition to existing host hints:

| Variable | Value |
| --- | --- |
| `SPUR_SPEC_ID` | Occupant `specId` |
| `SPUR_RUN_ID` | Current `runId` (updated each loop iteration before invoke) |
| `SPUR_SERVE_URL` | Supervisor API base when `spur self serve` launched the process |

`SPUR_AGENT` remains the **host** coding-agent hint (`04` §1.1). It is not a spec id.

**1080:** `SPUR_SPEC_ID` is stamped for **every spec-id-addressed run** (drained `svc.run` members
included, not only supervised spawns) through the role-propagation executor's env seam in
`AgentService`, so a member's host hooks can report without a supervisor. A local CLI invocation
that sees `SPUR_SPEC_ID` therefore always speaks for a fleet member.

**Wave-1 implementation (task 0529):** `SupervisorService.start` merges the four env vars into
`pipeOpts.env`. `SPUR_RUN_ID` is a UUID minted at spawn (the process-generation id); the
per-invoke `runId` (correlation.runId in `executeRun`) is minted separately by `AgentService`.
`SPUR_SERVE_URL` is passed from the constructor `serveUrl` option, falling back to the
`SPUR_SERVE_URL` env var. Generation increment is realized via `executeRun`'s `max+1` (see §2).

`--current` on a future wait/send means `SPUR_SPEC_ID` of the caller. Omitting a target must not fall back to another client's focused Board pane.

## 4. Coordination-facing run record

This is not the Phase-2 rich inspector (`01` §5.3). It is the minimum another agent can address.

```ts
interface CoordinationRun {
    occupant: OccupantRef;
    status: 'running' | 'exited' | 'errored';
    startedAt: string; // ISO-8601
    completedAt: string | null;
    artifactRefs: CoordinationArtifactRef[];
}

interface CoordinationArtifactRef {
    kind: 'result' | 'log' | 'verdict';
    path: string; // project-relative, existing file
    mediaType?: string;
}
```

Persistence: domain DAO + CLI schema increment under `packages/domain` (same composition as `inbox_messages`). Do not store stdout/stderr bodies in the row; store paths. Redact before persist (Phase 2 redaction bullet still applies).

**Wave-1 implementation (task 0529):** the table is `coordination_runs` (migration
`0010_spur_cli_coordination_runs`), DAO `CoordinationRunDao`, with `run_id` primary key and a
`(spec_id, generation DESC)` index. `AgentService.getCoordinationRun(runId)` returns occupant +
refs; `getOccupant({ specId })` returns the live pin and `getOccupant({ agentKind })` throws
`occupant_lookup_kind_rejected`. `artifact_refs_json` is probed from `.spur/run/<runId>.log` at
exit (Wave 1; verdict paths land with the verifier integration). The read path is the additive
`agent run --json` keys (`occupant` + `run`) — no new CLI noun.

Read path (planned; ADR-051 consent before landing a new verb):

- Preferred: extend an existing run-show / `--json` envelope with `occupant` + `artifactRefs`.
- Allowed: `spur agent run-show <runId>` on the `agent` noun only.
- Forbidden: a `run` or `artifact` noun.

Another agent “reads output” by reading `artifactRefs[].path` (or a bounded `--json` projection of those files). It does not read a PTY.

## 5. Harness lifecycle (derived, not inferred)

| State | Source (first-class only) |
| --- | --- |
| `working` | latest `agent.invoke.start` for this `runId` |
| `idle` | latest `agent.invoke.exit` for this `runId` **and** `countQueued(specId)===0` |
| `blocked` | First-class signal only: the highest-seq accepted `agent.lifecycle.changed` row for this member (`spur agent report --state blocked`, 1080). Absent signal ⇒ state is not `blocked` |
| `done` | Out of v1. Herdr `done` is unseen-idle UI; do not invent an unseen bit here |

No screen-manifest detector. No OSC/spinner matching.

> **Wave 2 (0530):** the `occupant-wait` projection implements this table as a pure function. `exit`
> + a non-empty queued inbox is `unknown` (will re-invoke), not `idle`; `idle` requires exit **and**
> `countQueued===0`. The module itself retired with G82 1544 (nothing in-process waits on it); the
> table stays the derived contract.

> **Blocked (1080):** the ledger row is first-class for dispatch and Board — `gtdStrategy` holds the
> member with the `member-blocked` reason and the snapshot carries `lifecycle` to the `needs human`
> badge. The occupancy wait projector above still reads `agent.invoke.*` only, so
> `spur agent wait --until blocked` was never supported; the verb retired in G81 (task 1512).

## 6. Wait / send-wait surface

> **Historical.** `spur agent wait` retired with G81 (task 1512) and `spur message send` with G82
> (task 1551). Current dispatch is `spur agent run --agent <member>` through `A2aTaskService`. The rest of
> this section records the original contract.

**Shipped (task 0530), since retired.** Command signatures were documented in `04_DESIGN.md` §1.x and
`sp:spur-cli` (`agent.md`; `message.md` retired with G82 1551).

```text
spur agent wait (<specId>|--role <name>) [--run <runId>] --until idle|working|invoke-exit|blocked [--timeout <ms>] [--json]
spur message send <body> (--to <specId>|--role <name>) [--from <id>] [--json]   # retired (G82 1551)
```

`until` values are exact. Repeating `--until` is allowed (OR). Default for standalone wait: `idle`.
`send --wait` / `--until` retired with the `occupant-wait` module (G82 1544): a send enqueues and
returns, and waiting on a recipient's lifecycle is no longer part of the verb.

**Algorithm (both commands):**

1. Resolve `--role` to exactly one `specId` when supplied; zero/multiple matches fail with count + candidates.
2. Snapshot `OccupantRef` + current `system_events` sequence (or EventBus sequence when the server is the caller).
3. Mutate (no-op for bare wait; enqueue for send).
4. If the snapshot already satisfies `until`, return success (wait) / include occupant (send).
5. Follow cataloged events after that sequence. Re-probe occupant only on a relevant event.
6. Identity mismatch → `occupant_gone` or `run_replaced`.
6. No relevant event and no status change within `timeout_ms` → `wait_stalled` when the wait started from a non-working occupant and `--until` is not already true; otherwise `timeout`.
7. Client disconnect / SIGINT ends the wait; it does not roll back an already-enqueued message.

> **Wave 2 poll (0530):** the follow loop polled `getOccupant` + `system_events`
> (`agent.invoke.*` for the pinned `runId`) every 100 ms. **Replaced in task 0531** by the
> `followSystemEventsAfter` helper (see §8); the identity + stall/timeout contract above is
> unchanged (0530's wait tests still pass verbatim).

Long waits stay on the CLI/connection side. `AgentCoordinationService` / `AgentService` methods remain short.

`timeout_ms` has no default on standalone wait (may wait until signal). `send --wait` from a non-working occupant uses a 5s stall budget unless `--timeout` is ≤ 5s (then the caller timeout wins).

## 7. Typed coordination errors

Extend the team/agent CLI `--json` error body (not the generic HTTP `API_ERROR_CODES` set unless the same code is served over oRPC):

| `code` | When |
| --- | --- |
| `occupant_gone` | spec no longer hosts an occupant |
| `run_replaced` | `runId` or `generation` no longer matches the pin |
| `wait_stalled` | no observed lifecycle change inside the stall budget |
| `timeout` | caller `--timeout` elapsed |
| `protocol_mismatch` | reserved; only if CLI/`spur self serve` version skew is detected later |

Exit mapping: `timeout` / `wait_stalled` → 1; usage → 2; execution failure → existing agent-run 3.

## 8. Snapshot + subscribe

**Landed (task 0531).** `followSystemEventsAfter(getDb, { afterSequence, match, signal? })` in
`packages/app/src/services/system-event-follow.ts` streams rows with `sequence > snapshot` from
the shared `system_events` ledger in ascending order, advancing a cursor — no in-memory event
ring. `waitForOccupant` (0530) now consumes it: the wait loop keeps one in-flight follow read
raced against its identity/stall/timeout heartbeat, so a sparse stream cannot starve those checks
and a resolved read is never dropped. Re-snapshotting is the caller's job — a fresh
`afterSequence` resumes after a gap.

Wait and any future Board live tail:

1. Read a snapshot (`CoordinationRun` and/or inbox + occupant).
2. Remember `system_events` / bus sequence.
3. Follow events with `sequence > snapshot`.
4. On reconnect, snapshot again. Do not keep a 512-event in-memory ring.

Board SSE (roadmap S6/W6) is **not** a prerequisite. CLI wait may poll the ledger or subscribe to the in-process bus.

## 9. Wave split (implementation)

| Wave | Lands | Does not land |
| --- | --- | --- |
| 1 | `OccupantRef`, drain rewrite keeps `specId`, env injection, `CoordinationRun` persist + read — **LANDED (task 0529)** | wait verb, lifecycle enum as a public wait target, new noun |
| 2 | `agent wait`, `message send --wait`, lifecycle table §5, error codes §7, skill + `04` signatures (T3, ADR-051 consent) — **LANDED (task 0530)** | Board SSE, `blocked` without a first-class signal, protocol ping |
| 3 | Snapshot/seq helper reused by wait — `followSystemEventsAfter` **LANDED (task 0531)**; first-class member `blocked` via `agent.lifecycle.changed` / `spur agent report` **LANDED (task 1080)**; guest occupancy **LANDED (task 1081, §12)** | G3 Board un-merge (feature G3 / ADR-052 — landed via retirement: 0849 deleted the merge with the Inbox module; ADR-116 supersedes ADR-052), live handoff, screen detection |

## 10. Files likely to change (implementers)

- `packages/app/src/services/agent-service.ts` — mint/retain occupant; emit invoke events with pin
- `packages/app/src/services/inbox-service.ts` — message ledger (the send-wait snapshot retired with G81/G82); do not add a third store
- `packages/app/src/services/supervisor-service.ts` — env injection; generation bump on replace
- `apps/cli/src/commands/agent/` — drain rewrite (`shared.ts`); wait verb (`wait.ts`, Wave 2)
- `apps/cli/src/commands/message/send.ts` — removed with the noun (G82 1551); `--wait` retired in 1544
- `packages/domain/src/migrations.ts` — coordination-run table
- `packages/contracts/src/` — oRPC DTOs only when Board/server expose the record
- `plugins/sp/skills/spur-cli/references/agent.md` — Wave 2, same commit as the verbs (`message.md` deleted in G82 1551)

## 11. Durable request correlation (G61)

The coordination run stores originating message IDs and the optional task ID before dispatch,
so interrupted work remains attributable. The exit sink adds completion time, outcome, and
artifact references before notifying consumers. `run-exit-only` records a zero process exit;
it never advances the task or asserts workflow verification.

Unaddressed invocations also persist receipts, using an empty `spec_id` and no occupant pin.
An absent originating request is represented by an empty message list, never an inferred
mailbox association. Receipt reads support run, message, and task IDs.

Reconciliation includes delivered messages: delivery success does not imply run success or task
verification. A run without a terminal receipt is `outcome-unknown`, retaining its persisted run
ID, status, task ID, and artifact references. No ambiguous request is automatically requeued.
Only an explicit verified receipt clears the corresponding hold. Exhausted attempts remain
`attempts-exhausted` on subsequent reads; reconciliation and read-only classification share one
classifier.

Dispatch is **inbox-only**: a fleet member is addressed by its declared `agent.fleet` id, and its
runtime instance is derived from the declaration plus occupancy (ADR-086 A3, G72 R2) — there is no
team daemon, no stored instance row, and no generated spec file under `.spur/agents/` to correlate
against. `.spur/agents/` holds hand-authored specs only, and those are merged with the declared
members for addressing, with the declaration winning an id clash.

## 12. Guest occupancy (task 1081, ADR-121 A2)

Historical protocol: guest occupancy and its join/leave/wait commands were retired in
G81; `report` remains as the lifecycle hook's hidden command (task 1701). The following records the old design; current member dispatch uses A2aTaskService and
`spur agent run`, with Board conversations under `a2a.threads.*`.

A live interactive session may join as a **guest occupant** (`spur agent join`) to *pull* work
instead of being driven by Spur. Three facts, no new table:

| Fact | Carrier |
| --- | --- |
| Identity | `coordination_runs` row (`spec_id` = guest id, `agent_kind` = executor, status `running`, generation `max+1`), so ADR-075 occupant pins and `hasRunning` are unchanged |
| Lease | `ProjectClaimDao` claim on slot `guest:<id>` with the shared `CLAIM_TTL_MS`; only the record's own owner epoch can heartbeat it (R5) |
| Discovery | `.spur/run/guests/<id>.json` (`{ id, role, sessionId, pid, executor }`) so a host hook finds the joined session without a CLI call |

`spur agent join` registers — claiming the lease before writing the occupant row, so a refused claim
leaves no orphan `running` row — and the same host session rejoining its own live guest renews the
lease instead of colliding; `spur agent leave` or lease expiry releases. Expiry is applied on every
guest-touching operation and by the server's reconciler pass. `retire` releases the lease first,
returns claimed messages to `queued`, marks the row `exited`, and only then deletes the record — a
crash mid-retire leaves a leaseless guest (retired by the next pass) rather than a half-release.

Guests sit structurally outside the fleet declaration: role/executor selectors resolve over declared
members only, so a guest never makes `--role` ambiguous, and `spur agent run --spec <guest>` is
refused because a guest carries no executor attestation for a `requiresCapabilities` stage. The pull
loop historically used `spur agent wait --inbox <id> --json` → work → `spur message reply`.
Those guest and message commands are retired in G81/G82; this paragraph preserves the old protocol,
not an executable recipe. Current dispatch uses `spur agent run` and A2A task outcomes.
The wait claims a batch of at most five messages and returns `{ id, pending, messages }`; a successful
output handoff settles those exact claim generations as delivered, while a failed output releases
them. Further queued work stays for the next pull. Inbox listing never consumes work. The loop is
re-armed inside the Bash ~10-minute budget by the `fleet-join` skill; a joined session's Stop hook
may also deliver pending messages through `decision: block`, which converts the block into the next
inbox item, never into a terminal write (ADR-057 A1).

## 13. Inbox message plane (G11, ADR-143)

**One fleet member, one inbox.** A fleet member is one declared member slot in one project, addressed
by `<project-slug>-<member-id>` (`fleet-service.ts:470`). Replicas each get their own slot. The
address is stable across restarts. The member's inbox records every message sent to or from the
member and buffers its pending input. Processes, runs, generations and guest sessions that serve a
member consume its inbox but never own one, so queued input survives a respawn. Which run consumed a
message is recorded in the run receipt (§11), not in the inbox key. Hand-authored specs, guest ids
(§12), `operator` and `spur` are addresses too, with one inbox each. `to_id`/`from_id` never hold a
process, run or generation id. `InboxService` (`packages/app`) is the only reader and writer. `InboxDao` (`packages/domain`) is the only module that names `inbox_messages`.

| Column | Meaning |
| --- | --- |
| `from_id`, `to_id` | Never null. `operator` is the human (CLI and Board global input). `spur` is the system (fleet dispatcher, workflows). Both are rejected as agent spec ids. |
| `kind` | `chat` or `request`. Only `request` rows enter receipt reconciliation (§11). |
| `status` | `queued` → `claimed` → `delivered` \| `failed`. `release` and the sweeper move a row back to `queued`. Settlement/release require the original `{id, attempts}` claim, so a stale consumer cannot mutate a later claim. |
| `claimed_at`, `attempts`, `error` | Claim lease (default 10 min), with `attempts` as the claim generation. The sweeper requeues expired claims and fails a row at `MAX_ATTEMPTS`. |
| `in_reply_to`, `thread_id` | `thread_id` is the root message id. A reply inherits it and is addressed to the original `from_id`. |
| `context_id` | Conversation identity, separate from planning `task_id`. Context-only follow-ups retain this identity while creating distinct protocol tasks; legacy reads also accept `thread_id`. |
| `request_key` | Idempotency (partial unique index): replay requires matching sender, recipient, body, kind, task and parent-run linkage. |
| `task_id`, `parent_run_id` | Request linkage (formerly regex-parsed from `request_key`). |
| `read_at` | Set by `markRead`. |

A new conversation receives a generated context. A supplied context must already exist for the
same participants; unknown or wrong-participant references are rejected before a write. Board
composers retain only confirmed contexts, scoped to project and recipient. Starting a new
conversation also invalidates late responses from the previous one. Same-task input continuation
additionally requires its original protocol task and question-round handle; a context-only send
cannot resume that task.

**Atomicity:** each service mutation writes its row and one `system_events` row in one
native synchronous transaction through the database facade, with no await between its statements;
unrelated requests cannot join a pending inbox transaction. The events are `message.sent`, `replied`, `claimed`, `delivered`, `failed`, `requeued`
and `read`. Bus fan-out happens after commit, so a failed event insert rolls back the row.

**Live updates (ledger relay).** `InboxService` persists `message.*` in the same transaction as the row
it describes and holds no bus, so the server runs one relay per process: snapshot `latestSequence()` at
boot, then follow `system_events` rows whose name starts with `message.` and re-emit each row's payload on
the server bus, which `/api/events/planning` fans out to clients. That is the only channel that sees
writes from agent CLI processes; rows written before boot stay history, and a relayed row renders through
the same stored-envelope path as the history endpoint, so live and history agree.

**Surfaces:**

| Surface | Calls |
| --- | --- |
| oRPC inbox contract | `list(member, direction)`, `timeline(members?, direction, kind, status, threadId, since, until)`, `thread(id)`, `send`, `reply`, `read`, `requests(scope)`. `timeline` is the one project-scoped read: oldest-first across every address, keyset-paged forward, bodies cut to `TIMELINE_EXCERPT_CHARS` (280) so the full body stays in `thread`. Optional `messageId` on requests reads the exact any-kind/any-recipient receipt instead; the default feed remains request-only. `scope` is `orchestrator` (default — the GlobalAgentBar feed, and empty when no orchestrator is bound) or `all` (every inbox address, so non-orchestrator A2A tasks and outbound receipts stay queryable; `all` needs no bound orchestrator). Reads are side-effect free; guest expiry and the claim sweep run in the server reconciler pass. |
| CLI | retired (G82 1551). The A2A thread surface (`a2a.threads.send`, `a2a.timeline`, `a2a.requests`) is the read/write path. |
| `spur agent run` | Claims its inbox into the prompt and settles via the service on exit. |
| Board Projects → Inbox | Member list → two-direction thread → composer, with reply and mark-read. Declared members appear before their first message. Updates refresh through the oldest loaded row; page responses cannot cross member selection or outlive their refresh. |
| Board global input | Sends chat as `operator` to the selected member through `inbox.send` — no body envelope; the returned row seeds delivery status, then `inbox.requests({messageId})` refreshes its exact delivery/run receipt on SSE. Active receipts also refresh every two seconds because a CLI run can finish without an inbox mutation; polling stops on terminal delivery/run states and clears on project/message change or unmount. |
| Member terminal | Writes stdin only, never the inbox: one keystroke must not arrive twice. |

Composer request completions are fenced by project and submission generation. A late response cannot
replace another project's receipt, release its active-send state, or clear its equal-revision draft;
draft clearing checks both project path and revision. Inbox selection and paging are project-scoped
even when two served projects reuse the same member address. The guest Stop handoff carries each
claimed message's full multiline body; only legacy non-consuming previews may truncate, with an
explicit `message show` instruction.
