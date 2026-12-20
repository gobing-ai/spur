---
schema_version: 1
name: Freeze CI repair scope, run identity and permission contracts
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:34.908Z
updated_at: "2026-12-20T19:15:29.239Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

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

- [ ] R1. Freeze current direct command flag/context, branch/repo/HEAD, PR/run/workflow selectors, default latest-per-workflow, auth, local gate, commit/push/retry/no-push behavior; explicitly label known unsafe deviations and unresolved ambiguous context.
- [ ] R2. Pin local real Git + fake gh transport fixture matrix with stable repo/workflow/run/attempt/head IDs, green/pending/missing/wrong SHA/attempt, duplicate names, PR fork or merge ambiguity, dirty tree, rejected push, transient/external, timeout, crash-before/after mutation and no-push cases; record observed legacy behavior and actual model/gate/command counts, elapsed and available cost.
- [ ] R3. Publish source-anchored operation/permission map and pinned baseline; inspect existing process runner, command.gate, commit guard, external jobs/replay and D67/D68 proposed vs landed contracts. No real GitHub calls, production writes or workflow implementation.

### Acceptance Criteria

- [ ] AC1 — Legacy dev-fixgha behavior and baseline are frozen before migration (req: R1, R2, R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D69

### History
