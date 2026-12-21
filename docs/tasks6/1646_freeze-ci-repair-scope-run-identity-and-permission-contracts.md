---
schema_version: 1
name: Freeze CI repair scope, run identity and permission contracts
status: done
template: feature-impl
created_at: 2026-12-20T18:16:34.908Z
updated_at: "2026-12-21T05:27:20.277Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1646. Freeze CI repair scope, run identity and permission contracts

### Background

Feature D69 R6; baseline independent of D67/D68. Current plugins/sp/commands/dev-fixgha.md:32-83 is seven prose stages; --no-push skips stage 6 but transient rerun in stage 3 is unguarded, and stage 6 watches discovered runs without proving complete expected set. Locally installed gh 2.106.1 help lists run list/view fields attempt, workflowDatabaseId, databaseId, headSha, headBranch, event, status/conclusion; pr checks fields omit head SHA, pr view provides headRefOid/headRepository. No external API calls performed. D67 1637 and D68 1645 remain todo; no landed shared API. D67 separate worktree active; no D69 wip task observed.

**Refine corrections (2026-12-20)**
- PR check state/name alone cannot prove SHA; freeze PR head/repo/branch and resolve Actions run identity or mark unknown, including fork/synthetic merge ambiguity.
- --no-push transient rerun currently unguarded; treat as defect, preserve local-only contract with zero remote writes. Push rejection auto-rebase must not reuse stale local gate proof.
- Generic job.await assumes downstream stable idempotency key; gh rerun does not expose one. Record actual available CLI fields, use read-only reconciliation before retry.
- Workflow eval drives YAML/seeded WBS, so baseline actual legacy direct command with local Git/fake gh, no external mutations.

### Requirements

- [x] R1. Freeze current direct command flag/context, branch/repo/HEAD, PR/run/workflow selectors, default latest-per-workflow, auth, local gate, commit/push/retry/no-push behavior; explicitly label known unsafe deviations and unresolved ambiguous context.
- [x] R2. Pin local real Git + fake gh transport fixture matrix with stable repo/workflow/run/attempt/head IDs, green/pending/missing/wrong SHA/attempt, duplicate names, PR fork or merge ambiguity, dirty tree, rejected push, transient/external, timeout, crash-before/after mutation and no-push cases; record observed legacy behavior and actual model/gate/command counts, elapsed and available cost.
- [x] R3. Publish source-anchored operation/permission map and pinned baseline; inspect existing process runner, command.gate, commit guard, external jobs/replay and D67/D68 proposed vs landed contracts. No real GitHub calls, production writes or workflow implementation.

### Acceptance Criteria

- [x] AC1 — Legacy dev-fixgha behavior and baseline are frozen before migration (req: R1, R2, R3)

Verification: actual offline legacy invocation output, pinned fixture data, metrics and source-anchored seam map; candidate comparison 1649.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:15:29.238Z

- Baseline requires D67/D68? No; actual shared APIs verified after landing.
- Does --no-push permit transient rerun? No, local-only means zero remote write; current stage 3 is a defect.

### Design

- Pin main SHA, actual direct command/installed adapter and source CLI identities, Bun/gh version and help field inventory, model/executor, Git temp repo/remote fixture, expected workflow/check identity and commands. Use real local Git fixture/bare remote and fake gh executable on PATH, no network/credentials, actual legacy invocation and deterministic fixture oracle; workflow eval only for comparable YAML. At least three matched healthy observations per available surface, elapsed/model/gate/remote-command counts, tokens/cost null if unavailable. Record actual legacy defects rather than enshrining them.
- Source anchors plugins/sp/commands/dev-fixgha.md:36-81, packages/app/src/services/pr-review/index.ts:105-152 (context-bound git/gh process seam, not CI orchestration), packages/app/src/workflow/actions/command-gate.ts:25,228-297, packages/app/src/workflow/commit-guard.ts:65, packages/app/src/workflow/actions/job-await.ts:71 and docs/design/external-jobs.md:47 (idempotent submission contract), replay-matrix.test.ts:4. CLI local help: gh run list/view --json stable workflowDatabaseId/databaseId/attempt/headSha/headBranch/event/status/conclusion; gh pr view fields headRefOid/headRepository; gh pr checks state/link/name/workflow without SHA; no assumption display names unique. Verify installed fields before future execution.
- Freeze expected workflow key repository host/owner/name + workflowDatabaseId + event/branch/selected check (job key where scoped), run databaseId and attempt; PR check mapping needs verified run/head association, otherwise blocker. Exact pinned head, foreign branch/repo or synthetic merge not accepted by guess. Distinguish stale/blank/disabled/skipped/pending/unknown from success.
- Artifacts docs/reports/workflow-owned-fixgha-baseline.md and .spur/run/D69-baseline/ fixture/result JSON, repro commands/digests. 1647 consumes operation gaps and fixture oracle; 1648 compatibility; 1649 paired comparison. Baseline independent; actual D67/D68 API re-audit after tasks 1637/1645 land.

### Plan

1. Inventory direct command, existing Git/gh help and caller/seam contracts, pin legacy source/adapter/fixture identities (R1/R3).
2. Construct offline real Git/fake gh failure fixtures and expected outcomes before migration (R1/R2).
3. Execute legacy command on isolated inputs with zero production calls, record actual outcomes/metrics (R2).
4. Publish baseline and source-anchored ownership/permission map, mark upstream APIs pending (R3).

### Solution

**Goal:** freeze the legacy `dev-fixgha` behaviour, fixture matrix, measured offline baseline and
operation/permission map before migration (D69 R6). **Non-goals:** no workflow YAML, no command or
skill change, no GitHub API call or production write, no new CLI verb. **AC addressed:** AC1
(R1/R2/R3).

**Change map**

| File | Change |
| --- | --- |
| `docs/reports/workflow-owned-fixgha-baseline.md:1` | Durable baseline report: pinned provenance (§0), legacy parity matrix + labelled defects D1–D11 (§1), fixture matrix with measured outcomes and actual offline stage-command output excerpts (§2), operation/permission map, existing seam audit (process runner, command.gate, commit guard, job.await/replay, D67 landed vs D68 proposed) and gaps G1–G12 for 1647/1648/1649 (§3), repro commands (§4). |
| `plugins/sp/tests/fixtures/d69-fixgha-fixtures.json:1` | Frozen fixture definitions F01–F16 with scenario, expected outcome, class (deterministic-cli / deterministic-git / prose-only) and labelled legacy defect. |
| `plugins/sp/tests/fixtures/d69-fake-gh.ts:1` | Offline fake `gh` transport reading a JSON scenario and logging every invocation to a durable ledger; no network or credentials. |
| `plugins/sp/tests/d69-fixgha-baseline.test.ts:1` | Deterministic replay of F01–F16: fake `gh` on PATH plus real local Git repos/bare remotes; 16 tests, 40 assertions; writes `.spur/run/D69-baseline/deterministic-results.json` when that results dir exists. |
| `.spur/run/D69-baseline/deterministic-results.json:1` | Machine-readable per-fixture observed results, counts, elapsed and provenance digests (volatile scratch per ADR-131). |

**Actions, permissions and seams frozen:** legacy stages 1–7 in `plugins/sp/commands/dev-fixgha.md:36-84`
with the permission map in the report §3.1; existing seams audited at
`packages/app/src/services/pr-review/index.ts:108` (process runner), `packages/app/src/workflow/actions/command-gate.ts:25`
and `packages/app/src/workflow/commit-guard.ts:64` (gate/commit), `packages/app/src/workflow/actions/job-await.ts:79`
and `docs/design/external-jobs.md:47` (idempotent external jobs — not applicable to `gh run rerun`),
`packages/app/tests/workflow/replay-matrix.test.ts:4` (replay policy). D67 is landed (task 1637
done; `docs/reports/d67-verification-adoption.md:1`); D68 remains proposed (tasks 1642–1645 todo, no
`fixgha`/`fixall` pipeline in `config/workflows/`), so upstream shared repair APIs are marked
pending for the 1647 re-audit.

**Verification:** `cd plugins/sp && bun test tests/d69-fixgha-baseline.test.ts` → 16 pass / 0 fail /
40 expect() calls; `bunx biome check` clean on the three new files. Probe: not-applicable (no public
surface changed).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-fixgha-baseline.md:37, docs/reports/workflow-owned-fixgha-baseline.md:126 |
| R2 | MET | docs/reports/workflow-owned-fixgha-baseline.md:91, docs/reports/workflow-owned-fixgha-baseline.md:148, plugins/sp/tests/d69-fixgha-baseline.test.ts:181, docs/reports/workflow-owned-fixgha-baseline.md:230 |
| R3 | MET | docs/reports/workflow-owned-fixgha-baseline.md:165, docs/reports/workflow-owned-fixgha-baseline.md:183, docs/reports/workflow-owned-fixgha-baseline.md:196 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | D69 legacy dev-fixgha baseline (1646 R1/R2) > F01 green — latest run per workflow succeeded selects nothing (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F02 pending — in-progress/queued runs read as green (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F03 missing — an expected workflow with no run is never reported (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F04 wrong SHA — commit-filtered list trusts gh and never checks headSha (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F05 attempt — run view request omits the attempt field (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F06 duplicate names — latest-per-workflowName drops the second workflow (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F07 PR checks — no headSha on checks; fork and synthetic merge runs are ambiguous (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F08 dirty tree — stage 1 stops on unrelated working-tree changes (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F09 rejected push — non-fast-forward rejection is the legacy retry trigger (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F10 transient under --no-push — stage 3 still issues a remote rerun (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F11 external failure — failed log names a missing secret; no mutation issued (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F12 watch timeout — installed gh has no watch timeout flag (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F13 crash state — legacy command persists no run state (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F14 no-push — local commit advances, bare remote head is unchanged (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F15 rerun idempotency — installed gh rerun exposes no idempotency key (pass), D69 legacy dev-fixgha baseline (1646 R1/R2) > F16 green after fix — pushed SHA matches the commit-filtered run (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: D69

### History

- 2026-12-20T20:29:00.752Z todo → wip (system)
- 2026-12-20T20:31:29.127Z wip → testing (system)
- 2026-12-20T20:31:31.140Z testing → done (system)

