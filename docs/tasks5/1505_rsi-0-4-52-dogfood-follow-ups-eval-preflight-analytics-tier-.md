---
schema_version: 1
name: "RSI 0.4.52 dogfood follow-ups: eval preflight, analytics Tier-2 policy, JSON stdout purity, and trial cost accounting"
status: todo
template: review
created_at: 2026-12-01T00:21:36.806Z
updated_at: "2026-12-01T00:33:40.663Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P1
estimate_hours: 10
---

## 1505. RSI 0.4.52 dogfood follow-ups: eval preflight, analytics Tier-2 policy, JSON stdout purity, and trial cost accounting

### Background

Follow-up task consolidated from the `spur@0.4.52` RSI workflow dogfood run ([2026-11-30-rsi-loop-dogfood.md](docs/dogfood/2026-11-30-rsi-loop-dogfood.md), live run `86b25f41-cf73-461c-966e-1aa4df253772`).

Three simple findings from the same run (P1 `commitLane` conventional prefix + ephemeral lane hook bypass, P1 fail-closed `toRatchetEvalReport` on 100% fixture failure, and P2 per-cycle HEAD baseline caching) were fixed directly in `packages/app/src/evolution/{ratchet-runner,production-deps}.ts`. This task owns the remaining cross-cutting findings.

**Refine corrections (2026-11-30):**
- **Reconciled R1–R5 numbering with AC1–AC6 & Plan:** Split the capability-preflight requirement into **R1** (fail-closed preflight in `apps/cli/src/commands/workflow/eval.ts` before `evalPipeline`) and **R2** (shared `packages/app/src/workflow/capability-preflight.ts` helper replacing the inline 0777 R4 loop in `apps/cli/src/commands/workflow/run.ts:789-821` so definition-default `vars` and `auto` selectors are resolved).
- **Corrected R3 stream attribution:** Verified `system_events.uncataloged` is written via `context.output.error` (stderr, `apps/cli/src/output.ts:31-35`), not stdout (merged streams in the dogfood runner made it appear on stdout). Kept R3 as cataloging `agent.execution` (diagnostic, redacted) in `packages/app/src/services/event-names.ts` to eliminate the drift warning and generic rows, while asserting `--json` stdout purity.
- **Deferred Tier-2 widening (Q1) & scoped R4 to cycle visibility:** `AUTONOMY_TIER_RULES[2]` (`packages/app/src/evolution/autonomy-policy.ts:89-95`) was frozen by 1493 R2; widening it to `packages/domain/src/analytics/**` requires operator sign-off (Q1). R4 ships `excludedTier3: string[]` in `RsiCycleSummary` (`packages/app/src/evolution/rsi-loop-service.ts:39-50`) and single-snapshot candidate filtering in `production-deps.ts` immediately, regardless of Q1.
- **Aligned R5 with 1494 R7 cost-cap policy:** Partial measured cost must not undercount cap spend (`1494 R7`). R5 adds `measuredCost` evidence (`basis: 'measured' | 'partial' | 'unavailable'`, `evalUsd`, `mutateUsd`) to trial receipts while keeping `costUsd` governed by `1494 R7`.
- **Orphan feature advisory:** Left `feature_id` unset per refine policy (suggested operator link: `I62`, since `I623`/`I624` are `done`).

#### Review Findings

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P1 | `apps/cli/src/commands/workflow/eval.ts`, `apps/cli/src/commands/workflow/run.ts:789-821`, `~/.config/spur/config.yaml` | Elected coder `pi-dsv4.1-flash-cc` lacks attested `executionCapabilities` (`fsWrite`, `processSpawn`), causing 7/7 `spur workflow eval` fixtures to fail at `implement` (`capability-denied`, 0706 R5); the existing 0777 R4 advisory in `run.ts` misses definition-default `vars` and `auto` ladder selectors. | Extract `packages/app/src/workflow/capability-preflight.ts`, wire it fail-closed in `eval.ts` before `evalPipeline` (R1) and advisory in `run.ts` (R2); operator attests active coder executors in `~/.config/spur/config.yaml`. |
| P2 | `packages/app/src/services/event-names.ts`, `packages/app/src/services/system-event-catch-all.ts:44` | `agent.execution` emitted by `agent-service.ts:683` is uncataloged, triggering `system_events.uncataloged` warnings on stderr and persisting generic rows (129 rows in `.spur/spur.db`). | Catalog `agent.execution` as a `diagnostic`, `redacted` entry with presenter in `event-names.ts` and assert zero drift warnings + valid `--json` stdout (R3). |
| P2 | `packages/app/src/evolution/rsi-loop-service.ts:39-50`, `packages/app/src/evolution/production-deps.ts:441-460`, `packages/app/src/evolution/autonomy-policy.ts:89-95` | 9 of 15 queued `history-anatomy` proposals target `packages/domain/src/analytics/**` (Tier 3 unclassified) and are silently dropped from cycles with no record. | Persist `excludedTier3: string[]` on `RsiCycleSummary` from a single queued-proposal snapshot (R4); defer Tier-2 glob widening to operator decision Q1. |
| P3 | `packages/app/src/evolution/production-deps.ts:380`, `packages/app/src/evolution/ratchet-runner.ts:128-135` | `measureCostUsd: () => null` is hardcoded, leaving trial receipts with only fallback `$0.667` and no visibility into actual model/eval spend. | Add `measureCostEvidence` / `measuredCost` (`basis`, `evalUsd`, `mutateUsd`) to trial receipts while keeping `costUsd` fallback per 1494 R7 (R5). |

### Requirements

1. **R1 — Fail-closed eval capability preflight (P1):** Before `evalPipeline` creates any fixture task or worktree in `apps/cli/src/commands/workflow/eval.ts` (skipped under `--dry-run`), run `preflightAgentCapabilities` against each planned pipeline. If any `agent.run` stage declares `requiresCapabilities` that the resolved executor/ladder cannot satisfy under attestation (`0706 R5`), exit nonzero with an actionable message naming the stage, selector, elected/exhausted executor, and unmet capability axes.
2. **R2 — Shared capability-preflight helper for `workflow run` advisory (P1):** Extract `collectAgentStageRequirements` + `preflightAgentCapabilities` into `packages/app/src/workflow/capability-preflight.ts` and replace the inline `0777 R4` loop in `apps/cli/src/commands/workflow/run.ts:789-821`. Resolve both CLI `--vars` and workflow definition-default `vars`, plus `auto`/role selectors through the configured executor ladder. Keep `workflow run` advisory-only on `stderr` (never altering exit code or stdout).
3. **R3 — Catalog `agent.execution` & preserve `--json` stdout purity (P2):** Add `agent.execution` to `SYSTEM_EVENT_CATALOG` (tier `diagnostic`, `payloadPolicy: 'redacted'`, source `agent`) with its presenter entry in `packages/app/src/services/event-names.ts`. Verify no `system_events.uncataloged` warning is emitted, no generic catch-all row is written when diagnostic persistence is off, and `--json` stdout parses cleanly as JSON.
4. **R4 — Cycle visibility for Tier-3 excluded proposals (P2):** Partition queued proposals in a single snapshot inside `packages/app/src/evolution/production-deps.ts` into Tier 1–2 eligible candidates and Tier-3 excluded IDs, and persist `excludedTier3: string[]` on `RsiCycleSummary` (`.spur/evolution/cycles/<runId>.json`) in `packages/app/src/evolution/rsi-loop-service.ts`. Do not widen `AUTONOMY_TIER_RULES[2]` without operator sign-off on Q1.
5. **R5 — Measured trial cost evidence on receipts (P3):** Add optional `measureCostEvidence` on `RatchetDeps` (`packages/app/src/evolution/ratchet-runner.ts`) and populate `measuredCost: { basis: 'measured' | 'partial' | 'unavailable'; evalUsd: number | null; mutateUsd: number | null }` on trial receipts from `production-deps.ts` (aggregating `evalSplit` `records[].tokenCost` and `agentService.runTraced` usage when reported). Preserve `1494 R7`: `costUsd` uses measured total only when `basis === 'measured'`, otherwise `fallbackCostUsd(caps)`.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Eval refuses before spending a fixture when the ladder cannot satisfy the stage (req: R1)
  Given a project whose agent config declares a single coder executor with unattested fsWrite/processSpawn
  And a pipeline whose implement stage declares requiresCapabilities {fsWrite: available, processSpawn: available}
  When `spur workflow eval --split tuning --json` runs
  Then it exits nonzero before creating any fixture task or worktree
  And the reported message names the stage, the selector it resolved, the elected/exhausted executor and the unmet axis

Scenario: AC2 — An attested ladder is not refused (req: R1)
  Given the AC1 project with the coder executor attesting both required axes
  When `spur workflow eval --split tuning` runs
  Then the preflight reports no failure and the fixture runs start

Scenario: AC3 — The run-start advisory sees a definition-default selector (req: R2)
  Given a workflow declaring vars.implementAgent: "auto" and an agent.run stage using ${vars.implementAgent} with requiresCapabilities
  When `spur workflow run <file>` starts with no --vars
  Then stderr carries one capability-preflight line naming the resolved executor, or the ladder-exhaustion message
  And the run's exit code and stdout are unchanged by the advisory

Scenario: AC4 — A cataloged agent.execution emits no drift warn and no generic row (req: R3)
  Given the system-event catalog contains agent.execution as a diagnostic redacted entry
  When a workflow run dispatches an agent that emits agent.execution
  Then no system_events.uncataloged warning is produced for it
  And no row with event_name agent.execution is written by the generic catch-all sink in a run with the diagnostic toggle off
  And `--json` stdout parses as JSON with every diagnostic line on stderr

Scenario: AC5 — Tier-excluded proposals are named in the cycle record (req: R4)
  Given a queued proposal targeting packages/domain/src/analytics/forensic-query.ts
  When a cycle runs
  Then its .spur/evolution/cycles/<runId>.json lists that proposal id under excludedTier3
  And no trial in that cycle used it

Scenario: AC6 — A receipt keeps the charge and adds measured evidence (req: R5)
  Given a trial whose tuning and holdout eval reports both carry priced records and whose mutate leg reported no usage
  When the trial receipt is written
  Then measuredCost.basis is partial with evalUsd set and mutateUsd null
  And costUsd still equals the 1494 R7 charge (measured-complete, else maxCostUsdPerCycle / maxTrialsPerCycle)
```

### Q&A

<!-- Clarifications, false positives, accepted risk, and triage decisions. -->

#### Q&A entry — 2026-12-01T00:28:53.724Z

- **Q1 (deferred — owner Robin):** should `AUTONOMY_TIER_RULES[2]` admit `packages/domain/src/analytics/**`? Evidence: 7 queued proposals target `forensic-query.ts`, 2 target `derived.ts` (2026-11-30 `.spur/spur.db`); Tier 2 means `shared-review` and is never auto-merged; Tier 3 currently also names `packages/config/**`, `**/security/**`, `tripwire.ts`, `autonomy-policy.ts`, `.github/workflows/**`, the constitution and `.env*` — none of which covers analytics queries. Proposed default: add the narrow `packages/domain/src/analytics/**` glob (read-only measurement queries), not `packages/domain/**`. Deferred because 1493 R2 froze the Tier-2 list and widening an autonomy table is an operator/ADR-scoped change; R4 ships the visibility regardless of the answer.
- **Q2 (closed):** the dogfood's "writes to stdout" attribution is wrong — the drift warn is on stderr (`apps/cli/src/output.ts:31-38`, `ts-utils/src/output.ts:30`), verified by probe. The finding's root cause (an uncataloged high-volume event family) is kept as R3; the fix is cataloging, not stream redirection.
- **Q3 (closed):** no partial cost is charged to a cap. 1494 R7 charges an unreported cost one cycle's share; R5 only adds measured *evidence* so the operator can see actual spend.
- **Q4 (closed):** two different fail policies for two contracts — the eval verb fails closed (it is a deliberate measurement run that would otherwise burn N fixtures), the run-start check stays advisory (0706 R5 already refuses the dispatch mid-run).
- **Q5 (closed):** the feature link is an operator decision; refine never writes `feature_id`. Suggested target: `I62` (RSI, backlog) — `I623`/`I624` are `done`, and a `done` owner blocks `todo` promotion. `L4.missing-feature-id` therefore stays as an accepted, reported advisory.
- **Q6 (closed):** at refine time the working tree carries uncommitted fixes for three other dogfood findings (`production-deps.ts`, `ratchet-runner.ts`, `composition-lint.ts`, plus `production-deps.test.ts`; single worktree, branch `main`). This task does not re-implement or revert them; the implementer starts from a tree where they are committed.

### Design

**1. Shared capability preflight (`packages/app/src/workflow/capability-preflight.ts`, R1 & R2):**
- Export `collectAgentStageRequirements(workflow, vars)` supporting both transition-flow/DAG (`nodes`) and state-machine (`states[].onEnter`) definitions. Merge `workflow.vars` defaults with runtime `vars` overrides before resolving `${vars.<name>}` templates on `action.options.agent`.
- Export `preflightAgentCapabilities(requirements, { executors, roles })` reusing `parseRequiresCapabilities`, `evaluateCapabilities`, and `capabilityDiagnostic` (`packages/app/src/services/capability-attestation.ts`) and the executor/role ladder (`packages/app/src/services/agent-resolver.ts`) when a selector is `auto` or a role name. Return structured failures `{ stage, selector, resolvedExecutor, diagnostic }`.
- `apps/cli/src/commands/workflow/run.ts:789-821`: replace the inline loop with `preflightAgentCapabilities`, writing each diagnostic to `context.output.error` (stderr) without changing exit code or stdout.
- `apps/cli/src/commands/workflow/eval.ts:79-86`: after `planEval(argv, context.cwd)` and before `evalPipeline(...)` (when `options.dryRun !== true`), load each planned pipeline definition and run `preflightAgentCapabilities`. On any failure, call `fail(formattedMessage, 1)` (emitting JSON error under `--json` or stderr under text mode) before any fixture task or worktree is created.

**2. System-event catalog entry for `agent.execution` (`packages/app/src/services/event-names.ts`, R3):**
- Add `agent.execution` to `SYSTEM_EVENT_CATALOG` under `source: 'agent'`, `tier: 'diagnostic'`, `persisted: false` (or `diagnostic`-gated), `streamed: false`, `payloadPolicy: 'redacted'`, and add its matching entry to the presenter map so `event-names.test.ts` parity checks pass.
- Verify in `apps/cli/tests/system-event-ledger.test.ts` that emitting `agent.execution` produces zero `system_events.uncataloged` warnings and zero generic rows when the diagnostic toggle is off.

**3. Tier-3 excluded proposal visibility (`packages/app/src/evolution/{rsi-loop-service,production-deps}.ts`, R4):**
- Extend `RsiCycleSummary` (`rsi-loop-service.ts:39-50`) with `excludedTier3?: string[]` (or `excludedTier3: string[]`, defaulting to `[]` when omitted by callers) and add optional `excludedTier3?: () => Promise<string[]>` (or return `{ eligible, excludedTier3 }` from a shared snapshot helper in `production-deps.ts` so `listProposals` is queried once per cycle).
- Do not modify `AUTONOMY_TIER_RULES` in `autonomy-policy.ts` unless Q1 is approved by Robin.

**4. Measured cost evidence on trial receipts (`packages/app/src/evolution/{ratchet-runner,production-deps}.ts`, R5):**
- Define `RatchetMeasuredCost = { basis: 'measured' | 'partial' | 'unavailable'; evalUsd: number | null; mutateUsd: number | null }` and optional `measureCostEvidence?: () => RatchetMeasuredCost` on `RatchetDeps`.
- In `production-deps.ts`, track per-trial `evalUsd` (sum of non-null `record.tokenCost` across tuning + holdout candidate evals, or `null` if any evaluated split has no priced records) and `mutateUsd` (from `agentService.runTraced` usage/cost if exposed, else `null`). Derive `basis`: `'measured'` when both legs are non-null, `'partial'` when exactly one is non-null, `'unavailable'` when both are `null`.
- In `ratchet-runner.ts`, include `measuredCost` in `writeReceipt(...)` on every terminal path; compute `costUsd` as `evalUsd + mutateUsd` only when `basis === 'measured'`, otherwise retain `deps.measureCostUsd?.() ?? fallbackCostUsd(deps.caps)` (`1494 R7`).

### Plan

- [ ] 1. Add `packages/app/src/workflow/capability-preflight.ts` with `collectAgentStageRequirements` + `preflightAgentCapabilities`, and its unit tests (declared-executor literal, `auto` selector resolved through the ladder, definition-default vars, unattested → failure message). (R1, R2)
- [ ] 2. Replace the inline 0777 loop in `apps/cli/src/commands/workflow/run.ts` with the helper; extend `apps/cli/tests/commands/workflow-preflight.test.ts` with the definition-default `auto` case and assert the advisory never changes the exit code. (R2)
- [ ] 3. Wire the fail-closed preflight into `apps/cli/src/commands/workflow/eval.ts` before `evalPipeline`; cover it in `apps/cli/tests/commands/workflow/eval.test.ts` (refusal creates no fixture; attested ladder proceeds). (R1)
- [ ] 4. Catalog `agent.execution` in `packages/app/src/services/event-names.ts` (+ presentation entry); assert catalog presence, no drift warn and no generic row in `packages/app/tests/services/event-names.test.ts` and `apps/cli/tests/system-event-ledger.test.ts`, and pure-JSON stdout in `apps/cli/tests/commands/workflow/eval.test.ts` or the preflight test. (R3)
- [ ] 5. Add `excludedTier3` to the cycle summary and the single-snapshot candidate filter; test in `packages/app/tests/evolution/rsi-loop-service.test.ts` and `production-deps.test.ts`. (R4)
- [ ] 6. Add `measureCostEvidence` / `measuredCost` to the trial receipt; test measured/partial/unavailable bases and unchanged `costUsd` fallback in `packages/app/tests/evolution/ratchet-runner.test.ts`. (R5)
- [ ] 7. Run `bun run spur-check` (focused while iterating, once at the end), then re-read `.spur/run/dogfood/20261130-1554-rsi-loop.md` and record in `## Review` which dogfood findings this task closed and which remain (commitLane/baseline/fail-closed are the tree's, Tier-2 widening is Q1).

Verification intent: AC1/AC2/AC3 are CLI-level (in-process `main()` harness); AC4 is ledger-level (in-memory SQLite); AC5/AC6 are unit-level on the evolution services. No AC depends on a live model dispatch — each one asserts the preflight and record paths, which is what fails today.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands/checks run, outcomes, coverage claim or N/A. -->

### Review

Post-implementation reflection — filled **after** the first fix round: what went wrong, what
remains to fix before closing, and any **back-issues** (new findings surfaced by the fix).

| Severity | File | Finding | Recommendation |
| -------- | ---- | ------- | -------------- |
| P1       |      |         |                |
| P2       |      |         |                |

### References

- Dogfood source: `.spur/run/dogfood/20261130-1554-rsi-loop.md` (live ledger) and `docs/dogfood/2026-11-30-rsi-loop-dogfood.md` (report); run `86b25f41-cf73-461c-966e-1aa4df253772`, dry-run `1657736b-9688-4b3b-a84e-58e70b0ddd7a`, HEAD `f8ddc8eb2`, `spur@0.4.52`, 7 findings, PARTIAL.
- Code anchors read during the refine: `packages/app/src/workflow/pipeline-eval.ts:857-982` (runEval/runOnce), `apps/cli/src/commands/workflow/run.ts:786-820` (0777 R4 advisory), `apps/cli/src/commands/workflow/eval.ts:36-110`, `packages/app/src/services/capability-attestation.ts:92,120,214`, `packages/app/src/services/agent-resolver.ts:912,925-946,967-977`, `packages/app/src/services/system-event-catch-all.ts:44,154-157`, `apps/cli/src/system-event-ledger.ts:59-64`, `apps/cli/src/output.ts:22-38`, `packages/app/src/services/event-names.ts:293-310,1704-1730`, `packages/app/src/evolution/{autonomy-policy.ts:88-95,rsi-loop-service.ts:41-135,production-deps.ts:75-92,215-227,299-301,380,447-460,ratchet-runner.ts:128-135,368}`.
- Queued-proposal evidence (2026-11-30, `.spur/spur.db` `evolution_proposals`): `packages/domain/src/analytics/forensic-query.ts` ×7, `packages/app/src/services/history-service.ts` ×6, `packages/domain/src/analytics/derived.ts` ×2; `system_events` holds 129 generic `agent.execution` rows.
- Related decisions/tasks: 0706 (capability attestation fail-closed), 0777 R4 (run-start advisory), 1493 R2 (Tier 2 list frozen), 1494 R7 (unreported cost = cycle share), 1486 (eval splits/pass rates), 0794 (catalog-open ingestion + catch-all).
- Features: `I62` RSI (backlog — suggested link), `I623`/`I624` (done; phase owners).

### History
