---
kind: design
title: Goal-first measured improvement and scenario resolution
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I64, I63, I622, I625, I65, I66, I67, I68]
tags: [contract, profiles, measured-improvement]
---

# Goal-first measured improvement and scenario resolution

## 1. Issue and scope

I63 supplies bounded experiments, explicit JSON/YAML contracts and authoring references. It does
not supply typed scenario resolution or deterministic goal preparation. I64 proposes those seams
without replacing its state machine. The approved plan is
[goal-first improvement brainstorm](../plans/2026-12-04-goal-first-improvement-brainstorm.md).
This satellite describes future behavior; [measured improvement](measured-improvement.md) remains
the current runtime contract. Implementation is not authorized by this planning run.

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

Introduce an application-owned preparation/resolution module adjacent to existing workflow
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

## 4. Proposed inputs, defaults and artifacts

Three mutually exclusive semantic modes are exposed by the thin command/skill:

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
produces equivalent identities. Once frozen, config/profile/fixture drift refuses replay.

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

Code latency uses a compatible existing benchmark or a supplied fixture binding that executes the
candidate callable on representative inputs with expected outputs. Its adapter checks every hard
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

No new ADR is required at planning: this extends ADR-021 application ownership and existing config,
workflow and capability boundaries with an additive contract. A meaningful ownership/dependency
change discovered during implementation must return for architecture judgment, not hide in an adapter.
The implementation updates current design/03/04 and installed capability docs only as facts change.
This proposed satellite and the four backlog features retain the staged scope and rejected alternatives.
