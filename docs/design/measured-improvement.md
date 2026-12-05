---
kind: design
title: Explicit measured improvement
status: implemented
created_at: 2026-12-03
updated_at: 2026-12-05
related: [I63, docs/design/rsi-cross-project-compounding-and-gepa.md]
tags: [contract, I63, workflow, plugin]
---

# Explicit measured improvement

## 1. Issue and scope

Spur has workflow evaluation and evolution memory but no explicit reusable experiment over code or
prompt/skill artifacts. I626 retired the separate RSI/GEPA cycle. This capability uses the existing
workflow runtime and keeps that cycle retired. Activation is explicit; ordinary tasks do not spend
an optimization budget automatically.

## 2. Ownership and execution

The `measured-improvement` skill frames the objective and hypotheses. One thin `dev-improve` command
enters a state-machine workflow. Deterministic application controls own the experiment contract,
file snapshots, evaluation, incumbent selection, limits and receipts. Existing `agent.run` supports
the interactive host and configured subprocess executors; model/provider names are not embedded.
No public CLI noun or verb, dependency, database, or independent RSI engine is introduced.

I64 goal/profile preparation does not change that ownership: the host skill submits one typed
`preparationRequest`, and the same builtin materializes the managed contract from
[goal-first measured improvement](goal-first-measured-improvement.md) before the existing
baseline/control graph. Empty preparation preserves explicit contracts and custom argv. Ready is not
qualification; hard-incorrect profile baselines are repair-required while unavailable measurements
stay unavailable. A compact target/metric/unit/correctness/cases/limits/call-bound/artifact summary
replaces routine confirmation only when intent and bindings are complete. No hidden smoke process,
automatic adoption, SIM write or scheduler is added.

A run-local workspace copies declared target files and read-only context. The agent changes this
candidate only. Separate snapshots preserve baseline and confirmed incumbents. Source files are
not adopted automatically; the final candidate passes normal task gates when integrated.
Subprocess edit stages run inside the snapshot. Host stages retain the project-root pause/resume
bookkeeping and must follow their explicit candidate path. Source drift is detected, not silently
undone: the host's wider permissions are not a security boundary. Failed subprocess candidates
route back to bounded admission and preserve the incumbent; a host reports a failed edit in its
edit marker and completes the work item so the deterministic evaluator can reject that attempt.

## 3. Experiment contract

File contracts accept JSON, or YAML with a `.yaml`/`.yml` extension (case-insensitive). Both feed
the same runtime normalization and semantic checks. JSON parsing remains strict for other
extensions. The supplied file's bytes are frozen, so formatting/comment edits after initialization
are drift too. The portable skill bundles an editor schema, authoring guidance, best practices and
paired code/prompt examples. The schema is an authoring aid; runtime scope, cross-field and
calibration checks remain authoritative. Schema references are not fetched during contract loading.

Before mutation declare editable target paths, read-only context and evaluator files, evaluator
argv, metric direction, minimum meaningful gain, repetitions, attempts, elapsed and evaluation
limits, plateau limit, and optional separate final evaluator. Invocations use argv, not shell
interpolation. Evaluators receive the candidate directory and return finite numeric scores plus a
hard-correctness boolean. All accepted defaults and file identities are frozen in run evidence.
Both evaluator scripts and their fixture dependencies must be declared in the protected file sets.
Runtime executables and external services remain evaluator-owner dependencies, not sandboxed code.
Attempts are limited to 15 so the workflow's transition bound can always reach finalization.

Initialization measures the baseline. A deliberately bad candidate must fail correctness or score
worse before optimization starts. Every optimization attempt descends from the current confirmed
incumbent, passes hard constraints, and clears the declared gain. Ties and regressions do not
advance the incumbent. Failures preserve the last confirmed snapshot. Atomic state and attempt
receipts make interrupted work distinguishable from evaluated work.

Final validation compares the baseline and finalist with the same final evaluator, outside tuning
selection. A final regression blocks validated delivery. Missing independent cases or access
isolation is recorded explicitly; repeated access to final cases is not claimed as independence.

## 4. Limits and trust boundary

Reject escaping paths, symlinks, unsupported files, conflicting target/protected declarations,
undeclared candidate files and changes to protected context. Verify contract and evaluator identity
before and after evaluation and on resume. Workspaces and hashes provide conflict isolation and
drift detection, not a security sandbox against same-user code or an agent with wider permissions.
Dependencies and external data used by an evaluator must be pinned by its owner for replay.

Attempt and plateau limits govern admission; evaluator subprocesses have timeouts. Elapsed time
includes host pauses and is checked when control returns; Spur cannot preempt an interactive model
while the host is paused. Unknown costs remain null. A requested total monetary cap is refused
when complete mutation and evaluation costs are not observable; a partial evaluator cost never
becomes a total-spend guarantee.

## 5. Evidence and compatibility

Receipts retain the frozen contract, evaluator and input hashes, baseline, incumbent lineage,
hypotheses, raw repeated measurements, accept/reject reasons, limits, final validation and recovery
state. A stopped run may honestly report no improvement. Experiments do not automatically become
shared evolution proposals: existing SIM and proposal suppression retain their current semantics.
Task correctness/review gates and Superskill capability checks remain their existing owners.

The RSI command documents inventory, existing settlement and historical receipts; it must disclose
that `evolution.cycle` is retired rather than promising new mutations. Two repeatable E2E examples
(code and prompt) prove the same protocol with no provider-specific path.
