---
schema_version: 1
name: Surface --worktree/--schedule conflicts and stop recommending host-inline pauses for unattended dev-run --all
status: todo
template: feature-impl
created_at: 2026-12-25T02:05:35.603Z
updated_at: "2026-12-25T02:09:30.686Z"
feature_id: H1

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 2
---

## 1718. Surface --worktree/--schedule conflicts and stop recommending host-inline pauses for unattended dev-run --all

### Background

Source: batch `dev-run --all --feature G93,G94,B94 --auto --agent inline --next --worktree --wrap --schedule auto` on 2026-12-24. Two driver behaviours turned a 14-task batch into ~19 h wall (measured work 15:35) while 13 tasks completed; record: `.spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md` (§Schedule, §Execution summary).

1. **`--worktree` + `--schedule auto` resolve silently to sequential.** `spur task batch-plan order` returned `mode: parallel` ("widest wave holds 3 independent tasks"), but `plugins/sp/skills/sp-spur-dev/references/execution-batch.md` §2.4a first-match rule pins `sequential` when `--worktree` is present (and `execution-worktree.md` §WT-7 rejects `--worktree --schedule parallel`). The operator only read that in the batch-report footnote after the entire serial run through the in-set chain (1704→1705→…→1714, 1715→1716→1717) had finished. Nothing at argv parse named the conflict or the cost.
2. **`--agent inline` pauses the host on every `agent.run` stage.** Task 1704 alone took 1:51:34 across four host pauses (implement 60 min, review 18 min, remediate 10 min, review 18 min — runs `1fe3411b…`). Switching the remaining tasks to subprocess stages (`--agent auto`, vars `agent`/`implementAgent`) made 1705–1717 single runs of 16–72 min each (runs `982ca1e2…`, `0a114044…`, `e2fec090…`, `8bd49c6e…`, `4f6e034f…`, `51a135f6…`, `7d3ac8d0…`, `be32fa55…`, `3be18d7f…`, `bd9c148c…`, `a3b5fca4…`, `c220a9db…`). Contract: `plugins/sp/skills/sp-spur-dev/references/cross-cutting.md` §inline-default-execution-surface and `execution-batch.md` §3.2.

Files owning the text: `plugins/sp/commands/dev-run.md` (flag table + `--schedule auto` paragraph), `plugins/sp/skills/sp-spur-dev/references/execution-batch.md` (§2.4a table, §3.2 passthrough), `execution-worktree.md` (§WT-7), `plugins/sp/skills/sp-spur-dev/references/flag-glossary.md`.

Related owner: feature H84 folded `*all` into `--all` and introduced `--schedule`; feature H1 owns the spur-dev skill suite and batch-execution v2 (task 1128 shrank these runbooks). No code/engine defect is claimed — this is a guidance gap plus one mandatory scripted/announced resolution line.

### Requirements

- [ ] R1. When a `dev-run --all` invocation carries flag combinations whose resolution changes the execution shape (`--worktree` with `--schedule auto` or `--schedule parallel`; or `--auto` with `--agent inline`/omitted), the driver surfaces the conflict and its resolution explicitly in the operator conversation before the first task pipeline launches — one line naming the flags, the resolved shape and the pin reason — not only in the batch report.
- [ ] R2. For unattended batches (`--all --auto`), the command and driver references direct the operator to run per-task stages through the subprocess executor (`--agent auto` or a named executor) and state the host-pause cost of `--agent inline`; host-inline remains documented as the interactive path.
- [ ] R3. `plugins/sp/commands/dev-run.md`, `execution-batch.md`, `execution-worktree.md` (§WT-7) and `flag-glossary.md` agree on the same flag semantics; the command/flag parity tests and plugin doc tests stay green; no new public flag, noun or verb is introduced for this fix unless the prose rule proves insufficient.
- [ ] R4. No workflow YAML edit and no engine behaviour change: `--schedule auto` resolution rules, `--worktree` rejection of parallel and the `--agent` one-selector contract are preserved exactly.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A conflicting schedule/worktree pair is named before the first task (req: R1)
  Given a dev-run --all invocation that carries --worktree together with --schedule auto or --schedule parallel
  When the operator-facing driver reads the flags before launching the first task pipeline
  Then it states one line naming the conflicting flags, the resolved sequential shape and the worktree pin reason
  And the batch report records the same resolution

Scenario: AC2 — Unattended batches name the subprocess stage executor (req: R2; R3)
  Given the dev-run command and driver references after the change
  When an unattended --all --auto run is planned with --agent omitted or inline
  Then the guidance directs the operator to --agent auto or a named executor for per-task stages and states the host-pause cost
  And the command flag table and the flag glossary carry the same statement

Scenario: AC3 — Parity and doc checks stay green (req: R3; R4)
  Given the edited command, reference and glossary files
  When the repo's command/flag parity tests and plugin tests run
  Then they pass and no new public flag or noun/verb was added
  And the flag tables read identically across the four files
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen approach.** Guidance-only change in the four owning markdown sources, with one mandatory behaviour step added to the driver prose in `execution-batch.md` §2.4a: the resolution (`auto → sequential|parallel`, with the reason) is printed in the operator conversation *before* the first `task-pipeline` launch, not only written in the batch report. Reason: the `/sp:dev-run --all` flags are interpreted prose today; a prose rule is the smallest complete change and needs no new runtime surface.

**Rejected alternatives.**
- Allow `--worktree --schedule parallel`: contradicts §WT-7 and the engine-owned lane model (one worktree per task in parallel); rejected.
- Add a new `--schedule` value or a new flag: public-surface change with no added capability; rejected.
- Keep the silent resolution (current behaviour): the 2026-12-24 operator only learned the serial shape from the end-of-batch report; rejected.
- Change the engine to accept host-inline with parallel: not this task; the inline selector and parallel lanes are independent surfaces.

**Invariants.** `--schedule auto` first-match table (§2.4a) stays exactly: `--worktree` → sequential; explicit `--agent inline` → sequential; script `mode` sequential → sequential; script `parallel` → parallel. `--agent` stays one honest selector. No workflow YAML touched.

**Exact text targets (read at implementation).**
- `plugins/sp/commands/dev-run.md`: `--schedule auto` section and the flag table (`--agent`, `--schedule`, `--worktree`).
- `plugins/sp/skills/sp-spur-dev/references/execution-batch.md`: §2.4a table and §3.2 flag→vars table.
- `plugins/sp/skills/sp-spur-dev/references/execution-worktree.md`: §WT-7 exclusion paragraph.
- `plugins/sp/skills/sp-spur-dev/references/flag-glossary.md`: `--schedule`, `--agent`, `--worktree` entries.

### Plan

- [ ] 1. Read the four files and record the current lines for §2.4a, §3.2, §WT-7 and the dev-run flag table; locate the tests that pin command flags and references (`plugins/sp/tests/command-flag-parity.test.ts`, plugin doc tests, bootstrap-budget tests).
- [ ] 2. Edit `plugins/sp/skills/sp-spur-dev/references/execution-batch.md`: require announcing `schedule: auto → <resolved>` (flags + reason) in the conversation before the first task; state the subprocess default for unattended `--all --auto` in §3.2.
- [ ] 3. Edit `plugins/sp/commands/dev-run.md` flag table + `--schedule auto` paragraph, align `execution-worktree.md` §WT-7 and `flag-glossary.md` (`--schedule`, `--agent`, `--worktree`).
- [ ] 4. Run the affected plugin tests and doc parity checks; then run the repo gate once and record its output in Testing.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H1

### History

- 2026-12-25T02:09:30.686Z backlog → todo (system)

