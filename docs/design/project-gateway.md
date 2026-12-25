---
kind: design
title: "Project gateway — one port, path prefixes, LaunchAgent (feature K4)"
created_at: 2026-11-16
updated_at: 2026-12-24
related: [K4, K1]
tags: [system, K4, server, web, cli]
doc: design/project-gateway
owns: SURFACE + mechanism for prefix-routed local projects on one gateway port and its macOS LaunchAgent
authority: derived (ADR-151 and ADR-164 win on conflict, ADR-164 amending ADR-151 for gateway auth and paired-peer routing)
---

# Project gateway — system design (feature K4)

## 1. Problem

Each local `spur self serve` binds its own port, allocated from 3000–3999 and rewritten to `0` on stop
(`packages/app/src/services/project-registry.ts:400`). A Cloudflare tunnel ingress rule names a fixed
port, so every restart can break remote access, and the live registry already shows two local
entries claiming 3007. Serves are tied to terminals; nothing restarts them at login.

## 2. Decision (ADR-151)

| Topic | Decision | Rejected |
| --- | --- | --- |
| Shape | A **gateway**: one long-lived process on one fixed port reverse-proxies `/<prefix>/*` to each local project's own `spur self serve` on an internal loopback port | One multi-tenant `spur self serve` (DB, fleet supervisor, job worker, scheduler, quota consumer and owner lock are process-scoped in `apps/server/src/serve.ts`; XL rewrite, one failure domain) |
| Routing key | Path prefix per local entry (requested form) | Host-based `<slug>.localhost` / wildcard tunnel hostname — no base-path work, but wildcard DNS and tunnel config; fallback only if §5 regresses |
| Adaptation | The **gateway** adapts requests and responses (host guard, CSRF, `Host`/`Origin` rewrite, HTML/`Location` rebasing). Project serves stay byte-for-byte unchanged and see a plain loopback request | Serve trusts `X-Forwarded-*` from loopback peers and injects the base itself (N serves to change, version skew between gateway and older serves, header-trust surface) |
| Remote entries | Untouched: `host` + `port`, never proxied (amended by ADR-164: paired-peer projects route as `<peer name>-<prefix>` with the pair credential; hand-written remote entries stay unproxied) | Proxying remote hosts through the gateway |
| Daemon | macOS **user LaunchAgent** whose only job is keeping the gateway always on | Root LaunchDaemon (no user HOME/keychain/agent CLIs on PATH); systemd/Windows (deferred) |
| Access control | Out of scope — configured at the Cloudflare tunnel (amended by ADR-164: shared credential model and gateway API authorization, §2a) | Spur-side auth |
| Registry | ADR-037 contract reused; `prefix` is the only new field | A second registry or daemon-owned state |

Size: **L, 7 tasks** (1357–1363). Critical path: Board base path (§5) and gateway (§4).

## 3. Registry contract

```ts
projectEntrySchema = z.object({
    name, path, host?,          // unchanged
    port: number,               // unchanged: 0 = stopped, >0 = listening (internal loopback port for local entries)
    prefix?: string,            // NEW, local entries only
});
```

- `resolveProjectPrefix(entry): string | null` → `entry.prefix ?? '/' + slugify(entry.name)`; `null`
  for remote entries (`!isLocalHost(entry.host)`).
- Valid prefix: `^/[a-z0-9][a-z0-9-]{0,62}$`. Reserved first segments: `api`, `board`, `modules`,
  `_astro`, `openapi.json`, `health`. Unique among local entries (case-insensitive).
- A *derived* collision (two local entries that slugify alike, no explicit prefix) is not a load
  error: `projects list` and the gateway report it with the remedy
  `spur projects add <path> --prefix /<other>`, and the gateway refuses to route either colliding
  entry rather than guess.
- No migration: existing files load unchanged. `spur projects add` gains `--prefix` (local only;
  refused with a remote `--host`).

**Canonical public URLs (1444).** `resolveProjectGatewayUrl` in `packages/config/src/projects.ts`
builds a local entry's public URL from its prefix and `{ host: server.host, port: server.gateway.port }`.
A local URL never falls back to the internal serve port, including when the gateway is down;
availability is reported separately. CLI-originated defaults use `localhost` rather than the IPv4
literal, because the default gateway bind is IPv6-only on macOS. Direct-root HTTP responses return
an absolute canonical URL; gateway-forwarded responses stay prefix-relative and preserve the
forwarded scheme/host. Remote entries and internal start/diagnostic URLs are unchanged.

## 4. Gateway

### 4.1 Surface (operator consent required per AGENTS.md)

| Command | Change |
| --- | --- |
| `spur self serve --gateway [--port <n>] [--host <name>]` | New flag on the existing `self serve`; no new noun or verb |
| `spur self install --daemon [--port <n>] [--json]` · `spur self uninstall [--daemon]` · `spur self status` | Flat verbs, no `daemon` sub-noun; the `spur self daemon <action>` alias was removed on 2026-11-18 (task 1387) |
| `spur projects add --prefix <slug>` | New flag |

Config (`packages/config/src/index.ts` `server` section): `server.gateway.port` (default **3000**,
set with `SPUR_GATEWAY_PORT` for both the gateway and MCP bridge),
`server.gateway.allowedHosts: string[]` (tunnel hostnames, default `[]`, mapped from the
comma-separated `SPUR_GATEWAY_ALLOWED_HOSTS`), and `server.gateway.host` (the gateway's bind address
only, e.g. `::` to admit LAN peers; precedence `--host` → `server.gateway.host` → `server.host`, so
project serves keep their loopback bind). Set both in `~/.config/spur/config.yaml` so a daemon
reinstall keeps them. The gateway has no MCP config of its own: since K44
(task 1450) `server.mcp` drives the gateway root `/mcp` as well as every `/<prefix>/mcp`. The K41
`server.gateway.mcp` block and the `SPUR_GATEWAY_MCP_*` variables are gone; a leftover block is
dropped by the schema and has no effect.
`allocatePort()` skips the gateway port;
spawned serves already bind `127.0.0.1` (`project-start.ts:450-460`).

**Port precedence for loopback reads (1449 R1).** Anything that must call the gateway from inside
the process (the gateway MCP client setup probe, the direct-root MCP URL) resolves the port in this order:
explicit `SPUR_GATEWAY_PORT` → a port the operator actually configured (`ServerBootConfig.gateway.explicit`;
the schema default of `3000` cannot be told from a choice) → the port in a **loopback**
`x-forwarded-host` → `3000`. A non-loopback forwarded host is ignored, so a tunnel's `:443` can never
be mistaken for the local listener.

### 4.1a Gateway-hosted MCP entry (task 1382, feature K41)

The gateway answers **its own** MCP endpoint at the root, so an MCP client needs one URL no matter
how many projects are registered. The root hub (built-ins take a `project` selector) and each
project's `/<prefix>/mcp` (single-project scope plus `spur://` resources) are two endpoints of one
surface, configured by the one `server.mcp` block (K44 1450). A separate gateway credential was no
real boundary: the same origin already proxies `/<prefix>/mcp`, guarded by the same global token.

| Aspect | Contract |
| --- | --- |
| Route | `POST /mcp` at the gateway root, matched **before** prefix routing. Disabled ⇒ `404`; never a proxy attempt at a project prefix |
| Auth | the shared `bearerGuard` (1375) with realm `spur-gateway-mcp` and the unified `server.auth.tokenEnv` token variable — the same token the gateway forwards upstream. Missing/wrong or an unset token variable ⇒ 401/500; G94 retired the unauthenticated fallback |
| CSRF | root `/mcp` is exempt from the same-origin check (bearer-authenticated, like `/<prefix>/mcp`); the host allowlist still applies |
| Reserved | `mcp` joined `RESERVED_PREFIX_SEGMENTS`, so a project can never be prefixed `/mcp` and silently shadow the endpoint |
| Composition | `apps/server/src/gateway.ts` builds the handler from `{ enabled, tokenEnv, env }` and injects it as `GatewayDeps.mcp`; `packages/app` stays transport-free |
| `server/discover` | additive `projects: [{ name, prefix, namespace }]` for local entries and `diagnostics: [{ name, reason: 'remote-not-proxied (ADR-151)', remedy: 'run the project locally and spur projects add <path>' }]` |

**Client setup on the root page (task 1697, feature A89).** A plug icon in the page header opens a
right-docked native `<dialog>` with one config per supported agent, over the stdio bridge
(`spur mcp --gateway`) and over HTTP, plus the bridge command and a `server/discover` probe.

| Aspect | Contract |
| --- | --- |
| Renderer | `packages/app/src/services/mcp-client-config.ts` is the only one. The server renders every agent and transport; the page script switches visibility |
| URL | rendered as `http://localhost:<port>/mcp`; the page script swaps in `location.origin`. Request headers never build a URL |
| Credential | variable name and set/unset only. Every endpoint requires the operator bearer token, so a snippet always carries the `Authorization: Bearer ${VARIABLE}` placeholder (G94 retired the optional-header path) |
| Older clients | Claude Code, Codex and pi predate protocol 2026-07-28, so their HTTP view points to the bridge |
| Endpoint off | the dialog names `server.mcp.enabled` and the restart step, and shows no config |
| Copy | without a clipboard (plain-HTTP edge origin) the text is selected instead |

### 4.1b Tool aggregation and call routing (task 1383)

`tools/list` and `tools/call` are served from one route table built inside the gateway handler on
every request — no cache, and **listing never starts a project**.

| Aspect | Contract |
| --- | --- |
| `tools/list` | the `sp_*` built-ins exactly once, each input schema extended with a required `project` selector. Workflow tools use the same inventory and argument schemas as the project endpoint. |
| Resolution | a built-in routes by its `project` argument, a registered name, prefix or project path (absolute or `~`), stripped before forwarding; a workflow tool routes by the namespace that owns it |
| Upstream call | the gateway starts the project through the shared `ensureUpstream` (de-duplicated) and POSTs `tools/call` to the project's loopback `/mcp` route with the project's bearer token, `MIN_MCP_PROTOCOL_VERSION`, `X-Spur-Mcp-Via: gateway` and the sanitized inbound `X-Spur-Actor` (1446 R3) — the upstream ledger then records `via: gateway` and the caller. It uses the same loopback family selection as the proxy and returns the upstream `result` unchanged. |
| Namespace collision | a namespace claimed by 2+ local projects is reported in discover `diagnostics` (`namespace-collision`), its tools are withheld from `tools/list`, and a call to one is refused naming both projects |
| Refusals | unknown or ambiguous `project`, missing project token, and upstream HTTP errors produce a tool error. JSON-RPC refusals preserve the project's error details and redact its token. |
| Resources | `resources/list` is `[]` at the gateway root, by scope |
| Per-tool counters | every routed `tools/call` increments `{ calls, failures, lastCall }` for its tool name, a refusal before any upstream included, so `calls - failures` is that tool's reachable volume. Reported as `mcpActivity.byTool` on `GET /api/health` (1446 R3). |

The per-tool counters are cumulative since the gateway handler started — like the routing counters,
a restart resets them, and durable history stays in each project's ledger. A refusal emits one
`mcp.call.failed` event whose `reason` is a code (`missing-project`, `unknown-project`,
`ambiguous-project`, `namespace-collision`, `unknown-tool`, `missing-token`, `upstream-unreachable`,
`upstream-start-failed`, `upstream-unauthorized`, `upstream-refused`, `upstream-error`,
`upstream-no-result`), never the error text: the text quotes the `project` selector, and an event
must not carry an argument value.

**Durable failures (task 1681).** Once a project is resolved, a call that fails before reaching its
server is also written to that project's ledger as `mcp.tool.failed`, so the MCP tab counts it. A
failure with no project stays in the gateway log only: an unresolved `mcp.call.failed`,
`mcp.request.rejected`, or `mcp.bridge.failed`. `GET /api/observability/mcp` returns those as
`unattributedFailures`, machine-wide and outside the project totals. The log rotates, so they are
recent evidence, not full history.

The gateway forwards the one `server.mcp` token it also checks at its root, and project servers
started by the gateway inherit those settings. See the
[install guide](../install.md#2-connect-the-coding-agent) for the environment and live probes.
Offline discovery uses the gateway's `SPUR_MCP_NAMESPACE` when set, otherwise each project's plugin
manifest. Use distinct manifests for multi-project discovery. A separately launched project must
use the same namespace setting as the gateway would use to discover it.

### 4.2 Request flow

1. **Host guard** — reuse `allowedHostnames()` / `isAllowedHost()` / `rejectHost()`
   (`apps/server/src/middleware/host-guard.ts`) with `localhost`, `--host`, and
   `server.gateway.allowedHosts`; else 421.
2. **CSRF** — the same rule as the serve (`apps/server/src/middleware/pipeline.ts:68`, `hono/csrf`)
   evaluated against the public origin by **host**: the `Origin` must parse as `http(s)://` and its
   host must equal the (already allowlisted) request `Host`. Scheme is not compared because the tunnel
   terminates TLS — the browser sends `https://…` while the loopback listener's `req.url` is `http://…`.
   Same `/<prefix>/a2a/*` and `/<prefix>/mcp/*` exemptions (bearer-authenticated); refusal is 403 before any upstream contact.
2a. **API authorization (G93 1705)** — after the edge guards and before any routing, ensure-upstream or
   upstream contact, the gateway classifies the original ingress itself (listener bind host, captured
   socket peer address, parsed `Host`, forwarding markers) and runs the shared `/api/*` policy for
   root lifecycle controls (`/api/projects/{start,stop,restart,remove}`) and for prefixed
   `/<prefix>/api/*` requests. External or unknown-provenance callers need an operator credential or
   an `api`-scoped caller token (project limits enforced before any warm); uncredentialed local calls
   follow `server.auth.localApi` (`warn` or `require`, one `guard.deprecated` event per client+route
   per process); G94 retired `server.allowUnauthenticatedApi` (the loader rejects it) and external
   uncredentialed calls were never permitted. A strictly local authorized API request reaches the upstream as a clean
   loopback hop with no synthetic forwarding headers, while external authenticated traffic keeps its
   `x-forwarded-host`/`x-forwarded-prefix` provenance and its caller bearer for project revalidation
   — the gateway never mints or forwards the machine-local token for an external caller. Root
   `/api/health` is public as bare liveness `{ ok, gateway, port }`; only a credentialed caller
   receives projects, counters and MCP detail. Spur's own CLI/services authenticate loopback probes
   and remote-dialog reads through the shared app loopback client helper.

   **Paired-peer projects (G93 1709/1711).** After `spur projects pair`, the peer's own local projects
   and fleet members merge at read time as imported rows (`<peer name>-<prefix>`) with origin and
   availability; hand-written entries and project configuration are never rewritten, a peer's own
   imported rows are not shown (one hop), and entries missing from a good sync answer stay marked
   unavailable for seven days. It is the only process that dials a peer: a local caller authorized
   at the gateway for `/<peer name>-<prefix>/*` has its bearer, cookies and forwarding headers
   removed and replaced by the pair's credential over the pinned TLS peer listener (this machine's
   non-loopback addresses, the gateway port unless `server.gateway.peerPort` is set). Imported `/api`,
   `/mcp` and `/a2a` routes each require the matching local scope before the dial, and the caller's scopes
   follow the request so neither hop widens them ([delegated scopes](unified-auth-and-pairing.md#33-import-sync-and-routing));
   refusals are local and naming the peer, the peer's raw 401 never leaks, and peer tokens are valid
   only on that listener (never the plain gateway or a project serve). The gateway also owns
   `/api/peers`, `/api/peers/invite`, `/api/peers/unpair` and the peer listener's exchange,
   inventory, verify and project-proxy routes; `unpair` revokes locally first and prints the remote
   cleanup command when the peer is offline.
3. `GET /` → gateway index (name, prefix, running) linking to `/<prefix>/board`, plus the
   server-rendered system-info popover (1442): the gateway MCP state and credential presence
   (variable NAME + set/unset), the same routing counters `/api/health` reports, each local
   project's gateway MCP namespace (`unassigned` when it claims none) and the display-safe discovery
   diagnostics (reason + remedy only). The project cards, namespaces and diagnostics share one
   registry read. Counters are sampled at render time from the current process (ADR-151).
   With MCP off the popover shows the off state and performs no discovery read. A discovery failure shows an explicit
   "Discovery unavailable" row and keeps the cards, counters and removal action usable.
   `GET /api/health`
   → `{ ok, gateway: true, port, projects: [{name, prefix, running}], counters }` plus, when the
   gateway serves `/mcp`, `mcp: { enabled, auth }` and `mcpActivity: { calls, failures, authDenials,
   lastCall, byTool }` — `byTool` keyed by tool name and cumulative regardless of `mcpSince` (1446
   R3), while the four windowed fields respect it (read by `spur self status` and its
   machine-scoped `gateway` section). `counters` is additive (1385):
   `{ since, requests, status4xx, status5xx, upstreamRestarts }`, counted in memory since handler
   creation at the response boundary — every final status including guard refusals and 502s, and
   `upstreamRestarts` keyed by prefix because registry names are not unique. A health read reports
   the count taken before its own increment; a restart resets every counter. `isGatewayAnswering`
   and `probeGatewayPort` read only `gateway`, so they are unaffected. Nothing is persisted: durable
   history stays in each project's event log (1384).
4. `/<prefix>` (no slash) → 308 to `/<prefix>/`. `/<prefix>/<rest>` → resolve the local entry by
   prefix; unknown → 404 naming the known prefixes.
5. **Ensure upstream** — `startRegisteredProject(...)` adopts the entry the *prefix* belongs to,
   keyed by normalized path **and host**, never path alone (`project-start.ts:362`; it already adopts
   live and owner-claimed serves). A second entry for the same path on another host must not supply
   the port for a local prefix — that mismatch is a real observed failure: remote `192.168.87.27:3003`
   adopted for `/knowledge-kit` while the local serve listened on 3007. Concurrent first requests
   share one in-flight promise per entry identity; the promise is dropped on settle so a later
   failure retries.
6. **Proxy** — dial the adopted port on **both loopback families**, `127.0.0.1` first and `::1` on a
   connection error, because a serve started outside the registry binds `localhost` → `::1` on
   macOS while a registry-spawned serve binds `127.0.0.1` (`project-start.ts:466`). Reachability
   follows the same both-families rule `isPortLive` already implements
   (`project-process.ts:226-238`). The gateway tries the last successful family first. A connection
   refusal tries the other family so a restarted project can change its listener.
   `fetch('<family>:<port>/<rest>?<query>', { method, headers, body,
   signal, redirect: 'manual', duplex: 'half' })` with:
   - `Host` set to `<family>:<port>`; `Origin` (when present) rewritten to
     `http://<family>:<port>` so the serve's own `csrf()` sees same-origin;
   - hop-by-hop headers stripped (`connection`, `keep-alive`, `transfer-encoding`, `upgrade`,
     `proxy-*`, `te`, `trailer`);
   - the serve runs `compress()` (`pipeline.ts:85`) and Bun `fetch` decodes the body, so the
     response drops `content-encoding` and `content-length` (forwarding them corrupts the body);
   - response bodies streamed (SSE passes incrementally; client abort aborts the upstream fetch via
     `req.signal`). No WebSocket exists in `apps/server` or `apps/web`, so none is proxied.
7. **Response adaptation**
   - `Location` starting with `/` (not `//`) → prefixed.
   - `content-type: text/html` → body read as text and rebased (§5.1), `content-length` dropped.
   - `site.webmanifest` → `start_url`, `scope` and icon `src` prefixed.
   - everything else streams untouched.
8. Upstream connection refused on **both** families after adoption → one fresh
   `startRegisteredProject` attempt, then 502 naming the project, every dialed `family:port` and its
   log path. A down upstream must stay distinguishable from a cross-entry mix-up: the message names
   the entry identity (name + host) that owned the prefix.

The gateway owns no project database, fleet or scheduler; it holds only the registry read path and
the start path, and never writes `port` except through `startRegisteredProject`.

**Startup auto-warm (task 1615).** A serve spawns lazily on the first request, so a project whose
serve stopped while nobody had its Board open missed every `bootstrap.scheduler` tick until someone
opened it. `startGateway` therefore fires `createGatewayRuntime(deps).warmScheduledProjects()` right
after its listener is bound (`apps/server/src/gateway.ts`) — never before, so a port clash starts no
project serve — and does not await it: the listener answers while the serves come up. The warm reads
the registry once, keeps the local entries only (`isLocalHost(entry.host)`), asks
`deps.loadProjectConfig(entry.path)` for each and starts just those whose
`bootstrap.scheduler.enabled === true` with at least one active job (`enabled` omitted or true). Each start goes through the same
`ensureUpstream` as a request, so a request racing the warm shares the one start. Fan-out is bounded
(`WARM_CONCURRENCY`, 4 at a time). Every project reports one `upstream.warm` event (`ok`, or `failed`
with `reason`); a failed config read or start never stops its neighbours, and the call itself never
rejects — a registry read failure reports one `upstream.warm` `failed` event with no project identity.
`createGatewayHandler` stays pure: nothing is warmed until `startGateway` runs, and every project
outside the gate keeps the first-request start.

### 4.3 Structured gateway events (task 1384, feature K42)

The handler takes `GatewayDeps.onEvent?: (event) => void` and emits one event per occurrence;
the handler itself stays IO-free (ADR-151). `apps/cli/src/commands/self/serve.ts` composes
`createJsonlEventSink` (`packages/app/src/services/gateway-event-log.ts`) as the sink, writing
JSONL to `~/Library/Logs/spur/gateway.events.jsonl` on darwin (next to the launchd logs) and
`~/.config/spur/logs/gateway.events.jsonl` elsewhere. Cap 5 MiB (`GATEWAY_EVENT_LOG_MAX_BYTES`);
when the next line would cross the cap the active file rotates to `<path>.1`, overwriting the
earlier `.1`. Sink failures report once on stderr ("event log write failed") and then drop
further writes — the event log never fails a gateway request. Writes are serialized per sink so
the stat→rotate→append chain cannot starve rotation.

| `kind` | When | Extra fields |
| --- | --- | --- |
| `upstream.ensure` | Start of upstream for a routed prefix (the request-level `ensureUpstream` wrapper only — the retry's own start belongs to the restart occurrence) | `outcome` `ok`/`failed`, `ms`, `name`, `prefix`, `reason` (failed) |
| `upstream.restart` | Adopted port died between adoption and request; one fresh start is attempted | `name`, `prefix` |
| `upstream.warm` | Startup auto-warm (§4.2): one event per local project with an enabled scheduler and active jobs; one event with no project identity when the registry read itself fails | `outcome` `ok`/`failed`, `ms`, `name`, `prefix`, `reason` (failed) |
| `proxy.unreachable` | 502: dial refused on both families after ensure + retry | `name`, `dialed`, `reason` |
| `route.collision` | 409: two project entries share the routed prefix | `prefix`, `names` |
| `guard.host` | 421 host-guard refusal, before any upstream contact | `path`, `status` |
| `guard.csrf` | 403 cross-origin refusal, before any upstream contact | `path`, `status` |
| `mcp.call.failed` | root `/mcp` `tools/call` refused: missing/unknown/ambiguous `project`, namespace collision, unknown tool, missing gateway token, project start failure, unreachable project, 401, JSON-RPC refusal, or an answer with no `result` | `name` (the tool), `prefix` (the project, once resolved), `reason` (code) |
| `mcp.request.rejected` | root `/mcp` POST refused before any tool ran (auth, protocol revision, unknown method) | `status`, `reason` (code) |
| `mcp.bridge.failed` | `spur mcp` could not start or reach its upstream | `reason` (code) |

The log path can be overridden with `SPUR_GATEWAY_EVENT_LOG`; the test preload uses it to keep test
failures out of the real log.

Every event carries `ts` (ISO-8601). Request data is limited to the URL **pathname** — the event
log never records request headers, query strings or bodies, so credentials and secrets cannot
leak into a diagnostic file. `mcp.call.failed` extends the same rule to tool arguments: it names the
tool and the project, and classifies the refusal, but never quotes the `project` selector or an
argument value (the refusal message the caller receives still does).

## 5. Board base path (critical path)

Verified on Astro 6.4.2 / Vite 7.3.7 / react-router 7.11.0 against `dist/web` (2026-11-16).

### 5.1 Static assets — build config + gateway HTML rebasing

- **JS chunks** import each other relatively (`from"./x.js"`) except Vite's preload helper
  (`function(e){return"/"+e}`), which would 404 lazy-chunk CSS/modulepreload under a prefix.
  **Landed as designed (1358):** the shipped build emits `"./chunk.js"` references and no absolute
  preload helper (`rg 'return"/"\+' dist/web/_astro` is empty), so the `cssCodeSplit:false` +
  `modulePreload:false` fallback was not needed.
  Fix in `apps/web/astro.config.mjs` `vite`:
  `experimental: { renderBuiltUrl(f, { hostType }) { return hostType === 'html' ? undefined : { relative: true }; } }`.
  Spike: build exit 0, absolute helper gone, preloads resolve via `new URL(dep, import.meta.url)`;
  same 76-file chunk set. Astro only sets its own `renderBuiltUrl` when `build.assetsPrefix` is set
  (`astro/dist/core/create-vite.js:237-246`), so the user value applies. Fallback if it regresses:
  `build.cssCodeSplit: false` + `build.modulePreload: false`.
- **HTML** keeps root-absolute URLs (favicon/manifest links, `/_astro/*.css`, the import map from
  `apps/web/scripts/board-runtime.ts:172`, astro-island `component-url`/`renderer-url`). The gateway
  rewrites, in `text/html` only: attribute values `="/` and `='/` (not `//`) → `="/<prefix>/`, and
  string values starting with `"/` inside `<script type="importmap">` JSON; then injects
  `<meta name="spur-base" content="/<prefix>/">` after `<head>`. This covers both the static
  `index.html` and the SPA `notFound` fallback (`apps/server/src/bootstrap.ts:66-102`) that serves deep
  links. Direct per-port access has no meta → base `/`.

### 5.2 Runtime base — `apps/web/src/components/base-path.ts` (re-exported from `src/lib/base-path.ts`)

The implementation lives under `src/components` because the module-kit barrel publishes it and
`emit-board-types` only mirrors declarations inside that root; `src/lib/base-path.ts` re-exports it
for application imports (1358).

```ts
export function basePath(): string;          // meta[name=spur-base] content, normalized to '/…/'; '/' when absent
export function withBase(path: string): string; // '/x' → base + 'x'; absolute URLs, '//', and non-'/' paths unchanged
```

| Site | Change |
| --- | --- |
| `apps/web/src/lib/rpc-client.ts:34` `resolveApiUrl` | `new URL(withBase('/api'), origin)`; every `EventSource` already uses it |
| `apps/web/src/router.tsx:106` | `createBrowserRouter(routes, { basename: basePath().replace(/\/$/, '') \|\| '/' })` |
| `FeatureDetail.tsx:486` `window.location.assign` | `navigate('/board/tasks/…')` |
| `search/index.tsx:34,36,128`, `TaskRunEvidenceLink.tsx:8` | router `Link` / `withBase` |
| `MarkdownBody.tsx` | `a` override rebasing hrefs starting with `/` (not `//`) |
| module entry/style URLs (`board-catalog-service.ts:275` `/modules/<id>/…`, loaded in `compose.ts:61`) | `withBase()` client-side; server unchanged (gateway strips prefix) |
| module kit (`components/module-kit/index.ts`, `exports.ts` `MODULE_KIT_EXPORTS`) | export `basePath`, `withBase`, `resolveApiUrl`; `BOARD_UI_KIT_VERSION` 1.0.0 → 1.1.0 |

Dev mode (`astro dev` + Hono dev server) and memory-router tests have no meta → base `/`, unchanged.

### 5.3 Proof

A heavy browser E2E (CDP helper `apps/web/tests/test-helpers/cdp.ts`, build from
`board-build.ts`) opens the same build under `/<prefix>/` via the gateway and at `/` on the
per-project port, visits Board routes, a lazy route, a module asset and an SSE stream, and asserts
zero requests to origin-root paths. The network log is the artifact.

## 6. Board risk register

| # | Sev | Risk | Fix | Task |
| --- | --- | --- | --- | --- |
| B1 | P1 | Built HTML is root-absolute (links, import map, island URLs) | Gateway HTML rebasing + `spur-base` meta, static and SPA fallback (§5.1) | 1360 |
| B2 | P1 | Vite preload helper `"/"+e` breaks lazy routes (`vite:preloadError`) | `renderBuiltUrl` relative (§5.1), spike-verified | 1358 |
| B3 | P1 | API client builds `/api` from origin root | `withBase('/api')` in `resolveApiUrl` | 1358 |
| B4 | P1 | Router has no basename | `basename` from `basePath()` | 1358 |
| B5 | P2 | Raw navigation bypasses router (`location.assign`, `<a href="/board…">`) | `navigate` / `Link` / `withBase` | 1358 |
| B6 | P2 | Markdown links `/board/...` in task/feature bodies escape the prefix | `MarkdownBody` `a` override | 1358 |
| B7 | P2 | Downstream module entry/style `/modules/<id>/…` | `withBase()` at load | 1358 |
| B8 | P2 | Third-party native modules hard-code `fetch('/api/…')` | Module-kit exports + kit 1.1.0 + docs (`downstream-board-modules.md`, `board-module-ui-kit.md`) | 1358 |
| B9 | P1 | One origin ⇒ `localStorage` shared: drafts (`spur.board.projects.draft.v1`), layout (`spur-board-layout-v3`), `spur:detail-width`, `spur:new-task-panel-width`, `spur:database:columns:v1:*` leak across projects | `scopedKey(k)` = `k` at base `/`, `${k}@${basePath()}` otherwise; `spur-theme` stays global | 1361 |
| B10 | P1 | HTTP/1.1 caps 6 connections per origin; each tab opens ≥2 EventSources (`GlobalAgentBar.tsx:318` + shared planning stream; `InboxView.tsx:20`, `SystemEventsTab.tsx:116` open their own) ⇒ 3+ local tabs stall | Route those through `subscribePlanningEvents` (`planning-events.ts:64`) ⇒ 1 stream/tab + open terminals; document the local ceiling (tunnel h2 multiplexes) | 1361 |
| B11 | P3 | `site.webmanifest` `start_url: "/"` and icon paths | Gateway manifest rebasing (§4.2 step 7) | 1360 |
| B12 | P3 | Serve redirects `/` → `/api/health` when no web dist | Gateway `Location` rebasing | 1360 |
| B13 | P2 | Switcher builds `http://host:port/board` (`ProjectSwitcher.tsx:39,293,311`) | Local → `/<prefix>/board` when `basePath() !== '/'`; `/api/projects` adds `prefix`, `url` | 1361 |
| B14 | P3 | Same origin ⇒ one project's module JS can call another's `/<p>/api` | Accepted: local operator trust; access control at the CF tunnel (ADR-151). Amended by ADR-164: every `/api/*` route needs an operator, `api`-scoped caller or Board session credential; same-origin module JS shares that credential | — |
| B15 | — | Dev mode and memory-router tests | Unaffected (base `/`) | — |
| B16 | P1 | No end-to-end proof of zero root escapes | Heavy browser E2E with network log (§5.3): `apps/web/tests/board-base-path.heavy.test.ts` asserts every request carries the prefix | 1358 |

**Shipped deviations (2026-11-17).** Everything in the register landed on its owning task. Three
details moved during implementation:

- B10's two-tab browser proof was replaced by deterministic checks: per-base `scopedKey` isolation
  tests plus a static guard that only `lib/planning-events.ts` opens a planning `EventSource`
  (driving a real draft needs a live API the browser fixture does not serve).
- Gateway health probes target `localhost`, not `127.0.0.1`: the gateway binds `server.host`
  (`localhost` → `::1` on macOS), and an IPv4-only probe reported a healthy daemon as down — found by
  the manual launchd proof in 1362.
- The 3000-band free-port probe is IPv4-only, so it can hand a serve a port another process holds on
  `::1` only; the spawn then fails through the owner-claim refusal and `spur projects start` reports
  the daemon log. Left as-is (pre-existing `allocatePort` behavior, outside K4's scope).

## 7. LaunchAgent lifecycle

Requirement: the gateway is always on. Surface: `spur self install --daemon`, `spur self uninstall`, `spur self status`
(macOS only; other platforms exit 1 naming the platform).

- Label `ai.gobing.spur.gateway`; plist `~/Library/LaunchAgents/ai.gobing.spur.gateway.plist`.
- `ProgramArguments`: absolute resolved spur executable (`resolveSpurArgv()`) +
  `self serve --gateway --port <n> --no-open`.
- `EnvironmentVariables.PATH` captured from the installing shell (agent CLIs must resolve under
  launchd's minimal PATH).
- `RunAtLoad: true`, `KeepAlive: true`, `ThrottleInterval: 10`, `StandardOutPath` /
  `StandardErrorPath` = `~/Library/Logs/spur/gateway.{out,err}.log`.
- **`AbandonProcessGroup: true`** — project serves spawned by the gateway survive a gateway restart
  (launchd otherwise kills the job's process group, terminating running agents); the restarted
  gateway re-adopts them through the registry and takes over their supervisor-ledger ownership
  (`startRegisteredProject`). Until a serve is re-adopted (scheduled projects at startup, others on
  their first routed request), `spur projects clean` still treats it as an orphan. Stopping a project
  stays `spur projects stop`.
- install: fixed port held by a non-gateway listener → exit 1 naming the port, nothing written;
  render → atomic write → `launchctl bootstrap gui/<uid> <plist>`; loaded with identical bytes →
  `unchanged`; differing bytes → `bootout` then `bootstrap`; bootstrap failure → plist removed.
- uninstall: `launchctl bootout gui/<uid>/<label>` (absent is success) → remove plist.
- status: `launchctl print gui/<uid>/<label>` (loaded, pid, last exit) + `GET /api/health`.
- Verification: rendering and command construction through an injected `ProcessExecutor`; one manual
  `launchctl` proof recorded as task evidence (CI/sandbox cannot bootstrap launchd jobs).

## 8. Switcher and CLI

- `directBoardUrl()` (`ProjectSwitcher.tsx:44-57`): every local and remote entry is always ready for
  direct navigation without a start call or browser remote health probe — a local entry navigates to
  the server-resolved canonical `url` in every base mode (absolute when the Board was opened on a
  legacy direct port, prefix-relative behind the gateway) so the gateway starts it on demand, and a
  remote entry navigates directly to `http://<host>:<port>/board`. React keys use `projectIdentity()`
  (effective host + normalized path) and `projectEndpointLabel()` shows the `/<prefix>` or `:<port>`
  route label for every non-current row without running/stopped dots or `"stopped"` badges.
  Known limitation: a remote entry whose host is itself a Spur gateway (e.g. `spur.robinmin.net`)
  is not expressible — the registry refuses `--prefix` for non-local hosts, so its derived URL is
  `<origin>/board`, which a gateway answers `Unknown prefix /board`. Register such a Board locally
  or navigate to `<origin>/<prefix>/board` directly; supporting a remote prefix is unbuilt.
- `/api/projects` (`apps/server/src/modules/health/index.ts:437-495`) adds `host`, `prefix` (null for
  remote) and `url`: prefix-relative on a forwarded request (`x-forwarded-prefix`), otherwise the
  absolute canonical gateway URL from `resolveProjectGatewayUrl`; `current` is local-host scoped.
  `POST /api/projects/start` accepts additive optional `host`, starts the exact selected entry, and
  answers the canonical URL rather than the internal start result.
- `spur projects list` shows `PREFIX` as its own field and prints the same canonical `URL` for
  running, stopped and gateway-down entries alike, reporting gateway/upstream availability
  separately. A stopped entry prints the prefix route instead of an unroutable
  `http://localhost:0/board`.
- Misconfiguration is surfaced, never silent: `findPrefixCollisions()` already reports derived
  collisions in `spur projects list`; the Board renders the same finding (colliding prefix, both
  entry names, duplicate-path entries) from `/api/projects` so an operator sees why a route fails
  instead of reading a bare 502.
- CLI agent server resolution (`apps/cli/src/commands/agent/shared.ts:82-123`) targets the nearest
  ancestor's registered **local** entry through its canonical `<prefix>/api`; a same-path remote row
  is ignored, a dead/stopped entry keeps the canonical route so the gateway can start it, and only
  an unregistered project falls back to `http://localhost:<server.port>/api`. The gateway root `/api`
  is never a project fallback (1444).

## 9. Module boundaries

| Concern | Owner |
| --- | --- |
| `prefix` schema, slug/reserved/unique validation | `packages/config/src/projects.ts` + `ProjectRegistry` |
| Gateway routing, start coalescing, proxy, HTML/Location rebasing | `packages/app/src/services/project-gateway.ts` (pure `Request → Response` handler); `apps/server` Bun listener; `apps/cli/src/commands/self/serve.ts` `--gateway` |
| Board `basePath()` / `withBase()` / `scopedKey()` | `apps/web/src/lib/base-path.ts` |
| LaunchAgent render/install/status | `packages/app/src/services/gateway-daemon.ts` over `ProcessExecutor`; `apps/cli/src/commands/self/{shared,uninstall}.ts` |

## 10. Registry hygiene

`spur projects clean` purges an entry only when its directory is gone
(`apps/cli/src/commands/projects.ts:116`). An ephemeral project root that still exists — a test
fixture under `/private/tmp` or a `TMPDIR` e2e folder — therefore survives every sweep and keeps
occupying a switcher row and a prefix.

The staleness surface reports instead of guessing:

- **Suspect classification, not deletion.** An entry is *suspect* when a local entry's path is
  ephemeral (`/tmp`, `/private/tmp`, `/var/folders`, `$TMPDIR`) or when its path is registered more
  than once (compared as a canonical real path, so `/private/var/...` and `/var/...` match). Both
  reasons are path facts — `findRegistrySuspects()` never treats a liveness artifact as staleness,
  and a remote entry is never judged by this machine's tmp roots. `spur projects clean` reports the
  class and the reason; nothing is removed implicitly.
- **Explicit removal only.** `--remove-suspects` removes exactly the flagged entries, one at a time,
  through `ProjectRegistry.remove` under the existing lock; every other entry keeps its prefix and
  port untouched.
- **Board parity.** The projects module shows the same suspect list from `/api/projects`, so the CLI
  and the Board never disagree about which rows are stale.

## 11. Fleet operations (feature K47)

**Registry: pinned port (ADR-037 amendment).** `projectEntrySchema` gains an optional
`preferredPort: number` (local entries only, 1024–65535, not `server.gateway.port`, unique among
local entries). It is configuration. `port` remains runtime state (`0` = stopped).
`startRegisteredProject` passes the pin as an explicit bind port. If the port is held, start fails
with an actionable error naming the port, and it never moves to another band port. The same strict
rule covers an explicit `--port`: the requested port is free-checked before the serve spawns, because
the readiness poll would otherwise read a foreign listener on that port as this project coming up.
A pin that equals a reserved port (the gateway's) is refused at start as well as at registration, so
a hand-edited `projects.json` cannot hand the gateway's port to a serve.
`ProjectRegistry.allocatePort` adds every entry's `preferredPort` to its claimed set.
`spur projects add <path> --port <n>` sets the pin (upsert preserves the runtime port) and
`--port 0` clears it. The field is additive under `schema_version: 1`. Known ceiling: an older
binary that rewrites the file drops the unknown key. One spur build per machine makes that
acceptable.

**CLI: `--all` (operator-requested surface).** `spur projects stop --all` and
`spur projects start --all` iterate the local entries sequentially through the existing
single-entry paths (`stopRegisteredProject` / `startRegisteredProject`). Remote entries are reported
as `skipped`. Each entry yields one result row
`{name, host, outcome: stopped|started|alreadyRunning|skipped|failed, port?, reason?}`. The command
exits 1 if any row failed, and one failure never stops the loop. `--all` combined with `<target>`
(either verb), `--port` or `--gateway` (start) is refused before any side effect. `restart-daemon`
calls `projects stop --all`, and the gateway lazy start then respawns each project from the rebuilt
binary on its next request.

**Gateway lifecycle endpoints.** `POST /api/projects/{start,stop,restart}` take `{path, host?}`,
resolve the exact local entry and reuse the same services. Restart is stop followed by start.
They sit beside `/api/projects/remove` behind the same `gatewayGuard` (host allowlist + CSRF
origin check), and they refuse remote entries and unknown entries with an actionable 4xx. A
concurrent start coalesces with the lazy-start in-flight map, so a click and a proxied request never
spawn two serves.

**Liveness.** Cards and `/api/health` report `running` from a loopback port probe (`isPortLive`)
rather than `entry.port > 0`. A stale nonzero registry port therefore renders Stopped.

**Card layout** (visual tokens in root `DESIGN.md`):

| Tier | Content |
| --- | --- |
| Shown directly | Name (Board link), status dot + `Running`/`Stopped` text |
| Badges + tooltip | Port (`pinned` marker when `preferredPort` set), prefix, path; remote: host:port |
| Icon buttons | Start (when stopped), stop and restart (when running), remove; none of the lifecycle ones on remote cards |

Status text and state carry `data-state="running|stopped"` per card; the page script flips it in
place after a successful lifecycle call, so no reload is needed and a failure renders the endpoint's
message in that card's `role="status"` line.

Buttons carry `aria-label="<Action> <name>"`, are disabled with a busy indicator while in flight,
render the endpoint error inline on the card, and re-read state on success (no page reload).

## Exposure and caller validation (task 1656 R1/R2)

External exposure refuses closed: the gateway listener (`startGateway`) and the project listener
(`startServer`) refuse an external bind when an enabled MCP or A2A surface has no token under the
unified `server.auth.tokenEnv` variable, and G94 removed the `allowUnauthenticated` / `authEnv` /
`server.allowUnauthenticatedApi` opt-outs (the loader rejects them); only parsed loopback
(`localhost`, 127/8, ::1, IPv4-mapped) counts as loopback. The gateway validates the effective target project config before warming or
forwarding any `/mcp` or `/a2a` protocol route (including built-in tool routing to a lazily started
project) and answers 403 with the config remedy; public A2A card discovery (`GET …/.well-known/agent-card.json`)
stays open. Root `/mcp` authenticates through the same per-caller credentials; for a scoped caller the
gateway forwards the caller's own bearer and omits the actor header, while the legacy operator keeps
the existing token rewrite. New event kind: `guard.exposure`.
