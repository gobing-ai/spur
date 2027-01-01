---
kind: design
title: Unified Spur auth and machine pairing
status: implemented
created_at: 2026-12-23
updated_at: 2027-01-01
related: [G93, G94, B94, ADR-164, ADR-151, ADR-162]
tags: [auth, gateway, a2a, mcp, pairing]
---

# Unified Spur auth and machine pairing

## 1. Issue and scope

Implemented in G93 (tasks 1704–1711; automated proof receipt
[`docs/reports/a2a-two-install-e2e-receipt.json`](../reports/a2a-two-install-e2e-receipt.json)). G94's
integrated retirement proof is
[`docs/reports/g94-auth-retirement-e2e-receipt.json`](../reports/g94-auth-retirement-e2e-receipt.json).
The two-real-machine LAN/firewall check remains a pending manual step. G94's retirement (tasks 1712–1713)
landed, and it ships in the same release as G93 (operator decision A2, 2026-12-25). MCP and A2A historically shared one bearer guard but had separate operator
tokens and settings, `/api/*` had no credential check, and connecting two machines meant exporting URLs
and copying the operator token by hand. This design gives every surface one credential model, adds one
approval step that connects two machines, then imports and routes the peer's projects.

Owning feature: G93. The later switch to refusing local uncredentialed calls is G94. Generic manifest
MCP tools for scoped callers are B94. Ideation record:
[brainstorm](../plans/2026-12-23-unified-auth-and-pairing-brainstorm.md).

## 2. Context and constraints

- `apps/server/src/middleware/bearer-guard.ts` and `packages/app/src/services/caller-registry.ts` already
  authenticate MCP, A2A and the gateway root endpoint. They are extended, not replaced.
- The registry parser drops unknown fields, so a new restriction needs a new schema version.
- `EventSource` cannot send an Authorization header, so the Board needs a cookie.
- A tunnel or reverse proxy on this machine connects over loopback. A loopback socket alone therefore
  does not prove that a call is local.
- The gateway runs as a LaunchAgent and may have no SSH agent. SSH must run in the CLI process.
- Bun 1.3.14, tested locally on 2026-12-23:
  - `fetch` with `tls: { ca: <peer certificate>, serverName: 'spur-peer' }` refuses any other certificate
    before the request is sent.
  - A rejecting `checkServerIdentity` still let the request, token included, reach the server, and with
    `rejectUnauthorized: false` it did not reject at all. **Neither may be used for pinning.**
  - `node:tls` can read the peer certificate without sending an HTTP request.
  - macOS `/usr/bin/openssl` (LibreSSL 3.3.6) writes EC keys that Bun cannot load unless
    `-pkeyopt ec_param_enc:named_curve` is given.
  - A TLS listener on a LAN address can use the same port number as a plain listener on `localhost`.

## 3. Solution

### 3.1 Credentials

| Credential | Source | Accepted |
| --- | --- | --- |
| Machine-local token | Random, created on first use in `~/.config/spur/local-token` (0600) | As `operator`, local calls only |
| Operator token | Variable named by `server.auth.tokenEnv` | As `operator`, every surface |
| Caller token | `spur agent caller-issue`, digest in `callers.json` | Its scopes, projects and lifetime |
| Peer token | Pairing exchange, digest in `callers.json` | As a caller token, on the peer listener only |
| Board session | Sign-in with an operator or `api` credential | `/api/*` and event streams |

- **One guard.** Every surface resolves a principal through the same function. Middleware on `/api/*`
  requires the `api` scope by default. The project readers below grant only their listed operations. The bootstrap and raw
  routes both mount behind it. The gateway's own lifecycle routes use the same check.
- **Public routes.** `/api/health` answers liveness only when uncredentialed. A2A agent cards stay
  public on existing listeners. Static Board assets and the sign-in route carry no project data.
- **Local call.** The listener and the remote address are loopback, the `Host` is a loopback name, and no
  forwarding header is present. Anything else is external, including tunnel traffic.
- **Local policy.** `server.auth.localApi` is `require` (default) or `warn`. Under `warn`
  an uncredentialed local `/api/*` call succeeds and records one deprecation event per client and route
  per process. External calls always need a credential.
- **The gateway decides first.** It classifies the call before proxying, because the project server only
  sees the gateway's loopback connection. It never forwards an external uncredentialed call.
- **Board session.** `POST /api/session` exchanges a credential for an HttpOnly, SameSite=Strict cookie,
  `Secure` when the public scheme is HTTPS. The value is signed with a key derived from the operator
  credential and names the principal and expiry (12 hours), so every local project server can verify it
  without a shared session table. Operator credential rotation invalidates sessions signed by that key.
  Caller expiry, revocation or rotation ends the affected session and closes an open protected stream
  on its next keepalive. Sign-out clears the signing-out browser’s cookie and closes its event sources.
  Individual server-side revocation of a copied stateless cookie is outside this contract. CSRF checks
  stay on for cookie requests.
- **Callers.** `expiresAt` defaults to 90 days, with an option on `caller-issue` to change it. A record may
  carry `projects`, enforced for every scope. The file is written as registry version 2 only when a record
  uses a version 2 field, so machines that do not use the feature are unaffected and an older process
  otherwise refuses the file. Event streams re-check their principal on each keepalive.
- **Spur's own callers.** One client helper adds the machine-local token to requests aimed at a loopback
  Spur listener. It never adds it to another host.

#### Project task reader

Issue a bearer credential with `spur agent caller-issue <id> --scope tasks:read --project <registered-project>`.
Capture the one-time token securely on the local machine. Upgrade every process sharing the caller registry
before issuance. Older readers may reject a registry containing an unknown scope.

This exclusive scope requires one registered project and cannot accompany other scopes or a member
binding. Both the gateway (after removing the registered prefix) and project listener check the target,
method and exact path. Queries are refused. The caller cannot obtain a Board session or use peer routes.

| GET path | Restricted response |
| --- | --- |
| `/api/tasks` | `{ "ok": true, "data": [{ "wbs": "1234", "name": "Example", "status": "todo" }] }` with only those three row fields |
| `/api/events/planning` | SSE data objects with only `eventName`, initially `connected`, then streamed `task.*` names |

Task titles are visible. Do not grant this scope where titles themselves are sensitive. The reduced
list is a raw projection for this bearer only. OpenAPI documents both response shapes. Errors for
this reader omit diagnostics, including in development. The typed Board contract with file paths still requires
full API access. Revalidate on every task notification and keepalive. Rotation, revocation or expiry
closes the stream at the next such check. Missing or invalid credentials follow normal API policy.
A valid reader outside its permitted operations receives 403 on protected project API routes.

#### Project summary readers

Each scope below grants one GET on a single registered project. Use a separate caller for
each scope with the same project and registry precautions as the task reader. Both listeners
reject cross-project use, other operations and queries. Neither credential can open a Board
session. Deploy compatible readers of the registry before issuing any new scope.

| Exclusive scope | GET path | Data in the success envelope |
| --- | --- | --- |
| `features:read` | `/api/features/summary` | At most 500 rows containing only `id`, `name` and `status`. A response over 128 KiB of UTF-8 JSON or above the row limit returns 413. |
| `agents:read` | `/api/agents/status` | Three nonnegative integer counts of retained project coordination runs by status, `running`, `exited` and `errored`. This fixed shape fits within 4 KiB. |

Feature names may contain confidential information. Run counts describe recorded runs,
including historical exits. They cannot establish whether an individual process is alive.
A store failure returns an error without project diagnostics.

Successful project reader responses, including task reads, carry
`X-Spur-Reader-Contract: 1` and `X-Spur-Server-Version` from the serving package.
These identify the responding implementation on an already trusted connection.
The headers provide no independent authentication and confer no authority on another
scope. A missing header leaves compatibility unknown.

### 3.2 Pairing

The gateway on each machine owns pairing. The CLI is a thin client of its local gateway, except that SSH
runs in the CLI process. The remote command appends `$HOME/.bun/bin` to the peer's `PATH`, because a
non-interactive SSH shell often skips the profile that adds it.

```text
A: spur projects pair --host B
   ├─ no --code: ssh B "spur projects pair --invite --json"  → code
   └─ local gateway A: POST /api/peers {host, port, code, scopes, name}
        1. read B's certificate with node:tls, compare it with the fingerprint in the code
        2. pinned POST https://B:<port>/api/peers/exchange {secret, A's certificate, A's port, token A issues to B}
        3. B checks the secret, stores the peer, answers {token B issues to A, identity, inventory}
        4. both sides dial the other with the new token; failure of B → A is reported as one-way
```

- **Code.** `<fingerprint>-<secret>` in Crockford base32: the first 128 bits of the certificate's SHA-256
  and an 80-bit random secret. Valid for 10 minutes, one success, five attempts in total. The gateway keeps
  invites in memory, so a restart cancels them. Every failure returns the same error.
- **Peer listener.** TLS, opened only while an invite or a peer exists, on this machine's non-loopback
  addresses. Its port is the gateway port unless `server.gateway.peerPort` is set, which is required when
  the plain gateway already binds externally. Address changes are picked up by the sync tick. It serves the
  exchange route and peer-credentialed routes only: no Board assets, no sign-in, no cookies.
- **Certificate.** One self-signed P-256 certificate per machine, created with the system `openssl` and kept
  in `~/.config/spur/` (key 0600). A missing `openssl` stops pairing with an install hint. Replacing the
  certificate requires pairing again.
- **Store.** `~/.config/spur/peers.json` (0600), written only by the gateway: peer id, name, address,
  certificate, outbound token, granted scopes and last inventory. Inbound tokens are caller records named
  `peer:<peer id>`.
- **Scopes.** Default `a2a:send` and `mcp:read`. `--scope` sets what the other machine may do here, and what
  this machine asks for there. The exchange never grants more than the invite allows. `api`, needed to open
  a peer's Board, must be named on both sides.
- **Interrupted exchange.** Staged credentials and inventory stay inactive while commitments or
  acknowledgments are uncertain. Retries reconcile the same pending exchange or let it expire.
  Report a completed pair with a failed reverse reachability check as one-way.
- **Refresh.** Pairing the same host again replaces both tokens in place. The sync tick stages a
  replacement within 30 days of expiry. The old token retires at first authorized use of the new
  generation or its original expiry, whichever comes first.
- **Unpair.** Revoke the inbound token, delete the peer record, then tell the peer. When the peer cannot be
  reached, the result names the command to run there.
- **Dry run.** Uses the exchange route in a read-only mode that neither consumes the invite nor stores
  anything.

### 3.3 Import, sync and routing

- **Inventory.** Any paired caller may read one list: the peer's own local projects (name, prefix,
  description, state) and fleet members (id, agent, capabilities, state). Paths, configuration and imported
  entries are not included.
- **Merge.** The inventory stays in the peer store. Project and fleet listings merge it at read time under
  `<peer name>-<prefix>` and mark its origin. `projects.json` and project configuration are never written,
  so a hand-written entry always wins a name conflict and `unpair` leaves nothing behind.
- **Sync.** The gateway refreshes each peer every 60 seconds with backoff to 10 minutes. The inviting side
  has no inventory for a new peer until its first sync, which is due as soon as pairing completes. A failed peer, or an
  entry missing from a good answer, is shown as unavailable; a missing entry is dropped after 7 days.
- **Routing.** Only the gateway dials peers. For `/<peer name>-<prefix>/*` it authorizes the local caller,
  removes the local bearer, cookies and forwarding headers, adds the peer token, and uses the pinned
  connection. The existing response rebasing applies. `/api/*` needs `api`, `/mcp` needs `mcp:read` and
  `/a2a/*` needs `a2a:send`; the last two take a bearer only, except that a Board session may read an Agent
  Card. A project-limited caller is refused. Only the static Board shell loads without a credential, so its
  sign-in view can open. Both gateways classify the decoded path, as the project server does, and answer 400
  to a malformed escape.
- **Delegated scopes.** Each hop replaces the credential, so the scopes travel beside it in
  `x-spur-delegated-scopes`. The requesting gateway sends a scoped caller's scopes, the serving gateway
  intersects them with the pair's grant, and the project server narrows the operator credential it receives to
  the result, attributed to `peer:<peer id>` from `x-spur-delegated-caller`. The headers can only remove
  scopes, and both gateways overwrite what a client sends. A project server older than this contract ignores
  them, so restart running project servers after an upgrade.
- **Streams.** A request on the peer listener may stay quiet for as long as it needs; a connection that sends
  none is closed after 10 seconds. Each gateway re-checks the credential it verified before every event it
  relays, so revocation, expiry or rotation on either machine ends an open stream within one keepalive.
- **Fleet work.** An imported member's address is the local gateway route, reached with the machine-local
  token. The member transport needs no TLS or peer-token code. Declared members with `a2aEnv` and `authEnv`
  behave as before.

## 4. Contract and compatibility

### CLI

| Command | Options |
| --- | --- |
| `spur projects pair` | `--host <h>`, `--port <n>` (default 3000, the gateway schema default), `--code <c>`, `--scope <s>` (repeatable), `--name <n>`, `--dry-run`, `--json` |
| `spur projects pair --invite` | `--scope <s>` (repeatable), `--json` |
| `spur projects unpair` | `--host <h>`, `--json` |
| `spur agent caller-issue` | existing form plus `--expires-in <days>`; `--project` also limits non-worker scopes |

New verbs take named options only. Existing positional commands do not change. `--host` and `--invite`
together, or neither, is a usage error. `--host` on `unpair` matches the peer's name or address.

### Config

| Key | Default | Meaning |
| --- | --- | --- |
| `server.auth.tokenEnv` | unset | Variable holding the operator token |
| `server.auth.localApi` | `require` | Policy for uncredentialed local `/api/*` calls |
| `server.gateway.boardAuthHost` | unset | Hostname whose reverse proxy handles Board sign-in |
| `server.gateway.peerPort` | gateway port | Peer listener port |

G93 accepted the legacy `server.mcp.authEnv`, `server.a2a.authEnv`, their `allowUnauthenticated`
flags and `server.allowUnauthenticatedApi` with warnings naming the replacements. That window never
shipped on its own: G94 task 1712 replaced it before release with a hard loader rejection (see the G94 retirement
contract below). Legacy MCP/A2A auth remained surface-bound during G93, subject to the existing
listener policy. The legacy API
flag retained startup compatibility where consistent with the new ingress policy. External and
tunneled API calls require credentials unless the gateway delegates Board authentication as described
below. Explicit or default `warn` applies only to strictly
local requests with absent credentials.

### Reverse-proxy Board sign-in

Set `server.gateway.boardAuthHost` in `~/.config/spur/config.yaml` only. Project overrides are ignored.
Use a single hostname where the reverse proxy authenticates
every request to that hostname, including the Board, prefixed API routes, and root API routes.
Set the gateway bind address to loopback and list the hostname in `server.gateway.allowedHosts`.
The proxy must connect over loopback, preserve the public Host, and set
`X-Forwarded-Proto: https` from the incoming connection. For Cloudflare Tunnel, enforce the Access
application at the connector with **Protect with Access** and cover the entire hostname.

Explicit authorization headers and valid Spur session cookies take precedence. An expired or
otherwise invalid `spur_board_session` cookie is ignored on this host, so proxy sign-in resumes
without clearing it. For requests without those
credentials the gateway uses the operator credential named by `server.auth.tokenEnv` on the internal API hop.
Users admitted by the proxy receive operator-level Board access. Other hostnames, direct project
listeners, MCP, A2A, and the peer listener use their normal credential checks. The Board leaves
sign-out to the proxy. Treat local processes that can reach the gateway as trusted, since they
can supply the same forwarded request headers.

### Operator upgrade note (G93 and G94)

Both features ship in one release, so an upgrade from v0.4.78 or earlier has no warning period: retired
settings stop startup and local API calls need a credential immediately.

- **Board sign-in.** Under `server.auth.localApi: require`, the Board requires one sign-in with the
  operator credential (or an `api`-scoped caller credential). The session is an HttpOnly,
  SameSite=Strict cookie (12 hours, `Secure` behind an HTTPS origin) that covers pages, actions and
  live event streams directly and through the gateway, and signing out ends browser access. Set
  `server.auth.tokenEnv` to the variable holding the operator token; legacy MCP/A2A tokens do not sign
  in to the Board.
- **Tunnel sign-in.** By default, traffic arriving through a tunnel or reverse proxy counts as
  external, so tunnel users sign in on first use. External and tunneled `/api/*`
  calls without a credential are refused before any handler runs; `server.allowUnauthenticatedApi`
  never exempts them.
- **Script credentials.** Scripts and services calling a loopback Spur `/api/*` route use the
  machine-local token (`~/.config/spur/local-token`, created on first use, 0600) through the shared
  loopback client helper (`loopbackFetch`), or an operator/`api`-scoped credential. The token is
  attached only to loopback targets and redirects are refused while it is attached. Uncredentialed
  local calls are refused by default (`server.auth.localApi: require`), so send a credential or set
  explicit `warn`, which admits them with recorded deprecation events.
- **Retired settings.** `server.mcp.authEnv`, `server.a2a.authEnv`,
  `server.mcp.allowUnauthenticated`, `server.a2a.allowUnauthenticated` and
  `server.allowUnauthenticatedApi`, and the `SPUR_MCP_AUTH_ENV`/`SPUR_A2A_AUTH_ENV` environment
  variables, are rejected outright; move to `server.auth.tokenEnv` for the token settings and to
  credentialed access, or `server.auth.localApi: warn` for local API compatibility only.
- **`macmini-coder` replacement.** Pair the Mac mini once (`spur projects pair --host mac-mini`; add
  `--scope api` if its Board is needed). Its projects and fleet members appear as imported rows
  through the local gateway, and work is sent by the imported member id with no `MACMINI_A2A_URL` or
  `SPUR_A2A_TOKEN`. Remove the tracked `a2aEnv`/`authEnv` declaration and those variables from
  `~/.config/spur/.env` yourself; keeping them behaves as before, and `spur projects unpair --host
  mac-mini` removes the imported rows without editing project config.

### G94 retirement contract (same release)

G94 began after task 1711 was verified (operator decision A1, 2026-12-24) and ships in the same release
as G93 (operator decision A2, 2026-12-25), which waives the separate warning release first planned. G94 set the default of `server.auth.localApi` to `require`; explicit `warn`
retains the strictly local compatibility route. Public liveness, agent cards, static assets and sign-in
retain their G93 contract. External and tunnel requests always require credentials, including under
`warn`.

The configuration loader rejects retired keys in each raw global and project layer before schema
parsing or merging can strip them. Report all offending key paths, their originating files and migration
instructions, without values. The five retired paths are `server.mcp.authEnv`, `server.a2a.authEnv`,
`server.mcp.allowUnauthenticated`, `server.a2a.allowUnauthenticated` and `server.allowUnauthenticatedApi`.
For the token settings use `server.auth.tokenEnv`; for the flags use credentialed access (or explicit
`server.auth.localApi: warn` for local API compatibility only). Reject `SPUR_MCP_AUTH_ENV` and
`SPUR_A2A_AUTH_ENV` when present, including an empty value, and name the unified config setting.
Preserve `agent.fleet` member `authEnv`; it is an outbound credential reference. No automatic operator
config changes. Remove legacy compatibility branches and retired options from schemas, templates,
settings DTOs, Board and integration snippets; keep migration instructions discoverable.

The shared loader is the rejection seam (existing raw-layer guard in `packages/config/src/loader.ts`);
G93's shared authenticator and gateway classification remain the request authorization seam. Ignoring
obsolete keys would silently change access. Automatic rewriting cannot safely select between two
legacy tokens or preserve operator intent. Failing visibly at load makes migration explicit at the cost
of requiring config edits before startup.

#### G94 integrated acceptance proof

Extend the existing isolated two-install harness (`bun run a2a-two-install-e2e`) with a G94 lane in the
implementation task. Use temporary HOME/config/project/ports and synthetic credentials. Verify the
1711 verdict, the recorded single-release decision and the upgrade guidance first. Boot the actual gateway and
project server with clean configs, exercise protected API reads and mutations locally and via forwarded
requests, and assert 401 with no mutation when credentials are absent; verify local/operator/session
credentials succeed only within their authorized scope. Explicit warn must succeed only locally,
with the deprecation event; external requests still fail. Test liveness and sign-in and a real browser
Board session through direct and gateway routes including live events. Restart isolated processes with
each retired key in each config layer, both retired environment variables and mixed legacy keys; assert
startup fails with all relevant key/file/replacement diagnostics and no synthetic credential values.
Demonstrate a declared fleet member using its own `authEnv` still authenticates. Inspect built schema,
templates, settings, client snippets and help for removed options and available migration guidance.
Record per-scenario observations and the release decision in
`docs/reports/g94-auth-retirement-e2e-receipt.json`, browser evidence under `.spur/run/`, and retain
failure output. Run focused config/server/Board tests and the feature verification gate on the integrated
tree. The automated lane receipt is [`docs/reports/g94-auth-retirement-e2e-receipt.json`](../reports/g94-auth-retirement-e2e-receipt.json); its `releasePrerequisite` records
the waived G93-only release and the guidance check (task 1714).

### Errors

| Case | Result |
| --- | --- |
| No or invalid credential | 401, no detail about which check failed |
| Scope or project not allowed | 403 naming the missing scope |
| Invite wrong, used, expired or exhausted | One identical refusal |
| Peer certificate changed | Refused before any request; message says to pair again |
| Peer offline, or its token expired or revoked | 502 or 503 naming the peer; never the peer's raw 401 |
| Local gateway not running | Pair and unpair stop with the start command |

No token, invite secret or cookie appears in logs, events, errors or process arguments. The invite code is
the one exception on the command line: it works once and expires in minutes.

### Integrated acceptance proof

`bun run a2a-two-install-e2e` is extended with a pairing lane. It runs two isolated installs, each with its
own HOME, config directory, ports and project, and never touches the operator's gateway or registry. An
`ssh` stub on PATH runs the command in the second install. The lane covers pair by SSH and by code, reuse and
guessing of a code, a swapped certificate, dry run, sync after a change, delivery to an imported member,
routing with allowed and refused scopes, and unpair while the peer is stopped. It also searches both installs'
logs and events for every issued token. A real browser signs in to the Board directly and through the gateway,
receives a live event, and signs out. Evidence: the lane's receipt
`docs/reports/a2a-two-install-e2e-receipt.json`, plus screenshots under `.spur/run/`.

One manual check on two real machines follows, because the stub cannot prove LAN reachability or firewall
behavior.

**Implementation status (G93, 2026-12-24).** Tasks 1704–1710 landed the unified credential model, Board
sign-in session, API/gateway authorization, pinned-TLS pairing, sync/import and imported-member delivery.
Task 1711 extended `bun run a2a-two-install-e2e` with the pairing/auth lane covering R1–R14, regenerated
the schema and command references, and recorded the sanitized receipt
[`docs/reports/a2a-two-install-e2e-receipt.json`](../reports/a2a-two-install-e2e-receipt.json) (screenshots
under `.spur/run/1711-auth/`). The operator-run two-real-machine LAN/firewall check is recorded as
pending in that receipt, separately from the automated local lane.

**Implementation status (G94, 2026-12-24).** Task 1712 retired the five legacy server auth keys and the
`SPUR_MCP_AUTH_ENV` / `SPUR_A2A_AUTH_ENV` selectors with a raw-layer loader rejection, and task 1713 made
`server.auth.localApi` default to `require` in both schemas, the env registry, the published JSON
schema, the example config and help. The G94 lane in `bun run a2a-two-install-e2e` recorded its receipt at
[`docs/reports/g94-auth-retirement-e2e-receipt.json`](../reports/g94-auth-retirement-e2e-receipt.json);
G93 and G94 ship in one release (operator decision A2, 2026-12-25) and task 1714 owns the integrated
release-tree proof.

## 5. Tradeoffs and open questions

Decision and alternatives: [ADR-164](../00_ADR.md).

- Only the gateway dials peers, so remote work needs it running. In return there is one place that holds peer
  tokens and TLS rules.
- Any process running as the same user can read the machine-local token. This model separates machines, scopes
  and other users, not programs of one user.
- Tunnel users must sign in from the first release, because tunnel traffic counts as external (operator
  decision, 2026-12-23).
- macOS may ask to allow incoming connections the first time the peer listener opens. Not tested.
- Finding machines on the network is out of scope. It could later suggest hosts, never approve them.
