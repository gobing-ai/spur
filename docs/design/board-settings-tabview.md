---
kind: design
title: "Board Settings tabview — General, Status, Config, Decisions over shared readiness collectors"
status: implemented
created_at: 2026-12-18
updated_at: 2026-12-21
related: [A86, A861, A862, A93, A8, concrete-spur-self, workflows-reading-surface]
tags: [contract, server, web, settings]
doc: design/board-settings-tabview
area: Board Settings module — tab registry, readiness/environment/config/decision read endpoints and their shared collectors
authority: derived
owner: Robin Min
---

# Board Settings tabview — General, Status, Config, Decisions over shared readiness collectors

## 1. Issue and scope

Feature **A86** (child of A8), implemented by tasks 1624–1628. Board Settings reads six tabs —
**General · Config · Status · Decisions · Agents · Workflows** (`SETTINGS_TABS`,
`apps/web/src/modules/settings/tabs.tsx`) — whose data comes from the same `packages/app`
collectors the CLI uses. Before A86 the module had three tabs (General showing raw config files,
Agents, Workflows) and readiness, environment and the decision catalog were visible only through
`spur self status`, `spur agent status` and `spur decision status`.

Visual reference (confirmed by the operator): `docs/prototypes/settings-refactor/index.html`,
built from `docs/prototypes/settings-refactor/src/`. **Workflows keeps its production view**
(Mermaid diagram + syntax-highlighted YAML, `workflows-reading-surface.md`); the prototype's
Workflows retains its production view. First-round operator feedback (task 1630) restores the Config viewer, revises General and Decisions, and places Agent Fleet immediately after Agent Roles.

Delivered by feature **A861** (task 1631): the seven remaining public noun `status` verbs and the ten dedicated Status cards. Feature **A862** migrates the existing
`/project/configs` and `/project/workflows` reads to `implement(contract)`, with legacy aliases
sharing the same readers. Board mutation of config, catalogs or env stays outside this scope.

## 2. Context and constraints

| Fact | Evidence |
| --- | --- |
| Settings tabs are a `tabs.tsx` registry; the active tab is the path segment, unknown → default | `SETTINGS_TABS` (`apps/web/src/modules/settings/tabs.tsx`), `useSettingsTab.ts` |
| No Settings tab state is persisted (layout state does not key on Settings tab ids) | `apps/web/src/lib/layout-state.ts` |
| Tabs are append-only: never reorder or rename without a migration | `DESIGN.md` § Append-only tabs |
| All ten public nouns expose a read-only status leaf and one shared app collector (feature A861, task 1631); originally only self/agent/decision did | `packages/app/src/settings/noun-status.ts`, `docs/design/concrete-spur-self.md` |
| Self readiness is ten typed sections with a 5 s deadline, never mutating | `packages/app/src/services/self-status.ts:28,51,356` |
| Dependencies are resolved on PATH without executing them (no versions today) | `self-status.ts:110-127` |
| Decision readiness and catalog resolution are pure app readers | `packages/app/src/decision/decision-status-readiness.ts:213`, `decision-catalog-resolver.ts:125` |
| Env var names, categories, purposes and secret flags live in `SPUR_ENV_REGISTRY` | `packages/config/src/env-registry.ts` |
| `/project/configs` serves redacted raw YAML through the typed Settings handler; the legacy `/configs` alias shares the server reader | `apps/server/src/modules/settings/index.ts`, `packages/app/src/settings/effective-config.ts` |
| Secret detection + redaction helpers exist | `packages/app/src/observability/agent-execution.ts:433,449` |
| New routes use `implement(contract)` and mount in `createRouter` | `apps/server/src/router.ts:15,33` |
| Typed web client is `api` from `lib/rpc-client.ts` | `apps/web/src/lib/rpc-client.ts:67` |
| Observability already owns a decision-log **Decisions** tab | `apps/web/src/modules/observability/tabs.ts:67`, `DESIGN.md` § Product UI — Decisions |

Constraints: read-only; apps stay thin (ADR-021); transport DTOs only in `packages/contracts`;
no new dependencies; secrets never leave the server.

## 3. Solution

### 3.1 Tab registry and routing (web)

`SETTINGS_TABS` becomes, in order:

| id | label | view | data |
| --- | --- | --- | --- |
| `general` | General | `GeneralView` | `api.settings.general`, `api.integrations.status` |
| `config` | Config | `ConfigView` (v0.4.70 YAML viewer) | `api.settings.configs` |
| `status` | Status | `StatusView` | `api.settings.status` |
| `decisions` | Decisions | `DecisionsView` (new) | `api.settings.decisions` |
| `agents` | Agents | `AgentsView` (roles, fleet, A2A members, MCP readiness, stages, executors) | existing fleet/process reads, `api.integrations.status`, `api.a2a.requests`, `api.a2a.threads.list`, `api.integrations.agentReadiness` |
| `workflows` | Workflows | `WorkflowsView` (unchanged) | `api.settings.workflows` |

`DEFAULT_SETTINGS_TAB` stays `general`. While the Status probe reports cards in state
`degraded | missing | error | unavailable`, `SettingsShell` appends ` · <count>` to the Status tab label
(`attentionCount`), refreshed from the same response. The Status tab shows exactly ten dedicated noun
cards in CLI-help order (`PUBLIC_STATUS_NOUNS`); no `self.*` cards and no path inventory duplicate. Keyboard: the shared `ModuleTabs` strip owns ArrowLeft / ArrowRight / Home /
End roving focus.

**Migration (append-only exception).** This change renames the meaning of `general` and reorders
the strip, which DESIGN.md's append-only rule forbids without a migration. Because no saved state
keys on Settings tab ids, the only thing that changes is the meaning of the bookmarked URL
`/board/settings/general`, which now opens the new General tab; the old config view lives at
`/board/settings/config`. The migration applied: (1) `RETIRED_ROUTES` and in-repo links were
audited for `settings/general` (only `useSettingsTab.test.ts` referenced it), (2) the Config tab
shows nothing special — no interstitial, (3) DESIGN.md § Append-only tabs carries the recorded
A86 exception. Alternative rejected: giving the new tab the id `system` and leaving `general` →
Config (see §5).

### 3.2 Contracts (`packages/contracts/src/settings.ts`, mounted as `contract.settings`)

```ts
// One readiness card. Shared by the CLI --json output and the Board.
// PUBLIC_STATUS_NOUNS = agent | builder | decision | feature | history | projects | rule | self | task | workflow.
// `noun` stays a string so legacy self.* subsection envelopes remain parseable.
export const nounStatusSchema = z.object({
    schemaVersion: z.literal(1),
    noun: z.string(),                    // ten public nouns, or legacy 'self.*' subsections
    title: z.string(),
    command: z.string(),                 // 'spur decision status --json'
    scope: z.enum(['machine', 'project', 'both']),
    state: z.enum(['ready', 'degraded', 'missing', 'unavailable', 'not-applicable', 'error']),
    summary: z.string(),
    metrics: z.array(z.object({ label: z.string(), value: z.string(),
        tone: z.enum(['neutral', 'success', 'warning', 'error', 'info']).default('neutral') })),
    details: nounStatusDetailsSchema.optional(), // discriminated by kind: StatusNoun
    remedy: z.object({ command: z.string(), note: z.string().optional() }).nullable(),
    link: z.string().nullable(),         // Board route, e.g. '/board/settings/agents'
    source: z.string(),
    durationMs: z.number().nullable(),
});
```

| Procedure | Route | Output |
| --- | --- | --- |
| `settings.general` | `GET /project/settings/general` | `{ runtime: Field[], paths?: PathRow[], dependencies: Dependency[], envVars: EnvVar[] }` |
| `settings.status` | `GET /project/settings/status` | `{ cards: NounStatus[], generatedAt, partial: boolean, projectId?: string }` (ten public cards; `partial` true on any unavailable/error evidence) |
| `settings.effectiveConfig` | `GET /project/settings/config/effective` | `{ rows: { key, value, layer: 'default'\|'global'\|'project'\|'env', envVar?: string }[] }` |
| `settings.decisions` | `GET /project/settings/decisions` | `{ files: CatalogFile[], loadErrors, duplicateIds }` |
| `settings.decisionReliability` | `GET /project/settings/decisions/{id}/reliability` | `{ samples, acceptedRate, fallbackRate, p50Ms } \| { samples: 0 }` |

- `Dependency = { name, role: 'required'|'optional', state: 'ready'|'outdated'|'missing'|'unavailable', version: string|null, minimum: string|null, path: string|null, fix: string|null }`
- `EnvVar = { name, category, purpose, set: boolean, secret: boolean, value: string|null, length: number|null, origin: string|null, default: string|null }` — **`value` is always `null` when `secret`**; `length` is populated only for secrets.
- `CatalogFile = { file, path, layer, defaults, rawYaml, decisions: { id, type, question, answers: { value, criteria, fallback: boolean }[], parameters, makerInstructions: string|null, minConfidence: number|null }[] }`

### 3.3 Collectors (`packages/app/src/settings/`)

One module per tab, each a plain async function with injected deps; the server and CLI call the same
function.

- `noun-status.ts` — `collectNounStatus(ctx, noun, opts?)` and `collectNounStatuses(ctx, opts?)`
  aggregate exactly ten public reports in `PUBLIC_STATUS_NOUNS` order. Each noun has one read-only
  collector over shared source adapters (`gitContext`, config/planning folder resolvers, FleetService
  specs + process observer, decision readiness, registry peek/liveness, workflow/rule catalogs,
  bounded history checkpoint reader) under one shared 5 s wall-clock deadline (`raceSource`). Absent,
  unreadable, malformed or timed-out sources report `unavailable`/`missing`/`error` truthfully and
  never fabricated zeros; a valid empty catalog is `not-applicable`/`missing` as documented per noun.
  Every card carries typed `details` (discriminated by `kind: StatusNoun`); ledger-bearing details
  carry `evidenceState: available | empty | unavailable` and null counts/timestamps when unavailable.
  Projects report unprobed remote liveness as `unknown`; the aggregate running count is null and
  the response is partial when any project's liveness is unavailable. The live server answering a
  status request reports its own served project as running without a self-probe.
  `collectLegacySelfNounStatuses` keeps the old `self.*` subsection envelopes for `self status` only.
  Link map reuses existing Board routes only: agent → `/board/settings/agents`, decision →
  `/board/settings/decisions`, feature → `/board/features`, history → `/board/history`, projects →
  `/board/projects`, self → `/board/settings/general`, task → `/board/tasks`, workflow →
  `/board/settings/workflows`.
- **CLI parity (additive):** all ten public nouns add `nounStatus: NounStatus` to their `--json`
  output; `spur self status --json` keeps `nounStatuses: NounStatus[]` and its existing keys;
  `spur agent status --json` and `spur decision status --json` keep their existing fields and flags.
  The seven new status leaves (builder, feature, history, projects, rule, task, workflow) are
  boot-free, read-only and never open/migrate a database. When the same project has a registered
  live backend, CLI status prefers its typed `/project/settings/status` card for identical evidence;
  offline it degrades ledger facts to explicit `unavailable` and never creates a DB. Credential
  values are redacted at both transport boundaries while reference names stay visible.
- `general-info.ts` — runtime fields from the self `installation`/`gateway` sections + project db
  stat; dependencies from the self `dependencies` section plus `probeToolVersions(tools, deadline)`:
  runs `<tool> --version` with a 2 s per-tool and 5 s total deadline, parses the first semver,
  compares to a minimum table colocated with `REQUIRED_TOOLS`/`OPTIONAL_TOOLS`; a timeout → state
  `unavailable`. The settings server module wraps `probeToolVersions` in a process-wide 60 s cache
  (`DEPENDENCY_CACHE_MS`, `cachedProbe`).
- `effective-config.ts` — parse each existing layer file (`resolveConfigLayers`), flatten leaf
  paths, and attribute each key of the merged config: `env` when the registry maps an env var to the
  key and it is set, else `project`, else `global`, else `default`. Arrays merged by name
  (`agent.executors`) are attributed per element key.
- `decision-catalog.ts` — `resolveDecisionCatalogs` → DTO, attaching each winning file's raw YAML.
- Reliability reuses `decisionReliability(dao, spec)` with the server's `SystemEventDao`, reduced
  by `reduceDecisionReliability(report, id)` (`decision-catalog.ts`); no rows or unknown id →
  `{ samples: 0 }`.

### 3.4 Env var registry (`packages/config`)

`SPUR_ENV_VARS` keeps its exact keys/values; every value appears in the new `SPUR_ENV_REGISTRY:
readonly { key, name, category, purpose, default?, secret: boolean, configKey? }[]`
(`packages/config/src/env-registry.ts`). The registry also covers the non-`SPUR_` names from that
map (`NODE_ENV`, `PORT`, `HOST`, `PUBLIC_API_URL`, `DATABASE_URL`) and uses category `internal` for
spur-to-child process vars. A guard test fails when product code reads an unregistered `SPUR_*`
name through an env access (`process.env.X`, `Bun.env.X`, `env['X']`, `env.X`, `getEnvVar('X')`) in
non-test `apps/*/src` and `packages/*/src`, excluding `SPUR_TEST_*`. `secret` is true for the
registry flag, the `configuredSecretValues` key pattern, or the configured protocol credential variable name. Auth environment references are ordinary variable names, and their descriptions remain visible.

### 3.5 Redaction at the server boundary

`apps/server/src/modules/settings/redact.ts` exports `settingsSecrets(env, extra)`,
`inlineSecretValues(yamlTexts)` and `redactSettingsPayload(payload, secrets)`. Every settings
handler runs its payload through them, and the `/project/configs` handler applies the same trio to
both layer contents; the effective-config handler additionally treats secret-named row values as
secrets:

- env vars: secrets reduced to `{ set, length }` in the collector, and the boundary asserts no
  `value` on a secret entry (defence in depth);
- config text and effective values: `redactAndBound(text, configuredSecretValues(process.env) ∪
  inline-secret values, ∞)`, where inline secrets are YAML scalars whose key matches the secret key
  pattern; replaced by the existing `[REDACTED]` marker.

### 3.6 Web views

New views live beside the existing ones in `apps/web/src/modules/settings/`, use `@/ui` primitives,
DESIGN.md tokens and daisyUI classes, reuse `YamlViewer` for all YAML, and follow DESIGN.md §
Empty, loading and diagnostic states. Each fetches on mount and on an accessible refresh icon action.

- **General** — runtime start time and uptime, Services cards for gateway, gateway MCP, project MCP and A2A listener from the existing Integrations status reader, scoped path inventory, dependency table with copy-fix buttons, and Name/Description/Value environment tables with search and show-unset. Services includes config-load and gateway/project MCP mismatch remedies. An enabled project MCP endpoint offers a copyable `spur mcp --url …` command even in standalone mode.
- **Status** — summary chips, All / Needs attention filter, card grid; each card: state badge,
  metrics, remedy with copy, JSON inspect dialog (copy), link when `link` is set.
- **Config** — global/project file switch and syntax-highlighted YAML from the v0.4.70 General view. The effective-config API remains available to callers.
- **Decisions** — left list grouped by shared/project/registered layer, filenames in tooltips and name filtering; right detail: question, answers with fallback
  marked, parameters, collapsible maker instructions, Raw YAML dialog, reliability KPIs and a
  "View invocations" link into Observability → Decisions filtered by decision id.
- **Agents** — Fleet follows Agent Roles, then A2A Members and MCP Readiness in both section order and filter strip. The new sections read independently once per mount, outside the fleet/process polling loop. Members show inbound roles, write fences, card URLs, on-demand card JSON and request examples, plus outbound targets, credential variable names and presence, and receipts. Readiness reports each agent's state, detail and remedy; HTTP 404/503 or an unavailable probe yields a not-reported note. A failed section read leaves the other sections visible. Credential values are never displayed.

### 3.7 Tests (failure cases first)

Failure list written before code, each a focused test in its workspace:

1. a secret env var or inline config secret appears in any settings response body;
2. an unregistered `SPUR_*` read in product code;
3. a collector that times out drops its card instead of returning `unavailable`;
4. the envelope a CLI `--json` emits differs from the card the server returns for the same input;
5. a key set in both layers is attributed to the wrong layer; env overrides not attributed to `env`;
6. `/board/settings/general|config|unknown` resolve to the wrong tab; the tab order drifts;
7. a version probe hangs past its deadline.

E2E: `apps/web/tests/settings-tabs.heavy.test.ts` — production Board build (`buildBoardToTemp`), a
real server child process (`createApp` with `cwd` + `webDistPath`), `launchBrowser`, and a seeded
project whose `.spur/config.yaml` carries an inline `api_key` plus an env secret; opens all six
tabs, uses the Status attention filter, opens a JSON and a Raw YAML dialog, asserts no console
errors and that the seeded secrets appear in neither DOM nor any captured response, and writes
`settings-<tab>.png` per tab plus `settings-tabs.json` under `.spur/run/1628-build/`.

## 4. Contract and compatibility

- All new endpoints are GET, read-only, project-scoped through the server context; without a
  context they return empty-but-valid payloads (same posture as `EMPTY_BOARD_CATALOG`).
- Errors: a collector failure becomes a card/field in state `error` with a bounded message; the
  endpoint itself returns 200 unless the request is malformed.
- CLI `--json` changes are additive keys only; text output is unchanged.
- URL compatibility: `/board/settings/general` changes meaning (§3.1); `/board/settings/agents` and
  `/workflows` are unchanged; `RETIRED_ROUTES` `teams → /board/settings/agents` is unchanged.
- OpenAPI is derived from the contract; no separate contract-drift gate exists — server tests
  assert the settings paths in `/openapi.json` (`apps/server/tests/modules/settings/handlers.test.ts`,
  `decisions.test.ts`).

## 5. Tradeoffs and open questions

- **`general` meaning swap vs new id `system`.** Resolved: the swap shipped with the recorded
  DESIGN.md exception; `system` would have avoided the exception but contradicted the operator ask.
- **Version probes** execute child processes, which `self status` deliberately avoids. They run only
  on the server's General endpoint with deadlines and a cache, never inside `self status`.
- **Status scope.** Cards cover self sections + agent + decision only. Prototype cards for
  task/feature/workflow/rule/history/projects/mcp/builder that are not already a self section wait
  for follow-up feature A861 and its operator consent.
- **Reliability** reuses the existing reader rather than a new query; if the ledger is empty the
  panel says so.
- **Not adopted from the prototype:** its Workflows summary (operator decision) and its mock data.
  Stitch MCP was not used; the prototype is the visual reference.
