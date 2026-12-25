---
kind: design
title: "Planning workflow and operation contracts"
status: implemented
created_at: 2026-09-09
updated_at: 2026-12-24
related: ["0889", "0898", "0949", "0976", "0958", "1090", "1111", "1147", "1505"]
tags: [contract, planning, workflow]
---

# Planning workflow and operation contracts

Detailed non-UI contracts, indexed by [04 Design](../04_DESIGN.md).
Original section numbers remain stable; unqualified section references resolve through the 04 index.

<a id="75-lifecycle-workflow-definitions"></a>

### 7.5 Lifecycle workflow definitions

Source: `config/workflows/task-lifecycle.yaml`, `config/workflows/feature-lifecycle.yaml`.
Authority: ADR-022 (lifecycles are engine configuration — no local FSM); design §2.3 (graphs +
guard placements), §5.1 (skeleton). Both are `kind: state-machine` definitions validated against
the engine schema shipped by the CLI, referenced as
`@gobing-ai/spur/schemas/state-machine-workflow.schema.json` (the schema file lives at
`apps/cli/schemas/state-machine-workflow.schema.json` and is exported via the package's
`./schemas/*` map).

| File                     | States (§2.3)                                                       | Initial   | Terminal      | Guards                                                                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------- | --------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task-lifecycle.yaml`    | `backlog · todo · wip · testing · blocked · done · cancelled · deprecated` (ADR-137) | `backlog` | `[cancelled]` | `wip→testing`: `spur task check <wbs> --as testing`; `testing→done`: `spur task check <wbs> --as done` (F92 R3: guard evaluates the transition target); `deprecated`: entered from `backlog`/`todo`/`wip`/`testing`/`blocked`/`done`, left only to `todo` (un-deprecate) or `cancelled` (removed) — `always` (ADR-137) |
| `feature-lifecycle.yaml` | `backlog · active · verifying · blocked · done · cancelled · deprecated` (DD-13, ADR-136) | `backlog` | `[cancelled]` | `active→verifying`: `spur feature check <id> --as verifying`; `verifying→done`: `spur feature check <id> --strict --as done` (0418: guards pass the edge target so the one-active-goal rule evaluates the post-transition state); `deprecated`: entered from `backlog`/`active`/`verifying`/`blocked`/`done`, left only to `active` (un-deprecate) or `cancelled` (removed) — `always` (ADR-136) |

Guard commands reference the check verbs (tasks: 0051/0057). The engine integration is **live**:
`spur task update <wbs> <status>` (0055) and `spur feature update <id> <status>` (0059) drive these
graphs through the dual-workflow engine via `LifecycleAdapter` / `FeatureLifecycleAdapter`
(create-or-attach a durable run keyed `task:<wbs>` / `feature:<id>`, file-wins re-seed per DD-04,
then `requestTransition` — a denied guard aborts the write with its report). The feature
`active→verifying` guard is non-blocking (warns when linked tasks aren't all done/cancelled, DD-13);
`verifying→done` is blocking (`feature check --strict`); `verifying→active` is rework (mandatory
History entry). Unconditional transitions use the engine's `always` guard (externally-driven via
`requestTransition`, not auto-advance). `done` is re-enterable (reopen, warned); `cancelled` is
truly terminal (no outgoing transitions).

**Status normalization invariant (0152):** the raw frontmatter `status` is case-normalized
(`normalizeTaskStatus` / `normalizeFeatureStatus`) at the `PlanningWriteService` boundary before
`requestTransition`, so the file-wins re-seed always receives a canonical lowercase state even when
the stored value is capitalized (`Backlog`), aliased (`completed`), or otherwise non-canonical. This
service-boundary normalization is the sole production entry into the engine transition path; removing
it re-introduces the `FSMError: Cannot reseed run … to undeclared state` crash for any case-drifted
task. See `packages/app/src/services/planning-write-service.ts:326,367`.

**Drift prevention:** `packages/domain/tests/planning/lifecycle-drift.test.ts` parses both YAMLs
and asserts state sets == the `TASK_STATUSES` / `FEATURE_STATUSES` unions from `schema.ts`. The
YAML files and the 0041 enums can never drift silently.

**onEnter error contract (1147 R3/R4; amended by D66 task 1246, ADR-142).** The feature lifecycle's
`verifying` entry is the one lifecycle transition whose `onEnter` runs a command:
`env -u __runId $spurBin feature verify $featureId --no-logo`. Two contracts govern it:

- **Diagnosis.** A failing `onEnter` shell denies the hop with a report carrying the shell's exit
  code, its error line, and the **last 2 KiB of the child's stderr** — byte-bounded
  (`utf8SafeByteTail`, `ENTER_STDERR_TAIL_BYTES`) and redacted with the same configured secrets the
  run's shell-output redactor uses. A child that refuses itself prints its reason on stderr, so the
  tail is what makes the denial self-explaining instead of a bare `exit 1`
  (`packages/app/src/workflow/lifecycle-adapter.ts`).
- **Run binding, not nesting.** Until 1246 the entry spawned a nested wrapper run and had to clear
  the recursion marker (`env -u SPUR_WORKFLOW_RUN_ACTIVE …`) to get past the nested-run guard
  (0610 R4). The wrapper is retired: the pass is the verb, so nothing nests and the guard stays
  binding for every nested invocation without an exception. What the entry clears instead is
  `__runId` — the verb's `--run-id` falls back to that env name, and a hop driven from inside
  another run (a pipeline step, the quality gate) would otherwise inherit the OUTER run's id and
  bind its receipt there. That receipt is still `running` at `verifying → done`, so the done gate
  would fail closed. With the unset, the verb opens and finalizes its own run row bound to this
  definition (1246 R2) and the done gate's receipt-integrity rule holds.

Validate: `spur workflow validate config/workflows/task-lifecycle.yaml` — full JSON-Schema
validation resolves the `@gobing-ai/spur` workspace package and passes (no `--no-schema`
needed). `feature-dev.yaml` used the same resolvable ref before its retirement.

**Task execution pipeline** — `config/workflows/task-pipeline.yaml` (design §6, ADR-022
"orchestration is configuration": YAML over the existing engine, zero engine code). `kind:
state-machine`. The current D65/ADR-140 shape is `precheck → implement [⇄ escalate] → gate
[⇄ remediate] → review → done | failed`. `gate` owns run/recheck visits, `review` owns
verification and the approval decision point, and `done` performs the deterministic close; there
are no separate `test`/`test-recheck`, `approve`, `verify`, or `record` states. Completion evidence
is the tree-hash gate receipt plus the review verdict, not the retired ADR-071 proof-digest chain.

**Escalation pause (0933).** The implement
`agent.run` declares `escalationFile: .spur/run/<wbs>-question.md`: after a clean exit a non-empty
file means the agent paused on an operator question instead of finishing, so the attempt succeeds
with `data.escalated = true` and `requireDiff` (including the 0487 scope guard) is skipped for that
attempt only. The `escalate` state is a `hitl.input` gate whose prompt reads the question; an answer
(from the host, or `spur workflow continue --answer-text <text>` for a headless run) is appended to
`.spur/run/<wbs>-escalation.md` by that state's transcript consumer, the question file is removed,
and `escalate → implement` re-enters the step. `maxEscalations` bounds the pause count; exhausting it
routes to `failed` with the unanswered question appended to the run report. The question file is
deleted before dispatch (0751 R3 freshness), so a question left by a prior run can never pause the
current one. Invariants: it never touches files
directly — status moves use the normal `spur task update <wbs> <status>` verb and section writes go
through `spur task record` (0108) / `spur task update --section`, so the structural lifecycle guards
apply; a hop that suppresses the lifecycle run record (`--no-lifecycle`, so a nested run cannot
outlive the pipeline as a `running` orphan) still runs the target-aware structural `spur task check
--as <target>` gate inline (0980). `review` ends with an approval decision point rather than a separate `approve` state.

**Rival pipeline — retired.** `config/workflows/task-pipeline2.yaml` (feature I6, task 0596) was a
parallel file beside the live pipeline, adding a `residual-sweep` FSM stage reached only via the PASS
verdict guard. It was **deleted rather than promoted** on 2026-08-20 (ADR-076): it had zero live
callers, and a resolved-fact comparison showed it declared **5** model queries against the canonical
pipeline's **4**, so promotion would have raised cost against a goal of lowering it. `task-pipeline.yaml`
is the single canonical task pipeline. Two-layer plan rendering is the batch driver's job
(`plugins/sp/skills/spur-dev/references/execution-batch.md:247-254`).

**D5 transition (historical ADR-071/072/076; superseded by ADR-140).** The former proof-state
mechanism separated remediation from a digest-bound quality → review → `--fix none` proof chain.
That mechanism is retained below as history, not as the current task-pipeline contract. The current
pipeline uses a gate-computed git-tree receipt and one reviewer verdict; the former `verify` state
is folded into `review`, and the former `record` state is `done`'s deterministic close. Composition,
action, gate, and artifact shapes are in [`workflow-composition-contract.md`](workflow-composition-contract.md).

**Vars.** `wbs`, `profile`, `spurBin`, `agent`, `implementAgent`, `stepTimeoutMs`, `implementTimeoutMs`,
`qualityGateCmd`, `qualityGateMaxFixAttempts`, `reviewGateMaxFixAttempts` (independent, run-scoped
gate- and review-lane repair caps; default `2` each), `gateProbeCmd`,
`deferQualityGate` (default `"true"` = incremental gate: each task writes `DEFERRED` from the light
tier — changed-scope lint, rules, typecheck, related tests, advisory changed-file coverage, and
bounded affected heavy proofs (`test-heavy:<ws>`, task 1721) —
and the `full` gate runs once per feature (`spur feature verify`) or per batch on the integrated base
ref; `"false"` = full gate on every task — ADR-124's 2026-10-07 clarification, detail in
[`workflow-catalogue-refactor.md`](workflow-catalogue-refactor.md) §4),
`formatCmd`, `implementScopeGuard`, `mutationPolicy`, `__hitlAnswer`, `__hitlInput`, `maxEscalations`
(default `2`), `escalationQuestion` (runtime-written from the question file), `deferFeatureSync`
(default `"false"`; a parallel batch sets `"true"` to defer the post-record feature sync to batch
integration — ADR-127), and `taskSpecPath` (the task spec resolved at `gate` entry for review
evidence). Three are command-shaped (the per-project override
surface): `qualityGateCmd` (default `${spurBin:-spur} self exec check`) is single-sourced across the soft
probe, the `/sp:dev-fixall` input and the recheck; `formatCmd` (default `${spurBin:-spur} self exec format`) is the
post-implement auto-format; `gateProbeCmd` (default `${spurBin:-spur} self exec lint`) is the cheap red-detector run before
the full gate on `gate` recheck visits only — a red probe records `FAIL` and skips the full gate (empty ⇒ pre-0587
behavior, full gate every recheck). `review` is only ever entered through a **full green** `qualityGateCmd` —
only the full gate writes `PASS` (task 0587 R3). In the default incremental mode
(`deferQualityGate: "true"`) the gate guard also accepts the `DEFERRED` token the light tier wrote,
and the feature/batch `full` gate is what issues `PASS`.
`formatCmd` is invoked best-effort (`${vars.formatCmd} ; exit 0`) — a
missing or failing formatter must not abort a run, because `qualityGateCmd` at `gate` is the gate
that actually decides. **Implement-only pin (task 0454):** `implementAgent` is used only by the
implement `agent.run` hop; override with `--vars '{"implementAgent":"pi-zai"}'` without retargeting
review/remediate. **Agent var precedence (task 0487 R4):** caller `vars.implementAgent` > caller
`vars.agent` > `agent.default` > YAML literal, resolved per var — `--vars '{"agent":"claude"}'`
therefore reaches the implement hop too, where it previously lost to `agent.default`. Precheck logs
the configured resolution, not the interactive session model: `auto` resolves through the configured
role/tier and usable-executor selection; capability attestation gates the chosen executor before spawn.
No session-model inheritance is implied. **Remediation policy (0777):** `mutationPolicy` defaults to
`code`; test-fix reads the task's explicit standalone `mutationPolicy: <value>` declaration in its
body (or frontmatter). Automatic fixall requires both run and task policies to be `code`. `none`,
`tests`, invalid or ambiguous declarations halt before agent dispatch, preserving the failed gate
for scoped manual remediation. A permissive run override cannot weaken a restrictive task policy.
**Precheck:** `doctor.probe` resolves each declared role once at precheck (B7 R1/0894). This is a
soft probe: failures mark its status file and stages use their own resolution; it does not abort the
run. Executor liveness, routing, and native capability attestation remain fail-closed at the
`agent.run` dispatch boundary (0706). The same built-in serves idea-pipeline and task-pipeline role
resolution.
**Size precheck (0454/0723, CLI-owned since 1002):** `spur task check <wbs> --precheck` runs
the normal task check plus `evaluateTaskSize` from `packages/app/src/services/task-size-precheck.ts`
and the evidence-channel precheck below. `DEFAULT_TASK_SIZE_LIMITS` supplies 10 R-items and 16
Plan checklist items; the old pipeline limit vars and plugin checker were removed. Size failures
are error findings and exit 1. The precheck→implement guard invokes the CLI once and requires
success, without reading or writing separate precheck status files. Auto-profile feature reactivation
is single-shot (`feature sync`, one
`feature update` fallback); a real reactivation failure surfaces and blocks implementation,
while dirty-tree diagnostics stay advisory.
**Evidence-channel precheck (0726 R2, CLI-owned since 1002):** alongside the size check,
`packages/app/src/services/task-evidence-precheck.ts` makes a task's declared live-data evidence
calls deterministic. It parses the task content for `evidence-channel:` declarations; only the
exact channel `history_tool_call.args_raw[pi]` is allowlisted — any other token is an unknown
declaration and produces an error finding. With the exact declaration present, a domain-owned
read counts pi rows in `history_tool_call` whose `args_raw` is not null; database access stays in
`packages/domain`. A missing database, a missing table, or a zero count also fails closed. A task
without any `evidence-channel:` declaration passes without querying the database. Evidence errors
make `task check --precheck` exit 1, so a task that
declares live pi bash-command evidence must import real history (safe importer, non-dry-run)
before implementation begins.
**Diff-scope guard (task 0487 R1):** the implement step's `requireDiff` also rejects changes outside
the exact files and explicit directory/glob prefixes backticked in the target task's body, naming
the rogue files; new files beside an exact declared file are allowed, and a task body naming no
paths fails open. On top of the task body, the project config's `workflows.implementScopeAllowlist`
(task 1720) always admits its entries — an exact file admits that file only, a `dir/**` entry admits
its prefix, `.spur/config.yaml` is never admitted, and a non-empty list adds
`Always allowed here (workflows.implementScopeAllowlist): <entries>` to the failure message. The guard snapshots the non-corpus tree before dispatch, so pre-existing dirt is
not attributed to the implementer. Set `--vars '{"implementScopeGuard":"off"}'` to bypass.
**Verification-only re-run admission (task 0976):** the implement step also declares the static
option `requireDiffAllowCleanCheck: true`. When `requireDiff` is about to fail on zero non-corpus
changes (the implementation already landed through another path, e.g. a re-run of a task whose code
shipped in a prior batch), the action runs `${vars.spurBin} task check ${vars.wbs} --json`; a PASS
admits the empty implement as a certification pass, and any failure (or a missing `vars.wbs`) keeps
the 0424 R3 empty-implement violation with the check output named in the step error. Static YAML
option by design (ADR-115) — deliberately no run-var knob. **Edit surface:** change this YAML under
`config/workflows/task-pipeline.yaml` only (see §2.3 monorepo path model) — no hand-sync to
`.spur/workflows` or `apps/cli/config`.

**Step→command mapping (current D65/ADR-140):** `implement` → `/sp:dev-run --mode implement`
(NOT `--mode full`, which would recurse into this pipeline); `gate` → the typed `command.gate`
over `spur task gate <wbs> <mode>`, with the gate log at `.spur/run/${wbs}-gate.log`; `remediate`
→ `/sp:dev-fixall` with that log and its bounded findings; `review` → `/sp:dev-review`, followed
by `spur task verdict --from-answer` and the approval decision point; `done` → `spur task record`
and the guarded `spur task update <wbs> done` close. `/sp:dev-unit` remains the separate coverage
gap-fill competency. There is no separate verify stage or answer-lint step.

**Current completion gate (D65/ADR-140):** `done`'s onEnter first runs `spur task record
<wbs> --solution-from-diff --transition testing --no-lifecycle`, then the guarded `spur task update
<wbs> done --no-lifecycle`. The review verdict and the gate's own tree-hash receipt are the
evidence; `done` runs the verb's target-aware `task check --as done` instead of re-asserting a
proof digest.

**Historical completion gate (pre-D65, superseded):** the `verify`
step emits `.spur/run/<wbs>-verdict.json` whose `checks[]` carries a `proof-input-digest` row and whose
`proof` block names the digest (`capturePoint: quality-gate-entry`) with per-stage results for
`qualityGate`, `review`, and `verification` — each carrying the same digest value. Since 0785 R4 the
`review` stage's status is stamped `completed` only when the run-scoped marker
`.spur/run/<runId>-review-proof.digest` (written by the review state right after its agent) names the current
digest — otherwise `skipped`, and an unexecuted review is never reported completed. The
`verify → record` transition is a shell guard asserting `.verdict = PASS`, `.proof.digest` + all
three stage digests equal `$proofDigest`, `.proof.runId`/`.proof.definitionDigest` match the certifying run, and
`stages.review.status = completed`, with a bounded `verify → test-fix` edge (repairable
non-PASS, budget unexhausted) and an `always` sibling `verify → failed` — so a PARTIAL/FAIL,
missing file, malformed JSON, or missing/mismatched proof evidence blocks `done` and always
terminates. Record entry is gated by the bound `run.artifact` registration (0785 R3): the FIRST record
action re-captures the proof inputs fresh over `taskSpecPath` + `featureSpecPath`, requires agreement with the
run's declared digest, validates the raw proof block against the authoritative RunDao run row
(`resumeDefinitionDigest`/`definitionDigest`) plus PASS/COMPLETED stage evidence and the review marker, and only
then writes the artifact ledger row — before any `task record` or status mutation, so an unbound or forged
completion can never cross the lifecycle boundary. This is the spur-native replacement for rd3's default-on
`--postflight-verify`.
**Historical proof-input fingerprint scope (task 0817 R4; superseded for task-pipeline):** `computeProofInputFingerprint` binds exactly three
components and deliberately nothing more, so an operator can tell a safe task-file edit from a
digest-breaking one. The git-tree half hashes the working tree minus
`DEFAULT_EXCLUDE_GLOBS = ['docs/tasks*', 'docs/features*']`
(`packages/app/src/workflow/proof-input-fingerprint.ts:241`) — the corpus and ephemeral trees the proof
documents never contribute, which is why record-time evidence writes (ledger rows under `Solution` /
`Testing` / `Review`, new run artifacts) leave the digest unchanged. The task-spec half folds the task
sections `['Background', 'Requirements', 'Acceptance Criteria', 'Design', 'Plan']`
(`proof-input-fingerprint.ts:335`) via `taskSpecPath`, and the linked-feature half folds
`['Goal', 'Scope', 'Acceptance Criteria']` (`proof-input-fingerprint.ts:368`) via `featureSpecPath`.
`Solution` / `Testing` / `Review` are out of the input set by design, so post-verification prose does not
re-open the gate; editing a `Requirements`, `Design`, or `Plan` section after capture does. Checkbox
markers are canonicalized before folding (`canonicalizeCheckboxMarkers`, 0958 R3): a `-`/`*`/`+` marker
at any indentation folds to `- [x]`, so ticking `- [ ]` → `- [x]` via `spur task update` cannot move the
digest while the item's text still can (0958 R4); list bullets, non-checkbox indentation, and checkbox
ordering remain spec content.
**Historical task-input shape validation (task 0818 R4; superseded for task-pipeline):** `readProofInputContents`
(`packages/app/src/workflow/proof-input-fingerprint.ts`) is the shared read boundary for the
task-spec half and rejects a `taskFile` that is not a task specification before any digest input is
derived: the body must carry the canonical `## <WBS>. <title>` heading
(`CANONICAL_TASK_HEADING_RE`, numeric WBS only — letter-prefixed feature docs stay out) plus a
task-specification section under it. A path pointer, arbitrary text, or a linked feature document
fails with `ProofCaptureError` naming the supplied path and the missing canonical shape, and the
pointer line is never dereferenced — `record` / `run.artifact` can therefore never stamp a
fingerprint over the wrong input class. `featureFile` keeps its prior behavior and is not
shape-checked. Regression: the `readProofInputContents task-document shape` describe in
`packages/app/tests/workflow/proof-input-fingerprint.test.ts`.
**Canonical verdict contract (task 0592, F92):** the verify artifact is validated and aggregated
by one runtime contract — `packages/app/src/services/verify-verdict.ts` owns the Zod schema
(`verifyVerdictSchema`), the parser (`parseVerifyVerdict` / `readVerifyVerdict`, distinguishing
missing / malformed JSON / structurally invalid / valid non-PASS / valid PASS, with the compatibility
aliases normalized in that one place — `scenario`→`id` on coverage rows, and `check`/`id`→`name` on
`checks[]` rows, the latter resolved for raw rows too via `checkRowName` because aggregation and the
done guard's `task-check` lookup run over unparsed artifacts; a check row carrying no label at all is
structurally invalid, since an unnamed check would silently exempt a failed task-check from the
completion rule), and the single aggregation policy
(`aggregateVerifyVerdict`) that answer derivation, persisted-artifact consistency, task/feature
validation, record rendering, and the done gate all share. The done-transition choke point
(`done-transition-guard.ts` `evaluateDoneTransition`) is the final authority: it re-parses and
re-evaluates the artifact, applying check severity (`blocker` → FAIL, `major` → PARTIAL,
`minor`/`advisory` non-blocking; legacy no-severity `fail` → FAIL / `warn` → PARTIAL) and denying any
PASS that is not internally consistent (a stored PASS whose coverage rows do not recompute to PASS,
including a row-less PASS, is treated as non-PASS). `--force-done --reason` remains the sole auditable
override; workflow routing may route states but cannot weaken the final transition.
**`task_run_links` pipeline linkage (kind=pipeline, R4):** resolved by task 0436 — `spur task record`
now auto-creates the `pipeline` run-link when recording a PASS verdict to `done`, so no link-writing
CLI verb is needed from a shell step.
**Step timeout (ADR-026 amendment, 2026-06-23, task 0107; raised task 0398 R4; implement budget raised task 1108):** each `agent.run`
step carries a `timeoutMs` option — `${vars.stepTimeoutMs}` for review/remediate and
`${vars.implementTimeoutMs}` for the heavier implement hop, defaulting to `"1800000"` (30 min) and
`"2700000"` (45 min, task 1108 — a reasoned default, not a proven bound) respectively. The
implement budget governs subprocess surfaces; inline dispatch passes it to the host only where the
host's dispatch tool accepts a timeout, and the host's own limit is the boundary otherwise
([`execution-workflow.md`](../../plugins/sp/skills/spur-dev/references/execution-workflow.md#large-tasks-and-timed-out-implement-resume-task-0424)
§ Host-executor path).
On elapse the ts-libs `ProcessExecutor` kills the subprocess (never abandons it); the agent step
exits non-zero → `ok:false` → pipeline routes to `failed`, and a partial-work handoff artifact is
written to `.spur/run/<runId>-<state>-partial.md`. The artifact carries a `## resume context` block
naming the agent session dir (`.spur/run/<runId>/agent-sessions/<executor>/`) and the latched
session sidecar (`.spur/run/<runId>-agent-session.json`), so an operator resumes from the dead
agent's transcript instead of re-deriving it (task 0482 R4). Overridable per run via
`--vars '{"stepTimeoutMs":"120000"}'`. The `agent.run` action surface accepts `timeoutMs`
(number parsed from the workflow option or CLI string flag `--timeout`), forwarded through
`AgentService.executeRun` → `AiRunner.runPromptCommand` → `ProcessExecutor.run({ timeout })`.

**Declared step role (0538 R2).** Every `agent.run` step declares `role: <scribe|coder|reviewer|planner>`
beside its `agent:` pin — the Layer-1 role vocabulary (`DEFAULT_AGENT_ROLES`, `packages/config`).
`spur workflow validate` fails a step with no or an unknown role via the post-schema walk
(`collectAgentRunRoleViolations` — `packages/app/src/workflow/composition-lint.ts`; the JSON schema
validator is a keyword subset, so the walk is the enforcement surface). `spur workflow run` rejects
the same step at dispatch time via `AgentRunActionRunner`'s runtime guard — which is also the
fallback for any dispatch path that bypassed validate — so neither verb ever spawns a role-less
step. The runner threads
the role onto the underlying `spur agent run` — the `--json` envelope and the run trace record it —
and the step-reporter renders it on the action line (`role=<id>`). An `agent:` pin still beats role
routing permanently (0536 R2): the role declares the *reason*, so removing the pin later routes
correctly instead of falling to the default role.

<a id="agent-capability-attestation"></a>

#### Agent capability attestation

**Capability attestation (ADR-094 principle / ADR-102 contract, task 0706).** A `agent.run` step may declare
`requiresCapabilities` — a partial map over the closed axis vocabulary
`fsRead|fsWrite|networkEgress|processSpawn|externalMutationApproval` to a minimum level
`available|enforced` (`EXECUTION_CAPABILITY_*`, `packages/config/src/index.ts`). Executors attest
`executionCapabilities` (`version: 1`, partial `axes` map, per-axis `state` + `provenance`
`native-known|operator-configured|unattested`) in their agent-config entry. `AgentService`
dispatch resolves the target executor and compares requirements against the attestation BEFORE
spawning, re-checking on each escalation hop; a missing attestation, unknown axis state, or
level below the requirement fails closed (exit 2) with an axis-by-axis diagnostic naming required
vs. actual state and provenance. Missing data resolves to `unknown`, never permissive; tier is
never a capability signal. Satisfied gates record a bounded, redacted per-axis evidence payload
(axis/state/provenance only — no config blobs) on `routing.capabilities` in the run trace.

**Run-start and eval-start preflight (ADR-102, task 1505 R1/R2).** One shared helper
(`packages/app/src/workflow/capability-preflight.ts`, exported as
`@gobing-ai/spur-app/capability-preflight`) answers the same attestation question before a run
spends anything. It collects every `agent.run` stage that declares `requiresCapabilities` —
merging the definition-default `vars` with the caller's runtime vars, so `${vars.implementAgent}`
resolves without a `--vars` flag — and compares the requirements against the configured executors: a
pinned name is judged alone, a role or `auto` walks the ladder cheapest-eligible-first, and unknown
never satisfies, so an unattested executor fails exactly as it would at dispatch. The comparison is
process-free (no doctor probe, no spawn), so the pre-spawn guard stays the admission authority.
`spur workflow run` is **advisory** — the diagnostic goes to stderr and the exit code and stdout are
unchanged. `spur workflow eval` is **fail-closed**: it refuses with exit 1 before any fixture task or
worktree exists, because a measurement run must not spend fixtures on a ladder the dispatch would
refuse.

**Session capability axes (feature B8 / task 0889).** The requirement vocabulary extends with four
runner-declared axes — `resumeById|sessionDir|persistentStdin|structuredOutput`
(`SESSION_CAPABILITY_AXES`, `AGENT_RUN_CAPABILITY_AXES`) — accepted at the same level scale but
attested by the runner's per-agent capability record (`getAgentSessionCapability`), not operator
config: a `true` record satisfies both levels; `false` or a missing record satisfies neither
(fail closed). `agent.run` evaluates session requirements pre-spawn against the RESOLVED executor
agent (guarded `resolve()`) and an unmet requirement is the ADR-118 contract-violation outcome
(`contract: 'requiresCapabilities'`, naming executor + missing axis), while `AgentService` re-checks
the axes on each escalation hop (exit 2). The same record drives the affinity path: a
`supportsResumeById: false` record emits no `--resume`/`--session-id` flag at all, records
`session: 'fresh'` in the action result, and writes `__agentSession: 'no-resume'` so downstream
latches never arm. A step that pairs an explicit `continue: true` with no `input` against such a
record fails pre-spawn as the same ADR-118 contract violation (`missing: resumeById`) — there is
no prompt to fall back to — while `continue` **with** `input` keeps the B8 fresh dispatch; agents
unknown to the runner keep legacy behavior (no gate).
`AgentRunActionRunner` re-validates the option shape at the action boundary. Shipped reference
workflows attest the two unattended tree-mutating stages (`implement`, `test-fix` in
`task-pipeline.yaml`); observe-only stages stay undeclared.

**Usage propagation and hard budgets (ADR-095, task 0707, R1–R7).** Agent usage is a normalized optional
contract (`NormalizedAgentUsage`, `packages/app/src/services/agent-usage.ts`): `availability:
'measured'|'unavailable'` with typed token/cost fields only when actually reported — unavailable
stays unavailable with a reason and is **never** coerced to zero. The contract reads ONLY typed
structured fields off a runner result (R2); parsing stdout/stderr for accounting is rejected. The
installed `@gobing-ai/ts-ai-runner` facade exposes no structured usage today, so dispatch results
carry the honest `unavailable` shape (`AgentRunTracedResult.usage?`, `agent.execution.finished`, and
the trace-safe `WorkflowActionUsageSummary` projection) until the owning runner package publishes
typed fields — the seam normalizes them the day they appear. `agent.run` accepts optional
`maxTokens` / `maxCostUsd` hard budgets (R4): validated at the action trust boundary (positive
finite; string numbers accepted), evaluated once when the dispatch returns — wall-clock
(`timeoutMs`) remains the only mid-run control. Over-budget steps fail with per-cap violations and
emit a bounded `workflow.agent.budget` event (identifiers + scalars only; run-log records one line);
a cap that cannot be evaluated because usage is unavailable fails closed as `budget-unverifiable`
(R5) — never silently passed, never estimated from public price tables (R8). Actions that declare no
budget dispatch unchanged; failed dispatches keep their existing diagnostics (R7).

**Fail-closed operational trip wires (ADR-096, task 0708, R1–R8).** High-risk operational signals at
workflow/action safe boundaries are evaluated against a **closed, deterministic catalog**
(`packages/app/src/workflow/tripwire.ts`): `retry-exhausted`, `hard-budget`, `capability-denied`,
`proof-invalidated`, `output-drop` — each versioned, with a fixed `response` (`fail` for all but
`output-drop`, which records and continues) and an `nextDecision` recovery instruction (R1/R6). No
model call, no DSL, no new thresholds (Q&A). The agent-run action evaluates the wires once per
dispatch at the existing post-dispatch boundary, reading only already-normalized outcomes — the
budget verdict, the steering settle reason, the capability-attestation denial marker
(`CAPABILITY_BLOCK_PREFIX`), the bounded relay's drop counter — never duplicated state (R2/R5). A
fired wire emits the canonical bounded `workflow.tripwire.fired` event on the workflow observability
bus (policy id/version, run/action/task correlation, observed value, threshold, evidence refs,
next decision; run-log records one line) (R4). Fail policies return through the existing
action-failure semantics with the exact next decision in the error and the partial-work artifact
preserved, so the engine stops subsequent actions and the state machine follows its declared route
(R3/R7); `capability-denied` keeps the richer pre-dispatch failure path (no dispatch ever ran). The
steering boundary's timeout default is fail-closed: once the retry policy is exhausted and the
attempt failed, a steering timeout resolves `abort` with a `retry-exhausted` reason instead of
continue (R3). `proof.fingerprint` participates when composed with the observability bus: an
`expect` mismatch emits the `proof-invalidated` wire before failing through its existing mismatch
semantics. When the gate entry has written the run-scoped snapshot
`.spur/run/<runId>-gate-paths.txt` (`git status --porcelain=v1 -uall` plus
`git diff --name-only HEAD`, carrying the same `docs/tasks*` / `docs/features*` exclusions as
`DEFAULT_EXCLUDE_GLOBS`), the mismatch additionally names the drifted paths in the error message, the
wire's `data.driftedPaths`, and the run log. That snapshot path is conventional — derived from the run
id rather than passed as an action option, so `ACCEPTED_OPTION_KEYS` is unchanged — and its absence is
non-fatal: the compare still fails on the digest pair alone. Deterministic fail-closed evaluation means an unknown signal id fails the evaluation
rather than silently passing, and drift between emitters and the catalog is caught by unit tests
pinning the closed catalog and the event map (R8).

**Fresh-context review independence (ADR-097, task 0710, R1–R8).** `agent.run` accepts `freshSession: true`
(R1): the action bypasses every inherited session knob (`__agentSessionDir`, `__agentSessionId`, the
`__agentSession` latch), dispatches into a per-node `fresh-<node>` session directory with no session
id, and publishes **only** routing evidence on success — never its own session identity — so a
review/remediate hop cannot contaminate a later implement/remediate resume. Every successful dispatch
persists bounded routing evidence under the workflow var `__agentRouting_<node>` (R3):
`{"agent": <resolved executor>, "model?"}` — identifiers only. The task pipeline's `review`
step declares `freshSession: true` and routes by `role: reviewer` alone (R2/R7): the
implementation executor pin is gone, so the review resolves through the executor registry and the
reviewer's context comes only from the persisted task spec, the recorded diff, and run artifacts.
Risk policy (R4): a task's frontmatter priority (extracted to `taskPriority` at the quality-gate
stage) decides whether the P0/P1 distinct-executor rule applies — the review must then resolve a
DIFFERENT executor spec than `__agentRouting_implement` records; lower priorities (and unknown
priority) require fresh context only, with executor reuse allowed. Distinctness is evaluated AFTER
routing and BEFORE dispatch via the pure `review-independence` module (R5): missing implementation
evidence, unresolvable reviewer routing, and equal executor names all fail closed with the exact
configuration remedy (`roles.reviewer` tier override or an explicit pin) — never a silent dispatch.
**Per-attempt identity (task 1260 R3).** The comparison subject is the attempt that is about to
spawn, not the pre-dispatch resolution: the executor loop may replace the executor (escalation,
disabled-pin re-resolution, 1255), so the policy runs in the executor's `beforeDispatch` hook with
the attempt's own `{agent, executor?, model?}` and a refusal is terminal before any subprocess starts
(the escalation branch's "prior result stands" never applies to it). Missing prior evidence still
fails before the dispatch chain begins. The final `__agentRouting_<node>` writeback records the
successful invocation's executor profile and model, so a replaced attempt is named as replaced rather
than as the agent that merely resolved first.
Composition (R8): the live pipeline contract test fails if the review re-pins an executor, loses
`freshSession: true`, or drifts from `compareExecutorWith: implement`.

**Escalation packets (ADR-098, task 0709, R1–R3).** A blocked or failed run emits exactly ONE
versioned escalation packet — a pure, deterministic projection over evidence that already exists
(`packages/app/src/workflow/escalation-packet.ts`). The packet carries `schemaVersion` (1), a stable
`fingerprint` (sha256 over run id + trigger + gate + evidence refs, so the same failure re-projects
to the same id), the trigger (`tripwire` | `terminal-failure`), and one unresolved operator decision
drawn from a closed vocabulary: `retry`, `revise_requirements`, `grant_capability`, `raise_budget`,
`inspect_failure`. The trip-wire policy → decision mapping is a closed catalog keyed on the ADR-096
gate ids; an unknown gate falls to `inspect_failure`. Evidence enters as **references only** — task,
run, proof, artifact, budget, capability, and event ids — never copied logs or payloads, and every
string field is bounded and redacted. JSON is the source of truth; Markdown is an optional render.
The sink (`packages/app/src/observability/escalation-packet-sink.ts`) writes the artifact under
`.spur/run/` plus one artifacts-table row, and gates emission on `isDryRunProbe(runId)` so a dry
probe never writes a packet (0753 R4) — an escalation channel that fires on probes is one nobody
reads. No new persistence plane is introduced.

**Checkpoint and indexed-context freshness (ADR-099, task 0711, R1–R5).** A session checkpoint is an
**advisory** resume projection under `.spur/memory/sessions/`; task/feature files and persisted
workflow state stay authoritative. `packages/app/src/workflow/checkpoint-contract.ts` fixes the
metadata contract at `CHECKPOINT_SCHEMA_VERSION = 1`: `sessionId`, `workflow`, `runId`, `taskWbs`,
`featureId`, `phase`, `status`, `lastGate`, `sourceCommit`, `digest`, `generatedAt`, `updatedAt`,
`nextAction`, and `artifacts[]` — the freshness fields the Session Checkpoint Convention documented
but writers never emitted. `parseCheckpointMetadata` returns `null` for any structurally invalid
file (missing or short frontmatter, missing required field, wrong schema version); callers must
report-and-ignore, never silently trust (R3). `TERMINAL_CHECKPOINT_STATUSES`
(`done`/`failed`/`cancelled`/`skipped`) bound cleanup: `WorkflowService.cleanCheckpoints` deletes
only expired, unreferenced, regenerable state inside its own confined owner path, and never a file
it cannot prove is a terminal checkpoint (R5). Task 1001 retired the unused plugin stage-registry
adapter and its parity tests. Checkpoint semantics remain owned by the application contract and
workflow service; the plugin carries no independent checkpoint implementation.

**Resume-side checkpoint mapping (0784 R3).** On `workflow continue`, a checkpoint associated with
the paused run is validated in the run's recorded launch workdir: `pending`/`running`/`approved`
statuses are accepted as the nonterminal advisory projections of a paused engine (the engine
persists no `paused` checkpoint status); terminal, missing, or unknown statuses refuse the resume
with a named reason. Artifacts resolve relative to the launch workdir and git HEAD is probed there
through the ProcessExecutor (a probe failure refuses — never an empty-string fallback); an engine
run with no associated checkpoint remains a valid resume.

**Historical verifier-owned verify answer file (task 0726, R3; superseded by D65 and the slim-harness refactor).** The verify step's `agent.run` declares
`expectFile` instead of `answerFile`: the verifier writes `.spur/run/<wbs>-verify-answer.txt` itself
(append-progress authoring — `Verdict: PARTIAL` first, one complete requirement/AC row at a time,
first verdict line replaced only after all rows are certified), and the host checks post-exit
existence without capturing or overwriting, so an interrupted verify leaves lintable partial rows
instead of losing the capture. (1003 R2 later removed the separate lint step: `spur task verdict
--from-answer` owns the row diagnostics itself.) A hard `verify-answer-lint.ts` gate ran after the
agent exits and
before `spur task verdict --from-answer`, rejecting with row-level diagnostics: missing, duplicate,
or unknown requirement IDs (vs the task's bold `R#` items), AC IDs that do not exactly match a task
AC checklist label (or its leading token) or a linked feature scenario title, status/evidence-type
values the verdict parser would drop, and empty evidence. The lint's normalization mirrors
`packages/app/src/services/task-verdict.ts` exactly (compound evidence types included), so the lint
is a strict pre-filter of the verdict parser, never an independent dialect. On retry the verifier
keeps rows that pass the lint and verifies only the missing IDs.

**Historical task evidence precheck + verify answer lint (0726 R2/R3; superseded by 1002/1003):**
The original `precheck` gained a
fail-closed `task-evidence-precheck` step (same contract as the size precheck: PASS/FAIL to
`.spur/run/<wbs>-precheck-evidence.status`, always exit 0; a missing checker fails closed) and the
precheck→implement guard requires BOTH status files PASS. On the verify stage, the verifier OWNS
the answer file — `agent.run expectFile` (engine checks existence; the verifier authors it and
appends progress) — and a deterministic hard-gate lint step
(`plugins/sp/scripts/verify-answer-lint.ts`) ran between capture and
`spur task verdict --from-answer`: bounded row findings (max 10), non-zero exit writes nothing,
enforcing verdict-line shape, requirement row completeness/uniqueness/identity, status/evidence
validity, and AC-label identity against the task checklist (AC completeness stays a verifier
judgement, not a lint class). A lint failure halts the stage before the verdict step can misread a
malformed answer. The current precheck is the single `task check --precheck` guard described above;
`spur task verdict --from-answer` then owned answer linting; the slim-harness refactor retired answer
linting entirely — `--from-answer` only derives the verdict.

**Typed review certification (F97 1589).** The review pipeline captures a manifest for the
workflow run and current Git tree. A gate receipt contributes command rows only when the
evidence check (`readReceiptEvidenceStatus`) accepts its task and tree; a light-tier receipt
bound to that tree counts as evidence, while the gate's own reuse (`readReceiptStatus`) still
requires the full tier (d6dc07c7f). Named tests come from that tree's gate output.
The typed cert must name the current task and run and cover every declared requirement and AC
once. Resolved rows are emitted in task order and share the Markdown evidence rule and exemption
predicate, but the typed path rejects instead of downgrading: a non-exempt `MET` AC whose evidence
type is not `test`/`command` (including omitted or `n/a`) adds
`ac-evidence-type:<canonical-id>:expected test or command` to the existing `typed-review-rejected`
blocker, so the aggregate is `FAIL` and no `validatedReview` is persisted; Markdown keeps its
`PARTIAL` downgrade and `evidence-rule-failed` diagnostic. Exemptions come only from the task
file's own tags on the AC item (numbered checkbox or `Scenario: AC<n>`), bound to the canonical
`AC<n>` identity and declared aliases; a cert-supplied tag never exempts, and a claimed `command`
backed only by a static source anchor fails ref resolution. A present typed file that fails
validation writes a non-PASS verdict. The pipeline uses its Markdown cert when the typed file is
absent, and standalone Markdown remains supported.

**Run status (ADR-044):** terminal states partition into success and failure via an optional
`failureStates` subset of `terminalStates` (declared per workflow; absent ⇒ today's behavior). Landing
in a failure terminal finalizes the run as `status: "failed"` through `lifecycle.fail` — the persisted
run row, the `workflow.run.failed` event, and the CLI exit code all agree, so **`status` alone is
authoritative for pass/fail**. Judge a run by `status === 'done'`, never by string-matching a
`finalState` name the caller does not own. Workflows declaring no `failureStates` still finalize every
terminal as `done` (backward compatible).

**Pipeline section-ownership model (ADR-026 amendment, 2026-06-23, task 0106):** every
`done`-required section ([Solution, Testing, Review]) is owned by exactly one pipeline step:

| Required section          | Owning step                    | When                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Solution` (change-map)   | `/sp:dev-run --mode implement` | After writing code — the implement agent authors a markdown table of changed files with `file:line` + `what/why`; out-of-repo evidence cites the frozen external form `Evidence: @scope/pkg `src/file.ts` line N` (package and line outside the backticks — the L4 done gate emits the exact external-evidence replacement for bare `@scope/pkg:line` anchors in its failure message, fail-closed). Idempotent (upsert via `replaceSection`); writes only when the section is bare (absent, empty, or a placeholder). |
| `Testing` (verdict table) | `done` close                   | Post-review — transcribes the per-requirement verdict + evidence from the review verdict at `.spur/run/<wbs>-verdict.json`.                                                                                       |
| `Review` (P1–P4 findings) | `done` close                   | Post-review — transcribes SECU findings from the review output.                                                                                                                                                                     |

`spur task record` provides a **Solution safety-net**: if the implement step didn't write
`## Solution`, `record` backfills a minimal change-map from `git diff -U0` against the resolved run
base — an explicit `solutionDiffBase` wins, then the precheck's `.spur/run/<wbs>-base.sha` capture,
then `HEAD` — citing the first changed line per file (untracked files, which `git diff <base>` never
sees, at `:1`); `git diff --name-only` is only the no-hunk fallback. `.spur/**` runtime state,
lockfiles and the recording task's own file are excluded, non-code change sets are named rather than
filtered by extension, and a diff that names nothing emits the `(no changes detected)` row under the
auto-generated change-map header (task 1090). A `sectionIsBare` predicate (in
`packages/app/src/services/task-service.ts`) detects absent,
empty/whitespace, or placeholder sections — the single reusable mechanism behind all three
writes.

**Done gate (current):** `done`'s onEnter performs the former `record` close, then runs `spur task
update <wbs> done --no-lifecycle`; the verb's target-aware `task check --as done` is the completion
guard. No `record → done` proof-block assertion remains.

**Planning pipeline — removed (task 0872, ADR-072/075).** The historical front-half graph was
`phasing(HITL) → feature-id → design-gen → design-approval(HITL) → handoff`. Planning is absorbed
into the canonical idea/dev-plan path: `/sp:dev-plan` routes through `idea-pipeline.yaml`, the
scaffold manifest excludes `workflows/planning-pipeline.yaml` through `RETIRED_PROJECT_SEEDS`, and
no skill, README, or help table points at it. A fresh `spur self init` therefore never receives a second
planning graph.

<a id="76-task-dtos-orpc-contract"></a>

### 7.6 Task DTOs (oRPC contract)

Transport DTOs live in `packages/contracts/src/task.ts` and are the single source of truth for the
wire shape. Domain types stay in `@gobing-ai/spur-domain`; transport DTOs belong in `packages/contracts`.

| DTO                     | Key fields                                                                          | Notes                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `taskSummarySchema`     | `wbs, name, status, priority?, featureId?, parentWbs?, type?, filePath, updatedAt?` | List response. `type` and `priority` are extracted from frontmatter by the server handler. `priority` is a free-form `z.string()` (not the `PRIORITIES` enum) because the corpus mixes `P0–P3` with `high/medium/low`; the raw value is passed through. |
| `taskCreateInputSchema` | `title, featureId?, parentWbs?, folder?, template?`                                 | `template` selects a `TASK_VARIANTS` scaffold (R8); defaults to `standard` or `feature-impl` (when `featureId` set).                                                                                                                                    |
| `taskActionInputSchema` | `wbs, action, channel?, skipDeps?`                                                  | `action` ∈ `refine\|plan\|run\|verify\|decompose\|evaluate`. `channel` ∈ `claude\|codex\|gemini\|pi\|opencode\|antigravity\|openclaw`; `skipDeps` is persisted in the queued job metadata for dependency-bypass-aware runners (R9).                     |
| `taskFolderSchema`      | `path, label?`                                                                      | Folder entry from `docs/.tasks/config.jsonc` (R6).                                                                                                                                                                                                      |

<a id="77-agent-answer-capture-primitives-adr-024"></a>

### 7.7 Agent answer capture primitives (ADR-024)

Answer capture is harness plumbing; answer *validation* (anti-hallucination) is agent-side and lives in `cc:anti-hallucination` (ADR-024, ADR-138):

| Primitive                  | Surface                                                  | Description                                                                                                                                                                                                                                                                                               |
| -------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AgentService.runCapture`  | `packages/app/src/services/agent-service.ts`             | Opt-in capture path: returns `{ exitCode, answer }` without streaming or diagnostics. Uses buffered output mode.                                                                                                                                                                                          |
| Workflow `agent.run`       | `packages/app/src/workflow/actions/agent-run.ts`         | Always dispatches through `AgentService.runTraced`: buffered output, non-interactive stdin, and a sanitized resolved invocation persisted in `ActionResult.data`. `capture: true` only surfaces buffered stdout as `data.answer`. Direct `spur agent run` keeps its TTY-aware `run` / `runCapture` paths. |

The DI-only `response.validate` action was removed (task 1221): no composition root ever injected an engine, so it never registered.

<a id="78-spdev--command-operations"></a>

### 7.8 `sp:dev-*` command operations

The `sp:dev-*` commands back onto the orchestration spine plus competency skills
(`sp:spur-dev`, `sp:code-implementation`, `sp:code-testing`, `sp:code-verification`,
`sp:functional-review`, `sp:code-improvement`, `sp:doc-evolve`, `sp:brainstorm`, `sp:dogfood-testing`) or define their procedure inline. The
authoritative reference for these operations — purpose, inputs, backing, behavior contract — is
[`plugins/sp/skills/spur-dev/references/dev-operations.md`](../../plugins/sp/skills/spur-dev/references/dev-operations.md).
The `runall` operation (#13) is the batch entry — interactive sequential omit/inline keeps the
driver loop in the host session; explicit/parallel execution delegates it to `sp:super-planner` per
[`execution-batch.md`](../../plugins/sp/skills/spur-dev/references/execution-batch.md).
Model-bearing operations share the single execution-surface selector `--agent <inline|auto|name>`
(`inline` is the default when omitted; the former `--inline`/`--subprocess` flags are collapsed into
it, ADR-041/047). `--agent auto` / `--agent <name>`, or another named dispatch-surface trigger,
selects `spur agent run`; headless workflow operations retain their `agent.run` subprocess actions.
**Explicit `--agent inline` and an omitted `--agent` resolve identically (ADR-087, task 0687):**
`inline` is the default selector; host-session surfaces execute model-bearing work in the invoking
session, with eligible model stages allowed a native platform subagent per task-0508 eligibility
(now generalized to all inline resolutions). Headless surfaces (`spur agent run`, workflow
`agent.run`, serve-side dispatch) cannot host a session; `AgentService.resolveAgent` substitutes
tier resolution there and emits one warning naming the resolved executor — no rejection, no
frozen message, no `exit 2`. Genuine resolution failures keep the existing
`agent-resolution` envelope.
Interactive full task execution runs on the host executor (task 1242 retired the inline driver):
`spur workflow run task-pipeline.yaml --vars '{"executor":"host"}'` returns one work item per model
stage, the session performs it, and `spur workflow continue <run-id> --answer-text <receipt>`
advances the run. Interactive omit is host-controlled and **non-subprocess** (no `spur agent run`),
but eligible sequential model-bearing `agent.run` stages dispatch once to a
native platform subagent when the host exposes one with shared-worktree read/write/shell
capability; host fallback covers every ineligible stage, and post-dispatch failures follow the
stage error policy without host replay (ADR-047 amendment, task 0508). Operator confirmation
actions and approve/taste/ask decisions stay host-owned.
Run identity on the host executor is the engine run's own row (task 0809 R4 originally froze it
in the retired inline driver's setup): the engine records `definitionDigest`, `workflowVersion`,
and `definitionSource` at launch, so the inline-only setup and run-log equivalence no longer apply.
The SSOT is
[`cross-cutting.md`](../../plugins/sp/skills/spur-dev/references/cross-cutting.md#inline-default-execution-surface).
The `review` operation resolves to deterministic modes: WBS mode runs functional traceability (`sp:functional-review`), SECUA framework (`sp:code-verification`), and architectural depth (`sp:code-improvement`), writing findings to the task's `## Review` section; Path mode runs advisory SECUA and architecture with no task mutation. `--fix` is deprecated (no-op + warning; route remediation → `/sp:dev-verify --fix`). `--next` was **removed** from `dev-review` (feature H8, task 0401 R3): it had been a deprecated no-op, and once `--next` was redefined as chain-to-completion with propagation (ADR-039) keeping a no-op spelling of a now-meaningful flag would have been the fourth contradictory meaning. Route progression through `/sp:dev-next`.
The `handover` operation writes the durable handover SSOT to `docs/handover/<YYYY-MM-DD>-<slug>.md` and appends a pointer link into the task's `References` / `Notes` without clobbering existing content.
See [`dev-operations.md`](../../plugins/sp/skills/spur-dev/references/dev-operations.md).

Job transfer uses `/sp:dev-job-dump --file <path>` and `/sp:dev-job-continue --file <path>`
(`/sp:dev-job-resume` is a deprecated one-release alias of the latter).
Both require a file path resolved from the invocation directory. Dump writes a Markdown snapshot;
resume reconciles it with the current checkout, evidence and checkpoints before continuing through
the existing operation owner. The shared procedures and template are owned by
[dev-operations.md](../../plugins/sp/skills/spur-dev/references/dev-operations.md#11a-job-dump).
`/sp:dev-job-continue` covers an agent stopped by a usage limit, which cannot dump: it recovers the
handoff from workflow runs, the stranded transcript and Git, then continues through job-resume with
the selected agent
([§11c](../../plugins/sp/skills/spur-dev/references/dev-operations.md#11c-job-continue)).

| Pattern              | Operations                                                                                          | Backing                                                                                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Skill()` delegation | implement, unit, review, verify, run, refine, plan, docs, brainstorm, dogfood, runall, debug, daily, job-dump, job-resume, job-continue | `sp:code-implementation`, `sp:code-testing`, `sp:code-verification`, `sp:functional-review`, `sp:code-improvement`, `sp:spur-dev`, `sp:doc-evolve`, `sp:brainstorm`, `sp:dogfood-testing`, `sp:sys-debugging`, `sp:daily-summary` |
| Inline procedure     | changelog, gitmsg, fixall, handover                                                                 | git CLI + `spur` CLI + agent reasoning                                                                                                                                                                                            |

**Brainstorm artifact exits.** `dev-brainstorm` runs the grilling interview → ideation, then lands an
artifact via one of two **mutually exclusive** exits:

- `--task [<feature-id>]` — one `todo` task via `spur task create` (the fast path for a single unit
  of work; skips feature/AC ceremony on purpose).
- `--feature [<parent-id>]` — the **front-half entry**: `spur feature create`, then author Goal/Scope
  and BDD acceptance criteria from the decision trace through
  `spur feature update --section <name> --from-file <path>`, then loop
  the `spur feature check` gate to exit 0. Lands a validated feature and hands off to
  `/sp:dev-plan --feature <ID>` for schema-gated decomposition. Passing both exits is an error.

> **`dev-new-task` retired (2026-06-25).** The standalone single-task command was a thin wrapper over
> `spur task create` + intake; its use cases are absorbed by `dev-brainstorm --skip-discovery --task`
> (same result, seeds Background/Requirements/Plan). Operation count dropped 12 → 11.

**Pipeline step→command mapping (current):** `implement` → `/sp:dev-run --mode implement`,
`gate` → the typed quality gate, `review` → `/sp:dev-review` plus verdict derivation, and `done`
→ the deterministic record/transition close (§7.5). `/sp:dev-unit` is not the pipeline gate. The
remaining commands are operator-invoked, not pipeline-driven.
