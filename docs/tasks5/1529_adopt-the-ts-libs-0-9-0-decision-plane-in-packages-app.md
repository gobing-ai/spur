---
schema_version: 1
name: Adopt the ts-libs 0.9.0 decision plane in packages/app
status: backlog
template: standard
created_at: 2026-12-03T04:48:15.549Z
updated_at: "2026-12-03T05:07:25.756Z"

priority: P1
estimate_hours: 8
feature_id: P12
ac_altitude: task-local
---

## 1529. Adopt the ts-libs 0.9.0 decision plane in packages/app

### Background

The working tree carries an uncommitted bump of the ts-libs catalog to `0.9.0`. It touches root `package.json`, `bun.lock`, and `packages/app/package.json`, where it drops `ts-decision-clef`, `ts-decision-gemini`, `ts-decision-openai` and `ts-laya-mlx`. ts-libs `0.9.0` is published: commit `18ef019d`, and npm `latest` for `@gobing-ai/ts-ai-decision` is `0.9.0`.

The bump does not build. `@gobing-ai/ts-ai-runner@0.9.0` no longer exports the decision plane. Its CHANGELOG (`/Users/robin/xprojects/ts-libs/CHANGELOG.md:15-38`) moves every decision name into `@gobing-ai/ts-ai-decision`.

Consumers found on 2026-12-02:

- **Imports of decision names from `ts-ai-runner`** (5 source files, 6 test files):
  - `packages/app/src/workflow/decide.ts:1`
  - `packages/app/src/workflow/decision-hitl-responder.ts:325-326`
  - `packages/app/src/workflow/builtins.ts:3`
  - `packages/app/src/workflow/actions/decide.ts:3`
  - `packages/app/src/services/workflow-service.ts:3`
  - `packages/app/src/decision/decision-service.ts:17`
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

ENVL: this task is the environment prerequisite for every task in the convergence batch (1510–1527), because the uncommitted bump leaves `packages/app` failing to typecheck.

**Feature link (2026-12-02, operator directive):** linked to P12 (decision library served-model line) with `ac_altitude: task-local`. P12 R3 requires that callers of `@gobing-ai/ts-ai-decision` "compile and behave unchanged". The 0.9.0 release (1528) ships that library consolidated, and the Spur adoption (1529) is what keeps P12's logged-model path (`askWithMeta`, tasks 1466/1467) compiling on 0.9.0. No open feature owns ts-libs adoption itself.

**Upstream follow-ups (2026-12-02).** Agreed boundary: ts-libs owns provider readiness, and Spur owns policy and config mapping. Two ts-libs tasks were filed:

- ts-libs `0131`: a self-loading `laya-local` provider from an ONNX model directory.
- ts-libs `0132`: a side-effect-free `registry.configured()` with `builtins.only`, and a supervisable kev-local `onSpawn`.

1529 ships first, with `builtins: false` plus the local credential gates and no `laya-local`. Once both land, a small Spur follow-up drops those gates in favour of `only: 'configured'` and registers `laya-local` through upstream.

### Requirements

- [ ] R1. Every decision name (`DecisionMaker`, `DecisionDriver`/`DecisionProvider`, `createDecisionMaker`, `DecisionTimeoutError`, errors and validators) is imported from `@gobing-ai/ts-ai-decision`. `rg "from '@gobing-ai/ts-ai-runner'" packages apps` keeps only the coding-agent seam (`loadAgentSpecs` and the turn driver).
- [ ] R2. No source, test, script or config imports or resolves `@gobing-ai/ts-decision-clef`, `ts-decision-gemini`, `ts-decision-openai`, `ts-decision-fm` or `ts-laya-mlx`. The hosted makers use `createClefProvider`, `createGeminiProvider` and `createOpenAIProvider` from `ts-ai-decision`.
- [ ] R3. `defaultDecisionMaker()` builds `createDecisionMaker({ provider: createTypesafeProvider({ apiKey, timeoutMs: 15000, maxRetries: 0 }) })`, with `apiKey` from `getEnvVars().TYPESAFE_API_KEY`. A timeout still rejects with `DecisionTimeoutError`, which `decide.ts:193` classifies as `timeout`. A missing key degrades the same way a failed maker did before, with no throw escaping the caller.
- [ ] R4. Registry semantics are preserved (`decision-catalog.md` §3.6). Construct with `builtins: false`, then register the local set Spur registered under 0.8.9 (`typesafe`, `llm-agent`, `fm-local`) plus `clef`, `gemini` and `openai`, each only when its credential is set. `kev-local` is not registered; it is new surface owned by the C3 re-plan. The probe hub keeps its long `fm-local` budget through `providerOptions`.
- [ ] R5. Remove the laya MLX worker path and the public `spur builder bundle-laya-worker` verb (consent granted): `ownLayaClient`, `bundledLayaWorkerScript`, `createLayaClientLazy`, `bundle-laya-worker.ts`, the `build:bundle` step, the `scripts/spur-dev.ts` reference, the verb's tests and envelope-inventory rows, and the builder rows in `harness-surface-governance.md` §3 and the `spur-cli` builder reference. `laya-local` is not registered: Spur loads no laya-ts agent, and naming it is the existing unknown-maker config error until ts-libs ships a self-loading provider.
- [ ] R6. Docs follow the code: `decision-catalog.md` (dependency, hosted-maker and laya sections), `cli-contracts.md:1235`, the `config.global.yaml:180` comment, and the `spur-cli` builder and decision references. Help-docs parity stays green.
- [ ] R7. `bun run spur-check` and `bun run build` pass on a tree whose only ts-libs change is the 0.9.0 bump. The committed `package.json`, `bun.lock` and `packages/app/package.json` are the operator's bump, kept as they are.

### Acceptance Criteria

- [ ] AC1 — Decision names resolve from ts-ai-decision (req: R1, R2)
  Given the 0.9.0 catalog, When `bun run typecheck` runs and `rg "ts-decision-|ts-laya-mlx|from '@gobing-ai/ts-ai-runner'" packages apps scripts config` is filtered to non-seam hits, Then typecheck passes and the filtered search prints nothing.
- [ ] AC2 — Default maker keeps the 15s timeout classification (req: R3)
  Given a TypeSafe provider whose fetch never resolves, When `decide()` runs through `defaultDecisionMaker`, Then the result is `degraded` with reason `timeout`, and a missing `TYPESAFE_API_KEY` yields `degraded` without a throw (`packages/app/tests/workflow/decide.test.ts`, `packages/app/tests/workflow/decision-hitl-responder.test.ts`).
- [ ] AC3 — Hosted makers stay credential-gated (req: R4)
  Given an env without `GEMINI_API_KEY`, When `DecisionService` lists makers, Then `gemini` is absent and `--maker gemini` is the existing config error; with the key set it resolves, and `kev-local` is never listed (`packages/app/tests/decision/decision-service.test.ts`).
- [ ] AC4 — The bundle builds without the laya worker (req: R5, R7)
  Given the verb removal, When `bun run --filter @gobing-ai/spur build:bundle` and the builder e2e tests run, Then the bundle builds with no `worker/laya_worker.py`, `spur builder --help` lists no `bundle-laya-worker`, and `laya-local` resolves to the unknown-maker error (`apps/cli/tests/commands/builder/artifacts.e2e.test.ts`).
- [ ] AC5 — Gates pass on the adopted tree (req: R6, R7)
  Given the adoption, When `bun run spur-check` and `bun run build` run, Then both pass, including the help-docs parity and envelope-inventory tests.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:48:29.001Z

**L1 — laya-local under 0.9.0 (operator consent pending).** 0.9.0 drops the MLX bridge; `createLayaProvider` needs a caller-loaded laya-ts agent.

- (a) **Recommended.** Retire Spur's laya-local: remove the worker path and the public `builder bundle-laya-worker` verb. This is a public-surface removal, so it needs consent under AGENTS.md "Public-surface consent".
- (b) Add `laya-ts` as a new dependency and load an agent. That is a new toolchain dependency, needs consent, and its value is unproven.
- (c) Keep the verb as a no-op. This is dead surface, so it is rejected.

Until L1 is answered, the implementer does R1–R4, R6 and R7 and stops before R5.

**L2 — registry built-ins.** Upstream pre-registers all eight built-ins. `builtins: false` plus explicit registration keeps §3.6's "unregistered without credential" contract and keeps `kev-local` out until C3. Accepting the upstream defaults would change the switch semantics that C3 freezes, so that option is rejected.

#### Q&A entry — 2026-12-03T05:00:02.767Z

**L1 resolved (operator, 2026-12-02).** Provider readiness belongs to ts-libs, and Spur only consumes ready providers through `spur decision`.

ts-libs ADR-044 (`/Users/robin/xprojects/ts-libs/docs/00_ADR.md:937-944`) makes `laya-local` a structural port over a caller-loaded laya-ts agent. Upstream facts, checked 2026-12-02:

- laya-ts is not on npm (registry 404).
- `github.com/NandhaKishorM/laya` tag `v0.5.12` has `laya-ts` at version 0.1.0, with only optional `onnxruntime-*` dependencies.
- HF `convaiinnovations/laya` ships safetensors only, so an ONNX export through `export_onnx.py` is needed.

Spur therefore does not vendor or load laya-ts. `laya-local` stays unregistered (the existing unknown-maker config error) until ts-libs ships a provider that loads its own agent. That follow-up is owned by ts-libs and proposed separately.

**Operator consent (2026-12-02): public verb removal granted.** `spur builder bundle-laya-worker` is removed: its source package, `ts-laya-mlx`, is retired and nothing is left to stage.

### Design

- **Imports.**
  - Swap the module specifier only; names are unchanged except `DecisionDriver`, which becomes `DecisionProvider` (the alias still exists, but use the new name).
  - Dynamic import `decision-hitl-responder.ts:325` becomes `import('@gobing-ai/ts-ai-decision')`.
- **Default maker.**

  ```ts
  export async function defaultDecisionMaker(): Promise<DecisionMaker> {
      const mod = await import('@gobing-ai/ts-ai-decision');
      const apiKey = getEnvVars().TYPESAFE_API_KEY ?? '';
      return mod.createDecisionMaker({
          provider: mod.createTypesafeProvider({ apiKey, timeoutMs: 15000, maxRetries: 0 }),
      });
  }
  ```

  The provider reports a blank key as a `DecisionError` at ask time (`typesafe.d.ts:28-32`). `decide.ts` already maps any non-timeout rejection to `degraded: error`.
- **Registry.** One local helper, `buildRegistry(env, overrides)`, replaces the two duplicated constructions at `:292` and `:413`:
  - It calls `new DecisionMakerRegistry({ builtins: false })`.
  - It registers `typesafe`, `llm-agent` and `fm-local` as lazy factories over the 0.9.0 providers, with the probe passing `{ requestTimeoutMs: PROBE_DRIVER_BUDGET_MS }` to fm-local.
  - `registerHostedMakers` keeps its env gates and switches to the `create*Provider` factories with `provider:`. `clefCredentials` is reused.
- **laya-local (L1, resolved).**
  - Delete `decision-service.ts:153-230` and the `layaWorkerScript` field.
  - Delete `bundle-laya-worker.ts` and its test, the verb registration (`apps/cli/src/commands/builder/build.ts`, `packages/app/src/builder/index.ts`), the `build:bundle` step and the `scripts/spur-dev.ts` reference.
  - Remove the `worker/laya_worker.py` assertions and the envelope-inventory rows.
  - Do not register `laya-local`. Spur vendors and loads no laya-ts; that is ts-libs' provider-readiness work.
- **Out of scope:** laya-ts loading (ts-libs follow-up), the C3 switch semantics, `kev-local`/Kev autoStart, `servedModel` (P12), and the npm deprecation (1528).

### Plan

1. Confirm the start state: `git diff --stat` shows only the operator's bump, plus corpus files; `bun run typecheck` fails at `decide.ts:1`.
2. R1: move decision imports in the 5 source and 6 test files; typecheck.
3. R3: rewrite `defaultDecisionMaker`; extend `decide.test.ts` and `decision-hitl-responder.test.ts` for timeout and missing-key degradation.
4. R2 + R4: `buildRegistry` with `builtins: false`, hosted factories over `create*Provider`; update `decision-service.test.ts` and `actions/decide.test.ts:3`.
5. R5: delete the laya worker path, verb, build step and tests; regenerate the help-docs and envelope inventories through their owning generators.
6. R6: update the decision-catalog, cli-contracts, config comment and spur-cli references.
7. R7: `bun run spur-check`, `bun run build`, `bun run --filter @gobing-ai/spur build:bundle`; commit `chore(deps): adopt ts-libs 0.9.0 decision plane`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- ts-libs CHANGELOG 0.9.0 migration table: `/Users/robin/xprojects/ts-libs/CHANGELOG.md:15-38`
- `docs/design/decision-catalog.md` §3.6 (hosted makers), `:248-325`
- Plan C3 deferral: `docs/plans/2026-12-02-capability-convergence-simplification.md:230-235,327`
- Upstream retirement record: task 1528

### History
