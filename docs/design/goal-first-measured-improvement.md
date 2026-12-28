---
kind: design
title: Goal-first measured improvement and scenario resolution
status: implemented
created_at: 2026-12-04
updated_at: 2026-12-23
related: [I64, I63, I622, I625, I65, I66, I67, I68]
tags: [contract, profiles, measured-improvement]
---

# Goal-first measured improvement and scenario resolution

## 1. Issue and scope

I63 supplies bounded experiments, explicit JSON/YAML contracts and authoring references. It does
not supply typed scenario resolution or deterministic goal preparation. I64 adds those seams
without replacing its state machine. The approved plan is
[goal-first improvement brainstorm](../plans/2026-12-04-goal-first-improvement-brainstorm.md).
This satellite is the current contract for code-latency and structured-prompt preparation and
goal entry. [measured improvement](measured-improvement.md) remains the experiment state machine.
I65–I68 have since landed under their own satellites.

First delivery supports code-latency and structured-prompt scenarios. I65 expands scenarios, I66
connects proposal/SIM outcomes, I67 adds opt-in campaigns and I68 composes workflow evaluation.

## 2. Context and constraints

- Application services own deterministic resolution and evaluation. The skill owns goal framing;
  the workflow routes stages; the command remains thin. Existing module ownership is unchanged.
- The existing runtime normalizes a frozen scalar-score contract and validates source/evaluator
  hashes; adding ignored narrative keys does not create provenance enforcement.
- The current baseline must pass hard correctness before optimization. Repair-first routing is
  required for a failing baseline. A missing or unsuitable evaluator is a non-ready outcome.
- Unknown complete LLM spend remains unknown; existing monetary-cap refusal is preserved.
- No additional package, public spur noun/verb, database store, scheduler activation, model-key
  store, auto-adoption, sandbox claim or retired cycle engine is introduced.
- Existing workflow eval cannot be nested into a pipeline; I68 owns that future composition.

## 3. Solution and owners

An application-owned preparation/resolution module sits adjacent to existing workflow
actions. Its pure resolution path accepts an input mode, project settings, profile catalog and
explicit bindings; its effectful preparation path writes managed artifacts and checks capability
availability. Reuse or extract the existing contract normalizer rather than implementing another
runtime validator. Profiles and adapters do not own the experiment control flow.

`packages/config` owns the additive optional project shape `improvement.profiles`, keyed by profile
id, and its schema/init-template projection. Each entry contains a profile version plus defaults and
bindings. Missing configuration preserves current behavior. Shared profiles are bundled alongside
the existing config assets; shipped code must resolve them from installed bundles, not checkout-only
paths. The catalog is data, with no executable content interpolated through workflow vars.

The workflow declares the new public preparation vars and delegates deterministic work to the
application preparation action. The skill supplies interpreted goal/target data and responds to
needs-input outcomes in the current host session or configured executor. Scenario adapters invoke
the existing argv/JSON measurement protocol. Any generated adapter file is self-contained, versioned
and hashed as protected evaluator input, and available from an installed CLI without source imports.
Do not add plugin scripts that value-import application packages.

## 4. Inputs, defaults and artifacts

These modes are the current command surface. Three mutually exclusive semantic modes are exposed
by the thin command/skill:

- Goal: positional goal text with optional `--target` file bindings; choose a compatible profile
  from the inspected project and existing benchmark/case evidence.
- Profile: `--profile <id>` with target and evidence bindings; no free-form goal required.
- Contract: existing `--contract <path>` accepts unchanged JSON/YAML semantics.

`--executor`, `--resume` and `--dry-run` retain their current meanings. Goal/profile selection is
invalid with `--contract`; semantic overrides of an explicit contract are not silently merged.
The first version reports an actionable invalid-combination error and directs the operator to
author a separate derived contract intentionally. Execution options remain usable with contracts.
Use a single structured override object behind the skill/workflow, not a flag for every field.

A profile has schemaVersion=1, stable id/version, applicability, requiredBindings, evaluator id and
version, metric direction/unit/aggregation, hard correctness rules, calibration/final-case policy
and defaults. Defaults include bounded attempts, repetitions, timeouts, plateau and minimum gain.
Semantic bindings (targets, cases, expected outputs, benchmark/model execution and task-specific
gain threshold) must come from declared project evidence or explicit user input; a template value
does not certify its suitability. Invalid or unbound required semantics yield needs-input.

Resolution precedence in goal/profile mode is bundled defaults, project profile settings, explicit
run overrides, then immutable engine/policy limits. Convert workflow transport strings once against
typed schemas. Reject unknown profile ids/versions, wrong types, nonfinite measurements, escaping
paths, target/protected overlap and out-of-range limits. Profiles cannot raise maxAttempts above 15
or otherwise bypass existing engine bounds. Target selection cannot silently expand to all files.

The workflow allocates its run id before effectful preparation. Generated artifacts live under
`.spur/run/<run-id>-improvement-preparation/`: `effective-contract.json` and `resolution.json`.
Canonical contract identity uses the existing normalized shape. The resolution manifest has
schemaVersion=1, mode, original intent/bindings, profile/evaluator ids and versions, hashes of
resolved profile data and fixtures, configuration-source provenance, effective-contract hash,
relevant executor/environment identity, warnings and preparation outcome. Never persist secrets.
Hash immutable identity data separately from timestamps and display text so equivalent input
produces equivalent semantic identities; materialized paths may differ between runs. Once frozen,
changes to the consumed contract/profile snapshots and fixtures refuse replay. Live defaults are
not reread to reconfigure an existing experiment.

Explicit-contract mode keeps the original file/path hash binding and does not apply profile
defaults. Its managed manifest records the original identity without rewriting the file. Custom
argv evaluators continue working without profile registration. Resume consumes the run's frozen
artifacts instead of rerunning discovery against changed configuration.

## 5. Readiness, visible execution and failure behavior

Preparation returns ready, needs-input, unavailable or invalid with reason codes and evidence.
Ready means prepared for baseline/calibration, not a claim that either has already passed.
needs-input identifies consequential missing scope, objective, threshold or binding information.
unavailable identifies missing runtime/adapter/executor support. invalid identifies malformed or
conflicting supplied data. A failing hard baseline reports repair-required and admits no candidate.

Discovery and pure resolution execute no additional model or evaluator subprocess. The host's
existing goal-framing work is not described as zero-cost model inference. A concise summary names
target files, objective/unit, correctness, evaluator/cases, budget and retained artifact path. No
routine confirmation is inserted when intent and scope are already authorized and unambiguous.
Ask only where a consequential fact cannot be established; continue independent preparation work.

Cost-bearing smoke/baseline/control execution is visibly admitted under the existing run's bounded
execution. Reuse baseline and negative-control results from the current engine; do not add an
unaccounted duplicate evaluator pass during configuration discovery. No candidate mutation starts
until baseline and bad-control qualification pass. `--dry-run` still validates routing/configuration
without claiming evaluator readiness. Unknown costs remain null and host timing limitations remain.

## 6. Initial evaluator scenarios

The initial code-latency adapter uses a supplied JSON-callable fixture binding that executes the
candidate on representative inputs with expected outputs. Existing arbitrary benchmarks retain
custom argv contract support. The bundled adapter checks every hard
case, performs declared warmup/sampling, reports its stated aggregation in milliseconds, and uses
the existing minimize/minGain rule. Fixture inputs, warmup/sampling policy, dependencies and final
cases are protected and versioned. Report observed variation; a count of passing tests is not a
latency score. Unsuitable callable/benchmark bindings are unavailable, not scored heuristically.

Structured prompt uses fixed cases and a configured execution binding that receives the actual
candidate prompt bytes. The task grader inspects actual outputs for required structure and expected
answers, scoring the declared fraction of correct cases while retaining hard format/field constraints.
Keep executor/model settings, rubric, case ordering and scoring policy fixed and identified.
Tests use a deterministic execution stub to prove wiring; a supported live binding is separately
dogfooded when available, with no claim of live quality or cost gain from stub execution alone.
Do not score prompt wording or accidentally evaluate the installed baseline prompt/skill.

Both adapters produce the current finite score/passed/optional partial cost protocol; final cases
compare baseline and winner consistently. Profile metadata records metric unit and aggregation;
cross-profile scores are not automatically comparable. Missing independent isolation remains an
explicit limitation. All normal adoption gates are separate from experiment acceptance.

## 7. Delivery, verification and tradeoffs

Four vertical deliverables: resolve and persist a profile experiment; execute a qualified code
latency scenario; execute a qualified structured-prompt scenario; and expose goal-first entry with
compatibility/readiness/UX certification. Adapter tasks depend on the resolver and can otherwise
be reviewed independently. Goal-first integration depends on both adapters. Each task authors its
failure/E2E cases before implementation and proves the behavior through the existing engine.

Verify deterministic precedence, protected profile/fixture identity, custom argv compatibility,
JSON/YAML preservation, no hidden subprocesses, actual candidate binding, rejected calibration,
invalid/missing dependencies, ambiguity, failing baselines, source preservation and final regressions.
Dogfood fixed goal/profile/explicit-contract cases against manual authoring: unambiguous goal cases
require zero hand-authored contract files and zero mandatory confirmations. Record actions/questions,
resolved identities and outcomes in a repeatable artifact; do not claim broad quality/cost savings.

No new ADR is required: this extends ADR-021 application ownership and existing config,
workflow and capability boundaries with an additive contract. A meaningful ownership or dependency
change is an architecture judgment, not an adapter-local exception. I65–I68 retain their staged
scope and rejected alternatives.

## 8. Ready-depth contract freeze (2026-12-04)

The following decisions are the current I64 contract for code-latency and structured-prompt
preparation. They take precedence over less-specific wording above. Scenario titles and feature
links stay fixed.

### 8.1 Resolver, configuration and ownership

Task 1531 owns `packages/config/src/improvement.ts` (schemas/types exported by the existing config
facade) and `packages/app/src/workflow/improvement/{contract,prepare}.ts`. Extract the current
normalizer into contract.ts, preserving the existing action module's type exports/import callers
and behavior. The application module exports `resolveImprovement` (pure) and `prepareImprovement`
(filesystem effects only); no new public CLI verb, transport DTO, store or plugin framework.
`ImprovementPreparationRequest` is a discriminated union of `{mode:'profile', runId, profileId,
profileVersion?, targetPaths, bindings?, overrides?}` and `{mode:'contract', runId, contractPath}`.
Goal interpretation belongs to task 1534, which supplies a profile request plus diagnostic goal text.

`ImprovementProfileDefinition` has `schemaVersion:1`, `id`, `version`, `kind` (`code-latency` or
`structured-prompt`), `evaluatorAsset`, `metric`, `unit`, `aggregation`, `defaults`, `requiredBindings`.
The descriptor is trusted bundled data, not an arbitrary module loader. Definitions live at
`config/improvement/profiles/<id>.json`; adapter bytes live at
`config/improvement/evaluators/<id>.mjs`. Task 1531 tests an injected fixture catalog; tasks 1532/1533
own the two production descriptors/assets. Missing assets are unavailable, never successful stubs.

The optional root `improvement.profiles` map contains `{version, defaults?, bindings?}` per known
catalog id. `defaults` is a partial override of the existing contract's minGain/repetitions/
maxAttempts/maxWallClockMs/evaluationTimeoutMs/maxConsecutiveMisses fields; no monetary-cap or metric
override is added. Bindings are kind-specific records defined below. Reject unknown override keys,
profile ids/versions, wrong kinds and conflicting target bindings. Merge defined object members
recursively; arrays replace as whole values; null is invalid. Precedence remains bundled profile,
merged config and explicit run overrides. Enforce engine caps after merging, never clamp silently.
Missing semantic values, including an unqualified gain threshold, return needs-input.

The existing ADR-027 loader remains the only global/project config merger. Composition roots pass
the already-merged improvement slice and bundled asset root to the resolver; application services
must not call loadSpurConfig again. Value provenance is `bundled`, `merged-config` or `run-override`;
do not invent per-leaf global/project attribution from a merged object. Update the existing root
schema, `apps/cli/schemas/spur-config.schema.json` and config.example.yaml projection, not an inert
duplicate schema. Reuse bundledConfigRoot/bundle-config for installed assets. No whole live config
or environment values are copied into candidates.

`ImprovementPreparationResult` carries status (`ready|needs-input|unavailable|invalid`), reasonCode,
missingBindings/warnings and, only when ready, contractPath/resolutionPath/resolutionIdentity.
Ready means ready for baseline/calibration. Missing scope/evidence yields needs-input; missing
runtime/asset/compatible execution yields unavailable; malformed/conflicting input yields invalid.
No process, model, evaluator or live capability probe is run by either resolver function. Local
file/schema/capability-declaration checks are allowed; actual execution stays in the bounded engine.

### 8.2 Frozen evidence and hash semantics

Profile mode writes effective-contract.json, bindings.json, the copied adapter and resolution.json
under `.spur/run/<run-id>-improvement-preparation/`. Both tuning and final case files are explicit
bindings and protected inputPaths; the generated bindings and resolution files are protected too.
The adapter path goes in evaluatorPaths. Evaluator argv is exactly `[adapterPath, bindingsPath,
tuningCasesPath]`, final argv substitutes finalCasesPath, with a Bun runtime command. All paths
stored in the executable contract are project-relative. No recursive directory copying or implicit
dependency discovery occurs; explicit dependency files use protected inputPaths.

`resolutionIdentity` hashes a canonical semantic projection: mode, selected descriptor and adapter
content hashes, merged effective values, the normalized binding policy (evaluator argv, tunables and
case limits), stable valueSources labels, original project-relative
targets/evidence file hashes and declared execution identity. Sort object keys, preserve array order, and replace generated run-root
prefixes with logical artifact names. Exclude timestamps, absolute checkout paths, run ids and the
host runtime binary (a materialization detail, not resolved semantics) from
this semantic identity. The ordinary engine contract/file hashes still bind actual materialized
paths and bytes and may differ across run ids. A repeated identical request in the same run reuses
validated artifacts; a different request or changed frozen file in that run returns artifact-drift.
Tests must distinguish these identities instead of demanding identical path-bearing contract hashes
across different run ids.

The resolution record fields are schemaVersion=1, mode, profileSnapshot (when applicable),
valueSources, semanticInput, resolutionIdentity, effectiveContractHash, outputFiles and createdAt.
outputFiles binds generated adapter/bindings and project target/case identities; it excludes the
resolution record itself. Store no own byte hash (avoid a self-reference cycle). The contract
contains the resolution path, not its byte hash;
the engine records that source hash at initialize. Write managed files atomically, with resolution
published last, and refuse inconsistent or partial existing artifacts as artifact-drift; use a new
run rather than silently repairing evidence in place. Resume uses these frozen files. Changes
to frozen descriptor copies, bindings, cases, adapter, resolution or explicit original contract
refuse evaluation; changing a live config not consumed after freeze does not silently reconfigure
or invalidate a run. New runs resolve new config. Runtime policy bounds still apply.

Explicit-contract mode keeps its original source path/hash and never injects a profile, adds
protected files or rewrites caller fields. Its resolution record is diagnostic only; current engine
integrity remains authoritative. Source files are never adopted automatically. Preserve current
JSON/YAML normalization, monetary-cap refusal and unsafe-entry replay refusal.

### 8.3 Code-latency adapter protocol (task 1532)

Initial bindings are `{targetPath, exportName:'default', tuningCases, finalCases, inputPaths?,
warmupIterations, iterationsPerSample, sampleCount, maxRelativeSpread}`. Cases are a nonempty JSON
array of `{id,input,expected}` with unique ids. The target exports one JSON-input callable returning
a JSON value synchronously or asynchronously. targetPath is an entry in the explicit targetPaths;
additional editable module files remain explicit, and imported read-only dependencies are inputPaths.
The adapter invokes actual candidate code with fresh
cloned inputs; every result must deeply equal expected. Imported dependencies must be explicitly
declared; stdout-emitting or filesystem-mutating modules are unsupported if they violate existing
evaluation integrity. Arbitrary benchmark-output parsers are not added: existing benchmarks remain
supported through explicit custom argv contracts.

Defaults are warmupIterations=5, iterationsPerSample=10, sampleCount=5, maxRelativeSpread=0.25 and
the existing starter budgets (3 repetitions, 5 attempts, 600000ms wall, 30000ms evaluator, 3 misses).
No universal minGain is supplied; resolve it from qualified project/run evidence or request input.
Validate warmup as integer 0–1000, iterations 1–10000, samples 3–21 and spread 0–1 before execution.
Time only awaited callable execution, excluding cloning and correctness comparison. Each sample
is mean milliseconds per call across all cases/iterations; report its median as score, unit ms/call,
metric minimize. The outer engine still averages scores across repetitions. Include bounded sample
and spread diagnostics in stdout metadata retained by existing raw receipts, not new candidate files.

Relative spread is `(max(sample)-min(sample))/max(median, Number.EPSILON)`. Exceeding the configured
threshold or unmeasurable timing is an unavailable measurement (nonzero exit, no scalar score), not
a correctness failure or a fabricated zero. Wrong functional results produce passed=false. This is
a declared noise heuristic, not statistical significance. The existing ProcessExecutor owns the
finite deadline/group cleanup; do not add a competing watchdog. Final cases use the same protocol.

**Shared-process boundary (declared threat model, task 1532 review rounds 1-4).** The adapter imports
the candidate into its own process and measures it there, so the candidate shares the clock,
prototypes and process handles with the harness. The adapter hardens this class as far as in-process
measures reach: measurement/comparison primitives are captured before the import (clock, clone,
`Object.keys`/`entries`/`hasOwn`, `Array.isArray`, `Array.prototype.every`/`map`/`sort`,
`Math.*`, `Number`, `JSON.stringify`, `Reflect.apply`), every call path avoids prototype dispatch,
the result channel is sealed (`process.stdout.write` counted, `process.exit`/`reallyExit`/`abort`
stubbed, any `Object.prototype.toJSON` hook deleted before the envelope is serialized), any identity
drift on a watched global or a candidate stdout/process-control call refuses as `global-mutation`, and
a behavioural clock probe detects scale changes that binding alone can miss. Before import and
after sampling, the adapter times the same calibrated loop (about 5 ms) with both `performance.now`
and a pre-captured `Bun.nanoseconds`. Each phase keeps the pair with the shortest reference time
from five runs. The adapter divides each reading by its reference duration so that scheduler stalls
affect both clocks equally. A non-finite post/pre ratio or one outside 0.55–2.2 yields
`clock-distorted`.

The boundary is nevertheless a boundary: a candidate can write directly to file descriptor 1
(`writeSync`) or register process-exit handlers, which no in-process guard can intercept, and a
candidate that spends unbounded effort can distort its own measurement. That is accepted because the
subject is the operator's OWN candidate — a proposed edit of a file the operator authored and asked
to measure — not third-party untrusted code; a hostile candidate only falsifies its own result and
still passes through the unchanged final validation, source-integrity and adoption gates. The
smallest honest containment beyond this class is process/realm isolation of the candidate in its own
runtime, which §8.3 does not require and the engine does not support; it is the named upgrade path
if candidates ever come from an untrusted source.

### 8.4 Structured-prompt adapter protocol (task 1533)

Initial bindings are `{targetPath,tuningCases,finalCases,inputPaths?,execution:{command,args,identity},settingsPath?,
maxCases}`. This initial profile accepts one editable targetPath equal to the sole targetPaths entry;
additional context is protected inputPaths. The configured execution is a one-shot stdio-JSON bridge, not assumed to be raw agent
stdout or an installed skill loader. It receives one stdin object per case:
`{schemaVersion:1,caseId,prompt:<actual candidate bytes>,input,settings}` and returns exactly one
stdout object `{output:<JSON value>,costUsd?:<finite nonnegative evaluator cost>}`. Literal argv is
never built from the candidate or case text. No shell expansion, stored credentials, daemonization
or candidate-side session files are allowed. identity is a nonempty caller-declared bridge/model
version string, not a verified secret or an implicit version probe. Project-local bridge scripts
and their imported data/modules must be explicitly listed in inputPaths (settings/cases are added
as protected inputs automatically). A script path hidden in bindings.json is not automatically
frozen by the old outer argv validator. Validate declared local bridge-file arguments before
execution; do not discover dependencies by executing or scanning arbitrary imports. A project may adapt its configured model through this
binding; absence of a compatible bridge is unavailable, not a fallback to wording heuristics.

Cases are a nonempty JSON array `{id,input,expected,mustPass?}` with unique ids; expected is a nonempty flat object of finite
JSON scalar fields. Hard correctness requires matching key sets and value types for every output,
plus exact expected values on mustPass cases. Score is the fraction of cases with exact expected
values, metric maximize, unit fraction-correct. A wrong value on an ordinary case lowers the score;
it does not silently become a hard invariant or make every baseline require perfect accuracy.
Malformed bridge protocol/transport failure yields no measurement; an actual model output with
wrong structure is a measured passed=false result. Unsupported output schemas require custom argv.

Defaults are maxCases=10 per tuning/final split, 1 repetition, 5 attempts, 1200000ms wall, 120000ms
evaluator and 3 misses. maxCases may be explicitly bound from 1–1000; larger datasets need an explicit
bounded selection, never silent truncation. minGain must come from qualified config/run evidence.
Freeze cases, settings, execution identity and scoring policy. The summary shows the maximum case
call count `repetitions*((2+maxAttempts)*tuningCount+2*finalCount)`; it is an upper bound, not a cost
estimate. Calls execute serially inside the admitted evaluator. The outer ProcessExecutor owns
deadline/cancellation and Unix process-group cleanup; bridge children must not detach. Prove cleanup
with a real hanging descendant, and disclose other-platform limitations rather than claiming them.
Emit summed costUsd only if every call reports it; otherwise omit it so the engine retains null.
Complete mutation/LLM spend remains unknown even when evaluator spend is known.

### 8.5 Goal entry, workflow vars and qualification (task 1534)

Command flags: positional goal, repeatable `--target <file>`, `--profile <id>` and
`--overrides <json-object>` containing only `{defaults?,bindings?}`. Existing --contract/executor/
resume/dry-run and private --edit flags retain behavior. Contract mode rejects goal/profile/target/
overrides. Resume rejects new semantic inputs and consumes frozen evidence. Private --edit routes
directly to the existing edit procedure and cannot recursively prepare/start a run.

The skill frames a goal using current project evidence and submits a typed profile request; no
deterministic natural-language parser or extra model-provider platform is invented. Multiple viable
objectives/profiles, absent targets, minGain or necessary cases request only the missing consequential
fact. No directory/glob silently expands the target set. The pure resolver never interprets prose.

New workflow vars are `preparationRequest` (JSON string), `profileId` and existing contractPath;
private outputs are `__improvementPreparationStatus` and `__improvementPreparationReason`. Empty
preparationRequest preserves old contract-only routing. One preparation operation/action calls the
1531 service with config/asset roots injected by workflow-engine-factory/registerSpurBuiltins.
The transport omits runId; the action injects context.runId and refuses a conflicting supplied id.
profileId is a derived projection of preparationRequest, not a second selection authority; reject
a conflicting supplied value. JSON.parse the request once and validate nested numeric values
strictly; do not coerce quoted numbers into valid contract fields.
Do not overload approval-policy `profile` with scenario id. No duplicate experiment graph is added.
Workflow iterationBound and cost-budget entries are checked if routing or model stages change.

Qualification remains visible baseline then existing negative control, never a second hidden smoke
pass. A hard-incorrect baseline reports repair-required; missing/invalid measurements report
unavailable rather than repair-required. Preserve the old error text/receipt contract for explicit
callers; profile/goal diagnostics use ActionResult.data.reasonCode for baseline-incorrect versus
baseline-unavailable rather than parsing free-form errors. The existing ActionResult.data record
supports additive diagnostics; explicit callers retain their old error text and receipt shape.
Prepared status is never displayed as measured qualification. No mandatory confirmation is added
for an authorized unambiguous goal with complete bindings; unknown spend/sandbox/holdout limitations
remain explicit. No external publication, adoption, SIM writes or scheduler activation is implied.

Acceptance proof includes real engine/process adapter execution and installed-bundle assets. Prompt
stubs may prove protocol wiring but never live-model quality. Goal UX needs a recorded host dogfood
pass (code and prompt cases, actual actions/questions/timestamps) in addition to deterministic
framing-fixture tests; a mocked command is not evidence of live host interaction. New tests and
failure cases are authored before implementation; do not retrofit unit tests after production code.

Adapter proofs prepare through the application API against the packaged asset root, then invoke
the installed CLI's contract-only workflow route with that managed contract. Goal-entry grammar is
certified on the command and skill, separately from those adapter proofs. This avoids circular
prerequisites while testing real distribution behavior.
