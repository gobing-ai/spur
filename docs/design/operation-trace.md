---
kind: design
title: Operation execution paths and results in Trace
status: proposed
created_at: 2026-12-22
updated_at: 2026-12-22
related:
  - docs/features/E722_operation-execution-paths-and-results-in-trace.md
  - docs/features/G85_one-operation-core-behind-cli-rest-mcp-a2a-and-gtd.md
  - docs/00_ADR.md#adr-163-one-operation-catalog-behind-every-surface-with-direct-and-agent-work-execution
  - docs/design/spur-op-dispatch.md
  - docs/design/integrations-module.md
  - docs/design/operational-execution-observability.md
tags: [E722, observability, trace, a2a]
---

# Operation execution paths and results in Trace

## 1. Issue and scope

Trace shows lineage as a flat list of run ids and statuses. No API or Board surface returns the
operation, whether its work is done, or why a fleet stage failed. This design adds one read model
for agent-work operations and shows it in two existing places. It records no operation identity
(G85 does), adds no route, tab, module or table, and never starts, retries or cancels work.

## 2. Read model

`packages/app/src/services/operation-trace-service.ts` is the only place that joins the facts. Both
views read it, so they cannot disagree.

| Field | Source | When absent |
| --- | --- | --- |
| `operationId`, `op`, `target`, `origin`, `caller`, `parentOperationId` | `runs.metadata_json.$.operation`, else `inbox_messages.op` and message id | `null` |
| `workflow`, `stage` | `runs.workflow_name`, `action_runs.node` | `null` |
| `executor` | action result `surface`, `agent`, `memberId` | `null` |
| `messageId` | action result, else `coordination_runs.message_ids_json` | `null`; always `null` for host work |
| `turn` | `coordination_runs.status`, else the action or run status | `not-recorded` |
| `work`, `workDetail` | §3 | `not-recorded` |
| `cause` | §4 | `null` |
| `startedAt`, `durationMs` | action duration, else coordination timestamps | `null` |
| `evidence` | run id, log path, session ids, artifact names | empty list |

`turn` is `running`, `input-required`, `completed`, `failed`, `cancelled` or `not-recorded`. An
absent value stays absent in the response; the UI labels it "not recorded". Nothing derives success
from a missing value.

One operation is one `operationId`. A run without one is shown as a run with no operation, not given
a synthetic id.

## 3. Work

- `task.*` and `feature.*`: `evaluateSpurOpDone`, the evaluator A2A already uses. Result `done` or
  `not-done`, with its detail as the unmet condition.
- `stage.run`: the parent stage's action result, because a stage has no corpus condition.
- Any other or unknown operation: `not-recorded`.

The corpus condition is evaluated when read, so the UI labels it "Work (now)". A turn still running
shows its work as `not-done`, never as failed. One response evaluates each target once.

## 4. Failure cause

`executeFleetWorkItem` replaces the member's error with "Fleet work-item contract failed; inspect
member run …" and drops `stderrTail` (`fleet-work-item.ts:524`). The projected result gains one
field, `cause`: the member error followed by its stderr tail, through `redactAndBound`, at most
2,000 characters. The existing error text, outcome and exit handling do not change.

Read order: the stored `cause`; then the stderr lines of the member's run record through the existing
confined, redacted `inspectRunRecord`; then `null`. The second step gives runs recorded before this
change a cause when their log still exists. The member run id is always linked.

## 5. API

Both changes add fields to existing responses.

| Route | Addition |
| --- | --- |
| `GET /api/observability/agent-trace/:runId` | Per node: the §2 fields. Stage steps are nested by `parentRunId` |
| `GET /api/observability/a2a?operations=1` | `operations: { rows, truncated }`, newest first, at most 100, half-open window on start time |

`operations=1` keeps the Summary tab, which reads the same route, free of the per-row corpus reads.
Without it the response is unchanged. Existing 400, 404 and 500 behavior stays. Response shapes are
Zod schemas in `packages/contracts/src/observability.ts`. Prompts, message bodies and answers are
never returned.

## 6. Board

- **Trace tree.** Replaces the flat list in `ExactRunLineage` with nested semantic lists: workflow →
  stage → operation and executor → member run. Each step shows status as icon and text, and duration
  when recorded. Turn and Work are separate labelled values. A failed step shows its cause inline with
  links to the member run and, when present, the message.
- **Operations list.** A table in the Observability A2A tab: operation, target, executor, turn, work,
  duration, parent run. A row's operation is a link that opens Trace at its run. Loading, empty, error
  and truncated states are separate. Below 640 px it stacks like the other Observability tables.
- **Message link.** Trace links to the A2A sequence with the existing `a2a.threadId` and `a2a.since`
  filters plus one new `a2a.messageId`, which focuses and opens that message. The sequence already
  links a message to Trace through `traceLink`; it gains the operation name. An unknown message id
  shows "message not found", not an empty view.

## 7. Acceptance proof

`apps/web/tests/operation-trace.heavy.test.ts`, run by `bun run test:heavy`, builds the Board, serves
it from the real server over a seeded temporary project and database, and drives Chromium. Seeds:
one host `task.run`, one fleet `task.run` with an ended turn and an unfinished task, one failed fleet
stage carrying a fake secret, and one old run without identity. It covers R1–R8, including row counts
before and after, and writes `.spur/run/operation-trace.json` plus screenshots.

## 8. Tradeoffs

- **Work is current, not historic.** A task reopened later shows not done for an old operation.
  Storing a verdict per operation would duplicate the corpus.
- **Capped list.** 100 rows bound the corpus reads; a narrower time range reaches older ones.
- **Extending responses, not a new route.** Smaller public surface, at the cost of one query flag.
