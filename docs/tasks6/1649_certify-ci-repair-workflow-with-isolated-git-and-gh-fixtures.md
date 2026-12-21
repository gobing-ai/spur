---
schema_version: 1
name: Certify CI repair workflow with isolated Git and gh fixtures
status: done
template: feature-impl
created_at: 2026-12-20T18:16:34.918Z
updated_at: "2026-12-21T06:21:01.583Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

dependencies: ["1648"]
done_forced: "false"
done_reason: unforced close
---

## 1649. Certify CI repair workflow with isolated Git and gh fixtures

### Background

Feature D69 R5; depends on 1648, transitive 1647/1646 and D67/D68. Current workflow eval invokes YAML with fixture WBS (packages/app/src/workflow/pipeline-eval.ts:885-902), so legacy direct command is measured offline via actual invocation. Budget config/pipeline-budgets.json:4 tracks definition queries and measured cost. No production GitHub calls or changes authorized in this planned validation.

**Refine corrections (2026-12-20)**
- Pair actual legacy/candidate offline runs on identical Git/fake gh fixtures; record actual actions and model/command counts, elapsed and optional cost, no invented metrics.
- Expand hard oracle to all-expected check closure, SHA/attempt wrong identity, PR fork/merge ambiguity, no-push transient rerun, post-rebase proof, uncertain side effects and no duplicate writes. Separate deterministic fixture and model observations.
- Final feature verification follows task completion; no circular prerequisite or duplicate feature gate.

### Requirements

- [x] R1. Execute pinned baseline and actual candidate command/host/subprocess adapter on equivalent isolated real Git/fake gh fixtures, freeze runner/model, source/adapter bytes, gate command and expected repo/run/attempt/SHA; record actual operation order, outcomes, gate/model/remote-command counts, elapsed and available tokens/cost.
- [x] R2. Enforce no false green on missing/wrong/stale/pending/skipped expected workflow/check, exact verified pushed SHA, no unauthorized workflow/secret edits, no-push zero remote writes, no duplicate commit/push/rerun under interruption/resume, local gate matches committed tree, bounded retries/no-progress and transparent unknown. Compare observed metrics with sample count/p50, explain regressions/unavailable evidence.
- [x] R3. Run actual source/temporary installed adapter and real workflow engine fixtures, workflow validate/dry-run, composition budget, project task-local lint/type/test/rules/bundle/build and applicable CF gate. Publish repeatable adoption report; feature receipt after all tasks close. No production network/GitHub mutation, release or global install.

### Acceptance Criteria

- [x] AC1 — CI workflow behavior is proven with repeatable local fixtures (req: R1, R2, R3)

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

- [x] Read pinned 1646 baseline and landed 1647/1648 evidence, confirm comparable identity and fixture oracle (R1).
- [x] Execute matched offline actual engine/command and deterministic failure cases with operation ledger, collect metrics (R1/R2).
- [x] Resolve attributable defects, rerun and document observed tradeoff; verify all hard gates (R2).
- [x] Run workflow/plugin/bundle/project gates, publish adoption and feature-completion handoff (R3).

### Solution

Goal: certify D69 actual integrated source, temporary installed adapter and subprocess behavior with pinned legacy fixtures, hard preservation gates and measured cost. Covers R1–R3 and AC1. No production GitHub mutations or release.

| File | Change |
| --- | --- |
| `docs/reports/workflow-owned-fixgha-adoption.md:1` | Paired fixture oracle, current source/adapter identities, actual Git and fake-gh observation counts, host/subprocess timings and explicit unavailable model cost, preservation checks and adoption decision. |
| `docs/reports/workflow-owned-fixgha-adoption.json:1` | Durable actual operation and mutation receipt records, matched run metrics, source and adapter digests, gate receipt hashes. |
| `packages/app/tests/services/fixgha-run.test.ts:425` | Added duplicate expected workflow, non-success remote state, rejected real push with intent/readback, workflow safety, configured upstream and secret proposal regression checks, actual source CLI report fields. |
| `packages/app/src/services/fixgha-run.ts:108` | Adoption follow-up fixes report classification/root cause/fix paths/commit history; persisted per-attempt apply/commit/push/rerun receipts, configured upstream binding and configured-secret proposal blocking. |
| `docs/design/workflow-owned-fixgha.md` | Upstream and report receipt contract, adoption link. |
| `config/pipeline-budgets.json` | Retain one model work-item budget, explicit adoption decision and unmetered cost/time. |

Fresh focused real-Git and workflow suite: 50 PASS / 0 FAIL / 462 assertions, service coverage 97.92% funcs / 99.64% lines. 8 controlled host terminal outcomes as expected, 3 legacy healthy stage observations, 3 candidate source healthy, 3 installed adapter healthy, 3 configured subprocess healthy and actual named antigravity-cli external diagnosis (64.206 s, valid blocked output, no remote mutation); one preceding auto Pi attempt stopped after prolonged noncompletion, named retry passed. Candidate actual source/adapter healthy p50 878/783 ms, 4 gh commands, zero gate/model dispatches. Legacy preflight/discovery p50 294 ms and 3 gh calls with different timing boundary; cost unavailable. Full project build, build:bundle, Cloudflare tests (1/1), validate-commands (40), plugin-smoke, workflow validate and budget all PASS. Dynamic dry-run cannot construct host route tokens, so stops at discover; actual full-engine runs prove the transitions. Final full gate and feature verification follow the task lifecycle. Raw trace mirrors under `.spur/run/D69-reverify/`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-fixgha-adoption.md:14, docs/reports/workflow-owned-fixgha-adoption.md:28, docs/reports/workflow-owned-fixgha-adoption.md:40, docs/reports/workflow-owned-fixgha-adoption.json:1 |
| R2 | MET | docs/reports/workflow-owned-fixgha-adoption.md:55, packages/app/tests/services/fixgha-run.test.ts:431, packages/app/tests/services/fixgha-run.test.ts:568, packages/app/src/services/fixgha-run.ts:889 |
| R3 | MET | docs/reports/workflow-owned-fixgha-adoption.md:78, docs/reports/workflow-owned-fixgha-adoption.md:84, config/pipeline-budgets.json:120 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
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

- 2026-12-21T06:12:45.998Z todo → wip (system)
- 2026-12-21T06:17:05.290Z wip → testing (system)
- 2026-12-21T06:21:00.935Z testing → done (system)

