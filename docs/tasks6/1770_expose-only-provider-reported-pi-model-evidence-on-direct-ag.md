---
schema_version: 1
name: Expose only provider-reported Pi model evidence on direct agent run JSON
status: done
template: issue
created_at: 2027-01-02T09:41:07.265Z
updated_at: "2027-01-02T17:51:36.810Z"

done_forced: "false"
done_reason: unforced close
feature_id: B1
---

## 1770. Expose only provider-reported Pi model evidence on direct agent run JSON

### Background

Knowledge Kit 0608 needs a trustworthy execution identity for model comparison. `spur agent run --json` attributes the selected agent, while a configured model can be a request alias. No operator should have to trust model-authored prose or infer cost from a configured rate.

### Requirements

- [x] R1. On a direct successful Pi JSON-mode run, expose an optional resolved.model only from unambiguous provider response metadata, keeping existing stdout and both JSON envelope forms intact.
- [x] R2. Omit unknown version, fallback and billing fields. Reject alias, prose, malformed, mixed, unfinished, failed, other-agent and member paths as identity evidence.

### Acceptance Criteria

- [x] AC1 — Given one consistent provider-returned responseModel in a settled Pi JSON stream, raw and wrapped agent run JSON preserve stdout byte-for-byte and add resolved.model. (req: R1)
- [x] AC2 — Given no responseModel, conflicting evidence, failed or incomplete streams, non-Pi or text dispatch, the system omits identity and unsupported cost, fallback and version. (req: R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Restrict observation to successful direct Pi dispatch with explicit --mode json and machine output. Only authoritative message_end assistant metadata in a complete, non-aborted stream qualifies. Require matching model responses across all assistant messages. Keep unknowns absent. Never reparse assistant content, aliases or generic stdout as an independent claim. Preserve member output and both envelope encodings.

### Plan

1. [x] Check the installed Pi protocol and runner for trustworthy identity fields.
2. [x] Reproduce missing evidence in controlled dispatch fixtures and verify negative cases.
3. [x] Add a narrow projection, document limitations and run the full task gate.

### Root Cause

packages/app/src/services/agent-service.ts:914 previously projected only agent selection. ts-ai-runner/src/ai-runner.ts:351–357 carries stdout without a typed model field. In the installed Pi 1.12.0 protocol pi-ai/dist/types.d.ts:401–415 distinguishes configured model from optional responseModel. The Anthropic adapter at pi-ai/dist/api/anthropic-messages.js:603–609 reports the latter only when the server returns a different model ID. No independent version, provider fallback reason or billed cost is supplied.

### Solution

packages/app/src/services/agent-service.ts:49,659,914 validates complete direct cold Pi JSONL and projects one agreed responseModel as resolved.model. packages/app/tests/services/agent-service.test.ts:1078 exercises the actual service with injected runner results. docs/design/cli-contracts.md:490 defines supported routes and gaps. Text mode, warm prose and member replies never prove identity.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/agent-service.ts:49, packages/app/src/services/agent-service.ts:659, packages/app/tests/services/agent-service.test.ts:1111 |
| R2 | MET | packages/app/src/services/agent-service.ts:659, packages/app/tests/services/agent-service.test.ts:1117, packages/app/tests/services/agent-service.test.ts:1144 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Before the fix a valid settled Pi stream yielded no attribution. A second fixture caught a warm turn whose authored finalText could masquerade as a valid event stream. Both now pass alongside malformed, missing, conflicting, failed, incomplete and non-Pi cases. The focused agent-service and agent-run-executor suites passed 252 tests and 959 assertions with synthetic dispatch fixtures. No live provider, account, session file or billing data was used.

Full task gate passed 16,394 tests across 1,172 files with 82,408 assertions and both post-check rules on c96864a8a36815ad522daf1cd95def538e6b8cba. AgentService coverage was 100% functions and 99.71% lines. The host approved local completion under the autonomous repair request. The installed release remains unchanged.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2027-01-02T09:44:34.479Z todo → wip (system)
- 2027-01-02T09:51:09.888Z wip → testing (system)
- 2027-01-02T09:51:11.373Z testing → done (system)
