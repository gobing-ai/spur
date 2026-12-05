# Prepare a qualified experiment contract

This is the explicit-contract/custom-argv path. Goal/profile entry uses the [profile guide](profile-guide.md)
and writes a managed effective contract; it does not require a hand-authored file. Both paths share
this runtime normalization, frozen identity and visible baseline/negative-control qualification.

Use this guide before creating a contract, or when a baseline cannot be evaluated. Read
[best practices](best-practices.md) when choosing the measurement and controls. The
[schema](contract.schema.json) supplies editor assistance; runtime checks remain authoritative.

## 1. Write down the decision before choosing a score

State the desired outcome, the score's unit and direction, hard correctness requirements, the
editable artifact, and what evidence would justify adopting a change. Keep this rationale in
the experiment brief or task context; arbitrary narrative fields in a contract are ignored.

Example: reduce normalization latency in milliseconds while preserving exact outputs for every
declared case. For a prompt, improve correctly extracted records divided by total cases while
requiring valid output structure and no forbidden fields. State the aggregation policy and
failure behavior in the evaluator. A weighted score must not allow a hard correctness failure
to be offset by a performance gain.

## 2. Start from the appropriate format and target example

| Target | JSON | YAML | Example score |
| --- | --- | --- | --- |
| Code | [code.json](examples/code.json) | [code.yaml](examples/code.yaml) | Lower measured latency, with exact-output correctness |
| Prompt/skill | [prompt.json](examples/prompt.json) | [prompt.yaml](examples/prompt.yaml) | Higher fraction of correct actual model outputs |

These are authoring templates, not complete runnable benchmarks. Supply the named files and an
evaluator implementing the stated measurement; the sample gains and limits are starting points,
not calibrated recommendations for your task. Paths resolve from the project root, regardless of
where the contract itself is saved. Ordinary JSON files use JSON parsing; `.yaml` and `.yml`
files (case-insensitive) use YAML parsing and then the same runtime normalization and checks.

Keep numeric values numeric in YAML: `repetitions: 3`, not `repetitions: "3"`. Quote
`'{candidateDir}'` in flow-style argv lists so braces remain literal text. Use one mapping per
file and no duplicate keys. YAML comments are permitted. Editing the source contract after
initialization, even comments, is treated as drift: create a new experiment instead.

Associate the schema through your editor's JSON/YAML configuration using its local installed
path. A JSON `$schema` field or YAML language-server comment is editor metadata, not an instruction
for Spur to fetch or enforce a schema. No network schema fetch occurs during contract loading.
The schema rejects unknown fields to catch typos; the runtime currently ignores unknown fields.

## 3. Declare the complete file set

- `targetPaths`: nonempty unique list of editable regular text files.
- `inputPaths`: optional unique list of protected dependencies, fixtures, rubric and model settings;
  defaults to an empty list. Include both tuning and final fixtures.
- `evaluatorPaths`: nonempty unique list of protected evaluator implementation files.

Use relative file paths, not directories or globs. Targets cannot overlap protected files. No
traversal or symlinks are allowed. Only declared files enter the snapshots; source-tree files and
the contract are not implicitly copied. Declare imported local modules and transitive data inputs.
External runtimes, packages, services and model versions must be pinned by their owner and remain
available to the evaluator. Never put credentials in contracts, fixtures or model-settings files.

## 4. Establish the evaluator protocol

`evaluator` and optional `finalEvaluator` contain a nonempty `command` and an optional string
array `args` (default `[]`). They run without a shell in the snapshot directory. Use literal argv;
shell operators, redirects, environment assignment and expansion are not interpreted. Put required
logic in a declared evaluator script. `{candidateDir}` is replaced with the snapshot directory;
the same directory is available through `SPUR_IMPROVEMENT_CANDIDATE_DIR`.

Print exactly one JSON object to stdout, for example:

```json
{"score": 0.84, "passed": true}
```

The score must be finite and `passed` a boolean. Optional nonnegative `costUsd` records partial
evaluator spend. Put diagnostics on stderr, never credentials. Exit successfully only when a valid
measurement can be returned. A subprocess failure, timeout or malformed result cannot win.

Before launching, run the evaluator on a scratch copy of the declared baseline files using the
same cwd and argv. Confirm that dependencies resolve and that stdout follows the protocol. Then
try a deliberately bad target: it must fail correctness or score worse. Workflow initialization
and negative-control calibration repeat these checks authoritatively; `--dry-run` does not.

## 5. Choose limits from the measurement

| Field | Meaning and accepted range |
| --- | --- |
| `metric` | `maximize` or `minimize` |
| `minGain` | Finite nonnegative absolute score difference; zero still rejects ties |
| `repetitions` | Integer 1–20; all repetitions must pass, scores are averaged |
| `maxAttempts` | Integer 1–15 |
| `maxWallClockMs` | Integer 1–86,400,000; includes host pauses |
| `evaluationTimeoutMs` | Integer 1–600,000 per evaluator process |
| `maxConsecutiveMisses` | Integer 1–`maxAttempts` |

These fields are required; schema examples do not supply implicit runtime defaults. Optional
`finalEvaluator` checks baseline and finalist on the same final measurement. Without it, the tuning
evaluator is reused, which gives no separate final-case evidence. Omit `maxCostUsd`: any value is
refused because complete model and evaluator spend cannot currently be enforced.

## 6. Readiness check

Proceed when the objective and score units are documented, baseline correctness is established,
the bad control is detectable, all dependencies are declared or explicitly pinned externally,
limits fit the expected evaluation duration, and the gain exceeds observed noise. Record whether
final cases are separately owned and what the host can inspect. A contract can be structurally
valid while measuring the wrong outcome; neither schema validation nor a dry run establishes
measurement quality. Final adoption still requires normal review and task gates.
