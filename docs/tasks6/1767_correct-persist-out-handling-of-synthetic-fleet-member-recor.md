---
schema_version: 1
name: Correct persist-out handling of synthetic Fleet member records
status: done
template: issue
created_at: 2027-01-02T01:52:26.793Z
updated_at: "2027-01-02T15:56:28.053Z"

priority: P1
done_forced: "false"
done_reason: unforced close
feature_id: E71
---

## 1767. Correct persist-out handling of synthetic Fleet member records

### Background

The Knowledge Kit 0603 canary used `spur workflow persist-out` after a successful Fleet run. The operation persisted the real rows but returned `record-missing:<file>.state.json` for two synthetic Fleet member runs (`e0b14a75-5f54-48cc-8489-98a2475cc2d6` and `4141889d-1734-49e4-8183-74adc97e41cb`). That message is misleading: `WorkflowMemberRunner` creates `spur-member-<runId>` workflows without the CLI two-file `WorkflowRunLogSink`, so a member row can intentionally have no `.md`/`.state.json` pair.

`worktree-persist.ts` already recognizes `spur-member-*` rows as record-exempt during preflight, and correctly fails closed for missing records on ordinary CLI/task-pipeline rows. The later copy/report pass nevertheless emits `record-missing` for every absent member file. The fix must make optional member artifacts explicit without weakening the true-record guarantee or overwriting bytes already present in the invoking tree.

### Requirements

- [x] R1. Classify synthetic `spur-member-*` rows and their absent CLI record pair as intentional optional artifacts, and report that state separately or with an explicit non-loss reason instead of `record-missing`.
- [x] R2. Keep the existing fail-closed behavior for ordinary CLI/task-pipeline rows: a missing required `.md` or `.state.json` aborts before target DB writes.
- [x] R3. Preserve invoking-tree record bytes: byte-identical records remain idempotent, divergent records remain untouched and are reported as conflicts, and absent required records are never fabricated.
- [x] R4. Handle a mixed persist-out containing synthetic members, bookkeeping rows, and ordinary CLI rows deterministically, with the persisted-row count and optional/conflict outcomes distinguishable to callers.
- [x] R5. Update focused tests and the public result/documentation contract so future changes cannot reintroduce the misleading classification.

### Acceptance Criteria

- [x] AC1 — A `spur-member-*` row with no CLI two-file record persists successfully and is reported as an intentional optional-artifact outcome, not `record-missing:<file>` (req: R1, R4).
- [x] AC2 — A normal CLI/task-pipeline row missing either required record still fails before target DB writes, while a normal row with both records persists unchanged (req: R2).
- [x] AC3 — An invoking-tree record with identical bytes is not rewritten and one with divergent bytes remains byte-for-byte unchanged and is reported as a conflict (req: R3).
- [x] AC4 — Focused regression tests cover a mixed member/bookkeeping/CLI batch and assert the result schema, row count, optional-artifact classification, and true-loss protection (req: R1–R5).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Keep `recordExempt` as a source-of-truth classification for synthetic member and bookkeeping rows, but carry that classification into the record-copy/report pass instead of deriving a missing-file warning solely from an absent byte cache entry. Prefer a typed optional-artifact result (or an equally explicit reason) that callers can distinguish from `record-missing` and `record-conflict`. Do not relax the pre-read fail-closed branch for ordinary CLI/task-pipeline rows. Retain the existing byte comparison, conflict skip, and `wx`/no-overwrite behavior for invoking-tree records.

### Plan

- [ ] Reproduce the two 0603 canary member outcomes and inspect the `persist-out` JSON returned for their rows.
- [ ] Trace the member classification from `packages/app/src/services/worktree-persist.ts` into the record-copy/report pass and confirm the mismatch with `WorkflowMemberRunner`.
- [ ] Define the smallest compatible result distinction for intentional optional artifacts versus missing required records.
- [ ] Implement the classification handoff without changing ordinary CLI fail-closed preflight or existing-record conflict behavior.
- [ ] Add focused regression coverage for member-only, bookkeeping-only, ordinary CLI missing/complete, divergent target, idempotent target, and mixed batches.
- [ ] Run the focused persistence tests and the repository gate, recording durable evidence in the task.

### Root Cause

`packages/app/src/services/worktree-persist.ts:395-413` marks `spur-member-*` rows as `recordExempt`, allowing absent record files while retaining fail-closed behavior for ordinary rows. However, `recordIds` still includes persisted member rows at lines 420-447, and the copy loop pushes `record-missing:<file>` whenever a cached byte is absent at lines 449-453. The source classification is therefore lost before reporting. `packages/app/src/services/workflow-member-runner.ts:184-201` constructs the synthetic member workflow and runs `agent.run` without the CLI two-file record sink, so the absence is expected for that row type. The current report conflates this intentional optional artifact with evidence loss.

### Solution

Match the generated workflow name against the exact row ID. Pre-read and copy all present member evidence with normal conflict checks. Collect absent optional filenames once and return them in optionalMemberRecords, separate from true skips. Keep missing CLI records fatal and lifecycle bookkeeping skips visible.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/worktree-persist.ts:399 |
| R2 | MET | packages/app/src/services/worktree-persist.ts:407 |
| R3 | MET | packages/app/src/services/worktree-persist.ts:455 |
| R4 | MET | packages/app/src/services/worktree-persist.ts:492 |
| R5 | MET | docs/design/run-record-contract.md:23 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Independent review found no P1/P2 blockers. AC1 and AC4 passed the synthetic mixed batch and retained 0603 replay. AC2 and AC3 are covered by the missing-record, replay and conflict tests. Resolved the P3 API documentation finding by distinguishing optionalMemberRecords from skipped in the result type.

### References

- Knowledge Kit 0603 canary Fleet run: `34b05be7-1d3e-4083-a090-6a026896d918`; member IDs: `e0b14a75-5f54-48cc-8489-98a2475cc2d6`, `4141889d-1734-49e4-8183-74adc97e41cb`.
- Preflight classification and copy/report mismatch: `packages/app/src/services/worktree-persist.ts:381-463`.
- Synthetic member workflow construction: `packages/app/src/services/workflow-member-runner.ts:184-201`.
- Existing regression coverage: `packages/app/tests/services/persist-worktree-runs.test.ts:323-343`.

### History

- 2027-01-02T02:00:47.426Z backlog → todo (system)
- 2027-01-02T02:00:48.332Z todo → wip (system)
- 2027-01-02T02:00:49.367Z wip → testing (system)
- 2027-01-02T02:14:10.329Z testing → done (system)
