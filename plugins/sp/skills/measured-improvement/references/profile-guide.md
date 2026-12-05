# Prepare a typed profile request

Use this guide for goal/profile entry. It supplements rather than replaces the explicit
[contract guide](contract-guide.md). The host interprets prose with project evidence; the resolver is
deterministic and never interprets natural language.

## 1. Establish semantics before defaults

Inspect the proposed targets, their callers/tests and existing cases or execution bridges. Choose
`code-latency` only for a JSON-callable code target with representative exact-output cases and a
qualified latency threshold. Choose `structured-prompt` only for one editable prompt with fixed
cases, expected structured outputs and a declared execution binding that receives the candidate
prompt bytes. Otherwise report needs-input or unavailable; do not invent a score from wording,
line count or a generic test-pass count.

A request needs `mode: "profile"`, `profileId`, explicit `targetPaths`, and enough project/run
bindings to satisfy the descriptor. Both profiles require `targetPath`, `tuningCases` and
`finalCases`; structured prompt also requires `execution`. `minGain` must come from project or run
evidence. Code latency can declare sampling policy and protected dependency paths. Structured prompt
can declare protected bridge/settings paths, `maxCases` and an execution identity. No directory,
glob, secret or implicit all-file target is valid.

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

## 3. Read preparation honestly

The one preparation operation reads local descriptors/evidence and writes:

- `effective-contract.json` — the engine's normalized measurement contract;
- `bindings.json` and the copied standalone adapter;
- `resolution.json` — descriptor/config provenance, protected identities and structured-prompt
  call-bound when cases are readable.

It spawns no evaluator, model or health-check subprocess. `ready` admits only the visible baseline,
then the existing negative control. It is not measured qualification. `needs-input` names missing
semantics/evidence, `unavailable` names missing assets/execution support, and `invalid` names malformed
or conflicting input. A hard-incorrect baseline is `repair-required`; failed/malformed measurement is
`baseline-unavailable`/`unavailable` instead.

Summarize target, metric/unit/aggregation, hard correctness, cases, limits, call-bound and artifact
path before execution. Do not insert a routine confirmation for complete authorized intent. Unknown
complete spend remains unknown, fixture bridges prove protocol only, and source adoption, SIM writes
and scheduling remain outside preparation and experiment acceptance.
