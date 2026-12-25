# spur projects

> Multi-project registry: register project roots and start/stop their Spur Board servers.

## Subcommands

| Subcommand | Description |
|---|---|
| `add <path>` | Register a project root (`--name` sets the display name, `--port` pins the bind port) |
| `remove <target>` | Remove a project by display name or path (`--host` scopes to one host's entry) |
| `list` | List registered projects |
| `status` | Read-only readiness report: registered/local/remote/running counts and the selected project |
| `start [target]` | Start a project's server (`--port <n>` to bind explicitly, `--all` for every local entry) |
| `stop [target]` | Stop a project's server (`--all` for every local entry; remote entries are refused or skipped) |
| `pair` | Pair this machine with a peer over pinned TLS (`--invite` shows a single-use code; `--host <h>` fetches one over SSH, or uses `--code <c>`; `--host <h> --code <c>` pairs) |
| `unpair` | End a pairing: revoke local peer credentials, remove the peer record, then notify the peer (or print the remote cleanup command) |
| `signals` | Aggregate anonymized failure signatures across registered local projects |
| `clean` | Purge missing project directories, report stale entries and terminate lingering processes |

All verbs accept `--json` for machine-readable output.

## spur projects add

```
spur projects add [options] <path>
```

| Argument | Description |
|---|---|
| `path` | Project root to register |

| Flag | Description |
|---|---|
| `--name <name>` | Display name for the project |
| `--host <host>` | Host for a local or remote project (default: `localhost`) |
| `--prefix <slug>` | Gateway URL path prefix for a local project (default: `/<name slug>`); refused with a remote `--host` |
| `--port <n>` | Pin the local bind port (`1024`–`65535`, not the gateway port, unique among local entries); `--port 0` clears the pin |
| `--json` | Output JSON response |

## spur projects remove

```
spur projects remove [options] <target>
```

| Argument | Description |
|---|---|
| `target` | Display name or path of the project to remove |

| Flag | Description |
|---|---|
| `--host <host>` | Remove only the entry registered for this host; a path can be registered for a remote host and for `localhost` |
| `--json` | Output JSON response |

## spur projects status

```
spur projects status [options]
```

| Flag | Description |
|---|---|
| `--json` | Output JSON status report |

Read-only readiness report: registered, local, remote and running project counts, gateway state and
the selected project. It never mutates the registry or starts a server.

## spur projects list

```
spur projects list [options]
```

| Flag | Description |
|---|---|
| `--json` | Output JSON array of projects |
| `--fleet` | Also resolve each project's `agent.fleet` declaration (0858), orchestrator binding state (0836), and persisted strategy (0838) |

## spur projects start

```
spur projects start [options] [target]
```

| Argument | Description |
|---|---|
| `target` | Display name or path of the project whose server to start (optional with `--gateway` or `--all`) |

| Flag | Description |
|---|---|
| `--all` | Start every local registry entry; remote entries are reported `skipped` |
| `--port <n>` | Explicit port to bind |
| `--gateway` | Start the one-port project gateway detached through the supervisor path |
| `--json` | Output JSON response |

## spur projects stop

```
spur projects stop [options] [target]
```

| Argument | Description |
|---|---|
| `target` | Display name or path of the project whose server to stop (optional with `--all`) |

A remote entry (`--host` other than `localhost`) is refused: this CLI cannot verify or signal
another machine's serve, so it never clears that entry's port. Under `--all` it is reported
`skipped` instead of failing the sweep.

| Flag | Description |
|---|---|
| `--all` | Stop every local registry entry; remote entries are reported `skipped` |
| `--json` | Output JSON response |

## spur projects clean

```
spur projects clean [options]
```

| Flag | Description |
|---|---|
| `--no-terminate-processes` | Skip process termination on occupied ports |
| `--remove-suspects` | Also remove entries whose directory exists but whose path is ephemeral (`/tmp`, `$TMPDIR`) or registered more than once; without it the suspects are reported only |
| `--json` | Output JSON response (`suspects`, and `removedSuspects` with `--remove-suspects`) |

## spur projects pair

```
spur projects pair [options]
```

Named options only; positional arguments are rejected. `--invite` shows a single-use code valid for
10 minutes with five attempts; `--host <h> --code <c>` pairs both machines over the pinned TLS peer
listener. `--host <h>` without `--code` runs the fixed `spur projects pair --invite --json` command on
the peer over SSH and completes the same exchange; SSH, missing/incompatible Spur and a stopped peer
gateway each report a distinct next step, including the `--code` recovery route. `--scope` sets both
what the peer may do here and what this machine asks for there (default `a2a:send`, `mcp:read`).
Re-pairing a paired host replaces both tokens in place and keeps one record. Peer credentials within
30 days of expiry rotate automatically; the old token retires on first authorized new-token use or its
original expiry.

| Flag | Description |
|---|---|
| `--invite` | Create a single-use invite code on this machine |
| `--host <h>` | Peer host to pair with |
| `--port <n>` | Peer listener port (default: gateway port, 3000) |
| `--code <c>` | Single-use invite code from the peer |
| `--scope <s>` | Scope granted to the peer and requested from it (repeatable) |
| `--name <n>` | Display name for the peer |
| `--dry-run` | List scopes, projects and members without consuming or storing anything |
| `--json` | Output machine-readable JSON |

## spur projects unpair

```
spur projects unpair [options]
```

Named options only; positional arguments are rejected. `--host <h>` matches one paired peer by its
name or address and fails on ambiguity. It revokes every local peer credential generation first,
removes the peer record and its imported inventory, then notifies the peer when reachable. When the
peer is offline or refuses the notice, output reports the local revocation and prints the command to
run on that machine (`spur projects unpair --host <this-machine>`). Repeated invocations are safe.

| Flag | Description |
|---|---|
| `--host <h>` | Paired peer name or address to unpair (required) |
| `--json` | Output machine-readable JSON |

## spur projects signals

```
spur projects signals [options]
```

Read-only aggregation of anonymized failure signatures across registered local projects. No network
calls are made. Skipped projects are reported in `skippedProjects[]`; healthy projects still
aggregate and the command exits 0. An unreadable registry or invalid numeric flag exits nonzero.

| Flag | Description |
|---|---|
| `--window-days <n>` | Lookback window in days (default: `30`) |
| `--min-projects <n>` | Minimum distinct projects required for the `crossProject` flag (default: `2`) |
| `--json` | Output JSON response |
| `--json-envelope` | Wrap the JSON response in the standard `{ok, data|error}` envelope |

## Example

```bash
spur projects add ~/xprojects/spur-new --name spur
spur projects add /srv/kk --host 192.168.87.27 --name kk
spur projects list --json
spur projects start spur --port 3100
spur projects stop spur
spur projects remove kk --host localhost   # drop a stale local row, keep the remote one
```

## See Also

- [Command index](./index.md)
- [cmd_serve.md](./cmd_serve.md) — the single-project server `projects start/stop` manage per registry entry
