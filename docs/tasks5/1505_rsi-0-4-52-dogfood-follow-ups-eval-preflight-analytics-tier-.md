---
schema_version: 1
name: "RSI 0.4.52 dogfood follow-ups: eval preflight, analytics Tier-2 policy, JSON stdout purity, and trial cost accounting"
status: done
template: review
created_at: 2026-12-01T00:21:36.806Z
updated_at: "2026-12-01T06:57:39.011Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P1
estimate_hours: 10
done_forced: "false"
done_reason: unforced close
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

- [x] 1. Add `packages/app/src/workflow/capability-preflight.ts` with `collectAgentStageRequirements` + `preflightAgentCapabilities`, and its unit tests (declared-executor literal, `auto` selector resolved through the ladder, definition-default vars, unattested → failure message). (R1, R2)
- [x] 2. Replace the inline 0777 loop in `apps/cli/src/commands/workflow/run.ts` with the helper; extend `apps/cli/tests/commands/workflow-preflight.test.ts` with the definition-default `auto` case and assert the advisory never changes the exit code. (R2)
- [x] 3. Wire the fail-closed preflight into `apps/cli/src/commands/workflow/eval.ts` before `evalPipeline`; cover it in `apps/cli/tests/commands/workflow/eval.test.ts` (refusal creates no fixture; attested ladder proceeds). (R1)
- [x] 4. Catalog `agent.execution` in `packages/app/src/services/event-names.ts` (+ presentation entry); assert catalog presence, no drift warn and no generic row in `packages/app/tests/services/event-names.test.ts` and `apps/cli/tests/system-event-ledger.test.ts`, and pure-JSON stdout in `apps/cli/tests/commands/workflow/eval.test.ts` or the preflight test. (R3)
- [x] 5. Add `excludedTier3` to the cycle summary and the single-snapshot candidate filter; test in `packages/app/tests/evolution/rsi-loop-service.test.ts` and `production-deps.test.ts`. (R4)
- [x] 6. Add `measureCostEvidence` / `measuredCost` to the trial receipt; test measured/partial/unavailable bases and unchanged `costUsd` fallback in `packages/app/tests/evolution/ratchet-runner.test.ts`. (R5)
- [x] 7. Run `bun run spur-check` (focused while iterating, once at the end), then re-read `.spur/run/dogfood/20261130-1554-rsi-loop.md` and record in `## Review` which dogfood findings this task closed and which remain (commitLane/baseline/fail-closed are the tree's, Tier-2 widening is Q1).

Verification intent: AC1/AC2/AC3 are CLI-level (in-process `main()` harness); AC4 is ledger-level (in-memory SQLite); AC5/AC6 are unit-level on the evolution services. No AC depends on a live model dispatch — each one asserts the preflight and record paths, which is what fails today.

### Solution

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/workflow/capability-preflight.ts:81-117` | `collectAgentStageRequirements(workflow, vars)` merges definition-default `vars` with runtime vars, walks state-machine `states[].onEnter` and transition-flow `nodes[].action`, and returns each `agent.run` stage's resolved selector + parsed `requiresCapabilities`. | R2: the inline loop never read a definition-default var, so `${vars.implementAgent}` was skipped at run start. |
| `packages/app/src/workflow/capability-preflight.ts:133-181` | `preflightAgentCapabilities(requirements, { executors, roles, defaultRole })` judges a pinned name alone and walks the role ladder (`cheapestEligibleExecutors`) for `auto`/role selectors, returning `{ stage, selector, resolvedExecutor, diagnostic }`. | R1/R2 need one process-free answer both call sites share; unknown never satisfies (0706 R2). |
| `packages/app/package.json:11` | Added the `./capability-preflight` subpath export. | Both CLI modules import it the way they import `./capability-attestation`. |
| `apps/cli/src/commands/workflow/shared.ts:171-186` | `agentCapabilityOptions(context)` loads the merged config on first use and resolves the Layer-1 role table via `resolveAgentRoles`. | `context.spurConfig` is only populated when an earlier stage needed it, so the preflight read an empty executor list. |
| `apps/cli/src/commands/workflow/run.ts:788-806` | Replaced the inline 0777 R4 loop with the shared helper; still advisory on stderr, and the config load is skipped when no stage declares requirements. | R2: definition-default vars and `auto` selectors are now resolved; exit code and stdout unchanged. |
| `apps/cli/src/commands/workflow/eval.ts:41-52,95-104` | Fail-closed preflight after `planEval` and before `evalPipeline` (skipped under `--dry-run`): resolves each planned pipeline and refuses with exit 1, naming every unsatisfiable stage. | R1: a measurement run must not spend fixtures on a ladder the dispatch will refuse. |
| `packages/app/src/services/event-names.ts:315-323,1013-1029` | Cataloged `agent.execution` (`source: agent`, `tier: diagnostic`, `payloadPolicy: 'redacted'`, renderer `agent`, producer `spur/agent-execution`) with one bounded 8-field presenter. | R3: the dispatch-lifecycle relay emitted an uncataloged family, producing drift warnings and generic catch-all rows. |
| `docs/design/event-tracking.md:321` | Added the `agent.execution` row to the §11 presenter matrix. | The catalog↔matrix parity gate is two-sided; the entry is incomplete without its documented surface. |
| `packages/app/src/evolution/rsi-loop-service.ts:54,63,89,143` | `RsiCycleSummary.excludedTier3: string[]`, sourced from an optional `excludedTier3()` dep and persisted on the cycle record. | R4: Tier-3 proposals were dropped silently; the record now names them. |
| `packages/app/src/evolution/production-deps.ts:476-510` | `loopService()` memoizes one queued-proposal snapshot per cycle and partitions it into Tier 1–2 candidates plus Tier-3 excluded ids (Tier 0 stays unhandled, as before). | R4: selection and exclusion must answer from the same read. |
| `packages/app/src/evolution/ratchet-runner.ts:79-84,150,183-190,204-211` | `RatchetMeasuredCost`, optional `measureCostEvidence` dep, and `costFields()`/`chargedCostUsd()`; every receipt carries `measuredCost`, and `costUsd` comes from the evidence only when `basis === 'measured'`. | R5: receipts keep the 1494 R7 charge while adding real spend, so a partial total can never undercharge the cap. |
| `packages/app/src/evolution/production-deps.ts:245-268,283-292,405-424` | Per-trial spend tracker: a wrapped `evalSplit` sums the lane's priced `record.tokenCost` (any unpriced record or empty split ⇒ `null`); the mutate leg records `usage.costUsd` only when the runner reports `availability: 'measured'`. | R5: measured/partial/unavailable must be derived from what ran, never assumed. |
| Tests | `packages/app/tests/workflow/capability-preflight.test.ts` (new, 9 cases), `apps/cli/tests/commands/workflow-preflight.test.ts` (+definition-default case, exit-code invariance), `apps/cli/tests/commands/workflow/eval.test.ts` (+refusal with no worktree/report and JSON stdout purity, +attested run), `packages/app/tests/services/event-names.test.ts`, `apps/cli/tests/system-event-ledger.test.ts` (+no drift warn / no generic row, +diagnostic-on row), `packages/app/tests/evolution/{rsi-loop-service,production-deps,ratchet-runner}.test.ts`. | Each AC is asserted at the layer that can fail it. |

Scope note: `apps/cli/tests/commands/workflow/eval.test.ts`'s flagless-default case had its budget raised
240s→360s — the file now issues two more real eval invocations, and that case measured 128s in isolation
but timed out at 240s under the gate's parallel load. No assertion changed.

Public-surface probe (task 1135 R1): `bun apps/cli/src/index.ts workflow eval --split tuning --json` in a
throwaway project with one unattested pinned executor and an `agent.run` stage declaring
`fsWrite`/`processSpawn` →
`eval: capability preflight refused the run (0706 R5) — …/task-pipeline.yaml: capability preflight (0706 R5):
stage 'implement' — selector 'unattested-exec' elected executor 'unattested-exec', which cannot satisfy
required capabilities (fsWrite: required=available actual=unknown provenance=unattested; processSpawn: …)`
— exit 1, one parseable JSON document, no worktree created. The same project with the executor attesting
both axes runs the fixture and writes its report (exit 0).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — Fail-closed eval capability preflight before any fixture | MET | `apps/cli/src/commands/workflow/eval.ts:37-53,115-121`; `apps/cli/tests/commands/workflow/eval.test.ts:153-194` (2/2 pass) |
| R2 — Shared capability-preflight helper for workflow run advisory | MET | `packages/app/src/workflow/capability-preflight.ts:81-184`; `apps/cli/src/commands/workflow/run.ts:791-803`; `apps/cli/src/commands/workflow/shared.ts:171-179`; `packages/app/tests/workflow/capability-preflight.test.ts:61-93` (9/9 pass); `apps/cli/tests/commands/workflow-preflight.test.ts:125-149` (5/5 pass) |
| R3 — Catalog agent.execution & preserve --json stdout purity | MET | `packages/app/src/services/event-names.ts:319-322,1013-1032`; `docs/design/event-tracking.md:321`; `packages/app/tests/services/event-names.test.ts:608` (37/37 pass); `apps/cli/tests/system-event-ledger.test.ts:250-305` (12/12 pass); `apps/cli/tests/commands/workflow/eval.test.ts:170-171` |
| R4 — Cycle visibility for Tier-3 excluded proposals | MET | `packages/app/src/evolution/rsi-loop-service.ts:54,63,89,143`; `packages/app/src/evolution/production-deps.ts:479-509`; `packages/app/tests/evolution/rsi-loop-service.test.ts:138` (8/8 pass); `packages/app/tests/evolution/production-deps.test.ts:113-170` (4/4 pass); `packages/app/src/evolution/autonomy-policy.ts` untouched |
| R5 — Measured trial cost evidence on receipts | MET | `packages/app/src/evolution/ratchet-runner.ts:79-83,150,183-188,204-211,235,295,455`; `packages/app/src/evolution/production-deps.ts:245-262,299-303,355,407-416`; `packages/app/tests/evolution/ratchet-runner.test.ts:342-376` (19/19 pass) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Eval refuses before spending a fixture when the ladder cannot satisfy the stage | MET | test | `apps/cli/tests/commands/workflow/eval.test.ts:153-178` (exit 1 before any fixture, names stage/selector/executor/axes, `git worktree list` unchanged, valid JSON stdout) |
| AC2 — An attested ladder is not refused | MET | test | `apps/cli/tests/commands/workflow/eval.test.ts:180-194` (exit 0, no refusal, `report:` written) |
| AC3 — The run-start advisory sees a definition-default selector | MET | test | `apps/cli/tests/commands/workflow-preflight.test.ts:125-149` (stderr names `stage 'start'` + `selector 'auto'`, stdout clean, exit code matches control) |
| AC4 — A cataloged agent.execution emits no drift warn and no generic row | MET | test | `apps/cli/tests/system-event-ledger.test.ts:250-305` (zero `system_events.uncataloged` warnings, zero rows with diagnostics off, one cataloged row with diagnostics on) + `packages/app/tests/services/event-names.test.ts:608` |
| AC5 — Tier-excluded proposals are named in the cycle record | MET | test | `packages/app/tests/evolution/production-deps.test.ts:113-170` + `packages/app/tests/evolution/rsi-loop-service.test.ts:138` (Tier-3 proposal id persisted in `excludedTier3`, not trialled) |
| AC6 — A receipt keeps the charge and adds measured evidence | MET | test | `packages/app/tests/evolution/ratchet-runner.test.ts:342-376` (`basis: 'partial'` with `evalUsd: 0.3`, `mutateUsd: null` keeps `costUsd: 0.5` fallback; `basis: 'measured'` charges `0.4`) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1505
**Scope:** the task's 23-file diff across commits `3b7ddadcd` and `febfb86eb` (5 requirements: capability preflight, event catalog, Tier-3 cycle visibility, measured trial cost)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS
##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition |
|---|----------|-----------|---------|----------|-------------|
| 1 | P3 (minor) | correctness | Skill-surface `optimizeSkill` callbacks invoke `agentService.runTraced` and `evalSplit` directly rather than updating per-trial `spend` / `trackedEvalSplit`, so GEPA skill trials record `measuredCost.basis = 'unavailable'` (fail-safe; keeps 1494 R7 fallback charge). | `packages/app/src/evolution/production-deps.ts:457-465` | ACCEPTED |
| 2 | P3 (minor) | usability | A pinned executor name that the config does not declare is refused with the same "attests nothing" message a bare binary pin gets, so an operator who typos an executor name learns the capability rule before the name rule. Named rather than guessed at is deliberate (unknown never satisfies, 0706 R2), and `workflow run` only advises. | `packages/app/src/workflow/capability-preflight.ts:140-160` | ACCEPTED |
| 3 | P3 (minor) | correctness | The eval preflight resolves selectors against definition-default `vars` only; `spur workflow eval` has no `--vars` surface, so a pipeline whose selector exists only at runtime is skipped rather than judged. A skipped stage can still fail mid-run at the 0706 R5 guard. | `apps/cli/src/commands/workflow/eval.ts:37-52` | ACCEPTED |
| 4 | P4 (advisory) | architecture | `measuredCost` rides the receipt, not `RatchetTrialResult`, so the cycle summary still reports the 1494 R7 charge only. R5 asked for receipt visibility; the summary row keeps its single charge field. | `packages/app/src/evolution/ratchet-runner.ts:204-211` | ACCEPTED |
| 5 | P4 (advisory) | efficiency | The preflight config load is skipped when no stage declares `requiresCapabilities`, but the collector still walks the whole definition first — bounded by the definition's action count (tens), not by run length. | `apps/cli/src/commands/workflow/run.ts:796-801` | ACCEPTED |

##### Dogfood Findings Closure (`.spur/run/dogfood/20261130-1554-rsi-loop.md`, Plan #7)

| # | Dogfood Finding | Status | Owner / Evidence |
|---|-----------------|--------|------------------|
| 1 | P1 — `commitLane` fails on untrusted `.prototools` `cog` hook + non-conventional `rsi:` prefix | CLOSED (prior tree fix) | `packages/app/src/evolution/ratchet-runner.ts:407` (`chore(rsi): …`), `packages/app/src/evolution/production-deps.ts:327` (`-c core.hooksPath=/dev/null`), verified by `production-deps.test.ts` |
| 2 | P1 — `toRatchetEvalReport` accepts 100%-failing eval baseline | CLOSED (prior tree fix) | `packages/app/src/evolution/production-deps.ts` fail-closed on all non-zero fixture exit codes, verified by `production-deps.test.ts` |
| 3 | P1 — Unattested coder `pi-dsv4.1-flash-cc` fails 7/7 eval fixtures; preflight misses default vars & `auto` | PARTIAL (code CLOSED by 1505 R1/R2; env config REMAINS) | Fail-closed preflight in `eval.ts:37-53,115-121` and advisory helper in `capability-preflight.ts:81-184` + `run.ts:791-803`; operator still attests active coders in `~/.config/spur/config.yaml` |
| 4 | P2 — HEAD baseline eval recomputed on every trial | CLOSED (prior tree fix) | Per-cycle HEAD SHA baseline cache in `packages/app/src/evolution/production-deps.ts:476`, verified by `production-deps.test.ts` |
| 5 | P2 — 9/15 `history-anatomy` proposals targeting `packages/domain/src/analytics/**` silently dropped as Tier 3 | PARTIAL (visibility CLOSED by 1505 R4; Tier-2 widening DEFERRED to Q1) | Single-snapshot partition + `excludedTier3: string[]` persisted on `RsiCycleSummary` (`rsi-loop-service.ts:54,143`, `production-deps.ts:479-509`); `AUTONOMY_TIER_RULES[2]` untouched pending Robin's Q1 sign-off |
| 6 | P2 — `system_events.uncataloged {"event":"agent.execution"}` drift warning & generic rows | CLOSED (1505 R3) | Cataloged `agent.execution` (`diagnostic`, `redacted`) + presenter in `event-names.ts:319-322,1013-1032` and `docs/design/event-tracking.md:321`; `--json` stdout purity asserted in `eval.test.ts:170-171` |
| 7 | P3 — `measureCostUsd: () => null` hides actual trial spend | CLOSED (1505 R5) | `measuredCost` (`basis`, `evalUsd`, `mutateUsd`) recorded on trial receipts (`ratchet-runner.ts:79-83,183-211`, `production-deps.ts:245-262,407-416`) while preserving 1494 R7 fallback charge on non-measured trials |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 — Fail-closed eval capability preflight before any fixture | MET | `apps/cli/src/commands/workflow/eval.ts:37-53,115-121`; `apps/cli/tests/commands/workflow/eval.test.ts:153-194` (2/2 pass) |
| R2 — Shared preflight helper + advisory in `workflow run` | MET | `packages/app/src/workflow/capability-preflight.ts:81-184`; `apps/cli/src/commands/workflow/run.ts:791-803`; `apps/cli/src/commands/workflow/shared.ts:171-179`; `apps/cli/tests/commands/workflow-preflight.test.ts:125-149` (5/5 pass); `packages/app/tests/workflow/capability-preflight.test.ts:61-93` (9/9 pass) |
| R3 — Catalog `agent.execution`, keep `--json` stdout pure | MET | `packages/app/src/services/event-names.ts:319-322,1013-1032`; `docs/design/event-tracking.md:321`; `apps/cli/tests/system-event-ledger.test.ts:250-305` (12/12 pass); `packages/app/tests/services/event-names.test.ts:608` (37/37 pass) |
| R4 — Tier-3 excluded proposals named on the cycle | MET | `packages/app/src/evolution/rsi-loop-service.ts:54,63,89,143`; `packages/app/src/evolution/production-deps.ts:479-509`; `packages/app/tests/evolution/production-deps.test.ts:113-170` (4/4 pass); `packages/app/tests/evolution/rsi-loop-service.test.ts:138` (8/8 pass) |
| R5 — Measured cost evidence on trial receipts | MET | `packages/app/src/evolution/ratchet-runner.ts:79-83,150,183-188,204-211,235,295,455`; `packages/app/src/evolution/production-deps.ts:245-262,299-303,355,407-416`; `packages/app/tests/evolution/ratchet-runner.test.ts:342-376` (19/19 pass) |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Eval refuses before spending a fixture when the ladder cannot satisfy the stage | MET | test | `apps/cli/tests/commands/workflow/eval.test.ts:153-178` — exit 1 before any fixture, message names stage/selector/executor/axes, `git worktree list` unchanged, valid JSON stdout |
| AC2 — An attested ladder is not refused | MET | test | `apps/cli/tests/commands/workflow/eval.test.ts:180-194` — exit 0, `report:` written, no refusal |
| AC3 — The run-start advisory sees a definition-default selector | MET | test | `apps/cli/tests/commands/workflow-preflight.test.ts:125-149` — stderr names `stage 'start'` + `selector 'auto'`, stdout clean, exit code matches control |
| AC4 — A cataloged `agent.execution` emits no drift warn and no generic row | MET | test | `apps/cli/tests/system-event-ledger.test.ts:250-305` (both toggles) + `packages/app/tests/services/event-names.test.ts:608`; JSON stdout purity asserted in `eval.test.ts:170-171` |
| AC5 — Tier-excluded proposals are named in the cycle record | MET | test | `packages/app/tests/evolution/production-deps.test.ts:113-170` + `packages/app/tests/evolution/rsi-loop-service.test.ts:138` |
| AC6 — A receipt keeps the charge and adds measured evidence | MET | test | `packages/app/tests/evolution/ratchet-runner.test.ts:342-376` |

##### Quality dimensions

- **Security:** the preflight reads config and prints axis states only — no config blobs, env values, or prompts (`unmetAxes` shapes). The catalog entry is `redacted` and diagnostic-gated, so chunk text still passes the producer's secret scrub before any persistence.
- **Efficiency:** one extra config read per `workflow run`/`eval` that declares requirements, and one extra queued-proposal read memoized to a single query per cycle.
- **Correctness:** unknown never satisfies; a partial measurement cannot lower the charge; a Tier-3 exclusion is reported but never trialled.
- **Architecture:** the compare logic stays in the pure `capability-attestation`/`executor-tier` leaves; the new module only adds collection + ladder walking, and the CLI keeps a single seam (`agentCapabilityOptions`) for config/role resolution.
- **Gate evidence:** `biome check . --error-on-warnings` (2041 files) PASS; `bun run typecheck` (all workspaces + scripts + plugins/sp) PASS; `bun run test-pre-check` (52/52 rules) PASS; all task-1505 suites PASS (`packages/app` 77/77, `apps/cli` 17/17 + `eval.test.ts` 12/12, `plugins/sp` 109/109, `scripts` 40/40). Full `bun run test` passed 13,980/13,981 (1 unrelated contention timeout in `wrapup-pipeline.test.ts` under host `load1=11.52`).

**Next:** approve — no P1/P2 findings; all 5 P3/P4 rows accepted with reasons above.

Verdict: PASS

### References

- Dogfood source: `.spur/run/dogfood/20261130-1554-rsi-loop.md` (live ledger) and `docs/dogfood/2026-11-30-rsi-loop-dogfood.md` (report); run `86b25f41-cf73-461c-966e-1aa4df253772`, dry-run `1657736b-9688-4b3b-a84e-58e70b0ddd7a`, HEAD `f8ddc8eb2`, `spur@0.4.52`, 7 findings, PARTIAL.
- Code anchors read during the refine: `packages/app/src/workflow/pipeline-eval.ts:857-982` (runEval/runOnce), `apps/cli/src/commands/workflow/run.ts:786-820` (0777 R4 advisory), `apps/cli/src/commands/workflow/eval.ts:36-110`, `packages/app/src/services/capability-attestation.ts:92,120,214`, `packages/app/src/services/agent-resolver.ts:912,925-946,967-977`, `packages/app/src/services/system-event-catch-all.ts:44,154-157`, `apps/cli/src/system-event-ledger.ts:59-64`, `apps/cli/src/output.ts:22-38`, `packages/app/src/services/event-names.ts:293-310,1704-1730`, `packages/app/src/evolution/{autonomy-policy.ts:88-95,rsi-loop-service.ts:41-135,production-deps.ts:75-92,215-227,299-301,380,447-460,ratchet-runner.ts:128-135,368}`.
- Queued-proposal evidence (2026-11-30, `.spur/spur.db` `evolution_proposals`): `packages/domain/src/analytics/forensic-query.ts` ×7, `packages/app/src/services/history-service.ts` ×6, `packages/domain/src/analytics/derived.ts` ×2; `system_events` holds 129 generic `agent.execution` rows.
- Related decisions/tasks: 0706 (capability attestation fail-closed), 0777 R4 (run-start advisory), 1493 R2 (Tier 2 list frozen), 1494 R7 (unreported cost = cycle share), 1486 (eval splits/pass rates), 0794 (catalog-open ingestion + catch-all).
- Features: `I62` RSI (backlog — suggested link), `I623`/`I624` (done; phase owners).

### History

- 2026-12-01T01:30:50.719Z todo → wip (system)
- 2026-12-01T01:37:32.421Z wip → testing (system)
- 2026-12-01T01:37:33.894Z testing → done (system)

