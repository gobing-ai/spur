---
schema_version: 1
name: Add reusable Improvement Review skill and command contract
status: done
template: feature-impl
created_at: 2026-12-08T05:06:21.660Z
updated_at: "2026-12-08T05:16:17.574Z"
feature_id: I627
priority: P1

ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1556. Add reusable Improvement Review skill and command contract

### Background

Create the generic evidence-review coordinator contract used by daily history reports and future evidence producers. Reuse history-anatomy, spur-doctor, proposal-ingest, SIM and CLI-gated task surfaces; leave those producers report-only. Require explicit per-action approval bound to finding, evidence, source revision and target hash. Distinguish bounded low-impact documentation/skill edits from consequential work, route complex work to one non-empty meta task, and preserve rejects/stale inputs. Rubric: E3 D2 L2 C2 R2 = 11 -> decompose.

### Requirements

- [x] R1. Define the Improvement Review input, finding/action identity, disposition, receipt, and no-action contracts for arbitrary evidence artifacts with the daily history-anatomy report as the first adapter.
- [x] R2. Require explicit operator approval per action; task-pipeline profile=auto, DecisionMaker state, report publication, or workflow completion cannot supply approval.
- [x] R3. Define direct-fix eligibility for bounded low-impact edits, including pure documentation/skill Markdown and simple code corrections such as displayed-text or typo cleanup; consequential Markdown, code, workflow, policy, security, schema and runtime changes are task-routed.
- [x] R4. Define one umbrella meta-task route for accepted complex work, active-task linking/deduplication, and no blank task when no accepted complex work remains.
- [x] R5. Provide reusable skill and slash-command instructions that consume supplied report paths and never reinterpret raw history or mutate sources automatically.

### Acceptance Criteria

- [x] AC1 — The skill contract turns a validated supplied report into a review receipt without raw-history interpretation or source mutation (req: R1)
- [x] AC2 — The contract records a no-action receipt and forbids task creation when no actionable findings remain (req: R4)
- [x] AC3 — The contract exposes absent or malformed proposal input as an ingestion gap rather than an empty finding set (req: R1)
- [x] AC4 — The contract requires explicit approval bound to the persisted review identity tuple (req: R2)
- [x] AC5 — The contract preserves an approval but refuses it when source revision or target hash is stale (req: R2)
- [x] AC6 — The contract permits only bounded low-impact documentation/skill or simple displayed-text/typo edits for direct routing (req: R3)
- [x] AC7 — The contract routes accepted complex work to one CLI-gated meta task and never creates a blank task (req: R4)
- [x] AC8 — The contract links an existing active task before creating a duplicate handoff (req: R4)

### Q&A

#### Q&A entry — 2026-12-08T06:00:00.000Z

- Decision: Keep 1556 limited to the reusable skill/command contract and executable contract scenarios.
- Rationale: Runtime receipt persistence, scheduler behavior, task serialization, and source/target
  revalidation are owned by dependent task 1557; duplicating those scenarios here made the task
  appear ready while its implementation was not present.
- Evidence boundary: 1556 tests the contract text and adapter invariants; 1557 must provide the
  runtime E2E evidence before the feature is considered complete.

### Design

Use a thin coordinator skill plus slash-command adapter. Keep deterministic writes through existing spur task, proposal-ingest, capability lifecycle and workflow surfaces. Do not add a public Spur noun or new database table in this task.

### Plan

- [x] Inspect existing history-anatomy, spur-doctor, issue-finding and measured-improvement contracts and record reuse points.
- [x] Add plugins/sp/skills/improvement-review/SKILL.md.
- [x] Add plugins/sp/commands/dev-improvement-review.md.
- [x] Add focused contract fixtures for no-action, malformed sidecar, stale approval, direct-fix eligibility and one-task routing.
- [x] Run plugin structural checks and task verification.

### Solution

Change-map (auto-generated — implement step did not record a Solution).
Each entry cites the first changed line per file (`file:line`).

| Change (`file:line`) |
|----------------------|
| `docs/features/INDEX.md:217` |
| `plugins/sp/README.md:110` |
| `plugins/sp/README.md:194` |
| `plugins/sp/README.md:268` |
| `plugins/sp/README.md:362` |
| `plugins/sp/README.md:407` |
| `docs/features/I627_improvement-review-evidence-triage-and-approval-routing.md:1` |
| `docs/tasks5/1557_run-improvement-review-durably-and-connect-the-daily-schedul.md:1` |
| `plugins/sp/commands/dev-improvement-review.md:1` |
| `plugins/sp/skills/improvement-review/SKILL.md:1` |
| `plugins/sp/tests/improvement-review-contract.test.ts:1` |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `plugins/sp/tests/improvement-review-contract.test.ts:9-13`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| R2 | MET | `plugins/sp/tests/improvement-review-contract.test.ts:15-21`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| R3 | MET | `plugins/sp/tests/improvement-review-contract.test.ts:23-28`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| R4 | MET | `plugins/sp/tests/improvement-review-contract.test.ts:30-35`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| R5 | MET | `plugins/sp/tests/improvement-review-contract.test.ts:37-43`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:9-13`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC2 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:30-35`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC3 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:9-13`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC4 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:15-21`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC5 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:15-21`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC6 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:23-28`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC7 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:30-35`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
| AC8 | MET | test | `plugins/sp/tests/improvement-review-contract.test.ts:30-35`; `bun test plugins/sp/tests/improvement-review-contract.test.ts` |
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

- 2026-12-08T05:08:46.050Z todo → wip (system)
- 2026-12-08T05:16:04.529Z wip → testing (system)
- 2026-12-08T05:16:07.025Z testing → done (system)

