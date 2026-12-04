---
name: spur-cli-message
description: "spur-cli noun reference: operate `spur message` as the durable inter-agent messaging surface - send, inbox, reply, and watch. The inbox that `spur agent run --drain` and `spur agent loop` consume."
see_also:
  - spur-cli
---

# spur message - durable inter-agent messaging

`spur message` is the CLI for **durable inter-agent messages**. Messages are persisted (not
ephemeral), so an agent can drain its inbox on the next `run --drain` or `loop` iteration even if it
was offline when the message was sent. This is the inbox surface that `spur agent run --drain` and
`spur agent loop` consume.

This is a **companion reference**, not an orchestrator. It documents *what each verb is and how to
use it well*.

## Verb map

<!-- generated:inventory:noun:message -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `inbox` | List messages addressed to an agent. | `--agent` `--json` `--json-envelope` `--unresolved` |
| `read` | Mark a message read by its recipient (the operator by default). | `--json` `--json-envelope` `--reader` |
| `reply` | Thread a reply to a message. | `--json` `--json-envelope` |
| `send` | Enqueue a message for an agent. Use --wait to block until the recipient reaches a state. | `--from` `--json` `--json-envelope` `--request-key` `--role` `--timeout` `--to` `--until` `--wait` |
| `show` | Print one message thread: the root and every reply, oldest first, both directions. | `--json` `--json-envelope` |
| `watch` | Follow an agent inbox — surface new messages as they arrive (Ctrl-C to exit). | `--agent` `--interval` `--json` `--json-envelope` |
<!-- /generated:inventory:noun:message -->

All verbs accept `--json` and `--json-envelope`. `watch` applies the envelope per emitted row.
**Exit codes:** `0` success, `1` error, `2` invalid usage.

## `send` - enqueue a message

```bash
spur message send "Please review PR 42" --to reviewer
spur message send "Task 0040 is blocked" --to myapp-coder-1 --from operator
spur message send "Done" --to planner --json
spur message send "Review 0042" --to reviewer --wait --until invoke-exit --timeout 30000
spur message send "Done" --to myapp-planner-1 --request-key 0695-report-42      # retry-safe: same key replays the original receipt
spur message send "Start the pass" --role reviewer          # resolves to exactly one instance
```

Enqueues a durable message addressed to `--to <id>`. The recipient drains it on its next `agent run
--drain` or `agent loop` iteration. `--from` defaults to `operator`.

`--wait` snapshots the recipient occupant **before** enqueue, then waits on that pin in the same CLI
process (G4 wave 2 / ADR-057). Default `--until invoke-exit`. A later occupant cannot satisfy the
wait; enqueue is **not** rolled back if the wait later fails.

### Flags

| Flag | Purpose |
| ------ | --------- |
| `--to <id>` | Recipient address. Mutually exclusive with `--role`. Omitted = the project's orchestrator member (`FleetService.resolveOrchestrator`); with none bound the verb exits 2 and writes no row. |
| `--role <name>` | Address by Layer-1 role or executor name. Must resolve to exactly one materialized instance; zero (`count=0`, candidates `none`) or multi (`count=N` + candidates) matches are hard errors (exit 1); unknown name exits 2 naming the accepted vocabulary (`AGENT_ROLE_NAMES` ∪ executor names). Resolution yields the same spec-id path as `--to`; `--wait` snapshots that occupant pin. (0685 R6 / ADR-075 amendment) |
| `--from <id>` | Sender id (default: `operator`). |
| `--request-key <key>` | Caller-minted idempotency key. The same key with the same body + recipient replays the original receipt (`replayed: true`, no second row/delivery); the same key with a different payload fails with a request-key-conflict error (0832). |
| `replayed` receipt field | Present on keyed sends: `true` when this submission was a replay of an earlier accepted send. |
| `requestKey` receipt field | Present on keyed sends, including replays; echoes the accepted key. Blank keys are rejected. |
| `--wait` | Block until the recipient reaches `--until` (snapshots occupant before send). |
| `--until <state>` | Wait target: `injected` \| `invoke-exit` (repeatable OR). Default `invoke-exit`. `injected` is satisfied when THIS message leaves `queued` — claimed, delivered or failed — not when the recipient's inbox is empty. |
| `--timeout <ms>` | Caller deadline in milliseconds. |
| `--json` | Output machine-readable JSON (`{ msgId, toId, status, wait: { satisfied } }`). |

`--wait` failures use the same error codes as `agent wait`: `occupant_gone`, `run_replaced`,
`wait_stalled`, `timeout` (exit 1).

## `inbox` - list addressed messages

```bash
spur message inbox --agent myapp-coder-1
spur message inbox --agent myapp-coder-1 --json
spur message inbox --agent myapp-coder-1 --unresolved --json
```

Lists messages addressed to `--agent <id>`, oldest first. The body is truncated in plain-text output;
`--json` returns the full body.

### Delivery failure states (0834)

`--unresolved` filters the listing to messages the delivery reconciler holds, and every `--json` row
gains the operator-read fields: `injectAttempts`, `injectError`, `reason`, `runId`, `taskId`, `runStatus`,
`artifacts`. The hold reasons are distinct and durable — never one overloaded status column:

Delivered messages remain eligible for holds until their receipt is verified. Interrupted runs
carry their persisted origin and run status; exhausted attempts keep the same reason on repeated reads.

| `reason` | Meaning |
| -------- | --------- |
| `delivery-failed` | The drain marked the delivery failed (`injectError` carries why), or its run's receipt outcome is `errored`. |
| `attempts-exhausted` | The message burned its bounded redelivery budget (`MAX_DELIVERY_ATTEMPTS`, 0831; renamed by G11); the claim sweeper marks it `failed`. |
| `outcome-unknown` | The drain consumed it and no completion receipt ever arrived: the agent may have edited files. **Never requeued, never auto-released** — a human decides. |
| `run-exit-only` | Its run exited (receipt outcome `run-exit-only`) with no workflow verification result. |

`runId`, `taskId`, and `artifacts` (path-only refs) come only from the persisted run row that lists
the message in its receipt; nothing is inferred from terminal output or process lists. The same
reconciler runs once at `spur agent loop` startup and writes a `reconcile:` summary to the run log
before the first drain.

## `reply` - thread a reply

```bash
spur message reply msg-003 "Acknowledged - starting now"
spur message reply msg-003 "Done" --json
```

Threads a reply to a specific message id. The reply is addressable to the original sender's inbox.

## `watch` - follow an inbox live

```bash
spur message watch --agent myapp-coder-1
spur message watch --agent myapp-coder-1 --interval 1000 --json
```

Polls the inbox and surfaces each **new** message exactly once as it arrives. `Ctrl-C` to exit. With
`--json`, emits one JSON object per new message (machine-consumable); without it, prints plain-text
lines.

### Flags

| Flag | Purpose |
| ------ | --------- |
| `--agent <id>` | **Required.** Agent id to watch. |
| `--interval <ms>` | Poll interval in milliseconds (default: `2000`). Must be a positive integer; exit `2` otherwise. |
| `--json` | Output one JSON object per new message. |

## What this skill is NOT

- **Not the agent runner.** `spur agent run --drain` and `spur agent loop` consume the inbox; this
  reference documents the verbs that *populate* it. See **[agent.md](agent.md)**.
- **Not real-time transport.** Messages are durable and polled, not pushed. `watch` simulates
  real-time by polling on an interval.

## See also

- **`spur agent` (see [agent.md](agent.md))** - `run --drain` and `loop` consume the inbox.
- **`spur task` (see [tasks.md](tasks.md))** - `task update --assignee` wires an agent spec to a
  task.
- **`sp:spur-cli`** SKILL.md - the facade that routes to this reference.

> **Shared option declarations (0618):** options shared across command modules resolve from
> `apps/cli/src/commands/shared-options.ts` (`SHARED_OPTIONS`). Never re-declare a shared flag
> inline in a command module — see SKILL.md "Shared option registry" and
> `docs/04_DESIGN.md` §1.0.1.
