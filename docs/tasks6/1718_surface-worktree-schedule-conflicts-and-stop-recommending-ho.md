---
schema_version: 1
name: Surface --worktree/--schedule conflicts and stop recommending host-inline pauses for unattended dev-run --all
status: done
template: feature-impl
created_at: 2026-12-25T02:05:35.603Z
updated_at: "2026-12-25T04:43:20.408Z"
feature_id: H1

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1718. Surface --worktree/--schedule conflicts and stop recommending host-inline pauses for unattended dev-run --all

### Background

Source: the 2026-12-24 batch `dev-run --all --feature G93,G94,B94 --auto --agent inline --next --worktree --wrap --schedule auto`. Record: .spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md (§Schedule, §Execution summary). Two driver behaviours cost the operator time without being visible up front.

1. **`--worktree` with `--schedule auto` resolves silently to sequential.** `spur task batch-plan order` returned `mode: parallel` (widest wave: 3 independent tasks), but the first row of the `### 2.4a` table in `plugins/sp/skills/spur-dev/references/execution-batch.md` pins `sequential` when `--worktree` is present. The rule is right; the operator learned of it only from the batch report, after the serial run. (`--worktree --schedule parallel` is already rejected by name and needs no change.)
2. **`--agent inline` stops the host at every `agent.run` stage.** Task 1704 paused four times (implement 60 min, review 18, remediate 10, review 18; run 1fe3411b). Nothing tells an operator who asks for an unattended batch (`--all --auto`) that inline, or omitting `--agent`, keeps the host session busy on every stage. The later tasks ran with `--agent auto`; their durations are not comparable (different tasks), so this task claims no speed-up.

Also found: `plugins/sp/commands/dev-run.md` cites two lifecycle references that were deleted (execution-worktree and execution-worktree-landing, around lines 128 and 135). The current owner is the `--worktree` section of `plugins/sp/skills/spur-dev/references/flag-glossary.md`, which names the runtime services.

This is a guidance gap. No engine defect is claimed.

### Requirements

- [x] R1. When `--schedule auto` resolves, the driver prints exactly one line in the operator conversation before the first task pipeline launches: `schedule: auto → <sequential|parallel> (<reason>)`. With `--worktree` the reason is `--worktree pins one tree`; with explicit inline it is `--agent inline is the host-session driver`; otherwise it is the script's own `reason`. The batch report records the same line.
- [x] R2. `--worktree --schedule parallel` stays rejected before any task work, naming both flags. It is never downgraded to sequential.
- [x] R3. For `--all --auto` with `--agent` omitted or `inline`, the driver prints one advisory line before the first task: `agent: inline — the host session runs every model stage; use --agent auto for an unattended batch`. It is advice only: the run continues with the selector the operator gave.
- [x] R4. `plugins/sp/commands/dev-run.md` and `plugins/sp/skills/spur-dev/references/execution-batch.md` state R1–R3 consistently; the `--worktree` section of the flag glossary links to the resolution rule; the two references to deleted files in `dev-run.md` point to the glossary's `--worktree` section.
- [x] R5. No workflow YAML, engine, flag, noun or verb change. The §2.4a first-match table, the parallel rejection and the glossary's `--agent` value table stay byte-identical.

### Acceptance Criteria

```gherkin
Scenario: AC1 — The auto schedule resolution is announced before the first task (req: R1)
  Given the dev-run command and the execution-batch reference after the change
  When the contract text for --schedule auto is read
  Then both require the line "schedule: auto → <resolved> (<reason>)" in the conversation before the first task pipeline
  And the --worktree reason text is "--worktree pins one tree"
  And the batch report is required to record the same line

Scenario: AC2 — An explicit parallel schedule with --worktree is still refused (req: R2)
  Given --worktree together with --schedule parallel
  When the contract text is read
  Then it rejects the pair before any task work and never resolves it to sequential

Scenario: AC3 — An unattended batch on the host driver gets one advisory line (req: R3)
  Given --all --auto with --agent omitted or inline
  When the contract text is read
  Then it requires the advisory line naming --agent auto
  And it states that the run continues with the given selector

Scenario: AC4 — References are live and the frozen surfaces are unchanged (req: R4; R5)
  Given the edited files
  When the plugin tests and the flag-contract parity test run
  Then they pass
  And dev-run.md no longer names a deleted worktree reference
  And no flag, noun or verb was added
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Approach.** Prose contract change plus text assertions. `/sp:dev-run --all` flags are interpreted by the driver from these files, so the text is the behaviour.

**Edits.** Line numbers are from 2026-12-24; match on the quoted text.

| File | Edit |
| --- | --- |
| `plugins/sp/skills/spur-dev/references/execution-batch.md` | §2.4a: after the table, add the announcement rule (R1) and the three reason texts. Change the last bullet so the report records the same line instead of its own `mode: auto → …` wording; keep widest wave and `overlaps`. §3.2: after the flag table, add the R3 advisory. |
| `plugins/sp/commands/dev-run.md` | `--schedule auto` paragraph (~:54): add the pre-launch line next to the existing report sentence. `--agent` guidance (~:27 row or ~:119 bullet): add the R3 advisory once. ~:128 and ~:135: replace the deleted references with the glossary's `--worktree` section. |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md` | `--worktree` section (~:734), next to the parallel rejection: one sentence saying `--schedule auto` resolves to sequential, linking to §2.4a. |
| `plugins/sp/tests/skill-structure.test.ts` | Extend test R29 (~:580), which already reads dev-run and execution-batch: assert the R1 line, the worktree reason and the R3 line in both files, and that dev-run contains no `execution-worktree` reference. |

**Decisions.**
- No `--schedule` glossary entry. The glossary has none today and §2.4a is the owner; a second copy would drift.
- The glossary's `--agent` value table is a parity surface checked against cross-cutting, so the advisory does not go there.
- Advisory, not refusal, for inline with `--auto`: inline is a valid explicit choice.

**Rejected.** Allowing `--worktree --schedule parallel` (parallel already gives each task a worktree); a new schedule value or flag (no added capability); changing the default of `--agent` (contract change outside this task).

**Order.** Run before 1719. They share no target file, but both change spur-dev driver text.

### Plan

- [ ] 1. Extend test R29 in `plugins/sp/tests/skill-structure.test.ts` with the assertions above; run `(cd plugins/sp && bun test tests/skill-structure.test.ts)` and confirm it fails.
- [ ] 2. Edit `execution-batch.md` §2.4a and §3.2.
- [ ] 3. Edit `dev-run.md` (schedule paragraph, agent guidance, two dead references) and the glossary's `--worktree` section.
- [ ] 4. Run the plugin suite (includes flag parity, bootstrap budget and the execution-batch contract test) and the flag-contract parity test under scripts; both green.
- [ ] 5. Run the task gate once and record the output in Testing.

### Solution

**Change map**

| File | Where | Change |
| --- | --- | --- |
| `plugins/sp/skills/spur-dev/references/execution-batch.md` | §2.4a `:258` | Announce rule before the first task: `schedule: auto → <sequential\|parallel> (<reason>)` with the `--worktree pins one tree` / `--agent inline is the host-session driver` / script-reason texts; explicit `--worktree --schedule parallel` refused before any task work and never resolved to sequential. |
| `plugins/sp/skills/spur-dev/references/execution-batch.md` | §2.4a `:276` | Report bullet now records the same `schedule: auto → …` line instead of a separate `mode: auto → …` wording. |
| `plugins/sp/skills/spur-dev/references/execution-batch.md` | §3.2 `:423` | Inline advisory for `--all --auto` with `--agent` omitted/`inline`; advice only, run continues. |
| `plugins/sp/commands/dev-run.md` | `:58` | Same announcement + reason texts and report line in the `--schedule auto` paragraph. |
| `plugins/sp/commands/dev-run.md` | `:66` | `--worktree --schedule parallel` rejected before any task work, never downgraded to `sequential`. |
| `plugins/sp/commands/dev-run.md` | `:123` | Inline advisory sentence in the `--agent` flag bullet. |
| `plugins/sp/commands/dev-run.md` | `:132`, `:139` | Two dead `execution-worktree*.md` references now point at the flag glossary's `--worktree` section (`#flag-worktree`). |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md` | `:736` | `--worktree` section: `--schedule auto` resolves to `sequential`, linked to execution-batch § 2.4a. |
| `plugins/sp/tests/skill-structure.test.ts` | `:594` | Test R29 extended: both contract files carry the schedule line, the `--worktree` reason, the inline reason and the advisory; `dev-run.md` names no `execution-worktree` reference; glossary links the §2.4a anchor. |

No workflow YAML, engine, flag, noun or verb touched; the §2.4a first-match table, the parallel rejection and the glossary `--agent` value table are byte-identical.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |
| R2 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| R3 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| R4 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |
| R5 | MET | env -u SPUR_MCP_AUTH_ENV -u SPUR_A2A_AUTH_ENV -u SPUR_MCP_ENABLED -u SPUR_A2A_ENABLED -u SPUR_AUTH_TOKEN_ENV -u SPUR_AUTH_LOCAL_API SPUR_SKIP_GLOBAL_CONFIG=true bun run test-pre-check (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| AC2 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| AC3 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| AC4 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| — | — | No P1–P4 findings. Requirements R1–R5 and AC1–AC4 all MET (verdict PASS, `.spur/run/1718-verdict.json`); only contract prose + one test file changed, no engine/flag/YAML surface touched. | — |

**Verification:** `plugins/sp` suite 1393 pass / 0 fail; `scripts/commands/flag-contract-parity.test.ts` 40 pass / 0 fail; `bun run lint` (biome + typecheck) exit 0.

### References

- Feature: H1

### History

- 2026-12-25T02:09:30.686Z backlog → todo (system)
- 2026-12-25T04:41:31.033Z todo → wip (system)
- 2026-12-25T04:43:18.320Z wip → testing (system)
- 2026-12-25T04:43:20.398Z testing → done (system)

