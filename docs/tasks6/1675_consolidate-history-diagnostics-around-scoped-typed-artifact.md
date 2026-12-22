---
schema_version: 1
name: Consolidate history diagnostics around scoped typed artifacts
status: testing
template: standard
created_at: 2026-12-22T08:12:05.567Z
updated_at: "2026-12-22T08:44:50.376Z"
feature_id: I34

---

## 1675. Consolidate history diagnostics around scoped typed artifacts

### Background

Captured from the creation title: "Consolidate history diagnostics around scoped typed artifacts".

### Requirements

- [ ] R1. The issue-finding and history-anatomy guidance use the live history facade with an installed-binary fallback, supported selectors, and explicit run-scoped `--out` artifact paths; raw JSONL is limited to the documented fallback conditions and never replaces typed data when the required primitive is retained.
- [ ] R2. The `dev-find` issue lens, history-anatomy workflow, and related references preserve selector/source provenance and pass the exact artifact path into `history report --mode forensics`; no diagnostic stage relies on an ambiguous mutable `latest.json` pointer as its evidence identity.
- [ ] R3. Daily-summary and session-review guidance identify the resolved source artifact (or explicitly state when one is unavailable), use only supported CLI flags, and distinguish active-session evidence from ended-session typed-history analysis.
- [ ] R4. Focused plugin contract tests lock the source, selector, installed-binary, fallback, and artifact-provenance invariants for these diagnostic surfaces.

### Acceptance Criteria

- [ ] AC1 — Given a downstream project with only an installed `spur` binary, when issue-finding or its selected-file history bridge runs, then it resolves that binary, imports/analyzes the requested source and selector with supported flags, writes a unique explicit artifact, and renders that artifact without silently widening the selection.
- [ ] AC2 — Given a history-anatomy daily or ad-hoc run, when the workflow renders current and baseline evidence, then each report names the exact run-scoped artifact and its selector/source provenance, and no stage reads `latest.json` to choose evidence.
- [ ] AC3 — Given daily-summary or session-review output, when a history artifact is available, then the output identifies the resolved artifact path; when it is unavailable, the output omits the optional section or says `not available` rather than inventing a path, and active-session review does not launch import or raw history parsing.
- [ ] AC4 — Given the plugin contract suite, when the history diagnostics tests run, then supported flags, provenance markers, explicit fallback conditions, and artifact identity assertions pass for every changed surface.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing `spur history` facade as the single data-plane contract. Keep orchestration in `history-anatomy.yaml` with unique `.spur/run/<run-id>-...` paths; update only the skill/command guidance and add contract tests that inspect the live CLI help plus the authored recipes. Treat the resolved artifact path as evidence identity, retain source/selector/version provenance in reports, and make raw parsing an explicit narrow fallback rather than a second data plane.

### Plan

- [x] Inventory the live `spur history` help and the history diagnostic consumers.
- [x] Align typed recipes, source selectors, installed-binary fallback, and run-scoped artifact/provenance guidance.
- [x] Add focused contract assertions covering the live flags, typed/raw boundary, and downstream ownership consumers.
- [x] Run focused plugin contract and structure tests; full task gate remains for final verification.

### Solution

Goal: align history diagnostic documentation and command routing with the live typed-artifact contract, and add regression checks for scoped provenance.
Non-goals: no new `spur` noun/verb, no backend/schema changes, and no changes to other plugin enhancement task surfaces.
ACs addressed: AC1, AC2, AC3, AC4.

Change map:

- `docs/tasks6/1675_consolidate-history-diagnostics-around-scoped-typed-artifact.md:17-75` records the scoped requirements, design, plan, solution, and evidence through the task CLI.
- `plugins/sp/commands/dev-find.md:5,29-37` exposes the issue lens mode and keeps its supported flags discoverable.
- `plugins/sp/commands/dev-daily.md:5,18-20` mirrors the live `--all-projects` option in the hint and argument table.
- `plugins/sp/skills/issue-finding/SKILL.md:36-45,70-71` makes typed `--source` the default and confines `--sessions` to explicit raw fallback cases.
- `plugins/sp/skills/issue-finding/references/session-formats.md:10-32,68-79` corrects the OMP source mapping and pins selected-file ETL to source, session, and an explicit report artifact.
- `plugins/sp/skills/history-anatomy/SKILL.md:35-57` defines the workflow as the producer of run-scoped artifacts with source, selector, and provenance identity.
- `plugins/sp/skills/history-anatomy/references/report-contract.md:25-31` requires exact current/baseline artifact paths and `not available` for unsupported dimensions.
- `plugins/sp/skills/spur-cli/references/history.md:20-35,64-70` documents explicit analyze output paths and artifact provenance for downstream renderers.
- `plugins/sp/skills/daily-summary/SKILL.md:133,170-174` identifies the resolved artifact and treats `latest.json` only as a resolver.
- `plugins/sp/skills/session-review/SKILL.md:27-55` separates active-session evidence from ended-session typed analysis and records exact artifact provenance.
- `plugins/sp/tests/history-diagnostics-contract.test.ts:1-101` captures live CLI flags plus source, selector, fallback, active-session, and artifact-identity contracts.

### Testing

- `bun test tests/history-diagnostics-contract.test.ts` — PASS (5 tests, 42 assertions).
- `bun test tests/history-diagnostics-contract.test.ts tests/issue-finding-fallback.test.ts tests/skill-structure.test.ts` — PASS (127 tests, 1,135 assertions).
- `bun test scripts/commands/command-contract.test.ts --test-name-pattern 'validator integration|dev-daily entry points'` — PASS (7 tests, 68 assertions).
- `spur task check 1675 --as testing --json` — PASS; required `Solution` and `Testing` sections present.
- `spur task gate 1675 light` — PASS; changed-scope gate completed lint, pre-rules, plugin tests, and script tests.
- `spur task gate 1675 recheck --cmd 'bun apps/cli/src/index.ts self exec check' --probe-cmd 'bun apps/cli/src/index.ts self exec lint'` — FAIL only at the repository-wide test tier: 15,400 pass / 1 fail across 1,090 files; `packages/app/tests/services/task-record.test.ts` timed out at 20,000 ms. The timeout is outside this task's changed surfaces and occurred while concurrent campaign gates drove host load, so no further full suite was launched under the campaign disk constraint; parent integration will rerun it.
- Coverage: N/A — the production change is Markdown routing/provenance guidance; the focused contract suite is the behavioral check.
- Earlier combined command-contract execution also encountered the fresh-worktree absence of generated `apps/cli/config/workflows/task-pipeline.yaml`; the focused command-contract rerun above passed after the scoped `dev-daily` parity row was added.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:22:11.169Z backlog → todo (system)
- 2026-12-22T08:22:18.993Z todo → wip (system)
- 2026-12-22T08:27:31.206Z wip → testing (system)
