---
schema_version: 1
name: Adopt the ts-libs 0.9.0 decision plane in packages/app
status: done
template: standard
created_at: 2026-12-03T04:48:15.549Z
updated_at: "2026-12-03T08:51:07.879Z"

priority: P1
estimate_hours: 8
feature_id: P12
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1529. Adopt the ts-libs 0.9.0 decision plane in packages/app

### Background

Commit `48107b686` bumps the ts-libs catalog to `0.9.0`. It touches root `package.json`, `bun.lock`, and `packages/app/package.json`, where it drops `ts-decision-clef`, `ts-decision-gemini`, `ts-decision-openai` and `ts-laya-mlx`. ts-libs `0.9.0` is published: commit `18ef019d`, and npm `latest` for `@gobing-ai/ts-ai-decision` is `0.9.0`.

The bump does not build. `@gobing-ai/ts-ai-runner@0.9.0` no longer exports the decision plane. Its CHANGELOG (`/Users/robin/xprojects/ts-libs/CHANGELOG.md:15-38`) moves every decision name into `@gobing-ai/ts-ai-decision`.

Consumers found on 2026-12-02:

- **Imports of decision names from `ts-ai-runner`** (6 source files, 6 test files):
  - `packages/app/src/workflow/decide.ts:1`
  - `packages/app/src/workflow/decision-hitl-responder.ts:2,325-326`
  - `packages/app/src/workflow/builtins.ts:3`
  - `packages/app/src/workflow/actions/decide.ts:3`
  - `packages/app/src/services/workflow-service.ts:3`
  - `packages/app/src/decision/decision-service.ts:11,17` (`:11` is `LayaLocalDriverOptions`, gone in 0.9.0)
  - tests: `packages/app/tests/workflow/{decide,decision-hitl-responder,decision-gate-catalog,decision-evidence}.test.ts`, `tests/workflow/actions/decide.test.ts`, `tests/services/workflow-service.test.ts`
- **Imports of retired packages:**
  - `decision-service.ts:18-20` (clef, gemini, openai)
  - `decision-service.ts:165-172` (dynamic `ts-laya-mlx`)
  - `tests/workflow/actions/decide.test.ts:3` (clef)
- **The default maker.** `decision-hitl-responder.ts:326` calls `createDecisionMaker({ timeoutMs: 15000, maxRetries: 0 })`. In 0.9.0, `createDecisionMaker` with no `provider` throws (`dist/contract/decision-maker.d.ts:57-59`), and `timeoutMs`/`maxRetries` now belong to `TypesafeProviderOptions` (`dist/providers/typesafe.d.ts:9-16`). `apiKey` is required there and explicit.
- **The registry.**
  - `decision-service.ts:292-300,413-431` pass `builtins: { makerOptions, driverOptions }`; 0.9.0 takes `{ providerOptions, env }` (`dist/registry.d.ts:36-44`).
  - 0.9.0 pre-registers eight built-ins, including `clef`, `gemini`, `openai` and `kev-local` (`dist/registry.d.ts:18`).
  - Spur's `registerHostedMakers` (`decision-service.ts:777-795`) would throw "already-registered", and the env-gated "unregistered without credential" rule of `docs/design/decision-catalog.md` §3.6 would silently become "registered, fails at resolve".
- **laya-local.** 0.9.0 `createLayaProvider({ agent })` takes a caller-loaded laya-ts agent with no MLX bridge (`dist/providers/laya.d.ts:55-58`). Spur has no laya-ts dependency. Its whole MLX worker path loses its source package:
  - `ownLayaClient` and `bundledLayaWorkerScript` (`decision-service.ts:153-230`)
  - `packages/app/src/builder/bundle-laya-worker.ts`
  - the public `spur builder bundle-laya-worker` verb
  - the `build:bundle` step (`apps/cli/package.json:56`)
  - `scripts/spur-dev.ts`
  - builder tests (`apps/cli/tests/commands/builder/{artifacts.e2e,artifacts-transport,index,compile.e2e}.test.ts`, `packages/app/tests/builder/bundle-laya-worker.test.ts`)
  - envelope inventories (`apps/cli/tests/{json-envelope-inventory,output-envelope}.test.ts`)
- **Docs:** `docs/design/decision-catalog.md:248-325`, `docs/design/cli-contracts.md:1235`, `config/config.global.yaml:180`, and `plugins/sp/skills/spur-cli/references/{builder,decision,decision/lifecycle}.md`.

Scope boundary: plan C3 (`docs/plans/2026-12-02-capability-convergence-simplification.md:230-235`) keeps the three decision switches, the ADR-123 implicit default and the `decide` vocabulary unchanged until a re-plan against the new API. This task is the mechanical adoption that keeps current behavior. It is not the C3 re-plan.

ENVL: this task is the environment prerequisite for every task in the convergence batch (1510–1527), because the bump leaves `packages/app` failing to typecheck.

**Feature link (2026-12-02, operator directive):** linked to P12 (decision library served-model line) with `ac_altitude: task-local`. P12 R3 requires that callers of `@gobing-ai/ts-ai-decision` "compile and behave unchanged". The 0.9.0 release (1528) ships that library consolidated, and the Spur adoption (1529) is what keeps P12's logged-model path (`askWithMeta`, tasks 1466/1467) compiling on 0.9.0. No open feature owns ts-libs adoption itself.

**Upstream follow-ups (2026-12-02).** Agreed boundary: ts-libs owns provider readiness, and Spur owns policy and config mapping. Two ts-libs tasks were filed:

- ts-libs `0131`: a self-loading `laya-local` provider from an ONNX model directory.
- ts-libs `0132`: a side-effect-free `registry.configured()` with `builtins.only`, and a supervisable kev-local `onSpawn`.

Both shipped in ts-libs 0.9.1 (see the 0.9.1 corrections below), so the planned follow-up is folded into this task.

**Refine corrections (2026-12-02)** — ready-depth audit against the bumped tree (`bunx tsc --noEmit` in `packages/app`, 0.9.0 `dist/` sources, and a live probe of the 0.9.0 typesafe provider):

1. **Count.** There are 6 source files, not 5. `decision-hitl-responder.ts:2` also type-imports from the runner, and `decision-service.ts:11` imports `LayaLocalDriverOptions`, which 0.9.0 does not export. The list above is corrected.
2. **Environment masks R2.** Stale `packages/app/node_modules/@gobing-ai/{ts-decision-clef,ts-decision-gemini,ts-decision-openai,ts-laya-mlx}` 0.8.9 links survive the bump. They make the retired imports at `decision-service.ts:18-20` still typecheck. Plan step 1 now runs `bun install` and confirms the links are gone before any R2 claim.
3. **Default-maker design was unsafe.** A blank `apiKey` does not fail locally. It was probed against 0.9.0: the provider constructs, then the ask makes a network round trip to the TypeSafe API, sending the redacted evidence payload, and only then rejects with `DecisionAuthError` 403. Under 0.8.9 the missing key threw `DecisionConfigError` locally at the first ask, with no egress.
   - Callers: `decide.ts:121` (a factory throw becomes `no-backend`, and an ask rejection becomes `error` at `:189-198`). The responder sites at `decision-hitl-responder.ts:431,616` sit inside try blocks whose catches (`:452,:641`) map any throw to `provider-unavailable`.
   - R3/Design now return a maker whose provider rejects locally with `DecisionConfigError`. That keeps `error`, `provider-unavailable` and zero network calls exactly as in 0.8.9 (Q&A L3).
4. **typesafe must not be credential-gated.** 0.8.9 registered `typesafe` unconditionally. A missing key threw inside the lazy factory and the hub reported `no-backend`, and it is the ADR-123 implicit default. R4's "each only when its credential is set" applied to `typesafe` would turn that into an unknown-maker config error. R4 now registers typesafe always, as a lazy factory that throws `DecisionConfigError` on a missing key. Only clef, gemini and openai stay registration-gated.
5. **Probe budget.** In 0.8.9 `probeHub` passed `makerOptions.timeoutMs: PROBE_DRIVER_BUDGET_MS`, which reached the typesafe transport as well as fm-local. 0.9.0 `createDecisionMaker` has no `timeoutMs`. The probe now passes `typesafe: { timeoutMs }` and `fm-local: { requestTimeoutMs }`. `llm-agent` already defaults to 120 000 ms (`providers/llm-agent.js:43`).
6. **Clef credentials.** The upstream built-in reads `CLOUDFLARE_API_TOKEN`; Spur keeps its documented `CLOUDFLARE_AUTH_TOKEN` and passes credentials explicitly, so there is no conflict. `clefCredentials` changes its type from `ClefDriverOptions` to `ClefProviderOptions`.
7. **laya references the task missed** (now in R5/R6):
   - Compile/build: `packages/app/src/builder/compile.ts:28-32,93-125,243-254` (`LAYA_MLX_PACKAGE`, `layaMlxInstalled`, `patchLayaMlxSourceImport`, and the `UNUSED_LAYA_PEER` external). `@johnhenry/*` is absent from `bun.lock`, so the `--external @johnhenry/backend-webgpu` in `build:bundle` is dead as well. Also `packages/app/src/builder/index.ts:18,50-55`.
   - Tests: `packages/app/tests/builder/compile.test.ts:13-14,27,87-92`, `apps/cli/tests/commands/builder/compile.e2e.test.ts:63,103`, `packages/app/tests/decision/decision-service.test.ts:20-25`.
   - Other: the `apps/cli/src/index.ts:315` comment, `.gitignore:81-82` (`/apps/cli/worker`), and the `config/rules/strict/runtime-boundaries.yaml:93` allow-entry.
   - Docs: `docs/help/cmd_builder.md:104`, `docs/help/spur-cli-matrix.md:41`, `docs/help2/builder.md:12,99`, `docs/design/data-output-contracts.md:236`, `docs/design/cli-contracts.md:24,59,219`, `docs/design/harness-surface-governance.md:95,232,250`, `docs/design/decision-catalog.md:54,137,223,237`, `README.md:168`, `plugins/sp/skills/spur-cli/references/decision.md:164,212-214`, and `decision/lifecycle.md:117`.
   - Historical records (ADR-2384 text, `concrete-spur-self.md`, `downstream-tooling-absorption.md`, A93/A94 reports and feature) stay as written.
   - `packages/app/tests/builder/dependency-drift-check.test.ts:168-169` holds fixture strings only, not imports. It stays, and AC1's search excludes it.
8. **Help docs are hand-maintained**, not generated. `plugins/sp/tests/help-docs-parity.test.ts` gates `docs/help/**` and `docs/help2/**` against the live surface, so Plan step 6 edits the pages and matrix counts by hand.
9. **Concurrent work.** 1517 (todo) lists `bundle-laya-worker` among its 47 verbs to hide, and 1518 (todo) generates the spur-cli inventory. 1529 is their ENVL prerequisite and lands first. Whoever runs 1517 then drops the verb from its list (46 remain). There is no worktree or wip overlap (`git worktree list`: main only; no wip tasks).
10. **The bump is committed.** The original text called it uncommitted. It landed in `48107b686 build(deps): bump ts-libs catalog to 0.9.0` (`package.json`, `bun.lock`, `packages/app/package.json`). The wording above is corrected; R7's keep-as-is rule still applies.

**Refine corrections (2026-12-02, 0.9.1)** — re-audit after the operator moved the catalog to 0.9.1 (`92183e02f chore(project): upgarde project dependecies`; root `package.json:32-40`, `bun.lock`) and ran `bun install`:

11. **Target version is 0.9.1.** ts-libs `26bce3f0 chore(release): bump all packages to 0.9.1`, tag `@gobing-ai/ts-ai-decision-v0.9.1`, npm `latest` = `0.9.1`. The title still says 0.9.0; the CLI cannot rename a task. `(cd packages/app && bunx tsc --noEmit)` on 0.9.1 reports the same error set as on 0.9.0 (6 source + 6 test files).
12. **The stale links survive `bun install`.** `bun.lock` has no retired package. `packages/app/node_modules/@gobing-ai/{ts-decision-clef,ts-decision-gemini,ts-decision-openai,ts-laya-mlx}` are still symlinks into the `node_modules/.bun/*@0.8.9*` store, because `bun install` does not prune them, so they still mask R2. Plan step 1 unlinks those four symlinks: a non-recursive `rm` of the links only.
13. **laya-local comes back.** ts-libs 0131 shipped in 0.9.1: `createLayaProvider({ modelDir })` loads its own agent from an exported ONNX directory, over a laya-ts vendored inside `ts-ai-decision` (`#laya-ts` subpath import). `onnxruntime-node` is an optional peer (`ts-ai-decision/package.json` `peerDependenciesMeta`). The built-in is configured when `LAYA_MODEL_DIR` (or `providerOptions['laya-local'].modelDir`) is set (`dist/registry.js:93-107`). L1's condition ("unregistered until ts-libs ships a provider that loads its own agent") is met, so R4 registers `laya-local` when configured. The MLX worker path and the `bundle-laya-worker` verb are still removed: their source package stays retired.
14. **Bundle behaviour, probed.** A `bun build --target=bun` of a laya-local resolve inlines the vendored laya-ts (no `#laya-ts` left in the output). `onnxruntime-node` stays a computed runtime `import(ortSpec)`. An unusable model dir rejects with `DecisionConfigError` ("'rl_agent_config.json' is missing from …"), not a module error. A missing peer rejects with `DecisionConfigError` naming `onnxruntime-node` (`dist/providers/laya-loader.js:32-43`). `build:bundle` therefore needs no new `--external`. In the compiled binary (`builder build-cli`), nothing can sit next to the executable, so `laya-local` there always degrades to `no-backend` with that config error.
15. **ts-libs 0132 shipped.** `registry.configured()` is a pure static readiness query, and `builtins.only` takes `'configured'` or a name list (`dist/registry.d.ts`). `kev-local` counts as configured whenever `autoStart` is absent, so Spur must list names explicitly rather than pass `only: 'configured'`. That keeps `kev-local` out and `typesafe` always in.
16. **Typesafe now validates its key at construction.** `createTypesafeProvider` throws `DecisionConfigError` for a blank, whitespace or control-character key (`dist/providers/typesafe.js:28-30`; ts-libs `2bee6f5d`). The upstream fix removes correction 3's network leak. But a construction throw from `defaultDecisionMaker` would change `decide()`'s reason from `error` to `no-backend` (`decide.ts:121`). R3 keeps a local deferral: it catches the construction error and returns a provider that rejects with it at ask time.
17. **Clef token fallback.** The upstream clef spec falls back to `CLOUDFLARE_API_TOKEN` when `providerOptions.clef.apiToken` is nullish (`dist/registry.js:108-117`). Passing `apiToken: env.CLOUDFLARE_AUTH_TOKEN ?? ''` keeps Spur's documented variable as the only one honoured, because `''` is not nullish and is falsy, so it reads as missing. `registerHostedMakers` and `clefCredentials` are replaced by the upstream built-ins.
18. **`onnxruntime-node` becomes an optional dependency (operator decision, 2026-12-02).** It supersedes the no-dependency default of Q&A L5. Registry facts for `onnxruntime-node@1.31.1` (npm `latest`, queried 2026-12-02):
    - `os: [win32, darwin, linux]`; dependencies `onnxruntime-common`, `adm-zip` and `global-agent`.
    - About 307 MB unpacked, with prebuilt CPU binaries in the tarball.
    - A `postinstall` (`node ./script/install`) fetches only the optional GPU execution providers. Bun skips it unless the package is listed in `trustedDependencies`, so Spur leaves it untrusted.

    The ts-ai-decision peer range is `>=1.31.1`. The workspace uses the isolated linker (`node_modules/.bun` store), so the peer resolves for `@gobing-ai/ts-ai-decision` only when the workspace that depends on it, `packages/app`, declares it. The published bundle `apps/cli/spur.js` resolves it from the `@gobing-ai/spur` install. Both workspaces therefore declare it through one root catalog entry. Every global install of `@gobing-ai/spur` pulls the ~307 MB runtime unless the user passes `--omit optional` (npm) or `--no-optional` (bun).

### Requirements

- [x] R1. Every decision name (`DecisionMaker`, `DecisionProvider`, `createDecisionMaker`, `DecisionTimeoutError`, `DecisionConfigError`, other errors and validators) is imported from `@gobing-ai/ts-ai-decision`. This covers 6 source files (including the type imports at `decision-hitl-responder.ts:2` and `decision-service.ts:11`) and 6 test files. `rg "from '@gobing-ai/ts-ai-runner'" packages apps` keeps only the coding-agent seam (`loadAgentSpecs`, `AgentSpec`, `AiRunner` and the turn driver).
- [x] R2. With the four stale 0.8.9 links unlinked, no source, test, script or config imports or resolves `@gobing-ai/ts-decision-clef`, `ts-decision-gemini`, `ts-decision-openai`, `ts-decision-fm` or `ts-laya-mlx`.
- [x] R3. `defaultDecisionMaker()` keeps its 0.8.9 outcomes and makes no network call without a valid key:
  - It builds `createTypesafeProvider({ apiKey: getEnvVars().TYPESAFE_API_KEY ?? '', timeoutMs: 15000, maxRetries: 0 })`. A hang rejects with `DecisionTimeoutError`, which `decide.ts:189-198` classifies as `timeout`.
  - If construction throws, which 0.9.1 does for a blank or unsafe key, it returns a maker over `{ name: 'typesafe', ask: () => Promise.reject(error) }`. `decide()` then reports `degraded: error`, and the HITL responder's catches report `provider-unavailable`.
- [x] R4. Registry readiness follows `decision-catalog.md` §3.6 over the 0.9.1 built-ins. One helper builds both the service registry and the probe registry:
  - `typesafe`, `llm-agent` and `fm-local` are always registered. A missing key still makes the typesafe factory throw `DecisionConfigError`, which the hub reports as `no-backend` (ADR-123 implicit default).
  - `laya-local`, `clef`, `gemini` and `openai` are registered only when a static readiness check (`configured()`) reports them ready. `clef` reads only `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AUTH_TOKEN`; the upstream `CLOUDFLARE_API_TOKEN` fallback is blocked.
  - `kev-local` is never registered (C3).
  - The probe passes `typesafe: { timeoutMs: PROBE_DRIVER_BUDGET_MS }` and `fm-local: { requestTimeoutMs: PROBE_DRIVER_BUDGET_MS }`.
  - `registerHostedMakers` and `clefCredentials` are deleted.
- [x] R5. Remove the MLX laya path and the public `spur builder bundle-laya-worker` verb (consent granted, Q&A L1):
  - `decision-service.ts:153-230`, plus the `ownLayaClient`, `ownedLayaClients` and `layaWorkerScript` members.
  - `packages/app/src/builder/bundle-laya-worker.ts` and its test, and the compile-time MLX handling in `compile.ts` (`LAYA_MLX_PACKAGE`, `layaMlxInstalled`, `patchLayaMlxSourceImport`, `UNUSED_LAYA_PEER` and their externals) with its `builder/index.ts` exports.
  - The verb registration (`apps/cli/src/commands/builder/build.ts:42,108-123`) and the `build:bundle` fragments (`bundle-laya-worker` and `--external @johnhenry/backend-webgpu`).
  - The `scripts/spur-dev.ts:15,105` entry, the `.gitignore:81-82` worker lines and the `runtime-boundaries.yaml:93` allow-entry.
  - The verb's tests and envelope-inventory rows, and the MLX cases in `compile.test.ts`, `compile.e2e.test.ts` and `decision-service.test.ts`.
  - `disposeDecisionServices` and `registry.dispose()` stay as the generic release path; a `modelDir` laya maker owns its loaded ONNX agent. Only the MLX wording of the `apps/cli/src/index.ts:315` comment changes.
- [x] R6. Current-state docs follow the code:
  - `decision-catalog.md`: the built-in list, plus §3.3 and §3.6 rewritten for `LAYA_MODEL_DIR` and the bundled optional `onnxruntime-node` dependency. Cover its install cost, `--no-optional` / `--omit optional` to skip it, and the compiled binary, which cannot load it.
  - Also the hosted-maker section (registration now through the upstream built-ins), the dependency section `:248-325`, `cli-contracts.md:24,59,219,1235`, `data-output-contracts.md:236`, `harness-surface-governance.md:95,232,250`, and the `config.global.yaml:180,183` comments.
  - `README.md:168`, `docs/help/{cmd_builder,spur-cli-matrix}.md` and `docs/help2/builder.md` (hand-edited; the parity test gates them).
  - The `spur-cli` `builder.md`, `decision.md` (`:164` laya now needs `LAYA_MODEL_DIR` and the peer, not Apple Silicon; `:212-214`) and `decision/lifecycle.md:117` references.
  - Historical records stay as written.
- [x] R7. `bun run spur-check` and `bun run build` pass on the 0.9.1 catalog. The committed `package.json` and `bun.lock` are the operator's bump, kept as they are; `onnxruntime-node` is added as an optional dependency (Q&A L5): one root `workspaces.catalog` entry `"onnxruntime-node": "1.31.1"`, referenced as `"catalog:"` in the `optionalDependencies` of both `apps/cli/package.json` and `packages/app/package.json`. It is not added to `trustedDependencies`.

### Acceptance Criteria

- [x] AC1 — Decision names resolve from ts-ai-decision (req: R1, R2)
  Given the 0.9.1 catalog with the four stale links unlinked, When `bun run typecheck` runs and `rg -n "ts-decision-|ts-laya-mlx" packages apps scripts config --glob '!**/node_modules/**' --glob '!**/dependency-drift-check.test.ts'` runs, Then typecheck passes, the search prints nothing, and every remaining `from '@gobing-ai/ts-ai-runner'` hit in `packages apps` imports only coding-agent seam names.
- [x] AC2 — Default maker keeps its timeout and missing-key outcomes without egress (req: R3)
  Given a TypeSafe provider whose fetch never resolves, When `decide()` runs through `defaultDecisionMaker`, Then the result is `degraded` with reason `timeout`. And given no `TYPESAFE_API_KEY` and a counting fetch stub, When `decide()` and the HITL responder run through `defaultDecisionMaker`, Then `decide()` reports `degraded: error`, the responder reports `provider-unavailable`, and the fetch stub records zero calls (`packages/app/tests/workflow/decide.test.ts`, `packages/app/tests/workflow/decision-hitl-responder.test.ts`).
- [x] AC3 — Registry readiness matches §3.6 (req: R4)
  Given an injected env with no maker credentials, When `DecisionService` reports `registeredMakers`, Then:
  - it lists `typesafe`, `llm-agent` and `fm-local`, and none of `laya-local`, `clef`, `gemini`, `openai` or `kev-local`;
  - a `typesafe` decision degrades with `no-backend`, and `--maker gemini` is the existing unknown-maker config error.

  Given `GEMINI_API_KEY`, or `LAYA_MODEL_DIR`, or `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AUTH_TOKEN`, Then the matching maker is listed. Given `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` only, `clef` is not listed (`packages/app/tests/decision/decision-service.test.ts`).
- [x] AC4 — The bundle builds without the MLX worker and laya-local degrades cleanly (req: R5, R7)
  Given the verb removal, When `bun run --filter @gobing-ai/spur build:bundle` and the builder e2e tests run, Then:
  - the bundle builds and no `apps/cli/worker/laya_worker.py` is produced;
  - `spur builder --help` lists no `bundle-laya-worker`;
  - `bun -e "await import('onnxruntime-node')"` succeeds from `apps/cli` and from `packages/app` without its postinstall having run; and with `LAYA_MODEL_DIR` pointing at a fixture directory that lacks `encoder.onnx`, a `laya-local` decision through the built `spur.js` degrades with `no-backend`, and its recorded error names the missing file, not an unresolved module (`apps/cli/tests/commands/builder/artifacts.e2e.test.ts`, `apps/cli/tests/commands/builder/compile.e2e.test.ts`).
- [x] AC5 — Gates pass on the adopted tree (req: R6, R7)
  Given the adoption, When `bun run spur-check` and `bun run build` run, Then both pass, including `plugins/sp/tests/help-docs-parity.test.ts` and the envelope-inventory tests.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:48:29.001Z

**L1 — laya-local under 0.9.0 (closed).** 0.9.0 dropped the MLX bridge. Options were (a) retire Spur's MLX laya path and the public `builder bundle-laya-worker` verb, (b) add laya-ts as a dependency, or (c) keep a no-op verb. (a) was chosen.

#### Q&A entry — 2026-12-03T05:00:02.767Z

**L1 resolved (operator, 2026-12-02).** Provider readiness belongs to ts-libs; Spur consumes only ready providers. Spur does not vendor or load laya-ts.

**Operator consent (2026-12-02): public verb removal granted.** `spur builder bundle-laya-worker` is removed because its source package, `ts-laya-mlx`, is retired.

**Superseded 2026-12-02 (0.9.1):** the statement "laya-local stays unregistered until ts-libs ships a provider that loads its own agent" is met by ts-libs 0.9.1 (0131). See L5.

#### Q&A entry — 2026-12-02 (refine, ready)

**L2 — registry built-ins (closed; revised for 0.9.1).** Spur registers an explicit `only` list. `typesafe`, `llm-agent` and `fm-local` are always on; `laya-local`, `clef`, `gemini` and `openai` are on only when `configured()` reports them ready. This keeps §3.6's "unregistered without credential" contract and keeps `kev-local` out until C3. `only: 'configured'` was rejected because it would register `kev-local` and drop the always-on `typesafe`. This replaces the 0.9.0 design of `builtins: false` with manual factories.

**L3 — missing `TYPESAFE_API_KEY` in `defaultDecisionMaker` (closed; revised for 0.9.1).** On 0.9.0 a blank key reached the TypeSafe API unauthenticated (a 403 after egress). 0.9.1 rejects it at construction, so the egress risk is fixed upstream. Spur still defers the construction error to ask time, because a throw from `defaultDecisionMaker` would change `decide()`'s reason from `error` to `no-backend` (`decide.ts:121`), a reason change that belongs to C3. The outcomes match 0.8.9: `decide()` reports `error`, the responder reports `provider-unavailable`, and nothing is sent over the network.

**L4 — typesafe registration (closed).** typesafe is always registered, never gated at registration. It is the ADR-123 implicit default, and 0.8.9 reported `no-backend`, not an unknown maker, when the key was missing.

#### Q&A entry — 2026-12-02 (refine, ready, 0.9.1)

**L5 — laya-local and `onnxruntime-node` (closed by the operator, 2026-12-02).** 0.9.1's `laya-local` loads an exported ONNX model from `LAYA_MODEL_DIR` through the optional peer `onnxruntime-node`, a native module that cannot be bundled.

- (a) Add no dependency and leave the peer to users. Superseded.
- (b) **Chosen by the operator, with new-dependency consent granted.** Declare `onnxruntime-node@1.31.1` in `optionalDependencies` through one root catalog entry, in both `apps/cli` (the published bundle) and `packages/app` (the isolated-linker peer). laya-local then works out of the box once `LAYA_MODEL_DIR` points at an exported model.

  Accepted costs (correction 18): about 307 MB unpacked on every global install that does not pass `--no-optional`, and no support in the compiled binary, where laya-local reports `no-backend`. It is not added to `trustedDependencies`.

**L6 — clef credential variable (closed).** Spur keeps `CLOUDFLARE_AUTH_TOKEN` as its only documented clef token, and passes `apiToken: CLOUDFLARE_AUTH_TOKEN ?? ''` so the upstream `CLOUDFLARE_API_TOKEN` fallback cannot silently enable clef. Adopting the upstream variable name would change the user-facing config contract, which is out of scope for a mechanical adoption.

### Design

- **Imports (R1).**
  - Change the module specifier to `@gobing-ai/ts-ai-decision`. Names stay the same except `DecisionDriver`, which becomes `DecisionProvider` (the alias still exists, but use the new name).
  - Rename the 0.8.9 `*DriverOptions` types to the 0.9.1 `*ProviderOptions` names. Drop `LayaLocalDriverOptions`.
  - The dynamic import at `decision-hitl-responder.ts:325` becomes `import('@gobing-ai/ts-ai-decision')`.
- **Default maker (R3, Q&A L3).**

  ```ts
  export async function defaultDecisionMaker(): Promise<DecisionMaker> {
      const mod = await import('@gobing-ai/ts-ai-decision');
      let provider: DecisionProvider;
      try {
          provider = mod.createTypesafeProvider({
              apiKey: getEnvVars().TYPESAFE_API_KEY ?? '',
              timeoutMs: 15000,
              maxRetries: 0,
          });
      } catch (error) {
          // 0.9.1 rejects a blank/unsafe key at construction; defer it to ask time so decide()
          // keeps reporting `error` (a throw here would become `no-backend`, decide.ts:121).
          provider = { name: 'typesafe', ask: () => Promise.reject(error) };
      }
      return mod.createDecisionMaker({ provider });
  }
  ```

  - `maker.driver` stays `'typesafe'` (`contract/decision-maker.js:40`).
  - The rejection lands where the 0.8.9 one did: `decide.ts:189-198` reports `error`, and the catches at `decision-hitl-responder.ts:452,641` report `provider-unavailable`. Nothing is sent over the network.
- **Registry (R4, Q&A L2/L4/L6).** One helper in `decision-service.ts` replaces the two duplicated constructions, in the constructor (`:281-300`) and in `probeHub` (`:410-435`):

  ```ts
  const ALWAYS_ON = ['typesafe', 'llm-agent', 'fm-local'] as const;
  const WHEN_CONFIGURED = ['laya-local', 'clef', 'gemini', 'openai'] as const;

  function buildRegistry(env: Record<string, string | undefined>, overrides: BuiltinProviderOptions = {}) {
      const providerOptions: BuiltinProviderOptions = {
          ...overrides,
          // `?? ''` blocks the upstream CLOUDFLARE_API_TOKEN fallback: Spur documents only AUTH_TOKEN.
          clef: { accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_AUTH_TOKEN ?? '' },
      };
      const ready = new Set(new DecisionMakerRegistry({ builtins: { providerOptions, env } }).configured());
      return new DecisionMakerRegistry({
          builtins: { providerOptions, env, only: [...ALWAYS_ON, ...WHEN_CONFIGURED.filter((n) => ready.has(n))] },
      });
  }
  ```

  - `BuiltinProviderOptions` is exported from `@gobing-ai/ts-ai-decision` (`dist/registry.d.ts:22`).
  - `configured()` is pure: it runs no factory and does no network or filesystem access, so building a throwaway registry costs nothing.
  - The service passes `env` from `getEnvVars()`, or the injected env in tests. The probe calls `buildRegistry(env, { typesafe: { timeoutMs: PROBE_DRIVER_BUDGET_MS }, 'fm-local': { requestTimeoutMs: PROBE_DRIVER_BUDGET_MS } })`.
  - Delete `registerHostedMakers`, `clefCredentials` and Spur's hosted factories.
  - A missing `TYPESAFE_API_KEY` makes the upstream typesafe factory throw `DecisionConfigError` (`missing()`), which the hub reports as `no-backend`.
  - `kev-local` is never listed (C3).
  - `registeredMakers: this.registry.names()` (`:696`) needs no change.
- **laya-local (R4/R5, Q&A L5).**
  - The upstream built-in reads `LAYA_MODEL_DIR` itself, so Spur passes no laya options.
  - `onnxruntime-node` is an optional dependency (correction 18):
    - Add the root catalog entry `"onnxruntime-node": "1.31.1"` (exact, per `bunfig.toml` `exact = true`), referenced as `"catalog:"` under `optionalDependencies` in `apps/cli/package.json` (the published bundle resolves it) and `packages/app/package.json` (it satisfies the isolated-linker peer of `@gobing-ai/ts-ai-decision` in source runs and tests).
    - Leave it out of `trustedDependencies`: the CPU binaries ship in the tarball, and the postinstall only fetches GPU providers.
  - Failures that still degrade:
    - An incomplete model dir fails construction with `DecisionConfigError`, so the factory throws and the hub reports `no-backend`.
    - A missing runtime (an install with `--no-optional`, or the compiled binary, where nothing sits beside the executable) rejects the first ask with `DecisionConfigError` naming the peer. The hub reports that as `no-backend` too (`dist/hub.js:348`).
    - An unreadable ONNX file inside a complete dir is not wrapped upstream, so the hub reports `error`.
  - The resolved maker owns its ONNX agent; `registry.dispose()` releases it.
- **MLX removal (R5, L1).**
  - Delete `decision-service.ts:153-230` with the laya members, `bundle-laya-worker.ts` and its test, and the MLX handling in `compile.ts`. The `build:bundle` helper no longer patches or externalizes laya. The ts-runtime patch stays.
  - `build:bundle` needs no `--external onnxruntime-node`: the import is computed at runtime, and the bundler inlines `#laya-ts` (correction 14).
  - Delete the verb at `build.ts:108-123`, the `:42` doc-comment entry, both `build:bundle` fragments, the `spur-dev.ts` entry, the `.gitignore` worker lines and the `runtime-boundaries.yaml:93` allow-entry.
- **Test seams.**
  - Unit tests inject `env` into `DecisionService` or `buildRegistry` and inject `fetch` through provider options. No test reaches the network.
  - AC2's missing-key case asserts zero fetch calls.
  - AC4's laya case uses a temporary model-dir fixture holding the four empty files. It asserts the `onnxruntime-node` error only when `import('onnxruntime-node')` fails in the test process, and otherwise asserts any `DecisionConfigError`, so the test does not depend on the machine.
- **Out of scope:**
  - Exporting a laya ONNX model (operator data).
  - C3 switch semantics, `kev-local` and Kev `autoStart`.
  - `servedModel` (P12).
  - The npm deprecation (1528).

### Plan

1. Start state:
   - `git status --short` shows only corpus files. The operator's 0.9.1 bump is committed (`92183e02f`).
   - Unlink the four stale symlinks: `rm packages/app/node_modules/@gobing-ai/{ts-decision-clef,ts-decision-gemini,ts-decision-openai,ts-laya-mlx}`. That removes the links only, not the store; then re-run `bun install`.
   - Check that `ls packages/app/node_modules/@gobing-ai/` lists no `ts-decision-*` or `ts-laya-mlx`.
   - `(cd packages/app && bunx tsc --noEmit)` fails at `decide.ts:1`, `decision-service.ts:11,17,18-20` and the rest of the R1 list.
2. R1: move the decision imports in the 6 source and 6 test files, rename `*DriverOptions` to `*ProviderOptions`, and typecheck.
3. R3: rewrite `defaultDecisionMaker` with the construction-time catch. Extend `decide.test.ts` and `decision-hitl-responder.test.ts` with three cases: timeout, missing key reporting `error` / `provider-unavailable`, and zero fetch calls.
4. R2 + R4: add `buildRegistry` (explicit `only` list from `configured()`, clef `apiToken: CLOUDFLARE_AUTH_TOKEN ?? ''`, probe overrides). Delete `registerHostedMakers` and `clefCredentials`. Update `decision-service.test.ts` (AC3 matrix, including the `CLOUDFLARE_API_TOKEN`-only case and `LAYA_MODEL_DIR`) and `actions/decide.test.ts:3`.
5. R5: remove the MLX path from `decision-service.ts`, then `bundle-laya-worker.ts`, the compile MLX handling, the verb, the `build:bundle` fragments, `spur-dev.ts`, `.gitignore` and `runtime-boundaries.yaml`. Update the builder and compile tests and the envelope inventories. Add `onnxruntime-node` (catalog plus both `optionalDependencies`), run `bun install`, confirm that the bun import loads it, and add the AC4 laya-fixture e2e case.
6. R6: hand-edit the help pages and matrix counts, the decision-catalog (laya-local through `LAYA_MODEL_DIR`, the optional `onnxruntime-node` peer, and the limitation in the compiled binary), cli-contracts, data-output-contracts, harness-surface-governance, README, the `config.global.yaml` comments and the spur-cli references. Leave historical records as written.
7. R7: run `bun run spur-check`, `bun run build` and `bun run --filter @gobing-ai/spur build:bundle`, and confirm there is no `apps/cli/worker/laya_worker.py`. Commit `chore(deps): adopt ts-libs 0.9.1 decision plane`.

### Solution

Adopted the `@gobing-ai/ts-ai-decision` 0.9.1 decision plane and removed the retired MLX laya path.
`packages/app` typechecks again (18 errors at `e3f069c` → 0).

## R1 — every decision name comes from `ts-ai-decision`

- `packages/app/src/workflow/decide.ts:1`, `decision-hitl-responder.ts:2`, `builtins.ts:3`,
  `actions/decide.ts:3`, `services/workflow-service.ts:3` — import specifier swapped; names
  unchanged except `DecisionDriver` → `DecisionProvider` where the new name was already exported.
- `packages/app/src/decision/decision-service.ts:1-14` — one import block from
  `@gobing-ai/ts-ai-decision`; `LayaLocalDriverOptions` dropped and the three
  `@gobing-ai/ts-decision-{clef,gemini,openai}` imports deleted.
- Six test files moved with them. `from '@gobing-ai/ts-ai-runner'` now keeps only the coding-agent
  seam (`loadAgentSpecs`, `AgentSpec`, `AiRunner`, the turn driver, `validateAgentId`,
  `AgentDetector`, `DoctorRunner`, `AgentRunResult`, `getAgentSessionCapability`,
  `resolveAgentName`, `isAgentName`, `TurnOutcome`, `TurnSession`, `DoctorResult`,
  `AgentProcessOptions`, `saveAgentSpec`).
- AC1's `rg "ts-decision-|ts-laya-mlx" packages apps scripts config` prints nothing.

## R2 — retired packages are gone

No source, test, script or config imports or resolves `ts-decision-clef`, `ts-decision-gemini`,
`ts-decision-openai`, `ts-decision-fm` or `ts-laya-mlx`. `packages/app/node_modules/@gobing-ai/`
after a fresh `bun install --frozen-lockfile` holds no `ts-decision-*` link, so the masking that
correction 2 recorded does not apply to this tree.

## R3 — `defaultDecisionMaker` keeps its 0.8.9 outcomes

`packages/app/src/workflow/decision-hitl-responder.ts:317-341`:

- builds `createTypesafeProvider({ apiKey: getEnvVars().TYPESAFE_API_KEY ?? '', timeoutMs: 15000,
  maxRetries: 0 })`, so a hang rejects with `DecisionTimeoutError` and `decide.ts:189-198` reports
  `timeout`;
- catches the construction throw (0.9.1 rejects a blank/unsafe key) and returns a maker over
  `{ name: 'typesafe', ask: () => Promise.reject(error) }`, so `decide()` reports `error` and the
  responder reports `provider-unavailable` — never `no-backend`, and no request leaves the process.

## R4 — one registry helper, explicit `only` list

`decision-service.ts:757-786` (`buildRegistry`) replaces the duplicated constructor and probe
constructions plus `registerHostedMakers` and `clefCredentials` (both deleted):

- always: `typesafe`, `llm-agent`, `fm-local`; `typesafe`'s missing key stays a `no-backend`
  factory throw (ADR-123 implicit default), not an unknown-maker error;
- when `configured()` reports ready: `laya-local`, `clef`, `gemini`, `openai`; `kev-local` never;
- `clef.apiToken: CLOUDFLARE_AUTH_TOKEN ?? ''` blocks the upstream `CLOUDFLARE_API_TOKEN` fallback
  (`''` is not nullish and is falsy, so it reads as missing);
- the probe passes `typesafe: { timeoutMs: PROBE_DRIVER_BUDGET_MS }` and
  `fm-local: { requestTimeoutMs: PROBE_DRIVER_BUDGET_MS }`;
- `DecisionService.dispose()` now delegates to `registry.dispose()` (plus the probe registry), the
  generic release path for a maker that owns an ONNX agent or a child server.

## R5 — the MLX laya path and the verb are gone

Deleted: `bundledLayaWorkerScript`, `OwnedLayaClient`, `LayaClientLike`, `LAYA_MLX_PACKAGE`,
`createLayaClientLazy` (`decision-service.ts`), `packages/app/src/builder/bundle-laya-worker.ts`
and its test, `packages/app/tests/decision/laya-worker-script.test.ts`, the compile-time MLX
handling (`LAYA_MLX_PACKAGE`, `layaMlxInstalled`, `patchLayaMlxSourceImport`, `UNUSED_LAYA_PEER`
and both `--external` flags) with its `builder/index.ts` exports, the
`apps/cli/src/commands/builder/build.ts` verb, both `build:bundle` fragments, the
`scripts/spur-dev.ts` route, the `.gitignore` worker lines and the `runtime-boundaries.yaml`
allow-entry. `onnxruntime-node@1.31.1` is declared once in the root catalog and referenced as
`catalog:` from `optionalDependencies` in `apps/cli` and `packages/app`, not in
`trustedDependencies`.

## R6 — current-state docs

`docs/design/decision-catalog.md` (§2 upstream, §3.3 release path, §3.6 laya requirement, §3.7
rewritten for the 0.9.1 built-ins, §4 dependency, §5 bundle-size risk), `cli-contracts.md`,
`data-output-contracts.md`, `harness-surface-governance.md`, `config/config.global.yaml`, `README.md`,
`docs/help/{cmd_builder,spur-cli-matrix}.md`, `docs/help2/builder.md`, and the `spur-cli`
references `builder.md`, `decision.md`, `decision/lifecycle.md`. Historical records untouched.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — every decision name imported from `@gobing-ai/ts-ai-decision` (6 src + 6 test files); `ts-ai-runner` keeps only the coding-agent seam | MET | `packages/app/src/decision/decision-service.ts:3-13`, `packages/app/src/workflow/decide.ts:1`, `packages/app/src/workflow/decision-hitl-responder.ts:2`, `packages/app/src/workflow/builtins.ts:3`, `packages/app/src/workflow/actions/decide.ts:3`, `packages/app/src/services/workflow-service.ts:3`; `rg "ts-decision-\|ts-laya-mlx" packages apps scripts config` → empty; `bun run typecheck` green |
| R2 — no source/test/script/config imports or resolves a retired package, with the 0.8.9 links unlinked | MET | empty AC1 search; `packages/app/node_modules/@gobing-ai/` after `bun install --frozen-lockfile` holds no `ts-decision-*`/`ts-laya-mlx`; `bun.lock` diff adds only `onnxruntime-node` |
| R3 — `defaultDecisionMaker` keeps the 0.8.9 outcomes (15 s timeout → `timeout`; missing key → `error` / `provider-unavailable`, zero egress) | MET | `packages/app/src/workflow/decision-hitl-responder.ts:331-344`; `packages/app/tests/workflow/decide.heavy.test.ts` (15003 ms, `reason: timeout`); `packages/app/tests/workflow/decide.test.ts` AC2 block; `packages/app/tests/workflow/decision-hitl-responder.test.ts` "the real default maker with no TYPESAFE_API_KEY…" |
| R4 — one helper builds both registries; always-on trio, `configured()`-gated quartet, `kev-local` never, clef `CLOUDFLARE_API_TOKEN` fallback blocked, probe budgets, `registerHostedMakers`/`clefCredentials` deleted | MET | `packages/app/src/decision/decision-service.ts:639-667` (`ALWAYS_ON`, `WHEN_CONFIGURED`, `buildRegistry`), `:198-208` (probe overrides), `:210-216` (`registry.dispose()`); grep for `registerHostedMakers\|clefCredentials` → none; `packages/app/tests/decision/decision-service.test.ts` "built-in registry readiness (R4)" |
| R5 — MLX laya path and `spur builder bundle-laya-worker` removed, `onnxruntime-node` added as an optional dependency | MET | `git rm` of `packages/app/src/builder/bundle-laya-worker.ts`, its test, `packages/app/tests/decision/laya-worker-script.test.ts`; `packages/app/src/builder/compile.ts` (no `LAYA_MLX_PACKAGE`/`layaMlxInstalled`/`patchLayaMlxSourceImport`/`UNUSED_LAYA_PEER`, single patch scope at `:197`); `apps/cli/src/commands/builder/build.ts` verb removed; `apps/cli/package.json:56` `build:bundle` without the two fragments; `package.json:42` + `apps/cli/package.json:89` + `packages/app/package.json:62`; `.gitignore` and `config/rules/strict/runtime-boundaries.yaml` entries gone; `bun run --filter @gobing-ai/spur build:bundle` produces no `apps/cli/worker/laya_worker.py` |
| R6 — current-state docs follow the code, historical records untouched | MET | `docs/design/decision-catalog.md` (§2, §3.3, §3.6, §3.7, §4, §5), `docs/design/cli-contracts.md`, `docs/design/data-output-contracts.md`, `docs/design/harness-surface-governance.md`, `config/config.global.yaml`, `README.md`, `docs/help/{cmd_builder,spur-cli-matrix}.md`, `docs/help2/builder.md`, `plugins/sp/skills/spur-cli/references/{builder,decision}.md`, `.../decision/lifecycle.md`; `plugins/sp/tests/help-docs-parity.test.ts` green; `concrete-spur-self.md`, `downstream-tooling-absorption.md`, A93/A94 records unchanged |
| R7 — `bun run spur-check` and `bun run build` pass on the 0.9.1 catalog; operator's bump kept; `onnxruntime-node` optional, untrusted | MET | `bun run spur-check` (biome + every workspace typecheck + 48 pre-check rules + 13825 tests / 0 fail + post-check rules + coverage cert); `bun run build`; `package.json` has no `trustedDependencies` entry for it |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — decision names resolve from ts-ai-decision | MET | command | `rg -n "ts-decision-\|ts-laya-mlx" packages apps scripts config --glob '!**/node_modules/**' --glob '!**/dependency-drift-check.test.ts'` → no output; `bun run typecheck` exit 0; remaining `ts-ai-runner` hits import only the agent seam |
| AC2 — default maker keeps timeout and missing-key outcomes without egress | MET | test | `packages/app/tests/workflow/decide.heavy.test.ts:27` (real 15 s provider budget → `degraded: timeout`); `packages/app/tests/workflow/decide.test.ts` AC2 block (`error`, fetch calls 0); `packages/app/tests/workflow/decision-hitl-responder.test.ts` AC2 block (`provider-unavailable`, fetch calls 0) |
| AC3 — registry readiness matches §3.6 | MET | test | `packages/app/tests/decision/decision-service.test.ts` "built-in registry readiness (R4)": no-credential list = `typesafe`/`llm-agent`/`fm-local` only, `typesafe` decides to `no-backend`, `--maker gemini` rejects; `GEMINI_API_KEY`, `LAYA_MODEL_DIR`, account-id+AUTH_TOKEN each register their maker; `CLOUDFLARE_API_TOKEN` alone does not |
| AC4 — bundle builds without the MLX worker and laya-local degrades cleanly | MET | command | `bun run --filter @gobing-ai/spur build:bundle` exit 0, `apps/cli/spur.js` written, `apps/cli/worker` absent; `apps/cli/tests/commands/builder/index.test.ts` asserts no `bundle-laya-worker` verb; `bun -e "await import('onnxruntime-node')"` loads from `apps/cli` and `packages/app`; `LAYA_MODEL_DIR=/tmp/empty-laya-model bun apps/cli/spur.js decision run needs-design --maker laya-local --json` → `reason: no-backend`, error `DecisionConfigError: laya-local: 'rl_agent_config.json' is missing from /tmp/empty-laya-model` |
| AC5 — gates pass on the adopted tree | MET | command | `bun run spur-check` exit 0 including `plugins/sp/tests/help-docs-parity.test.ts` and the envelope-inventory tests; `bun run build` exit 0 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- ts-libs CHANGELOG 0.9.0 migration table: `/Users/robin/xprojects/ts-libs/CHANGELOG.md:15-38`; the 0.9.1 entry (self-loading laya-local, `configured()`/`only`, typesafe key validation, `#laya-ts`) is under `## [0.9.1] - 2026-12-02`
- 0.9.1 registry: `packages/app/node_modules/@gobing-ai/ts-ai-decision/dist/registry.js:90-117`, `registry.d.ts:22,40-50,82`
- laya loader: `dist/providers/laya-loader.js:32-43`; typesafe key check: `dist/providers/typesafe.js:28-30`
- `docs/design/decision-catalog.md` §3.6 (hosted makers), `:248-325`
- Plan C3 deferral: `docs/plans/2026-12-02-capability-convergence-simplification.md:230-235,327`
- Upstream retirement record: task 1528

### History

- 2026-12-03T06:52:33.543Z backlog → todo (system)
- 2026-12-03T08:48:19.805Z todo → wip (system)
- 2026-12-03T08:51:06.475Z wip → testing (system)
- 2026-12-03T08:51:07.875Z testing → done (system)

