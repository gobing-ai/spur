---
schema_version: 1
name: Run Improvement Review durably and connect the daily schedule
status: done
template: feature-impl
created_at: 2026-12-08T05:06:21.668Z
updated_at: "2026-12-08T07:17:04.818Z"
feature_id: I627
priority: P1

dependencies: ["1556"]
done_forced: "false"
done_reason: unforced close
---

## 1557. Run Improvement Review durably and connect the daily schedule

### Background

After the reusable contract exists, add the coordinator workflow and connect the tracked daily history job under daily-improvement-review. Preserve the literal history import chain so job-exclusion prevents overlap with history-refresh, preserve timeout and single-flight behavior, and never auto-apply or auto-activate RSI. Require explicit approval, idempotent decisions, stale-target rejection, bounded direct-fix routing, and one meta task only when needed. Rubric: E3 D2 L2 C2 R2 = 11 -> decompose.

### Requirements

- [x] R1. Add a durable improvement-review workflow that validates source/report identity, consumes typed proposals when present, records absent or malformed sidecars as ingestion gaps, and emits a review receipt when no action exists.
- [x] R2. Pause or otherwise require explicit per-action operator approval before any direct fix or task write; never infer consent from automatic workflow profiles or DecisionMaker state.
- [x] R3. Preserve review decisions across retries, reject stale source/target hashes, and serialize updates so concurrent runs cannot duplicate direct fixes or umbrella tasks.
- [x] R4. Apply only eligible approved low-impact documentation/skill edits through owner lifecycle and checks; route all other accepted work to one CLI-created meta task or an existing active task.
- [x] R5. Rename tracked history-daily-report to daily-improvement-review while retaining literal history import, timeout, history-refresh exclusion and no duplicate old job.
- [x] R6. Provide E2E evidence for successful report, no-findings no-task, absent/malformed sidecar gap, explicit approval, stale target refusal, and scheduler behavior.

### Acceptance Criteria

- [x] AC1 — Missing or malformed proposal data is visible (req: R1)
- [x] AC2 — Approval is explicit and identity-bound (req: R2)
- [x] AC3 — Stale approved work is refused (req: R3)
- [x] AC4 — Safe approved documentation work may be applied directly (req: R4)
- [x] AC5 — Complex approved work is grouped once (req: R4)
- [x] AC6 — Existing tasks prevent duplicate filing (req: R4)
- [x] AC7 — Daily scheduling preserves history exclusion and single flight (req: R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Compose existing history import and history-anatomy with a coordinator state machine. Keep helpers on existing workflow/app surfaces and use run-scoped receipts plus CLI-gated corpus writes. Retain history import visibly so historyProducerExclusiveKeyFor excludes overlap. Do not revive rsi-loop.

### Plan

- [x] Add config/workflows/improvement-review.yaml with source validation, proposal reconciliation, explicit host approval, disposition persistence and bounded routing.
- [x] Add deterministic helper/action wiring for idempotent receipt/task routing, stale-hash safety and conservative interrupted-application ownership.
- [x] Rename tracked .spur/config.yaml job preserving import chain, timeout and no duplicate, with asynchronous review dispatch.
- [x] Add native integration and real CLI E2E proofs for receipts, task/no-task routing, ingestion gaps, stale approvals, direct check artifacts and scheduler exclusion.
- [x] Run targeted checks and workflow/capability validation; retain repeatable evidence artifacts.
- [x] Complete parent-owned task gate, independent review and pipeline verification.

- [x] Reconcile canonical workflow and capability catalogue fixtures, include existing native effect proofs in the appropriate regular test lane, and verify scoped task integration. Feature-wide verification is owned by the feature lifecycle after task close.

### Solution

- Added `packages/app/src/services/improvement-review.ts` and the `improvement-review` builtin transport for frozen report/action identities, generic named producer input, actual retained report snapshots, explicit decision validation, stale-target rejection, project-wide serialization, immutable application ownership, existing-task links and one non-empty CLI-created meta task.
- Added `config/workflows/improvement-review.yaml`. It enforces the host executor, pauses before operator decisions, dispatches approved bounded direct edits through the owner lifecycle, validates final target/check evidence, and retains uncertain claims rather than automatically repeating writes. No public Spur verb, dependency or legacy RSI mutation cycle was added.
- Renamed tracked project/example job to `daily-improvement-review`, preserving literal history import, the existing report producer, cron and timeout. Only the final review dispatch is asynchronous, so an expected host pause is not a failed scheduler job; dispatch success is distinct from preparation/approval/application success.
- Synchronized the reusable skill/command with private host-stage routing and explicit fingerprint-bearing decision artifacts. Added the stage reference and `docs/design/improvement-review.md` with its `docs/04_DESIGN.md` owner link.
- Added prewritten service failure cases, native filesystem action integration and real CLI workflow E2E proofs. The CLI proof writes `.spur/run/improvement-review-cli-e2e-receipt.json`; its repeat command is `(cd apps/cli && bun test tests/workflow/improvement-review-cli-e2e.heavy.test.ts)`. Targeted runner output is retained at `.spur/run/1557-cli-e2e.log`.
- Interrupted locks/application claims deliberately require explicit reconciliation of native run state, task markers and target/check artifacts. No live gateway was restarted; this worktree does not alter the main tree's active scheduler registrations.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/services/improvement-review.test.ts:54`; `packages/app/tests/workflow/actions/improvement-review.test.ts:70`; `.spur/run/1557-integration-native-coverage.log:1` |
| R2 | MET | `packages/app/src/workflow/actions/improvement-review.ts:42`; `packages/app/tests/workflow/actions/improvement-review.test.ts:115`; `.spur/run/1557-integration-native-coverage.log:1` |
| R3 | MET | `packages/app/tests/services/improvement-review.test.ts:145`; `packages/app/tests/workflow/replay-matrix.test.ts:68`; `.spur/run/1557-integration-replay.log:1` |
| R4 | MET | `packages/app/tests/workflow/actions/improvement-review.test.ts:92`; `packages/app/tests/services/improvement-review-effects.test.ts:8`; `.spur/run/1557-integration-owner-heavy.log:1` |
| R5 | MET | `.spur/config.yaml:38`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:405`; `.spur/run/1557-check-receipt.json:1` |
| R6 | MET | `.spur/run/1557-integration-native-coverage.log:1`; `.spur/run/1557-integration-plugin-fixtures.log:1`; `.spur/run/1557-integration-command-fixtures.log:1`; `.spur/run/1557-light-gate.log:1` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/improvement-review.test.ts:73`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:223`; `.spur/run/1557-check-receipt.json:1` |
| AC2 | MET | test | `packages/app/tests/services/improvement-review.test.ts:100`; `packages/app/tests/workflow/actions/improvement-review.test.ts:115`; `.spur/run/1557-integration-native-coverage.log:1` |
| AC3 | MET | test | `packages/app/tests/services/improvement-review.test.ts:145`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:306`; `.spur/run/1557-light-gate.log:1` |
| AC4 | MET | test | `packages/app/tests/workflow/actions/improvement-review.test.ts:92`; `.spur/run/1557-integration-owner-heavy.log:1`; `.spur/run/1557-integration-native-coverage.log:1` |
| AC5 | MET | test | `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:166`; `.spur/run/1557-light-gate.log:1` |
| AC6 | MET | test | `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:325`; `.spur/run/1557-light-gate.log:1` |
| AC7 | MET | test | `.spur/config.yaml:38`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:405`; `packages/app/tests/workflow/replay-matrix.test.ts:68`; `.spur/run/1557-light-gate.log:1` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

# Independent integration review — task 1557

Reviewer `/root/contract_review`: PASS. No open P1–P3 findings. Core behavior remains independently reviewed; catalogue closure, replay classification, regular native proof placement, explicit Bun 1.4.3 constructor initialization, and complete native transport integration are verified.

Accepted P4: native per-case JSON receipts are not one aggregate inventory; passing named tests and retained logs independently record the complete protocol. Cooperative freshness remains documented; uncertain effects retain claims.

Focused checks: runtime/roles 24/24, replay 4/4, command contracts 63/63; native integration 24/24. Service coverage 98.97% functions / 98.54% lines, runner 100% functions / 99.05% lines. Task gate PASS in `.spur/run/1557-check-receipt.json:1`. Build and Cloudflare checks passed; feature-wide verification follows task close under the feature lifecycle.

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/tests/services/improvement-review.test.ts:54`; `packages/app/tests/workflow/actions/improvement-review.test.ts:70`; `.spur/run/1557-integration-native-coverage.log:1` |
| R2 | MET | `packages/app/src/workflow/actions/improvement-review.ts:42`; `packages/app/tests/workflow/actions/improvement-review.test.ts:115`; `.spur/run/1557-integration-native-coverage.log:1` |
| R3 | MET | `packages/app/tests/services/improvement-review.test.ts:145`; `packages/app/tests/workflow/replay-matrix.test.ts:68`; `.spur/run/1557-integration-replay.log:1` |
| R4 | MET | `packages/app/tests/workflow/actions/improvement-review.test.ts:92`; `packages/app/tests/services/improvement-review-effects.test.ts:8`; `.spur/run/1557-integration-owner-heavy.log:1` |
| R5 | MET | `.spur/config.yaml:38`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:405`; `.spur/run/1557-check-receipt.json:1` |
| R6 | MET | `.spur/run/1557-integration-native-coverage.log:1`; `.spur/run/1557-integration-plugin-fixtures.log:1`; `.spur/run/1557-integration-command-fixtures.log:1`; `.spur/run/1557-light-gate.log:1` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | test | `packages/app/tests/services/improvement-review.test.ts:73`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:223`; `.spur/run/1557-check-receipt.json:1` |
| AC2 | MET | test | `packages/app/tests/services/improvement-review.test.ts:100`; `packages/app/tests/workflow/actions/improvement-review.test.ts:115`; `.spur/run/1557-integration-native-coverage.log:1` |
| AC3 | MET | test | `packages/app/tests/services/improvement-review.test.ts:145`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:306`; `.spur/run/1557-light-gate.log:1` |
| AC4 | MET | test+command | `packages/app/tests/workflow/actions/improvement-review.test.ts:92`; `.spur/run/1557-integration-owner-heavy.log:1`; `.spur/run/1557-integration-native-coverage.log:1` |
| AC5 | MET | test | `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:166`; `.spur/run/1557-light-gate.log:1` |
| AC6 | MET | test | `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:325`; `.spur/run/1557-light-gate.log:1` |
| AC7 | MET | test+static-ref | `.spur/config.yaml:38`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:405`; `packages/app/tests/workflow/replay-matrix.test.ts:68`; `.spur/run/1557-light-gate.log:1` |

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-08T05:49:24.027Z todo → wip (system)
- 2026-12-08T06:40:21.790Z wip → testing (system)
- 2026-12-08T06:40:24.476Z testing → done (system)
- 2026-12-08T06:58:23.186Z done → wip (system)
- 2026-12-08T07:17:01.221Z wip → testing (system)
- 2026-12-08T07:17:04.805Z testing → done (system)

