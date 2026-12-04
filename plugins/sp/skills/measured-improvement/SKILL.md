---
name: measured-improvement
requires: [cli:spur, local-fs]
description: >-
  Run an explicitly requested measured-improvement experiment over code or prompt/skill artifacts.
  Frame the objective, freeze an evaluator, drive bounded candidates and report durable evidence.
---

# Measured improvement

Activate only after an explicit request for an improvement experiment, directly or through
`/sp:dev-improve`. Ordinary task execution never starts this loop automatically. Use any configured
executor capable of the target work; no provider or model name is embedded in the protocol.

## Prepare the experiment

When preparing a contract, read the [contract guide](references/contract-guide.md) and
[best practices](references/best-practices.md). Use the [authoring schema](references/contract.schema.json)
for editor assistance and the guide's paired JSON/YAML examples for the target type. The runtime
checks file identity, calibration and limits; schema validity alone does not qualify an evaluator.

Read the artifact, its callers, existing tests/evaluators and the operator's objective. Reuse a
repeatable evaluator where available. Otherwise establish a focused evaluator before mutation.
State what its score proves and what it does not. Ask only for missing objective or constraints
that change correctness. Save a JSON (`.json`) or YAML (`.yaml`/`.yml`) contract in the project root.
Both formats use the same runtime validation; keep numeric fields numeric. For example:

```json
{
  "targetPaths": ["src/module.ts"],
  "inputPaths": ["grader/cases.json"],
  "evaluatorPaths": ["grader/evaluate.mjs"],
  "evaluator": {"command": "bun", "args": ["grader/evaluate.mjs", "{candidateDir}"]},
  "metric": "maximize",
  "minGain": 0.01,
  "repetitions": 2,
  "maxAttempts": 5,
  "maxWallClockMs": 600000,
  "evaluationTimeoutMs": 30000,
  "maxConsecutiveMisses": 3
}
```

Only `targetPaths` may change. Include runtime dependencies as protected `inputPaths`: the workspace
copies declared regular text files, not the entire repository. Paths cannot traverse or use symlinks.
Evaluator argv runs in the candidate directory, with `{candidateDir}` substitution and
`SPUR_IMPROVEMENT_CANDIDATE_DIR`. It prints one strict JSON object:
`{"score": <finite number>, "passed": <boolean>, "costUsd": <optional nonnegative number>}`.
Confirm baseline correctness, a detectable bad control and measurement noise before mutation;
use the guide's readiness check. `--dry-run` checks routing, not these properties.

`minGain` is an absolute score difference. Ties never win, even at zero minimum gain. Every
repetition must pass correctness; scores are averaged. Choose repetitions and gain appropriate to
measurement noise. `maxAttempts` is at most 15 to fit the workflow transition bound. Optional
`finalEvaluator` has the same argv shape and checks baseline and winner outside candidate selection.

Do not claim total cost enforcement: optional `maxCostUsd` is refused because complete mutation and
evaluation costs are unavailable. Missing cost remains null; evaluator-reported spend is partial.

## Start or resume

Use `spur workflow run measured-improvement.yaml --vars <JSON> --json` with the installed CLI;
inside the Spur checkout use `bun apps/cli/src/index.ts` instead of the `spur` executable.
Publish `workflow show measured-improvement.yaml --format todo --json`, then run the bundled
`workflow run measured-improvement.yaml --vars <JSON> --json`. Pass paths as argument data.

- Omitted or `--executor host`: vars `{"contractPath":"experiment.json","executor":"host"}`.
  Perform the returned host work items in this session.
- `--executor auto` or a configured name: vars
  `{"contractPath":"experiment.json","executor":"subprocess","agent":"auto"}` (replace `agent`
  for a name). Start with `--async`, then inspect `workflow trace <run-id> --follow --json`.
- `--dry-run`: forward the CLI flag; it validates routing, not evaluator correctness.
- `--resume <run-id>`: inspect the trace and current work item, then continue that run; never
  initialize a replacement experiment or replay a completed final evaluation.
  Normal host pauses resume through receipts. If the engine refuses an unsafe interrupted-entry
  replay, report that refusal and the retained incumbent path; do not force or fake a resume.

No scheduler or ordinary task invokes this workflow. Evidence lives under
`.spur/run/<runId>-measured-improvement/`: frozen contract and hashes in `state.json`, retained
snapshots, numbered operation receipts, and final `receipt.json`. Source files stay unchanged.

## Perform an edit stage

The workflow invokes this command with `--edit --phase <negative|candidate> --directory <path>
--run-id <id> --receipt <path>`. Do not recursively start a workflow.

1. Read the run's state from the project root. Confirm the supplied directory and phase. The
   host invocation stays rooted in the project for its pause/resume bookkeeping. Subprocess
   invocations run in the snapshot; only the executor's exact receipt/session files are excluded
   from scope comparisons. This is not a sandbox against explicit writes elsewhere.
   Edit only declared targets under the supplied directory; never edit source, grader, inputs,
   incumbent snapshots or state.
2. For `negative`, deliberately break correctness or lower the baseline score. An
   indistinguishable control blocks optimization.
3. For `candidate`, make one hypothesis-driven change. Use prior outcomes to avoid repeating
   failed ideas. Do not create undeclared files.
4. Write the supplied edit marker as JSON with phase, hypothesis, changed target paths and rationale.
   It completes the edit, not evaluation.
   If no viable candidate can be produced, set marker `outcome` to `failed` and include a reason;
   the completed edit-stage work item may then resume normally and deterministically reject it.

For a host pause, the marker is distinct from the workflow completion receipt. Write
`.spur/run/<runId>/receipts/<state>.json` with real timestamps and exact work-item state:

```json
{"runId":"<runId>","state":"candidate","executor":"host","outcome":"done",
 "startedAt":"<RFC3339>","finishedAt":"<RFC3339>","files":["<edit-marker-path>"],"reason":null}
```

Run `workflow continue <runId> --answer-text <completion-receipt-path> --json`. Perform subsequent
work items until terminal. The engine owns guards, evaluation and transitions; never rerun those
steps manually. Subprocess workers write the edit marker and return; `agent.run` writes their
workflow completion receipt.

## Interpret and deliver evidence

The next admission restores the confirmed incumbent after rejection. Repeated admission records
an unfinished edit as interrupted and consumes an attempt. Resume checks frozen inputs and elapsed
limits before accepting a completed edit. Attempts, samples, parent snapshots and hypotheses are
durable; only a meaningful hard-correct improvement advances the incumbent.

Finalization compares baseline and winner using the same final evaluator, and blocks delivery on a
regression. V1 records independence as unproven even with a separate final command. Use separately
owned final cases and disclose that the host cannot prevent the agent from inspecting them.
Workspaces provide conflict isolation and drift detection, not a security sandbox. Host pause time
is checked when control returns; an interactive model cannot be preempted. Evaluator dependencies
and external data must be pinned by their owner. Output is bounded and redacted before persistence;
evaluators must never emit credentials.

Report baseline and winner scores, correctness, actual attempts, stopping reason, final validation,
receipt and retained artifact paths. No improvement is a valid result: distinguish a validated
unchanged baseline from an improved winner. Missing checks are unavailable, never passing.
Adopt retained changes through normal task gates/review. Use Superskill when adopting shared skills;
do not feed every experiment attempt into SIM or reactivate the retired RSI engine.

## Target examples

- Code: fixed exact-output cases plus measured runtime, `metric: "minimize"`. Warm up and repeat
  timing runs when noisy; correctness failures always reject the candidate.
- Prompt/skill: fixed inputs and expected output fields; load and execute the candidate prompt
  against the configured model, then check actual outputs. Do not equate wording heuristics with
  model or business quality. Run structural skill checks before shared adoption.

Repository E2E fixtures exercise real evaluator processes with both target classes and deterministic
edit-stage drivers. They do not establish comparative model quality or token-cost savings.
