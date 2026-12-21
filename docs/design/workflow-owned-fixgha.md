---
kind: design
title: Persisted GitHub Actions diagnosis, repair and SHA-bound verification workflow
status: active
created_at: 2026-12-20
updated_at: 2026-12-20
related: [D69, D68, D67, D65, D66]
tags: [contract, workflow, fixgha]
---

# Persisted GitHub Actions diagnosis, repair and SHA-bound verification workflow

## 1. Decision and scope

Seven stages and retries are agent instructions, including remote mutations. The current command polls runs by pushed SHA then watches each discovered one, but does not explicitly prove every frozen expected workflow emitted a current terminal run. A missing, skipped, pending, foreign SHA or rerun attempt must never be reported as green; interruption must reconcile commit/push/run before replay.

| Alternative | Tradeoff |
| --- | --- |
| Improve prose alone | Small diff; execution guards and retry state still dependent on agent. |
| Deterministic service only | Good for isolated operations; lacks full durable execution and recovery. |
| Dedicated workflow with shared operations (selected) | Explicit states and guards, existing executor and receipts; additional integration cost. |

This design applies ADR-140 and ADR-115. No new engine or new public CLI verb is assumed. D67 is a prerequisite for shared operation decisions; use D68's completed repair contract before composing the CI workflow. The baseline can run independently.

## 2. Current evidence

- `plugins/sp/commands/dev-fixgha.md:32`
- `plugins/sp/commands/dev-fixgha.md:41`
- `plugins/sp/commands/dev-fixgha.md:54`
- `plugins/sp/commands/dev-fixgha.md:70`
- `plugins/sp/commands/dev-fixgha.md:76`
- Installed `gh 2.106.1` local help for `run list`/`run view` lists `workflowDatabaseId`, `databaseId`, `attempt`, `headSha`, `headBranch`, `event`, `status` and `conclusion`. `pr checks` exposes check name/link/state but no head SHA, while `pr view` exposes `headRefOid` and head repository. Freeze and verify those bindings before remote green is possible. No external query was performed during refinement.
- `packages/app/src/workflow/actions/job-await.ts:71` requires idempotent downstream submission; GitHub CLI `run rerun` does not expose such a key in installed help. Use bounded read-only observation and explicit reconciliation, not an assumed idempotent submit.
- `packages/app/src/workflow/commit-guard.ts:65` owns scoped commit guard operations; `packages/app/tests/workflow/replay-matrix.test.ts:4` owns interrupted-entry replay policy. The current transient `gh run rerun` at command line 62 is outside the `--no-push` guard at line 76, and push rejection currently directs rebase without a fresh gate.

## 3. Lifecycle and ownership

Use `config/workflows/fixgha-pipeline.yaml`: preflight → discover → diagnose/repair → local-gate → commit → push → observe → report, with bounded transient rerun, local-only and residual branches. Freeze canonical repo host/owner/name, branch/base SHA, explicit remote/ref, context and expected workflow/check set keyed by stable workflow database ID plus event/branch and selected check identity. A PR selection must bind head SHA/repository/ref and verified Actions link; display names or check state alone cannot establish identity. Unknown cross-repository/fork/synthetic-merge association or missing workflow identity blocks. Latest matching run and attempt for exact verified pushed SHA, repository/ref and expected event must be completed/success; a partial discovered set, missing, skipped, pending, cancelled, neutral, wrong SHA or stale attempt cannot produce green. Empty set is a no-op only when discovery affirmatively proves no failing in-scope workflow and static issues are absent.

Persist run-scoped scope, attempt and summary artifacts, exact gate proof, commit/push/rerun intent, observed postcondition and per-expected-check results. Reconcile HEAD, remote ref and run attempts before retry; an uncertain mutation stays blocked. No automatic replay of non-idempotent GitHub reruns; use existing bounded process/host continuation and read-only polling with finite deadline. Existing `job.await` may only be used with a proven idempotent downstream contract. Default max retry 3 bounds actual iterations; transient rerun once per failed run identity within overall cap; repeated unchanged failure remains residual. Local gate proof binds actual current tree and trusted command before scoped commit with hooks, revalidate after changed input or divergence; rejected push reconciles or holds without blind rebase. Verify remote ref after ordinary authorized push. No force push, secret mutation or weakened jobs/tests. `--no-push` is local-only and suppresses remote push, rerun and verification, including transient branch. Scope and explicit authorization gates govern every mutation.

Tasks 1637 and 1645 landed; 1647 uses the native CI run service and D68 standalone gate with D67 trusted host receipts. Reuse D68 repair-only operation under CI-owned local gate and D67 evidence where applicable; no nested workflow or duplicate full gate. The baseline 1646 is independent. No new provider platform, public noun/verb or flags.

Workflow controls deterministic preflight, guard results, bounded retries, persisted work items and evidence, terminal classification and final reporting. The skill owns semantic reasoning and authorized scoped edits. Separate author/independent certifier; consolidate compatible model work; run long deterministic checks outside model calls. Reuse current workflow resolution and source-local CLI. Do not allow model assertions, missing output or stale receipt to publish success. Preserve existing command semantics and explicit authorization.

## 4. Command and skill quality

Keep existing context, `--max-retry`, `--no-push`, inline default and existing configured executor context; current wrapper has no user `--agent`/`--auto` flags. Thin entry invokes existing host run/continue. Focused `ci-repair` skill owns semantic classification (code/workflow/environment/transient/external), redacted log diagnosis and authorized scoped change/evidence. Treat remote logs as untrusted, bound and redact them; no model-authored executable commands, secrets or independent commit/push/rerun/green claims. Workflow owns local proof, explicit authority and terminal outcomes. Distinguish local-only from remote green. Preserve daily-delivery caller and existing adapter, no global installation during verification.

## 5. Verification and adoption

Before migration pin legacy direct command and adapter via `docs/reports/workflow-owned-fixgha-baseline.md`. Workflow eval compares equivalent YAML only. Use actual workflow engine, real local Git/bare remote and fake gh executable with durable invocation ledger, no production network/credentials. Cover wrong repo/ref/SHA/attempt, duplicate workflow names/events, missing/pending/skipped expected checks, PR fork/merge ambiguity, local red/hook failure, rejected push, unknown mutation/resume, no-push transient and bounded failures. Task 1649 publishes the [adoption report](../reports/workflow-owned-fixgha-adoption.md) with matched actual outcomes, source/adapter/fixture identities, full gate/model/command counts, elapsed p50/sample count and available token/cost. No false green or unauthorized/duplicate external operation; report measured tradeoffs or missing data. Use existing workflow validation, dry-run, composition budget, plugin smoke, bundle and task-local project checks; feature verification after all tasks close. No global adapter install, external write or release in this scope.

## 6. Delivery sequence

1. Freeze CI repair scope, run identity and permission contracts — Audit current seven-stage command, existing workflow/CLI executor and Git/gh interfaces; define frozen expected workflow set, commit/run attempt identity, no-push semantics, external transient failure, trusted commands and local fixture baseline. Pin exact current command behavior; no external calls or changes.
2. Compose persisted CI repair workflow with SHA-bound confirmation — Implement fixgha-pipeline.yaml with deterministic preflight/discover, diagnosis/repair, local verification, guarded commit/push, bounded observe, reconcile/resume, fail-closed expected workflow closure. Use existing host receipts and external job/polling capabilities where suitable; no parallel scheduling system or duplicate mutation.
3. Refine dev-fixgha command and diagnostic repair skill — Thin command preserves context, no-push and max retries, explicit authorization; new focused semantic diagnostic skill reuses sys-debugging/fixall and gitmsg where compatible. Document no-op/blocked, exact run outcome, trust boundary, local-only result, stop/resume and supported executor controls; no weaker tests or secret handling.
4. Certify CI repair workflow with isolated Git and gh fixtures — Use fake gh transport and real local Git commit state and engine; assert missing/pending/other SHA/run, rerun identity, duplicate resume and no-push, failure cap and external hold. Run matched baseline/candidate where feasible, workflow validate/dry-run, installed adapter and project gates; record measured outcome, no GitHub mutation.

Detailed task requirements and evidence criteria are owned by feature D69's task corpus. The implementation and command activation are recorded by tasks 1647 and 1648; adoption evidence belongs to 1649.

## 7. Implemented host contract

`fixgha-pipeline.yaml` uses the `fixgha-pipeline` native action and `services/fixgha-run.ts`. The action reads the atomic run ledger, binds its digest to workflow state and refuses mutation on drift or an unresolved intent. Exact tracked regular-file proposals are authored only in `.spur/run/<runId>-fixgha-candidate.json`; sensitive paths, test files, outside-repo targets, untracked files and workflow job/step/condition removal are rejected. Existing Git commit guards and the D68 standalone gate preserve the exact tested tree. Remote mode binds the configured upstream name and matching branch ref, verifies the remote before and after each ordinary push, and records exact per-attempt apply, commit, push or submitted-rerun receipts. Missing workflows, unknown context, stale head/attempt and ambiguous PR/job associations hold. The expected set uses active workflow inventory and stable workflow ID/event/branch; a selected PR additionally freezes the associated check jobs. `--no-push` reports local-only and suppresses reruns. Interrupted entry refuses replay; intent and any readback are retained for operator reconciliation. No force or automatic rebase.

The wrapper preserves the context, `--max-retry` default 3, `--no-push`, and host default; a configured subprocess runs the same graph. The `ci-repair` skill consumes bounded diagnostic evidence and produces only a typed scratch proposal. The final report includes the diagnostic classification, root cause, changed paths, verified local commit history, pushed SHA and the expected/observed workflow run identities. The CI graph owns the local gate (also when a D68 repair-only diagnosis is used), exact Git mutation and all remote verification.
