---
kind: design
title: Workflow-owned dogfood execution, mutation admission and evidence publication
status: proposed
created_at: 2026-12-20
updated_at: 2026-12-20
related: [H41, D67, D65, D66]
tags: [contract, workflow, dogfood]
---

# Workflow-owned dogfood execution, mutation admission and evidence publication

## 1. Decision and scope

The agent derives steps, manages retry and ledger state, mirrors reports, and is told to finalize on all exits. Phase 4 sets complete before validation and report mirroring; interruption can expose an uncertified complete report. The immediate detector repair covers review-session auto/triage, review triage, fixall/fixgha and installed aliases. The remaining workflow must consume the corrected gate rather than reproduce it.

| Alternative | Tradeoff |
| --- | --- |
| Improve prose alone | Small diff; execution guards and retry state still dependent on agent. |
| Deterministic service only | Good for isolated operations; lacks full durable execution and recovery. |
| Dedicated workflow with shared operations (selected) | Explicit states and guards, existing executor and receipts; additional integration cost. |

This design applies ADR-140 and ADR-115. No new engine or new public CLI verb is assumed. D67 is a prerequisite for shared operation decisions; do not duplicate its in-progress implementation.

## 2. Current evidence

- `plugins/sp/skills/dogfood-testing/SKILL.md:97`
- `plugins/sp/skills/dogfood-testing/SKILL.md:152`
- `plugins/sp/skills/dogfood-testing/SKILL.md:204`
- `apps/cli/src/commands/agent/dogfood.ts:28`
- `packages/app/src/services/dogfood/report.ts:223`

## 3. Proposed lifecycle and ownership

Keep the driver/testee authority boundary and execute the actual user-facing testee. Use a persisted dogfood-pipeline.yaml with dynamic step cursor and bounded per-step retry. Plan/derive semantic steps in one work item, freeze actual invocation/args and gate classification; testee execution/repair may be model work where necessary. The workflow driver uses the host executor exclusively. Its host work item pauses and returns control before running an actual testee as an independent top-level invocation, then resumes on an identity-pinned receipt. The nested-run guard in apps/cli/src/commands/workflow/run.ts:61-69 rejects descendant workflow launches. Testee --agent selects the testee executor only; omit it when unspecified or unsupported. No nested workflow run or automatic dispatch recursion; support existing safe step-split/observe semantics. Keep raw output/exit status, write run-scoped ledger after each step attempt, guard workspace drift, freeze tracked mirror during proof windows, stage and certify final report content before per-file atomic replacement, then record a terminal receipt only after both live and tracked report paths read back with matching digests; incomplete publication remains resumable. A complete report can contain unresolved testee failures. Preserve default 2, explicit retry for mutating/pipeline testees, --max-retry 0 driver-only and every current flag. Broaden command-aware mutation classification for verified omitted modes and aliases (dev-unit, dev-simplify, dev-debug, dev-gtd, dev-run, dev-verify, dev-feature-change --apply, dev-gitmsg --commit and dev-pr-review fix). Baseline confirms actual flag-dependent behavior; unknown shell operations require acknowledgement when mutation cannot be ruled out. Preserve task 1655 and legacy gate diagnostics; classify heavyweight advisories independently. Optimize by reusing actual gate/trace evidence and not driving implement-heavy testees repeatedly.

Workflow controls deterministic preflight, guard results, bounded retries, persisted work items and evidence, terminal classification and final reporting. The skill owns semantic reasoning and authorized scoped edits. Separate author/independent certifier; consolidate compatible model work; run long deterministic checks outside model calls. Reuse current workflow resolution and source-local CLI. Do not allow model assertions, missing output or stale receipt to publish success. Preserve existing command semantics and explicit authorization.

The existing report validator checks shape and declared execution counts. A running status, partial derived plan, duplicate step label or mismatched report_path can still pass its legacy validation. Preserve that interface and add a workflow certification check against frozen stable step IDs, current run identity, actual attempt evidence and both reserved report paths. Reserve report names with a collision-safe suffix, retain them on resume, and never infer a provider cost from textual estimates. Track per-path content fingerprints for already-dirty and newly changed files, excluding only explicitly attributed changes. The live ledger remains authoritative throughout the proof window; defer tracked mirroring until proof-sensitive actions finish. Persist recovery state for interrupted publication without claiming a two-file atomic transaction.

## 4. Command and skill quality

Keep the existing public command, selectors, defaults, aliases and execution-surface behavior. Thin entry resolves existing flags and invokes host run/continue. Testee invocation uses its own supported execution surface; observe derived steps from actual traces, invoke the real testee once per authorized attempt, and read existing chained-leg evidence only under --chain-follow. Semantic skills document work item role, exact inputs and outputs, scope, focused diagnosis, fallback, residual blockers and validation evidence. Remove duplicated orchestration prose, fix contradictory stop and retry instructions. Distinguish observe-only and mutating modes; preserve existing independent review and pipeline leaf callers. Use typed outputs where existing schemas permit, fail closed on malformed or missing output. No speculative options or new model calls absent a measured requirement.

## 5. Verification and adoption

Before migration pin and execute the actual legacy direct command, real installed adapter/CLI and fixture inputs. Record the baseline in docs/reports/workflow-owned-dogfood-baseline.md and .spur/run/H41-baseline/; publish matched candidate evidence in docs/reports/workflow-owned-dogfood-adoption.md. Source fixtures exercise actual workflow engine and deterministic service/CLI with controlled external/model outcomes, not a mock of the guard being tested. Measure matched healthy and recovery cases, actual gate invocations, model calls, elapsed, available tokens/cost; unknown metrics remain unknown. Require no false success, no skipped required gate, no duplicate unchanged gate or side effect, current evidence and parity of authorized behavior. Use existing workflow validation, dry-run, composition budget, plugin smoke, bundle and task-local project checks; feature verification after all tasks close. No global adapter install, external write or release in this scope.

## 6. Delivery sequence

1. Freeze dogfood baseline, admission and ledger contracts — Audit corrected dogfood gate, report validator, testee selector, flags, report schema, proof windows and run identity. Freeze fixtures with actual CLI history/output, reproduce interruption/complete publication gap, distinguish driver versus testee mutation, preserve existing legacy aliases and no unsupported claim.
2. Compose dogfood workflow and guarded ledger publication — Build canonical dogfood-pipeline.yaml using existing host receipt and command.gate; freeze ordered step list, cursor, attempt/failure counters, status and run artifacts, scope/drift gate, real testee outcome, bounded reentry, per-file atomic publication using existing validate-report service and frozen-plan/identity/dual-readback certification. Independent inspectable aborted result and no rerun of committed steps.
3. Refine dev-dogfood command and semantic driver skills — Preserve command signatures and testee --agent ownership, observe-only/fix default and mutation warnings, supported shell/skill/slash cases. Clarify skill work items, input/output schema, evidence limits, proof window, stop/resume and no duplicate runs. Reuse workflow engine and avoid recursive testee dispatch.
4. Validate dogfood workflow parity, failure recovery and measured cost — Run baseline/candidate matched fixtures and actual temporary installed adapter, including malformed report, interruption, drift, mutation acknowledgement and retry cap. Confirm zero false complete, no duplicate testee writes or duplicate full gates. Validate workflow, command, plugin smoke, bundle and project gate; record comparative report.

Detailed task requirements and evidence criteria are owned by feature H41's task corpus. Task 1655 is complete. Task 1638 is independent of D67 and ready for baseline capture. Tasks 1639–1641 require the actual landed D67 task 1637 contract and preceding H41 artifacts; re-audit those premises before implementation. Planning only; implementation handoff remains manual.

## 7. Landed contract — task 1639

Task 1639 lands the deterministic halves of the dogfood workflow without activating the command
(1640 owns command/skill parity):

- **Workflow (`config/workflows/dogfood-pipeline.yaml`, generated twin `apps/cli/config/workflows/dogfood-pipeline.yaml`).**
  `preflight → plan → select → execute → diagnose → (repair → select) → monitor → next → finalize →
  publish → done | aborted | blocked`. `executor=host` is enforced in `preflight` (a non-host driver
  is terminal `blocked`). `execute` and `repair` are the only two host work items (roles `reviewer` /
  `coder`); each work item's `expectFile` is its attempt receipt under
  `.spur/run/<runId>-dogfood-attempts/`. No shell starts another workflow or clears
  `SPUR_WORKFLOW_RUN_ACTIVE`.
- **Hidden transport (`spur agent dogfood-run --action …`).** One hidden verb (`apps/cli/src/commands/agent/dogfood.ts`)
  over `packages/app/src/services/dogfood/workflow-cli.ts` and `workflow.ts`: `preflight`, `plan`,
  `select`, `settle`, `decide`, `repair-start`, `repair-result`, `monitor`, `next`, `finalize`,
  `publish`. Each action writes its route token under `.spur/run/<runId>-dogfood-<state>-route.txt`;
  the YAML transitions read that route, so a routed abort is a terminal state, not an engine step
  failure.
- **Frozen plan + reservation.** `.spur/run/<runId>-dogfood-plan.json` (schema `dogfood-plan/v1`)
  freezes testee, classification, testee-scoped agent (omitted forwards nothing), effective
  `maxRetry` (explicit wins; default 2 only when the gate allowed the run), the derived step IDs
  (`s1` execute; optional non-executable `o1` chained-leg observation with `chainFollow` + `--next`),
  admission result, advisory and `reservedPaths` (`live = .spur/run/dogfood/<runId>.md`, report =
  first free `docs/dogfood/<date>-<slug>[-N]-dogfood.md`). Re-entry returns the frozen plan; a
  same-day slug collision gets the next suffix. Exclusive reservation claims prevent concurrent
  runs from choosing the same path. Admission is re-evaluated for the actual frozen testee and
  retry policy, and the plan digest is recomputed on load.
- **Cursor/attempt ledger.** `.spur/run/<runId>-dogfood-state.json` (schema `dogfood-state/v1`) plus
  per-attempt receipts; attempts start at 1 and are capped at `1 + maxRetry` driver repairs. Each
  attempt records the before/after **content-aware** workspace snapshot (HEAD + porcelain entries
  + per-path content hash — the baseline-1638 porcelain-only blind spot on already-dirty paths is
  covered), its delta attributed to `testee` or `driver-repair`, `noProgress` and the outcome.
  An `unknown` outcome is never retried (settles `UNRESOLVED` + `-dogfood-unknown.json`); an empty
  repair or skipped execution settles `UNRESOLVED`; external changes between attempts become
  `drift:external` rows, including changes to HEAD. Exclusive attempt claims prevent reopening an
  uncertain attempt; recorded outcomes cannot be overwritten.
- **Candidate + certification.** `finalize` builds the @1.2 report from the frozen plan and ledger
  (six sections, footer, unknown cost rows, drift rows excluded from cardinality), writes only the
  live ledger `.spur/run/dogfood/<runId>.md` + staging candidate, validates it with the legacy
  `validateReport` and writes `.spur/run/<runId>-dogfood-report-cert.json` (schema
  `dogfood-report-cert/v1`: all steps settled, unique IDs, run id identity, reserved paths match,
  honest cost, candidate digest and identity-checked attempt-ledger digest).
- **Guarded publication.** `publish` writes `.spur/run/<runId>-dogfood-publication-intent.json`,
  atomically replaces each file (per-file temp + rename), then reads both back and writes
  `.spur/run/<runId>-dogfood-publication-receipt.json` only when both digests equal the certified
  candidate (schema `dogfood-publication/v1`, `readback: identical`). `proofWindow: open` freezes the
  tracked mirror (`mirror-sync-pending`, live + intent only, resumable when closed); an unknown
  window, a candidate that drifted since finalize, an intent digest mismatch, a readback mismatch
  workspace drift after certification or an ambiguous task sink never claims completion. The
  optional `--task` sink persists an exclusive intent before dispatch, so interrupted or ambiguous
  creates are never retried. The sink creates a review-template task without model preparation,
  writes the findings in Background via `spur task update`, and checks the task before completion.
  Completion requires the staged bytes, ledger proof and both readbacks.
- **Admission extension (`pipeline-detect.ts`).** Confirmed residual mutation modes
  (`dev-unit`, `dev-simplify`, `dev-debug`, `dev-gtd`, `dev-feature-change --apply`,
  `dev-gitmsg --commit/--squash`, `dev-pr-review fix`) and installed `sp-*` / batch-scope aliases
  now classify; 1655 messages/precedence and read-only negatives are unchanged. Arbitrary shell
  invocations whose mutation the token classifier cannot rule out are `unclassifiedMutation`
  (`UNCLASSIFIED_MUTATION_REFUSE_MESSAGE`) and require the explicit retry acknowledgement; known
  read-only markers (`--help`, `--version`, `--dry-run`) and normal read-only forms stay admitted.
  Outer argv normalization (`-max-retry` → `--max-retry`) applies to the driver argv only; an inner
  `--max-retry` inside the testee string never satisfies the outer gate.
- **Fixtures/tests.** `packages/app/tests/services/dogfood/admission-residual.test.ts`,
  `packages/app/tests/services/dogfood/dogfood-run.test.ts`,
  `packages/app/tests/workflow/dogfood-pipeline.test.ts` (structural + actual engine host runs on a
  temporary git project: healthy, chain-follow N/A, unknown outcome, proof-window abort + resumable
  publish, refused admission, non-host blocked). Command/skill parity landed in 1640
  (`docs/design/dev-agent-flag-and-dogfood-skill.md` § Task 1640 amendment; `plugins/sp/commands/dev-dogfood.md`
  routes `dogfood-pipeline.yaml` through the host run/continue wrapper).
