---
kind: design
title: MCP, A2A and workflow operational execution observability
status: implemented
created_at: 2026-12-21
updated_at: 2026-12-21
related: [J95, J94, J93, E72]
tags: [contract, J95, observability, workflow]
---

# MCP, A2A and workflow operational execution observability

## 1. Placement decision

Observabilities owns runtime operations and their health. Histories owns imported agent-session forensics, including tool invocations recorded by an agent. A local MCP server may serve many agents and other clients, and an imported agent session may contain calls to remote MCP servers. The populations and timestamps differ. Keeping MCP, A2A and Workflow together provides one investigation path across protocol calls, workflow execution, System Events and Trace. Histories Tool Using links to the MCP tab. The existing Integrations usage read remains available for configuration and adoption.

Moving MCP alone to Histories improves proximity for session analysts at the cost of splitting incident diagnosis. Combining protocols in one tab saves space at the cost of distinct dimensions. Dedicated tabs fulfill J95 and preserve the J92 module boundary. This extends existing data ownership and requires no new ADR.

## 2. Measurement contract

| Surface | Counting unit and time | Grouping | Outcomes |
| --- | --- | --- | --- |
| MCP | One recorded completed tool attempt, event occurrence time | tool name, origin, access, via, optional actor | success, failed, refused |
| A2A | One inbound listener request or one logical outbound client operation, event occurrence time | direction, normalized operation, optional member | success, failed, refused, cancelled, unknown |
| Workflow | One persisted run id, run start time | workflow name, status | done, failed, cancelled, nonterminal or unknown |

MCP uses existing `mcp.tool.called` and `mcp.tool.failed` events with duration and identity. Move authorization within the measured attempt boundary while preserving enforcement, and classify scope refusal structurally. Bearer denials remain separate because a tool may never have been identified. No argument values, body, token, or raw remote error enters new telemetry.

A2A uses metadata-only `a2a.request.completed` events with `direction` (`inbound` or `outbound`), `operation` (card, send, get, cancel, subscribe and other recognized operations), `outcome`, nonnegative `durationMs`, optional member and status code. Preserve existing message and cancel events for forensic correlation and legacy Integrations. Each inbound supported route records one request including authorization failures. For streams count connection establishment outcome, excluding frames and later task outcomes. Outbound public native client methods measure parsing and validation, including the separate subscription establishment. One internal credential refresh belongs to the logical operation. Each polling GET is a call. A round-trip may appear twice when both sides are recorded. Bound and redact identities using the event catalog. Avoid raw paths containing ids as operation names. Emit best effort and preserve protocol outcomes.

Existing historical intake/cancel events indicate legacy partial coverage and cannot reconstruct complete request counts. Scope is the project's listener and native A2A client, including CLI and workflow composition roots. Remote peers' private storage is outside the local denominator.

Workflow uses the durable `runs` table. The lifecycle adapter and engine can both emit `workflow.run.started`, and paused runs can be finalized again. Filter by start timestamp with one row per id. Group `done` as success, `failed` as failed, `cancelled` as cancelled and identify running, paused, interrupted, pending or unknown. Duration is completed minus started only for known terminal rows. A run's outcome can change as it completes or resumes. Trace links use durable run id. Preserve existing lifecycle events for diagnostics.

## 3. Query contract

Use existing SQLite `system_events` and `runs`. Preserve existing protocol usage consumers. Add operational aggregation in the domain over required event names and run rows with typed read contracts through the existing observability module. Keep aggregation in the domain/application layer. Use parameterized half-open `[since, until)` filters, following DecisionLogDao volume bucket sizing (at most 240 buckets). All three metrics use the same normalized window. All reflects every kept record: `mcp` and `a2a` events have no row limit by default and `runs` is never trimmed (task 1681). Return outcome counts, direction and per-dimension rows with count and measured average/p95 latency. Use server-side grouping across the complete retained window, with bounded recent operation/run records in stable timestamp/id order. Record retention policy and label partial legacy A2A coverage. Query errors surface independently from empty success. Summary and tabs use the same aggregation semantics.

## 4. Flow and ownership

- MCP dispatch and A2A inbound/outbound completion → EventBus → bounded catalog projection → local system event ledger.
- Workflow engine → RunDao persisted lifecycle → operational query, with events available for Trace correlation.
- Domain query → application service → server handler/contract → Observabilities Summary, MCP, A2A and Workflow tabs.
- Histories Tool Using → deep link to Observabilities MCP, preserving separate populations.

## 5. Verification

Exercise real MCP success, unknown tool and scope refusal, A2A supported calls and subscription, refused and failed calls, native client retry/polling and CLI/server event persistence. Prove absence of sensitive payload values and that telemetry errors preserve protocol outcomes. Seed persisted run states and duplicate lifecycle rows, then exercise pause/resume and compare counts to unique run ids. Validate dense windows, boundary timestamps, empty/legacy data and failed query states. Browser checks cover tabs, range change, Summary navigation, Histories link, keyboard access and Trace navigation. Use focused workspace tests and feature verification gates.
