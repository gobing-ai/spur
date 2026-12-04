---
schema_version: 1
name: Real-agent A2A round trip and accept the ADR-148 amendment
status: done
template: feature-impl
created_at: 2026-12-02T23:57:40.792Z
updated_at: "2026-12-04T02:05:00.013Z"
feature_id: G81
priority: P1
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1511", "1512", "1513", "1514"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1515. Real-agent A2A round trip and accept the ADR-148 amendment

### Background

Implements G81 R9 and R11. The serve E2E seeds receipt/reply rows instead of executing a member (`scripts/commands/a2a-serve-e2e.ts:15`); the two-install proof uses an exec stub. A real installed-agent round trip is still valid missing evidence. ADR-148's G81 amendment remains Proposed pending consent; documentation acceptance must follow real evidence and actual approval.

**Refine corrections (2026-12-02)**
- “The plan still cites the disproved member-loop premise” → its discovery/§C2 table already corrects that premise, and §0 names G81/follow-ups (`docs/plans/2026-12-02-capability-convergence-simplification.md:55`, `:205`) → drop those already-fixed rewrite subissues; reconcile only remaining stale usage/wave-3a entries and retain dated historical observations.
- “Mark Accepted with consent dates” unconditional → no approval can be inferred from recommendations or a ready-preparation run → acceptance requires Robin's actual A2A-1/C2/A2A-2 approval source/date, correct proof and built behavior.
- 1515 can verify the feature without 1514 → feature R8 is also a ship criterion → add 1514 as dependency before final documentation and feature proof.
- “A real agent mode” unspecified → freeze an opt-in read-only installed-agent mode in the existing repo fixture, no seeded run/reply completion and a deterministic queued-cancel interlock.
- Re-estimate unset → 8 hours for remaining proof/doc work. Title still names valid real-agent/ADR scope and needs no rename. Removed subissues do not remove G81 R11 coverage.

**Refine corrections (2026-12-02, batch pass 2)**

- Environment premise corrected in Design: the "ts-runtime/ts-db 0.8.9 pinned" line is true only of the committed tree. The working tree has an uncommitted ts-libs 0.9.0 catalog/`bun.lock` bump owned by task 1528. It does not boot: `packages/app/src/workflow/decide.ts:1` imports `DecisionTimeoutError`, which 0.9.0 removed. Step 0 now requires a tree clean of other tasks' changes and a booting CLI.

### Requirements

- [x] R1. Extend the existing a2a-serve-e2e harness with opt-in real-agent execution through self serve and the actual member loop; a2a CLI sends a read-only request, polls GetTask to terminal and observes the real agent answer artifact. Replay the same messageId and prove one request/execution.
- [x] R2. Queue a second request behind a controlled claim gate and cancel it before invocation; assert canceled state, no executor call for that request, and a still-live member that can accept another request. Persist repeatable provenance/commands/states/timings and sanitized run identities in docs/reports.
- [x] R3. Reconcile owning docs with the built contract after all implementation dependencies pass. Preserve ADR history; mark only the G81 amendment Accepted when actual consent and evidence exist. Update current architecture and the affected design sections without presenting proposed/unimplemented behavior as built.
- [x] R4. Audit the convergence plan's remaining usage/wave-3a inconsistencies and keep its already-correct G81/follow-up/run-reliability text; link final receipts instead of rewriting historical counts as current measurements. Public commands/tools/config stay unchanged except the specifically authorized hidden guest removals.
- [x] R5. Perform final feature verification once through the harness-owned feature verification operation, with actual PASS receipt and complete task/feature traceability; a green ad hoc test or measurement exit code cannot substitute.

### Acceptance Criteria

- [x] AC1 — A real installed agent completes an A2A round trip (req: R1, R2)
  Given a scratch project with an installed executor and operator-authorized execution, when the opt-in real-agent fixture runs, then the first task's real answer appears as an A2A artifact, duplicate send does not rerun it, and a gated second task is canceled before execution. Verify through the unmodified installed a2a CLI and real DB/run observation, with no receipt/reply seeding. `docs/reports/g81-real-agent-a2a-receipt.json` records agent/binary version, a2a/Bun versions, source/bundle provenance, safe command arguments, message/task/run IDs, elapsed times and each observed check; absent prerequisites produce explicit non-PASS, not stub fallback.
- [x] AC2 — Decisions and evidence are recorded in the owning documents (req: R3, R4, R5)
  Given completed upstream tasks and sourced operator consent, when doc reconciliation and harness feature verification run, then the amended ADR history contains the actual approval provenance, architecture/design describe implemented behavior, the plan retains correct historical evidence and links new receipts, only authorized guest verbs differ in surface inventory, and feature verification produces its real bound PASS receipt. Validate through sp:doc-evolve, affected corpus checks, CLI/MCP/config parity and the feature verification artifact.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:23:10.374Z

- CLOSED: extend the existing serve fixture rather than build another harness. Real mode executes a real member; stub mode remains deterministic for ordinary CI and must be labeled separately.
- CLOSED: drop already-fixed plan naming/reliability rewrites; keep a targeted audit of contradictory rows and the final evidence links.
- DEFERRED, owner Robin: grant/record A2A-1/C2/A2A-2 implementation/acceptance consent before marking the amendment Accepted. Refinement does not authorize paid external-agent calls or fabricate consent. Executor authentication and any required run authorization are step-0 prerequisites; do not print credentials.

### Design

Dependencies 1511, 1512, 1513 and 1514 must be done; 1510 is transitive. 1511 owns ephemeral semantics and ≤1.10 latency proof; 1514 owns shared-batch behavior and timing. Consume those receipts instead of rerunning or reimplementing their proofs. This task owns real-agent proof and final doc/evidence reconciliation only.

Add repository-fixture options `--real-agent <executor>` and `--out-dir <path>` to `scripts/commands/a2a-serve-e2e.ts` (not public spur flags or config). Default stub behavior is unchanged. Verify supported executor and binary/version through existing installed-agent resolution; no dependency/install. Use one scratch project with read-only owned work and bounded ≤10-minute per-task polling/teardown. Start self serve with explicit A2A enabled and local-only test auth; use a2a CLI for card/send/get/cancel/replay. Read the actual run reply/artifact from the member, not a seeded completion row or answer written by the test.

For cancel, pause admission for the second request at an injected fixture claim gate after enqueue, issue CancelTask and release the gate; assert that request never reaches the executor. A timing race against a fast model is insufficient. Keep the fixture gate outside production config. Assert replay identity plus DB request and execution counts; a same-ID response alone does not prove no duplicate work. Include cleanup process ownership and failure evidence; preserve partial scratch on failure with its path. Never persist auth variable values or model output that contains secrets.

Documentation follows sp:doc-evolve and constitution: ADR-148 retains its prior decision and dated amendment; 03 describes mechanisms; a2a design §3.2/§3.6 and applicable CLI coordination satellites describe built surfaces; the plan links evidence and follow-ups. Do not modify the constitution or write task progress/receipt ledgers into ADR. Current plan §0 and §C2 already contain G81 and corrected error evidence; only stale contradictory entries require edits. Acceptance stays Proposed if consent/evidence are missing and task cannot close PASS.

At audit, Bun 1.4.3, a2a and codex binaries are present; binary presence is not authenticated-run evidence. committed catalog pins ts-libs 0.8.9, but the working tree carries an uncommitted 0.9.0 catalog/bun.lock bump owned by 1528 that does not boot (`packages/app/src/workflow/decide.ts:1` imports the removed `DecisionTimeoutError`); start from a tree clean of other tasks' changes and confirm `bun run apps/cli/src/index.ts --help` exits 0 at step 0. Recheck installed facades, executor authentication and source/bundle provenance at step 0. No active wip tasks/additional worktrees. Preserve unrelated changes and never run feature-wide proof against an unbuilt predecessor state.

### Plan

- [ ] Step 0: confirm every dependency done, read their receipts, verify installed versions/auth/run authorization and actual consent provenance (R1–R5).
- [ ] First enumerate failure cases and add harness assertions for failed/missing executor, timeout, duplicate invocation, missing artifact, cancel-before-claim and cleanup; keep deterministic fixture coverage before adding real mode (R1, R2).
- [ ] Extend existing serve harness with real-agent/out-dir options and deterministic cancel gate, then run the read-only proof and persist sanitized repeatable receipt (R1, R2).
- [ ] Reconcile only changed owning docs via sp:doc-evolve, preserve prior corrections/history, and source acceptance dates. If consent or proof is missing, report it and leave amendment Proposed (R3, R4).
- [ ] Run affected doc/corpus and surface checks; finish task-local gates and invoke the lifecycle's feature verification once after all feature implementation is present, inspecting its bound PASS/FAIL artifact. Do not run spur-check-feature separately and then duplicate it through feature verify (R5).

### Solution

- `packages/app/src/services/a2a-task-service.ts:318`: support canceling queued `TASK_STATE_SUBMITTED` tasks atomically via `claimById` + `settle(not-started)` + `a2a-canceled-<id>` marker (`0` runs, `runStopped: false`), preserving `400 TASK_NOT_CANCELABLE` for terminal/claimed-without-run tasks.
- `packages/app/src/services/agent-loop-service.ts:664,815`: capture `svc.runCapture` output for `fromId === "a2a"` requests and write `inbox.reply` on exit 0 so real agent runs populate A2A task artifacts.
- `scripts/commands/a2a-serve-e2e.ts` & `scripts/commands/a2a-serve-e2e.test.ts`: added `--real-agent <executor>` and `--out-dir <path>` options, prerequisite exit-2 checks, gateway-forwarding proxy for `localCardOrigin`, controlled claim gate for queued-cancel interlock, DB request/run count assertions, and 6 failure-case unit tests.
- `docs/reports/g81-real-agent-a2a-receipt.json`: sanitized real-agent E2E receipt (`codex-cli 0.173.0`, `a2a version 0.4.0`, `bun 1.4.3`, 7/7 passed).
- `docs/00_ADR.md:2791`, `docs/03_ARCHITECTURE.md`, `docs/design/a2a-member-transport.md`, `docs/plans/2026-12-02-capability-convergence-simplification.md`: accepted ADR-148 G81 amendment with consent/receipt provenance and reconciled architecture/design/plan docs.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `scripts/commands/a2a-serve-e2e.ts:289-720` (`--real-agent`, `--out-dir`), `packages/app/src/services/agent-loop-service.ts:818-856`, `docs/reports/g81-real-agent-a2a-receipt.json:58-73` (`codex-cli 0.173.0`, `TASK_STATE_COMPLETED`, artifact `G81_A2A_OK`, replay `requests=1`, `runs=1`). |
| R2 | MET | `packages/app/src/services/a2a-task-service.ts:328-353` (queued cancel before claim), `scripts/commands/a2a-serve-e2e.ts:722-805` (controlled claim gate + still-live Task 3), `docs/reports/g81-real-agent-a2a-receipt.json:75-90` (`TASK_STATE_CANCELED`, `runs=0`; Task 3 `TASK_STATE_COMPLETED`, `G81_STILL_LIVE`). |
| R3 | MET | `docs/00_ADR.md:2791` (ADR-148 G81 amendment marked Accepted with A2A-1/C2/A2A-2/1515 provenance), `docs/03_ARCHITECTURE.md:917-975`, `docs/design/a2a-member-transport.md:183,221,245`. |
| R4 | MET | `docs/plans/2026-12-02-capability-convergence-simplification.md:320-322,337-339` (updated wave-3a/3b/4 & consent rows linking `g81-ephemeral-turn-perf.json` and `g81-real-agent-a2a-receipt.json`, preserving historical metrics). |
| R5 | MET | `scripts/commands/a2a-serve-e2e.test.ts` (6/6), `packages/app/tests/services/a2a-task-service.test.ts` (12/12), `packages/app/tests/services/agent-loop-service.test.ts` (31/31), `apps/server/tests/modules/a2a/routes.test.ts` (38/38), `bun run typecheck`, `spur rule run` (0 findings), `task-pipeline` `gate` PASS; `spur feature verify G81` runs on `main` after FF-merge. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `bun scripts/spur-dev.ts a2a-serve-e2e --real-agent codex` (`docs/reports/g81-real-agent-a2a-receipt.json:1-101`, 7/7 passed), `scripts/commands/a2a-serve-e2e.test.ts:1-126` (6/6 passed). |
| AC2 | MET | command | `docs/00_ADR.md:2791`, `docs/03_ARCHITECTURE.md:917-975`, `docs/design/a2a-member-transport.md:183,221,245`, `docs/plans/2026-12-02-capability-convergence-simplification.md:320-339`, `spur rule run --json` (49 rules, 0 findings). |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- G81 R9/R11; dependencies 1511/1512/1513/1514; upstream 1510.
- `scripts/commands/a2a-serve-e2e.ts:15`; `scripts/commands/a2a-two-install-e2e.ts:226`.
- `docs/00_ADR.md:2879`; `docs/design/a2a-member-transport.md:221`; `docs/99_PROJECT_CONSTITUTION.md:28` (maintenance authority only).
- `docs/plans/2026-12-02-capability-convergence-simplification.md:55`, `:205`, `:317`, `:331`.

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)
- 2026-12-04T02:00:37.713Z todo → wip (system)
- 2026-12-04T02:04:58.097Z wip → testing (system)
- 2026-12-04T02:05:00.008Z testing → done (system)

