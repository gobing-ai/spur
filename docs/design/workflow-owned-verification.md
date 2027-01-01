---
kind: design
title: Workflow-owned standalone verification and bounded remediation
status: implemented
created_at: 2026-12-20
updated_at: 2026-12-23
related: [D67, D65, F97, D96113, I68]
tags: [contract, workflow, verification]
---

# Workflow-owned standalone verification

## 1. Decision and scope

Feature D67 applies ADR-140's single interpreter to the standalone verification command. The existing task pipeline continues to own its own review and completion hops. Reuse its operations and receipt contracts across both callers. No new engine or public CLI verb is assumed. Implemented by D67 as `config/workflows/verify-pipeline.yaml`.

Alternatives considered:

| Option | Benefit | Cost and risk |
| --- | --- | --- |
| Keep procedural skill | Smallest migration | Control flow still depends on model compliance |
| Start task-pipeline at review | Existing graph | Coupled implementation status, gate ownership, and terminal semantics |
| Dedicated verify workflow using shared operations (selected) | Explicit lifecycle, existing executor and narrow independent graph | Integration and parity tests needed |

## 2. Current evidence and reusable seams

- `plugins/sp/skills/code-verification/SKILL.md:76-483` describes flag parsing through report as model instructions.
- `config/workflows/task-pipeline.yaml:457-668` has gate receipt reuse, visit selection, fix lane and bounded retries; :678-815 captures a run-bound evidence manifest and certifies review through `spur task verdict`.
- `apps/cli/src/commands/task/verdict.ts:191` exposes internal review-evidence capture. Typed certificate and fallback are already shared CLI operations.
- `packages/app/src/services/task-review-evidence.ts:294-418` validates requirement/AC rows and emits rejection checks, while the optional typed `checks` input is parsed at line 170 but not projected. `packages/app/src/services/task-verdict.ts:59-75` intentionally leaves authored Markdown checks to the later completion guard. Standalone verification needs an authoritative combined result using validated semantic findings and independently observed gate status. Task 1634 owns this specific gap. **Resolved (task 1634):** `validateTypedReview` projects typed `checks` with canonical severity, treats gate evidence (`gate:missing` / `gate-not-passing`) as an independent rejection, and `certifyStandaloneVerification` composes the full-tier standalone aggregate (`requireFullGate`); the legacy Markdown SECUA priority table maps P1–P4 to blocker/major/minor/advisory (`extractSemanticFindings`).
- `packages/app/src/services/task-record-ops.ts:95-104` records real PASS/PARTIAL/FAIL Testing outcomes. Completion requires independent current PASS evidence.
- `packages/app/src/workflow/receipt.ts:53` defines host receipts; ADR-140 and [workflow execution foundation](workflow-execution-foundation.md) govern host/subprocess/fleet dispatch, work items and replay.
- [Workflow evaluation](workflow-eval-improvement.md) and [workflow composition budgets](workflow-composition-contract.md) govern measurements; avoid new evaluator infrastructure.

## 3. Lifecycle

1. Preflight resolves frozen task/feature targets, flags, executor, scope, terminal status and pinned tree; no mutations on invalid input. Reuse existing selector and scope resolution. Capture exact task criteria and evidence identity.
2. Resolve gate status and current proof with existing quality-gate operation. Reuse valid WBS/current-tree full PASS receipts only; known red findings enter policy-specific recovery. Long deterministic work runs outside model calls. The batch owns the distinct feature-wide check once after task work; the parent pipeline retains its gate/recheck ownership. Evidence-only light receipts do not establish standalone full-gate PASS.
3. One semantic review work item covers requirements, AC, design, SECUA and optional BDD for the scoped changes. Read manifest and declare structured rows/findings. No task transition or verdict synthesis in model.
4. Deterministic certification uses existing review evidence and verdict operations; validate task, retry-unique attempt, tree and criteria identity, proof references, semantic findings and independently observed required checks. Malformed/empty answer, failed gate, blocker or unsupported MET cannot yield PASS. Major findings yield PARTIAL, minor/advisory findings are nonblocking. Proof-reference validity establishes provenance; whether a genuine test actually proves a criterion remains a semantic review responsibility. Include labeled irrelevant-but-valid proof cases in the paired evaluation. Do not grant completion authority to a model's self-assessment or a shadow decision. Keep legacy Markdown compatibility only under existing proof rules, with fallback solely on typed absence.
5. Policy routes none to final non-PASS, blockers-first to blocking issues, all to every actionable authorized issue. Repair in a work item using concrete findings, narrow checks and changed-tree proof. Use separate repair caps of two gate, two review and two feature repair hops per run, matching existing gate/review defaults; independently re-certify changed tree/evidence through fresh semantic review where needed. Compare finding/evidence fingerprints as well as tree changes; reuse unchanged proof and avoid identical full-gate retries. Record residuals and stop when progress is exhausted. Genuine scope, permission and taste decisions remain guarded.
6. Record final canonical PASS/PARTIAL/FAIL with existing task record; guarded testing-to-done only under requested next and current PASS evidence. Terminal force audits retain status. Under fix-all, strict feature readiness checks current evidence; stale/missing receipt invokes existing feature verify; actionable failures loop within scope. Batch owns one feature check after all tasks, avoiding per-task repetition; feature failure preserves task verdict and blocks next routing.
7. Report per-task and ship outcomes, including real blockers, and hand off via existing next-router only on final cleared gates. Use engine terminal result and trace, not model prose.

### Completion-mode correction (1657)

The explicit `--force --focus all --fix all --next` combination admits selected `todo` tasks through the existing run preflight and normal implementation pipeline, then re-verifies them. The batch coordinator observes dependency ordering and keeps ready work in the frozen scope. Unready tasks and failed runs are residuals. Other verification modes retain their existing admission rules.

Under `--fix all`, a canonical PASS with actionable minor findings enters review repair; if the budget or progress guard stops it, certification remains PARTIAL and the canonical task verdict is preserved. Ship repair consumes the feature lane counter. The ship step refreshes the receipt only when receipt findings are the sole blockers and runs only after successful certification and recording. Under `--next`, strict PASS triggers guarded feature advancement, once per batch or in the single workflow's ship state. A failed advancement is a ship failure. The skip flag disables both feature verification and advancement.

## 4. Compatibility and ownership

The canonical definition is `config/workflows/verify-pipeline.yaml` (`verify-pipeline`). It uses existing `command.gate`, `agent.run` and receipt-based continuation. **Shipped (task 1635):** the definition declares the frozen topology `preflight → gate → review → certify → repair (loop) → record → ship → report → done | failed`, two model-query states (`review`, `repair`), per-lane repair caps `gateRepairCap`/`reviewRepairCap`/`featureRepairCap` = 2, tree+findings/evidence progress fingerprints that stop a repeated no-progress repair, truthful non-PASS record without completion, and the strict single-mode feature check with a once-per-input `--verify` refresh (`config/pipeline-budgets.json` budgets it at 2 model queries; wall-clock/token ceilings stay null until real runs anchor them). Single-task orchestration uses `shipMode=single`; per-task batch legs use `shipMode=batch-deferred`, with shared feature readiness operations applied by the batch owner after all legs. The task 1635 Design freezes the graph, variables, artifacts and retry budgets; task 1636 owns the existing command/batch adapter and `task verifyall-aggregate` outcome grammar.

Preserve all command forms and flags: selector, task list/feature, all, inline/default/auto/named, focus, BDD, fix none/blockers-first/all, auto, force, next, skip-shippable alias, JSON, worktree. Keep batch aggregation and existing status and output contracts. The thin command invokes host executor by default; headless/named dispatch uses existing executor resolution. Parent task-pipeline uses semantic review and shared deterministic certification, never recursively starts standalone orchestration. Maintain current review-mode caller compatibility. No direct corpus writes.

## 5. Evidence, replay and failure handling

Use run/attempt-bound artifacts and existing manifest/receipt schemas. Compare tree digests after edits and before completion; concurrent same-WBS work must obey existing locks/worktrees and never consume another run's proof. Keep durable Testing projection and canonical verdict consistency. Use typed certification and guard actual gate status independently of row aggregation. Missing artifacts fail closed even when placeholder files exist; report actual failed actions. Resume host work items through pinned receipts, reject wrong state/run and duplicate resumes; interrupted mutating steps follow existing replay policy. Measure gate once at each changed-input boundary and guards consume recorded outcomes. Never loosen evidence rules to force green.

## 6. Root-level enhancements and decision limits

| Candidate | Recommendation and reason |
| --- | --- |
| Shared gate, manifest and certification operation seam | Required if existing CLI/service operations cannot express equivalent standalone and pipeline proof; extract only confirmed duplicated responsibilities, preserve current commands. |
| Run-bound artifact validation and per-attempt provenance | Required to reuse F97 proof correctly; adopt existing schemas and test stale/cross-run cases before considering schema changes. |
| Explicit progress-aware remediation routing | Required in workflow; reuse existing gate lane and caps, measure progress with tree/evidence changes. |
| Cost and trace budgets | Required, reuse existing pipeline budget and comparator tooling; distinguish unavailable token data from zero. |
| Generic nested workflow/subgraph composition | Defer: existing independent workflow with shared actions suffices; new nesting increases orchestration/replay complexity until a concrete second case demands it. |
| General workflow engine changes and speculative agent parallelism | Defer: neither required by the current contract; require measured defect or benefit and approved scope. |

The design already follows ADR-140, ADR-115 and F97; no new cross-cutting architectural rule is needed. Any necessary engine/schema change discovered during implementation must be separately justified and approved if scope expands.

## 7. Validation and adoption

Before migration freeze a representative baseline: clean PASS, known red gate with successful and exhausted remediation, fail/incomplete structured proof, stale receipt, terminal force, resume and batch/feature examples. The existing workflow comparator invokes YAML with a seeded task (`packages/app/src/workflow/pipeline-eval.ts:885-902`); measure the legacy direct skill through its actual installed invocation and reuse the comparator only for equivalent YAML workflows. Repeat on isolated matched fixtures and runner/model inputs with at least three healthy-path observations per available surface. Task 1633 owns `docs/reports/d67-verification-baseline.md` and the pinned fixture results; 1637 owns `docs/reports/d67-verification-adoption.md` with paired results. Persist inputs/tree digest, expected outcomes, actual verdicts, gate invocations, actual model calls, definition stages, elapsed time, token/cost where recorded, and artifact links. Require no false PASS, no extra healthy-path semantic dispatch, no redundant unchanged full gate, and preserved flags/outputs. Compare p50 elapsed and cost on matched runs; explain regressions or unavailable measurement before adoption. Add E2E host and subprocess fixtures, actual temporary installed adapter execution, structural/bundle validation, and task gates; feature completion owns `spur feature check D67 --verify` receipt after tasks close. **Adoption evidence (task 1637):** [docs/reports/d67-verification-adoption.md](../reports/d67-verification-adoption.md) records the paired fixture matrix against the 1633 baseline, the hard thresholds (no false PASS, no command/output regression, no extra healthy-path review stage, no redundant full gate), the observed deterministic timings and the unmeasured live-run cost ceilings (kept null). Use existing budgets with explicit justification for any model query addition.

The forced re-audit in the adoption report §6 adds actual host, subprocess, installed-adapter,
red-gate, recovery and terminal-reuse evidence. Standalone certification consumes the shared
full-tier certifier and current workflow gate observation through an internal `task verdict` option.
The task-check result, exact criterion coverage and the final recording/transition result each
participate in completion. A cached full-gate receipt retains the original named-test log up to
its matching tree marker, preserving evidence without executing the gate again.

## 8. Delivery sequence

Freeze parity and baseline, establish reused evidence and gate operations, ship standalone graph and repair/feature transitions with compatibility integration, migrate command and batch callers, then run paired E2E validation and docs/bundle gates. Dependency-ordered tasks own exact implementation and evidence. Planning does not dispatch implementation.


## 9. Resource-blocked local verification (1765)

An unattended local verification stage may opt into a host-pressure preflight so a busy machine
defers delivery instead of blocking a fleet member. The unit is one project-authored state-machine
state with `resumeRerun: true` and one `agent.run` on-enter action targeting `executor: fleet` with
`routeStage: verify` and an explicit local member (`agent: <member>`). No new CLI verb, config key, run status or downstream
protocol is added.

**Opt-in.** Declare `options.resourcePreflight: { probe: darwin-memory-pressure, maxLevel: 1,
initialDelayMs: 5000, maxDelayMs: 30000, maxProbes: 8, deadlineMs: 120000 }` on the stage
(`probe` and `maxLevel` are required; the rest default as shown). Composition validation
(`collectResourcePreflightViolations`) rejects unknown keys, unsupported probes, non-literal levels,
timings outside `initial ≤ max ≤ deadline ≤ 24h`, `maxProbes` outside 1–64, DAG/parallel nodes, mixed states
(to another action or an `onExit`), role/`auto` selectors, declared fallback routes and a missing
`resumeRerun`. With no policy the probe is never called and routing, gates and receipts are
unchanged.

**Decision and recovery.** Before any work-item write, artifact cleanup or dispatch, the action
probes the fixed Darwin argv `/usr/sbin/sysctl -n kern.memorystatus_vm_pressure_level` (no shell,
`min(1000 ms, remaining)` timeout) and admits only a fresh in-budget reading at or below `maxLevel`.
Above it — or when the reading is unavailable (other OS, missing binary, timeout, bad output,
nonzero exit) — the stage persists a `waiting` record in run metadata (`resourcePreflight`,
generation per logical stage entry, pinned identity digest of tree + inputs + definition + member),
returns an action pause, and arms one delayed queue wake (`workflow.resource-preflight.wake`).
Delay after observation *n* is `min(initialDelayMs × 2^(n−1), maxDelayMs, remaining)`; a final good
reading within budget wins, a spent probe budget or an elapsed deadline fails as `exhausted`, and a
changed tree, input, definition or member fails as `stale` with fresh-run guidance. A wait yields
no verdict and no qualification proof.

**Resume ownership.** The daemon wake (`apps/server/src/serve.ts`) and manual `workflow continue`
route through `WorkflowResumeOps`: a wake whose state, generation, owner or due time no longer
matches is a no-op; the engine ownership CAS picks the single winner, which re-claims the record and
re-enters the state with `rerun-enter` so only that winner re-probes. Cancellation (`workflow
cancel`) marks a waiting record `cancelled` before dispatch and invalidates queued wakes. Startup
and a 30 s periodic tick re-enqueue due waits, closing the persist/enqueue crash gap. A real failing
verifier is not a capacity wait: it stays FAIL with a nonzero `--json` exit
(`spur feature check <id> --verify --json`). Observation, Board and JSON surfaces are described in
[workflow observability](workflow-observability.md).

With no daemon, inspect `spur workflow trace <run-id> --view progress --json` and run
`spur workflow continue <run-id>` when the next probe is due. Early attempts leave the wait
unchanged. A capacity pause writes no completion receipt. If delivery may have started, reconcile
the existing member request before starting another run.

**Rollback.** Cancel outstanding waits with `spur workflow cancel <run-id>` before removing
`options.resourcePreflight`. New runs use ordinary fleet dispatch.

**Separate measured qualification.** Synthetic recovery evidence (`spur workflow trace` records,
`.spur/run/e2e/resource-preflight-receipt.json` with `synthetic: true`, AC1–AC4 test fixtures) proves
the control flow only. A real pilot's qualification stays HOLD until its own measured workload and
CLI exit parity (`apps/cli/tests/commands/feature/verify.test.ts`) are recorded by the operator;
the workload still measures itself, and the pressure reading is advisory about one instant.
