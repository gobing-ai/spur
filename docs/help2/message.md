the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).

Send and inspect durable inter-agent messages. Messages persist in the project database, so an
agent that is not running right now still receives them — senders and receivers are decoupled.

## Subcommands

| Subcommand | Description |
| --- | --- |
| `send <body>` | Enqueue a message for an agent (`--wait` blocks until a state) |
| `inbox` | List messages addressed to an agent |
| `reply <msg-id> <body>` | Thread a reply to a message |
| `watch` | Follow an agent inbox, surfacing new messages as they arrive |

the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).

```bash
the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).
```

| Flag | Description |
| --- | --- |
| `--to <id>` | Recipient agent id (mutually exclusive with `--role`) |
| `--role <name>` | Address by role or executor name; must resolve to exactly one instance |
| `--from <id>` | Sender id (default: `operator`) |
| `--request-key <key>` | Caller-minted idempotency key. The same key with the same body + recipient replays the original receipt (`replayed: true`, no second row/delivery); the same key with a different payload fails with a request-key-conflict error (0832). |
| `--wait` | Block until the recipient reaches the `--until` state (default: `invoke-exit`) |
| `--until <state>` | Wait target: `injected` \| `invoke-exit` |
| `--timeout <ms>` | Caller deadline in milliseconds |

```bash
the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).
```

> **Delivery semantics:** `send` enqueues; it does not run the recipient. Pair with
> `spur agent run --spec <id> --drain` (store-and-forward) or a supervised member
> (`spur agent start`) for actual dispatch. `--wait --until injected` returns once the message is
> folded into a run; `invoke-exit` waits for the run to exit.

the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).

```bash
the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).
```

`inbox` lists what an agent has received; `--unresolved` filters to messages the 0834 delivery
reconciler holds (`delivery-failed` | `attempts-exhausted` | `outcome-unknown` | `run-exit-only`),
and `--json` rows carry `injectAttempts`, `injectError`, `reason`, `runId`, `taskId`, `artifacts`.
`reply` threads a conversation onto a message.
`watch` polls an inbox (default every 2000 ms) and prints new messages as they arrive — the
session-side half of team coordination (Ctrl-C to exit). With `--json`, each new message is one
JSON object, suitable for machine consumption.

```bash
the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).
```

## See also

- [agent](./agent.md) — `agent run --spec --drain` consumes the inbox

<!-- Provenance (invisible)
Generated: 2026-09-11 via the kk-itc-generating three-reference merge.
References: live spur CLI --help output (authoritative; snapshots: message.txt + verbs/message_*.txt) >
docs/help carry-over (accuracy) > DeepWiki TOC (structure signal only).
Verified: every command, verb, and flag above matches the live snapshots.
-->
