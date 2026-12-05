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

Choose exactly one semantic mode before invoking the workflow:

- **Goal:** interpret positional prose against the actual target, callers, tests, cases and available
  execution bindings. Select a compatible bundled profile only when the evidence supports one. The
  host performs this interpretation; no deterministic NLP parser or additional model platform is
  introduced. Submit the resulting typed profile request, not the prose, to the resolver.
- **Profile:** use `--profile code-latency`, `--profile code-peak-rss`, `--profile loaded-skill-behavior`
  or `--profile structured-prompt`,
  repeatable `--target` files and evidence bindings. A goal is optional. `code-peak-rss` measures the
  peak RSS of fresh single-process workers in bytes and needs frozen `controlPaths` plus
  `minControlSeparationBytes`; it never claims heap or process-tree memory.
- **Contract:** preserve an explicit JSON/YAML file and custom argv exactly. Read the
  [contract guide](references/contract-guide.md), [best practices](references/best-practices.md) and
  [authoring schema](references/contract.schema.json) only when authoring or diagnosing that mode.
  Contract mode rejects goal/profile/target/overrides rather than silently merging authorities.

For goal/profile mode, follow the [profile guide](references/profile-guide.md). Inspect real project
evidence before choosing bindings. Do not expand a directory or glob into targets. Do not invent a
minimum gain, cases, expected answers or a model/execution binding. Inconsequential fields may use
profile/project defaults; ask only for missing objective, scope, gain or bindings that change the
experiment's meaning. Multiple viable objectives or profiles are needs-input, not a guess.

`--overrides` is one JSON object containing only `{defaults?,bindings?}`. Keep numbers numeric and
arrays as arrays. Run bindings override merged project settings, which override bundled defaults;
the immutable engine ceilings still apply. Do not place a monetary cap, metric or arbitrary field in
the override object. Never put credentials in bindings or generated artifacts.

A typed request omits `runId` (the action injects the actual workflow identity), for example:

```json
{
  "mode": "profile",
  "profileId": "code-latency",
  "targetPaths": ["src/hot-path.ts"],
  "overrides": {
    "defaults": {"minGain": 0.05},
    "bindings": {"tuningCases": "cases/tuning.json", "finalCases": "cases/final.json"}
  }
}
```

The workflow input `preparationRequest` is that object's JSON string; `profileId` is its derived
projection, never a second selection authority. Empty `preparationRequest` preserves the old
contract-only route. A supplied run id or profile projection that conflicts is invalid. Preparation
writes managed artifacts but spawns no model, evaluator, smoke test or capability process.

Private `--edit` dispatches directly to the edit procedure below and never prepares/starts a run.
`--resume` accepts no new semantic inputs. `--contract` rejects all goal/profile/target/override
inputs; `--executor` and `--dry-run` remain execution options in the modes where they are valid.

## Start or resume

Publish `workflow show measured-improvement.yaml --format todo --json`, then use
`spur workflow run measured-improvement.yaml --vars <JSON> --json` with the installed CLI; inside the
Spur checkout use `bun apps/cli/src/index.ts` instead of the `spur` executable. Pass paths as argument
data. The existing graph performs one `prepare` operation and then the unchanged visible baseline,
negative control, candidate and final-validation stages.

- Goal/profile host: vars `{"preparationRequest":"<typed JSON>","profileId":"code-latency","executor":"host"}`.
  Perform returned host work items in this session.
- Explicit contract host: vars `{"contractPath":"experiment.json","preparationRequest":"","executor":"host"}`.
- `--executor auto` or a configured name: use `executor:"subprocess"` and `agent:"auto"` (replace
  `agent` for a name). Start with `--async`, then inspect `workflow trace <run-id> --follow --json`.
- `--dry-run`: forward the CLI flag. It walks routing without preparation writes or evaluator/model
  readiness claims.
- `--resume <run-id>`: inspect the trace and current work item, then continue that run with no new
  semantic inputs. Never initialize a replacement experiment or replay a completed final evaluation.
  Normal host pauses resume through receipts. If the engine refuses an unsafe interrupted-entry
  replay, report that refusal and retained incumbent path; do not force or fake a resume.

Inspect `__improvementPreparationStatus` and `__improvementPreparationReason` plus the prepare action's
structured result. `ready` means artifacts are prepared for measurement, not that measurement passed.
For `needs-input`, ask only the listed consequential missing fact and continue independent work. For
`unavailable`, report the missing asset/runtime/execution support without substituting a heuristic.
For `invalid`, report the conflict or malformed value. No routine yes/no confirmation is inserted for
a complete authorized request.

On ready, read `effective-contract.json` and `resolution.json` and give one compact summary: target
paths, metric direction, unit and aggregation, hard correctness, tuning/final case counts and paths,
attempt/repetition/timeout/wall-clock limits, exact call-bound (including its formula for structured
prompt), and preparation artifact path. Then keep the baseline and existing negative control visible.
A hard-incorrect goal/profile baseline returns `reasonCode: "repair-required"`; an unavailable
measurement returns `reasonCode: "baseline-unavailable"` with status `unavailable`, never
`repair-required`. Explicit-contract error text and receipts retain their prior shape.

No scheduler or ordinary task invokes this workflow. Evidence lives under
`.spur/run/<runId>-measured-improvement/`: frozen contract and hashes in `state.json`, retained
snapshots, numbered operation receipts, and final `receipt.json`. Profile preparation lives under
`.spur/run/<runId>-improvement-preparation/`. Source files stay unchanged. Unknown complete spend
remains unknown; no monetary-cap guarantee, automatic adoption, SIM write or scheduler activation is
implied.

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
