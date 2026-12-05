---
kind: design
title: Qualified process-memory and loaded-skill evaluator profiles
status: proposed
created_at: 2026-12-04
updated_at: 2026-12-05
related: [I64, I65]
tags: [measured-improvement, evaluator, qualification]
---

# Qualified process-memory and loaded-skill evaluator profiles

## 1. Issue and scope

I65 extends the [I64 catalog and preparation contract](goal-first-measured-improvement.md#8-ready-depth-contract-freeze-2026-12-04)
with `code-peak-rss` and `loaded-skill-behavior`. This is an implementation plan; neither profile
exists yet. The scope is two qualified experiments through the existing bounded improvement loop.
Profile readiness means ready for calibration, not a claim that a runtime or model has passed.

Memory means process-local peak resident memory, including runtime startup. Skill behavior means
observable structured outcomes after executing the supplied instruction bytes. Process-tree memory,
heap statistics, artifact-size collection and native skill-discovery conformance are outside this
delivery. No new CLI verb, provider SDK, dependency, workflow graph, mutation engine or automatic
adoption is needed. Explicit JSON/YAML contracts retain their current path and semantics.

## 2. Context and constraints

The current engine parses finite numeric `score` and boolean `passed` in `parseMeasurement`
(`packages/app/src/workflow/actions/measured-improvement.ts:310`); `sourceIntegrity` starts at
`:230`. It already owns baseline, incumbent selection, tuning/final evaluation, repetition and
bounded execution. These adapters must not introduce another selection loop or weaken final gates.

The repository-only runner at `scripts/commands/skill-eval.ts:7` replays transcripts or judges live
transcripts. It does not bind a candidate skill. Its fixtures may inform new cases; its keyword judge
cannot qualify candidate behavior. File hashes and a bridge receipt establish reproducibility
within a trusted evaluator, not cryptographic attestation or sandboxing.

An installed Bun subprocess probe on 2026-12-04 exposed `resourceUsage().maxRSS` after exit. The
[official API](https://bun.sh/reference/bun/Subprocess/resourceUsage) defines this field in bytes.
Runtime availability and useful workload sensitivity still require E2E qualification. The existing
finite-deadline process executor owns Unix process-group cancellation
(`node_modules/@gobing-ai/ts-runtime/src/process-executor.ts:71`); workers and bridges stay attached
to that group. Do not add a competing watchdog, daemonize or detach.

## 3. Solution and ownership

Extend I64's `ImprovementProfileDefinition.kind` and strict kind-specific bindings in
`packages/config/src/improvement.ts`. Reuse `resolveImprovement` and `prepareImprovement` under
`packages/app/src/workflow/improvement/`; those paths are the current I64 runtime. I65 adds kinds
and does not replace that seam.
Descriptors live in `config/improvement/profiles/<id>.json`; self-contained adapters and their
declared worker assets live in `config/improvement/evaluators/`. Include every copied worker in
`evaluatorPaths` and the frozen resolution manifest. Use the existing bundle-config asset route,
config facade, root config schema and generated JSON-schema projection. No second catalog loader.

Each vertical task owns its descriptor, adapter, kind-specific schema, goal-selection guidance,
authoring example and installed-package proof. They touch small shared schema/catalog call sites;
serialize implementation in one tree. Task dependencies on I64 keep implementation on the
delivered preparation interface. Do not create a separate horizontal integration task.

The current `measured-improvement` workflow and `/sp:dev-improve` will consume both profiles through
the I64 preparation seam. Neither profile exists yet.
Missing bindings produce `needs-input`; unsupported declared capability produces `unavailable`;
invalid shapes produce `invalid`. Preparation does file/schema checks only, with no child, model or
live capability probes. Baseline evaluation performs calibration within the engine's deadline.

### 3.1 Shared qualification and identity

Both profiles require explicit tuning and separate final case files, nonempty unique case IDs,
declared gain thresholds, fixed execution settings, versioned descriptors/adapters and explicit
regular-file inputs. Reject overlapping tuning/final IDs and identical split content; these checks
cannot prove semantic independence, which remains the case author's responsibility. Cases and
controls are protected inputs; only declared targets can change in a candidate.

Extend the existing semantic resolution identity with the selected metric, worker/bridge files,
consumed skill manifest when applicable, runtime/platform/architecture, expected executor/model
identity and deterministic settings. Do not copy environment secrets. Preserve I64's canonical
logical-path hashing, config precedence and frozen-resume semantics. Before scoring, compare actual
relevant runtime and receipt identity with the frozen values; mismatch refuses evaluation/resume.
Unused live config changes do not invalidate a frozen run. Same semantic request in a different run
directory retains the same semantic identity.

Evaluator stdout remains exactly the engine's JSON measurement envelope. Put bounded, redacted
diagnostics on stderr and retain qualification detail through the existing raw-sample/receipt path.
Use established I64 failure routing: unavailable capability and execution failure are distinct
reason codes and emit no numeric measurement. A completed, correctly measured candidate with wrong
functional output may return its real metric with `passed:false`. Never synthesize zero or Infinity
as an unavailable score. Preserve previous incumbent and final-case behavior in all failure paths.

## 4. Profile contracts

### 4.1 `code-peak-rss` version 1

Metric: `process_peak_rss_bytes`, unit `bytes`, direction minimize. One declared JSON-callable
target entry is loaded by a bundled fresh Bun worker, with read-only dependencies explicitly listed
in `inputPaths`. Reuse I64's latency-case `{id,input,expected}` shape and deep JSON equality. The
worker imports the candidate entry and executes the full split with cloned inputs; it cannot return
its own resource score. The parent adapter reads `resourceUsage().maxRSS` after that worker exits.

Each sample uses a fresh process with the same cwd, runtime and workload. Initial bindings add
`samples` (default 5, integer 3–21), `iterations` (default 10, integer 1–10000),
`maxRelativeSpread` (default 0.25, 0–1) and `workloadMode:'single-process'`. There is no warmed
process reuse or subtraction of startup overhead. Per-evaluation score is the median sample peak;
relative spread is `(max-min)/median`. The existing outer repetition mean remains explicit in the
descriptor/summary. Reject missing, nonpositive or nonfinite RSS and spread above the threshold;
do not label them stable gains. Hard correctness must pass in every sample, tuning and final.

The workload contract forbids spawned work, external services and uncontrolled filesystem effects.
The adapter cannot sandbox arbitrary code; disclose this trust limit and qualify bundled examples
with controlled, single-process fixtures. A declaration is not proof that adversarial code complies.
Do not present the result as aggregate child-process memory. Keep bounded stdin/stdout/stderr and
the outer evaluation deadline; an OOM or worker crash is failure, not an improvement.

Calibration uses frozen correct low/high-allocation controls for the same workload and verifies a
declared sensitivity separation before accepting baseline measurements. Control thresholds belong
to the workload bindings, not a universal percentage. Require explicit `controlPaths` and
`minControlSeparationBytes`; validate distinct file hashes. A deliberately incorrect low-memory
control must fail correctness. Run controls at each evaluator invocation; include their time in the
existing bound. All controls use the same runtime, cases and sample rules. This ensures calibration
cannot accidentally qualify one runtime and measure another. No model calls or monetary cost apply.

### 4.2 `loaded-skill-behavior` version 1

Metric: `behavior_case_pass_fraction`, unit `fraction`, direction maximize. Reuse I64's structured
prompt bridge and case semantics, extending the request/response strictly for actual instructions.
There is one target skill entry file and an explicit list of skill-relative regular support files.
Freeze the complete declared manifest, reject traversal/symlinks/duplicate paths and do not infer
files from installed skill names. Support files may be targets or protected inputs as declared.
Unlisted dynamic imports/references are unsupported for this profile. Preparation does not install
or overwrite a user's skills.

For each case the adapter reads the actual candidate files, hashes their bytes, and passes:

```json
{
  "schemaVersion": 1,
  "caseId": "needs-verification",
  "skill": {
    "entry": "SKILL.md",
    "files": [{"path": "SKILL.md", "sha256": "…", "content": "actual bytes"}],
    "manifestHash": "…"
  },
  "input": {},
  "settings": {},
  "expectedExecutionIdentity": {"executor": "configured", "model": "explicit"}
}
```

The bridge is a frozen operator-configured executable with argv, not a shell string or new provider
layer. It must launch a fresh isolated conversation and apply these contents as actual task skill
instructions, with declared support files available in that context. It cannot substitute installed
skills, continue a previous conversation or let the caller's unrelated instruction files override
the supplied skill. If the configured host cannot do this, it returns unsupported. Merely adding a
path or hash to the ordinary user question is not candidate loading.

Successful response extends I64's `{output,costUsd?}` with
`loadedSkill:{entry,manifestHash,files:[{path,sha256}]}` and
`executionIdentity:{executor,model,version,settingsHash}`. Every response must match the candidate
manifest and frozen identity. Capture the bridge invocation and loading receipt in bounded raw
evidence. A bridge is trusted executable code: dishonest self-reports cannot be prevented by hashes.
The real-host dogfood must inspect the actual loading invocation and show instruction sensitivity;
fixture receipts alone are insufficient.

Cases remain `{id,input,expected,mustPass?}` with nonempty flat scalar expected output fields,
unknown output fields handled exactly as I64, and deterministic exact matching. A case passes only
when its complete declared expected subset matches; score is passing cases / evaluated cases.
Shape validation and mandatory cases are hard gates. No substring/keyword heuristic, LLM judge,
universal skill score, or claim about tool effects is added. A structured assertion such as
`verificationRequired:true` measures that declared response behavior; it does not prove a real test
or tool ran. Tool/action-trace assertion metrics require a separately qualified future profile.

Bindings require `bridge`, `executionIdentity`, `skillFiles`, tuning/final cases, and
`controlSkills:{good,broken}` with explicit manifests plus a nonempty control case subset drawn from
tuning only. On each evaluator invocation run both controls with identical settings: good must pass
all selected assertions, broken must produce valid structured output but fail at least one named
mandatory assertion. Timeout, malformed output or unavailable execution on a control is not useful
negative evidence and refuses qualification. Distinct hashes alone are insufficient. A bridge that
returns an installed baseline for both controls must fail qualification.

Reuse I64's max-case limits and bounded outer execution. In a baseline/candidate/final evaluation,
two control calls per control case precede the split calls. For outer repetitions `r`, attempt cap
`A`, tuning count `T`, final count `F`, and control count `C`, the declared upper bound is
`r * ((2+A)*(T+2*C) + 2*(F+2*C))` bridge calls, including final evaluations. Show this bound before
execution. Include control costs in the sum only when every actual call reports a finite known
cost; otherwise cost stays unknown. Do not promise a monetary cap the engine does not enforce.

## 5. Verification and handoff

Write E2E failure cases before adapter implementation. Each task delivers an installed-package
artifact with package/runtime identity, exact repeatable command, frozen fixture hashes, effective
contract/resolution, baseline/candidate/final receipts and negative outcomes. Avoid writing mirror
unit tests after code. Use existing workspace E2E conventions and owning checks.

Resource proof covers high/low and wrong-output controls, a repeatable actual RSS improvement,
over-noisy workload refusal, unavailable RSS, crash/timeout, source mutation and final-only failure.
Recorded sample fixtures can verify refusal logic; an actual runtime workload must establish the
metric works. Sensitivity thresholds are environment-specific, explicit and persisted.

Skill proof covers actual candidate and support-file loading, good/broken control sensitivity,
installed-baseline substitution, wrong/missing receipt, wrong model/version, missing loader,
malformed output, timeout, cost-unknown propagation, target/input drift and a final-only mandatory
failure. A real configured host/model run and inspected loading invocation are mandatory for a
qualified result. If unavailable during implementation, keep the task blocked/incomplete and record
the exact unsupported capability; mock success cannot substitute for delivery evidence.

For each profile verify installed goal-first preparation, needs-input with no execution, dry-run,
resume/drift, explicit JSON/YAML compatibility, bundle discovery outside the repository, and the
existing no-source-adoption invariant. Update profile authoring examples and the measured-improvement
skill's scenario-selection guidance in the same vertical task. Run applicable task gates; run the
repo-wide feature verification once both tasks and I64 dependencies are complete.

## 6. Tradeoffs and decisions

Catalog extension is chosen over a new evaluator registry or mutation engine because I64 already
owns qualification, freezing and execution. Peak RSS is chosen over instantaneous sampling because
its semantics are explicit; it adds runtime/startup variance and excludes process-tree claims.
Structured behavior cases are chosen over transcript keywords because their scope and failure
conditions are auditable; case quality remains the author's responsibility.

No new lasting architecture boundary is introduced, so this feature needs no new ADR. The owning
current architecture remains unchanged until implementation. The design deliberately does not
claim native skill discovery, universal LLM quality, sandbox enforcement or guaranteed savings.
No unresolved product-scope decision blocks decomposition; runtime qualification is implementation
evidence, not a fact assumed by this plan.
