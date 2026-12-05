---
schema_version: 1
name: Resolve and persist qualified improvement profiles
status: done
template: feature-impl
created_at: 2026-12-04T18:47:09.858Z
updated_at: "2026-12-04T20:23:33.472Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 6

ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1531. Resolve and persist qualified improvement profiles

### Background

Implements: R1 — Resolve profile settings reproducibly. First independently verifiable slice: a versioned profile plus project/run bindings resolves to managed artifacts without invoking an evaluator. Own packages/config improvement schema/init projection, bundled profile manifests, application resolver and shared contract-normalization seam. Do not implement goal orchestration or scenario scoring here. Prerequisite: existing I63 JSON/YAML runtime and schema. Premises: config/workflows/measured-improvement.yaml:12 currently exposes contractPath; packages/app/src/workflow/actions/measured-improvement.ts:674 owns initialization; plugins/sp/skills/measured-improvement/references/contract-guide.md:9 states narrative fields are ignored. Rubric: E6 D1 L2 C0 R1 = 10; keep cohesive 6h vertical slice. Whole I64: E30 D4 L3 C1 R2 = 40, force split above 16h; adapters and user-entry have distinct verification boundaries.

**Refine corrections (2026-12-04)**

- Unfrozen generic profile/resolver interfaces → current config has no improvement root and the normalizer is private → freeze schemas, method names, file owners, precedence and failure outcomes in design §8.1; reuse the existing loader and normalizer.
- Identical contract hashes across runs → generated paths include run ids and the engine hashes actual path-bearing contracts → separate stable semantic resolutionIdentity from materialized engine hashes (§8.2).
- Reject any live profile/config change on resume → the engine validates consumed frozen files, not unused future defaults → protect generated resolution/bindings/adapter/cases and resume the frozen run without rediscovery.
- Provenance in a loose sidecar → the current runner does not enforce arbitrary narrative metadata → declare profile-mode resolution/bindings as protected inputPaths; leave explicit contracts unmodified.
- Installed assets and configuration origins were implicit → bundle-config copies assets and ADR-027 returns merged config → use bundledConfigRoot and injected merged-config provenance, not a second loader or invented per-layer attribution.
- Scope triage: all retained issues are valid and unimplemented; none dropped or cancelled. Existing priority, estimate, feature link and dependency graph are unchanged. No wip task or other worktree overlaps this scope at audit time.

### Requirements

- [x] R1. Resolve profile settings reproducibly through the frozen typed profile/request/result API and bundled -> merged-config -> explicit override precedence, with existing caps enforced and no model/evaluator subprocesses.
- [x] R2. Materialize versioned, atomic, idempotent managed artifacts and protected profile provenance; distinguish stable semantic identity from path-bearing runtime hashes and reject changed frozen artifacts without rediscovering live defaults.
- [x] R3. Preserve explicit JSON/YAML/custom argv semantics, original source identity, strict field validation and installed config/schema/init compatibility without new public verbs, dependencies or configuration loaders.

### Acceptance Criteria

- [x] AC1 — Resolve profile settings reproducibly (req: R1; R2; R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-04T19:07:52.352Z

Closed during ready-depth refinement on 2026-12-04: use the named future contracts in docs/design/goal-first-measured-improvement.md §8; no new public CLI verb/dependency/model platform. All retained work is valid and not implemented. 1531 owns typed preparation and identities; later tasks own production adapters and user entry. Existing task priority and estimate are retained. No feature link or task lifecycle is changed.

### Design

Own the proposed API/config/identity boundary in docs/design/goal-first-measured-improvement.md §8.1–8.2. This is future behavior, not an existing API. Primary files: packages/config/src/improvement.ts and index.ts; packages/app/src/workflow/improvement/contract.ts and prepare.ts; apps/cli/schemas/spur-config.schema.json and config/config.example.yaml. Extract the current private normalizer while preserving action-module type exports and all old explicit-contract behavior. Export ImprovementProfileDefinition, ImprovementPreparationRequest/Result and resolveImprovement/prepareImprovement with the frozen fields, strict numeric validation, merge rules, statuses and reason codes. Config arrives from the ADR-027 composition root; no app-side loadSpurConfig call.

The pure resolver and filesystem-only preparer must never spawn a model, evaluator, version probe or health check. A fixture catalog makes this slice verifiable before production profiles arrive from 1532/1533. Generated effective-contract, bindings, adapter and resolution artifacts use canonical relative paths, atomic writes and a last-published manifest; identical same-run requests reuse validated artifacts and inconsistent artifacts fail closed. Stable semantic resolutionIdentity excludes run ids/physical roots/timestamps; engine contract hashes still bind materialized paths. Profile snapshots, bindings and resolution become protected inputs; live config changes after freeze do not rewrite the run. Explicit JSON/YAML contracts retain the original path/hash and receive no injected files or defaults. Partial or inconsistent existing artifacts and unsafe paths return artifact-drift; recovery uses a new run, with no silent in-place evidence repair.

No dependency or execution changes are required from predecessor tasks. Handoff to 1532/1533 is the profile schema, manifest/asset layout, canonical resolver API and fixture-proven filesystem behavior; 1534 alone owns workflow/command invocation. Do not implement scenario scoring, new public verbs, a plugin registry, a second normalizer or framework-level model calls. Existing monetary-cap refusal remains. Verify the current loader/schema/init/bundle seams at implementation start; do not overwrite live user configuration.

### Plan

1. Step 0: recheck clean scope, no concurrent callers/worktrees, installed toolchain and current ADR-027/bundle/schema seams; do not upgrade dependencies or edit live config.
2. Before production code, write resolver and filesystem/engine E2E failure cases in packages/app/tests/workflow/improvement-preparation-e2e.test.ts and config-layer cases in packages/config/tests/improvement.test.ts: explicit modes, numeric/key/version errors, array replacement, missing bindings/assets, existing caps, hash/path drift, partial writes and duplicate preparation.
3. Extract/reuse normalization with original action exports preserved, add frozen config schemas/published schema/example parity, and implement the pure resolveImprovement plus filesystem-only prepareImprovement API. Use a fixture catalog until the adapter tasks add real production manifests.
4. Materialize/hash protected profile artifacts and semantic identity; prove same-run idempotence, stable cross-run semantic identity with run-specific runtime hashes, original explicit-file binding and frozen resume behavior. Spy on executors to prove zero subprocesses during preparation.
5. Run workspace E2E/config checks and applicable gates, review shared callers and update design/schema/reference parity. Leave workflow/goal wiring to 1534 and do not alter execution-owned task sections.

### Solution

| File | Lines | What / why |
| --- | --- | --- |
| `packages/config/src/improvement.ts` | 1-83 | New CF-safe (zod-only) SSOT for the additive `improvement.profiles` shape: `IMPROVEMENT_DEFAULT_KEYS` (the six contract tunables a profile may override), `IMPROVEMENT_PROFILE_KINDS` (`code-latency`/`structured-prompt`), strict `improvementDefaultsSchema` (no monetary-cap/metric key, `null` invalid), `improvementProfileEntrySchema` (pinned integer `version`) and `improvementConfigSchema`. Shape only — caps are enforced after merging by the resolver. |
| `packages/config/src/index.ts` | 4 (import), 1469 (root schema), 1493-1504 (facade re-export) | Wires `improvement` into `spurConfigSchema` as an OPTIONAL root (absent = today's behavior) and re-exports the improvement schemas/types from the existing config facade, so there is no duplicate/parallel schema. |
| `packages/config/tests/improvement.test.ts` | 1-143 | New config-layer failure cases: closed tunable vocabulary, strict unknown-key/null/non-finite rejection, required pinned version, opaque bindings record, and root-schema behavior with and without the block. |
| `packages/app/src/workflow/improvement/contract.ts` | 1-672 | New shared seam. The private action normalizer moves here unchanged as `normalizeMeasuredImprovementContract` (:272 — same messages, ordering, duplicate/overlap and ceiling behavior), alongside `IMPROVEMENT_ENGINE_LIMITS` (:27), `UNBOUNDED_COST_REFUSAL` (:47), keystable `canonicalJson` (:203), the recursive merge rule (:426), the frozen descriptor parser (:449), the injected-catalog loader (:532), dotted needs-input naming (:562) and kind binding validation/defaults (:589). No process, model or capability probe — pure string/number work. |
| `packages/app/src/workflow/improvement/prepare.ts` | 1-877 (`resolveImprovement` :599, `prepareImprovement` :854) | New application service. The pure resolver takes mode + `projectRoot` + injected catalog + merged config slice and returns a typed plan: bundled -> merged-config -> run-override precedence with per-key `valueSources` (:419), engine caps refused as `cap-exceeded` never clamped (:448), unknown id/version, unsafe path/glob, target-binding conflict and needs-input naming. It reads no host state — the runtime label is the declared `'bun'` family (:259, :545) and the host binary is injected only by the materializing caller (:871). The preparer owns filesystem effects only: validates declared evidence/bundled assets, hashes them, and publishes `.spur/run/<runId>-improvement-preparation/{bindings.json,adapter.mjs,effective-contract.json,resolution.json}` atomically with the resolution record LAST (:773). `resolutionIdentity` hashes a canonical semantic projection (descriptor+adapter hashes, effective values, `valueSources`, the fully normalized binding policy `plan.bindings` (:723), project-relative target/case hashes, declared execution identity) with no run id/absolute root/timestamp, while the engine's path-bearing contract hash stays run-specific; identical same-run repeats reuse validated artifacts and a changed request — including a binding-policy-only change such as `execution.command`/`execution.args`/`warmupIterations`/`iterationsPerSample`/`sampleCount`/`maxRelativeSpread`/`maxCases`/`exportName` — a partial set or a changed frozen file fails closed as `artifact-drift` (:661). |
| `packages/app/src/workflow/actions/measured-improvement.ts` | 1-31 (seam import + preserved type exports), 521 (normalizer call), 533 (refusal text) | The runtime action no longer owns a private normalizer: local `MeasuredImprovementError`/validators/`allPaths`/path helpers/ceiling constants are deleted, `initialize` calls the shared `normalizeMeasuredImprovementContract`, and the monetary-cap refusal quotes `UNBOUNDED_COST_REFUSAL`. All existing type exports (`EvaluatorCommand`, `ImprovementMetric`, `MeasuredImprovementContract`) and observable behavior/receipts are preserved. |
| `packages/app/tests/workflow/improvement-preparation-e2e.test.ts` | 1-801 | New filesystem E2E (written before the production code): managed-artifact materialization with the frozen adapter argv, protected inputPaths, an adapter marker proving preparation spawns nothing, cross-run stable semantic identity vs run-specific contract paths, same-run reuse/drift (changed cases, widened targets, tampered adapter, partial set, and every binding-policy-only variant at :348), needs-input for unbound values/evidence, strict override typing (no string coercion), cap refusal, unsafe paths/globs/directories, unavailable asset vs invalid descriptor, array-replacement/deep-merge precedence, host-independent identity (:321), the pure resolver with an injected catalog, and explicit-contract preservation (original path/bytes, diagnostic-only record, JSON + YAML, monetary-cap refusal, unsafe path, malformed file). |
| `packages/app/tests/workflow/improvement/contract.test.ts` | 1-249 | Unit cases for the seam: canonical JSON hashing, frozen normalizer behavior (argv materialization, narrative keys still ignored, overlap/metric/duplicate refusal, ceilings, `maxCostUsd` parsed but refused later), descriptor strictness, catalog loading and failure, recursive merge, null rejection, dotted missing-binding names, binding defaults and declared ranges. |
| `packages/app/tests/workflow/improvement/prepare.test.ts` | 1-270 | Resolver-level unit cases: precedence and per-key provenance labels, the resolved contract accepted by the one normalizer with run-scoped paths, needs-input for an unbound gain threshold or binding, cap refusal with no plan emitted, unknown profile/version, unsafe runId/path/glob rejection before any effect, binding-target conflict, host independence under two `process.execPath` values (:199, :209), and contract-mode path guard/missing-file outcome. |
| `docs/design/goal-first-measured-improvement.md` | §8.2 projection list (:225) | Names the normalized binding policy as part of the semantic `resolutionIdentity` projection, so the design and the code agree on what a same-run request change must refuse. |
| `apps/cli/schemas/spur-config.schema.json` | 979-1045 | Published schema mirrors the zod SSOT (`spur-config-schema-parity.test.ts` green): `improvement.profiles.<id>` with `version` required, strict `defaults` listing the six tunables and their ceilings, and an opaque `bindings` object, so IDE completion and the CLI's JSON-Schema load check agree with the resolver. |
| `config/config.example.yaml` | 308-336 | Documented, commented projection of the optional block: pinned version, the closed `defaults` vocabulary with ceiling/refusal semantics, kind-specific `bindings`, precedence order and the "absent = explicit contracts only" default. Not written into any live `.spur/config.yaml`. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Reproducible resolution with bundled -> merged-config -> run-override precedence, per-key `valueSources`, engine caps refused and no subprocess. `packages/app/src/workflow/improvement/prepare.ts:419` chooses each of the six tunables with provenance; `:448` refuses caps rather than clamping them against `packages/app/src/workflow/improvement/contract.ts:27`; `:599` is the pure `resolveImprovement` — grep-verified free of filesystem, `process` and clock reads (the only `process.execPath` is `:871` inside `prepareImprovement`; the only `new Date()` calls are the record `createdAt` at `:770`/`:831`). Host independence: with `process.execPath` patched to `/opt/bun/bin/bun` then `C:/node/node.exe`, `resolveImprovement` returned deep-equal results naming the declared `bun` label (`packages/app/tests/workflow/improvement/prepare.test.ts:199`, `:209`). No subprocess: the fixture adapter's marker is never written (`packages/app/tests/workflow/improvement-preparation-e2e.test.ts:200`) and pure resolution works against `projectRoot=/nonexistent/project` (`:663`) |
| R2 | MET | Atomic, idempotent, protected artifacts with a stable semantic identity separated from path-bearing hashes, and fail-closed refusal of a changed same-run request. Writes are atomic with the resolution record published last at `packages/app/src/workflow/improvement/prepare.ts:773`; reuse / partial-set / tamper refusal at `:631-677`; protected `inputPaths`/`evaluatorPaths` at `:548-549`. The round-1 gap is closed at root cause: the semantic projection at `:711-726` now hashes `bindings: plan.bindings` (`:723`), the fully normalized binding record from `packages/app/src/workflow/improvement/contract.ts:589` (evaluator argv, tunables, case limits), so `execution.command`, `execution.args`, `exportName`, `warmupIterations`, `iterationsPerSample`, `sampleCount`, `maxRelativeSpread` and `maxCases` all enter `resolutionIdentity` and `:661` refuses them as `artifact-drift`. Independently reproduced all four round-1 reproductions plus four more: each returns `invalid`/`artifact-drift` with `bindings.json` byte-identical (`packages/app/tests/workflow/improvement-preparation-e2e.test.ts:348`). Cross-run semantic identity stays stable while contract bytes differ (`:278`); a probe confirmed `semanticInput` carries no absolute root, run id or timestamp |
| R3 | MET | Explicit JSON/YAML semantics, original source identity, strict validation and installed config/schema/init compatibility preserved with no new verb, dependency or loader. Explicit mode keeps the authored path/bytes and injects nothing at `packages/app/src/workflow/improvement/prepare.ts:806-834`, monetary cap still refused at `:803` (`packages/app/tests/workflow/improvement-preparation-e2e.test.ts:704`, `:737`, `:769`); the one frozen normalizer is reused at `packages/app/src/workflow/improvement/contract.ts:272` (narrative keys still ignored, `packages/app/tests/workflow/improvement/contract.test.ts:90`); strict shapes at `packages/config/src/improvement.ts:44`, `:66` (`packages/config/tests/improvement.test.ts` 16/16); optional root wired at `packages/config/src/index.ts:1469`; published-schema parity at `apps/cli/schemas/spur-config.schema.json:979-1045` proven by `apps/cli/tests/config/spur-config-schema-parity.test.ts:44`; no `package.json`, CLI verb or `loadSpurConfig` change appears in the diff |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Resolve profile settings reproducibly (req: R1; R2; R3) | MET | test | `packages/app/tests/workflow/improvement/prepare.test.ts:199` (host-independent resolution), `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:200` (materialization, zero-subprocess marker, argv exactly `[adapter, bindings, tuningCases]`), `:278` (stable semantic identity across run ids), `:321` (identity host-independent while each run materializes its own host command), `:348` (a same-run request that changes only binding policy is refused instead of reusing stale artifacts). Command: `bun test packages/app/tests/workflow/improvement/ packages/app/tests/workflow/improvement-preparation-e2e.test.ts` -> 46 pass / 0 fail (257 expect calls) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1531 (feature I64) — round 2 (re-review after remediation)

**Scope:** the uncommitted working tree (`git status --porcelain`): 6 modified files plus 5 new files/directories across `packages/config`, `packages/app/src/workflow/improvement`, its tests, the published config schema, the config projection and the design memory. Re-reviewed against R1-R3/AC1 only; goal orchestration, production manifests/adapters, scenario scoring, workflow wiring and the user entry belong to 1532/1533/1534 and are out of scope here.

**Dimensions:** functional, security, efficiency, correctness, usability, architecture

**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | P2 (major) | correctness | Round-1 finding: `resolutionIdentity` hashed no non-file binding policy, so a same-run request changing only `execution.command`/`execution.args`/`warmupIterations`/`iterationsPerSample`/`sampleCount`/`maxRelativeSpread`/`maxCases`/`exportName` returned `ready` and silently reused the stale frozen `bindings.json`. Closed at root cause: the semantic projection now hashes the fully normalized binding record (`NormalizedImprovementBindings`, the exact bytes written to `bindings.json`), so every one of those values enters the identity and the unchanged reconcile path refuses the request | `packages/app/src/workflow/improvement/prepare.ts:723` (projection), `packages/app/src/workflow/improvement/contract.ts:589` (normalizer), `packages/app/src/workflow/improvement/prepare.ts:661` (drift refusal) | RESOLVED (working tree, this task; test `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:348`) |
| 2 | P3 (minor) | correctness | Round-1 finding: the resolver documented as reproducible "from its inputs alone" read `process.execPath`, while the identity unconditionally declared `execution.runtime: 'bun'`, so identical inputs differed across hosts. Closed at root cause: the pure resolver falls back to the declared runtime label and the host binary is injected by the materializing caller only, so `resolveImprovement` is host-independent while the generated contract still names the running binary | `packages/app/src/workflow/improvement/prepare.ts:545`, `:259`, `:871` | RESOLVED (working tree, this task; tests `packages/app/tests/workflow/improvement/prepare.test.ts:199`, `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:321`) |
| 3 | P4 (advisory) | architecture | Two authorities over one config shape, unchanged by this round: the zod root is non-strict (a root-level typo such as `improvement.profile:` is stripped silently by the loader), so `configEntry`'s strict root check is unreachable through the real load path | `packages/config/src/improvement.ts:78-82`, `packages/app/src/workflow/improvement/prepare.ts:376` | OPEN (carried; advisory) |
| 4 | P4 (advisory) | api-consistency | `missingBindings` is documented as the names of missing binding/default values, but `missing-evidence` fills it with project file paths, so a caller (1534) echoing it as unbound names will mislabel them | `packages/app/src/workflow/improvement/prepare.ts:108`, `:703` | ACCEPTED |
| 5 | P4 (advisory) | security | `bindings.json` persists caller-supplied binding values verbatim with no credential-shaped refusal; the round-2 identity fix mirrors the same field set into `resolution.json`'s `semanticInput`, which is the same protected artifact set (both are declared protected `inputPaths`), so no new secret surface — but no redaction exists either | `packages/app/src/workflow/improvement/prepare.ts:723`, `:740` | ACCEPTED |
| 6 | P4 (advisory) | architecture | Kind-specific structural rules the adapters depend on (structured-prompt's single editable `targetPath` being the sole `targetPaths` entry, design §8.4) are still not enforced here; the resolver only requires membership in `targetPaths`, so 1533 must re-check it | `packages/app/src/workflow/improvement/prepare.ts:532-536` | ACCEPTED |
| 7 | P4 (advisory) | correctness | The semantic projection binds the target-path set (each declared target's content hash) but not its ORDER: a same-run repeat that only reorders `targetPaths` returns `ready` and reuses the earlier contract's order. Verified by probe — requesting `['src/other.ts','src/target.ts']` after `['src/target.ts','src/other.ts']` returned `ready`, and no rewrite occurred (the frozen contract kept the first order). Semantically the same measured set, so not blocking; a caller that surfaces per-target order would see the first request's ordering | `packages/app/src/workflow/improvement/prepare.ts:691`, `:711-726` | ACCEPTED (handoff note for 1534 if target order becomes caller-visible) |
| 8 | P4 (advisory) | process | Task documentation is stale after the fix grew the module: `## Testing` is still the unfilled placeholder (both suites pass — this review ran them), the `## Solution` row still cites `prepare.ts` `1-852`/`:396`/`:425`/`:608`/`:656`/`:576`/`:830` (now 877 lines, `:419`/`:448`/`:661`/`:773`/`:599`/`:854`), and its identity description does not yet name the normalized binding policy that round 2 added | `docs/tasks5/1531_resolve-and-persist-qualified-improvement-profiles.md:77`, `:85` | OPEN (carried; implementation hop owns both sections) |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | Reproducible resolution with bundled -> merged-config -> run-override precedence, per-key provenance, engine caps refused, and no subprocess. `packages/app/src/workflow/improvement/prepare.ts:419` chooses each of the six tunables with `valueSources`; `:448` refuses caps rather than clamping them against `packages/app/src/workflow/improvement/contract.ts:27`; `:599` is the pure `resolveImprovement` (no fs, no `process`, no clock — verified by grep: the only `process.execPath` and `new Date()` reads are inside `prepareImprovement` at `:871` and the record `createdAt` at `:770`/`:831`). Host-independence verified independently: with `process.execPath` patched to `/opt/bun/bin/bun` then `C:/node/node.exe`, `resolveImprovement` returned deep-equal results and the resolved contract named the declared `bun` label (`packages/app/tests/workflow/improvement/prepare.test.ts:199`, `:209`); zero-subprocess marker at `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:200`, pure resolution against `projectRoot=/nonexistent/project` at `:663` |
| R2 | MET | Atomic, versioned, idempotent artifacts with protected provenance, stable semantic identity vs path-bearing hashes, and fail-closed refusal of a changed same-run request. Writes are atomic with the resolution record published last at `packages/app/src/workflow/improvement/prepare.ts:773`; reuse/drift refusal at `:631-677`; protected `inputPaths`/`evaluatorPaths` at `:548-549`. The round-1 gap is closed: the semantic projection at `:711-726` now hashes `bindings: plan.bindings` (`:723`), the fully normalized binding policy from `packages/app/src/workflow/improvement/contract.ts:589`, so all eight formerly-unbound fields enter `resolutionIdentity` and `:661` refuses them as `artifact-drift`. Independently reproduced all four round-1 reproductions plus four more (exportName, iterationsPerSample, maxRelativeSpread, `execution.args`): every one now returns `invalid`/`artifact-drift` with `bindings.json` byte-identical (`packages/app/tests/workflow/improvement-preparation-e2e.test.ts:348`). Cross-run semantic identity stays stable while contract bytes differ (`:278`); the probe confirmed `semanticInput` carries no absolute root, run id or timestamp |
| R3 | MET | Explicit JSON/YAML semantics, original source identity, strict validation and installed config/schema/init compatibility preserved with no new verb, dependency or loader. Explicit mode keeps the authored path/bytes and injects nothing at `packages/app/src/workflow/improvement/prepare.ts:806-834`; monetary cap still refused at `:803`; the one frozen normalizer is reused at `packages/app/src/workflow/improvement/contract.ts:272` (narrative keys still ignored, `packages/app/tests/workflow/improvement/contract.test.ts:90`); explicit-mode preservation at `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:704`, `:737`, `:769`; strict shapes at `packages/config/src/improvement.ts:44`, `:66` with `packages/config/tests/improvement.test.ts` 16/16 green; optional root wired at `packages/config/src/index.ts:1469`; published-schema parity at `apps/cli/schemas/spur-config.schema.json:979-1045` proven by `apps/cli/tests/config/spur-config-schema-parity.test.ts:44`; no `package.json`, CLI verb or `loadSpurConfig` change in the diff |

##### Acceptance Criteria

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Resolve profile settings reproducibly (req: R1; R2; R3) | MET | test + command | `packages/app/tests/workflow/improvement/prepare.test.ts:199` (host-independent resolution), `packages/app/tests/workflow/improvement-preparation-e2e.test.ts:200` (materialization, zero-subprocess marker, argv exactly `[adapter, bindings, tuningCases]`), `:278` (stable semantic identity across run ids), `:321` (identity host-independent while each run materializes its own host command), `:348` (a same-run request that changes only binding policy is refused instead of reusing stale artifacts). Command: `bun test packages/app/tests/workflow/improvement/ packages/app/tests/workflow/improvement-preparation-e2e.test.ts` -> 46 pass / 0 fail (257 expect calls) |

##### Prior-finding closure (round 1 -> round 2, verified from the code, not the fix report)

- Finding 1 (P2) — CLOSED. `semanticInput.bindings` is the normalized record; a probe compared `resolution.json`'s `semanticInput.bindings` to `bindings.json` and they are deep-equal, so the identity binds exactly what is frozen. All eight policy-only variations now return `invalid`/`artifact-drift` with the frozen bindings unchanged, and an identical repeat still returns `ready` and reuses (`packages/app/tests/workflow/improvement-preparation-e2e.test.ts:300`, `:348`).
- Finding 2 (P3) — CLOSED. The pure resolver no longer reads host state (`packages/app/src/workflow/improvement/prepare.ts:545`); the host binary is injected only by `prepareImprovement` (`:871`). Verified end to end: identical `resolutionIdentity` across two hosts while each run's `effective-contract.json` names its own binary. Residual nuance (not a defect): `execution.runtime` in the identity is the declared label, so a reader of `resolution.json` cannot learn which binary was materialized — the contract carries that.
- No new P1/P2/P3 appeared. Two new P4 observations were recorded (target-order not bound, #7; task doc staleness, #8). The identity change is intentionally a breaking change for pre-fix `resolution.json` files: a leftover run directory from the earlier code now fails closed as `artifact-drift` ("use a new run"), which is the correct fail-closed direction and costs nothing here because no artifact has been released.

##### Verification run in this review

- `bun test packages/app/tests/workflow/improvement/ packages/app/tests/workflow/improvement-preparation-e2e.test.ts` -> 46 pass / 0 fail (257 expect calls); coverage `packages/app/src/workflow/improvement/prepare.ts` 100.00 lines / 100.00 funcs, `contract.ts` 97.56 / 93.88
- `bun test packages/config/tests/improvement.test.ts` -> 16 pass / 0 fail; `bun test packages/config/tests` -> 370 pass / 0 fail
- `bun test apps/cli/tests/config/spur-config-schema-parity.test.ts` -> 1 pass / 0 fail
- `bun test packages/app/tests/workflow` -> 1994 pass / 0 fail (136 files) on two of three runs; the first run reported one failure whose line was not captured and which did not recur in either later run (suite is green and unrelated to this diff, but recorded here for honesty)
- `bun run --filter '@gobing-ai/spur-app' typecheck` -> exit 0; `bun run --filter '@gobing-ai/spur-config' typecheck` -> exit 0
- `bunx biome check` over the 9 changed/added source and test files -> no findings
- Independent adversarial probe suite (temporary, removed afterwards): 8 policy-only same-run variations -> `artifact-drift` with frozen bindings unchanged; host-independence of the resolver and of the identity; `semanticInput` free of absolute roots/run ids/timestamps; `inputPaths` reordering IS bound (drift), `targetPaths` reordering is not (finding 7). Probe files were deleted; `git status --porcelain` is unchanged from the reviewed scope

##### Residual risk and handoff notes

- Production descriptors, evaluator assets and adapters arrive with 1532/1533, so the catalog, asset-copy and adapter-argv paths remain fixture-proven only; `bundledConfigRoot()` and the composition root belong to 1534, exercised here as an injected `assetsRoot`.
- The `runtimeCommand` injection seam is the contract 1534 must honour: the host binary is passed to `prepareImprovement` at materialization time and must never be folded back into resolution semantics, or the round-2 host-independence property is lost.
- Nothing here evidences live evaluator behavior, scenario scoring or cost — those are 1532/1533/1534 outcomes.
- Findings 3-8 are advisories (config-shape dual authority, `missingBindings` semantics, no binding redaction, 1533 structural rules, target-order identity gap, task-doc staleness); none blocks this slice.

**Next:** hand the profile schema, manifest/asset layout, canonical resolver API and the `runtimeCommand` seam to 1532/1533/1534; close findings 3, 7 and 8 when a caller or the task record next touches this area.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-04T19:41:57.684Z todo → wip (system)
- 2026-12-04T20:22:56.945Z wip → testing (system)
- 2026-12-04T20:22:59.010Z testing → done (system)

