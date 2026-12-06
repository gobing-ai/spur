---
kind: design
title: Workflow evaluation through an external measurement boundary
status: implemented
created_at: 2026-12-04
updated_at: 2026-12-05
related: [I68, I64, I621]
tags: [contract, I68, workflow]
---

# Workflow evaluation through an external measurement boundary

## 1. Issue and scope

I68 adds a `workflow-eval` scenario to [I64 preparation](goal-first-measured-improvement.md), using
the existing [fixture comparator](rsi-eval-and-measurement-spine.md). It does not call workflow eval
inside a running pipeline evaluator. The parent pauses with an immutable measurement request; an
explicit clean top-level invocation services it and publishes a bound receipt. Native continuation
consumes that receipt at the exact pending operation. ADR-159 owns this execution boundary.

This is proposed behavior. It depends on the current I64 preparation seam. I65/I66/I67 are not prerequisites. Unattended
campaign servicing, new comparator engines, guard-marker removal, recursive pipelines, cost-based
optimization and automatic adoption are outside v1. No model provider SDK, daemon, migration or
second job platform is added. No comparator/model run occurs during planning.

## 2. Verified current behavior

- `packages/app/src/workflow/pipeline-eval.ts:845` refuses when
  `SPUR_EVAL_PIPELINE_ACTIVE=1`; this is a concrete eval-descendant marker, not proof that every
  arbitrary caller is top-level. Request mode adds origin checks without weakening that guard.
- The comparator creates HEAD worktrees (`:397`), has a checkout CLI fallback (`:103`), and
  `splitPassRate` (`:241`) counts exit codes. None proves candidate bytes or hard correctness.
- `apps/cli/src/commands/workflow/eval.ts:113` preflights capabilities before fixture/worktree
  creation. Preserve that property for the actual requested workflow.
- The current engine parses immediate finite scores
  (`packages/app/src/workflow/actions/measured-improvement.ts:310`). Pending measurement and
  checkpointed partial samples do not exist yet.
- `WorkflowResumeOps` handles typed external pauses at
  `packages/app/src/services/workflow-resume-ops.ts:163`. Generic continue defaults to skipping
  entry, so a new typed measurement pause must explicitly re-enter its pending action.

## 3. Owners and public surface

Extend I64's `packages/config/src/improvement.ts` with strict `WorkflowEvalBindings` and request/
receipt schemas. Application modules live under
`packages/app/src/workflow/improvement/workflow-eval/{request,service,receipt}.ts`. Keep fixture
creation, worktree lifecycle, pipeline invocation and native verdict/gate reads in existing
`pipeline-eval.ts`; add narrow optional request context rather than copying those engines.

The existing public `spur workflow eval` gains proposed `--improvement-request <path>`. It is
exclusive with pipeline operands, fixtures/split/runs/label/keep and dry-run switches: the sealed
request supplies these values. The ordinary eval route keeps its current grammar/output. The
request route still calls the same nesting guard and capability preflight, then returns one JSON
receipt/result or a structured nonzero refusal. This existing-verb option is implemented
(`apps/cli/src/commands/workflow/eval.ts`) with operator consent; it adds no new noun or verb.

The existing `/sp:dev-improve` profile path selects `workflow-eval`; no new slash command is needed.
Its readiness/host guidance names the pending request and the exact clean-shell servicing command,
followed by `spur workflow continue <parent-id> --answer-text <result.json> --json` (headless continue
requires an answer; the receipt path is the conventional one). The parent never launches that service
from its evaluator, agent stage, shell action or a marker-scrubbing wrapper.

## 4. Qualified profile and snapshot contract

Descriptor `config/improvement/profiles/workflow-eval.json` v1 extends I64's catalog. One explicit
workflow YAML entry is the mutable target; additional declared workflow/config/fixture files are
protected inputs. Arbitrary application/package code changes are unsupported because existing
eval worktrees share installed modules. No glob, implicit support-file discovery or scope widening.

The descriptor's evaluatorAsset is a versioned JSON comparison recipe under
`config/improvement/evaluators/`, not a no-op executable adapter. Its kind-specific preparation
emits the receipt evaluator below; the recipe, bindings and comparator identity manifest remain
nonempty protected evaluatorPaths. Existing process-profile assets keep their current requirements.

Bindings require a pinned source commit, pipeline-relative path, explicit nonempty tuning and
final fixture names, minimal secret-free fixture project config, declared support files, executor
identity, metric thresholds and comparator identity. Resolve selected names through the existing
project-first/bundled manifest, freeze their bodies and manifest, and require correct tuning/holdout
membership, disjoint names and nonidentical split content. Do not silently select the full catalog.
Case authors remain responsible for semantic independence and relevant correctness coverage.

The only initial primary metric is `workflow_fixture_wall_ms`, minimize, unit milliseconds per
fixture execution. `samples` defaults to 3, integer 3–20, mapped to comparator runs. For each
repetition average the raw fixture wall times; score is the median of those repetition means.
Require complete finite nonnegative observations and a positive median; reject zero/unmeasurable
timing and relative spread `(max-min)/median` above `maxRelativeSpread` (default 0.25, range 0–1).
The existing outer repetition mean stays explicit; default outer repetitions is 1.

This metric measures the comparator's recorded pipeline execution interval; worktree/fixture setup
and verdict/report postprocessing are excluded. Ignore the legacy report's `variance` field for
acceptance: derive repetition statistics from request-qualified raw observations with stable fixture
identity. Gain thresholds are explicit qualified bindings, never a universal faster-is-better claim.

Hard correctness requires every expected observation exactly once, exitCode 0, native verdict PASS,
and all declared required gates passing with no required gate missing, malformed or unknown. A
fast wrong workflow returns its actual timing with passed:false, not an accepted gain. Require a
valid structurally supported negative control that fails relevant fixture behavior; invalid YAML
or absent executor alone cannot calibrate evaluator sensitivity.

Use tuning fixtures for baseline, negative control and candidates. Use holdout fixtures only for
the existing final baseline/incumbent checks. Preserve the existing final non-regression policy;
final delivery is not source adoption and I66 may require stronger separate adoption evidence.
Final-only correctness failure or slower final incumbent refuses delivery.

## 5. Request and servicing receipt

Each `WorkflowEvalMeasurementRequest` v1 binds parent run id, operation/phase, snapshot id and hash,
outer repetition, monotonic measurement sequence, tuning/final selection, workflow/source commit,
all fixture/config/support hashes, comparator CLI/runtime identity, limits and fixed result path.
Compute requestId from canonical semantic identity and parent measurement sequence, excluding
timestamps/physical roots. Every path is an explicit managed project-local regular file; reject
symlinks, escapes, alias collisions and a result path outside the request's own managed directory.

Store request/snapshot assets under the parent run's managed measurement directory and seal the
request hash before pausing. Existing target/evaluator/input integrity checks remain authoritative.
No evaluator-supplied arbitrary result path or claimed PASS bypasses the request schema/hash.

The top-level request service performs, before worktree/fixture spending:

1. Existing `assertNotNested`, plus refusal for known workflow-child origin such as nonempty
   `SPUR_RUN_ID` and for a parent not paused on this exact request. Never unset, blank or override
   nesting/origin markers to pass. These checks establish the supported trusted caller contract,
   not a sandbox against malicious same-user processes.
2. Strict request/schema/hash/deadline checks, frozen comparator/CLI/source identity, and actual
   workflow capability preflight. A dry-run report cannot satisfy a measurement.
3. An exclusive atomic create of a managed `claim.json` for this request, using filesystem
   exclusive-create semantics. Receipt replay may return an existing valid result. A live or
   abandoned claim with no completed receipt refuses duplicate work; lease expiry or a missing
   final report never authorizes automatic resubmission.

The existing comparator receives optional typed request context: pinned source ref, explicit
installed CLI argv, frozen fixture config/catalog and workflow/support overlay. Create its normal
detached worktree at that source ref, overlay only those declared files, and execute the workflow
from that worktree. Do not accidentally pass a main-tree baseline workflow or resolve its installed
name instead. Request mode bypasses the checkout CLI fallback by supplying the existing spurArgv
seam. It does not alter the legacy default route.
V1 qualification requires the installed bundled CLI with its executable and dependency identities
pinned. A source-local launcher with mutable workspace symlinks is unsupported for this profile;
it cannot impersonate an installed comparator merely by reporting a package version.

For each fixture/repetition choose a stable native child run id derived from request identity.
Record the actual resolved workflow digest and effective request identity from that native run,
not merely the pre-overlay intended file hash. A mismatch refuses qualification. Retain raw report,
gate/verdict evidence and a separate v1 observations mapping with stable fixture names, repetition,
child id and raw record hash; the legacy EvalRecord/EvalReport payload need not be reinterpreted.

`WorkflowEvalMeasurementReceipt` v1 binds request id/hash, parent/operation/snapshot/split/repetition,
actual pipeline/fixture/comparator identities, raw report and observations hashes, native child ids,
correctness status and measured aggregate. Complete valid wrong behavior may carry a real numeric
score with passed:false. Refusal, timeout, malformed/missing evidence or unresolved cleanup carries
an explicit reason and no numeric score. Publish atomically only after required proof/cleanup.

Use finite remaining request time for comparator subprocesses, capped by existing limits; do not
raise the loop's evaluator cap for expensive fixture suites. The whole measurement, including
servicing wait, must fit the frozen evaluation/global deadlines. Reject suites that cannot finish
inside those limits. Propagate cancellation through current process ownership and await cleanup;
no competing watchdog. Boundary checks and cleanup are observable, not an exact real-time
preemption claim. Preserve reports/receipts while removing only owned fixture worktrees.

An uncertain comparator crash remains blocked with claim and child identities retained. Explicit
recovery inspects/cancels the recorded native children and owned worktrees before publishing a
failed result; it never silently removes the claim and reruns. V1 favors fail-closed recovery over
an automatic broker or exactly-once execution claim.

## 6. Pending measurement and native continuation

Extend the normalized evaluator union additively with
`{kind:'workflow-eval-receipt',bindingsPath:string}`. Existing `{command,args}` process evaluators
remain unchanged, including explicit JSON/YAML contracts and scalar stdout parsing. The opt-in
kind is selected only by validated contract/profile data, not an untrusted stdout marker.

On this kind, the application measurement path issues a request instead of launching the comparator.
Persist `pendingMeasurement` and completed sample checkpoints in the existing improvement state
before returning `ActionResult.pause:true`. The pending object binds operation, snapshot hashes,
request id/hash/path, expected receipt path, original deadline and continuation cursor. It is
additive to existing state; legacy process-evaluator states without it remain readable.
Tag it `kind:'workflow-eval-measurement'`. The application run/continue result adds a corresponding
`pause:{kind:'measurement',request:{id,path,hash}}` variant to its existing host/gate pause union;
trace and CLI render that request rather than misclassifying it as a HITL answer or completed action.

`WorkflowResumeOps` must recognize this typed pause before answer handling, drift consent or any
status/metadata mutation. Missing or foreign receipt refuses without advancing state. A matching
receipt re-enters the exact pending operation/action; it must not use default skip-enter, silently
answer a HITL gate or treat a path as a host work-item receipt. Existing host/job.await pauses retain
their semantics. No generic truthy answer, --auto or --wait triggers comparator execution.

Consume each request hash once, checkpoint results and continue from the recorded cursor. If an
operation needs another snapshot/repetition, issue a new sequence request and pause again. Resume
after consume/interruption neither reruns earlier observations nor increments candidate attempts
twice. Expired deadlines or changed protected bytes reject even if a result arrives late. Mismatched
receipt, replay conflict and provider failure stay distinct, with no fabricated success measurement.

Finalization similarly checkpoints its baseline and incumbent submeasurements; a pause between
them cannot discard baseline evidence or skip the final gate. Source adoption remains outside the
loop. Pending waits count against existing elapsed limits and are visible in retained receipts.

## 7. Cost, packaging and proof

Legacy tokenCost is diagnostic history-window data and can be partial or contaminated by concurrent
activity. V1 does not emit a known complete costUsd merely because some/all rows are numeric.
Retain raw nullable costs with their attribution limitation, keep experiment cost unknown, and
refuse a primary cost metric or total monetary cap. No unknown value becomes zero.

Bundle the profile/bindings assets through I64 and resolve the service through the installed CLI.
Do not add a plugin script that imports application source or a checkout-only executable. Preview
shows split sizes, sample/outer repetitions and worst-case fixture executions:
`outer * samples * ((maxAttempts+2)*tuningCount + 2*finalCount)`, including baseline/negative control
and final checks. No hidden automatic comparator/model call occurs during preparation.

Write failure cases before production code. Task one proves top-level request servicing with actual
distinct workflows, source-ref/fixture overlays, stable child identities, capability/nesting refusal,
atomic duplicate claims, partial/incorrect observations, interruption/cleanup and installed argv.
Task two proves the native measured loop pauses and re-enters at baseline, negative control,
candidate, outer repetition and both final substeps; foreign/drifted/replayed/late receipts cannot
advance it. Include a faster incorrect candidate and final-only regression.

The installed E2E artifact must preserve exact commands, package/runtime/source identities, frozen
request/bindings, raw comparator reports/observations, parent/child traces, consumed receipt hashes
and source-unchanged evidence. Use real native fixture workflows and actual SQLite run records;
mocked comparator JSON alone cannot prove loading or boundary behavior. Also run legacy direct
eval/JSON/YAML process-evaluator paths. No live expensive comparison is required for this plan.
Positive top-level servicing E2E must itself be invoked from a genuinely clean host context. A
task-pipeline execution may verify the refusal path and prepare artifacts, but must hand off the
positive proof rather than clearing inherited markers. Missing clean-host proof leaves delivery
incomplete; fixture mocks cannot turn that blocker into PASS. The installed clean-host proof is
`docs/report/2026-12-05-workflow-eval-clean-host/` (`run.sh` regenerates its `run/` evidence).

## 8. Tradeoffs and open decisions

External receipts add explicit host handoffs and pending-state logic, but keep comparator nesting
and workload limits intact. Reusing comparator worktrees and verdict owners avoids a parallel
quality engine. Exclusive request claims deliberately block ambiguous crashes instead of promising
safe automatic replay. These two delivery units exceed the usual 8-hour target because each binds
one inseparable input/execution/evidence invariant; neither exceeds the 16-hour force-split limit.
No unresolved product-scope decision blocks decomposition. Runtime qualification remains required
implementation evidence; this design does not claim those guarantees already exist.
