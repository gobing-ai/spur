---
schema_version: 1
name: Freeze verification parity and measured baseline
status: todo
template: feature-impl
created_at: 2026-12-20T08:26:39.254Z
updated_at: "2026-12-20T08:34:50.663Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 4

---

## 1633. Freeze verification parity and measured baseline

### Background

Feature D67 R7/R8; first task, no predecessor. The direct command delegates to a prose skill (plugins/sp/commands/dev-verify.md:48-59); the earlier task 1632 verification incident is historical evidence, with repair results in docs/tasks6/1632_support-per-job-scheduler-enable-switches.md:122-131. Confirmed current reuse points: config/workflows/task-pipeline.yaml:457,678; apps/cli/src/commands/task/verdict.ts:191; docs/design/workflow-eval-improvement.md:15. No other wip task or worktree was present at refinement.

**Refine corrections (2026-12-20)**
- Generic workflow comparator was described as the baseline driver → packages/app/src/workflow/pipeline-eval.ts:885-902 invokes workflow YAML with a seeded task, whereas the direct verify skill is the legacy surface → measure the real installed baseline separately and reuse comparator only for supported equivalent workflows; use matched fixtures and explicit provenance.
- The historical zero-tool stop cannot be replayed as a deterministic model outcome → record it as an observed incident, use a deterministic red-gate/no-op fixture with expected repair and blocker outcomes, measure actual paired runs separately.
- Unspecified artifact and test targets → freeze the baseline fixture matrix and report paths for 1634–1637; distinguish model calls and workflow stage counts, wall time and unavailable token data.

### Requirements

- [ ] R1. Freeze the existing command flags, scope/terminal/next rules, output/rollup, gate and proof semantics as a parity matrix and repeatable fixtures; include clean PASS, all-MET with red gate or blocker, minor finding, no-fix, blockers-first, successful and exhausted fix-all, no/malformed/stale/cross-run certificate, valid-reference but irrelevant evidence, terminal force, batch mixed/NOT-STARTED, stale feature proof and interrupted host work item.
- [ ] R2. Run the legacy direct verification entry point on equivalent isolated fixture inputs and publish pinned commit/config/adapter/CLI/model fixture identities, expected and actual outcomes, invocation and gate counts, elapsed time, available tokens/cost and artifacts. Mark unavailable values explicitly; distinguish historical incident and deterministic fixture evidence from actual model observations.
- [ ] R3. Audit the gate, manifest, certification, record, preflight, batch aggregation and host receipt APIs against D67; document confirmed gaps, reusable owners and any necessary scope decision before downstream work. No workflow or engine implementation in this task.

### Acceptance Criteria

- [ ] AC1 — Existing verification behavior is captured before migration (req: R1, R2)
- [ ] AC2 — Shared workflow enhancements are evidence justified (req: R3)

Verification: AC1/R1-R2 requires a repeatable baseline fixture report with real legacy invocation provenance and observed results; AC2/R3 requires a source-anchored seam/ownership map with explicit decisions, dependencies and reproducibility commands.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T08:33:42.153Z

- Baseline legacy skill versus workflow eval? Use actual legacy invocation and matched fixtures; comparator only for equivalent supported YAML execution.
- Does the original incident prove candidate performance? No measured comparative claim until 1637; historical repro and actual fixture results are labeled.

### Design

- **Decision:** baseline uses the installed legacy direct skill in a pinned worktree; `spur workflow eval` is YAML/seeded task comparator (packages/app/src/workflow/pipeline-eval.ts:885-902), appropriate only for comparable YAML runs. Use the same fixture inputs, runner/model identity and declared commands later; do not compare an implementation pipeline to verification alone. Capture actual tool/model invocation counts and external wall elapsed, plus existing history/trace cost where attributable. Record unmeasured fields null with reason. Use repeated matched runs (at least 3 per healthy-path surface where available) and report p50 and sample count; report deterministic fixture results separately.
- **Artifacts:** durable docs/reports/d67-verification-baseline.md with fixture IDs/expected outcomes, baseline SHA, adapter/source CLI and dependency versions, repro commands and raw artifact paths/digests; machine-readable paired input/result JSON under .spur/run/d67-verification-baseline/ and retained fixture definitions in existing test workspaces. Use scripts/commands/command-contract.test.ts, plugins/sp/tests/skill-structure.test.ts, apps/cli/tests/commands/task/{gate,verdict,record,verifyall-aggregate}.test.ts and packages/app/tests/workflow/host-executor.test.ts as existing coverage anchors. No new generic evaluator; use existing fixture/trace infrastructure.
- **Seams to inventory:** current `spur task preflight --operation verify`, `task gate <wbs> status|run|recheck`, `task review-evidence <wbs> --run <id>`, `task verdict --from-answer --fallback-answer`, `task record --verdict-file`, hidden `task verifyall-aggregate`, `feature check --as done --strict/--verify`, workflow run/continue; authoritative division of gate versus semantic proof. Verify existing full gate receipt WBS/tree binding and legacy Markdown behavior. No new public API.
- **Handoff:** 1634 consumes concrete shared-certificate gap tests and seam map; 1635/1636 use parity matrix; 1637 replays pinned fixture IDs. Existing docs/design/workflow-owned-verification.md §6-7 is the scope authority.

### Plan

1. Resolve source and installed adapter versions; capture baseline SHA, Bun/Spur and lockfile versions, current gate configuration, and fixture worktree identity. Preserve existing operator edits.
2. Read current direct and batch command behavior and real CLI proof/receipt fixtures; write scenario matrix and expected outcomes before changing any implementation (R1).
3. Execute legacy fixture scenarios through actual skill/CLI, capture measurable evidence; isolate deterministic fixture outputs and missing/failed observations explicitly (R2).
4. Publish reproducible baseline report and machine-readable artifacts; map verified current operations and confirmed gaps to 1634–1637, documenting limits and decisions (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)

