# spur agent

> Run and inspect supported coding agents. **This is Spur's single LLM execution surface** —
> every model call in Spur (sp skills, workflow `agent.run` actions, fleet dispatch) routes
> through `spur agent run`. Spur owns no other path to a model (it is not a BYOK LLM
> platform — ADR/PRD).

## Subcommands

| Subcommand | Description |
|---|---|
| `run <prompt>` | Execute a prompt or slash command via a coding agent |
| `list` | List detected coding agents; with `--specs`, list agent specs |
| `status` | Live status per agent spec (supervisor-backed) |
| `usage` | Run-once provider usage capture that refreshes quota-owned executor availability |
| `report` | *Hidden hook plumbing.* Report a fleet member lifecycle state (`working`/`idle`/`blocked`) from a host hook |
| `doctor-hosts` | Probe each installed host's wake channel and version, and write the capability report |
| `doctor [agent]` | Check agent readiness (usable, authenticated, version) |
| `dogfood-gate` / `dogfood-validate-report` | Dogfood-testing gates: pipeline-driving refusal and report validation |
| `dogfood-run` | Deterministic halves of `dogfood-pipeline` (hidden transport: plan, bounded attempts, drift, certify, guarded publish) |
| `trace <runId>` | Run lineage (workflow → agent runs), optionally followed to completion |
| `wait [specId]` | Identity-pinned wait for an occupant run to reach a lifecycle state, or (`--inbox`) for a guest's queued work |
| `loop` | Supervisor-internal self-draining loop for an agent spec (hidden from `--help`) |
| `start <spec-id>` | Start a supervised agent process (requires `spur self serve`) |
| `stop <spec-id>` | Stop a supervised agent process (requires `spur self serve`) |

## spur agent run

```
spur agent run [options] <prompt>
```

| Flag | Description |
|---|---|
| `--agent <name>` | Fleet **member id** (a declared `agent.fleet.members[]` id — the member's delivery is chosen for you: a warm inbox turn when it is live under `spur self serve`, else a cold subprocess on its executor, ADR-148), role, executor, agent binary, `auto`, or `inline`. A **role** (`scribe`/`coder`/`reviewer`/`planner`) selects the starting tier; an **executor** pins a configured profile; a bare binary name works with a one-time warning; `auto` (default) resolves via the `agent` config block. Explicit `inline` requests host-session execution; on headless surfaces (this command is headless) a role/tier fallback resolves with one warning (ADR-087 — substitution over rejection; the G5 exit-2 rejection is retired). For a **fleet member** the delivery is chosen for you: a warm keyed inbox turn when the member is live under `spur self serve`, an A2A remote turn when the member declares `a2a` (read-only work, in-process when no serve runs), a cold subprocess on a local member's declared executor when it is not live (default-on, exit 0 when the subprocess starts), or an exit-2 refusal naming the member when it is declared but unusable (`enabled: false`, no resolved executor, ambiguous address). Every other selector starts a subprocess. |
| `--spec <id>` | Agent spec id (occupant addressing; a fleet member such as `myapp-coder-1`); pairs with `--drain` |
| `--continue` | Resume the previous agent session |
| `--model <name>` | Agent model argument (explicit `--model` wins over the configured one) |
| `--mode <mode>` | Agent output mode: `text` \| `json` (default: `text`) |
| `--cwd <path>` | Working directory for agent execution |
| `--drain` | Prepend pending inbox messages for the `--spec <id>` occupant |
| `--json` | Output machine-readable JSON |
| `--json-envelope` | With `--json`, wrap output in the `{ok, data\|error}` envelope |

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Agent-not-found (or known-but-unusable per phase config) |
| 2 | Invalid arguments (unknown selector; explicit `inline` on this headless surface) |
| 3 | Agent execution failure |

### `--agent` resolution

`--agent` (default `auto`) resolves via the `agent` config block. The value-semantics contract
(`inline` / `auto` / `<name>` and the one rule, value table, executor precedence chain) is the
SSOT in
[cross-cutting.md](../../plugins/sp/skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
The resolution steps below are specific to `spur agent run` (the subprocess surface):

1. An explicit `--agent` value wins: a declared fleet **member id** first (ADR-148 — the member
   delivers the work; the delivery and its reason are printed and written to the run's durable
   record), then **role** (the closed Layer-1 vocabulary), then configured **executor**, then a
   bare coding-agent binary (one-time shim warning). Unknown values are rejected with exit 2 at
   the flag boundary, before any process spawns. An active member id that claims a coding-agent
   binary name, an executor name (when it runs a different executor) or `auto`/`inline` is a
   config error naming both, so no selector silently changes meaning.
2. Omitted / `auto` resolves `agent.default` as the **default role** (recommended `coder`; a
   configured executor name still resolves during the transition with a one-time warning), and
   the stage registry's `model_policy` starts on the cheapest eligible executor at that tier.
3. On miss, the static Tier-1 priority resolver picks the first usable Tier-1 agent — the
   legacy behavior preserved when no `agent` config is present.
4. An explicit `--model` always wins over the resolved executor's configured model.

(Phase-based routing is retired: `default-by-phase` was removed in task 0452 and prompt-regex
phase detection in 0536 R4.)

### `--drain` (fleet occupant)

`--drain` resolves the addressed `--spec <id>` as an **agent spec id** (a different namespace
from the coding-agent type; a legacy `--agent <spec-id>` still works during the transition with a
one-time warning), folds that spec's pending inbox messages into the prompt, and
rewrites the selector to the spec's executor before dispatch. Phase 1-3 has no live stdin,
so prepending is how deferred messages reach the agent.

### Examples

```bash
spur agent run "Add a login endpoint to src/auth/"
spur agent run "Fix the failing test" --agent codex
spur agent run "Continue" --continue
spur agent run "Refactor the DB layer" --agent gemini --model gemini-2.0-flash
spur agent run "Summarize the diff" --agent grok
spur agent run "Generate a summary" --mode json --json
spur agent run "Run the tests" --cwd ./packages/domain
spur agent run "Work on task 0089" --spec myapp-reviewer-1 --drain
```

### JSON shape

`--json` emits a machine-readable envelope:

```json
{
  "exitCode": 0,
  "stdout": "...",
  "stderr": "...",
  "durationMs": 1234
}
```

## spur agent usage

```
spur agent usage [options]
```

| Flag | Description |
|---|---|
| `--dry-run` | Print would-be changes; write neither the snapshot nor any config |
| `--source <source>` | Usage source implementation |
| `--json` | Output machine-readable JSON |

Run-once provider usage capture (codexbar) that refreshes quota-owned executor
availability. Schedule it externally (cron/launchd); `spur self serve` never runs it.
Healthy providers whose windows are exhausted disable their executors (owner
`quota`); recovered headroom re-enables them. Providers matching no configured
executor are listed as unmapped, never guessed. A missing or failing codexbar
run is fail-closed: nothing is written and the command exits non-zero.

## spur agent status

```
spur agent status [options]
```

| Flag | Description |
|---|---|
| `--server <url>` | Supervisor API URL for live run status and member session (default: registered local project's canonical gateway API, `http://localhost:<gateway.port><prefix>/api`; direct `http://localhost:<server.port>/api` only for an unregistered project) |
| `--json` | Output machine-readable JSON |

One row per agent spec: `id`, `type`, live `status`, `pid=<n>` where a process exists, and the
member session (`<mode>` plus `id=<8-char short>` in resume mode; `-` when none). Liveness and
session come from the server supervisor (`GET /api/processes`); an unreachable server reports
every spec `stopped` with a stderr warning. `--json` carries the full session object
(`{ mode, id }`).

## spur agent list

```
spur agent list [options]
```

| Flag | Description |
|---|---|
| `--specs` | Hidden since A372 1594: agent specs are listed by `spur agent status`; the flag is still accepted with unchanged output |
| `--server <url>` | With `--specs`: supervisor API for live run status (default: registered local project's canonical gateway API, `http://localhost:<gateway.port><prefix>/api`; direct `http://localhost:<server.port>/api` only for an unregistered project) |
| `--json` | Output machine-readable JSON |
| `--json-envelope` | With `--json`, wrap output in the `{ok, data\|error}` envelope |

With `--specs`, each row carries live run status merged from the server's supervisor: trailing `status` column plus `pid=<n>` where a process exists, then the member session (`<mode>` + `id=<8-char short>`; `-` when none).
When `spur self serve` is unreachable, the listing falls back to all `stopped` with a stderr warning.
In `--json` (here and in `agent status`), each spec carries `source`: `file` (with `path` to its
`.spur/agents/<id>.yaml`) or `fleet` (derived from `agent.fleet`; no `path`).

Detected agents (canonical ids from `ts-ai-runner` `DISPLAY_ORDER`, 0.4.8+): `claude`, `codex`,
`gemini`, `pi`, `omp`, `opencode`, `antigravity-cli`, `openclaw`, `hermes`, `grok`.
(`antigravity` is a deprecated alias of `antigravity-cli`.) Text mode prints
`ok|missing <name> [version]`.

### JSON shape

```json
{
  "agents": [
    { "name": "claude", "installed": true, "version": "2.1.183 (Claude Code)", "channels": [], "error": null }
  ]
}
```

## spur agent doctor

```
spur agent doctor [options] [agent]
```

| Argument | Description |
|---|---|
| `agent` | Single agent to check (omit for all) |

| Flag | Description |
| `--hub-profile <path>` | Opt-in, read-only remote hub probe from a hub client profile (reachability, host policy, authentication, scopes; 1656 R6) |
|---|---|
| `--probe-health` | Opt into model health probing (liveness questions are never cached) |
| `--force-refresh` | Bypass the detection cache, re-run, and rewrite it |
| `--json` | Output machine-readable JSON |

Readiness check per agent. Text mode prints an aligned table
(`<✓|✗> <usable|missing> <agent> <tier> <version>`) with a
`STATUS AGENT TIER VERSION` header and an `N usable, M missing (tier-1)` footer.
No AUTH column — the auth signal cannot distinguish "not authenticated" from
"no probe registered for the provider", so it misreported usable agents (0621).
`--json` still emits `authenticated` per agent (used by the `doctor.probe` built-in).
**Exit 1 if any tier-1 agent is not usable.** Backed by `ts-ai-runner` `DoctorRunner`.

### JSON shape

```json
{
  "agents": [
    { "agent": "claude", "installed": true, "authenticated": true, "usable": true, "tier": 1, "version": "...", "error": null }
  ]
}
```

## spur agent trace

```
spur agent trace [options] <runId>
```

| Argument | Description |
|---|---|
| `runId` | Run id to trace (a workflow run or an agent run) |

| Flag | Description |
|---|---|
| `--follow` | Poll until every run in the lineage reaches a terminal status |
| `--timeout <ms>` | `--follow` budget (default 600000); on expiry one checkpoint line is printed and the exit code is 1 |
| `--json` | Print `{ rootRunId, nodes: [{ runId, kind, status, parentRunId, sessionIds, logPath }] }` |

## spur agent loop

```
spur agent loop [options]
```

| Flag | Description |
|---|---|
| `--spec <id>` | Agent spec id / message recipient (required) |
| `--poll <ms>` | Wakeup backstop timeout in milliseconds (default `2000`) |

Supervisor-internal: `spur self serve` spawns one loop per started spec (`spur agent start`); not run by hand.
Each iteration: check the agent inbox → drain pending messages into a prompt → run the agent
→ wakes on ledger events (message sent, strategy/capacity change, completion receipt); `--poll` is the no-event backstop. Runs until `SIGINT` / `SIGTERM`, or until its parent `spur self serve` disappears: the loop re-reads `process.ppid` every poll and shuts down when it changes, so a `SIGKILL`ed serve cannot leave an orphan loop (1088 R2).

Not a public verb: do not invoke it from skills, workflows, or scripts — use `spur agent start` / `stop`
(or `agent.fleet.enabled: true` + `spur self serve`) instead.

## spur agent report

```
spur agent report --state <state> --seq <n> [--json]
```

Hidden hook plumbing: the `agent-lifecycle` plugin hook calls it; not run by hand. The member id is
`SPUR_SPEC_ID`. Exit `0` accepted or stale, `2` missing member id, unknown state or non-numeric sequence.

| Option | Description |
|--------|-------------|
| `--state <state>` | `working`, `idle` or `blocked` |
| `--seq <n>` | Monotonic sequence; a stale one is ignored |
| `--json` | Print `{accepted, observation}` |

## spur agent start

```
spur agent start [options] <spec-id>
```

Starts a supervised agent process via `spur self serve`.

| Flag | Description |
|---|---|
| `--server <url>` | Server API URL (default: registered local project's canonical gateway API, `http://localhost:<gateway.port><prefix>/api`; direct `http://localhost:<server.port>/api` only for an unregistered project) |
| `--json` | Output machine-readable JSON |

Exit `1` when the server is unreachable or the start fails.

## spur agent stop

```
spur agent stop [options] <spec-id>
```

Stops a supervised agent process via `spur self serve`.

| Flag | Description |
|---|---|
| `--server <url>` | Server API URL (default: registered local project's canonical gateway API, `http://localhost:<gateway.port><prefix>/api`; direct `http://localhost:<server.port>/api` only for an unregistered project) |
| `--json` | Output machine-readable JSON |

## spur agent dogfood-gate

```
spur agent dogfood-gate [options] [testee]
```

Deterministic Phase 1.0 / W8 gate for the `sp:dogfood-testing` skill, absorbed from the retired
`plugins/sp/scripts/dogfood-testing/detect-pipeline-driving.ts` (script-absorption PR-7). Exit `2`
refuses a testee that drives a pipeline, or a mutating `--fix` mode, without an explicit
`--max-retry`; exit `0` proceeds (stdout may carry the implement-heavy advisory); exit `1` is a
usage error.

| Flag | Description |
|---|---|
| `--testee <string>` | The testee invocation under evaluation (positional alias) |
| `--max-retry-present` | The operator already supplied an explicit `--max-retry` |
| `--steps <labels>` | Derived step labels joined by `\|\|` (Phase 1 W8 re-check) |
| `--json` | Print the gate result as JSON |

## spur agent dogfood-validate-report

```
spur agent dogfood-validate-report [options] [file]
```

Validate a dogfood report against the report contract, Cost block included (absorbed from the
retired `validate-report.ts`). Exit `0` clean, `2` validation failed (error codes on stdout),
`1` usage error or unreadable file.

| Flag | Description |
|---|---|
| `--file <path>` | Report markdown path (positional alias) |
| `--json` | Print the validation result as JSON |

## spur agent dogfood-run

```
spur agent dogfood-run [options]
```

Hidden deterministic transport for the workflow-owned `dogfood-pipeline.yaml` graph (feature
H41, tasks 1639/1640). One hidden verb with `--action <name>` keeps each workflow shell action a
single logical command; every action writes its route token under
`.spur/run/<runId>-dogfood-<state>-route.txt` and the workflow transitions read the route.

| Flag | Description |
|---|---|
| `--action <action>` | `preflight` \| `plan` \| `select` \| `settle` \| `decide` \| `repair-start` \| `repair-result` \| `monitor` \| `next` \| `finalize` \| `publish` |
| `--run <runId>` | Workflow run id |
| `--testee <invocation>` | Frozen testee invocation string (quoted, verbatim) |
| `--max-retry <value>` | Normalized outer `--max-retry` value (validated non-negative integer) |
| `--executor <name>` | Driver executor (`host` only; any other value routes `blocked`) |
| `--agent <name>` | Testee-scoped agent (forwarded to the testee only, never the driver) |
| `--chain-follow <bool>` | Read existing chained-leg artifacts only (never execute the leg) |
| `--full <bool>` | Expand report narrative prose (six headings stay mandatory) |
| `--task <bool>` | Optional review-template task sink (created at most once) |
| `--date <YYYY-MM-DD>` | Report path date component |
| `--outcome <outcome>` | Settle outcome: `done` \| `failed` \| `unknown` \| `skipped` |
| `--reason <text>` | Settle reason |
| `--log <path>` | Attempt log path |
| `--proof-window <state>` | `open` \| `closed` — open freezes the tracked mirror (`mirror-sync-pending`) |
| `--task-sink <bool>` | Publish-time task-sink flag |
| `--spur-bin <bin>` | Spur binary used for the one-shot task sink |
| `--now <iso>` | Timestamp override (fixtures/tests) |
| `--json` | Output machine-readable JSON |

## Agent spec sources

An agent spec is the addressable identity behind `--spec`, `wait`, `start`/`stop`, and
`message --to`. `spur agent status` merges two sources:

1. Hand-authored `.spur/agents/*.yaml` files.
2. Members declared under `agent.fleet.members` in project config. Spec ids are
   `<project-slug>-<member-id>`; a member id defaults to `<role>-<n>` (project `myapp` →
   `myapp-planner-1`, `myapp-coder-1`, `myapp-reviewer-1`). On an id clash the fleet
   declaration wins. Fleet specs are derived in memory — nothing is written to `.spur/agents/`,
   and stale `fleet:generated` files there are ignored.

```yaml
agent:
  fleet:
    enabled: true          # `spur self serve` supervises and autostarts enabled members
    strategy: gtd          # rest = no autonomous dispatch; gtd = auto-dispatch todo tasks tagged `fleet:auto`
    orchestrator: planner-1
    members:
      - { role: planner, purpose: orchestrator }
      - { role: coder, executor: pi-k3, id: coder-1 }
      - { role: reviewer }
```

Preview the resolved fleet with `spur projects list --fleet`. Pipelines dispatch into it with
`--agent fleet` (`executor: 'fleet'`; `executorFallback: traditional` falls back when no member is free).

## See Also

- [Daily Development Guide](./how_to_use_spur_for_daily_software_development.md) — §5.2 Implementing
the legacy message noun retired in G82 1551 — use the A2A `contextId` thread surface (`a2a.threads.send`).
- `docs/04_DESIGN.md` — §1.1 `spur agent` family (canonical surface)

## spur agent caller-issue

```
spur agent caller-issue [options] <callerId>
```

Issue one machine-local caller credential (1656 R2; ADR-162). The raw token is printed once on
stdout; `~/.config/spur/callers.json` (0600) stores only its SHA-256 digest. No token is accepted
as a command-line argument.

| Flag | Description |
|---|---|
| `--scope <scope>` | Scope to grant (repeatable): `mcp:read`, `mcp:write`, `a2a:send`, `worker`, `api` |
| `--project <id>` | Project selector to limit the caller to (with `--member`: the worker member binding) |
| `--member <id>` | Member instance id the caller is bound to (requires `--project`) |
| `--expires-in <days>` | Positive integer days until expiry (default 90) |
| `--json` | Output machine-readable JSON (includes the one-time token) |

## spur agent caller-rotate

```
spur agent caller-rotate [options] <callerId>
```

Atomically replace one caller's token digest; the new token is shown once and takes effect on the
next request.

| Flag | Description |
|---|---|
| `--json` | Output machine-readable JSON (includes the new one-time token) |

## spur agent caller-revoke

```
spur agent caller-revoke [options] <callerId>
```

Revoke one caller credential (effective on the next request).

| Flag | Description |
|---|---|
| `--json` | Output machine-readable JSON |

## spur agent doctor-hosts

```
spur agent doctor-hosts [options]
```

| Option | Description |
|---|---|
| `--agents <csv>` | Agents to probe (repeatable; default `codex,claude,pi`) |
| `--out <file>` | Report path relative to the project (default `docs/reports/fleet-host-capabilities.json`) |
| `--json` | Machine-readable report |

