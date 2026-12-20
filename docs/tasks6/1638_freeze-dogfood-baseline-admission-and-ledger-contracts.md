---
schema_version: 1
name: Freeze dogfood baseline, admission and ledger contracts
status: done
template: feature-impl
created_at: 2026-12-20T18:15:23.526Z
updated_at: "2026-12-20T20:43:04.882Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 4

dependencies: ["1655"]
done_forced: "false"
done_reason: unforced close
---

## 1638. Freeze dogfood baseline, admission and ledger contracts

### Background

Feature H41 R6; depends on completed mutation fix 1655. Current gate packages/app/src/services/dogfood/pipeline-detect.ts:101 recognizes review triage/session auto and fixall/fixgha aliases; do not redo 1655. Read-only classifier probes show dev-unit, dev-simplify, dev-debug, dev-gtd --all, installed $sp-dev-run 1633 and /sp-dev-verify --all, dev-feature-change --apply, dev-gitmsg --commit and dev-pr-review fix still admitted. validateReport at packages/app/src/services/dogfood/report.ts:223 accepts a changed fixture with derived 3/executed 2, duplicate step labels, mismatched report_path and status running; it is a legacy shape check, not run certification. Current ledger monitor rule freezes tracked mirror during proof window; git porcelain hash cannot see same dirty path content change. Nested run guard apps/cli/src/commands/workflow/run.ts:61-69 prevents workflow subprocess from starting another workflow; driver must host-pause. D67 1637 todo, separate worktree active, no H41 wip.

**Refine corrections (2026-12-20)**
- 1655 already completed known review/repair omissions; inventory additional confirmed mutation modes and installed pipeline aliases, preserve classification of report-only/near matches; distinguish mutation admission from implement-heavy advisory.
- Legacy validator accepts partial plan, duplicate labels/path identity and running shape; do not treat shape check as publication certificate. Freeze campaign run/attempt/step and mirror identity fixtures.
- Two file publications cannot be one filesystem atomic operation; baseline covers validated temp, atomic per-file replacement, interruption and authoritative dual-readback receipt. Porcelain-only drift misses content changes on already dirty path.
- Nested workflow guard: actual testee runs in independent host work item after parent pause, never as nested engine child; stage lists are observation plan, not permission to replay whole pipeline. Legacy direct skill baseline measured separately from YAML workflow eval.

### Requirements

- [x] R1. Freeze existing dogfood flag/alias/parser, gate exit and diagnostics, driver/testee executor and mutation ownership, actual `--next`/chain-follow, step-split and report/task sink semantics. Inventory confirmed omitted pipeline aliases and command mutation modes; preserve 1655 and explicit report-only negatives. Record unknown arbitrary shell mutation limitations.
- [x] R2. Pin repeatable fixtures for admission, valid/invalid report including partial/mismatched/duplicate plan identity, retry/unknown outcome, live/track mirror proof windows, same-day slug collisions, same-dirty-path content drift, interruption between publications, real workflow testee and no recursive launches. Record actual legacy invocation outcome, full/targeted gates, driver/testee model counts, elapsed and available usage/cost; distinguish heuristic estimates.
- [x] R3. Publish source-anchored seam/ownership decisions and baseline matrix for 1639–1641. D67 actual shared operation API unknown until task 1637; no new workflow/core code or changes to completed 1655.

### Acceptance Criteria

- [x] AC1 — Legacy dev-dogfood behavior and baseline are frozen before migration (req: R1, R2, R3)

Verification: actual isolated legacy command outputs, classifier/validator probes, pinned fixture and metric manifest with reproduction and source anchors; post-migration comparison belongs to 1641.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:27:46.157Z

- Reopen 1655? No; preserve completed fix, inventory residual mutation modes for 1639.
- Is validator PASS proof of complete execution? No, legacy shape/cost check only; certify actual frozen plan and dual publication later.
- Baseline waits for D67? No.

### Design

- Pin main tree/command/skill and temporary installed adapter/source CLI, Bun/lockfile, fixture/executor/model identity and original testee exact argv. 1655 actual evidence task record and .spur/run/1655-dogfood-admission-e2e.jsonl; current classifier tests packages/app/tests/services/dogfood/pipeline-detect.test.ts. Audit documented aliases and flags in plugins/sp/commands, dogfood-gate CLI result; test pipeline aliases `sp-dev-run`, `sp-dev-verify --all`, gtd, known code/test mutation (`dev-unit`, `dev-debug`, `dev-simplify`), explicit mutating modes (`dev-feature-change --apply`, `dev-gitmsg --commit/--squash`, `dev-pr-review fix`) and other documented command modes. Distinguish read-only modes/help/dry-run, exact token vs quoted description/near matches, known mutation vs unknown and separate heavy advisory. No automatic assumption arbitrary shell/skill safe. Keep 1655 legacy diagnostic precedence.
- Source anchors packages/app/src/services/dogfood/report.ts:25-49,223 (executed rows and drift exclusion, shape/cost only), validate-cli.ts:52, SKILL.md:197-237 (complete before self-validation), references/monitor-ledger.md:26-50 and report-template.md, apps/cli/src/commands/workflow/run.ts:61-69. Reuse proof-input-fingerprint content capture (packages/app/src/workflow/proof-input-fingerprint.ts:408), actual host receipts and task-pipeline traces; no clearing recursion guard. Observe existing workflow run state, no replay of arbitrary derived prose stage. Distinguish ledger estimated chars/4 vs observed provider usage; unknown chained cost stays unknown. Existing date+slug report path may collide; retain first path and plan collision-safe reservation.
- Baseline actual legacy direct skill in isolated equivalent fixtures via temporary adapter, no real external side effects. `pipeline-eval.ts:885-902` applies to YAML/seeded tasks only. Use report fixtures and existing packages/app/tests/services/dogfood/{report,gate-cli,validate-cli}.test.ts plus plugins/sp/tests/dogfood-testing/{tree-freeze,execution-batch,bookkeeping,startup}-contract.test.ts. At least three matched healthy observations per available surface; actual step/model/gate invocations, elapsed p50, driver/testee usage where observable, null with reason. Record current legacy defects separately from preservation parity.
- Handoff docs/reports/workflow-owned-dogfood-baseline.md and .spur/run/H41-baseline/ pinned fixture/expected/actual JSON, exact commands, digests and provenance map to 1639–1641. Baseline can run now; D67 1637 needed for shared workflow integration. No implementation here.

### Plan

- [x] Read 1655 verdict/corrected gate; pin source/adapter/executor and exact current command flags and testee invocation contracts (R1).
- [x] Freeze known mutation mode/negative and report/ledger/proof-window/identity fixtures, independent expected outcomes (R1/R2).
- [x] Run actual legacy direct driver on equivalent isolated testees, record observed results and measurements, no production writes (R2).
- [x] Publish baseline and source-anchored seam/gap inventory, label D67 unlanded API, handoff to 1639–1641 (R3).

### Solution

Goal: freeze the existing legacy dogfood baseline (admission classifier, report validator, dual-artifact ledger/mirror, workspace fingerprint, identity/collision, nested workflow guard, driver/testee semantics) before workflow migration.
Non-goals: no workflow or core code change, no change to completed 1655, no implementation of 1639–1641 behavior.
Addresses AC1 (R1, R2, R3).

| Site | Change |
| --- | --- |
| `docs/reports/workflow-owned-dogfood-baseline.md:1` | New frozen legacy baseline report: identity/provenance, 34 admission + 9 report-validator fixtures with 3 matched observations each, source-anchored seam inventory, baseline matrix and handoff to 1639–1641. |
| `.spur/run/H41-baseline/` | Pinned baseline evidence: `manifest.json` (identity, digests, source anchors), `admission-actual.json` (34 cases × 6 runs), `report-actual.json` + `report-fixtures/*.md` (9 fixtures × 3 runs), `identity-fixtures.json` (drift, slug collision, publication interruption, proof window, nested guard, validator fence), `expected.json` (expected vs actual), `commands.txt`, `handoff.json`. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-dogfood-baseline.md:35, docs/reports/workflow-owned-dogfood-baseline.md:69 |
| R2 | MET | docs/reports/workflow-owned-dogfood-baseline.md:85, docs/reports/workflow-owned-dogfood-baseline.md:157, docs/reports/workflow-owned-dogfood-baseline.md:189 |
| R3 | MET | docs/reports/workflow-owned-dogfood-baseline.md:207, docs/reports/workflow-owned-dogfood-baseline.md:219 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1638

**Scope:** task 1638 diff (`docs/reports/workflow-owned-dogfood-baseline.md`, `.spur/run/H41-baseline/` evidence, task corpus Plan/Solution)
**Dimensions:** functional (fast lane; traceability is the certification input)
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition | Enforce |
|---|----------|-----------|---------|----------|-------------|---------|
| 1 | P4 (advisory) | — | No P1–P3 findings: 2 changed files reviewed on the functional dimension; R1–R3 and AC1 traceable to the frozen baseline artifacts. Evidence note `commands.txt` said 36 admission cases while the frozen set is 34 — corrected in place (advisory evidence prose only). | `docs/reports/workflow-owned-dogfood-baseline.md:85` | RESOLVED (evidence note corrected) | prose |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 | MET | `docs/reports/workflow-owned-dogfood-baseline.md:35` admission flags/aliases/parser/exit/diagnostics; `docs/reports/workflow-owned-dogfood-baseline.md:69` driver/testee ownership, --next, step-split, sinks |
| R2 | MET | `docs/reports/workflow-owned-dogfood-baseline.md:85` 34 admission + 9 report fixtures × 3 observations; `docs/reports/workflow-owned-dogfood-baseline.md:157` drift/slug/publication/proof-window/nested-guard identity fixtures; `docs/reports/workflow-owned-dogfood-baseline.md:189` observed outcomes, elapsed p50, null-reason model counts |
| R3 | MET | `docs/reports/workflow-owned-dogfood-baseline.md:207` source-anchored seam/ownership matrix; `docs/reports/workflow-owned-dogfood-baseline.md:219` baseline matrix for 1639–1641 |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Legacy dev-dogfood behavior and baseline are frozen before migration | MET | command | bun run test-pre-check (PASS) (`gate:rules:pre`) |

**Next:** none — baseline frozen; handoff to 1639–1641.

### References

- Feature: H41

### History

- 2026-12-20T20:38:40.283Z todo → wip (system)
- 2026-12-20T20:43:02.795Z wip → testing (system)
- 2026-12-20T20:43:04.875Z testing → done (system)

