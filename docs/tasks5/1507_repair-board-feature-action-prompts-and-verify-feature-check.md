---
schema_version: 1
name: Repair Board feature action prompts and verify feature-check corpus parity
status: done
template: feature-impl
created_at: 2026-12-01T22:24:01.063Z
updated_at: "2026-12-01T22:31:16.792Z"
feature_id: F8

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1507. Repair Board feature action prompts and verify feature-check corpus parity

### Background

Captured from the creation title: "Repair Board feature action prompts and verify feature-check corpus parity".

### Requirements

- [x] R1. FeatureService enqueues current installed slash-command prompts for Brainstorm and Plan; Brainstorm discusses the selected existing feature without --feature or --task creation exits, and Plan attaches to the selected feature using --feature with a meaningful description. Preserve channel, skipDeps, queue shape and missing/unsupported action errors.
- [x] R2. Reproduce the HTTP feature-check active-folder difference against the CLI/MCP configured-folder contract; if confirmed, make the Board check read all registered task folders using the existing checker options while preserving existing endpoint response and errors.
- [x] R3. Add regression evidence before production edits, update affected fixtures and the owning feature-action/check design, and run the task pipeline quality gate and verification.

### Acceptance Criteria

```gherkin
Feature: Board feature action and check parity
  Scenario: AC1 — Brainstorm stays on the selected feature (req: R1)
    Given an existing feature and a selected agent channel
    When Brainstorm is enqueued
    Then the prompt invokes /sp:dev-brainstorm with the selected feature as its topic
    And it contains neither a --feature nor a --task artifact-creation exit
    And the channel, skipDeps and queue result are preserved
  Scenario: AC2 — Plan attaches to the selected feature (req: R1)
    Given an existing feature
    When Plan is enqueued
    Then the prompt invokes /sp:dev-plan with a description and --feature pointing at that feature
    And unsupported actions and missing features still reject without enqueueing
  Scenario: AC3 — HTTP checks retain archived task links (req: R2)
    Given a feature with its only linked task in a registered archive folder
    When its check endpoint is requested
    Then the real checker finds that task instead of reporting orphan scenarios
    And an incomplete archived task remains visible in verifying-readiness findings
  Scenario: AC4 — Repair evidence and contracts are synchronized (req: R3)
    Given the authorized repair
    When focused regressions, the pipeline gate and review run
    Then their real outcomes are recorded and the owning design describes the current behavior
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-01T22:25:43.727Z

The operator's 2026-12-01 'okay, go ahead' accepts the recommended clarification: Brainstorm concerns the selected existing feature and does not create a feature or task. Existing --resolve --auto authorization covers high-confidence repairs. No breaking public surface or workflow/config-policy change is authorized or required.

### Design

Use the existing FEATURE_ACTION_COMMANDS map for the prompt correction. Brainstorm uses a quoted existing-feature topic and --skip-discovery without artifact exits; Plan supplies an existing-feature description and --feature. No new action, public flag, dependency, queue shape or UI control. Pass the existing checker its configured active plus registered task folders (deduplicated/resolved), explicit runDir and severityOverrides; retain the HTTP response and existing 404. Tests first: queue payloads for both actions, missing/unsupported actions, actual HTTP check of completed/incomplete archived tasks. Preserve the earlier audit edits; they are not part of the source implementation delta.

### Plan

- [x] Reproduce obsolete Board action prompts and test archived linked-task feature checks using throwaway corpus fixtures.
- [x] Correct shared action prompts and confirmed HTTP checker wiring; synchronize callers, fixtures and design.
- [x] Run focused tests, pipeline incremental gate, review and record verification evidence. Full feature-wide gate remains deferred by the configured pipeline policy.

Owned source and tests: `packages/app/src/services/feature-service.ts`, `packages/app/tests/services/feature-service.test.ts`, `apps/server/src/modules/feature/handlers.ts`, `apps/server/tests/modules/feature/handlers.test.ts`, `apps/server/tests/serve.test.ts`, `docs/design/feature-action-progress-transparency.md`, `docs/design/planning-record-contracts.md`. Earlier audit documentation and roster repairs in this worktree belong to the same authorized audit and were preserved.

### Solution

| File | Change and reason |
| --- | --- |
| `packages/app/src/services/feature-service.ts:153` | Replace retired spur dev prompts with installed Brainstorm/Plan slash commands; Brainstorm has no artifact-creation exit and Plan targets the selected feature. |
| `apps/server/src/modules/feature/handlers.ts:76` | Resolve/deduplicate all configured task folders and supply the project's run directory and severity policy to the existing feature checker. |
| `packages/app/tests/services/feature-service.test.ts:1636` | Test both queue payloads, selected channel and skipDeps; observed both prompt assertions failing before the production change. |
| `apps/server/tests/modules/feature/handlers.test.ts:13` | Actual HTTP fixture proves done/todo archived tasks are counted; both initially failed as orphan scenarios, then passed. |
| `apps/server/tests/serve.test.ts:1588` | Synchronize queued-command and runner fixture prompts. |
| `docs/design/feature-action-progress-transparency.md:73` | Document existing-feature Brainstorm, attached Plan and registered-folder check semantics. |

Focused verification: app feature-service suite 73 pass/0 fail; server handlers 19 pass/0 fail; server serve suite 74 pass/0 fail. Red/green logs are retained at `.tmp/1507-actions-{red,green}.log` and `.tmp/1507-http-{red,green}.log`. No live external agent was launched. Earlier audit documentation/roster edits were preserved, not reimplemented by this task.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/feature-service.ts:153; packages/app/tests/services/feature-service.test.ts:1636; app feature-service suite: 73 pass, 0 fail; server serve suite: 74 pass, 0 fail |
| R2 | MET | apps/server/src/modules/feature/handlers.ts:85; apps/server/tests/modules/feature/handlers.test.ts:13; HTTP archived done/todo cases both failed as orphan scenarios before the fix, then passed; server handlers suite: 19 pass, 0 fail |
| R3 | MET | docs/design/feature-action-progress-transparency.md:75; test-first red/green probes retained; spur task gate 1507 deferred: lint, rules, affected typechecks and 271 related tests passed; git diff --check passed |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Brainstorm stays on the selected feature | MET | test | packages/app/tests/services/feature-service.test.ts:1636 — exact Brainstorm prompt, channel and skipDeps queue payload |
| AC2 — Plan attaches to the selected feature | MET | test | packages/app/tests/services/feature-service.test.ts:1636 — exact Plan prompt and existing rejection cases; packages/app/src/services/feature-service.ts:1288 validates before enqueue |
| AC3 — HTTP checks retain archived task links | MET | test | apps/server/tests/modules/feature/handlers.test.ts:13 — actual same-origin HTTP requests over real throwaway feature/task files |
| AC4 — Repair evidence and contracts are synchronized | MET | command | spur task gate 1507 deferred completed all incremental checks; docs/design/feature-action-progress-transparency.md:75 documents the corrected behavior |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review report — 1507
Scope: the six files owned by this source repair, plus compatibility with the earlier authorized audit changes. Functional traceability, security, efficiency, correctness, usability and architecture reviewed against the working-tree diff.

| # | Priority | Dimension | Finding | Location | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | P4 (advisory) | all | No open P1–P3 findings. Existing shared action-map and checker seams cover the repair; no public action, queue shape, dependency or UI control was added. Live external model execution was not exercised; the generated prompts and real HTTP behavior are tested. | packages/app/src/services/feature-service.ts:153; apps/server/src/modules/feature/handlers.ts:76 | ACCEPTED |
| 2 | P4 (advisory) | verification | The configured incremental task gate completed its checks successfully and wrote DEFERRED as designed; it does not certify the full feature-wide suite. No full-gate PASS is claimed. | spur task gate 1507 deferred | ACCEPTED |

Security: existing feature lookup and action allow-list still precede enqueueing; channel and skipDeps remain data in the existing queue payload. The check only adds trusted configured folders to a read-only checker, with project-root resolution. HTTP origin checks remain enabled and the regression sends a same-origin request.
Efficiency and architecture: no new service, wrapper or dependency. Folder keys are normalized by createServerContext before the handler reads them, and the Set prevents repeated folder scans. The same FeatureCheckService remains the validation owner.
Correctness and usability: Brainstorm has no --feature/--task creation exit; Plan has a description and an existing-feature attachment. Missing/unsupported actions preserve existing failures. The actual HTTP regression counts completed archived work and reports incomplete archived work.

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | packages/app/src/services/feature-service.ts:153; packages/app/tests/services/feature-service.test.ts:1636; app feature-service suite: 73 pass, 0 fail; server serve suite: 74 pass, 0 fail |
| R2 | MET | apps/server/src/modules/feature/handlers.ts:85; apps/server/tests/modules/feature/handlers.test.ts:13; HTTP archived done/todo cases both failed as orphan scenarios before the fix, then passed; server handlers suite: 19 pass, 0 fail |
| R3 | MET | docs/design/feature-action-progress-transparency.md:75; test-first red/green probes retained; spur task gate 1507 deferred: lint, rules, affected typechecks and 271 related tests passed; git diff --check passed |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Brainstorm stays on the selected feature | MET | test | packages/app/tests/services/feature-service.test.ts:1636 — exact Brainstorm prompt, channel and skipDeps queue payload |
| AC2 — Plan attaches to the selected feature | MET | test+static-ref | packages/app/tests/services/feature-service.test.ts:1636 — exact Plan prompt and existing rejection cases; packages/app/src/services/feature-service.ts:1288 validates before enqueue |
| AC3 — HTTP checks retain archived task links | MET | test | apps/server/tests/modules/feature/handlers.test.ts:13 — actual same-origin HTTP requests over real throwaway feature/task files |
| AC4 — Repair evidence and contracts are synchronized | MET | command+static-ref | spur task gate 1507 deferred completed all incremental checks; docs/design/feature-action-progress-transparency.md:75 documents the corrected behavior |

Verdict: PASS

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-01T22:25:57.327Z backlog → todo (system)
- 2026-12-01T22:28:33.060Z todo → wip (system)
- 2026-12-01T22:31:13.117Z wip → testing (system)
- 2026-12-01T22:31:16.383Z testing → done (system)

