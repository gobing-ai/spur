# spur projects

Manage the Spur multi-project registry: register additional repositories so a server-side
workflow can address and start/stop them.

## Subcommands

| Subcommand | Description |
| --- | --- |
| `add <path>` | Register a project root (`--port` pins the bind port) |
| `remove <target>` | Remove a registered project |
| `list` | List registered projects |
| `status` | Read-only readiness report: registered/local/remote/running counts and the selected project |
| `start [target]` | Start a registered project's server (`--all` for every local entry) |
| `stop [target]` | Stop a registered project's server (`--all` for every local entry) |
| `signals` | Aggregate anonymized failure signatures across registered local projects |
| `clean` | Purge missing project directories, report stale entries and terminate lingering processes |
| `pair` | Pair this machine with a peer over pinned TLS (`--invite` shows a single-use code; `--host <h>` fetches one over SSH, or uses `--code <c>`; `--host <h> --code <c>` pairs) |
| `unpair` | End a pairing: revoke local peer credentials, remove the peer record, then notify the peer (or print the remote cleanup command) |

All verbs accept `--json` (and `--json-envelope`).

## Register and list

```bash
spur projects add ../other-repo --name "Other Repo"
spur projects list [--fleet]
spur projects remove other-repo
spur projects clean [--no-terminate-processes] [--remove-suspects]
```

`add` registers a project root directory; `--name` sets a display name, `--host` targets a local or
remote host (default `localhost`), `--prefix <slug>` sets the gateway URL path a local project is
routed under (default `/<name slug>`; refused with a remote `--host`), and `--port <n>` pins the
local bind port in `projects.json` (`1024`–`65535`, not the gateway port, unique among local
entries; `--port 0` clears the pin). A pinned port is configuration beside the runtime `port`, so
stopping the project never erases it, and start binds it strictly instead of falling back to another
band port. `remove` and `start` /
`stop` accept either the registered path or the project name as `<target>`. `list --fleet` also
resolves each project's `agent.fleet` declaration and orchestrator binding. `clean` drops registry
entries whose directory is gone, reports entries whose directory still exists but whose path is
ephemeral (`/tmp`, `$TMPDIR`) or registered more than once, and terminates processes lingering on
occupied ports (`--no-terminate-processes` skips the termination; `--remove-suspects` also removes
the reported entries).

## Status

```bash
spur projects status [--json]
```

Read-only readiness report for the registry: registered, local, remote and running counts, gateway
state and the selected project. It never mutates the registry, starts a server or probes remote
entries.

## Signals

```bash
spur projects signals [--window-days <n>] [--min-projects <n>] [--json]
```

Read-only aggregation across registered local projects. `--window-days` sets the lookback window
(default `30`), and `--min-projects` sets the distinct-project threshold for the `crossProject`
flag (default `2`). The command makes no network calls and exits 0 even when projects are skipped;
skips are reported in `skippedProjects[]` with structured reasons. It exits nonzero only when the
registry or its flags cannot be read.

## Start and stop

```bash
spur projects start other-repo [--port <n>]
spur projects start --gateway [--port <n>]
spur projects stop other-repo
spur projects start --all --json
spur projects stop --all
```

`--all` sweeps every registry entry: local entries go through the same start/stop services as a
single target, sequentially, and remote entries are reported `skipped` without being probed or
signaled. Each entry yields one row (`name`, `host`, `outcome`, `port?`, `reason?`) with `outcome`
one of `started`, `alreadyRunning`, `stopped`, `failed` or `skipped`; a failure never aborts the
sweep, and the command exits `1` iff any row failed. `--all` combined with a `<target>`, or with
`--port` / `--gateway` on `start`, is refused before the registry is read. `bun run restart-daemon`
uses `stop --all` so a rebuild rolls every project onto the new binary.

> **Relationship to `spur self serve`:** `projects start/stop` drive *registered* projects through
> the registry; `spur self serve` runs the local server for the current project. The supervised
> agent verbs ([agent](./agent.md) `start/stop`) are a third, agent-process surface.

## Pair and unpair

```bash
spur projects pair --invite [--scope <s>] [--json]
spur projects pair --host <h> [--code <c>] [--port <n>] [--name <n>] [--scope <s>] [--dry-run] [--json]
spur projects unpair --host <h> [--json]
```

Named options only; positional arguments are rejected. `--invite` shows a single-use code valid for
10 minutes with five attempts; `--host <h> --code <c>` pairs both machines over the pinned TLS peer
listener. `--host <h>` without `--code` runs the fixed `spur projects pair --invite --json` command on
the peer over SSH and completes the same exchange; SSH, missing/incompatible Spur and a stopped peer
gateway each report a distinct next step, including the `--code` recovery route. `--scope` sets both
what the peer may do here and what this machine asks for there (default `a2a:send`, `mcp:read`).
`--dry-run` lists scopes, projects and members without consuming or storing anything. Re-pairing a
paired host replaces both tokens in place and keeps one record. Peer credentials within 30 days of
expiry rotate automatically; the old token retires on first authorized new-token use or its original
expiry.

`unpair --host <h>` matches one paired peer by its name or address and fails on ambiguity. It revokes
every local peer credential generation first, removes the peer record and its imported inventory,
then notifies the peer when reachable. When the peer is offline or refuses the notice, output reports
the local revocation and prints the command to run on that machine
(`spur projects unpair --host <this-machine>`). Repeated invocations are safe.

| Flag | Description |
| --- | --- |
| `--invite` | Create a single-use invite code on this machine |
| `--host <h>` | Peer host to pair with, or paired peer name or address to unpair (required) |
| `--port <n>` | Peer listener port (default: gateway port, 3000) |
| `--code <c>` | Single-use invite code from the peer |
| `--scope <s>` | Scope granted to the peer and requested from it (repeatable) |
| `--name <n>` | Display name for the peer |
| `--dry-run` | List scopes, projects and members without consuming or storing anything |
| `--json` | Output machine-readable JSON |

## See also

- [serve](./serve.md) — the local web server
- [agent](./agent.md) — supervised agent processes

<!-- Provenance (invisible)
Generated: 2026-09-11 via the kk-itc-generating three-reference merge.
References: live spur CLI --help output (authoritative; snapshots: projects.txt + verbs/projects_*.txt) >
docs/help carry-over (accuracy) > DeepWiki TOC (structure signal only).
Verified: every command, verb, and flag above matches the live snapshots.
-->
