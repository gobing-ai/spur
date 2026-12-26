---
kind: design
title: "Fleet declaration in spur config — system design (feature G65)"
status: accepted
created_at: 2026-09-14
updated_at: 2026-12-26
related: [G65, "0856", "0857", "0858", "0859", "0860", "0861"]
tags: [contract, G65, config, agent]
---

# Fleet declaration in spur config — system design (feature G65)

- **Status:** Accepted (2026-09-15) · **Date:** 2026-09-14 · **Feature:** G65 (parent G6)
- **Amends:** ADR-116 (carrier of the fleet declaration) · **Supersedes:** [project-switcher.md](project-switcher.md) §3.1 (shipped 2026-09-15, task 0858)
- **Retains:** `FleetService` lifecycle, the frozen `memberLocalId` allocator, `StrategyRuntime`, ADR-057 control plane

## 1. Problem

Before G65, three carriers described one fleet: `.spur/fleet.json` (composition, ADR-116), `agent.team.*`
(serve autostart), and the `project_strategy` row (strategy default, DB-only). No config switch turned
the fleet off, and the runtime still spoke `team` (`/api/team/*`, `team.*` events, `TeamService`). G65
made one validated project-config section the only declaration and removed or renamed the team
vocabulary; the shipped surface is stated in §2 and recorded in the ADR-116 amendment (§8).

## 2. Config contract — `agent.fleet`

Owned by `packages/config/src/index.ts`. Project layer (`<project>/.spur/config.yaml`) only.

```typescript
const FLEET_STRATEGIES = ['rest', 'gtd'] as const; // moved from strategy-runtime; StrategyName derives from it

const AgentFleetSchema = z
    .object({
        enabled: z.boolean().default(false),
        strategy: z.enum(FLEET_STRATEGIES).default('rest'),
        orchestrator: z.string().min(1).optional(), // memberLocalId of the planner member with purpose 'orchestrator'
        members: z.array(FleetMemberSchema).default([]), // id/role/executor/a2a/authEnv/purpose/enabled
    })
    .superRefine(/* members[i] declares role, executor or a2a; a2a + executor is rejected */);
```

```yaml
# .spur/config.yaml
agent:
  fleet:
    enabled: true
    strategy: gtd
    orchestrator: planner-1
    members:
      - { role: planner, purpose: orchestrator }
      - { role: coder, executor: claude }
      - { role: reviewer, enabled: false }
      - { id: remote-reviewer, a2a: http://mac-mini.local:3008, authEnv: REMOTE_A2A_TOKEN }
```

- An `a2a` member declares an Agent Card host/URL/path and takes read-only work through the hidden
  A2A turn driver (ADR-148); write-shaped work is admitted only when the member's card declares
  `urn:spur:write-fencing:v1` (it fences its own tree). `a2a` and `executor` are mutually exclusive.
  `authEnv` is an environment variable NAME only (`[A-Za-z_][A-Za-z0-9_]*`); the credential value is
  never configuration.

- `version` is dropped (the config file has its own); `FleetDeclarationSchema` / `FleetDeclaration` are deleted.
- Zod issues keep their `agent.fleet.<path>` so an invalid section names every issue (R8).
- `apps/cli/schemas/spur-config.schema.json` replaces `agent.team` with `agent.fleet`; `config/config.example.yaml`
  carries the demo roster as an `agent.fleet` block.

### Enable daily GTD delivery in another project

Merge the following into the registered project's `.spur/config.yaml`. Role-only members
use the operator's configured executor ladder. Preserve existing member IDs when updating a roster.

```yaml
agent:
  fleet:
    enabled: true
    strategy: gtd
    maxWriters: 1
    orchestrator: planner-1
    members:
      - { id: planner-1, role: planner, purpose: orchestrator }
      - { id: coder-1, role: coder }
      - { id: reviewer-1, role: reviewer }
```

Preview with `spur projects list --fleet --json`. Confirm the coder's resolved executor is
standard-tier and its member reports `writeCapable: true`. Verify file writes in a disposable
repository before adding a missing `executionCapabilities.axes.fsWrite` attestation to that
executor profile. Resolve any fleet error before restarting the project server.
For an existing server, stop it with `spur projects stop <project>` and
start it with `spur projects start <project> --port <project-port>`. For a stopped project,
only start it. Check the same listing for a running server, persisted GTD strategy and a
bound-online orchestrator. Inspect the workers with `spur agent status --json` from the
project directory. GTD consumes authorized `fleet:auto` tasks subject to readiness and
dependencies. Daily idea delivery owns automatic enrollment of its frozen scope.

### Member id rule (1075 R3/R4, ADR-126 A4)

The member id IS the member's address: `ResolvedFleetMember.instanceId` is `<slug>-<memberLocalId>`, it is what
`spur agent run --agent` resolves, and occupancy (`fleet.member-session` rows, `coordination_runs.spec_id`) is
recorded against it. `memberLocalId` derives, in order:

1. `id` — wins outright.
2. `<role>-<n>` when `role` is set — `n` is the 1-based declaration-order index among peers sharing that role.
3. the executor-derived id when there is no role, with the existing `-<position>` dedup.

**This is a breaking change** for a member declaring BOTH `role` and `executor` with no `id`: the old order
derived from the executor, so pinning an executor silently renamed the member and moved its inbox. `FleetService
.resolve` refuses to rename a member that already has occupancy, and names both ids and both pins:

```
Add `id: writer` to keep the old address, or `id: coder-1` to adopt the new one.
```

A project with no recorded occupancy adopts the new ids silently. Role-only and role-less members are
byte-identical to before, so only the `role` + `executor` + no-`id` shape is affected.

### Selector namespaces (1333 R1, ADR-148)

`spur agent run --agent <id>` resolves a declared member id first, so an `id` claims a slot in that
namespace. `AgentConfigSchema` rejects an id that equals a configured **executor name it does not run**
(`{ id: writer, executor: writer }` is the same target either way and is allowed) or a reserved
`--agent` value (`auto`, `inline`), naming both sides — never a selector whose meaning changed
silently. A member id MAY equal a role name (the design's own `{ id: coder }` example): the member rung
wins, and a binary-name claim is refused at the CLI boundary where the canonical agent list lives.

### Retired sources — hard errors (R2)

One loader guard (`packages/config/src/loader.ts`) runs before schema parse, so nothing is stripped silently and
every CLI command and `spur self serve` fail the same way:

| Found | Error names |
| --- | --- |
| `agent.team` in any layer | the file, and `agent.fleet` in `<project>/.spur/config.yaml` as the replacement |
| `agent.fleet` in `~/.config/spur/config.yaml` | the global file, and the project config as the only legal layer |
| `<project>/.spur/fleet.json` exists | the file; move `members`/`orchestrator` under `agent.fleet`, then delete it |

No converter: no registered project carries a fleet declaration. `misplacedGlobalKeys` drops its `agent.team` branch.

### Machine-local peer address (`a2aEnv`, ADR-116 amendment 2026-12-15)

The roster is tracked; a peer's address is not. A remote member names the variable that holds its card
URL, and each machine sets it in `~/.config/spur/.env`:

```yaml
# .spur/config.yaml (tracked)
- { id: macmini-coder, a2aEnv: MACMINI_A2A_URL, authEnv: SPUR_A2A_TOKEN }
```

```bash
# ~/.config/spur/.env (this machine only)
MACMINI_A2A_URL=http://mac.lan:3070/spur/a2a/members/spur-coder-1
```

The loader resolves `a2aEnv` into `a2a` at parse time, so every consumer reads one field. Unset or blank
→ the member resolves `enabled: false` and `spur agent doctor` reports `card address MACMINI_A2A_URL is
unset on this host`. `a2aEnv` is mutually exclusive with `a2a`, `executor` and `project`.

For GTD remote writes, set `gtdGitRemote` on the sender's peer entry to the name of an
operator-configured Git remote. The peer also needs `a2a` or `a2aEnv` and a credential
declaration. Assign the `fleet:auto` task to the peer's full instance ID. The receiver
advertises write fencing and the GTD receipt extension on its authenticated A2A listener.
See [remote landing](fleet-orchestration-lanes.md#remote-gtd-landing) for the commit checks.

### Replacing an `a2aEnv` declaration with a paired machine (G93 1710)

After the two machines are paired (`spur projects pair --host <host>`, with the `a2a:send` scope —
`api` too if the Board is needed), the peer's fleet members are imported from its inventory: they
appear in `spur agent status` and `spur agent doctor` with their origin peer and availability, and
work reaches them through the local gateway route with the machine-local loopback token. Neither
`MACMINI_A2A_URL` nor `SPUR_A2A_TOKEN` is needed for that path, and no device-side config is written:

1. Pair the machine once: `spur projects pair --host mac-mini`. The peer's members list as
   imported rows (`origin: mac-mini`) on the next read — `spur agent status` / `--json` shows
   `source: "imported"`, `origin`, and `available`.
2. Remove the tracked declaration line and both variables from `~/.config/spur/.env` yourself.
   Spur never edits the operator's `agent.fleet` config or environment.
3. Send by the imported member's full instance id (`--agent <peer-member-id>`). Cancel, status and
   results use the same imported route.

Keeping the declaration is safe: a declared member id, prefix or alias always wins a conflict, so
the hand-written `macmini-coder` with `a2aEnv` + `authEnv` behaves exactly as before. `spur projects
unpair --host mac-mini` removes the imported member and writes nothing to project config.

## 3. Serve start sequence

`apps/server/src/serve.ts`, replacing the `fs.exists(.spur/fleet.json)` gate and the `resolveAutostartSet` block:

1. Config load (the §2 guard fails the start on a retired source).
2. `agent.fleet` absent or `enabled: false` → no fleet resolution, no autostart; log the disabled state once.
3. `enabled: true` → `FleetService.specs(projectRoot)` (ground-truth guard unchanged) →
   `supervisor.registerAgentSpecs(specs)` → `supervisor.startAutostart(specs.map((s) => s.id))`: every
   enabled member starts. Since G72 R2 the specs are DERIVED from `agent.fleet` (ADR-086 A3) and
   nothing is written to `.spur/agents/`, so the supervisor is handed the roster instead of reading it.
4. Strategy reconcile (R4): `current = getStrategy(path)`; `if (current.name !== fleet.strategy) setStrategy(path, fleet.strategy)`.
   `setStrategy` already bumps `strategy_version` and emits `strategy.changed`; the compare keeps restarts silent.
   Runs whenever `agent.fleet` is present, enabled or not.

`SPUR_TEAM_AUTOSTART`, `ServerBootConfig.teamAutostart` and `resolveAutostartSet` are deleted, not renamed.

## 4. Read surfaces (R3)

| Surface | Change |
| --- | --- |
| `FleetService.load(projectPath)` | reads `agent.fleet` from the project's merged config (`reloadAgentConfig`/`spurConfig`), not a file |
| `FleetService.resolve()` | absent section → `missing: ['no-declaration']`; `enabled: false` → members still resolved, `missing` gains `'fleet-disabled'` |
| `spur projects list --fleet` | prints `fleet: disabled (agent.fleet.enabled: false)` / `fleet: no declaration (agent.fleet)`; help text names `agent.fleet` |
| `GET /api/project/fleet` | adds `enabled: boolean`; `strategy` still read through `StrategyRuntime` (reconciled at start) |
| Board hints (`ProjectsShell`, `FleetRoster`, `useProjectContext`) | `.spur/fleet.json` → `agent.fleet in .spur/config.yaml` |

**Workflow dispatch surface (0942, ADR-126, opt-in).** A workflow run may route its `agent.run`
stages through this fleet instead of a subprocess by selecting the fleet executor
(`--agent fleet` on `dev-run`, single or `--all`, maps the run to `executor: 'fleet'`).
`dispatchToFleet` (`packages/app/src/workflow/fleet-dispatch.ts`) resolves the role through
`FleetService` + `AgentCoordinationService`, persists the step prompt as a durable artifact
(`.spur/run/<runId>/prompts/<state>.md`, ADR-057), and sends a keyed dispatch
(`requestKey = <runId>/<state>`, 0832). A declared `expectFile` gates completion by artifact
appearance; a member that accepted work but never produced it fails the stage as
`failed-timeout` — never a fallback. Dispatch failures fall back only when the run declares
`executorFallback: 'traditional'`; otherwise the stage fails explicitly (0937 `failed-agent`).
Reviewer stages never dispatch to a member holding a reusable session (ADR-121, enforced before
send).

## 5. Runtime vocabulary (R6)

### Runtime admission and recovery

An empty roster with doctor synthesis enabled uses the same effective members for resolution,
launch specs and A2A addresses. Doctor evidence is fingerprinted, expires after 60 seconds and
refreshes within a bounded non-model probe. A failed refresh advertises no healthy members and
surfaces its diagnostic; authentication remains informational.
Address lookup and the local continuation receiver share one fleet service per task-service
instance. Healthy evidence remains cached in memory when the disk cache is read-only; failed
probes remain visible and are retried.

Final landing invokes the guarded `FeatureService` sync/completion path with receipt ports.
Receipt checks resolve verifier identity and input fingerprints from the service's project root,
including when a serve or CLI process has a different working directory.
Recovery markers include the feature/task generation, so reopening a feature or adding work does
not let a previous completion marker suppress the new lifecycle step. A declined completion keeps
its recovery trigger available.

Automatic handoff checks the exact fresh task/dependency readiness set and the declared enabled
GTD fleet's live orchestrator before tagging through `TaskService`. Acceptance identifies the
actual canonical `fleet:task:<wbs>:<attempt>` Inbox request, its authorized sender and declared
recipient. Manual, unready, rest, offline and partial outcomes do not assert unobserved dispatch.
Member failover preserves a durable selected member and delivery key across roster reorder or
restart; uncertain work does not authorize another member to replay it.

### Routes — `apps/server/src/modules/team/` → `modules/processes/`

| Today | After |
| --- | --- |
| `GET /api/team/processes` | `GET /api/processes` |
| `GET /api/team/processes/:id/stream` | `GET /api/processes/:id/stream` |
| `POST /api/team/processes/:id/stdin` | `POST /api/processes/:id/stdin` |
| `POST /api/team/agents/:id/start\|stop` | `POST /api/agents/:id/start\|stop` |
| `GET /api/team/teams` | removed (roster = `/api/project/fleet`) |
| `GET /api/team/health` | removed (`/api/health` owns liveness) |

Callers move in the same change: web `ProcessesView`, `MemberTerminal`, `AgentsView`, `MemberDetail`,
`lib/process-stream.ts`; CLI `agent status|start|stop`; the CSRF matcher in `middleware/pipeline.ts`.
`lib/use-teams-data.ts` is deleted; `MemberDetail` takes work dir from the fleet snapshot `path` and model from the
declared member.

### Events

| Today | After |
| --- | --- |
| `team.up`, `team.down` | removed (no producer once `materializeTeam`/`teardownTeam` go) |
| `team.member.assigned` | `task.assigned` (producer `assignTask` / CLI `assignTaskWithLedger`) |
| `team.member.started\|stopped` | removed; the supervisor emits the existing `agent.started\|stopped` |

Payloads drop `teamId`. Persisted `system_events` rows keep their old names (history, no data migration).

### Services

| Today | After |
| --- | --- |
| `TeamService` messaging (`getInbox`, `drainPending`, `releasePending`, `settleDelivered`, `settleFailed`, `countPending`, `listRecent`, `replyToMessage`), `assignTask`, `listAgentSpecs`, `createAgentSpec`, `buildIdentity` | `InboxService` (`inbox-service.ts`) and `FleetService` (`fleet-service.ts`); originally `AgentCoordinationService`, since folded into them |
| `materializeRoster`, `resolveMemberExecutor`, `FleetService.specs`, `mergeAgentSpecs` | `fleet-service.ts` (sole consumer; `teamId` field dropped) |
| `listTeams`, `materializeTeam`, `teardownTeam`, team `getStatus`, `resolveAutostartSet` | deleted |
| supervisor `team:` tag → `teamId`, `SPUR_TEAM_ID` env | deleted (no producer tags `team:` any more) |

Kept: hand-authored specs under `.spur/agents/` — they are merged with the declared fleet members by
`mergeAgentSpecs`, with the declaration winning an id clash, and a stale `fleet:generated` file left
behind by the retired materialization path is ignored.

Retired since (G72 R2 / ADR-086 A3): `FleetService.materialize` and its write/prune half, the
`MaterializeResult` shape, `AgentInstanceStore` / `createFileAgentInstanceStore`, and the
never-registered `AGENT_INSTANCES_DDL_DRAFT` / `AGENT_INSTANCES_MIGRATION_ID_DRAFT` constants. The
table was never created, so there is no drop migration — the draft DDL is simply gone.

### Member sessions (G66 / task 0897)

Each member loop keeps one coding-agent session for its lifetime, in the warmest mode its agent
supports (`docs/design/session-pinned-dispatch.md` §6):

| Mode | Mechanism |
| --- | --- |
| `persistent` | one long-lived stdin process (`TeamAgentProcess`); each drained prompt goes through `send()` — carries no id, the live process IS the session |
| `resume` | `AgentService.run` re-opens the previous drain's session id — carries that id |
| `one-shot` | a fresh session per drain — carries no id |

The mode resolves once per loop lifetime from the runner capability record and is mirrored to the
project ledger as `fleet.member-session` rows (actor = member instanceId); a resume-id capture
updates the row, and each deliberate reset writes a reason-named `fleet.member-session-reset` row:
`restart` (persistent process exited; supervisor restart policy unchanged), `operator`
(`spur agent stop` / serve shutdown), `failed-drains` (3 consecutive failed drains). A reset row
clears the resume id; the next drain opens a fresh session.

Observability rides the existing read surfaces — no new endpoint (ADR-057: durable artifacts, no
terminal scraping): `FleetService.resolve()` joins the newest session row per member, so
`GET /api/project/fleet` member entries carry `session: { mode, id? }`; the `GET /api/processes`
supervised entries carry the same field; `spur agent status` renders
mode + a shortened id (8 chars) and carry the full object under `--json`; the Board roster
(`FleetRoster` / `MemberDetail`) shows the mode as read-only text. Members that never ran carry no
session field.

**No-redelivery invariant:** delivery state lives in the DB, session continuity is agent memory
only. Settled inbox rows are never redelivered after a session resume or reset — only never-started
deliveries release and redeliver (0831/0834).

## 6. Deletions (R5)

`spur projects migrate`, `LegacyMigrationService` (`packages/app/src/services/legacy-migration.ts`), their tests,
exports (`packages/app/src/index.ts`), help doc and plugin `projects.md` rows. Removing a public verb records a row in
[harness-surface-governance.md](harness-surface-governance.md) (consent given at G65 idea-eval).

## 7. Task sketch (ordered by compile dependency)

| # | Task | AC | After |
| --- | --- | --- | --- |
| 1 | Delete `projects migrate` + `LegacyMigrationService` | R5 | — |
| 2 | Retire the `agent.team` roster runtime (schema, loader rules, retired-key guard, team roster methods, `team.up/down`, `/api/team/teams`, autostart env) | R2, R6 | 1 |
| 3 | `agent.fleet` section replaces `fleet.json`; serve `enabled` gate + autostart; read surfaces | R1, R2, R3, R8 | 2 |
| 4 | Reconcile `agent.fleet.strategy` into `project_strategy` | R4 | 3 |
| 5 | Rename routes/events; split `TeamService` | R6 | 2 |
| 6 | ADR-116 amendment, `03_ARCHITECTURE`, satellites, plugin references, residual sweep | R7 | 3, 4, 5 |

Each task updates the satellite rows its surface owns (T3 rule); task 6 is the cross-document sweep.

## 8. ADR-116 amendment

Landed in [ADR-116](../00_ADR.md) on 2026-09-15 under the heading “Amendment (2026-09-15 · G65)”. The block
below is the design-time draft the ADR text was cut from; where the two differ, the ADR is authoritative. The
landed text adds the Projects-tab sentence (Conversation / Agents / Processes) and the runtime-vocabulary
sentence (routes, events, and the service renamed or removed).

> **Amendment (2026-09-14 · G65):** The fleet declaration moves from `.spur/fleet.json` into the project config
> section `agent.fleet { enabled, strategy, orchestrator, members }`. `agent.team` is removed. `enabled` gates serve
> materialization and autostart; `strategy` is reconciled into `project_strategy` at serve start. Retired carriers
> fail loudly; none is read.

## 9. Open question — resolved

**Autostart granularity.** Original question: does `enabled: true` need a per-member `autostart` flag next to
`agent.fleet.enabled` and `members[].enabled`? **Resolved (2026-09-15, with the Accepted flip):** no per-member
flag. `enabled: true` starts **every** enabled member at serve start; individual members start from the Board or
`spur agent start` when the fleet is off. Shipped that way by 0858.
