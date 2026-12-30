# spur agent

Run and inspect supported coding agents. This is Spur's **single LLM execution surface** — every
model call in Spur (skills, workflow `agent.run` actions, team-mode runs) routes through
`spur agent run`. Spur owns no other path to a model.

## Subcommands

| Subcommand | Description |
| --- | --- |
| `run <prompt>` | Execute a prompt or slash command via a coding agent |
| `list` | List detected coding agents (agent specs are listed by `status`; `--specs` is a hidden alias) |
| `report` | Report a fleet member lifecycle state (`working`/`idle`/`blocked`) from a host hook |
| `doctor-hosts` | Probe each installed host's wake channel and version |
| `doctor [agent]` | Check agent readiness (opt-in `--hub-profile <path>` read-only hub probe) |
| `caller-issue <callerId>` | Issue one machine-local caller credential (token shown once) |
| `caller-rotate <callerId>` | Atomically replace one caller credential token |
| `caller-revoke <callerId>` | Revoke one caller credential |
| `dogfood-gate` / `dogfood-validate-report` | Dogfood-testing gates (pipeline-driving refusal, report validation) |
| `status` | Show agent specs with live process status and member session (requires `spur self serve`) |
| `usage` | Run-once provider usage capture that refreshes quota-owned executor availability |
| `start <spec-id>` | Start a supervised agent process (requires `spur self serve`) |
| `stop <spec-id>` | Stop a supervised agent process (requires `spur self serve`) |

## spur agent run

```bash
spur agent run [options] <prompt>
```

| Flag | Description |
| --- | --- |
| `--agent <name>` | Role, executor, agent binary, `auto`, or `inline` (host-session; on headless surfaces a role/tier fallback resolves with one warning) |
| `--spec <id>` | Team agent spec id (occupant addressing; pairs with `--drain`) |
| `--continue` | Resume the previous agent session |
| `--model <name>` | Agent model argument |
| `--mode <mode>` | Agent output mode: `text` \| `json` |
| `--cwd <path>` | Working directory for agent execution |
| `--drain` | Prepend pending inbox messages for `--spec <id>` |
| `--json` | Output machine-readable JSON |

`--agent` resolves in this order: explicit value (role → configured executor → bare binary with a
one-time warning) → `auto` via the `agent` config block (default) → static detection fallback. An
explicit `--model` always wins over the executor's configured model.

Exit codes: `0` success · `1` agent not found or unusable · `2` invalid arguments · `3` execution
failure.

```bash
spur agent run "Add a login endpoint to src/auth/"
spur agent run "Fix the failing test" --agent codex
spur agent run "Continue" --continue
spur agent run "Run the tests" --cwd ./packages/domain
spur agent run "Work on task 0010" --spec reviewer --drain
```

> **Team mode:** `--drain` folds the addressed spec's pending inbox messages into the prompt and
> dispatches with the spec's executor. That is how deferred messages reach a subprocess run,
> which has no live stdin.

## spur agent list

```bash
spur agent list [--specs] [--server <url>] [--json]
```

Without flags: detected coding agents. `spur agent status` lists the agent specs; `--specs` is a
hidden alias kept for one release (A372 1594):
`--server` points at the server API for live run status (default: the registered local project's
canonical gateway API, `http://localhost:<gateway.port><prefix>/api`; direct
`http://localhost:<server.port>/api` only for an unregistered project).

## spur agent report

```bash
spur agent report [options]
```

| Flag | Description |
| --- | --- |
| `--state <state>` | Lifecycle state: `working`, `idle`, or `blocked` (required) |
| `--seq <ns>` | Monotonic report sequence in nanoseconds; not greater than the last accepted one → ignored (required) |
| `--json` | Output machine-readable JSON |

An accepted report writes the `agent.lifecycle.changed` ledger row that is the member's current
state: the dispatch strategy treats `blocked` as unavailable, and the Board shows `needs human`.
The member id is always `SPUR_SPEC_ID`. Exit `2` when a required flag is missing or malformed, or
when `SPUR_SPEC_ID` is not set. The `sp` plugin's host hooks call this in the background; outside a fleet they make no call.

## spur agent status

```bash
spur agent status [--server <url>] [--json]
```

Agent specs with live process status and member session, read from the running server.

## spur agent usage

```bash
spur agent usage [--dry-run] [--source <source>] [--json]
```

Run-once provider usage capture (default source `codexbar`) that refreshes quota-owned executor
availability. Schedule it externally (cron/launchd) — `spur self serve` never runs it. `--dry-run`
prints the would-be changes without writing the snapshot or any config.

## spur agent doctor

```bash
spur agent doctor [agent] [--probe-health] [--force-refresh] [--json]
```

Readiness check (installed, authenticated, usable). Detection results are cached —
`--force-refresh` bypasses the cache and `--probe-health` opts into live model probing.
`--hub-profile <path>` adds the opt-in, read-only hub probe (1656 R6): `healthy` | `unreachable` |
`host-rejected` | `unauthenticated` | `insufficient-scopes`, statuses only, no mutation or secret.

## spur agent caller-issue / caller-rotate / caller-revoke

```bash
spur agent caller-issue <callerId> --scope <scope>... [--project <id>] [--member <id>] [--expires-in <days>] [--json]
spur agent caller-rotate <callerId> [--json]
spur agent caller-revoke <callerId> [--json]
```

Machine-local per-caller credentials (1656 R2; ADR-162). The raw token prints once; only its
SHA-256 digest is stored in `~/.config/spur/callers.json` (0600). Scopes: `mcp:read`, `mcp:write`,
`a2a:send`, `worker`, `api`. `--project` limits the caller to one project (with `--member`: the worker
binding); `--expires-in <days>` sets a positive integer lifetime (default 90). No token is accepted
as a command-line argument.

## spur agent trace

```bash
spur agent trace <runId> [--follow] [--timeout <ms>] [--json]
```

Print one execution record as a lineage: the run, the runs that dispatched it and the runs it
dispatched, each with its status, the agent session ids recorded for it and its durable stream under
`.spur/memory/runs/<runId>.md`. `--follow` polls until every run in the lineage is terminal and prints
one checkpoint line before exiting 1 on timeout.

## spur agent start / stop

```bash
spur agent start <spec-id> [--server <url>] [--json]
spur agent stop <spec-id> [--server <url>] [--json]
```

Start or stop a supervised agent process through the running server.

## spur agent dogfood-gate | dogfood-validate-report

```bash
spur agent dogfood-gate --testee "<testee>" [--max-retry-present] [--steps "s1||s2"] [--json]
spur agent dogfood-validate-report --file <report.md> [--json]
```

`gate` exits 2 when the testee drives a pipeline (or a mutating `--fix` mode) without an explicit
`--max-retry`; `validate-report` exits 2 when the report breaks the dogfood report contract.

## Agent specs

`.spur/agents/<id>.yaml` specs are materialized from the fleet declaration when `spur self serve`
starts; there is no CLI verb to hand-author them. `spur agent loop` is supervisor-internal
(hidden from `--help`): the supervisor spawns one per started spec.

## See also

- [Daily development workflow](./daily-development-workflow.md) — where agent execution fits
- [message](./message.md) — multi-agent coordination around specs

<!-- Provenance (invisible)
Generated: 2026-09-11 via the kk-itc-generating three-reference merge.
References: live spur CLI --help output (authoritative; snapshots: agent.txt + verbs/agent_*.txt) >
docs/help carry-over (accuracy) > DeepWiki TOC (structure signal only).
Verified: every command, verb, and flag above matches the live snapshots.
-->

## spur agent doctor-hosts

```
spur agent doctor-hosts [options]
```

| Option | Description |
|---|---|
| `--agents <csv>` | Agents to probe (repeatable; default `codex,claude,pi`) |
| `--out <file>` | Report path relative to the project (default `docs/reports/fleet-host-capabilities.json`) |
| `--json` | Machine-readable report |

