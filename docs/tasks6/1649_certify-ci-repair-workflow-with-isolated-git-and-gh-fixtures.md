---
schema_version: 1
name: Certify CI repair workflow with isolated Git and gh fixtures
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:34.918Z
updated_at: "2026-12-20T19:15:44.049Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

dependencies: ["1648"]
---

## 1649. Certify CI repair workflow with isolated Git and gh fixtures

### Background

Feature D69 R5; depends on 1648, transitive 1647/1646 and D67/D68. Current workflow eval invokes YAML with fixture WBS (packages/app/src/workflow/pipeline-eval.ts:885-902), so legacy direct command is measured offline via actual invocation. Budget config/pipeline-budgets.json:4 tracks definition queries and measured cost. No production GitHub calls or changes authorized in this planned validation.

**Refine corrections (2026-12-20)**
- Pair actual legacy/candidate offline runs on identical Git/fake gh fixtures; record actual actions and model/command counts, elapsed and optional cost, no invented metrics.
- Expand hard oracle to all-expected check closure, SHA/attempt wrong identity, PR fork/merge ambiguity, no-push transient rerun, post-rebase proof, uncertain side effects and no duplicate writes. Separate deterministic fixture and model observations.
- Final feature verification follows task completion; no circular prerequisite or duplicate feature gate.

### Requirements

- [ ] R1. Execute pinned baseline and actual candidate command/host/subprocess adapter on equivalent isolated real Git/fake gh fixtures, freeze runner/model, source/adapter bytes, gate command and expected repo/run/attempt/SHA; record actual operation order, outcomes, gate/model/remote-command counts, elapsed and available tokens/cost.
- [ ] R2. Enforce no false green on missing/wrong/stale/pending/skipped expected workflow/check, exact verified pushed SHA, no unauthorized workflow/secret edits, no-push zero remote writes, no duplicate commit/push/rerun under interruption/resume, local gate matches committed tree, bounded retries/no-progress and transparent unknown. Compare observed metrics with sample count/p50, explain regressions/unavailable evidence.
- [ ] R3. Run actual source/temporary installed adapter and real workflow engine fixtures, workflow validate/dry-run, composition budget, project task-local lint/type/test/rules/bundle/build and applicable CF gate. Publish repeatable adoption report; feature receipt after all tasks close. No production network/GitHub mutation, release or global install.

### Acceptance Criteria

- [ ] AC1 — CI workflow behavior is proven with repeatable local fixtures (req: R1, R2, R3)

Verification: actual offline Git/gh fixture ledger, paired results/observed metrics, real workflow and adapter traces, gate/bundle receipts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:15:44.049Z

- Live GitHub test? No production mutation; real local Git plus deterministic fake gh covers side-effect/identity contract.
- Guaranteed speed gain? No, measure actual data; correctness gates mandatory.

### Design

- Inputs docs/reports/workflow-owned-fixgha-baseline.md and .spur/run/D69-baseline/ pinned fixture/result/expected oracle from 1646; real 1647 graph and 1648 source/adapter identity. Test actual engine/CLI with isolated Git temp repo + bare remote and fake gh executable recording argv, explicit repo IDs, queued fixtures and persistent attempt state; no production credentials/network. Inject failure before/after commit/push/rerun receipt, resume/readback, remote reject/unknown, hook fail, wrong SHA/repo/ref/attempt, duplicate workflow names/event, missing/pending/skipped/neutral/cancelled, PR fork/merge ambiguity, good exact all-set result, failed gate and coverage, --no-push transient/local-only, no-op auth/discover and no-progress/cap. Verify actual Git tree/ref/history and fake transport calls; avoid mocking workflow guard itself.
- Measure actual legacy direct and candidate on equivalent fixture/config/model; workflow eval only comparable YAML. Independent labeled oracle, actual outcome/operation counters, full gate and scoped probes, repair/model calls, elapsed p50 at least 3 matched healthy observations per available surface, token/cost nullable with reason; no theoretical speed claim. Hard correctness and duplicate-side-effect constraints mandatory; measured tradeoff recorded or repair/retest.
- Artifacts docs/reports/workflow-owned-fixgha-adoption.md and .spur/run/D69-adoption/ paired fixture/trace/output digests and reproducibility commands. Validate workflow, dry-run, source/temporary installed adapter, bun run validate-commands, plugin-smoke, bun run --filter @gobing-ai/spur build:bundle, bun run spur-check, bun run build and applicable test-cf; budget/cost for fixgha-pipeline when populated, explicit evidence for budget choice. Task-local gate here; spur feature check D69 --verify after 1649 closes. No external mutations.

### Plan

1. Read pinned 1646 baseline and landed 1647/1648 evidence, confirm comparable identity and fixture oracle (R1).
2. Execute matched offline actual engine/command and deterministic failure cases with operation ledger, collect metrics (R1/R2).
3. Resolve attributable defects, rerun and document observed tradeoff; verify all hard gates (R2).
4. Run workflow/plugin/bundle/project gates, publish adoption and feature-completion handoff (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D69

### History
