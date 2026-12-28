---
kind: design
title: Decision catalogs and the `spur decision` noun
status: implemented
created_at: 2026-10-06
updated_at: 2026-12-19
related: [ADR-134, ADR-125, ADR-113, feature D961, feature D9611, workflow-catalogue-refactor.md]
tags: [decision, workflow, cli, config]
---

# Decision catalogs and the `spur decision` noun

## 1. Issue and scope

Spur makes AI classifications in three places today, all inline `decide` actions in
`config/workflows/task-pipeline.yaml` (`task-triage`, `failure-class`, `review-failure-class`).
Their vocabulary, threshold and fallback live inside workflow YAML. Operators cannot list them,
inspect them, or run them outside a pipeline run.

Feature D961 makes `@gobing-ai/ts-ai-decision` catalogs the single source of truth for these
decisions. It adds a standalone `spur decision` noun (`list`, `show`, `run`, `status`) and lets
the operator choose the DecisionMaker per decision point in the global config.

Adoption is staged. Feature D961 does not touch any workflow. Its purpose is to let operators
measure DecisionMaker reliability on real decision points. Child feature D9611 owns all workflow
replacement. It is postponed until that reliability is established, and then proceeds one
decision point at a time. D9611 is done (2026-10-19): shipped workflows now call catalog decisions,
and no inline `decide` remains in `config/workflows/`.

**In scope (D961):**
- The four verbs.
- The `config/decisions/` SSOT and shipping it in the tarball. This includes catalog entries for
  the three existing decision points, so they can be measured with `spur decision run`.
- Layered runtime resolution.
- The `decisions` config section, with `paths`, a global `maker` and per-decision `makers`.
- Task 1100 adds the `log` key: `full` (default) \| `metadata` \| `off` — the decision-log write
  mode (see `docs/design/decision-observability-and-adoption.md` §3.5).
- Owner docs.

**Deferred to D9611:** migrating `decide` to catalog references and replacing every shipped workflow
decision point (§3.5).

**Out of scope:**
- Outcome history, i.e. a store of past decision results.
- Per-decision model selection in config.
- Server, oRPC and Board surfaces.
- Upstream package changes.
- Migrating `workflows.hitlDecisionMaker` — done later as an in-development config-surface consolidation: the singular `workflow` section merged into `workflows` (`workflows.hitlDecisionMaker`).

## 2. Context and constraints

- **Upstream:** `@gobing-ai/ts-ai-decision`, pinned in the root catalog, supplies the API:
  - `createDecisionHub` and `DecisionHub`, with `list`, `describe`, `decide` and `loadFile`.
  - `DecisionMakerRegistry`, whose 0.9.1 built-ins are `typesafe`, `kev-local`, `llm-agent`,
    `fm-local`, `laya-local`, `clef`, `gemini` and `openai`, narrowed by `builtins.only`. Every
    decision name (`DecisionMaker`, `DecisionProvider`, `createDecisionMaker`, the error taxonomy)
    comes from this package; `@gobing-ai/ts-ai-runner` keeps only the coding-agent seam.
  - `loadDecisionCatalog` and `renderQuestion`.

  A catalog loads all-or-nothing, and duplicate ids across catalogs throw. Every result has the
  shape `{id, type, value, confidence, source: model|default, reason, maker, durationMs}`.
- **ADR-125 `decide`:**
  - `runDecide` in `packages/app/src/workflow/decide.ts` redacts evidence and bounds it with
    `redactAndBound(…, 2000)`.
  - The default `minConfidence` is 0.8.
  - It writes a frozen schemaVersion-1 `resultFile` row.
  - It is gated by `workflows.decideDecisionMaker`, which defaults to false. With it on,
    `decisions.disabled` (task 1723) lists single ids that still take their fallback without a call.
  - The inline driver (`inline-run-setup --decide`) and the engine share one runner. That parity
    must survive the change.
- **ADR-113:** workflows resolve in layers:
  1. project `.spur/workflows`
  2. registered `workflows.paths`, which accepts `bundled:` entries
  3. shared `bundledConfigRoot()/workflows`, found with no config

  The operator's global config today carries an absolute path,
  `/Users/robin/node_modules/@gobing-ai/spur/config/workflows/`. It goes stale on reinstall or
  relocation, and the shared layer already makes it unnecessary.
- **Bundling:** `packages/app/src/builder/bundle-config.ts` copies all of `config/` into the package.
  `apps/cli/package.json` already ships `config` and `schemas`.

## 3. Solution

### 3.1 Catalog SSOT and shipping

- Catalogs live in `config/decisions/*.yaml` and follow upstream format version 1. Pipeline
  decisions go in `config/decisions/task-pipeline.yaml`, one file per owning workflow.
  - `gates.yaml` carries `gate-evidence`; `idea-pipeline.yaml` `idea-recommendation` and
    `needs-design`; `history-anatomy.yaml` `anatomy-validation-verdict`; `task-pipeline.yaml`
    `failure-class`. The workflow audit that maps them to steps is
    `decision-observability-and-adoption.md` §4.

    Current state (2026-11-13). The review lane is a deterministic diffstat rule with no
    decide call (docs/tests-only → fast; sensitive or >400 lines → safety; else standard); the
    paragraph below is the 2026-10-19 history. The pipeline's lane decision was
    `task-semantic-risk` (noul, fallback `true`; `false` projects the fast lane) and its
    gate-failure decision is `failure-class`. `task-triage` (low/standard/high) was replaced
    because 36 real calls accepted twice at 0.07–0.45 confidence while duplicating the
    deterministic pre-guard, and `review-failure-class` was retired after 15/15 runs answered
    its fallback. `failure-class` now declares `skipWhenEvidenceEmpty`, so a green gate's 0-byte
    errors file costs no maker call. Since task 1723 its evidence is `<wbs>-test-gate.errors`: the red
    gate's own error lines, written by the quality gate and capped at 1,900 characters.
    `.findings` keeps the `path:line` anchors for the repair hop only.
  - `maker-liveness.yaml` carries `maker-liveness`, served by exactly one caller: `spur decision
    status --probe` (§3.4). It declares `minConfidence: 0` because the probe asks whether the maker
    *answered*, not whether the answer was good — a working maker reporting low confidence must not
    read as a dead one. No workflow may reference it, and it ships no parameters: the maker is
    asked its `description`, with the probe text as `state.input`.
  - Shipped decisions keep the question in `instructions` (or `description`) and never embed
    `${params.instructions}`: ts-ai-decision 0.9.13 and later sends caller evidence as
    `state.input` for `choice`, `score` and `noul` alike, as Jev specifies
    (<https://docs.typesafe.ai/primitives>). A question may name the evidence as `` `input` ``.
- `bundle-config.ts`:
  - `schemaFor()` gains a `decisions/` mapping, so the bundled copy carries `$schema`.
  - The upstream `decision-catalog.schema.json` is copied into `apps/cli/schemas/`.
- No change to `files` is needed, because the existing `config` entry already ships the folder.

### 3.2 Layered resolution

`DecisionCatalogResolver` lives in `packages/app` and mirrors `workflow-resolver.ts`:

| Layer | Source | Config needed |
| --- | --- | --- |
| project | `<cwd>/.spur/decisions/*.yaml` | none |
| registered | `decisions.paths[]` (absolute, project-relative, or `bundled:<sub>`) | optional |
| shared | `bundledConfigRoot()/decisions/*.yaml` | none |

- **Winner selection:** for each catalog file basename, the first layer wins, as with workflows.
  This happens before the hub loads, because the hub throws on duplicate ids.
- **Duplicate ids:** the same id appearing in two *different* winning files is reported as a
  catalog error. That error fails `status`, and fails any `run` or `decide` of that id.
- **Load failures:** a catalog that fails to load is reported per layer and skipped. Other
  catalogs still serve.
- **Config shape:** see §3.6. Inside this repo, `config/decisions` resolves through the shared layer during source
  runs, the same way workflows do.

### 3.3 One decision service

`DecisionService` in `packages/app` owns the hub's lifecycle:
- It resolves catalogs, builds `createDecisionHub` with the default maker registry, and caches the
  result per process.
- It exposes `list()`, `describe(id)`, `decide(id, input)` and `status()`.
- It resolves the effective maker per decision (§3.6) and returns the selecting source with it.
- It never reads `workflows.decideDecisionMaker`. That switch governs only the workflow `decide`
  action. `spur decision run` is an explicit operator call whose purpose is measuring reliability.
- It constructs makers lazily, so `list`, `show` and `status` never build one.
- It **releases what its resolved makers own** in `dispose()`, which delegates to
  `registry.dispose()` (a `laya-local` maker owns a loaded ONNX agent; an unresolved factory is
  never run just to be disposed). `disposeDecisionServices()` releases every cached service and is
  called once at the Spur process boundary (`runCli`). A disposed service stays usable — the next
  ask rebuilds the maker.

Today the CLI is the only consumer. In D9611 the workflow action calls the same service, so neither
builds its own hub.

### 3.4 CLI contract (`apps/cli/src/commands/decision.ts`)

| Verb | Behavior | Exit |
| --- | --- | --- |
| `list [--layer <l>] --json` | id, type, description, catalog file, layer | 0; 1 on an invalid `--layer` |
| `show <id> --json` | full entry: type, choices/criteria, parameters, fallback, minConfidence, model, catalog, layer, plus the effective maker and its source. Never constructs a maker | 0; 1 if unknown id |
| `run <id> [--param k=v]… [--evidence <file>]… [--maker <name>] --json` | validates params, redacts and bounds evidence, calls the effective maker, prints the result. Never writes a workflow result file | 0 for every backend outcome (accepted, low-confidence, no-backend, timeout, error) |
| `status --json` | configured default maker, per-decision effective maker and source, registered makers, per-layer catalog counts and load errors, duplicate ids, then the readiness marks: per maker registration, the config key naming it, how many decisions it serves and its recorded evidence; per decision the same evidence; plus the additive `nounStatus` readiness card (A86) | 0 when clean; 1 on any catalog or maker-config error |
| `status --probe` | as `status`, plus one liveness decision (`maker-liveness`) served per distinct registered effective maker, reported as a `PROBE` column and streamed to stderr. Never constructs a maker without the flag, never changes the exit code, writes no decision log row and emits no event. `--probe` with `--reliability` is refused | 0 on a completed report, whatever the probe outcomes; 1 on a catalog or maker-config error |

- `run` exits 1 for caller mistakes, and only those: an unknown id, a missing or invalid
  parameter, an unknown or unregistered maker (from the flag or from config), or an unreadable
  evidence file. All are rejected before any backend
  call.
  `status --probe` reports a maker that falls back as data (feature D96111); only an unresolvable
  liveness id or an unknown maker is a caller mistake there.
- The human output is one line per result. `status` renders a sectioned readiness report
  (`decision-observability-and-adoption.md` §3.4.1): one status line, errors, then aligned
  `Makers` and `Decisions` tables and a `Catalog` block, with `✓`/`✗` glyphs and `—` for empty
  cells. `run` keeps one line per result. `--json` uses the standard output envelope.
- The `sp:spur-cli` reference `references/decision.md` lands in the same change, per the parity
  rule.

### 3.5 `decide` migration (deferred to feature D9611)

This section records the intended D9611 shape. Feature D961 implements none of it.

D9611 runs gradually:
- It covers one decision point per slice: `task-triage`, `failure-class`, `review-failure-class`,
  then any later ones.
- Each slice lands only with recorded `spur decision run` evidence for its effective maker.
- The end state is that no shipped workflow declares an inline decide.


The `decide` options become a union.

**Catalog form (new):**
```yaml
- kind: decide
  options:
      decision: task-triage            # catalog id
      params: { wbs: '${vars.wbs}' }
      evidence: [.spur/run/${vars.wbs}-diffstat.json, '${vars.taskSpecPath}']
      resultFile: .spur/run/${vars.wbs}-triage.decision
```

**Inline form (deprecated):**
- It is accepted for one release.
- Composition lint and the runner emit a deprecation warning naming the replacement catalog id.
- It is removed in the following release.

**How `runDecide` changes:**
- It calls `DecisionService.decide`.
- Evidence is redacted and bounded exactly as today, then passed as `${params.evidence}`.
- It maps the hub result onto the unchanged schemaVersion-1 row:
  - `method` takes the catalog `type`.
  - `backend` takes `maker`.
  - `degraded` is `source === 'default'`.
  - `reason`, `confidence`, `evidenceDigest` and `durationMs` carry through.
- Guards keep reading the same file.

**The three shipped decisions** move into `config/decisions/task-pipeline.yaml`:
- Their choices and fallbacks are unchanged: `standard`, `fix`, `fix`.
- The catalog sets `defaults.minConfidence: 0.8`, keeping today's threshold over upstream's 0.7
  default.

**Optional catalog fallback (D96113 1590).** A catalog layer wins per file basename, so a project
override that replaces `task-pipeline.yaml` cannot define a decision it never heard of. A decide
action may therefore declare `optionalCatalogFallback: <literal>`: when its id is absent from every
loaded layer — or the decision service is unavailable — the action writes a degraded row with
`value: <literal>`, `reason: missing-catalog` and `invocationId: null` instead of failing the
pipeline. Composition lint tolerates the absent id only for such an action. Invalid definitions
and non-decidable types still produce diagnostics, and actions without the option keep strict lookup.

The shipped instance is `task-evidence-support`, run by the review state as an opt-in shadow
(`verificationEvidenceShadow`, off by default) after the review verdict and approval folds, with
its row read by no lifecycle guard. The candidate is the first evidenced PARTIAL row from a typed
verdict bound to the current review capture. Each shadow attempt clears the previous result before
calling the decision, and an action failure leaves the decision unavailable while deterministic routing continues.
Extract this policy into a shared `task-verification.yaml` when
a second verification consumer needs it or verification grows several independently evaluated
decisions.

### 3.6 DecisionMaker selection in config

```yaml
# ~/.config/spur/config.yaml (documented in the shipped config/config.global.yaml)
decisions:
    paths: []                # optional extra catalog folders (registered layer)
    maker: kev-local         # KEV_BASE_URL and optional KEV_API_KEY are environment variables         # default DecisionMaker for every decision point (1559)
    makers:                  # per-decision-point overrides
        failure-class: laya-local
```

The effective maker is resolved per call. The first source that is set wins:

| # | Source | Reported source |
| --- | --- | --- |
| 1 | `spur decision run --maker <name>` | `flag` |
| 2 | `decisions.makers.<id>` | `config-decision` |
| 3 | `decisions.maker` | `config-default` |
| 4 | catalog `decisions.<id>.maker` | `catalog-decision` |
| 5 | catalog `defaults.maker` | `catalog-default` |

- **Why operator config outranks the catalog:** the catalog ships with the package and cannot know
  which backends a machine has. For example, `laya-local` needs `LAYA_MODEL_DIR` pointing at an
  exported ONNX model plus the optional `onnxruntime-node` peer.
- **Unregistered maker names:** a name not in the `DecisionMakerRegistry` is a config error.
  `status` reports it, and `run` exits 1 before any backend call. It never falls back silently.
- **Merge order:** a project `.spur/config.yaml` may override these keys through the normal A4
  merge.
- **Existing configs:** `init` never overwrites an existing global config. Operators add the keys
  by hand, and until then the catalog maker applies, which `status` shows as `catalog-*`.

### 3.7 Registered makers

Spur registers **every** `@gobing-ai/ts-ai-decision` 0.9.1 built-in lazily through
`builtins.providerOptions` + `builtins.env`; Spur owns no factory of its own. `builtins.only` is
deliberately omitted (1559 R1), so the inventory never shrinks with credentials. One helper
(`buildRegistry` in `packages/app/src/decision/decision-service.ts`) builds both the serving
registry and the probe registry, so registration and readiness cannot drift apart.

- **Registered:** `typesafe`, `kev-local`, `llm-agent`, `fm-local`, `laya-local`, `clef`, `gemini`,
  `openai`. Registration is static and lazy — no factory runs, no network, no filesystem read — so a
  built-in stays discoverable and selectable even when its prerequisites are missing.
- **Registration is not readiness.** A maker whose prerequisites are absent fails at construction and
  the hub reports `no-backend`; the decision serves its declared fallback. `status` reports the
  static prerequisites separately (1560 owns that surface).
- **Implicit floor:** `kev-local` (1559 R2). It applies only when no flag, config or catalog source
  names a maker; `typesafe` is no longer an implicit default and nothing special-cases it.
- **Credentials are environment-only**, read by the upstream built-ins from the injected `env`.
  Spur passes `clef.apiToken: CLOUDFLARE_AUTH_TOKEN ?? ''` so the upstream `CLOUDFLARE_API_TOKEN`
  fallback cannot silently enable `clef`: `''` is not nullish, so it reads as missing.
- **Model:** the driver defaults to `clef-flash`; a catalog `model` (or an `ask({ model })` call)
  selects `clef` instead. Per-decision model selection in config stays out of scope (§1).
- **`typesafe`** reads its key from `TYPESAFE_API_KEY` and the model
  it serves from the SDK's `TYPESAFE_DEFAULT_MODEL` (absent, `jev-latest`;
  `node_modules/@typesafe-ai/sdk/dist/index.mjs:552`) — both process env, never config. Do not pin it
  with a catalog `model:` field: the hub forwards that field to whichever maker runs as the per-call
  `model` (`packages/app/src/decision/decision-service.ts:459`), and `ts-decision-clef` would read it
  as its own selector. Activation and redaction:
  [CLI contracts](cli-contracts.md#optional-decisionmaker-for-executed-hitl-actions) (task 1436).
- **`gemini` and `openai`** follow the same gated pattern over `@gobing-ai/ts-decision-gemini` and
  `@gobing-ai/ts-decision-openai`: each registers only when its key is set (non-empty) —
  `GEMINI_API_KEY` / `OPENAI_API_KEY` — and the value is passed explicitly as the driver's `apiKey`.
  Models are fixed by the drivers (`gemini-decision-1`, `gpt-6-luna`); request timeout is the
  driver default (30 s), also under the probe.
- **`laya-local` is self-loading.** 0.9.1's `createLayaProvider({ modelDir })` loads its own agent
  from an exported ONNX directory over a vendored `laya-ts`, through the optional
  `onnxruntime-node` peer. Spur declares that peer in `optionalDependencies` (root catalog,
  `apps/cli` for the published bundle, `packages/app` for the isolated-linker peer) and leaves it
  out of `trustedDependencies`. An incomplete model dir, or an install without the peer
  (`--no-optional`), or the compiled binary — where nothing sits beside the executable — makes the
  factory throw, which the hub reports as `no-backend`.
- **Failure taxonomy:** a malformed account id or an unreachable host is a driver error, so the
  hub maps it to the declared fallback with `reason: no-backend` (construction) or per the error
  taxonomy (transport). It never throws and never escapes the fallback contract.

## 4. Contract and compatibility

- **Workflows:** no shipped workflow or `decide` behavior changes in D961 (feature D961 R10).
- **resultFile rows (D9611):** schemaVersion stays 1, and the field set is unchanged.
- **Inline options (D9611):** these keep working for one release, with a warning.
- **Public surface:** the new noun has operator consent through the feature D961 idea. No existing
  noun or verb changes.
- **Config:** the whole `decisions` section is optional and additive, and an absent section is
  valid. The shipped `config/config.global.yaml` documents it.
  Operators may delete the absolute `workflows.paths` entry, since the shared layer covers it.
- **Dependency:** `@gobing-ai/ts-ai-decision` is added to `packages/app` through `catalog:`.
  `ts-decision-clef`, `ts-decision-gemini`, `ts-decision-openai`, `ts-decision-fm` and
  `ts-laya-mlx` are retired and gone: their makers are built into `ts-ai-decision` 0.9.1.
  `onnxruntime-node` is an optional dependency through one root catalog entry, referenced from
  `optionalDependencies` in both `apps/cli` and `packages/app` (about 307 MB unpacked; skip it with
  `--no-optional` / `--omit optional`).
- **Plugin standalone rule:** `plugins/sp` scripts must not value-import the package. The inline
  driver reaches it through the app service only, as `--decide` does today.

## 5. Tradeoffs and open questions

### Deviations from the original proposal

| Proposal | Design | Reason |
| --- | --- | --- |
| Noun converts non-deterministic decisions into deterministic ones | Decisions are *total*: closed vocabulary, declared fallback, recorded outcome. Fully deterministic only with the switch off | A model answer is not reproducible. Overclaiming determinism would hide real variance from operators |
| Runtime relies on a new `decisions` config section pointing at the installed package | The shared layer auto-finds `bundledConfigRoot()/decisions`. `decisions.paths` is optional, for extra catalogs | An absolute path into `node_modules` breaks on reinstall, upgrade or relocation. The operator's current `workflows.paths` shows the failure mode |
| Add a CLI noun | Noun first, with catalog entries for existing decision points. All workflow replacement is centralized in D9611 and done gradually | Maker reliability is still unproven. Pipeline routing must not depend on it until `spur decision run` evidence exists (operator decision, 2026-10-06) |
| (not specified) | Global `decisions.maker` plus per-decision `decisions.makers.<id>` | The operator chooses the maker per decision point, which the catalog cannot know (operator request, 2026-10-06) |
| `status` (unspecified) | Readiness: switch, makers, per-layer load errors, duplicate ids | Outcome history needs a store and retention policy. It is deferred (I11) |
| Add the folder to the tarball | No `files` change; add the `schemaFor` mapping and ship the schema | `bundle-config.ts` already copies all of `config/` |

### Risks and open questions

- **Parameterless decisions on the `typesafe` backend (found 2026-10-11, fixed upstream, released).**
  The hub sends `state: null` when a decision declares no parameter beside `instructions`, the SDK drops
  the null field, and TypeSafe answers `422 state: Field required` — which the hub maps to reason
  `error`, so `maker-liveness`, `needs-design` and `idea-recommendation` silently fell back on the
  **shipped default maker** (`config/config.global.yaml: decisions.maker: typesafe`). Fixed in
  `ts-libs` (`typesafe-driver`: the same null→`''` mapping the laya and fm drivers already apply) and
  released well before the current catalog pin (`package.json:33` — `0.9.1`, past the `^0.5.23`
  release that carried it), so this repository no longer carries the behaviour. HITL gates were
  unaffected: they always pass a non-null state (`{actions,node}`, the evidence payload, or
  `gate-evidence`'s prompt+evidence+node). Re-check with
  `spur decision run needs-design --maker typesafe --json` → `source: model`.

- **Bundle size:** `onnxruntime-node` cannot be bundled — its import is computed at runtime, so a
  compiled binary simply degrades `laya-local` to `no-backend`. `bun build --target=bun` inlines the
  vendored `laya-ts`, so `build:bundle` needs no `--external` for it.
- **Evidence mapping:** passing evidence as one `params.evidence` string matches today's prompt
  shape. Per-file params are deferred until a decision needs them.
- **Outcome history** for drift and calibration analytics is deferred to a follow-up feature.

## 6. D9612 maker adoption (implemented 2026-12-08 by task 1559)

D9612 extends this service and registry; §3.7 above states the implemented behaviour and the sections
before it describe the surface as it ships. See
[the plan](../plans/2026-12-08-decision-adoption-brainstorm.md). Tasks 1560 (operational status) and
1561 (outcome-backed evaluation) carry the rest of D9612.

- Register all eight upstream built-ins lazily: `typesafe`, `kev-local`, `llm-agent`, `fm-local`,
  `laya-local`, `clef`, `gemini`, `openai`. Registration is not live readiness. Known makers missing
  prerequisites become unavailable backends with declared fallbacks; unknown names remain errors.
  Preserve the existing Cloudflare credential convention and never expose credential values.
- Prefer `kev-local` for the implicit Spur default and fresh scaffold configs. Preserve explicit
  flag, project/global config, per-decision and catalog choices in their documented precedence.
  Audit shipped catalog defaults separately from operator-authored defaults so a new installation
  actually selects Kev. Existing configured users receive migration guidance, not machine edits.
- Reuse upstream endpoint options and `KEV_BASE_URL`; caller-managed service is the initial mode.
  A missing service serves the declared fallback with an actionable `no-backend` reason. Selection
  implies no toolchain install, checkpoint download, process startup or hosted escalation.
- Preserve lazy list/show/status, upstream disposal, and source/bundle/compiled degradation checks.
- Preserve explicit upstream maker chains through the service: current effective-maker resolution
  reduces a chain to its first name. Keep the full ordered MakerRef for serving, report actual
  attempts additively, and advance only on backend failure, never low confidence. Do not invent chains.
- Installed 0.9.1 registry/hub source matched the upstream checkout byte-for-byte on 2026-12-08.
  Verify built exports and schemas before implementation; no version bump or checkout link is presumed.

This policy proposal does not establish Kev superiority. Reconcile normative ADR-123 default
wording before runtime divergence; retain optional workflow switches and authorization boundaries.
No new module boundary, dependency, transport or decision engine is proposed.
