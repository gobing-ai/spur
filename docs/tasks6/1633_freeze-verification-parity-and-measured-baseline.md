---
schema_version: 1
name: Freeze verification parity and measured baseline
status: done
template: feature-impl
created_at: 2026-12-20T08:26:39.254Z
updated_at: "2026-12-20T23:29:07.877Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1633. Freeze verification parity and measured baseline

### Background

Feature D67 R7/R8; first task, no predecessor. The direct command delegates to a prose skill (plugins/sp/commands/dev-verify.md:48-59); the earlier task 1632 verification incident is historical evidence, with repair results in docs/tasks6/1632_support-per-job-scheduler-enable-switches.md:122-131. Confirmed current reuse points: config/workflows/task-pipeline.yaml:457,678; apps/cli/src/commands/task/verdict.ts:191; docs/design/workflow-eval-improvement.md:15. No other wip task or worktree was present at refinement.

**Refine corrections (2026-12-20)**
- Generic workflow comparator was described as the baseline driver → packages/app/src/workflow/pipeline-eval.ts:885-902 invokes workflow YAML with a seeded task, whereas the direct verify skill is the legacy surface → measure the real installed baseline separately and reuse comparator only for supported equivalent workflows; use matched fixtures and explicit provenance.
- The historical zero-tool stop cannot be replayed as a deterministic model outcome → record it as an observed incident, use a deterministic red-gate/no-op fixture with expected repair and blocker outcomes, measure actual paired runs separately.
- Unspecified artifact and test targets → freeze the baseline fixture matrix and report paths for 1634–1637; distinguish model calls and workflow stage counts, wall time and unavailable token data.

### Requirements

- [x] R1. Freeze the existing command flags, scope/terminal/next rules, output/rollup, gate and proof semantics as a parity matrix and repeatable fixtures; include clean PASS, all-MET with red gate or blocker, minor finding, no-fix, blockers-first, successful and exhausted fix-all, no/malformed/stale/cross-run certificate, valid-reference but irrelevant evidence, terminal force, batch mixed/NOT-STARTED, stale feature proof and interrupted host work item.
- [x] R2. Run the legacy direct verification entry point on equivalent isolated fixture inputs and publish pinned commit/config/adapter/CLI/model fixture identities, expected and actual outcomes, invocation and gate counts, elapsed time, available tokens/cost and artifacts. Mark unavailable values explicitly; distinguish historical incident and deterministic fixture evidence from actual model observations.
- [x] R3. Audit the gate, manifest, certification, record, preflight, batch aggregation and host receipt APIs against D67; document confirmed gaps, reusable owners and any necessary scope decision before downstream work. No workflow or engine implementation in this task.

### Acceptance Criteria

- [x] AC1 — Existing verification behavior is captured before migration (req: R1, R2)
- [x] AC2 — Shared workflow enhancements are evidence justified (req: R3)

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

**Decision:** freeze the legacy verification surface as a deterministic fixture matrix + measured baseline report + seam/ownership audit; no workflow, engine, or source change (R3 limit).

**Change map**

| File | Change |
| --- | --- |
| `docs/reports/d67-verification-baseline.md:1` | Baseline report: pinned provenance, legacy parity matrix (R1), fixture outcomes and counts (R2), seam/ownership audit and confirmed gaps G1–G9 (R3), repro commands and artifact list. |
| `apps/cli/tests/commands/task/d67-verification-fixtures.json:1` | Frozen fixture definitions F01–F28 with requirement, surface, expected outcome and measurement class (deterministic-cli / existing-test / prose-only / model-observation). |
| `apps/cli/tests/commands/task/d67-verification-baseline.test.ts:1` | Deterministic replay of F01–F25 against an isolated mkdtemp git fixture root through `main()` — 23 tests, 86 assertions; writes `deterministic-results.json` only when the run-scoped results dir exists. |

**Confirmed gaps handed to downstream tasks (source-anchored in the report §4):** G1 no combined verdict+gate fold; G2 typed `checks[]` not projected; G3 no severity input path; G4 SECUA priority table not parsed; G5 done guard vs `task check --as done` inconsistency; G7 fix policy prose-only.

**Evidence probe:** probe: not-applicable (no public surface changed). Pre-check: `spur rule run --preset recommended-pre-check --fail-on warning` → 49 rules passed; `biome check` clean on the two new test files.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/d67-verification-baseline.md:36; frozen fixture matrix apps/cli/tests/commands/task/d67-verification-fixtures.json:1; candidate replay deterministic-results.json restored and 25 fixtures pass. |
| R2 | MET | docs/reports/d67-verification-baseline.md:120 records three actual legacy Pi observations, pinned source/CLI/fixture identities and explicitly unavailable exact per-run timings, provider models and token cost; current adoption report §6 preserves this distinction and the baseline SHA. |
| R3 | MET | docs/reports/d67-verification-baseline.md:150; verified dependency order with spur task list --feature D67 --json; source-anchored G1–G11 seam audit and downstream decision record. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bun test tests/commands/task/d67-verification-baseline.test.ts (PASS, candidate replay of frozen cases); baseline report §0–3 records actual legacy observations and unavailable fields. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
| AC2 | MET | command | spur task list --feature D67 --json and spur task check 1633 --strict-core --json exit 0; baseline report §4–5 source-anchored seam inventory and replay commands. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | secua-finding:1:P4 | — | No unresolved D67 implementation findings. Feature receipt refresh is pending on the concurrent merged tree. |

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)
- 2026-12-20T19:14:00.956Z todo → wip (system)
- 2026-12-20T19:15:36.135Z wip → testing (system)
- 2026-12-20T19:15:37.681Z testing → done (system)

