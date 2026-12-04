# Make improvement evidence useful

Use when designing a grader, calibrating a contract, or interpreting a winner. These practices
guide experiment design; the runtime does not automatically enforce every practice below.

## Measure the outcome the operator values

Choose one primary score with a stated unit and aggregation rule. Keep must-pass requirements in
the correctness boolean: valid JSON, exact outputs, prohibited content, accessibility or whatever
the target requires. Do not score code by line count or a prompt by how many desirable words it
contains unless that property itself is the objective. A prompt evaluator must actually execute
the candidate against the configured model and inspect its outputs.

For a subjective judge, freeze its rubric and settings, test obvious successes and failures, and
check for preferences unrelated to task quality. Treat judge output as untrusted measurement.
Candidate-produced instructions must not be able to change the judge's rubric or expected answers.
Escalate ambiguous cases to human review rather than turning uncertain judgment into hard truth.

## Establish a stable baseline and a sensitive control

Measure repeated baseline runs before choosing `minGain` and `repetitions`. Use representative
normal, edge and failure cases. A negative control should violate the intended behavior, not just
crash because a file is missing. An insensitive evaluator must block experimentation.

For latency, warm up inside the evaluator, keep hardware and concurrency comparable, and document
how samples are summarized. For model output, pin available model identifiers, decoding settings,
case order and seed where supported; disclose unavailable reproducibility controls. Runtime
averaging and a minimum gain are not statistical significance tests. Prefer gains larger than
baseline variation; report uncertainty rather than inventing a universal threshold.

## Reduce overfitting and evaluator gaming

Separate tuning and final cases before seeing candidate results. Keep final cases and rubric
ownership separate when possible. Declare them as protected inputs and use `finalEvaluator` for
the final comparison. The host can still inspect those files; V1 records independence as unproven.
If true secrecy matters, use an externally owned grader with access controls and disclose its
version and availability. The local workflow does not create that boundary for you.

Avoid inspecting final scores after each attempt or restarting experiments until a preferred
answer appears. A new objective or grader requires a new contract and baseline. Record previous
runs so the report does not hide unsuccessful searches. A final regression blocks adoption even
when tuning improved.

## Keep each experiment interpretable and bounded

Use one hypothesis per candidate and start from the retained incumbent. State what should improve
and why; use rejected attempts to avoid repeating the same idea. Keep unrelated refactors out of
the editable file set. Begin with a small attempt budget and stop honestly when it produces no
improvement. Account for repeated baseline, negative-control, candidate and final evaluations when
estimating time and spend; `maxAttempts` is not the total number of model/evaluator calls.

Unknown total spend remains unknown. Evaluator-reported cost is partial, and local workspaces are
not security sandboxes. Use the host's real permissions and isolation controls for executable or
untrusted artifacts. Never weaken the grader or correctness constraints to manufacture progress.

## Deliver a result that can be checked

Report baseline/finalist measurements, correctness, gain in stated units, attempts and rejection
reasons, stopping reason, final validation and receipt/artifact paths. Distinguish a validated
unchanged baseline, a measured improvement, and a failed final validation. Review the retained
diff and rerun normal adoption gates. A structural skill check or a successful fixture run does
not establish quality gains across tasks, hosts or models.
