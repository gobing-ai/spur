---
schema_version: 1
name: Implement explicit measured improvement with durable evaluation and portable invocation
status: done
template: feature-impl
created_at: 2026-12-04T05:55:01.645Z
updated_at: "2026-12-04T07:28:13.445Z"
feature_id: I63
priority: P1
tags:
  - measured-improvement
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
---

## 1530. Implement explicit measured improvement with durable evaluation and portable invocation

### Background

Scenario mapping: all I63 scenarios R1–R9 share one experiment contract, builtin and workflow ownership; split tasks would edit the same state machine and receipt schema. User approved code plus prompt/skill scope and explicit activation; user permits direct documentation/skills changes. I626 retired the separate RSI engine, which remains retired.

### Requirements

- [x] R1. Explicitly improve code and prompt artifacts.
- [x] R2. Reject changed contracts and scope escapes.
- [x] R3. Calibrate the evaluator before experimentation.
- [x] R4. Retain only meaningful valid improvements.
- [x] R5. Recover from interrupted and failed attempts.
- [x] R6. Bound attempts and resources honestly.
- [x] R7. Validate finalists with independent evidence.
- [x] R8. Persist replayable evidence using existing harness owners.
- [x] R9. Describe retired RSI behavior accurately.

### Acceptance Criteria

```gherkin
Feature: Explicit measured improvement

  @core
  Scenario: R1 — Explicitly improve code and prompt artifacts
    # covers: I1, I2, I12
    Given a code target and a prompt or skill target with repeatable evaluators
    When the operator explicitly invokes the improvement command using a capable configured executor
    Then both targets use the same measured-improvement protocol without automatic activation, new dependencies or public CLI verbs

  @core
  Scenario: R2 — Reject changed contracts and scope escapes
    # covers: I3
    Given a frozen contract declaring editable paths, evaluator and inputs
    When a candidate changes a protected input, uses an escaping path or modifies an undeclared file
    Then evaluation fails closed and the incumbent remains unchanged

  @core
  Scenario: R3 — Calibrate the evaluator before experimentation
    # covers: I4
    Given a baseline and a deliberately bad negative-control candidate
    When the evaluator cannot distinguish the negative control from acceptable baseline behavior
    Then the run refuses candidate optimization and records the calibration failure

  @core
  Scenario: R4 — Retain only meaningful valid improvements
    # covers: I5
    Given a measured baseline, hard correctness constraints and minimum improvement
    When candidates improve, tie, regress or fail correctness
    Then only a candidate passing correctness and the declared improvement threshold replaces the incumbent

  @core
  Scenario: R5 — Recover from interrupted and failed attempts
    # covers: I6
    Given a confirmed incumbent and an in-flight candidate
    When evaluation crashes or execution is interrupted and resumed
    Then the confirmed incumbent is preserved and unfinished work is recorded without accepting an unverified candidate

  @core
  Scenario: R6 — Bound attempts and resources honestly
    # covers: I7
    Given declared attempt, plateau, evaluation timeout and elapsed limits
    When a limit is exhausted or a monetary cap lacks observable complete cost
    Then further attempts are refused and unknown cost remains null with the enforcement limitation recorded

  @core
  Scenario: R7 — Validate finalists with independent evidence
    # covers: I8
    Given a winner and separately declared final validation cases
    When the run finalizes
    Then the winner and baseline are checked against the same final evaluator and any failure blocks delivery as a validated improvement while absent isolation or independent cases is disclosed

  @core
  Scenario: R8 — Persist replayable evidence using existing harness owners
    # covers: I9, I10
    Given an experiment executed through the existing workflow harness
    When the experiment completes or stops without improvement
    Then receipts identify contract, evaluator, candidate lineage, raw measurements, verdicts, limits and recovery state without restoring the retired RSI engine

  @core
  Scenario: R9 — Describe retired RSI behavior accurately
    # covers: I11
    Given the current evolution cycle action deliberately skips mutation
    When an operator reads the RSI command and plugin guidance
    Then the guidance distinguishes surviving inventory and settlement from the retired cycle and does not promise live mutation
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use docs/design/measured-improvement.md and .spur/run/04895723-cd76-44a1-9fc8-d8b9693bd43a-architecture-notes.md. One application-owned deterministic service and builtin adapter compose existing agent.run/workflow execution. File-set candidate workspaces and atomic incumbent receipts preserve source data. Evaluator argv and strict finite JSON scores support both code and prompts. Keep scope/path validation, calibration, resource admission, negative outcomes, final validation and interruption semantics deterministic. Reject unavailable spending guarantees; document host timing and isolation limits. Alternative skill-only enforcement lacks durable guarantees; restoring RSI duplicates retired code.

### Plan

1. Write the failure matrix and meaningful E2E/regression checks before implementation.
2. Implement the minimal frozen experiment contract, candidate snapshots, evaluation and durable state through application service and internal builtin registration.
3. Add explicit workflow, reusable skill and one thin command via Superskill authoring surfaces; correct stale RSI documentation directly.
4. Prove code and prompt targets plus adversarial paths through the real workflow and persist a repeatable E2E artifact.
5. Run focused checks, the pipeline gate, review and applicable feature verification; synchronize owning design documentation.
6. Record real verification evidence and commit only this task.

### Solution

Implemented explicit measured improvement using the existing workflow engine.

| File | Change |
| --- | --- |
| packages/app/src/workflow/actions/measured-improvement.ts:1 | Frozen file-set experiments, calibration, repeated evaluation, admission/deadline checks, immutable incumbent snapshots, final validation and redacted evidence. |
| packages/app/src/workflow/builtins.ts:35 | Registers internal measured-improvement action using the existing runtime process executor. |
| config/workflows/measured-improvement.yaml:1 | Explicit bundled workflow, host/subprocess edit stages and deterministic transitions. |
| plugins/sp/skills/measured-improvement/SKILL.md:1 | Portable protocol, objective framing, contract, host receipt loop and honest enforcement limits. |
| plugins/sp/commands/dev-improve.md:1 | Thin invocation wrapper. |
| plugins/sp/commands/dev-rsi.md:1 | Accurate read-only retained RSI surface; retired mutation cycle disclosed. |
| packages/app/tests/workflow/measured-improvement-e2e.test.ts:1 | Real engine and argv evaluator proof for code and prompt targets plus adversarial failures. |
| docs/design/measured-improvement.md:1 | Owning contract; architecture and design index synchronized. |

Focused checks: 20 tests passed, 115 assertions; app typecheck passed. Live CLI host proof d342fa83-1cf1-4dd1-88e7-082f5359aef1 retained score 2 over 1, rejected regression and preserved source. Evidence: .spur/run/1530-live-evidence.json and .spur/run/1530-measured-improvement-e2e.json. Independent held-out data access and complete model spend are not enforceable here; receipts disclose this and monetary cap requests fail closed. Full pipeline gate and review follow.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; bundled engine code/prompt fixtures and live CLI host run d342fa83-1cf1-4dd1-88e7-082f5359aef1 |
| R2 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; traversal, contract drift, source and snapshot symlinks, state path and hash guards |
| R3 | MET | packages/app/tests/workflow/actions/measured-improvement.test.ts:97; live bad-grader run 938b8f2e-ed59-49b2-9d52-d06cf0f346dd blocks optimization |
| R4 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; live tie run 993dd371-329b-4eed-998a-3867f757016f rejects minGain zero tie |
| R5 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:207; real AgentRunActionRunner adapter failure/session recovery plus interrupted candidate proof |
| R6 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; live evaluator timeout 12816c11-5d8d-4219-8f87-1b92a5df2d89; unavailable monetary cap refused |
| R7 | MET | packages/app/src/workflow/actions/measured-improvement.ts:1007; live final-regression run b8df7576-a040-4bf6-bb2f-a07a865b0a1e blocks delivery; independence explicitly unproven |
| R8 | MET | packages/app/src/workflow/actions/measured-improvement.ts:659; .spur/run/1530-live-evidence.json and .spur/run/1530-adversarial-evidence.json; repeatable test and proof driver |
| R9 | MET | plugins/sp/commands/dev-rsi.md:12; plugins/sp/tests/skill-structure.test.ts:2672; 105 plugin contract checks PASS |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | test | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; bundled engine code/prompt fixtures and live CLI host run d342fa83-1cf1-4dd1-88e7-082f5359aef1 |
| AC-2 | MET | test | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; traversal, contract drift, source and snapshot symlinks, state path and hash guards |
| AC-3 | MET | test | packages/app/tests/workflow/actions/measured-improvement.test.ts:97; live bad-grader run 938b8f2e-ed59-49b2-9d52-d06cf0f346dd blocks optimization |
| AC-4 | MET | test | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; live tie run 993dd371-329b-4eed-998a-3867f757016f rejects minGain zero tie |
| AC-5 | MET | test | packages/app/tests/workflow/measured-improvement-e2e.test.ts:207; real AgentRunActionRunner adapter failure/session recovery plus interrupted candidate proof |
| AC-6 | MET | test | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; live evaluator timeout 12816c11-5d8d-4219-8f87-1b92a5df2d89; unavailable monetary cap refused |
| AC-7 | MET | test | packages/app/src/workflow/actions/measured-improvement.ts:1007; live final-regression run b8df7576-a040-4bf6-bb2f-a07a865b0a1e blocks delivery; independence explicitly unproven |
| AC-8 | MET | test | packages/app/src/workflow/actions/measured-improvement.ts:659; .spur/run/1530-live-evidence.json and .spur/run/1530-adversarial-evidence.json; repeatable test and proof driver |
| AC-9 | MET | test | plugins/sp/commands/dev-rsi.md:12; plugins/sp/tests/skill-structure.test.ts:2672; 105 plugin contract checks PASS |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Final integration checks: all 13,670 repository tests passed (52,372 assertions), build passed, Cloudflare test passed, plugin install smoke passed, and focused E2E/command/skill/replay/budget checks passed. Four missing export TSDoc comments found by post-check were corrected; the focused TSDoc rule now passes.

Feature-wide closure remains blocked by pre-existing repository checks, reproduced in a clean detached worktree at starting commit c178fe4d4: config/test-lanes.json has three stale/missing entries; CHANGELOG.md has fourteen unresolved confidence anchors; docs/reports/A94-script-ownership.json omits three existing scripts. The clean baseline run has 21 passing and the same three failing tests. Evidence: /tmp/spur-i63-baseline-repo-wide.log and /tmp/spur-i63-repo-wide.log. Heavy tests refuse to start because supervisor-orphans.heavy.test.ts is absent from the baseline heavy-lane manifest; no heavy-suite PASS is claimed. No unrelated inventory or historical changelog repairs were made.

Task pipeline c4087874-4cd8-4caa-a713-deb1bc7b4c79 remains DONE with real requirement/AC PASS; feature I63 is not marked done. Live model quality/cost benchmarks were not run. Snapshot workspaces are not sandboxes; independent holdout access and complete monetary accounting remain unproven and explicitly disclosed.

Final-tree feature verification run `run_10e81cb1-c3c4-475a-ab03-0dd1e539fb26`: all 13,670 repository tests and stages 1–11 PASS, including post-check rules. Stage 12 fails only the three repository-wide baseline issues reproduced at clean commit `c178fe4d46f6905106a38e463de5ab1d964e869c`; stage 13 is not run. The separate heavy command is blocked before tests by the baseline lane-manifest omission. Strict feature completion check correctly refuses PASS; I63 remains open. Durable logs: `.spur/run/1530-baseline-repo-wide.log`, `.spur/run/1530-repo-wide.log`, `.spur/run/1530-heavy-blocked.log`; build and Cloudflare PASS logs: `.spur/run/1530-build.log`, `.spur/run/1530-cf.log`. Feature receipt: `.spur/memory/evidence/run_10e81cb1-c3c4-475a-ab03-0dd1e539fb26-feature-verification.json`.

Landing verification after integrating main `09a4e769361c900bfb9185c68a238ff3f2e5a716` supersedes the earlier baseline blockers: feature run `run_fc1a82e5-177f-414d-b1fc-75500396394d` records PASS for all 13 gates. Main suite: 13,673 pass/0 fail; repository-wide: 64 pass/0 fail; heavy: 119 pass/1 skip/0 fail. Build and Cloudflare test also PASS. Feature I63 advanced through verifying to done via `feature sync`, and strict completion check passed with no findings. No unrelated source changes were needed. The local worktree evidence and a consistent SQLite backup are retained under the main checkout's `.spur/run/1530-merge-evidence/` before cleanup; no live database is overwritten.

### Review

#### Review Report — 1530

Functional traceability, SECUA and architecture review completed by an independent reviewer, followed by targeted closure review of all findings. No open findings remain. Runtime permissions are explicitly outside the file snapshot boundary; no sandbox, hidden-holdout or complete spend guarantee is claimed.

| # | Finding | Dim | Location | P | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | Subprocess cwd, failed dispatch recovery, snapshot-root symlinks, session metadata and frozen dependency findings resolved and verified | Correctness | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115 | P4 | CLOSED |

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; bundled engine code/prompt fixtures and live CLI host run d342fa83-1cf1-4dd1-88e7-082f5359aef1 |
| R2 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; traversal, contract drift, source and snapshot symlinks, state path and hash guards |
| R3 | MET | packages/app/tests/workflow/actions/measured-improvement.test.ts:97; live bad-grader run 938b8f2e-ed59-49b2-9d52-d06cf0f346dd blocks optimization |
| R4 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; live tie run 993dd371-329b-4eed-998a-3867f757016f rejects minGain zero tie |
| R5 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:207; real AgentRunActionRunner adapter failure/session recovery plus interrupted candidate proof |
| R6 | MET | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; live evaluator timeout 12816c11-5d8d-4219-8f87-1b92a5df2d89; unavailable monetary cap refused |
| R7 | MET | packages/app/src/workflow/actions/measured-improvement.ts:1007; live final-regression run b8df7576-a040-4bf6-bb2f-a07a865b0a1e blocks delivery; independence explicitly unproven |
| R8 | MET | packages/app/src/workflow/actions/measured-improvement.ts:659; .spur/run/1530-live-evidence.json and .spur/run/1530-adversarial-evidence.json; repeatable test and proof driver |
| R9 | MET | plugins/sp/commands/dev-rsi.md:12; plugins/sp/tests/skill-structure.test.ts:2672; 105 plugin contract checks PASS |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC-1 | MET | test+command | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; bundled engine code/prompt fixtures and live CLI host run d342fa83-1cf1-4dd1-88e7-082f5359aef1 |
| AC-2 | MET | test+command | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; traversal, contract drift, source and snapshot symlinks, state path and hash guards |
| AC-3 | MET | test+command | packages/app/tests/workflow/actions/measured-improvement.test.ts:97; live bad-grader run 938b8f2e-ed59-49b2-9d52-d06cf0f346dd blocks optimization |
| AC-4 | MET | test+command | packages/app/tests/workflow/measured-improvement-e2e.test.ts:52; live tie run 993dd371-329b-4eed-998a-3867f757016f rejects minGain zero tie |
| AC-5 | MET | test+command | packages/app/tests/workflow/measured-improvement-e2e.test.ts:207; real AgentRunActionRunner adapter failure/session recovery plus interrupted candidate proof |
| AC-6 | MET | test+command | packages/app/tests/workflow/measured-improvement-e2e.test.ts:115; live evaluator timeout 12816c11-5d8d-4219-8f87-1b92a5df2d89; unavailable monetary cap refused |
| AC-7 | MET | test+command | packages/app/src/workflow/actions/measured-improvement.ts:1007; live final-regression run b8df7576-a040-4bf6-bb2f-a07a865b0a1e blocks delivery; independence explicitly unproven |
| AC-8 | MET | test+command | packages/app/src/workflow/actions/measured-improvement.ts:659; .spur/run/1530-live-evidence.json and .spur/run/1530-adversarial-evidence.json; repeatable test and proof driver |
| AC-9 | MET | test+static-ref | plugins/sp/commands/dev-rsi.md:12; plugins/sp/tests/skill-structure.test.ts:2672; 105 plugin contract checks PASS |

Focused verification: 21 app tests, 105 plugin structure tests and 40 flag parity tests passed in the task gate. Fresh residual closure E2E: 3 tests/35 assertions PASS. Workflow CLI tests: 16 tests/69 assertions PASS. Feature-wide verification is a separate gate and is still running; this review certifies the implementation against the requirements, not a completed feature-wide gate.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-04T06:20:55.724Z todo → wip (system)
- 2026-12-04T06:37:25.879Z wip → testing (system)
- 2026-12-04T06:37:28.114Z testing → done (system)

