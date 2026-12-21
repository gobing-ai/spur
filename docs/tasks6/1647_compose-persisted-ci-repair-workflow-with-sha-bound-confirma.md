---
schema_version: 1
name: Compose persisted CI repair workflow with SHA-bound confirmation
status: done
template: feature-impl
created_at: 2026-12-20T18:16:34.917Z
updated_at: "2026-12-21T05:42:06.635Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 6

dependencies: ["1646", "1637", "1645"]
done_forced: "false"
done_reason: unforced close
---

## 1647. Compose persisted CI repair workflow with SHA-bound confirmation

### Background

Feature D69 R1/R2/R3; depends on 1646 baseline, D67 1637, D68 1645. Current command plugins/sp/commands/dev-fixgha.md:32-83 polls pushed SHA but only watches discovered runs; no expected set identity closure; transient rerun unguarded under no-push; automatic pull --rebase on rejection lacks revalidation. Local gh 2.106.1 lists workflowDatabaseId, databaseId, attempt, headSha, event and branch. Existing job.await requires downstream idempotent submit (`packages/app/src/workflow/actions/job-await.ts:71`, docs/design/external-jobs.md:47), gh rerun provides no job key. Existing replay matrix refuses unmarked interrupted state re-entry. D67/D68 not landed.

**Refine corrections (2026-12-20)**
- Freeze stable expected workflow/check identity rather than display name and discovered runs; derive PR SHA from pr view and map check link to verified run or block; missing or mismatched run never PASS.
- No-push forbids all remote mutation including transient rerun; push rejection/diverged branch requires reconciliation, new local validation and authorization when needed, never blind rebase.
- gh rerun has no guaranteed idempotency token; no generic job.await submit wrapper. Persist intent and readback, refuse replay when outcome unknown; use bounded read-only observation.
- Freeze state, attempt, timeout, commit/remote receipt and exact expected-set closure; D68 repair-only and D67 evidence seams actual API pending.

### Requirements

- [x] R1. Compose config/workflows/fixgha-pipeline.yaml with deterministic preflight/discover, diagnose/repair, local gate, commit, optional push/rerun, bounded observe/reconcile/report terminal states. Freeze repo/remote/branch/HEAD, nonempty expected workflow/check set and selected failed runs, transparent context ambiguity; no external write without existing invocation authority.
- [x] R2. Route actual diagnostic classes and authorized scoped repairs, use D68 repair-only under CI-owned gate and D67 proof where applicable; bind local PASS to exact tree+command; verify hooks and scoped commit, revalidate on changed inputs, protect unrelated edits and secrets. Max retry default 3 with bounded transient rerun, no-push remote mutation zero, actual no-progress stops.
- [x] R3. Bind every frozen required workflow/check to exact verified pushed SHA, repo/branch/event, run ID and latest valid attempt; missing/pending/foreign/neutral/skipped/cancelled/timeout/unknown block green. Persist pre/post mutation intent/receipt and reconcile before retry; no blind replay or force push. Preserve local-only separate outcome, explicit residual and bounded read-only observation.

### Acceptance Criteria

- [x] AC1 — CI repair preflight freezes the correct repository and failing run scope (req: R1)
- [x] AC2 — CI remediation is bounded and locally verified (req: R2)
- [x] AC3 — Remote verification binds every expected check to the pushed SHA (req: R3)

Verification: actual engine fake-gh/real Git fixture logs and receipt/operation order, exact SHA/run/attempt identity and no-push zero remote writes; wrapper activation 1648.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:15:33.920Z

- Can job.await directly rerun GitHub? No stable idempotent submit contract; bounded read-only observation and explicit reconciliation.
- Rejected push? Reconcile/hold, new gate on changed tree; no blind rebase.
- D67/D68 actual API? Blocked until 1637/1645 land.

### Design

- Graph fixgha-pipeline.yaml, kind state-machine. preflight → discover → diagnose → repair → local-gate → commit → push → observe → report → done|failed|blocked|local-only (transient rerun lane bypasses local commit only when confirmed current failed run and authorized, then observe). freeze context, maxRetry=3 (nonnegative integer incl 0), noPush, spurBin, executor, pinned repo host/owner/name, explicit push remote and ref, current branch/base SHA; context free text ranks frozen candidates, never changes branch/repo or interprets shell. Unknown/ambiguous PR URL/run/workflow/branch identity blocks; explicit -R for gh; PR headRefOid/headRepository must match selected writable branch, fork/cross repo ambiguous hold. Default latest run per stable workflowDatabaseId/event/branch, choose failed known run after supersession check, avoid stale hidden older failure. No empty-set success unless discovery proves no failing in-scope and static findings absent; unknown query is blocked.
- Expected set immutable key repo+workflowDatabaseId+event/branch and explicit job/check identity if scoped. Use local gh fields verified by help (run list/view databaseId, attempt, headSha, headBranch, workflowDatabaseId, event, status, conclusion; pr checks lacks SHA, pr view headRefOid). Query after push with --commit <sha>, verify actual each returned row; only completed/success for all frozen identities and latest matching eligible attempt. Filter by expected workflow IDs, distinguish duplicate names/events, actual job IDs. Wrong SHA, stale/older attempt, foreign repo/ref, skipped/neutral/cancelled, pending/not-created/timeouts never count success. A synthetic merge SHA that differs from the pinned pushed SHA remains blocked under the current R3 contract; any later separately authorized merge-SHA policy requires its own explicit verified identity contract. Detached/ambiguous branch/disabled workflow hold. Bounded observe (monotonic deadline, existing command timeout, capped backoff) with fresh readback before terminal.
- State artifacts .spur/run/<runId>-fixgha-{scope,attempts,summary}.json and per-attempt diagnose/log/local-gate/commit/push/rerun/observe receipts. Authorize original invocation explicit workflow edits when needed; no secret/environment/IAM or policy weakening. Reuse existing commit guard start/check/stage (workflow/commit-guard.ts), gitmsg convention/hook policy and actual scoped diff, local gate via D68 repair-only under CI-owned authority, D67 evidence where applicable; wait for landed 1637/1645; no model command execution from remote log, no nested workflow. Gate proof includes current full relevant tree+trusted command; recheck after changes or remote divergence before commit/push. Do not auto-rebase unrelated work; on rejected push read origin ref, reconcile or hold, only ordinary FF push of verified SHA. Pin target ref, verify remote post-push via readback; no force, no unrequested branch creation. Hook failure blocks. No-push only local commit/result; no rerun, push or remote verification; auth/discovery read-only allowed.
- Side effects: write durable intent with before repo/ref/SHA/attempt, operation ID and expected postcondition before mutate; after readback persist actual receipt. Resume by inspecting HEAD/remote ref/run attempt, never repeat uncertain commit/push/rerun. Non-idempotent rerun no generic submit or automatic rerun-enter; interrupted ambiguous outcome explicitly blocked. Use existing host continuation/replay, typed command gate with bounded process, read-only observation; job.await only if genuine documented idempotent adapter exists, otherwise no new engine. One transient rerun per frozen run attempt within overall maxRetry, no repeated unchanged red or unknown outcome; new actionable failures within cap. Remote logs untrusted bounded/redacted, preserve actual failure evidence, no credential output.
- Targets config/workflows/fixgha-pipeline.yaml, existing workflow/commit-guard.ts, actions/command-gate.ts, existing process seam and landed D68/D67 operations; packages/app/tests/workflow/fixgha-pipeline.test.ts, real local Git/bare remote and fake gh on PATH with captured invocation ledger. Cases: success, missing after deadline, wrong repo/branch/SHA/attempt, duplicate names/event, PR fork/merge ambiguity, no-push transient zero mutation, local red/rejected push, hook fail, resume before/after commit/push/rerun, out-of-scope/log injection, cap/no-progress. Validate/dry-run, budget rationale, publish exact vars/receipt/state contract to 1648.

### Plan

- [x] Require 1646 baseline and actual landed 1637/1645 shared contracts; author failing offline engine/identity/permission fixtures (R1-R3).
- [x] Compose frozen discovery/expected set, local diagnostic/repair and gate/commit state with actual readbacks (R1/R2).
- [x] Add guarded push/rerun/observe, intent/receipt and reconciliation, local-only/no-progress/timeout terminal routes; actual engine fixture proof (R2/R3).
- [x] Validate/dry-run and composition budget, report graph/receipt contract to 1648; no external operations (R3).

### Solution

Goal: Implement the persisted CI repair graph with machine-JSON discovery, guarded local repair and real SHA-bound remote verification. Covers R1–R3 and AC1–AC3; wrapper activation is task 1648, empirical adoption is task 1649.

| File | Change |
| --- | --- |
| `config/workflows/fixgha-pipeline.yaml:1` | State graph with host diagnosis scratch work item, gate/commit/push/observe/report, bounded retries and terminal local-only/blocked/failed/done. No interrupted mutation replay. |
| `packages/app/src/services/fixgha-run.ts:108` | Freeze repository/ref/SHA and stable expected workflows, resolve run/workflow/PR/job selectors, verify current run attempts, redact bounded logs, validate scratch exact-content proposals, D68 standalone gate and scoped commit guard, persist atomic intents/proof and exact remote SHA readback. Unresolved mutation is held with readback evidence. |
| `packages/app/src/workflow/actions/fixgha-pipeline.ts:7` | Native action transports trusted workflow vars and ledger digest. |
| `packages/app/src/workflow/builtins.ts:222` | Registers native action. |
| `packages/app/tests/services/fixgha-run.test.ts:115` | Real isolated Git/bare remote and fake-gh tests; source CLI host continuation. |
| `packages/app/tests/workflow/actions/fixgha-pipeline.test.ts:4` | Runner rejection contract. |
| `packages/app/tests/workflow/replay-matrix.test.ts:87` | Refuses interrupted-state replay. |
| `config/pipeline-budgets.json` | One semantic model work-item budget, unmeasured cost/time null. |
| `config/test-lanes.json` | Regenerated subprocess classification for real Git fixtures. |

The workflow holds unsupported or ambiguous selectors and unsafe/untracked/test/secret file proposals; exact tracked content edits and ordinary fast-forward remote updates are the supported mutation boundary. All validation is offline with isolated Git and fake gh. No production GitHub mutation occurred. The final feature verification remains owned by task 1649 after all tasks close.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/fixgha-pipeline.yaml:1, packages/app/src/services/fixgha-run.ts:281, packages/app/tests/services/fixgha-run.test.ts:184 |
| R2 | MET | packages/app/src/services/fixgha-run.ts:491, packages/app/src/services/fixgha-run.ts:645, packages/app/src/services/fixgha-run.ts:695, packages/app/tests/services/fixgha-run.test.ts:290 |
| R3 | MET | packages/app/src/services/fixgha-run.ts:734, packages/app/src/services/fixgha-run.ts:776, packages/app/tests/services/fixgha-run.test.ts:139, packages/app/tests/services/fixgha-run.test.ts:333 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | spur self exec check (PASS) |
| AC2 | MET | command | spur self exec check (PASS) |
| AC3 | MET | command | spur self exec check (PASS) |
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

- 2026-12-21T05:28:14.027Z todo → wip (system)
- 2026-12-21T05:36:51.115Z wip → testing (system)
- 2026-12-21T05:42:06.524Z testing → done (system)

