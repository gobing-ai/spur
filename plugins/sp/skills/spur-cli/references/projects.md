---
name: spur-cli-projects
description: "spur-cli noun reference: operate `spur projects` to register local project roots, inspect live status, start detached project servers, and stop or remove registry entries."
see_also:
  - spur-cli
---

# spur projects - local multi-project registry

`spur projects` manages the machine-local registry resolved by
`packages/config/src/projects.ts` (`getProjectsFilePath`) and implemented by
`packages/app/src/services/project-registry.ts` (`ProjectRegistry`). Server startup is owned by
`packages/app/src/services/project-start.ts` (`startRegisteredProject`); CLI registration and JSON
shapes live in `apps/cli/src/commands/projects.ts`.

## Verb map

<!-- generated:inventory:noun:projects -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `add` | — | `--host` `--json` `--json-envelope` `--name` `--port` `--prefix` |
| `clean` | purge missing project directories, report stale entries and terminate lingering processes | `--json` `--json-envelope` `--no-terminate-processes` `--remove-suspects` |
| `list` | — | `--fleet` `--json` `--json-envelope` |
| `pair` | — | `--code` `--dry-run` `--host` `--invite` `--json` `--name` `--port` `--scope` |
| `remove` | — | `--host` `--json` `--json-envelope` |
| `signals` | — | `--json` `--json-envelope` `--min-projects` `--window-days` |
| `start` | — | `--all` `--gateway` `--json` `--json-envelope` `--port` |
| `status` | Read-only project registry and selected-project status (never heals or rewrites entries). | `--json` `--json-envelope` |
| `stop` | — | `--all` `--json` `--json-envelope` |
| `unpair` | Revoke all local peer credentials first, remove the peer record, then tell the peer when reachable; when it cannot be reached, print the command to run there. | `--host` `--json` |
<!-- /generated:inventory:noun:projects -->

Every verb also advertises `--json-envelope`; use the facade's machine-output contract. Success is
exit `0`; validation, registry, spawn, health, or lookup failure is exit `1`.

## Registry behavior

- The default file is `~/.config/spur/projects.json`; `SPUR_PROJECTS_FILE` overrides it. Entries are
  `{ name, path, port, preferredPort? }`, where `port: 0` means stopped and `preferredPort` is the
  operator's pinned bind port (feature K47, ADR-037 amendment).
- Paths are normalized (including `~`) and existing paths resolve to real paths. Name lookup is
  case-insensitive. Registry mutations use an advisory lock.
- `add` requires an existing path, resolves a relative path from the current working directory, and
  defaults the display name to its basename. It upserts; it does not start a server. The current
  source does not enforce a `.spur/` marker or directory type.
- `add --port <n>` pins a local entry's bind port into `preferredPort` (configuration beside the
  runtime `port`, so a stop never clears it). Valid values are `1024`–`65535`, excluding the gateway
  port and any port another local entry already pins; each refusal is actionable and writes nothing.
  `--port 0` clears the pin. `--port` with a remote `--host` is refused. Omitting `--port` preserves
  the stored pin, so path-healing and re-`add` never drop it.
- `list` automatically heals tilde paths, verifies project directories exist on disk (purging missing entries and terminating only ownership-verified lingering processes), and heals stale entries to `port: 0` before reporting `running`.
- `clean` (alias `refresh`) explicitly purges non-existent project directories from `projects.json`, probes live ports for removed entries, and terminates orphaned listeners only after ownership verification (SIGTERM with bounded wait and SIGKILL escalation, each signal gated on `service:spur` identity plus exact project path and a stable PID; foreign or unverified listeners are never signaled). Supports `--no-terminate-processes` to skip process kills.
- `list --fleet` (0835/0858) additionally resolves each project's `agent.fleet` section from that
  project's `.spur/config.yaml` under the existing verb (no new noun). Per project it prints one line
  per member: instance id (the spec id / mailbox identity), `role`, resolved `executor`,
  `fsWrite` capability state, and derived `write` flag. A project with no declaration reports
  `no declaration (agent.fleet)`; a declared but switched-off fleet reports
  `disabled (agent.fleet.enabled: false)` and still lists its roster; an all-disabled roster reports
  `no enabled members`; a project whose config fails to load (a retired source, an invalid section)
  reports the loader's message without failing the listing. Under `--json` each project gains `fleet`
  (the resolved fleet, `null` on resolution failure) and, on failure, `fleetError`.
- `list --fleet` (0836) also reports the project's orchestrator binding: one
  `orchestrator:` line per project with state `bound-online <id> (holder <spec-id>)`,
  `bound-offline <id> (no live claim)`, `missing (no-orchestrator-declared)`, or
  `unresolvable (<reason>)` — missing (nothing bound) and bound-offline (bound, no live
  claim) are distinct states with distinct next actions, and an unresolvable pointer is an
  error, never inferred. Reading the live claim touches the project's own `.spur/spur.db`
  (lazily; only when the pointer resolves). Under `--json` each project gains
  `orchestrator` (the binding, `null` on resolution failure) and, on failure,
  `orchestratorError`.
- `list --fleet` (0838) also reports the project's persisted strategy (0838): one
  `strategy:` line — `rest (default)` when nothing is persisted (the read never
  writes; only the runtime's `setStrategy`/`resume` persist), `<name> (v<n>)` for a
  persisted row, or `unavailable (<error>)` on a db failure. Under `--json` each
  project gains `strategy` (`{ strategy, strategyVersion }`, `null` when
  unpersisted) and, on failure, `strategyError`.

## Signals

`spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` performs read-only,
local-first aggregation of anonymized failure signatures across registered local projects. The
lookback defaults to 30 days; `min-projects` defaults to 2 and controls the `crossProject` flag.
The verb makes no network calls and does not ingest anything into the evolution ledger. Missing,
locked, remote, or unmigrated project databases are reported in `skippedProjects[]` without
suppressing healthy aggregation; an unreadable registry or invalid numeric flag exits nonzero.

## Gateway prefix (feature K4, ADR-151)

`add --prefix <slug>` sets the path a local project is routed under by the one-port gateway
(`spur self serve --gateway`). The stored form always carries its leading slash (`/knowledge-kit`);
input without one is normalized. Absent, the prefix is derived from the entry name
(`resolveProjectPrefix`). A prefix that is not a slug, uses a reserved first segment (`api`, `board`,
`modules`, `_astro`, `openapi.json`, `health`) or collides with another local entry's resolved prefix
is refused with an actionable error; `--prefix` together with a remote `--host` is refused too.
Omitting `--prefix` on a later upsert (path healing) preserves the stored value.

Remote entries never get a prefix — `resolveProjectPrefix` returns `null` for them and their
`host`+`port` behaviour is unchanged. Two local entries that *derive* the same prefix keep loading
(no migration, no load error); `list` prints `Warning: prefix /x is claimed by "a" and "b"; set one
with spur projects add <path> --prefix /<other>`, and the gateway answers that prefix with 409.

`list` prints `url:` per project and adds `prefix` plus `url` under `--json`: every local entry uses
the canonical gateway URL (`http://localhost:<server.gateway.port>/<prefix>/board`) regardless of
gateway liveness, with `gateway: { host, port, running }` reported separately. Listing never starts a
gateway and never substitutes an internal per-port public URL. Remote entries keep
`http://<host>:<port>/board`.

## Server lifecycle

```bash
spur projects start my-project --json
spur projects start /path/to/unregistered/project --port 3333 --json
spur projects stop my-project --json
spur projects start --all --json
spur projects stop --all --json
```

`--all` (both verbs) sweeps every entry in the registry: local entries go through the same
`startRegisteredProject` / `stopRegisteredProject` services as a single target, sequentially, and
remote entries are reported `skipped` without being probed or signaled. Each entry yields one result
row `{ name, host, outcome, port?, reason? }` with `outcome` one of `started`, `alreadyRunning`,
`stopped`, `failed` or `skipped`; `ok` is false and the exit code is `1` iff any row failed. A
failed start or a refused stop never aborts the sweep — the remaining entries still run, and a
refused stop preserves the port. `--all` combined with `<target>`, and on `start` with `--port` or
`--gateway`, is refused before the registry is read.

`restart-daemon` (`package.json`) rebuilds `apps/cli/spur.js` (`build:daemon`), runs `projects stop --all`
(a refused stop is reported but does not block), then restarts the gateway: `launchctl kickstart -k`
when the label is loaded, and `launchctl bootstrap` of the installed plist when the login session never
registered it (a bare kickstart exits 113 there). A rebuild only reaches the daemon when the plist
names this checkout's bundle; otherwise the script warns and names the re-pointing command. Every
project serve then rolls onto the rebuilt binary on its next lazy start. `restart` runs `projects stop .` then
`projects start .` (detached, honoring a pinned port); `restart:all` does the same eagerly for every
local entry.

`start` resolves by name or path. An existing unregistered path is auto-registered. A live recorded
port is returned idempotently; otherwise the service allocates a port (3000–3999 unless explicitly
set or pinned, never the gateway port), spawns `spur self serve --host 127.0.0.1 --no-open` detached in the project root, waits for the port,
then persists it. CLI output maps the selected local result to the canonical gateway Board URL
(`http://localhost:<server.gateway.port><prefix>/board`) while `ProjectStartResult.url` remains the
internal upstream value.

`start` honors a pinned `preferredPort` **strictly**: when the entry pins a port (CLI or gateway lazy
start, both route through `startRegisteredProject`) the serve binds exactly that port, and a held port
fails with an error naming it while the runtime port stays `0` — it never falls back to another band
port. An explicit `--port` is equally strict and pre-checks that the port is free. Band allocation
treats every entry's `preferredPort` as claimed, so a stopped pinned project keeps its port reserved.
`projects list --json` exposes `preferredPort` per entry.

`stop` signals only a listener that proves `service:spur` identity plus the exact registered project
path with a stable rediscovered PID; it refuses foreign or unverified listeners with exit 1 and
preserves the port, treats an absent listener as idempotent success, and excludes the CLI and its
parent. It is not a persistent supervisor contract.
`remove` only removes the registry entry; stop a running project first when process cleanup matters.

Raw JSON success payloads are verb-specific (`project`, `projects`, `removed`, `stopped`, or start
status fields; `{ ok, results }` for `--all`). Under `--json-envelope` they move beneath `data`;
failures normalize beneath `error`. Read `apps/cli/src/commands/projects.ts` for exact fields.
