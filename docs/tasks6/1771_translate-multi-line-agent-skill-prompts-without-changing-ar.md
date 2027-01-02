---
schema_version: 1
name: Translate multi-line agent skill prompts without changing argument bodies
status: done
template: issue
created_at: 2027-01-02T09:41:53.329Z
updated_at: "2027-01-02T17:51:38.407Z"

done_forced: "false"
done_reason: unforced close
feature_id: B1
---

## 1771. Translate multi-line agent skill prompts without changing argument bodies

### Background

Knowledge Kit 0608 sends a skill token and a multi-line brief to `spur agent run`. The token can reach Pi untranslated, making execution depend on a prompt being understood as prose.

### Requirements

- [x] R1. Translate recognized leading plugin command tokens through the runner for every dispatch with multiline arguments while preserving argument bodies.
- [x] R2. Preserve existing handling of single-line commands, ordinary prose and trace redaction.

### Acceptance Criteria

- [x] AC1 — A Pi or Codex command with a multi-line brief uses the correct dialect and preserves internal line breaks and indentation. (req: R1)
- [x] AC2 — Single-line commands keep their existing dispatch contract, free text with a later skill token is unchanged and traces remain redacted. (req: R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Spur owns prompt preparation. The installed ts-ai-runner owns command grammar and agent dialects. Apply the SDK to the leading command token alone on a multi-line prompt and preserve the suffix with the SDK’s argument delimiter normalization.

### Plan

1. [x] Reproduce the missed translation with a fixture runner.
2. [x] Isolate the command token and delegate dialect choice to the SDK.
3. [x] Verify dispatch payloads, trace safety and the full gate.

### Root Cause

ts-ai-runner@0.9.14 src/slash-command.ts:8 anchors the command and arguments with a single-line dot matcher. packages/app/src/services/agent-run-executor.ts:850 passed the entire prompt. Its warm path also sent the untranslated original to dispatchTurn.

### Solution

packages/app/src/services/agent-run-executor.ts:850,985 delegates only the command token to the existing SDK on each attempt, preserves the argument body and shares the result across warm and cold dispatch. packages/app/tests/services/agent-service.test.ts:1173,1191 covers both paths. docs/design/cli-contracts.md:498 documents delimiter behavior. No node_modules or installed bundle edits.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/agent-run-executor.ts:850, packages/app/src/services/agent-run-executor.ts:985, packages/app/tests/services/agent-service.test.ts:1173, packages/app/tests/services/agent-service.test.ts:1191 |
| R2 | MET | packages/app/src/services/agent-run-executor.ts:935, packages/app/tests/services/agent-service.test.ts:1208, packages/app/tests/services/agent-service.test.ts:1919 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Before the fix the Pi fixture got /kk:draft instead of /skill:kk-draft. A second failing fixture showed the warm path still received the raw prompt after cold translation. The focused agent-service and agent-run-executor suites passed 252 tests and 959 assertions, including Pi and Codex with CRLF, blank lines, Unicode line separators, plain text, redacted traces and warm-to-cold fallback.

Full task gate passed 16,394 tests across 1,172 files with 82,407 assertions and both post-check rules on c96864a8a36815ad522daf1cd95def538e6b8cba. Executor coverage was 92.68% functions and 93.19% lines. The host approved local completion under the autonomous repair request. The installed release remains unchanged.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2027-01-02T09:51:23.062Z todo → wip (system)
- 2027-01-02T09:57:00.233Z wip → testing (system)
- 2027-01-02T09:57:02.056Z testing → done (system)
