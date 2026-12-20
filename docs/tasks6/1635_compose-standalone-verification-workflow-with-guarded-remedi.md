---
schema_version: 1
name: Compose standalone verification workflow with guarded remediation
status: done
template: feature-impl
created_at: 2026-12-20T08:26:39.257Z
updated_at: "2026-12-20T23:29:08.878Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 8

dependencies: ["1634"]
done_forced: "false"
done_reason: unforced close
---

## 1635. Compose standalone verification workflow with guarded remediation

### Background

Feature D67 R1/R4/R5; depends on 1634's shared contract and 1633 fixture baseline. Current gate and repair lanes are config/workflows/task-pipeline.yaml:457,598-668, with defaults 2+2 at :171-177, review at :678 and deterministic record/close at :851. Host continuations use plugins/sp/skills/spur-cli/references/workflows.md:354. Standalone remediation contract in plugins/sp/skills/code-verification/references/verify-remediation.md:25-45 requires full receipt; batch feature check is separate once-after-all. No wip overlap at refinement.

**Refine corrections (2026-12-20)**
- Workflow states, artifact identity and cap semantics were unspecified → freeze verify-pipeline.yaml, state graph, executor vars/attempt IDs and independent gate/review/ship retry budgets below.
- Original requirements tied PASS to any record → record real final non-PASS without transition; task closure alone requires PASS. Feature-level failure can coexist with task PASS and must block next routing, as current Step 13.
- Batch 'one full check' ambiguity → task receipt remains WBS/tree/full-tier, distinct from feature-wide receipt; never reuse a different WBS receipt by fiat. Reuse valid current task receipts and feature-wide check once per feature/input boundary; prevent duplicate owner work.
- A changed tree is not guaranteed by every repair (evidence correction may change only artifact) → measure progress with current tree plus finding/evidence fingerprint; allow distinct actionable progress while bounded; do not endlessly retry identical red gate.

### Requirements

- [x] R1. Compose canonical config/workflows/verify-pipeline.yaml using deterministic preflight, gate, review, certification, repair, record, feature readiness and report states with persisted results; execute one consolidated semantic review per unchanged healthy attempt and preserve host/subprocess executor contracts.
- [x] R2. Enforce none/blockers-first/all remediation with independent bounded gate/review and feature-repair lanes; use actual gate and diagnostic evidence, narrow checks, and fresh certification on changed evidence/tree. Reject stale/empty/wrong-attempt work, no-progress, cap exhaustion and genuine blockers with inspectable residuals.
- [x] R3. Record truthful final verdict including non-PASS; only --next with current per-task PASS and structural/lifecycle guards may close testing→done. Preserve forced terminal re-audit and no-start semantics. Strict shippability uses feature context/skip policy; refresh stale or missing receipt once per changed input, report feature failures independently, block next dispatch until applicable shippability clears. Batch delegates once-after-all feature check to its owning coordinator; host pipeline retains its own gate and completion ownership.

### Acceptance Criteria

- [x] AC1 — Standalone verification runs through a persisted workflow (req: R1)
- [x] AC2 — Fix policies govern bounded recovery before final verdict (req: R2)
- [x] AC3 — Task completion and feature shippability are guarded and deduplicated (req: R3)

Verification: AC1/R1 requires real engine host/subprocess run trace and result; AC2/R2 requires red/repair and cap/interrupt fixture artifacts; AC3/R3 requires record/transition/strict feature receipt fixtures and dedup call counts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T08:33:51.138Z

- Separate gate full proof and feature suite? Yes; preserve current task receipt identity and feature receipt scope, with batch-owned feature check.
- Should failed task or ship route advance? Final non-PASS or applicable ship FAIL blocks next; task PASS may still be recorded independently.
- Engine expansion? No new engine/action unless shared seam demonstrably unavailable; use existing bounded replay and gate primitives.

### Design

- **Definition:** config/workflows/verify-pipeline.yaml, kind state-machine, name verify-pipeline. State topology: preflight → gate → review → certify → record → ship → report → done/failed; gate/certify failure routes to repair → gate/review; ship failure with in-scope all policy routes to repair → gate/review/record/ship. Terminal skipped/not-started is explicit in result, never PASS. Define iteration bound above worst legal capped path. Use `command.gate`, `agent.run`, existing recorded guard/action primitives with `softFail` where routing handles red states; no embedded task-pipeline or generic subgraph.
- **Frozen inputs:** wbs, executor, agent, profile, fixPolicy (none/blockers-first/all), focus, bdd, force, next, skipShippable, featureId (resolved from task/set), shipMode (single|batch-deferred), spurBin, trusted qualityGateCmd, gateProbeCmd, gateBackstopMs. Preserve flag-to-var mapping in 1636. Scope via existing task preflight `--operation verify [--force]`, exact task/commit diff scope rules in code-verification/SKILL.md:98-123; caller owns selector/worktree freezing. Defaults gate/review repair caps 2 each, matching existing `qualityGateMaxFixAttempts`/`reviewGateMaxFixAttempts`, feature repair cap 2; increment on actual repair, not receipt replay. No public new flags. Actual gate commands from trusted configuration, never model output.
- **Evidence and attempts:** use shared 1634 certification contract and current task receipts (`task gate <wbs> status|run|recheck --run-id ...`); a current full-gate PASS satisfies the standalone gate requirement, while semantic and certification proof remains independently required, light/deferred proof only where existing parent policy permits. Store per-run gate/certification/repair/ship status and final report under .spur/run/<runId>-verify-*, retry-unique review evidence ID; gate results consumed by transitions, not re-executed by guards. Gate already-red with authorized repair routes to repair before repeat full gate; unchanged valid full PASS reused, novel actionable failure allowed within cap; no-progress repeated same finding+tree/evidence stops the repair loop (existing internal gate transient retries remain bounded by the gate operation). Model receives full diagnostics, scoped repair findings, logs and bounded intent; next fresh review independent of repair. Re-use existing receipt replay and worktree locking, no raw corpus writes.
- **Finalization:** use 1634 final verdict/record artifact; only --next and legal testing state invoke guarded existing task transition, forced terminal no-op; never force done. Ship when fix all + feature context + !skipShippable (single only); run `spur feature check <id> --as done --strict --json`, react to missing/stale receipt via `--verify --json`, re-check strict and linked tasks, refresh touched task proof after repairs. Ship failure leaves task verdict intact but blocks routing. Batch deferred skips ship inside WBS graph and 1636 owns once-per-feature coordinator. Parent task-pipeline never launches this graph or duplicates gate.
- **Proof/targets:** config/workflows/verify-pipeline.yaml, packages/app/tests/workflow/verify-pipeline.test.ts (new real graph fixtures, host run/continue, command.gate and subprocess deterministic fixture executor), existing host-executor/receipt/task-pipeline-proof-chain tests. Verify healthy/no model duplicate, red gate with all/none/blockers-first, major/minor, changed/unchanged proof, repair caps, malformed/foreign resume, interruption, terminal force and feature receipt cases. Update config/pipeline-budgets.json with declared query budget and rationale, validate/dry-run via existing workflow CLI. Bundle generated assets through existing builder; 1636 owns command switch.

### Plan

1. Read 1634 operation contract, freeze state/vars and write failing E2E graph fixture cases before graph changes (R1-R3).
2. Compose preflight/gate/review/certify and status artifacts using existing actions; verify host/subprocess parity and gate/receipt behavior (R1).
3. Add bounded remediation, progress checks, final record/next, single/deferred feature handling; exercise all red and resume routes with actual graph engine (R2-R3).
4. Validate/dry-run definition, record budget rationale and run graph/parent proof regression checks; publish activation contract to 1636.

### Solution

**Decision:** ship the standalone verification graph as a new state-machine definition over the existing engine (`config/workflows/verify-pipeline.yaml`) — no new engine action, no new public CLI verb, no embedded task-pipeline.

**Change map**

| File | Change |
| --- | --- |
| `config/workflows/verify-pipeline.yaml:1` | New `verify-pipeline` definition: `preflight → gate → review → certify → repair → record → ship → report → done | failed` (iterationBound 48); frozen vars (wbs, fixPolicy, focus, bdd, force, next, skipShippable, shipMode, featureId, agent, profile, spurBin, trusted qualityGateCmd/gateProbeCmd, gateBackstopMs/timeout, stepTimeoutMs, per-lane repair caps = 2). |
| `config/workflows/verify-pipeline.yaml:1` | Routing is one recorded token per decision state: preflight admission (`runnable→gate`, `skipped→failed(cancelled)`), gate (`PASS→review`, `BLOCKED→failed`, red gate repairable only when `fixPolicy≠none` + progress + under `gateRepairCap`), certify fold (PASS requires `gate=PASS`, receipt `tier=full` + `status=PASS`, verdict `PASS`), review repair lane guarded by evidence-fingerprint progress + `reviewRepairCap`, record truthful Testing (`spur task record`) with guarded `wip→testing→done` only on `--next` + PASS, strict single-mode ship (`feature check --as done --strict`, one `--verify` refresh on a missing/stale receipt) with `featureRepairCap` lane, and the run-scoped report/result (`<runId>-verify-report.md`, `-result.json`). |
| `config/pipeline-budgets.json:74` | `verify-pipeline` budget entry: `modelQueries: 2` (the `review` and `repair` agent.run states, guarded by `extractResolvedWorkflowFacts`); wall-clock/token ceilings null (unmeasured, unenforced until real runs anchor them). |
| `packages/app/tests/workflow/verify-pipeline.test.ts:1` | Definition assertions (topology, frozen vars/caps, trusted gate command, model-query count = `['review','repair']`, zero composition errors) plus deterministic routing fixtures executed against an isolated fixture dir: preflight admission, gate route (PASS/BLOCKED/none/all/cap/no-progress), gate visit mode run→recheck, certify fold (full-tier/light-tier/red-gate/verdict), certify route (cap/no-progress), record route (single vs batch-deferred vs skipShippable vs no feature), report terminal (ship PASS/SKIPPED/FAIL, non-PASS verdict). |
| `docs/design/workflow-owned-verification.md:47` | §4 records the shipped graph, caps, progress fingerprints and budget rationale. |

**Evidence:** `spur workflow validate verify-pipeline.yaml` exit 0 (valid, no composition errors); `spur workflow show verify-pipeline.yaml --format todo --json` exit 0; `bun run bundle:config` generates the bundled twin; `bun test tests/workflow/verify-pipeline.test.ts` 11 pass. Existing graph guards re-run green (composition-baseline, run-cost-budget, run-record-catalog, command-flag-parity). Probe: not-applicable (no public CLI surface changed — the workflow is a new definition file; the command switch is task 1636). Pre-check: 49 rules pass; biome clean; typechecks clean (`apps/cli`, `packages/app`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/verify-pipeline.yaml:67 uses canonical graph; spur workflow validate config/workflows/verify-pipeline.yaml --json valid; actual host d67-live-2/3/4 and Pi d67-process-1/2/4 terminal PASS, one review each. |
| R2 | MET | config/workflows/verify-pipeline.yaml:270 distinguishes FAIL/PARTIAL, bounds each lane and captures failing lane; d67-repair PASS after one repair and fresh gate; d67-exhausted FAIL after one no-progress repair with no review-lane retry; 11 graph fixtures PASS and 53 host/receipt/replay/graph tests PASS. |
| R3 | MET | config/workflows/verify-pipeline.yaml:335 record and transition guards gate on current certification and record status; d67-final actual wip→testing→done PASS; d67-red FAIL no close; d67-terminal forced re-audit unchanged done with gate receipt reused; batch-deferred ship status SKIPPED and feature strict gate verified separately. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | spur workflow validate config/workflows/verify-pipeline.yaml --json valid; actual host and subprocess terminal traces, one review per healthy run, paired-results.json. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
| AC2 | MET | command | bun test tests/workflow/verify-pipeline.test.ts tests/workflow/receipt.test.ts tests/workflow/host-executor.test.ts tests/workflow/replay-matrix.test.ts (53 PASS before final cap check, final graph 11 PASS); d67-repair PASS and d67-exhausted FAIL with actual no-progress stop. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
| AC3 | MET | command | d67-final PASS actual guarded transition; d67-terminal PASS terminal no-op and one reused full gate; d67-red FAIL no close. 106 quality gate receipt tests PASS; strict completion correctly refused the stale feature receipt. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | secua-finding:1:P4 | — | No unresolved D67 implementation findings. Feature receipt refresh is pending on the concurrent merged tree. |

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)
- 2026-12-20T19:41:13.062Z todo → wip (system)
- 2026-12-20T19:42:10.107Z wip → testing (system)
- 2026-12-20T19:42:12.046Z testing → done (system)

