---
name: spur-cli-serve
description: "spur-cli noun reference: operate `spur self serve` as the local web-server fallback (or one-port project gateway with `--gateway`) - start the Hono/Cloudflare-Worker server that backs the web Task Kanban and the supervisor API. Single verb, seven flags."
see_also:
  - spur-cli
---

# spur self serve - local web server

`spur self serve` starts the **Spur web server** - a local Hono / Cloudflare-Worker server that serves
the web Task Kanban and exposes the supervisor API (`/api/processes/*` + `/api/agents/*`). It is the local fallback
when no remote server is configured.

## Verb map

| Verb | Purpose | Key flags |
| ---- | ------- | --------- |
| `serve` | Start the Spur web server (local fallback) or one-port project gateway (`--gateway`) | `--port <n>` `--host <addr>` `--gateway` `--no-open` `--cwd <path>` `--json` `--json-envelope` |

**Exit codes:** `0` success, `1` error.

## `serve` - start the web server

```bash
spur self serve                          # default: localhost:3000, opens browser
spur self serve --port 8080 --host 0.0.0.0  # all interfaces; requires an operator token (server.auth.tokenEnv)
spur self serve --no-open                # skip browser
spur self serve --json                   # dry probe: print { port, url, pid, running } and exit
```

Starts the server with the Hono app backed by the local SQLite database. The web Task Kanban and
the supervisor API become available at `http://<host>:<port>`.

### Flags

| Flag | Purpose |
|------|---------|
| `--port <n>` | Server port (env: `PORT`, default: `3000`). |
| `--host <addr>` | Bind address (env: `HOST`, default: `localhost`). |
| `--gateway` | Run the one-port project gateway instead of a single-project server. |
| `--no-open` | Skip opening the browser (default: opens). |
| `--cwd <path>` | Working directory (default: current directory). |
| `--json` | Dry machine-readable probe: print `{ port, url, pid, running }` and exit. No server is started. |
| `--json-envelope` | With `--json`, wrap output in the standard `{ ok, data \| error }` envelope (ADR-091). |

`--json` is a **dry probe** - it reports the resolved port/url without starting the server
(`running: false`, `pid: null`). Use it to check what *would* start, not to launch.

## What this skill is NOT

- **Not the agent supervisor.** `spur self serve` hosts the supervisor API; `spur agent start` / `stop` /
  `agent status` are the verbs that drive and inspect it (0848). See
  **[agent.md](agent.md)**.
- **Not a production server.** This is the local fallback. Production deployment uses the Cloudflare
  Worker build (`apps/server/`), not `spur self serve`.

## See also

- **`spur agent` (see [agent.md](agent.md))** - `start`/`stop`/`status` require `spur self serve`
  for the supervisor API.
- **`sp:spur-cli`** SKILL.md - the facade that routes to this reference.

## Gateway mode (`--gateway`, feature K4)

`spur self serve --gateway [--port <n>] [--host <addr>]` runs **one** project gateway instead of one
project's server: a fixed port (default `server.gateway.port` = 3000) routes `/<prefix>/*` to that
local project's own `spur self serve` on its internal loopback port, starting or adopting it on first
request. `GET /` is an index of the registered projects and `GET /api/health` answers
`{ ok, gateway: true, port, projects: [{ name, prefix, running }] }` (what `spur self status`
reads). `--json` stays a dry probe (`{ port, url, gateway: true, running: false }`). A port held by
another process fails with `Gateway port <n> is already in use by another process`.
