---
schema_version: 1
name: Enforce wip spec gate, verdict-to-spec cross-check, and verdict write guard
status: done
template: feature-impl
created_at: 2026-12-11T01:40:06.297Z
updated_at: "2026-12-11T01:46:20.752Z"
feature_id: H54

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1567. Enforce wip spec gate, verdict-to-spec cross-check, and verdict write guard

### Background

Captured from the creation title: "Enforce wip spec gate, verdict-to-spec cross-check, and verdict write guard".

### Requirements

- [x] R1. Gate `todo → wip` with target-aware `spur task check $wbs --as wip` in `config/workflows/task-lifecycle.yaml` and `packages/app/src/services/task-transition.ts`.
- [x] R2. Update `config/tasks/section-matrix.yaml` so `standard` and `feature-impl` require `Requirements`, `Acceptance Criteria`, `Design`, and `Plan` at `todo`/`wip` with `gate: true` on `wip` and `testing`, and extend `TaskCheckService.runL3` (`packages/app/src/services/task-check.ts`) to emit an L3 error when required `Design` or `Plan` is placeholder-only.
- [x] R3. Extend `packages/app/src/services/done-transition-guard.ts` and `packages/app/src/services/task-transition.ts` to cross-check unforced `done` transitions against the task's `Requirements` and `Acceptance Criteria` sections (deny when placeholder-only or when declared `R<n>` items are not `MET` in the verdict artifact; `--force-done --reason` override still works).
- [x] R4. Add `isVerdictArtifactPath` in `plugins/sp/lib/task-file-policy.ts` and enforce it in `plugins/sp/scripts/hooks/task-write-guard.ts` to deny direct agent `Write`/`Edit` to `.spur/run/*-verdict.json` and `.spur/memory/evidence/*-verdict.json`.
- [x] R5. Add regression tests covering R1–R4, bundle config (`bun run bundle:config`), pass lint/typecheck/tests/plugin-smoke, and sync installed plugin targets via `superskill install sp`.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Empty spec sections block transition into wip (req: R1, R2)
  Given a standard or feature-impl task whose Requirements, Acceptance Criteria, Design, or Plan section is placeholder-only
  When an agent transitions the task from todo to wip
  Then the lifecycle guard and transitionTaskGuarded deny the transition with actionable L2/L3 findings

Scenario: AC2 — Unforced done transition denies empty spec sections or uncovered requirements (req: R3)
  Given a task in testing with placeholder-only Requirements or Acceptance Criteria or with declared R-items absent from the verdict artifact
  When an agent attempts an unforced transition to done
  Then done-transition-guard denies the transition while explicit --force-done --reason still overrides with audit fields

Scenario: AC3 — PreToolUse hook blocks direct agent writes to verdict artifacts (req: R4, R5)
  Given an agent invoking Write or Edit targeting .spur/run/<wbs>-verdict.json or .spur/memory/evidence/<wbs>-verdict.json
  When task-write-guard evaluates the tool call
  Then it denies the write and directs the agent to spur task verdict or /sp:dev-verify
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Enforce task-spec completeness at three independent choke points so skipping `task-pipeline.yaml` fails closed:

1. **Kickoff gate (`todo → wip`):** `config/workflows/task-lifecycle.yaml` guards `todo → wip` with `$spurBin task check $wbs --as wip`, and `packages/app/src/services/task-transition.ts` runs `runTransitionCheckGate` on `wip | testing | done` (keeping `backlog → todo` open for triage/fixture creation while blocking implementation kickoff on empty specs). `config/tasks/section-matrix.yaml` adds `Requirements` to `required` on `standard`/`feature-impl` at `todo`/`wip` and sets `gate: true` on `wip` and `testing`. `TaskCheckService.runL3` checks `isPlaceholderBody` on required `Design` and `Plan` in addition to `Requirements` and `Acceptance Criteria`.
2. **Close gate (`* → done`):** `transitionTaskGuarded` passes parsed task spec metadata (whether `Requirements`/`Acceptance Criteria` sections exist and are placeholder-only, plus declared `R<n>` IDs) into `evaluateDoneTransition` (`done-transition-guard.ts`). Unforced `done` denies if a present `Requirements` or `Acceptance Criteria` section is placeholder-only or if any declared `R<n>` is missing/non-`MET` in `artifact.requirements`. Minimal unit-test fixtures that omit those headings entirely stay backward-compatible, and `--force-done --reason` retains its audited override.
3. **Tool-boundary hook:** `plugins/sp/lib/task-file-policy.ts` exports `isVerdictArtifactPath(filePath)` (pure regex, zero subprocess cost), and `plugins/sp/scripts/hooks/task-write-guard.ts` denies raw `Write`/`Edit` on `.spur/run/*-verdict.json` and `.spur/memory/evidence/*-verdict.json` before `couldBeTaskFile`.

### Plan

1. [ ] Update `config/workflows/task-lifecycle.yaml`, `config/tasks/section-matrix.yaml`, `packages/app/src/services/task-check.ts`, and `packages/app/src/services/task-transition.ts` for R1/R2.
2. [ ] Update `packages/app/src/services/done-transition-guard.ts` and `packages/app/src/services/task-transition.ts` for R3 (verdict-to-spec cross-check).
3. [ ] Update `plugins/sp/lib/task-file-policy.ts` and `plugins/sp/scripts/hooks/task-write-guard.ts` for R4 (verdict artifact write guard).
4. [ ] Add regression tests in `packages/app/tests/services/` and `plugins/sp/tests/hooks/`, run `bun run bundle:config`, lint, typecheck, targeted suites, and `bun run plugin-smoke`.
5. [ ] Sync plugin via `superskill install sp`, record verification on `1567` via `spur task verdict` + `spur task record`, and commit.

### Solution

Change-map (auto-generated — implement step did not record a Solution).
Each entry cites the first changed line per file (`file:line`).

| Change (`file:line`) |
|----------------------|
| `apps/cli/src/commands/task/update.ts:304` |
| `apps/cli/tests/commands/task/check.test.ts:457` |
| `apps/cli/tests/commands/task/create.test.ts:460` |
| `apps/cli/tests/commands/task/create.test.ts:510` |
| `apps/cli/tests/commands/task/sections.test.ts:147` |
| `config/tasks/section-matrix.yaml:27` |
| `config/tasks/section-matrix.yaml:30` |
| `config/tasks/section-matrix.yaml:36` |
| `config/tasks/section-matrix.yaml:58` |
| `config/tasks/section-matrix.yaml:61` |
| `config/tasks/section-matrix.yaml:67` |
| `docs/features/INDEX.md:153` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:12` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:24` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:30` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:60` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:64` |
| `docs/tasks5/1566_repurpose-sp-dev-gtd-as-gtd-sweep-and-closeout-controller-wi.md:7` |
| `packages/app/src/services/done-transition-guard.ts:137` |
| `packages/app/src/services/done-transition-guard.ts:33` |
| `packages/app/src/services/done-transition-guard.ts:434` |
| `packages/app/src/services/done-transition-guard.ts:74` |
| `packages/app/src/services/task-check.ts:354` |
| `packages/app/src/services/task-transition.ts:226` |
| `packages/app/src/services/task-transition.ts:243` |
| `packages/app/src/services/task-transition.ts:265` |
| `packages/app/src/services/task-transition.ts:36` |
| `packages/app/tests/services/task-transition.test.ts:373` |
| `plugins/sp/lib/task-file-policy.ts:23` |
| `plugins/sp/lib/task-file-policy.ts:35` |
| `plugins/sp/scripts/hooks/task-write-guard.ts:31` |
| `plugins/sp/scripts/hooks/task-write-guard.ts:91` |
| `plugins/sp/tests/hooks/task-file-policy.test.ts:11` |
| `plugins/sp/tests/hooks/task-file-policy.test.ts:14` |
| `plugins/sp/tests/hooks/task-file-policy.test.ts:78` |
| `docs/features/H54_enforce-task-pipeline-spec-gates-verdict-cross-checks-and-verdict-write-guards.md:1` |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/commands/task/update.ts:304-312` and `packages/app/src/services/task-transition.ts:220-223` gate `todo → wip` with in-process `TaskCheckService --as wip`; verified by `packages/app/tests/services/task-transition.test.ts` (326 pass / 0 fail) |
| R2 | MET | `config/tasks/section-matrix.yaml:26-69` requires `Requirements` on `standard`/`feature-impl` at `todo`/`wip` with `gate: true` on `wip`/`testing`; `packages/app/src/services/task-check.ts:354-364` emits `L3.required-section-placeholder` on placeholder `Design`/`Plan`; verified by `apps/cli/tests/commands/task/` (239 pass / 0 fail) |
| R3 | MET | `packages/app/src/services/done-transition-guard.ts:440-476` and `packages/app/src/services/task-transition.ts:242-267` deny unforced `done` on placeholder `Requirements`/`Acceptance Criteria` or uncovered `R<n>` items while preserving `--force-done`; verified by `packages/app/tests/services/task-transition.test.ts` |
| R4 | MET | `plugins/sp/lib/task-file-policy.ts:23-39` (`isVerdictArtifactPath`) and `plugins/sp/scripts/hooks/task-write-guard.ts:91-99` deny direct Write/Edit to `.spur/run/*-verdict.json` and `.spur/memory/evidence/*-verdict.json`; verified by `plugins/sp/tests/hooks/task-file-policy.test.ts` (7 pass / 0 fail) |
| R5 | MET | `bun run bundle:config`, `bun run lint`, `bun run test-pre-check` (49 rules), `bun run plugin-smoke`, and `superskill install sp` (9 targets) all PASS |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Empty spec sections block transition into wip | MET | test | `packages/app/tests/services/task-transition.test.ts` (`runs the supplied check gate on todo → wip and denies unrefined tasks`) + `apps/cli/tests/commands/task/` (239 pass) |
| AC2 — Unforced done transition denies empty spec sections or uncovered requirements | MET | test | `packages/app/tests/services/task-transition.test.ts` (`denies unforced done when Requirements or Acceptance Criteria section is placeholder-only`, `denies unforced done when declared R-items are missing`, `forced done still overrides`) |
| AC3 — PreToolUse hook blocks direct agent writes to verdict artifacts | MET | test | `plugins/sp/tests/hooks/task-file-policy.test.ts` (`isVerdictArtifactPath` + subprocess `task-write-guard.ts` deny assertion) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-11T01:41:17.550Z backlog → todo (system)
- 2026-12-11T01:41:22.880Z todo → wip (system)
- 2026-12-11T01:46:19.698Z wip → testing (system)
- 2026-12-11T01:46:20.559Z testing → done (system)

