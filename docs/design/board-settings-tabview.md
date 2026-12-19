---
kind: design
title: "Board Settings tabview — General, Status, Config, Decisions over shared readiness collectors"
status: proposed
created_at: 2026-12-18
updated_at: 2026-12-18
related: [A86, A93, A8, concrete-spur-self, workflows-reading-surface]
tags: [contract, server, web, settings]
doc: design/board-settings-tabview
area: Board Settings module — tab registry, readiness/environment/config/decision read endpoints and their shared collectors
authority: derived
owner: Robin Min
---

# Board Settings tabview — General, Status, Config, Decisions over shared readiness collectors

## 1. Issue and scope

Feature **A86** (child of A8). Board Settings has three tabs today — General (raw config files),
Agents, Workflows (`apps/web/src/modules/settings/tabs.tsx:17`). Readiness, environment and the
decision catalog are visible only through `spur self status`, `spur agent status` and
`spur decision status`. A86 turns Settings into six tabs, **General · Status · Config · Decisions ·
Agents · Workflows**, whose data comes from the same `packages/app` collectors the CLI uses.

Visual reference (confirmed by the operator): `docs/prototypes/settings-refactor/index.html`,
built from `docs/prototypes/settings-refactor/src/`. **Workflows keeps its production view**
(Mermaid diagram + syntax-highlighted YAML, `workflows-reading-surface.md`); the prototype's
Workflows summary is not adopted. Agents is unchanged.

Out of scope: new `status` verbs for other nouns (follow-up feature **O**); moving the existing
health-module `/project/configs` and `/project/workflows` handlers onto `implement(contract)`
(follow-up feature **R**); any Board mutation of config, catalogs or env.

## 2. Context and constraints

| Fact | Evidence |
| --- | --- |
| Settings tabs are a `tabs.tsx` registry; the active tab is the path segment, unknown → default | `apps/web/src/modules/settings/tabs.tsx:17`, `useSettingsTab.ts:19` |
| No Settings tab state is persisted (layout state does not key on Settings tab ids) | `apps/web/src/lib/layout-state.ts` |
| Tabs are append-only: never reorder or rename without a migration | `DESIGN.md` § Append-only tabs |
| Only self/agent/decision own a status reader; "other nouns do not gain invented status verbs" | `docs/design/concrete-spur-self.md:23` |
| Self readiness is ten typed sections with a 5 s deadline, never mutating | `packages/app/src/services/self-status.ts:28,51,356` |
| Dependencies are resolved on PATH without executing them (no versions today) | `self-status.ts:110-127` |
| Decision readiness and catalog resolution are pure app readers | `packages/app/src/decision/decision-status-readiness.ts:213`, `decision-catalog-resolver.ts:125` |
| Env var names live in one registry without purpose/secret metadata | `packages/config/src/index.ts:14` |
| `/project/configs` serves raw YAML from a Hono health handler, unredacted | `apps/server/src/modules/health/index.ts:656-684` |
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
| `general` | General | `GeneralView` (**new**) | `api.settings.general` |
| `status` | Status | `StatusView` (new) | `api.settings.status` |
| `config` | Config | `ConfigView` (today's `GeneralView`, renamed, + effective values) | `/project/configs` + `api.settings.effectiveConfig` |
| `decisions` | Decisions | `DecisionsView` (new) | `api.settings.decisions` |
| `agents` | Agents | `AgentsView` (unchanged) | unchanged |
| `workflows` | Workflows | `WorkflowsView` (unchanged) | unchanged |

`DEFAULT_SETTINGS_TAB` stays `general`. The Status tab carries a badge with the count of cards in
state `degraded | missing | error`. Keyboard: the existing tab strip's arrow / Home / End roving
focus.

**Migration (append-only exception).** This change renames the meaning of `general` and reorders
the strip, which DESIGN.md's append-only rule forbids without a migration. Because no saved state
keys on Settings tab ids, the only thing that changes is the meaning of the bookmarked URL
`/board/settings/general`, which now opens the new General tab; the old config view lives at
`/board/settings/config`. The migration is: (1) `RETIRED_ROUTES` and in-repo links audited for
`settings/general` (none today besides tests), (2) the Config tab shows nothing special — no
interstitial, (3) DESIGN.md § Append-only tabs gains a one-line recorded exception naming A86.
Alternative kept open for design approval: give the new tab the id `system` and leave `general`
→ Config, which needs no exception (see §5).

### 3.2 Contracts (`packages/contracts/src/settings.ts`, mounted as `contract.settings`)

```ts
// One readiness card. Shared by the CLI --json output and the Board.
export const nounStatusSchema = z.object({
    schemaVersion: z.literal(1),
    noun: z.string(),                    // 'self.gateway', 'agent', 'decision', …
    title: z.string(),
    command: z.string(),                 // 'spur decision status --json'
    scope: z.enum(['machine', 'project', 'both']),
    state: z.enum(['ready', 'degraded', 'missing', 'unavailable', 'not-applicable', 'error']),
    summary: z.string(),
    metrics: z.array(z.object({ label: z.string(), value: z.string(),
        tone: z.enum(['neutral', 'success', 'warning', 'error', 'info']).default('neutral') })),
    remedy: z.object({ command: z.string(), note: z.string().optional() }).nullable(),
    link: z.string().nullable(),         // Board route, e.g. '/board/settings/agents'
    source: z.string(),
    durationMs: z.number().nullable(),
});
```

| Procedure | Route | Output |
| --- | --- | --- |
| `settings.general` | `GET /project/settings/general` | `{ runtime: Field[], dependencies: Dependency[], envVars: EnvVar[] }` |
| `settings.status` | `GET /project/settings/status` | `{ cards: NounStatus[], generatedAt, partial: boolean }` |
| `settings.effectiveConfig` | `GET /project/settings/config/effective` | `{ rows: { key, value, layer: 'default'\|'global'\|'project'\|'env', envVar?: string }[] }` |
| `settings.decisions` | `GET /project/settings/decisions` | `{ files: CatalogFile[], loadErrors, duplicateIds }` |
| `settings.decisionReliability` | `GET /project/settings/decisions/{id}/reliability` | `{ samples, acceptedRate, fallbackRate, p50Ms } \| { samples: 0 }` |

- `Dependency = { name, role: 'required'|'optional', state: 'ready'|'outdated'|'missing'|'unavailable', version: string|null, minimum: string|null, path: string|null, fix: string|null }`
- `EnvVar = { name, category, purpose, set: boolean, secret: boolean, value: string|null, length: number|null, origin: string|null, default: string|null }` — **`value` is always `null` when `secret`**; `length` is populated only for secrets.
- `CatalogFile = { file, path, layer, defaults, rawYaml, decisions: { id, type, question, answers: { value, criteria, fallback: boolean }[], parameters, makerInstructions: string|null, minConfidence: number|null }[] }`

### 3.3 Collectors (`packages/app/src/settings/`)

One module per tab, each a plain async function with injected deps; the server and CLI call the same
function.

- `noun-status.ts` — pure mappers `selfSectionToNounStatus(id, section)`,
  `agentFleetToNounStatus(snapshot)`, `decisionReadinessToNounStatus(readiness)`; and
  `collectNounStatuses(ctx)` which runs `collectSelfStatus`, the FleetService snapshot and
  `readDecisionStatusReadiness` in parallel under the existing 5 s deadline. A collector that misses
  the deadline yields its card with `state: 'unavailable'`, never a dropped card (`partial: true`).
  Self sections map one card each except `agents`/`decisions`, which are replaced by the richer
  agent/decision cards. Link map: agent → `/board/settings/agents`, decision →
  `/board/settings/decisions`, workflows → `/board/settings/workflows`, projects → `/board/projects`,
  others `null`.
- **CLI parity (additive, no new verbs):** `spur self status --json` adds `nounStatuses: NounStatus[]`;
  `spur agent status --json` and `spur decision status --json` each add `nounStatus: NounStatus`.
  Existing keys are untouched.
- `general-info.ts` — runtime fields from the self `installation`/`gateway` sections + project db
  stat; dependencies from the self `dependencies` section plus `probeToolVersions(tools, deadline)`:
  runs `<tool> --version` with a 2 s per-tool and 5 s total deadline, parses the first semver,
  compares to a minimum table colocated with `REQUIRED_TOOLS`/`OPTIONAL_TOOLS`; a timeout → state
  `unavailable`. The server caches the probe result for 60 s.
  `ponytail: process-wide 60 s cache; per-project invalidation if tools change mid-session matters.`
- `effective-config.ts` — parse each existing layer file (`resolveConfigLayers`), flatten leaf
  paths, and attribute each key of the merged config: `env` when the registry maps an env var to the
  key and it is set, else `project`, else `global`, else `default`. Arrays merged by name
  (`agent.executors`) are attributed per element key.
- `decision-catalog.ts` — `resolveDecisionCatalogs` → DTO, attaching each winning file's raw YAML.
- Reliability uses the existing `decision status --reliability` reader, filtered to one decision.

### 3.4 Env var registry (`packages/config`)

`SPUR_ENV_VARS` (name map) is kept and derived from a new `SPUR_ENV_REGISTRY:
readonly { key, name, category, purpose, default?, secret: boolean, configKey? }[]`. Every variable
read in product code (`rg 'SPUR_[A-Z_]+' packages apps`, excluding `SPUR_TEST_*`) gets an entry; a
unit test fails when product code reads an unregistered `SPUR_*` name. `secret` is true for the
registry flag **or** the `configuredSecretValues` key pattern.

### 3.5 Redaction at the server boundary

A single `redactSettingsPayload()` in `apps/server/src/modules/settings/` runs on every settings
response, and the existing `/project/configs` handler applies the same helper to `content`:

- env vars: secrets reduced to `{ set, length }` in the collector, and the boundary asserts no
  `value` on a secret entry (defence in depth);
- config text and effective values: `redactAndBound(text, configuredSecretValues(process.env) ∪
  inline-secret values, ∞)`, where inline secrets are YAML scalars whose key matches the secret key
  pattern; replaced by the existing `[REDACTED]` marker.

### 3.6 Web views

New views live beside the existing ones in `apps/web/src/modules/settings/`, use `@/ui` primitives,
DESIGN.md tokens and daisyUI classes, reuse `YamlViewer` for all YAML, and follow DESIGN.md §
Empty, loading and diagnostic states. Each fetches on mount and on a Refresh action; nothing streams.

- **General** — runtime grid; dependency table with copy-fix buttons; env table grouped by category,
  name filter, show-unset toggle, secret badge.
- **Status** — summary chips, All / Needs attention filter, card grid; each card: state badge,
  metrics, remedy with copy, JSON inspect dialog (copy), link when `link` is set.
- **Config** — today's global/project file switch (unchanged) + an "Effective values" table.
- **Decisions** — left list grouped by file (filter), right detail: question, answers with fallback
  marked, parameters, collapsible maker instructions, Raw YAML dialog, reliability KPIs and a
  "View invocations" link into Observability → Decisions filtered by decision id.

### 3.7 Tests (failure cases first)

Failure list written before code, each a focused test in its workspace:

1. a secret env var or inline config secret appears in any settings response body;
2. an unregistered `SPUR_*` read in product code;
3. a collector that times out drops its card instead of returning `unavailable`;
4. the envelope a CLI `--json` emits differs from the card the server returns for the same input;
5. a key set in both layers is attributed to the wrong layer; env overrides not attributed to `env`;
6. `/board/settings/general|config|unknown` resolve to the wrong tab; the tab order drifts;
7. a version probe hangs past its deadline.

E2E: `apps/web/tests/settings-tabs.heavy.test.ts` — production-shaped Board build
(`buildBoardToTemp`, `serveBoard`, `launchBrowser`) with a seeded project whose env and config carry
a known fake secret; opens all six tabs, uses the Status attention filter, opens a JSON and a Raw
YAML dialog, asserts no console errors and that the seeded secret appears in neither DOM nor any
captured response, and writes one screenshot per tab under the heavy-run artifact directory.

## 4. Contract and compatibility

- All new endpoints are GET, read-only, project-scoped through the server context; without a
  context they return empty-but-valid payloads (same posture as `EMPTY_BOARD_CATALOG`).
- Errors: a collector failure becomes a card/field in state `error` with a bounded message; the
  endpoint itself returns 200 unless the request is malformed.
- CLI `--json` changes are additive keys only; text output is unchanged.
- URL compatibility: `/board/settings/general` changes meaning (§3.1); `/board/settings/agents` and
  `/workflows` are unchanged; `RETIRED_ROUTES` `teams → /board/settings/agents` is unchanged.
- OpenAPI is regenerated from the contract; the contract-drift check covers the new routes.

## 5. Tradeoffs and open questions

- **`general` meaning swap vs new id `system`.** Operator ask is the swap (recommended: follow it,
  with the recorded DESIGN.md exception). `system` avoids the exception but contradicts the ask.
- **Version probes** execute child processes, which `self status` deliberately avoids. They run only
  on the server's General endpoint with deadlines and a cache, never inside `self status`.
- **Status scope.** Cards cover self sections + agent + decision only. Prototype cards for
  task/feature/workflow/rule/history/projects/mcp/builder that are not already a self section wait
  for follow-up feature O and its operator consent.
- **Reliability** reuses the existing reader rather than a new query; if the ledger is empty the
  panel says so.
- **Not adopted from the prototype:** its Workflows summary (operator decision) and its mock data.
  Stitch MCP was not used; the prototype is the visual reference.
