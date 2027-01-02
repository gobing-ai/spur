---
kind: design
title: Managed fleet assignments and scoped bot communication
status: accepted
created_at: 2026-12-29
updated_at: 2027-01-01
related: [G95, docs/00_ADR.md]
tags: [system, G95, agent]
---

# Managed fleet assignments and scoped bot communication

## 1. Issue and scope

Accepted design for [feature G95](../features/G95_managed-fleet-assignments-and-scoped-bot-communication.md) under ADR-167. Implemented by G95 tasks 1748–1755 (feature done, feature verification PASS).

Operators can delegate a project-linked or independent assignment to a managed member, resume it safely and inspect correlated results through the same authorized A2A and MCP records.

## 2. Context and constraints

Existing boundaries are visible in packages/app/src/services/a2a-task-service.ts:1189, packages/app/src/services/worker-pull-service.ts:17 and apps/server/src/modules/mcp/index.ts:510. Separate queues would allow two workers to own one request. Sharing the ledger requires caller checks on every protocol and careful recovery after an ambiguous submission.

## 3. Solution

A scoped request resolves a project-qualified deployment before the inbox records its assignment. Coordination runs retain attempts, deadlines and provider references. The operator can inspect child evidence independently of corpus verification. A trusted coordinator owns the lease while providers work.

## 4. Contract and compatibility

### Architecture

```mermaid
flowchart LR
    Clients[Agents and operator] --> API[A2A and bot_* MCP]
    API --> Guard[Authenticated project and member policy]
    Guard --> Fleet[Fleet resolution]
    Fleet --> Inbox[Inbox and context threads]
    Inbox --> Task[Assignment view]
    Task --> Runs[Claims and coordination runs]
    Runs <--> Worker[Trusted provider adapter]
    Runs --> Evidence[Artifact references and history]
    Task -. optional link .-> WBS[Project task and verification]
```

### Identity and routing

Use a stable logical bot ID to group deployments. An explicit local ID such as `chief-of-agents@rakazo` resolves to a project-qualified instance through Spur's existing allocator. Keep the provider account and bot identifier in the adapter. A caller may pin one member or request a logical bot. Resolve a logical target once per accepted request and persist the selected member. Report the selected target and rejection reasons within caller visibility. Never silently move pinned work.

Reconciliation takes a project, source owner, expected revision and a set of desired members with stable IDs, logical groups, transport, advertised capabilities, enabled state and policy references. Return a plan with create, update, unchanged, conflict and drain decisions. Reject duplicate ownership, stale revisions and invalid combinations. Removing an active member stops new claims and preserves its history. Require explicit retirement after outstanding work settles. Reapplying the same declaration produces no changes. Prefer the existing config writer if it preserves these guarantees.

Authorize before ranking. Filter by project, sender, intended recipient, accepted operation, approval, write fencing and proven capability, then apply capacity and workspace preferences. Break ties deterministically and record the decision. Bound delegation depth and detect cycles using the parent chain. Unknown usage has a timestamp and reason, never an assumed zero cost. Preserve the current single active pull claim unless a separate concurrency design proves safe isolation.

### Data and lifecycle

| Record or view | Identity and relationships | Invariant |
| --- | --- | --- |
| Project task | Project and WBS, optional feature | The corpus and its verification gates own completion |
| Assignment | Existing A2A task ID, context ID, requester, resolved member, optional parent assignment and project/WBS | One accepted request, zero or more attempts. Recurrences get distinct request IDs |
| Message | Sender, recipient, message ID, intent, context, optional task and artifact references | Conversation events can exist without a new assignment |
| Attempt | Assignment, attempt ID, worker owner, lease, provider binding, external IDs, deadline, observed status and timestamps | Preserve previous attempts and follow-up IDs. Never expose attempt credentials in history |
| Artifact | Opaque reference, project, task, creator, size, digest, media type and retention | Authorization checked on both publication and retrieval |

Use the existing inbox and run records first. Add durable linkage only where a read/write/restart test proves a gap. A result may supply evidence to multiple readers. An assignment may be independent, a child of another assignment or linked to project work. Promotion into a WBS is an explicit operator action with a backlink.

Proposed operator states are queued, working, waiting for input, waiting for approval, completed, failed, cancelled and outcome unknown. Preserve native A2A states and use structured detail for distinctions the wire cannot represent. A worker lease and provider progress are separate observations. Record dispatch intent before any external call. Bind the returned provider ID before acknowledging submission. If the response is lost, reconcile with authoritative evidence or present outcome unknown. No automatic resend after an ambiguous submission.

Waiting records the question, authorized responder, deadline and resume reference. Release execution capacity only once the wait is durable and safe to resume. An answer continues the context and may return a new external ID. Approval requires an authenticated decision or provider evidence. Cancellation requests stop new work immediately. Show cancellation as pending until confirmed. Quarantine late results from expired attempts for reconciliation.

### Proposed bot-facing MCP contract

Spur owns these names and semantics. A2A and MCP invoke the same application services. Preserve existing `sp_*` tools and A2A routes. Prefer a dedicated scoped surface if manifest dispatch cannot carry a verified principal through every call. Reserve `bot` once and reject name collisions. Do not expose the full gateway to a provider.

All calls derive identity and project from authentication and authorized routing. Return opaque IDs, bounded summaries and explicit error codes. Collection reads are paginated. Writes use a stable client message or mutation ID and reject conflicting reuse. A repeat is safe only for the same authorized caller and payload. Check existing member-plus-message deduplication against cross-caller collisions before rollout.

| Tool | Proposed minimum input | Output and authority |
| --- | --- | --- |
| `bot_list` | Optional capability and cursor | Visible logical bots, eligible members and freshness |
| `bot_agent_send` | Target, message ID, intent, text or artifact references, optional context, task and parent links | Request returns task, context and selected member. Question, answer and notification return message correlation. Check delegation rights |
| `bot_inbox_list` | Optional context, state and cursor | Caller-visible summaries. Reading never claims work |
| `bot_task_get` | Task ID | Authorized state, progress, question, terminal evidence and bounded attempt history |
| `bot_task_claim` | Bound worker identity, optional request hint | Atomic eligible assignment or empty. Return an opaque attempt handle. Reject a mismatched hint, never claim an unrelated task |
| `bot_task_progress` | Attempt handle, update ID, progress or waiting reason | Accepted revision and cancellation signal. Heartbeat remains a separate worker responsibility |
| `bot_task_complete` | Attempt handle, mutation ID, result and references | Validated terminal receipt. Identical replay returns the same receipt |
| `bot_task_fail` | Attempt handle, mutation ID and sanitized failure | Failure receipt. Uncertain delivery requires reconciliation instead |
| `bot_artifact_put` | Task, authorized attempt or sender, metadata and bounded content or upload reference | Validated opaque reference after storage confirms integrity |
| `bot_artifact_get` | Reference and task | Authorized bounded content or expiring read handle |
| `bot_task_checkpoint` | Bound worker, task ID, action and attempt handle for writes | Read the owned attempt or advance its provider state under the worker lease |
| `bot_artifact_consume` | Bound recipient, reference, digest and delivery mutation ID | Claim one durable delivery receipt after access, integrity, expiry and revocation checks |

For `bot_task_checkpoint`, use `read` to recover a claim owned by the same caller and member. A missing claim returns null. Keep the returned attempt handle private. Use `intent` before provider I/O with a run ID, mutation ID and deadline. Only the first successful intent permits submission. Follow with `bind` or `uncertain`. Use `heartbeat` for lease renewal, `wait`, `resume` and `followUp` for one-use continuations, and `cancel`, `confirmCancel` and `quarantine` for recovery. Terminal settlement still uses the existing completion and failure tools.

Artifact retrieval and consumption are separate. The recipient needs an exact worker binding and its managed read grant to consume. The mutation ledger reserves the `consume:` prefix for one winner per project and reference. The same caller and delivery may recover that receipt while access remains valid. A competing delivery is refused.


Use existing A2A cancellation and follow-up capabilities where available. Defer extra aliases, subscriptions and capacity tools until a client needs them. Denials must avoid disclosing invisible members. Distinguish unauthorized, conflict, stale attempt, unavailable and unknown outcome. Log authenticated actor, policy decision and correlation IDs without secret values or raw private prompts.

### Adapter protocol and operator view

```mermaid
sequenceDiagram
    participant C as Caller
    participant S as Spur
    participant W as Bound coordinator
    participant P as Provider
    C->>S: Send request with stable message ID
    S-->>C: Task and context IDs
    W->>S: Claim and record dispatch intent
    W->>P: Submit once
    P-->>W: External reference or acknowledgment
    W->>S: Bind reference and renew claim
    P-->>W: Question or result
    W->>S: Persist waiting state or settle with evidence
    C->>S: Get task or answer in context
```

For pull-only providers, a scheduled client can request work through a trusted coordinator. Keep the worker token there. Require atomic assignment of the provider session, a bounded deadline and evidence of progress. The adapter translates provider states and handles webhook authentication. Spur arbitrates attempt validity, duplicate delivery and final state.

Extend existing fleet and task views with linked assignments, thread, provider-independent status, selected deployment, evidence, age, last observation and safe actions. Filter by type, project, parent, provider, member and state. Keep operational volume out of WBS completion metrics. Show unknown capacity, pending cancellation and blocked approvals explicitly. Apply [Spur UI guidance](../../DESIGN.md) to keyboard navigation, status labels and focus. Authorization applies to UI reads and actions too.

## 5. Tradeoffs and open questions

Reuse G92 claims and G82 threads. A separate WBS per request would pollute planning and duplicate evidence. The shared model requires precise caller checks and restart-safe attempt records. Resolve principal propagation, safe wait resumption and remote artifact limits with fixtures before enabling a live target.

## 6. Integrated acceptance

Use a temporary project with two scoped principals and a fake external endpoint. Drive real MCP and A2A routes through submission, restart, suspended input, cancellation and replay. Capture one dispatch, stable IDs, cross-project denials and digests. In a real browser, exercise keyboard filters on the same records and save the trace with redacted responses. Record evidence in the owning task before certification.
