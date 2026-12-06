# Prepare a typed profile request

Use this guide for goal/profile entry. It supplements rather than replaces the explicit
[contract guide](contract-guide.md). The host interprets prose with project evidence; the resolver is
deterministic and never interprets natural language.

## 1. Establish semantics before defaults

Inspect the proposed targets, their callers/tests and existing cases or execution bridges. Choose
`code-latency` only for a JSON-callable code target with representative exact-output cases and a
qualified latency threshold. Choose `code-peak-rss` only for a single-process, JSON-callable code
target whose cost is resident memory rather than time — the measurement is the peak RSS of one fresh
worker process per sample, so it includes runtime start-up, covers one process only, and says nothing
about heap, the process tree or spawned work. Choose `structured-prompt` only for one editable prompt
with fixed cases, expected structured outputs and a declared execution binding that receives the
candidate prompt bytes. Choose `loaded-skill-behavior` only when the subject is a SKILL's actual
instruction bytes: it needs a declared entry plus its complete support-file set, a frozen 
`execution` bridge that launches a FRESH isolated conversation and applies those contents as task
instructions, a frozen `executionIdentity` (executor/model, optionally version + settingsHash) and
`controlSkills` (good/broken manifests plus a tuning-drawn case subset with at least one `mustPass`).
A bridge that substitutes an installed skill, continues a previous conversation or answers from the
installed baseline cannot qualify: the adapter compares the consumed manifest hashes and the
reported identity, and refuses when the good control fails or the broken control stops
discriminating. Choose `workflow-eval` only for ONE workflow YAML whose cost is fixture-run wall time:
its bindings carry a `workflowEval` object (pinned `sourceCommit`, `samples` >= 3, `executor`,
`comparator`, thresholds, optional extra fixtures/support files), `tuningCases`/`finalCases` name the
tuning and holdout fixture files (distinct bytes). The parent never measures: each phase pauses on a
sealed request that the operator services in a clean shell with
`spur workflow eval --improvement-request <path> --json`, then resumes with
`spur workflow continue <run-id> --answer-text <result.json> --json`; continue refuses (`receipt-missing`, `receipt-mismatch`)
before mutating the run. Otherwise report needs-input or unavailable; do not invent a score from
wording, line count or a generic test-pass count.

A request needs `mode: "profile"`, `profileId`, explicit `targetPaths`, and enough project/run
bindings to satisfy the descriptor. Every profile requires `targetPath`, `tuningCases` and
`finalCases`; structured prompt also requires `execution`; workflow-eval also requires
`workflowEval` and exactly one target; code-peak-rss also requires
`controlPaths` (`low`/`high`/`wrong`, three distinct files) and `minControlSeparationBytes`.
`minGain` must come from project or run evidence — for code-peak-rss it is an absolute byte delta,
not a ratio. Code latency can declare sampling policy and protected dependency paths.
Code-peak-rss can declare `samples`, `iterations`, `maxRelativeSpread` and protected dependency
paths, and its calibration controls are frozen inputs: changing them is a new run. Structured prompt
can declare protected bridge/settings paths, `maxCases` and an execution identity. No directory,
glob, secret or implicit all-file target is valid.

The `code-peak-rss` trust limit belongs in the summary you give the operator: the adapter cannot
sandbox arbitrary code. Peak RSS is read by the parent from the exited worker, so a hostile candidate
cannot forge the metric, but correctness is attested by that worker's own results envelope, and a
workload that allocates outside itself (spawned processes, services) is out of contract. Qualify
bundled fixtures, never claim aggregate child-process memory, and treat an OOM or worker crash as
failure rather than improvement.

## 2. Apply typed overrides once

Project settings and `--overrides` use only `{defaults?,bindings?}`. Defaults are the six existing
engine tunables: `minGain`, `repetitions`, `maxAttempts`, `maxWallClockMs`, `evaluationTimeoutMs` and
`maxConsecutiveMisses`. Numeric JSON values remain numbers. Objects merge recursively and arrays
replace as whole values. The resolver applies bundled profile, merged config, then run overrides,
and refuses values above engine limits instead of clamping them.

The workflow transport is the request serialized into `preparationRequest`, with `profileId` repeated
only as a checked projection. Omit `runId`; the action supplies `context.runId` and rejects conflict.
An empty request is the unchanged explicit-contract route. Do not use approval-policy `profile` as a
scenario selector.

The `loaded-skill-behavior` trust limit belongs in the operator summary too: a bridge is trusted
executable code, so hashes prove which bytes were sent, never that the host obeyed them. Fixture
receipts prove protocol only — qualification needs one inspected real-host loading run. A bridge
must recompute `loadedSkill.manifestHash` from what it actually installed: SHA-256 of
`JSON.stringify({entry, files})` with `files` the `{path,sha256}` pairs sorted by path (no contents).
It must make declared support files readable in the session, keep the raw invocation and
transcript, and refuse (nonzero, `unsupported` on stderr) a manifest its host cannot load natively.
The Spur repo keeps one qualified Claude Code example under
`docs/report/2026-12-05-loaded-skill-real-host/`. Exact-match
assertions measure declared response behaviour; they are not evidence that a tool ran, and this
profile makes no claim about installed-skill discovery.

## 2a. Bind a proposal (optional)

`--proposal <id>` + `--measurement-context <path>` bind one existing proposal to the experiment.
The proposal must be `queued` or `evaluating`, target a declared file (or a directory containing the
whole declared set), and have no active keyed cooldown; its finding key, hypothesis and autonomy tier
are frozen into `lineage.json`, and the bounded 200-row recall is frozen into `memory.json` as
protected inputs. A tier is metadata, not adoption permission. Recalled outcomes are partitioned:
`compatible` (envelope v1 with the same comparison key, and verified-adoption evidence for a
positive), visible-but-uncomparable `advisory` (legacy/partial/`pr-opened`), and `invalid-context`
(another experiment's envelope). Incompatible history is never ranked against current scores, and an
empty compatible set is not proof that no history exists. Binding, calibration and candidate
acceptance never transition the proposal or write a trial — recording is the separate outcome step.

## 2b. Record an outcome (explicit, separate step)

`--record-outcome <path>` is a record-only invocation: it validates one evidence file and records one
decision, then terminates. It accepts no goal, profile, contract, edit mode, override or resume input.
`promoted` requires a passing final validation whose winner cleared the declared `minGain`, plus the
adopted target hashes AND a separate post-adoption verification over the SAME hashes — a candidate win
alone is never adoption. `rejected` requires conclusive independent evidence and a root cause; a
rejection of a measured improvement is refused. Recording is idempotent: the trial id is derived from
the canonical decision fingerprint, so a retry replays the original decision without extending
cooldown or overwriting newer proposal state, while a different decision for the same proposal is
refused. The evidence `direction`, `metric`, `unit` and `minGain` must be declared — the recorder
cannot read your experiment's contract.

## 3. Read preparation honestly

The one preparation operation reads local descriptors/evidence and writes:

- `effective-contract.json` — the engine's normalized measurement contract;
- `bindings.json` and the copied standalone adapter;
- `resolution.json` — descriptor/config provenance, protected identities and structured-prompt
  call-bound when cases are readable. Code-peak-rss control modules appear here too: they are frozen
  evidence, so calibration is reproducible from hashed bytes rather than from a live re-read.

It spawns no evaluator, model or health-check subprocess. `ready` admits only the visible baseline,
then the existing negative control. It is not measured qualification. `needs-input` names missing
semantics/evidence, `unavailable` names missing assets/execution support, and `invalid` names malformed
or conflicting input. A hard-incorrect baseline is `repair-required`; failed/malformed measurement is
`baseline-unavailable`/`unavailable` instead.

Summarize target, metric/unit/aggregation, hard correctness, cases, limits, call-bound and artifact
path before execution. Do not insert a routine confirmation for complete authorized intent. Unknown
complete spend remains unknown, fixture bridges prove protocol only, and source adoption, SIM writes
and scheduling remain outside preparation and experiment acceptance.
