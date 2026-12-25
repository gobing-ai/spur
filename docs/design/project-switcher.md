---
kind: design
title: "Project switcher — system design (feature K1)"
created_at: 2026-07-29
updated_at: 2026-12-11
related: [K1, K46]
tags: [system, K1, web, server]
doc: design/project-switcher
owns: SURFACE + mechanism for multi-project Spur Board switching and the project fleet
authority: derived (ADR wins on conflict)
---

# Project switcher — system design (feature K1)

## 1. Problem

Operators run `spur self serve --port N` per project root, memorize ports, and open separate browser tabs.
There is no shared registry of known Spur projects and no board affordance to switch or auto-start
another project.

## 2. Decision

**Adopt the in-process hub registry** (Approach 1 from
`docs/plans/2026-07-29-project-switcher-brainstorm.md`):

| Choice | Decision | Why |
| --- | --- | --- |
| Registry location | `~/.config/spur/projects.json` | User-global, survives per-project cwd; stable contract for future launchd |
| Hub model | Every `spur self serve` registers itself; any instance can list/start peers | No new daemon in this stage |
| Port semantics | `port == 0` ⇒ stopped; `port > 0` ⇒ claimed listen port; the optional `preferredPort` is the operator's pin, not runtime state | Matches operator mental model in the idea brief; the pin survives a stop (ADR-037 amendment, K47) |
| Switch UX | Top-left project name → popup menu with running/stopped icons | Reuses existing identity surface (`LeftSidebar` + `/api/project`) |
| Auto-start | Selecting a stopped project starts `spur self serve` for that path | Required by feature AC R2 / R9 |
| Launchd | Out of scope; registry + start/stop APIs stay daemon-agnostic | Future swap of hub for launchd agent without web redesign — **superseded by ADR-151**: `spur self install --daemon` keeps the one-port [project gateway](project-gateway.md) alive as a user LaunchAgent (the `spur self daemon install` spelling was removed, task 1387) |

**Rejected (this stage):** standalone daemon (Approach 2 — overbuilt); client-only localStorage
(Approach 3 — no auto-start / no lifecycle).

## 3. Data contract

```typescript
// ~/.config/spur/projects.json
interface ProjectsFile {
    schema_version: 1;
    projects: ProjectEntry[];
}

interface ProjectEntry {
    name: string; // display name
    path: string; // absolute or ~-expandable project root
    port: number; // 0 = stopped; >0 = listening port last claimed
}
```

**Lifecycle rules**

1. **Start** — if matching entry has `port === 0` (or is missing), allocate a free port, write it,
   then listen. Prefer explicit `--port` when provided; still register that port.
1a. **Adopt a forgotten owner** — before spawning, `startRegisteredProject` reads the project's
   `.spur/server-owner.lock` claim: when a live pid holds it AND that pid serves a health-verified
   port, the start adopts the running serve (`alreadyRunning`) and heals the entry to the real
   port instead of spawning a duplicate the owner claim must refuse. This repairs the divergence
   a rule-3 probe miss creates under load (port rewritten to 0 while the serve keeps listening;
   observed 2026-10-05 on ts-libs / knowledge-kit). A live owner that listens nowhere (hung
   mid-boot) is not adopted — the spawn proceeds and the daemon's own claim handoff arbitrates.
   Spawned daemons log to `<project>/.spur/run/serve-spawn.log` (POSIX), and a failed start
   reports the fresh log tail so a boot refusal names its own cause.
2. **Stop (any exit path)** — set the entry’s `port` to `0` (SIGINT, SIGTERM, intentional stop,
   process death cleanup on next discovery when the claimed port is not live).
3. **Stale reclaim** — when listing, if `port > 0` but nothing answers health on that port, treat as
   stopped and rewrite `port: 0`.
4. **Concurrency** — advisory lock around read-modify-write of `projects.json` (mkdir-lock with a
   unique owner marker inside `~/.config/spur/projects.json.lock`; retry contention waits up to
   2.5s with no timeout takeover, release unlinks only its own marker before non-recursive
   directory removal, and unknown or abandoned claims are retained until manual cleanup).

Path matching: expand `~`, resolve realpath when the directory exists; identity key is normalized
absolute path (name is display-only, unique by convention).

### 3.2 Registry freshness, process reclamation, and worktree teardown (feature K3)

When isolated worktrees are created for `--worktree` runs, execution-batch WT-2 (create mode) and
the `branch-workflow` worktree steps register the path with `spur projects add`; `spur self serve` also
upserts its project root at startup. Nothing registers a bare `git worktree add` on its own. When the worktree is merged or deleted, the
entry becomes stale and any lingering serve process becomes an orphaned background daemon.

**The `refreshProjects` operation** (`ProjectRegistry.refreshProjects`):
1. **Directory existence check**: check `existsSync(normalizeProjectPath(entry.path))`. If the path exists, pass.
2. **Ownership-verified process termination for missing paths** (1156): if the directory does not exist and `entry.port > 0`, route the listener through the shared `stopRegisteredProject` helper (`packages/app/src/services/project-stop.ts`):
   - Probe if the port is currently live via `isPortLive(entry.port)`; an absent listener needs no signal.
   - Resolve the listening PID (`lsof -t -iTCP:<port> -sTCP:LISTEN` or `fuser`), rejecting `process.pid`, `process.ppid`, and PIDs <= 1.
   - Require the local HTTP identity over one loopback host (127.0.0.1, falling back to ::1, never mixing hosts): `GET /api/health` must report `service: 'spur'` and `GET /api/project` must report the exact normalized registry path; malformed/absent/mismatched identity or a network failure fails closed.
   - Rediscover the listener PID unchanged immediately before each signal; a changed PID is a replacement and is never signaled.
   - Send `SIGTERM`, wait for a bounded duration (up to 2s), and escalate to `SIGKILL` only when ownership fully revalidates with the same PID. A `terminated` record is reported only after the original listener is observed gone — a foreign or unverified listener survives unsignaled while the deleted registration is still purged.
   - This is local ownership verification, not authentication against a malicious local server; a portable PID-reuse race remains between the final check and the signal.
3. **Atomic registry purge**: remove the missing project entry from `projects.json` under `withLock`.

**Invocation seams**:
- **Automatic self-healing**: `ProjectRegistry.list()` calls `refreshProjects()` before returning project entries, so every `projects list` call or switcher UI load purges stale entries. It passes `sweepLedger: false`: a read never signals a supervised process (§15).
- **Explicit CLI command**: `spur projects clean` (and alias `spur projects refresh`) executes `refreshProjects` and prints purged entries and terminated process IDs.
- **Worktree lifecycle integration**: `plugins/sp/skills/spur-dev/references/execution-batch.md` WT-4 (create mode worktree teardown) and `branch-workflow` worktree removal steps invoke `spur projects remove <worktree-path>` or `spur projects clean` to ensure immediate cleanup upon merge or deletion.

### 3.1 Project fleet declaration — `agent.fleet` in `<projectPath>/.spur/config.yaml` (0858)

The **project** is the composition unit (ADR-116). Its agent roster is a fleet declared in the
project's own config, schema owned by `packages/config/src/index.ts` (`AgentFleetSchema`). The
carrier moved from `<projectPath>/.spur/fleet.json` (0835) to the project-layer `agent.fleet`
section in 0858; the retired file now fails the load, naming `agent.fleet` as the replacement.

```typescript
interface AgentFleet {
    enabled: boolean; // default false — the single fleet switch (serve resolves/autostarts only when true)
    strategy: 'rest' | 'gtd'; // default rest; FLEET_STRATEGIES owns the tuple, the app derives StrategyName from it
    members: FleetMember[]; // default []
    /** memberLocalId of the planner-role member carrying purpose: 'orchestrator'; absent = none declared. */
    orchestrator?: string;
}

interface FleetMember {
    id?: string; // explicit stable id — wins outright in the memberLocalId allocator (0835 R3)
    role?: string; // closed Layer-1 role vocabulary, shared with team members
    executor?: string; // agent.executors name
    purpose?: string;
    enabled?: boolean; // default true; false keeps the derived `<role>-<n>` index but excludes it from the roster
}
```

Invariants: the section is **project layer only** (a global-layer `agent.fleet` fails the load); a
member declares `role` or `executor` (at least one); the declaration is **desired state
only** — no process or liveness fields, which are read from the occupant and supervisor surfaces;
`enabled: false` preserves the member's derived id index so later members never silently reallocate.
A declaration with no enabled members is valid and resolves to a fleet whose `missing` names the fix.

**Resolution.** `FleetService` (`packages/app/src/services/fleet-service.ts`) owns the lifecycle:
`load(projectPath)` reads the project's merged `agent.fleet` section, `resolve(projectPath)` produces
the
resolved fleet plus `capacity.missing` (`no-declaration` | `fleet-disabled` | `no-enabled-members`),
`resolveOrchestrator(projectPath)` returns the bound
orchestrator (absent ⇒ `missing`, never inferred by search), `specs(projectPath)`
derives the enabled members' specs (G72 R2: nothing is written to `.spur/agents/`), and
`assertLaunchGroundTruth(projectPath)` is the serve-start gate. Delivery and capacity receipts are
[§7 fleet ownership and dispatch boundaries](#fleet-ownership-and-dispatch-boundaries-g62).

**Board surface.** The Projects module (`apps/web/src/modules/projects/`) renders the fleet as the
Agents tab's declared-vs-observed roster, with Conversation and Processes as its sibling tabs (the
three-tab contract); the roster reads `/api/project/fleet` rather than the retired
`GET /api/team/teams` roster shape.

## 4. Module boundaries

```
packages/config     Zod schema for ProjectsFile + default path helper
packages/app        ProjectRegistry service (list/get/upsert/setPort/allocatePort/withLock)
apps/cli            spur self serve lifecycle hooks; spur projects {add,remove,list,start,stop}
apps/server         GET /api/projects; POST /api/projects/start; optional POST .../stop
apps/web            ProjectSwitcher + LeftSidebar integration
```

**Ownership**

| Concern | Owner |
| --- | --- |
| Schema + path defaults | `packages/config` |
| File I/O, lock, port allocate, stale heal | `ProjectRegistry` in `packages/app` |
| Process spawn for start | CLI `projects start` + server start handler (shared helper in app) |
| HTTP transport DTOs | inline JSON in server module (or contracts only if reused by web typed client) |
| UI | `apps/web` only |

Apps stay thin transports (ADR-021). No domain DAO/SQLite for the registry — file is SSOT.

## 5. Serve integration

Extend `startServer` / `registerServeCommand` (no new server process type):

1. Resolve project root (`--cwd` / context cwd) and display name (basename or optional override).
2. `ProjectRegistry.registerOrUpdate({ path, name, port })` after bind port is known.
3. On graceful shutdown path already used by serve: always `setPort(path, 0)`.
4. Best-effort: `process.on('beforeExit' / 'exit')` + signal handlers already draining serve —
   add registry deregister in the same teardown so intentional and crash-adjacent exits clear the port.
5. SIGKILL: cannot run handlers; next `list`/`/api/projects` stale-heal clears the port.

Before server database/runtime boot, `acquireProjectServerOwner` acquires an atomic directory claim at `<canonical-project>/.spur/server-owner.lock` with a unique PID/token marker. Concurrent startup refuses an existing live owner; no TTL can steal a live runtime. The acquirer polls that claim for up to 5 s (configurable) and takes over once the owner releases it or dies, so a restart issued inside the owner's shutdown drain — it holds the claim until `closeDb` returns — starts instead of refusing on a pid that is already exiting; an owner that keeps its claim past that window still refuses. A dead-PID claim is recovered only by successfully removing that exact owner marker before removing its directory; incomplete or malformed claims fail closed. Release follows `appRt.stop` and the separately owned context’s `closeDb`, including startup-error plugin cleanup. `closeDb` blocks new opens and awaits any pending first-touch open before closing it. CLI `serve` / `self serve` bypasses the outer CLI database adapter. Then `assertProjectServerAvailable` reads the same-path **local** registry entry without healing or mutating other projects. A same-path remote-host entry is not a local duplicate and is never probed on loopback. A live local registered port causes startup refusal; stale or stopped entries permit startup. This applies to direct CLI, standalone and desktop server launches, so a desktop child cannot overwrite an existing live project server registration.

When `agent.fleet.enabled` is `true` in the project config, startup derives its enabled members'
specs after the quota-update drain and hands them to the supervisor before autostart or HTTP
admission (G72 R2); an absent or disabled fleet
starts nothing and logs the state once. CLI and server share `resolveAgentRoles`, including configured
role overrides and stage-floor validation. Invalid declarations, retired sources and ground-truth
mismatches stop startup.
Registration preserves an existing project name because fleet mailbox IDs use that name as their prefix.

**Port assignment**

- A live registered project port is reused by `projects start`; direct server and desktop startup refuse a second owner, even when an explicit `--port` differs. A live serve owned by this path is adopted rather than killed, so it outranks the pin.
- When no live project server exists, an explicit CLI `--port` is honored, then the entry's pinned
  `preferredPort`, then the band. Both explicit forms are **strict**: the port is free-checked
  before the spawn, and a held port fails naming it (runtime `port` stays `0`) instead of falling
  back, because the readiness poll would otherwise read a foreign listener as this project coming up.
- Else allocate lowest free port in a configurable band (default **3000–3999**), verifying OS bind
  readiness before commit to registry. Every entry's `preferredPort` is treated as claimed, even
  while that entry is stopped. Contract: [project gateway](project-gateway.md) §11.

## 6. CLI surface (`spur projects`)

| Verb | Behavior |
| --- | --- |
| `add <path> [--name] [--host] [--prefix] [--port]` | Upsert entry by path **+ host**, preserving a port and pin already recorded for that entry (re-adding must not wipe a live port); require a valid local Spur project root for local hosts. `--port <n>` sets the `preferredPort` pin (`0` clears it) and refuses out-of-range, gateway-port, duplicate-pin and remote-host values without writing |
| `remove <name\|path> [--host]` | Drop entry (does not kill a running process — warn if port > 0); `--host` scopes the removal to one host's entry, since one path can be registered for a remote host and for `localhost` |
| `list [--json] [--fleet]` | Table / JSON of name, path, port, `preferredPort`, running; `--fleet` (0835/0836/0858) also resolves each project's `agent.fleet` declaration, orchestrator binding and capacity under the same verb |
| `start [name\|path] [--port] [--all]` | Spawn `spur self serve` in project path (detached child); wait until health OK; update registry. `--all` starts every local entry sequentially and reports one row per entry (`started`/`alreadyRunning`/`failed`; remote entries `skipped`, never probed), continuing past failures and exiting 1 iff any row failed |
| `stop [name\|path] [--all]` | Ownership-verified stop (1156): SIGTERM the registered port's listener only after it proves `service:spur` and the exact project path over loopback HTTP with a stable PID; refuse (exit 1, port preserved, never `Stopped`) for foreign/unverified listeners and for remote-host entries (another machine's serve — this CLI cannot verify or signal it); an absent listener is an idempotent success that sets port 0. `--all` runs that path over every local entry with the same refusal semantics, reporting one row per entry (`stopped`/`failed`/`skipped`) and exiting 1 iff any row failed; a remote entry is never probed or signaled |
| `signals [--window-days <n>] [--min-projects <n>] [--json]` | Read-only failure-signature aggregation over the **local** registry entries (window default 30 days, `min-projects` default 2): prints `signals[]`, `skippedProjects[]`, `sourceWarnings[]` and per-project context, and flags `crossProject` only at ≥2 distinct projects. Skips a missing/locked/unmigrated/remote project with a reason and still exits 0 (nonzero only for an unreadable registry); opens no network, writes nothing. Contract: [RSI cross-project compounding](rsi-cross-project-compounding-and-gepa.md) §1 |

**Host is part of an entry's identity.** `upsert`, `setPort`, and `remove` all key on path **+ host**,
so one path registered for a remote host and for `localhost` stays two independent entries. A
path-only write let a local `spur self serve` shutdown deregister (`setPort(path, 0)`) clear the live
remote entry sharing that path, and `projects stop <remote-name>` reported `Stopped` while zeroing a
port whose serve kept listening (2026-10-22, `knowledge-kit` @ `192.168.87.27:3003`).

**Remote ports are hints, never healed.** `healStale` only clears a port it can disprove locally
(loopback); a probe of another machine cannot separate "serve is gone" from "host asleep", and
zeroing it destroys the only record of where that serve runs. Remote liveness is reported per
request by `list` / `/api/projects`, which probe the entry's own host.

`--json` on list/start/stop for machine use. Noun name **`projects`** (plural) matches multi-entry
resource; keep `spur self serve` as the low-level launcher.

**Gateway navigation (K4, ADR-151, amended by 1444).** Through the gateway every local project shares one browser origin, so the switcher navigates a local entry to `/<prefix>/board` on the current origin when `basePath() !== '/'`. A direct-root Board is a legacy entry point, not a reason to select another internal port: `GET /api/projects` then returns an absolute `http://localhost:<server.gateway.port>/<prefix>/board` URL. Local stopped entries use the same canonical URL and start through the gateway; remote entries always go to `http://<host>:<port>/board`. React keys and loading state use path + effective-host identity, and `current` is local-host scoped, so same-path local/remote rows stay independent. `POST /api/projects/start` accepts additive optional `host` and passes the exact selected entry to `startRegisteredProject`; its local `url` is canonical, not the internal start result. `spur projects list` uses the same identity regardless of gateway liveness and reports `{host, port, running}` separately; it never substitutes a per-port public URL.

**Future launchd:** `start`/`stop` become thin clients of a daemon; `ProjectRegistry` file contract
unchanged.

## 7. HTTP API

Existing: `GET /api/project` → `{ name, path }` (cwd basename + normalized worktree path; both null without a server project context — 0840 added `path`).

New:

```http
GET /api/projects
→ { "projects": [{ "name", "path", "port", "running": boolean, "current": boolean }] }

POST /api/projects/start
body: { "name"?: string, "path"?: string, "host"?: string }
→ { "name", "path", "port", "running": true, "url": string }

GET /api/project/fleet   (0840)
→ { "path": string|null, "enabled": boolean,
    "strategy": { "name": "rest"|"gtd", "version": number }|null,
    "orchestrator": { "state": "bound-online"|"bound-offline"|"missing"|"unresolvable", "instanceId"?, "holderId"?, "reason"? },
    "members": [{ "instanceId", "role"?, "executor", "model"?, "enabled", "writeCapable", "capabilityState",
                  "session"?: { "mode": "persistent"|"resume"|"one-shot", "id"? },
                  "lifecycle"?: { "state": "working"|"idle"|"blocked", "seq", "at" } }],
    "capacity": { "total", "enabled", "writeCapable", "missing": string[] } }
```

- `running` is live-checked (TCP or `GET /api/health` with short timeout), not only `port > 0`.
- `current` marks the board’s own local project; a same-path remote row is never current.
- Start is idempotent if already running (return existing port plus the canonical public URL).
- With `path` and `host`, start selects that registry identity even when another row shares the name.
- A local start response uses `/<prefix>/board` through the gateway and an absolute gateway URL from a direct upstream request.
- CF Worker: list may return empty / not configured; start returns 501 — registry is local-disk only.
- `/api/project/fleet` (0840) reads the served project's own migrated db and `agent.fleet`
  through `FleetService` + `StrategyRuntime`; every fact degrades to a named state
  (`missing`/`unresolvable`/`null`) instead of a 500. `enabled` is the declared switch (0858 R5),
  so a disabled fleet is named rather than rendered as an empty roster.
  Role-only members use the shared role resolver against fresh merged config, including configured
  role tiers and stage-floor validation, even when the caller supplies no role table.
- Wire contract (0840 review F1): `orchestrator` is a **claim projection** —
  `{ state, instanceId?, holderId?, reason? }`. `holderId` is intentionally included on
  `bound-online`; the raw `project_claims` row is never echoed. 0841-0843 freeze on this shape.
- An invalid or unreadable `agent.fleet` — including a leftover `.spur/fleet.json`, which fails the
  load naming the file (0858) — keeps FleetService's purpose-built detail (file +
  reason) in `capacity.missing` (0840 review F3) — never a placeholder, never a 500.

Optional later: `POST /api/projects/stop` (CLI covers stop for v1).

### Fleet ownership and dispatch boundaries (G62)

- `bound-online` requires an unexpired claim matching the declared orchestrator instance.
  A second process is refused even when it uses the same spec ID. Acquisition increments the
  generation; heartbeat and release require that exact generation. Released rows retain it.
- The managed orchestrator loop restores persisted strategy and reconciles prior deliveries
  before selection. Unconfigured projects default to `rest`; Board reads never reset strategy.
  `rest` leaves queued input unstarted and permits running work to finish and reconcile.
- The declared strategy is the source of truth at **serve start** (0859): when `agent.fleet` is
  present — enabled or not — `spur self serve` reconciles `agent.fleet.strategy` into the
  `project_strategy` row after config load and fleet resolution. The reconcile reads first and
  writes only on a real difference, so a restart with an unchanged declaration neither bumps
  `strategy_version` nor emits `strategy.changed`, and a project without the section is never
  written to. A reconcile failure fails the start rather than serving under an undeclared strategy.
- GTD selects `fleet:auto` tasks through the existing task checker and dependency gate, in
  priority/WBS order. Existing assignees constrain member selection; otherwise coder or
  role-unspecified members are eligible. Running instance generations consume capacity.
  Prior run receipts hold a still-todo task for explicit reconciliation rather than repeat it.
- Selected tasks execute through `AgentService.runTraced` and `/sp:dev-run`, preserving the task
  pipeline's verification and advancement gates. Spec-addressed fleet runs require the managed
  dispatch guard. Arbitrary queued messages cannot bypass task authorization.
- Write acquisition atomically checks the live owner and persisted GTD strategy version.
  The loop renews ownership and the running write lease every ten seconds against a thirty-second
  TTL. The slot is released after completion reconciliation. Proven read-only assignments take
  no write slot; unknown capability never grants read-only concurrency.
- The capacity receipt records both the write-lease generation and originating orchestrator
  generation. Result validation requires both to match their live owners. Missing receipt
  evidence fails closed; replaced owners produce a diagnostic without a task transition.
  Executor resolution is followed by another owner/strategy/lease check before each launch.
- Registration, roster derivation, supervision, and spec-addressed execution validate real process
  cwd, spec workspace, filesystem storage root, and (when opened) SQLite's backing file.
  Project path aliases are accepted; foreign storage roots and storage symlinks are rejected.
  Environment identity hints are not proof of project ownership.
- Wake sources are messages/replies, task creation/update, strategy/capacity changes, and invocation
  exits. CLI senders persist metadata-only events; managed invocations flush the existing ledger.
  `--poll` remains the backstop, idle holds are recorded on change, and undeclared projects retain
  legacy queue consumption. Idle wakes make no model call.
- A member whose highest-seq accepted lifecycle row is `blocked` (`spur agent report`, 1080) is
  unavailable: selection skips it with the `member-blocked` hold reason while its siblings stay
  eligible. The fleet snapshot carries `lifecycle`, which the Board renders as `needs human`.
- Guest occupants (1081, ADR-121 A2) live outside the declaration: role/executor resolution counts
  declared members only, a guest is refused as a stage target, and its `guest:<id>` write claim is
  held only by its own heartbeat (released by `spur agent leave` or the shared lease TTL).

### Request envelope (0841)

**Retired by G11 (R4).** The `SPUR-REQUEST/1` body envelope, the `board-operator`
mailbox and `apps/web/src/modules/projects/conversation.ts` are deleted. Board
requests are sent through the typed `inbox.send` procedure with no `from` (the
server defaults the sender to `operator`) and the operator's text travels
verbatim as the body; references no longer ride the body. The contract lives in
[inter-agent-control-plane.md §13](inter-agent-control-plane.md#13-inbox-message-plane-g11-adr-143).

### Agents roster two-fact card (0842)

The Agents tab renders the served project's fleet as cards that join two
independent facts, never collapsed into one indicator:

- DECLARED — the member from `GET /api/project/fleet` (`members`, the 0840
  wire of FleetService 0835): role, executor, `model` (the resolved executor
  profile's model, omitted when it declares none), `enabled`, `capabilityState`.
- OBSERVED — the process from the existing `GET /api/processes` read:
  `running` / `exited` / `not-started`, pid, startedAt, exitCode.

They disagree in both directions (declared-but-not-running; a live process
with no declared member) and the card shows both, joined by `instanceId`.
Issue labels are frozen and shared with the global input receipts (0844):

| Condition | Label | Next action |
| --- | --- | --- |
| `capabilityState === 'unavailable'` | executor unavailable | the executor cannot run here — check the executor's install/attestation |
| `capabilityState === 'unknown'` | capability unknown | no attestation exists; it grants nothing and is not a failure |
| not running, no capability issue | not running | start it |
| orchestrator + `bound-offline` | orchestrator offline | its claim is held but stale — see `project_claims` |

- Join: pure `buildRoster(snapshot, processes)` in
  `apps/web/src/modules/projects/roster.ts`. The orchestrator is marked only
  when the binding carries a matching `instanceId` (never guessed on
  `missing`/`unresolvable`); undeclared live processes are appended
  (`undeclared`); the operator address `operator` is never rendered.
- Placement: `FleetRoster` is the first section of Projects › Fleet (`ProcessesView`), above the
  process watch list; `A2aMembersSection` follows it. The fleet is project config, so Settings ›
  Agents only links here. Each card opens the member detail, including for a member that is not
  running. The roster and A2A sections render whatever state the watch list is in. When the
  process feed has never answered, the declared ids are listed without a running state; when no
  member is declared, the section says a fleet is optional and shows a starter `agent.fleet` block.
- Member detail: a pane (not a route, no focus trap) mounting the existing
  process/terminal (`MemberTerminal`), messages (the read-only typed
  `inbox.list` read), activity (`GET /api/events/history`), and the
  lifecycle verbs the owning-noun routes already expose (`POST /api/agents/:id/start|stop`,
  `POST /api/processes/:id/stdin`) — start, stop, stdin. Escape
  restores focus to the opener card.
- Member details read the fleet snapshot (`GET /api/project/fleet`, already in board context) for the
  selected member's `model` and the project's common working directory. A declared member whose
  resolved executor profile names no model reports `Executor default`; an undeclared live process
  reports `Unavailable`. Values are matched by instance id, so selecting another member cannot retain
  the previous member's details.
- Test attributes: `data-fleet-section`, `data-roster-entry`, `data-roster-declared`,
  `data-roster-observed`, `data-roster-issue`, `data-member-detail`,
  `data-g6="open-member"` (the prototype selector, reused by 0845).

### Processes tab (0852)

`ProjectTabId` is `conversation | agents | processes`. The 0843 Work tab, which
embedded `KanbanBoard` / `FeaturesShell` / `ProcessesView` as sections, was
removed on 2026-09-14: Tasks and Features are their own Board modules, so
Projects no longer duplicates them. `/board/projects/work` resolves to the
default tab through the `useProjectTab` unknown-segment rule. The Work-side task
reference capture (`addRef({kind:'task', wbs})`) left with it. The draft's ref
contract (`ConversationRef`, `addRef`/`removeRef`) was later retired with the
`SPUR-REQUEST/1` envelope (G11 1269): the draft is text-only, and a stored
legacy `refs` key is ignored on load.

- `ProcessesView` restores the retired 0262/0264/0267 watch list. It polls
  `GET /api/processes` for rows: supervised processes plus registry
  one-shots, deduplicated by covered agentId/pid. The rows sit behind the 0267
  filter bar (running-only, source, team/unassigned), with an empty state when
  nothing matches. The wire parse stays in `MemberTerminal.tsx`
  (`parseProcessList`/`parseExecutions`).
- Draft placement: `BoardLayout` provides `ConversationDraftContext` (0841),
  because `GlobalAgentBar` mounts outside the module.
- Test attributes: `data-g6="task-chip"` on the conversation's task reference
  chip; `data-processes-filter-*` / `data-processes-filters` on the filter bar.
- Owner: `apps/web/src/modules/projects/tabs.tsx`.

## 8. Web UI

**`ProjectSwitcher`** (new component):

- Trigger: expanded sidebar project title becomes a button (`aria-haspopup="listbox"`).
- Menu: list from `GET /api/projects`; each row shows `projectDisplayName(p)` (`name` for local, `name (host)` for remote) and either `current` (for the active local project) or `projectEndpointLabel(p)` (`/<prefix>` for local, `:<port>` for remote). All local and remote projects are always ready for switching without running/stopped dots, `"stopped"` badges, or browser remote liveness probes.
- Select non-current → navigate directly to `directBoardUrl(project)` (`/<prefix>/board` or canonical gateway URL for local projects, `http://<host>:<port>/board` for remote projects).
- Keyboard: Escape and click-outside close the menu.
- Collapsed sidebar: keep fold UX; switcher renders the deterministic project glyph with tooltip.

Hooks: keep `useProjectName()`; add `useProjectList()` with refresh on open.

## 9. Process spawn helper

Shared `startProjectServe({ path, port?, detached: true })` in `packages/app` or CLI helper:

- Resolve `spur` binary: `process.execPath` / argv0 when running bundled CLI; else `spur` on PATH.
- Spawn: `spur self serve --cwd <path> --port <n> --no-open` (no nested browser storms).
- Do not block the hub event loop beyond health poll budget; surface errors to API/CLI.

**Out of scope:** supervising children after hub exit (orphan serves keep running until stopped;
registry still reflects ports until stale-heal). Document that hub death does not kill children.

## 10. Testing strategy

| Layer | Tests |
| --- | --- |
| Registry | unit: allocate, lock, stale heal, ~ expansion, atomic write (temp dir) |
| Serve lifecycle | integration: start registers port; SIGTERM → port 0 |
| CLI projects | command tests with fake registry path via env override |
| API | health-module style request tests |
| Web | component tests for open/select/start loading (happy-dom) |

Env override for tests: `SPUR_PROJECTS_FILE` (or config key) → absolute path, never touch real
`~/.config/spur/projects.json` in unit tests.

## 11. Doc / surface sync

Same-commit with surface changes (constitution T3):

- `docs/04_DESIGN.md` — `spur projects` table + `/api/projects` shapes
- `docs/03_ARCHITECTURE.md` — short multi-project registry paragraph pointing here
- ADR — user-global project registry (see `docs/00_ADR.md` ADR-037)

## 12. Phased delivery (task batch)

| Phase | Deliverable | Unlocks AC |
| --- | --- | --- |
| A | Registry + schema + lock + tests | foundation |
| B | Serve register/deregister + auto port | R3, R4, R5, R14 |
| C | `spur projects` CLI | R6–R10, R8 |
| D | HTTP list + start | R11, R2 server half |
| E | Board switcher UI | R1, R2, R12 |

Launchd remains a future feature; no task in this batch.

## 13. Risks

| Risk | Mitigation |
| --- | --- |
| Concurrent registry writes | advisory lock + atomic rename |
| Port collision with non-Spur processes | bind probe before commit |
| Hub cannot start child (path/binary) | clear API/CLI error; leave port 0 |
| Cross-origin boards | full navigation, no shared cookies needed for local boards |
| `--strict` feature check orphans before tasks | known idea-pipeline friction; tasks restore traceability |

## 14. Open points (non-blocking)

- Persist `pid` in `ProjectEntry` for more reliable stop (optional enhancement).
- Port band config key in spur config vs hard-coded 3000–3999.
- Whether `projects add` auto-runs on first `spur self serve` without prior add (recommended: yes).

## 15. One process supervisor (feature K46, proposed)

Status: **proposed**. §9's "hub death does not kill children" is superseded only for orphan
*detection*, not for lifetime. `projects start --gateway` waits on consent C5-b.

**Matrix (current tree, 2026-12-02).**

| Kind | Spawn | Identity | Orphan cleanup | Logs |
| --- | --- | --- | --- | --- |
| Project server | `nohup … &` through ProcessExecutor (`packages/app/src/services/project-start.ts:21`) | `lsof` listener on the port (`project-process.ts:86`) plus a `/api/health` probe (`project-stop.ts:93`) | `projects clean`, only for ports of removed entries (`project-registry.ts:559-623`) | `.spur/run/serve-spawn.log` |
| Gateway | launchd LaunchAgent (`gateway-daemon.ts:240`) | `launchctl print` (`gateway-daemon.ts:158`) | launchd KeepAlive | `~/Library/Logs/spur/gateway.*.log` |
| Agent spec / fleet member | `SupervisorService` in-process handle (`supervisor-service.ts:194`; built at `apps/server/src/context.ts:770`) | in-memory only | none: lost when serve dies | supervisor events |
| Fleet guest | external occupant | (pid, lstart) `ProcessFingerprint` (`process-identity.ts:35,96`) | lease renewer (deleted by G81 task 1512) | n/a |

**Decision.** Extend `SupervisorService`; add no new supervisor module.

1. **Identity.** Every supervised entry records the `ProcessFingerprint` (pid, startedAt) read through
   the existing `createPsProcessIdentityReader`. `sameProcess()` is the only liveness test, so a
   reused pid never matches. This keeps `process-identity.ts` alive after 1512 removes its only
   consumer, so 1512 must not delete it.
2. **Ledger.** Supervised entries are persisted to `<project>/.spur/run/supervised.json`:
   `{ kind: 'project-server' | 'member', id, pid, startedAt, ownerPid, ownerStartedAt, startedBy }`.
   `ownerPid`/`ownerStartedAt` record the long-lived spawner (the serve hosting the supervisor or
   the serve/hub starting a project server); short-lived CLI spawners (`spur projects start` at
   `apps/cli/src/commands/projects.ts:483`) record `null` so detached servers are not misclassified
   as orphans. Writes are atomic (temp file plus rename), and an entry is removed on clean exit.
3. **Registration.** `projects start` and fleet member spawn both go through
   `SupervisorService.register*`. The existing spawn mechanics, `nohup` for detached serves and
   ProcessExecutor handles for members, stay unchanged; only the bookkeeping is unified.
4. **Gateway.** Attached read-only: the supervisor's listing calls the existing launchd status
   function. It never respawns the gateway, and the label, plist path and log paths are unchanged.
5. **Sweep.** `projects clean` reads every registered project's ledger and SIGTERM→SIGKILLs entries
   whose own fingerprint is live and that are classified orphaned: a `member` whose owner
   fingerprint is dead, or a `project-server` whose non-null owner fingerprint is dead, whose
   project is unregistered, or whose registry port is held by a different fingerprint (`null`-owner
   entries are never orphaned by the owner rule). Only this explicit command sweeps; `list()` does
   not. A gateway that adopts a live serve becomes the owner of its gateway-started entry, so a
   gateway restart followed by re-adoption leaves no orphan. It reuses the `supervisor-service.ts:333-351`
   ladder, reports each terminated entry, and leaves fingerprint mismatches alone.
6. **Surface (C5-b).** `projects start --gateway` routes to the gateway entry through the same path.
   `self serve --gateway` stays the foreground primitive. Without consent, no verb moves.

**Rejected.** (B) Adding fingerprints to each existing path: four lifecycles remain and member orphans
stay invisible. (C) A new `ProcessSupervisor` package: a second supervisor beside the existing one.

**Proof.** A kill -9 fixture per kind (project server, member) asserts that `projects clean` reports
zero survivors, plus a pid-reuse negative case. The K3/K4 E2E lanes stay green.

