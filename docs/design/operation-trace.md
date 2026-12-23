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

> **Landing status (2026-12-22).** Tasks 1688–1690 build this design. Landed by 1688: §2 read model
> (`OperationTraceService.trace` / `.list`), §3 work, §4 cause, §5 both API additions
> (`agent-trace/:runId` steps + lineage; `a2a?operations=1` bounded list) and the `unreadable` flag
> on `evaluateSpurOpDone`. Board (§6) and the Chromium proof (§7) land with 1689–1690.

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
| `operationId`, `op`, `target`, `origin`, `caller`, `parentOperationId` | `runs.metadata_json.$.operation`, else `inbox_messages.op` with the message id as `operationId`; never the `op` payload | `null` |
| `parentRunId` | `coordination_runs.parent_run_id` | `null` |
| `workflow`, `stage` | `runs.workflow_name`, `action_runs.node` | `null` |
| `executor` | action result `data.surface`, `data.agent`, `data.memberId` | `null` |
| `message` (`id`, `threadId`, `createdAt`) | action result, else `coordination_runs.message_ids_json` | `null`; always `null` for host work |
| `turn` | `coordination_runs.status`, else the action or run status, mapped below | `not-recorded` |
| `work`, `workDetail` | §3 | `not-recorded` |
| `cause` | §4 | `null` |
| `startedAt`, `durationMs` | action duration, else coordination timestamps | `null` |
| `evidence` | run id, log path, session ids, artifact names | empty list |

`turn` maps `exited`, `completed`, `done` → `completed`; `errored`, `failed`, `interrupted` → `failed`;
`running`, `pending` → `running`; `paused` → `input-required`; `cancelled` → `cancelled`; anything else →
`not-recorded`. An
absent value stays absent in the response; the UI labels it "not recorded". Nothing derives success
from a missing value.

One operation is one `operationId`. A run without one is shown as a run with no operation, not given
a synthetic id. A run that shares or descends from an operation id already in the tree joins it under the
earliest run with that id, because a pipeline started by an agent turn has no stored parent run.

## 3. Work

- `task.*` and `feature.*`: `evaluateSpurOpDone`, the evaluator A2A already uses. Result `done` or
  `not-done`, with its detail as the unmet condition.
- `stage.run`: the parent stage's action result, because a stage has no corpus condition.
- Any other or unknown operation, or an evaluation that throws: `not-recorded`.

The corpus condition is evaluated when read, so the UI labels it "Work (now)". A turn still running
shows its work as `not-done`, never as failed. One response evaluates each target once.

## 4. Failure cause

The parent's stored error only says "Fleet work-item contract failed; inspect member run …". A supervised
member run keeps the real one in its own failed `action_runs` row: `error` and a redacted `stderrTail`.
The cause is read, not stored again, so older failures have one too and no write path changes.

Read order: the failed action of the member run, or of the step itself when it has no member run
(`stderrTail`, else `error`); then the stderr lines of the member's run record through the existing
confined, redacted `inspectRunRecord`; then `null`. The generic text is never returned as a cause. The value
is redacted again and limited to 2,000 characters, keeping both ends. The member run is always linked.

## 5. API

Both changes add fields to existing responses.

| Route | Addition |
| --- | --- |
| `GET /api/observability/agent-trace/:runId` | Per node: `steps`, one per `agent.run` or failed action, each with the §2 fields and `childRunIds` |
| `GET /api/observability/a2a?operations=1` | `operations: { rows, truncated }`, newest first, at most 100, half-open window on start time |

`operations=1` keeps the Summary tab, which reads the same route, free of the per-row corpus reads.
Without it the response is unchanged. Existing 400, 404 and 500 behavior stays. Response shapes are
Zod schemas in `packages/contracts/src/observability.ts`. Prompts, message bodies and answers are
never returned.

## 6. Board

Landed (task 1690): `OperationsList.tsx` (own `operations=1` request, separate states, row → Trace), `messageLink` + `a2a.messageId` focus (dropped on filter change), `PinnableTooltip.defaultPinned`, receipt `missing` vs `error` with "message not found", `?tab=` tab init, receipt `op` label. Trace steps link to their message. The Chromium proof (§7) covers R1–R6.

Landed (task 1689): the Trace operation tree (`OperationTree.tsx`, `TraceTab.tsx` ExactRunLineage + `parseAgentTrace`): nested runs → steps → member runs with `<runId>:<action>` folding, Turn/Work (now)/cause/evidence as a `<dl>`, inline cause with member-run link, icon+text status marks, "not recorded" for missing values and the 639 px wrap rules. The Operations list and message links are task 1690.

- **Trace tree.** Replaces the flat list in `ExactRunLineage` with nested semantic lists: workflow →
  stage → operation and executor → member run. Each step shows status as icon and text, and duration
  when recorded. Turn and Work are separate labelled values. A failed step shows its cause inline with
  links to the member run and, when present, the message.
- **Operations list.** A table in the Observability A2A tab: operation, target, executor, turn, work,
  duration, parent run. A row's operation is a link that opens Trace at its run. Loading, empty, error
  and truncated states are separate. It has its own request, so its failure leaves the totals visible, and
  it shows even when there were no transport requests. At 639 px and below it stacks like System Events.
- **Message link.** Trace links to the Observability › A2A sequence (`/board/observability?tab=a2a`) with the existing `a2a.threadId` and `a2a.since`
  filters plus one new `a2a.messageId`, which focuses and opens that message. The sequence already
  links a message to Trace through `traceLink`; its receipt gains an optional `op` name and target. An unknown message id
  shows "message not found", not an empty view.

## 7. Acceptance proof

`apps/web/tests/operation-trace-browser.heavy.test.ts`, run by `bun run test:heavy`, builds the Board, serves
it from the real server over a seeded temporary project and database, and drives Chromium. Seeds:
one host `task.run`, one fleet `task.run` with an ended turn and an unfinished task, one failed fleet
stage carrying a fake secret, and one old run without identity. It covers R1–R8, including row counts
before and after, and writes `.spur/run/operation-trace.json` plus screenshots at 1280 and 639 px. The
component suite stays in `operation-trace.heavy.test.ts`.

## 8. Tradeoffs

- **Work is current, not historic.** A task reopened later shows not done for an old operation.
  Storing a verdict per operation would duplicate the corpus.
- **Capped list.** 100 rows bound the corpus reads; a narrower time range reaches older ones.
- **Extending responses, not a new route.** Smaller public surface, at the cost of one query flag.
