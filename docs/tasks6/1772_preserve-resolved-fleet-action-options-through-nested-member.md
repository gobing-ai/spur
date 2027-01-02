---
schema_version: 1
name: Preserve resolved Fleet action options through nested member workflow validation
status: done
template: issue
created_at: 2027-01-02T09:57:09.549Z
updated_at: "2027-01-02T17:34:30.505Z"

done_forced: "false"
done_reason: unforced close
feature_id: D65
---

## 1772. Preserve resolved Fleet action options through nested member workflow validation

### Background

In Knowledge Kit 0608, parent c2ac5157-4dba-4c4a-a935-5c0304d83555 reported a missing work-item result after 481 ms of remediation. Three child starts failed before recording any agent action. The default command in config/workflows/task-pipeline.yaml:158 is supplied to the fixer through the input at line 817. Data that looks like a shell or workflow expression must survive this handoff verbatim.

### Requirements

- [x] R1. When an outer workflow supplies a resolved value containing literal template-shaped text, the member must deliver that text unchanged without reinterpreting shell defaults, variable references or environment expressions.
- [x] R2. The member workflow must still render its own native references and preserve remediation result evidence and continuation behavior after reload.

### Acceptance Criteria

- [x] AC1 — With a synthetic remediation carrying the pipeline’s default shell expression and literal workflow tokens, a controlled agent receives the original text once. The nested engine records a successful result. (req: R1)
- [x] AC2 — A paused child reopened by a fresh service still renders its own question, preserves the original text on resume and reaches done. (req: R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

The member receives already resolved action options. Preserve literal template delimiters at this one serialization boundary. Bind only a fixed scalar owned by the member. Keep normal engine validation enabled and avoid a new payload copy in run variables, relaxations of the environment allowlist or a template engine fork.

### Plan

1. [x] Confirm the failing member definitions with read-only validation and reproduce on a synthetic repair in a temporary workdir.
2. [x] Protect resolved option text on entry to the member engine. Retain normal template validation for engine-owned options.
3. [x] Verify the forwarded bytes, result evidence and restart handling without invoking a provider.

### Root Cause

The nested action at packages/app/src/services/workflow-member-runner.ts:188 previously copied already resolved parent options back into an engine template. config/workflows/task-pipeline.yaml:158,817 exposed this with the literal shell expansion `${spurBin:-spur}`. ts-dual-workflow-engine/src/variables.ts:53,72 treats it as an unknown builtin before invocation. The engine exception left no work-item result at packages/app/src/workflow/actions/agent-run.ts:844.

### Solution

packages/app/src/services/workflow-member-runner.ts:70,130,188,202 preserves literal openers in resolved options with a fixed child dollar binding and shares definition vars at start. The child engine still renders its own templates normally. packages/app/tests/services/workflow-engine-continuation-production.test.ts:104,171 verifies a complete remediation round trip and resumed child after service recreation.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/workflow-member-runner.ts:70, packages/app/tests/services/workflow-engine-continuation-production.test.ts:104, packages/app/tests/services/workflow-engine-continuation-production.test.ts:150 |
| R2 | MET | packages/app/src/services/workflow-member-runner.ts:135, packages/app/src/services/workflow-member-runner.ts:202, packages/app/tests/services/workflow-engine-continuation-production.test.ts:225 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Read-only inspection of the stopped 0608 worktree showed three child runs (7226e5f2, 515ba55c and 102b1d2e) with no agent action rows. SDK validation accepted the saved implement and review definitions and rejected each remediation definition. In isolation the production nested engine threw `Workflow builtin "spurBin:-spur" is not defined`. A restart case also showed that a literal `${vars.wbs}` became `1772`. After the fix 55 tests and 213 assertions passed across the continuation, member-runner and agent-loop suites. The new case writes and reads an attempt-specific Fleet result, validates the saved workflow definition and verifies the answer and nested file evidence on temporary storage and SQLite. No live dispatch.

Full task gate passed 16,395 tests across 1,172 files with 82,415 assertions and both post-check rules on 0f430706e83399086fa6b6002aaccc8ea7b92d47. WorkflowMemberRunner coverage was 100% functions and 93.47% lines. The host approved local completion under the autonomous repair request. No live retry, host setting change, global reinstall or release was performed.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2027-01-02T09:59:23.033Z todo → wip (system)
- 2027-01-02T10:05:48.403Z wip → testing (system)
- 2027-01-02T10:05:50.464Z testing → done (system)
