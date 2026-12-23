---
kind: design
title: "Integrations Board Module and MCP/A2A Protocol Fixes (A82)"
created_at: 2026-11-21
updated_at: 2026-12-07
related: [A82, A8, B9, G9, G91, I61, J94, K42, A81]
tags: [system, A82, web, mcp, a2a]
doc: design/integrations-module
owns: SURFACE + mechanism for the Integrations Board module, its status contract, and the A82 protocol fixes
authority: derived (ADR-148, ADR-151, ADR-152, ADR-133 win on conflict)
---

# Integrations Board Module and MCP/A2A Protocol Fixes (A82)

The Board gets one module, **Integrations**, that shows the agent-protocol surfaces a served
project exposes: project MCP, gateway-root MCP, A2A inbound and A2A outbound/cross-project. Before
the Board shows numbers, the protocol fixes below make those surfaces report the truth. Decision
records: ADR-148 (A2A, amended 2026-11-21), ADR-152 (MCP), ADR-151 (gateway), ADR-133 (icons).

## 1. Protocol fixes

| # | Surface | Today | Fix | Where |
| --- | --- | --- | --- | --- |
| F1 | MCP | `toolErrorCode` matches only `/ is required$\| must be a map of strings$/`, so "unknown argument", "must be one of", "must be a string/boolean/array" and `invalid_arguments: …` become `tool_error` | The validator throws a typed `InvalidArgumentsError`; `toolErrorCode` checks the type, not message text. `callWorkflowTool` throws the same type | `apps/server/src/modules/mcp/tools-shared.ts` (`toolErrorCode`), `protocol.ts` (`InvalidArgumentsError`) |
| F2 | MCP | Tool descriptors carry no annotations | Each `TOOL_DESCRIPTORS` entry declares `annotations: { readOnlyHint, destructiveHint, idempotentHint }`. Read tools: show, list, feature_check, workflow_status. Write tools: create, update, transition, workflow_run, workflow_continue (`destructiveHint: false`; none deletes). `sp_rule_run` is read-only. The list is the ten-tool catalog at fix time; the current 25-read/16-write split is in [embedded MCP server](embedded-mcp-server.md#41-built-in-catalog-by-domain) | same |
| F3 | A2A | The card route calls `authorize(c)`, which contradicts the route comment | The card route skips `authorize`. Every other route keeps it. The comment says that only the card is public | `apps/server/src/modules/a2a/index.ts` |
| F4 | A2A | `agentCard()` returns `skills: []` | Derive one skill per member from the declaration (`role` → id/name, `description`); a member with no role yields one default `general` skill | `apps/server/src/modules/a2a/projection.ts` |
| F5 | A2A | `remoteBranch(ctx)` runs git in `ctx.cwd` with its own rule. Today that is correct: A2A keys (`a2a:<instance>:<messageId>`) never match the lane key pattern, so drains run in the project tree | `remoteBranch(ctx, requestKey)` resolves the drain tree with the agent loop's own rule, `laneForRequestKey(ctx.cwd, declaration, requestKey) ?? ctx.cwd`, so the two cannot diverge. A regression lock, not a behavior change; A2A lane routing is out of scope | `apps/server/src/modules/a2a/index.ts` |
| F6 | A2A | Cancel calls `supervisor().stop(member.instanceId)`, which kills the whole member loop | Per-run cancel, §1.1 | a2a module + `packages/app` agent loop |

### 1.1 Per-run cancel (F6)

A member loop drains **one keyed request at a time**. Each keyed run owns a `runId`
(`agent-loop-service.ts`, 1076 R2) and announces it to the supervisor with the `[spur:run]` stdout
marker, so `SupervisorService.currentRunIds` knows which run is live. So "stop one run" means
interrupting the current drain while leaving the loop and the queue alone:

1. The server resolves the task's run as the newest coordination row for the message. If that row
   is not `running`, it answers `FAILED_PRECONDITION / TASK_NOT_CANCELABLE`, as it does today
   for queued tasks.
2. The server writes the cancel intent it already writes (`a2a-canceled-<messageId>`), then writes a
   **run-scoped cancel request**: a durable file `.spur/run/<runId>/cancel-requested`. This is a
   durable artifact, not stdin keystrokes, so it follows the coordination rule.
3. Each keyed drain in the agent loop owns an `AbortController` and a 1s poll for the file (the
   10s write-slot heartbeat is too slow for the bound). The signal reaches ts-runtime's process-group kill
   through `AgentService`. A warm turn spawns nothing, so it cannot be aborted: cancel reports
   `runStopped: false`. The
   drain settles as `canceled`, the loop clears its current run and claims the next request.
4. The server waits up to 10 seconds for the coordination row to leave `running`. An accepted cancel
   returns the task in a 200 response. `metadata.runStopped` and the cancellation event both report
   whether the row cleared before the wait ended.

`a2a.task.cancelled` keeps its payload and adds `runId`.

## 2. Status contract (always mounted, read-only)

`integrations.status` is an oRPC procedure: the contract lives in `packages/contracts`, the logic in
`packages/app` `IntegrationsService`, and the handler in `apps/server/src/modules/integrations/`. It
is mounted whether or not MCP or A2A is enabled, because "off" is an answer the Board must show.
It returns names and booleans and **never a token value**.

```ts
interface IntegrationsStatus {
    generatedAt: string;
    mcp: {
        enabled: boolean; path: '/mcp'; url: string | null;
        auth: { envName: string; tokenPresent: boolean; allowUnauthenticated?: boolean };
        protocolVersion: string;
        tools: Array<{ name: string; origin: 'built-in' | 'workflow'; description: string;
            annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
            inputSchema: unknown }>;
        resources: Array<{ uriTemplate: string; description: string }>;
        // 1438: optional, so a Board reading an older server shows no namespace line rather than
        // "none". `exposureIssues` are the workflows the resolver refused, each with its remedy.
        namespace?: string | null;
        namespaceSource?: 'config' | 'plugin-manifest' | 'none';
        exposureIssues?: Array<{ tool: string; file: string;
            reason: 'no-namespace' | 'builtin-collision' | 'duplicate'; remedy: string }>;
    };
    a2a: {
        enabled: boolean; basePath: '/a2a';
        auth: { envName: string; tokenPresent: boolean; allowUnauthenticated?: boolean };
        // One list, discriminated by direction (K44 1451): each member is a receiver or a peer, never both.
        members: Array<
            | { member: string; direction: 'inbound'; role: string | null; cardUrl: string; writeFenced: boolean }
            | { member: string; direction: 'outbound'; kind: 'a2a' | 'project'; target: string; auth?: Auth }
        >;
    };
    gateway: { served: false } | {
        served: true; namespace: string; rootMcpUrl: string;
        counters: { since: string; requests: number; status4xx: number; status5xx: number;
            upstreamRestarts: Record<string, number> } | null;   // gateway /api/health (1385)
        mcp?: { enabled: boolean; auth: { envName: string; tokenPresent: boolean } };  // when the gateway serves /mcp
        diagnostic?: string;
    };
    /** Why the merged project config could not be loaded at startup (1449 R1); absent on a clean boot. */
    configDiagnostic?: string;
}
```

- The catalog comes from the same `listTools()` and `RESOURCE_DESCRIPTORS` that `tools/list` and
  `resources/list` use, so the two cannot drift. `packages/app` cannot import the server module, so the
  handler passes the catalog to `IntegrationsService` through a port.
- `namespace`, `namespaceSource` and `exposureIssues` come from the SAME resolver walk the catalog
  does (`McpDispatcher.catalog()`): `resolveMcpNamespace` gives `config` → `plugin-manifest` → `none`
  precedence, and `resolveProjectWorkflowTools`'s issue list — previously discarded inside the
  dispatcher — is carried through with `tool`, `file`, `reason` and `remedy` (1438). The workflow
  namespace is a tool-name prefix, not the gateway's routing prefix (`gateway.namespace`); the two are
  reported separately and never conflated.
- `tokenPresent` comes from the server's existing `bearerEnv` + `requiredToken` pair (ADR-120 gateway
  underneath). The service receives only the boolean.
- Every caller-visible URL the status builds (`mcp.url`, `a2a.url`, `cardUrl`, `gateway.rootMcpUrl`)
  uses this precedence: `x-forwarded-host` + `x-forwarded-prefix` when both are present (scheme from
  `x-forwarded-proto`'s first value, `https` only when it reads `https`; absent ⇒ `http`) → the
  registered local project's canonical `localGatewayBase` from `resolveProjectGatewayUrl` for a
  direct-root legacy request → the request's own origin only for an unregistered/remote context.
  It is the rule `cardOrigin()` already applies to the A2A card.
- `a2a.members` carries both directions in one list (K44 1451); the service derives `direction`
  from the declaration. `inbound` rows are only receive-capable, enabled members: a member declared
  by `a2a`/`project` is an `outbound` peer, and `enabled: false` is omitted because the listener
  already answers it `404`. The A2A tab renders `cardUrl` as a link only while `a2a.enabled`.
- Gateway detection uses the forwarded prefix headers that `cardOrigin()` already reads. The
  counters come from the gateway's `/api/health` over loopback on `SPUR_GATEWAY_PORT` (default
  `3000`). If that read fails, the response carries `counters: null` plus a `diagnostic` string;
  the procedure itself still succeeds.
- **Port precedence (1449 R1).** The loopback port the counters are read from resolves in strict
  order: an explicit `SPUR_GATEWAY_PORT` → a port the operator actually configured
  (`ServerBootConfig.gateway.explicit`, because the schema defaults `server.gateway.port` to `3000`
  and a default cannot be told from a choice) → the port in a **loopback** `x-forwarded-host`
  (`localhost:3070`, `127.0.0.1:3070`, `[::1]:3070`) → `3000`. A non-loopback forwarded host never
  contributes: a tunnel's `:443` says nothing about the local listener.
- **Config diagnostics (1449 R1).** A project config that fails to load is not silent: the error
  message is logged at startup and carried on `ServerBootConfig.configDiagnostic`, which the handler
  projects onto `integrations.status.configDiagnostic` (the Summary renders it as a `Diagnostic`).
  A failure about the fleet declaration itself stays fatal (0858 R4); every other config error
  degrades to an env-only boot that names itself.
- **`allowUnauthenticated` is a separate wire signal (1449 R3).** `tokenPresent` now reports whether
  the named variable actually holds a value, and `allowUnauthenticated` reports the policy, so the
  Board can tell "token set" from "no token needed". `surfaceState()` reads both: either one makes
  the surface `on` rather than `on · token unset`.

### 2.1 Activity

There is no new table and no new endpoint for aggregates. The Summary numbers (24h calls, error
rate, auth denials, per-member A2A counts) come from I61 `protocolUsageSummary(db, {since})`
(`packages/domain/src/analytics/protocol-usage.ts`), exposed as the `integrations.usage { since }`
procedure. Recent rows come from the existing `/api/events/history` with `prefix=mcp`, `a2a`
and `auth` (no trailing dot; `SYSTEM_EVENT_PREFIXES` in `packages/app/src/services/event-names.ts`).

### 2.2 Agent readiness (1449 R4)

`integrations.agentReadiness` (`GET /api/integrations/agent-readiness`) is a separate read-only
procedure, deliberately not folded into `status`: a Worker or an older server answers it `404`/`503`,
and `useIntegrations` degrades that to `readiness: null` instead of failing the module.

`probeAgentMcpReadiness(deps)` in `packages/app` combines three passive signals — an installed
binary (`resolveBinary`, i.e. `Bun.which`), the agent's OWN native config file, and `tools/call`
traffic already attributed to it by `X-Spur-Actor`. It writes nothing, spawns nothing and returns no
token: the states are `active` (valid entry + traffic), `configured` (valid entry, no traffic),
`misconfigured` (an HTTP entry on a pre-2026-07-28 client, Codex without `env_vars`, a target surface
switched off, or a wrong port/URL), `not-configured` (installed, no `spur` entry) and `not-installed`.
Each entry carries `detail` (what was observed) and `remedy` (the next action, or `null` when nothing
needs fixing); `McpTab` renders them as pins.

The native formats and paths are the ones `scripts/commands/mcp-agent-interop.ts` verified against
the installed binaries, so a `configured` state is a shape the agent accepts. dsh (task 1457) is the
one exception: its entry shape comes from the `@deepseek-ai/dsh-mcp-client` README at 0.2.2-rc.1 —
a `cordis.patch.yml` array entry matched on `config.serverName: spur` — so an unrecognised future
patch shape degrades to `not-configured` (path named) rather than a false `configured`.

## 3. Board module

`apps/web/src/modules/integrations/` follows DESIGN.md "Product UI — Module Shell" and the A81
module-kit (`components/module-kit/`): `ModuleShell` > `ModuleHeader` (ModuleIcon `plug`, title,
status chip, `TimeRangePresets` for the usage window) > `ModuleTabs` from an append-only `tabs.ts`.
It uses semantic tokens only. The `WebModule` `icon` field follows the current convention; the
emoji-vs-ADR-133 cleanup belongs to the Board maturity sweep (A83).

Beside the status chip the header names the served build — `server v<version> · up <uptime>`, or
`server identity unreadable` — from `GET /api/health` (`formatUptime` truncates to the two largest
units). That read is tolerant and runs on its own effect pass: a stale server behind a rebuilt
`dist/web` is exactly the case that must still name itself instead of failing the module, so a
failed identity read leaves the rest of the status visible (1437 R6).

All three tabs share one top-toolbar pattern (`leading` title/summary on the left, tab filters beside the icon-triggered detail panel button on the right) and render tables with the scroll container, sticky header, clickable column-header sorting, and compact typography from Projects › Database (right-aligning numeric columns and splitting `P50(ms)`/`P95(ms)` without `'ms'` suffixes).
The panel traps focus, closes with Escape or the close controls, and restores focus to its trigger.
Summary keeps surface health visible and puts usage and gateway counters in **Summary details**.
MCP keeps the catalog and actionable exposure findings visible, and puts setup
snippets, readiness, commands, resource templates and the remaining usage diagnostics in **MCP details**. A2A keeps
the filters inline with the **A2A configuration** button above the cooperation sequence and listener warning, and puts member information and sortable intake/task tables in **A2A configuration**.

| Tab | Content | Data |
| --- | --- | --- |
| Summary | Toolbar with `Surfaces` heading + active-surface count badge on the left and a case-insensitive surface filter beside the **Summary details** icon button on the right; sortable table with one row per surface — `MCP · project endpoint`, `MCP · gateway root`, `A2A · received`, `A2A · sent` (one config per protocol drives each pair; the rows split runtime endpoints and traffic direction): state chip (`off` / `on` / `on · token unset` as error), endpoint URL, auth env name and whether it is set, right-aligned 24h calls, error rate, last call, and auth denials. Plus the window's six sortable usage slices in **Summary details** — tool latency (right-aligned unitless `P50(ms)`/`P95(ms)` with unmeasured calls counted and a null percentile as `—`), resource reads, actor attribution, A2A intake, auth refusals by surface and reason, and repeated `(tool, errorCode)` failures with their first→last range — each with its own empty state. Plus a gateway counters strip when served | status + usage |
| MCP | Toolbar with `Tools` heading + total-calls badge + namespace line (`namespace <ns> · from <config\|plugin-manifest\|none>`) on the left and a case-insensitive name filter beside the **MCP details** icon button on the right (leaving exposure findings visible), tool table with clickable column-header sorting on every column (matching Projects › Database) — origin badge, read/write badge, the window's right-aligned calls / failures / unitless `P50(ms)` and `P95(ms)` / last call joined from `usage.tools` by name (an uncalled but advertised tool reads `0 / 0 / — / — / —`), and a schema drawer — exposure findings with their remedies, and inside **MCP details**: sortable unadvertised tool usage (`P50(ms)`/`P95(ms)`) and recent calls tables, resource reads and repeated failures, `spur://` resource list, a **per-agent Client config TabView** (1449 R3 — ten `ModuleTabs` agents in their own native format: Codex/Grok TOML, omp and dsh YAML (dsh needs its own profile-patch entry shape), the JSON trees for Claude Code, pi, Gemini, OpenCode, OpenClaw and a generic HTTP client; a transport selector for the gateway stdio bridge, the project stdio bridge and direct HTTP with the 2026-07-28 floor; the endpoint always resolved from the status or the Board's own origin; and inline auth guidance that names the variable, never a stored value), the project command `spur mcp --url <endpoint>`, the gateway command `spur mcp --gateway` only when the gateway's own MCP entry is on, a JSON-RPC `server/discover` probe expanding the auth variable name only, and the **readiness pins** from §2.2 | status + usage + events + readiness |
| A2A | Top toolbar pairing the sequence filters (agent, direction, kind, status, thread) on the left with the **A2A configuration** icon button on the right. A **cooperation sequence** is the primary content (A821, §3.1): one lifeline per participating inbox address, one arrow per message in `(createdAt, id)` order, replies indented under their thread, self-messages as loops, and lifelines past eight collapsed into an expandable `+N` column — a CSS grid with no chart dependency. Filters (plus the header's window) are pushed into `inbox.timeline` and mirrored to the URL under `a2a.`-prefixed keys; detail lives in the shared `PinnableTooltip`. The **A2A configuration** panel holds the **Members** list, with each row labelled `inbound` or `outbound`. Inbound rows: card URL, write-fenced badge with an on-demand **card inspector** (public JSON fetched under the current Board mount, with inline retry, while the listener is on) and the copyable `a2a card get -o json` / `a2a send -o json --request-payload …` examples, which name the card and the `--credential-helper` option but never a token; sortable per-member intake (`Received`/`Replayed`/`Conflict`/`Cancelled` right-aligned) and this surface's own auth refusals; sortable A2A tasks (sender `a2a`) with run state → Projects › Inbox and, for a UUID run, the **exact run** in Observability › Trace; outbound/cross-project rows with their declared credential state (`authEnv` name + set/unset) and one receipt list each, where every receipt shows the `remoteTaskId` / `remoteContextId` / `remoteBranch` ITS OWN run persisted (a ref it never wrote stays absent); event rows → Observability › System Events. An enabled listener with no inbound member renders a warning above the sequence, because nothing can reach the project. | status + usage + inbox + events |

States: a loading skeleton; an `EmptyState` when every surface is off, with the config keys that
enable each one; a `Diagnostic` with retry when `integrations.status` fails. Two inline warnings are
additive to those states: the config diagnostic from §2 when the startup load failed, and — on both
Summary and MCP — the gateway-on/project-off warning, because the gateway forwards `tools/call` to
each project's loopback `/mcp` and looks configured while every call fails.

**Remote refs are per receipt, credentials are per member (1440 R2).** `coordination_runs` holds one
row per dispatched run, so several receipts for one member can name different remote tasks. The inbox
request projection therefore carries `remoteTaskId`, `remoteContextId` and `remoteBranch` on the row
(`inboxRequestSchema`, optional; a malformed or absent artifact reads as absent) rather than on the
member. Credential state is the opposite: it belongs to the member declaration, so the server reads
`authEnv` presence and the service projects only `envName` + `tokenPresent` into
the outbound row's `auth` — a member that declares no credential omits the field, and the value never crosses
the port.

**The exact-run deep link (1440 R3).** A receipt's Run link is
`/board/observability?tab=trace&runId=<uuid>`. Only a UUID qualifies, so a receipt with a non-run id
renders plain text instead of a dead link. `TraceTab` gives the `runId` intent precedence over the
WBS/list filters and reads `GET /api/observability/agent-trace/:runId` — a read-only projection of
`AgentTraceService.trace` that keeps root id, node id, kind, status and parent id, and drops log
paths, session ids and contents. A non-UUID is a 400 and a run the project never stored is a 404; a
missing `parentRunId` stays absent rather than being invented.

**Protocol prefixes carry named colors (1439 R2).** `mcp`, `a2a` and `auth` map to the theme's
info / success / error tokens in both Observability views — `var(--color-spur-*)` for the Summary
chart and `text-spur-*` for the System Events label — so one prefix reads in one color in both
places and follows light/dark without a second palette. Every other prefix keeps its existing value
and an uncatalogued prefix keeps its fallback (hashed palette entry in Summary, muted text in System
Events); the text label is always rendered, so color is never the only signal.

### 3.1 A2A cooperation sequence (A821, current)

The A2A tab leads with a **sequence view**: one lifeline per inbox address that took part in the
window, and one arrow per `inbox_messages` row from `fromId` to `toId` in `(createdAt, id)` order.
A reply is indented under its `threadId`, and its `inReplyTo` parent is named in the tooltip. All
participants come from inbox rows, so nothing new is persisted:

- local fleet members are plain addresses;
- inbound A2A callers are the `a2a` sender of the `a2a:` request-key family;
- outbound peers are the recipient address of a local member's request.

The remote side's own dialog is **stitched into the arrow that called it** (A822, task 1469). An
outbound receipt whose coordination run persisted a `remoteContextId` gains a "Remote dialog"
disclosure inside its arrow tooltip — a button (`aria-expanded`), never an automatic read: opening
the tooltip fetches nothing, opening the disclosure calls `integrations.remoteDialog` once and caches
the answer per message, and reopening reads the cache. The disclosure is absent when the receipt has
no remote context id, because then there is no remote thread to ask for.

The disclosure renders exactly the three states the read returns (`docs/04_DESIGN.md` owns the
procedure):

| Read result | Render |
| --- | --- |
| `remote` | The peer's messages oldest first (sender, time, status mark, body), under `a2a-remote-dialog`. |
| `outside-gateway` | The frozen marker "Remote peer outside this gateway — dialog not available", under `a2a-remote-marker`, with no Retry — the peer is not behind this gateway, so retrying cannot help. |
| `unavailable` | The read's reason under `a2a-remote-marker` plus an inline Retry that issues one more call. |

A failed remote read never touches the local sequence: the grid, the lifelines and the local arrow
detail keep rendering, and the remote panel stays inside the tooltip. Remote messages are *not*
merged into the main grid as lifelines — the grid stays a truthful picture of local cooperation.

**Read (additive).** `inbox.timeline` sits beside `inbox.list`, which is unchanged. It is a
project-scoped, side-effect-free read with these inputs:

- optional `members[]`, `direction` (`in|out|both` relative to `members`), `kind`, `status`,
  `threadId`, `since` and `until`;
- `limit` (at most 500) and the same opaque `{createdAt, id}` keyset cursor `list` uses, ordered
  oldest-first.

Each row is the existing message projection: id, from, to, kind, status, thread, reply, request
key, run and timestamps. The body is truncated to an excerpt, and the full body stays in
`inbox.thread`. Filters are pushed into the DAO query and never applied in the client. The default
window is the module header's `TimeRangePresets` window.

**Rendering.** The view is a CSS grid with no chart dependency:

- **Columns.** Each column is a lifeline. Columns past eight collapse into a `+N` column that can be
  expanded.
- **Rows.** Each row is one message. The arrow spans the sender and receiver columns, and a
  self-message is drawn as a loop.
- **Status.** Status is shown as an icon plus text on the arrow label. Color only supplements it,
  following DESIGN.md.
- **Narrow screens.** At 639 px or less the grid becomes a stacked list of
  `sender → receiver · kind · status · time` rows, with the filter row and the tooltips intact.
- **Filters.** Filters are serialized to the URL query under `a2a.`-prefixed keys
  (`?tab=a2a&a2a.members=…&a2a.kind=…`) so a view can be shared and restored, and an unknown key is
  dropped on read. The prefix is what keeps another tab's query params intact through a write.
- **Live updates.** `message.*` frames refetch the newest page through the oldest loaded row, the
  same refresh rule Projects › Inbox uses.

**Tooltips.** The tooltip is a shared `PinnableTooltip` (module-kit), extracted from the System
Events event-name tooltip without changing that tooltip's behavior. It has these properties:

- hover and keyboard focus open the same content;
- clicking pins it so its text can be selected and copied;
- Escape or a click outside closes it;
- opening one pinned tooltip releases the previous one;
- the content is reachable without hover, so it works by keyboard and touch.

The tooltip content depends on what it is attached to:

- **Inbound lifeline header.** An Agent Card summary: name, description, skills, endpoint and auth
  scheme. The card is fetched on first open through the existing card route. The pinned state adds
  the raw card JSON. A card that fails to load shows a `Diagnostic`.
- **Outbound peer header.** The target, plus `authEnv` name and set/unset. The token value never
  crosses the port.
- **Arrow.** The body excerpt, kind, status timeline (queued → claimed → delivered → read, with
  attempts and error), request key, the exact-run Trace link (UUID only, 1440 R3), and the
  remote task, context and branch refs when that receipt persisted them (1440 R2).

**Configuration panel.** The icon opens member details, card inspection, CLI examples, intake
counts, auth refusals, tasks, receipts and event rows. The no-inbound-member warning stays above
the sequence so an operator can see when the listener cannot receive work. When the window has no traffic, the empty state names
`spur agent run --agent <member> "<prompt>"` as the first step.

The boundary with Projects › Inbox: Inbox is where you act (compose, reply, mark read) on one
member's mail. The A2A sequence is where you observe cooperation across members, so it is
read-only.

**Message focus and operation label (E722 1690).** `a2a.messageId` is a focus parameter carried by the
query codec (`decodeA2aFilters`/`encodeA2aFilters`) and never sent to `a2aTimelineInput`. Changing any
filter removes it (the filter writer rewrites all `a2a.*` keys). When it is set and the message is
listed, its arrow tooltip opens pinned on mount (`PinnableTooltip.defaultPinned`: scroll into view,
focus, pin). When it is not listed, `inbox.requests({messageId})` is read directly: an empty answer
is `missing` and shows "message not found"; a failed request shows an error. `?tab=` on the module
route selects the named tab when known (the message link lands on `tab=a2a`). A receipt's `op`
(`{name, target}` from the row's stored op, no payload) labels the existing `traceLink`, and the
Trace tree links a step's message through `messageLink` (thread, own-time `a2a.since`, `messageId`).

## 4. Verification

Two legs. The protocol leg is `scripts/commands/integrations-e2e.ts`, alongside the existing
`a2a-*-e2e.ts` scripts. It boots `spur self serve` with MCP and A2A enabled and one cold member whose
agent is a sleeping stub binary. It checks a bad-argument tools/call (F1), annotations (F2), the
namespace provenance and refused exposures against `tools/list` (1438 R1), an
unauthenticated card GET and message:send (F3, F4), send then cancel with `runStopped: true` (F6) and
no token in `integrations.status`. It writes `docs/reports/integrations-e2e-receipt.json` (stable name,
overwritten each run, as `a2a-serve-e2e` does). The Board leg is the heavy test
`apps/web/tests/modules/integrations-browser.heavy.test.ts`, which renders `/board/integrations`, opens
the MCP tab to assert the namespace line, the refused exposure and the project command (1438 R2).
The test writes a combined receipt and both Summary screenshots under `.spur/run/integrations-proof/`.
To refresh the tracked copies, run these commands from `apps/web`:

```sh
bun test tests/modules/integrations-browser.heavy.test.ts &&
  cp ../../.spur/run/integrations-proof/integrations-e2e-* ../../docs/reports/
```

## 5. Out of scope

Per-client identity, a new activity table, live SSE counters and gateway persistence (ADR-151).
Edge ACL for public cards (Cloudflare Zero Trust). Moving the other module shells to the kit
(Board maturity sweep, A83).
