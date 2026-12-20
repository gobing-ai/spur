---
schema_version: 1
name: Compose standalone verification workflow with guarded remediation
status: todo
template: feature-impl
created_at: 2026-12-20T08:26:39.257Z
updated_at: "2026-12-20T08:35:27.061Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 8

dependencies: ["1634"]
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

- [ ] R1. Compose canonical config/workflows/verify-pipeline.yaml using deterministic preflight, gate, review, certification, repair, record, feature readiness and report states with persisted results; execute one consolidated semantic review per unchanged healthy attempt and preserve host/subprocess executor contracts.
- [ ] R2. Enforce none/blockers-first/all remediation with independent bounded gate/review and feature-repair lanes; use actual gate and diagnostic evidence, narrow checks, and fresh certification on changed evidence/tree. Reject stale/empty/wrong-attempt work, no-progress, cap exhaustion and genuine blockers with inspectable residuals.
- [ ] R3. Record truthful final verdict including non-PASS; only --next with current per-task PASS and structural/lifecycle guards may close testing→done. Preserve forced terminal re-audit and no-start semantics. Strict shippability uses feature context/skip policy; refresh stale or missing receipt once per changed input, report feature failures independently, block next dispatch until applicable shippability clears. Batch delegates once-after-all feature check to its owning coordinator; host pipeline retains its own gate and completion ownership.

### Acceptance Criteria

- [ ] AC1 — Standalone verification runs through a persisted workflow (req: R1)
- [ ] AC2 — Fix policies govern bounded recovery before final verdict (req: R2)
- [ ] AC3 — Task completion and feature shippability are guarded and deduplicated (req: R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)

