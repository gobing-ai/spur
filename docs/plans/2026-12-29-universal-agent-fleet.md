---
kind: plan
title: Universal agent fleet in Spur
status: draft
created_at: 2026-12-29
updated_at: 2026-12-29
related: [docs/design/fleet-config-declaration.md, docs/design/spur-op-dispatch.md, docs/design/unified-mcp-a2a-orchestration.md]
tags: [proposal, agent, server]
---

# Universal agent fleet in Spur

## 1. Objective and outcome

Let an operator delegate work to a managed bot, follow the conversation, recover from an interrupted run and inspect evidence alongside project work. The operator should be able to answer who owns an assignment, what happened on each attempt and whether its parent passed verification.

This is a design for ideation. Requirement IDs identify proposed outcomes, independent of WBS numbers. Only the baseline describes existing behavior. The first milestone is one authenticated `bot_agent_send` followed by `bot_task_get` returning the correlated result from a real leader through a provider adapter.

### Ownership

| Owner | Contract it maintains | What crosses the boundary |
| --- | --- | --- |
| Spur | Fleet membership, authorization, dispatch, inbox, assignments, attempts, artifact access and operational views | Generic member declarations, A2A messages, scoped MCP tools and worker operations |
| [bot-workspace](../../../bot-workspace/docs/plans/2026-12-29-federated-bot-operations.md) | Bot definitions, organization rules, provider adapters, artifact storage and telemetry collection | Desired members, constraints, verified observations and execution outcomes |
| [Superskill](../../../superskill/docs/plans/2026-12-29-mcp-configuration-portability.md) | MCP configuration conversion, ownership and installation evidence | Client configuration and connection status only |

References assume sibling checkouts. The provider pilot may use guided client setup. No new queue, provider SDK, persona, credential store for vendors or compulsory development task per invocation belongs in Spur.

## 2. Premises and dependencies

### Baseline and gaps at d6b14d1d9f

| Verified source | Reuse | Question for ideation |
| --- | --- | --- |
| [Fleet declaration](../design/fleet-config-declaration.md#L25), [schema](../../packages/config/src/index.ts#L701), [member projection](../../packages/app/src/services/fleet-service.ts#L626) | Project `agent.fleet`, explicit local IDs, project-qualified instances, executor, A2A and pull modes | Can a supported management interface reconcile only members owned by one source and preserve unrelated configuration? |
| [A2A service](../../packages/app/src/services/a2a-task-service.ts#L322), [threads](../04_DESIGN.md#L230) | Inbox request ID as task ID, coordination runs, context threads, deduplication and existing input-required flows | Which metadata and indexes are missing for assignment queries and external attempts? |
| [Operation completion](../../packages/app/src/services/a2a-task-service.ts#L1189), [SpurOp](../design/spur-op-dispatch.md#L127) | Turn completion and corpus completion already differ | Preserve these semantics for ordinary text requests and linked work |
| [Worker service](../../packages/app/src/services/worker-pull-service.ts#L17), [MCP worker tools](../../apps/server/src/modules/mcp/tools-pull-claim.ts#L69) | One active claim per member, expiring attempt token, heartbeat, idempotent identical completion, unknown outcome on expiry | Pull completion accepts completed or failed. Check durable waiting, resumption and reconciliation independently of A2A support |
| [Receiver allowlist](../../apps/server/src/modules/a2a/index.ts#L551), [caller scopes](../../packages/app/src/services/caller-registry.ts#L21), [MCP authorization](../../apps/server/src/modules/mcp/index.ts#L510) | Registered operation filtering and worker identity binding | Verify caller-to-destination restrictions for free text, artifacts and delegated calls. SpurOp globs alone cannot establish them |
| [Namespace resolution](../../packages/app/src/services/mcp-manifest-tools.ts#L259), [artifact projection](../../packages/app/src/services/a2a-task-service.ts#L204) | Namespaced tools and bounded result projection | Prove equivalent identity propagation for manifest tools. Check large remote artifacts separately |

Inspect existing services before proposing schema changes. In particular, test whether existing remote task IDs identify the peer's A2A task or a vendor execution. Overwriting one with the other can break recovery.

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

## 3. Execution sequence

Each row is a candidate ideation slice. Carry IDs into acceptance criteria and mark proven reuse with evidence.

| ID | Priority and dependency | Deliverable and acceptance |
| --- | --- | --- |
| SP-FLEET-001 | P0, first | Map current identity, policy and storage paths. Reconcile a mixed roster twice with no second diff, preserve unrelated members and reject stale revisions |
| SP-FLEET-002 | P0, after 001 | Link operational assignments to threads, parents and optional WBS. Three child results leave parent verification unchanged |
| SP-FLEET-003 | P0, after 001 | Enforce sender, destination, operation, delegation depth, project and artifact restrictions on both protocols. Deny cross-member reads and spoofed actors |
| SP-FLEET-004 | P0, after 002–003 | Publish the ten tools and exercise discovery, send, claim, progress and settlement against the same A2A records |
| SP-FLEET-005 | P0, after 002 | Persist remote correlation, waits, cancellation and recovery. Restart before and after external acknowledgment without duplicating work |
| SP-FLEET-006 | P0, with 004–005 | Validate artifact publication, bounded reads, expiry and revocation with a workspace storage fixture |
| SP-FLEET-007 | P1, after 005 | Rank eligible deployments using fresh observations. Explain pinned, unknown, busy and denied cases |
| SP-FLEET-008 | P1, after 002–006 | Provide linked operator views. Verify filters, visibility, keyboard access and independent corpus gates |

## 4. Risks and verification

Run isolated two-project fixtures with two callers, one worker and one untrusted member. Capture a redacted transcript, state transitions and artifact digests. Exercise duplicate requests across callers, altered payload, heartbeat loss, expired tokens, conflicting completion, interrupted upload, approval denial, concurrent claims and cancellation races. Compare pre-existing A2A and `sp_worker_*` clients before and after. Require one live provider round trip with BW-OPS-004 before claiming interoperability.

Roll out by project with explicit membership. Drain before disabling the new surface. Preserve inbox history, external references and old clients. Prefer additive migrations with upgrade and restore fixtures. Do not create historical WBS tasks. Open decisions for ideation include the supported config mutation path, safe wait resumption, principal propagation and artifact backend limits. Resolve these with failing fixtures before adding schema or infrastructure.

## 5. Follow-up

Coordinate BW-OPS-001 through BW-OPS-003 on identities and claims, BW-OPS-007 on artifacts, and SS-MCP-004 on a read-only discovery probe. Superskill needs the endpoint and authentication contract only. Keep provider research outside Spur.

- [x] Identify evidence, ownership, proposed interfaces, failure cases and ordered requirements.
- [ ] During ideation, map every SP-FLEET ID to existing proof or scoped work and record unresolved decisions.
- [ ] Promote accepted changes through the project ADR, scope and surface process before implementation.
