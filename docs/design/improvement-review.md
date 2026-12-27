---
kind: design
title: Improvement Review evidence and approval routing
status: current
created_at: 2026-12-08
updated_at: 2026-12-26
related: [I627, I622, I626]
tags: [contract, workflow, improvement]
---

# Improvement Review evidence and approval routing

## 1. Issue and scope

Improvement Review turns validated reports into an accountable operator handoff. The reusable skill
and thin command consume history-anatomy, artifact audits or other named evidence producers.
History-anatomy remains the history interpreter; the proposal ledger and SIM retain their owners.
The retired RSI mutation cycle stays retired. No public Spur verb, dependency or optimizer is added.

## 2. Ownership and flow

The workflow uses existing workflow/task transports. Application logic lives in
`packages/app/src/services/improvement-review.ts`; the builtin is a thin transport. Host work items
perform triage, planning and approval. Native actions seal plans, apply exact content, execute checks,
link active work and create one non-empty meta intake task for remaining accepted work.

The sequence is prepare → optional gap reconciliation → plan → seal → approval → decide → claim →
native apply → task handoff → finalize. A host executor is mandatory; an unattended override fails
before agent dispatch. Each host step has a pure slash entry and the skill owns its instructions.

## 3. Evidence, state and approval

Inputs are reportPath, source, optional sidecarPath and optional feature. For history, an omitted
report path uses the same resolvePaths default as history-anatomy: docs/report and its local date.
Published history provenance requires validation time and run identity. Generic producer identities
use the typed proposal field contract without broadening the evolution ledger's accepted sources.

Receipts under `.spur/memory/improvement-reviews/ir-<digest>.json` retain the report snapshot and hash,
action identities, decisions, sealed plans and native results. A missing/malformed sidecar produces
needs-triage with actual retained evidence. A validated empty array completes with no task. Rejected,
deferred, stale and completed decisions survive retries; uncertain application cannot be replaced.

Strict Zod schemas validate every receipt/action/plan/result field and reject unknown fields. Read
validation checks derived review/action identities, source-snapshot hash, action fingerprint, exact
content/edit digests, owner/check identity, application ownership completeness and state consistency.
Syntactically valid but inconsistent JSON is corrupt state requiring explicit reconciliation.

Action identity includes finding key, target, evidence and remediation hypothesis. A direct plan
additionally freezes beforeHash, sourceRevision, exact replacement content, change/rationale, declared
low semantic impact, owner kind/path and check argv. Native seal derives afterHash and editDigest and
binds that digest into the fingerprint presented for approval. New actions use `fingerprintVersion: 2`, binding the target surface, autonomy tier, proposal source, expected delta and verified failing run IDs into the approval fingerprint. Existing receipts retain their original fingerprint format. Host planning bounds existing UTF-8
text and proposed content to 131072 characters. A plan performs no edit or check execution.

Task 1663 adds an additive optional `action.reconciliation` text (outside the approval fingerprint
identity): prepare records actionable reconciliation when the frozen target is missing, the evidence
reference file is missing, or the evidence path escapes the repository. A missing target stays a
`task`-route proposal (never blanket-rejected, so legitimate new-file proposals survive); existing
direct-plan validation, stale-target detection, SIM suppression and the report empty-sidecar guard
remain unchanged. The history-anatomy report contract requires an explicit existing-vs-new target
intent for keyed remediation options so the deterministic boundary can verify an existing target.

Approval JSON contains only reviewId and one actionKey/fingerprint/disposition per action. Dispositions
are approved, rejected or deferred. A host-authored lifecycle string, afterHash, passing file or
unsealed edit override supplies no certification. Profiles, DecisionMaker, report publication and
model completion grant no approval. Human review still decides semantic impact; exact-content
binding does not prove that every code edit is harmless.

## 4. Native direct effects and verification

Supported owners are documentation, project-checks, superskill-skill and superskill-command. Ordinary
owner path equals the target; skill owner points to its enclosing SKILL.md, and command owner to the
exact recognized command Markdown. Protected instruction, policy, schema, workflow, security,
configuration and configured corpus targets require the task route. File extension alone is not an
impact judgment. Source authoring follows the owning documentation/capability process during planning.

After explicit approval and exclusive claim, native application revalidates the owner and source /
target hashes immediately before writing only the exact approved content. Superskill-owned Markdown
runs the actual `superskill skill validate <owner> --json` or `superskill command validate <owner>
--json` process. Every explicitly approved check runs as executable plus argv through ProcessExecutor,
without implicit shell parsing, under a finite timeout. Native records retain actual exit code,
started/finished times and bounded redacted stdout/stderr. Null/nonzero exits fail verification.

The target must still equal the approved content and the source must still match before native
certification. Successful native results bind beforeHash, sourceRevision, planDigest, final exact hash
and the required check records. Failed checks, source drift, target drift or uncertain execution
retain the application claim and do not mark applied. The exact write may already have landed when
a later check fails; reconciliation must inspect actual bytes and native results before recovery.
No external result JSON or host-declared pass can replace native execution.

These freshness checks are cooperative. FileSystem does not provide an atomic compare-and-swap
against unrelated external editors; no such guarantee is claimed. The owning process must honor
one-writer discipline. Observable pre/post drift aborts certification.

## 5. Serialization and task handoff

Mutation/application ownership uses the existing FileSystem port. A marker makes each unique
candidate directory nonempty before atomic rename reserves a fixed claim name; a nonempty existing
claim refuses replacement. Release verifies the token, atomically retires that owner's directory,
then deletes only the retired directory. A newly acquired owner cannot be deleted by the old one.
There is no TTL takeover or automatic uncertain-effect replay.

Task handoff searches active work through configured folders and links covered finding/target pairs.
For uncovered accepted actions it rechecks source and target immediately before the existing CLI
creates one meta intake task, under project mutation/application ownership. Empty accepted complex
sets create no task. Native task creation owns WBS allocation. Interrupted locks/claims require
explicit reconciliation of run state, bytes, task markers and native output records.

## 6. Command transport and daily schedule

Starting `/sp:dev-review-improvement <report-path> --source <producer>` maps optional sidecar/feature
into the existing workflow run transport. Public decisions require all of run-id, review and decisions:
inspect that exact paused approval work item, match the review and sealed fingerprints, copy the
operator-selected decision artifact into the run, then continue with the standard host receipt.
Unsupported shorthand and ambiguous/latest-run selection are rejected. Internal host stages use a
separate receipt-path argument. The skill's references/stages.md owns exact JSON and continuation.

A bare `/sp:dev-review-improvement` is the daily default. It resolves the one paused review that the
`daily-improvement-review` job dispatched today, or starts the review that job would have started
when its report exists, and stops when the choice is ambiguous. That operator invocation is a standing
decision for this one review: simple code corrections and pure documentation are planned direct and
approved after their sealed diffs are shown, other work is approved to the task route, and the meta
task is split into child tasks under `--parent` when it bundles independent changes. Protected-target
routing, native checks and the no-replay rule are unchanged. Scheduled jobs never supply this decision.

`daily-improvement-review` replaces the old daily report job in tracked/example configuration.
History import and report generation stay synchronous, retaining timeout and importer exclusion.
Only review dispatch is asynchronous, so an expected host pause is a successful dispatch. Dispatch
success proves neither preparation success, approval nor application; inspect persisted run state.
Find pending work with `spur workflow trace --workflow improvement-review --status paused --json`.
Registrations change at server startup; editing config does not restart a running gateway.

## 7. Verification surfaces

Contract-level proofs are `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts` (host
planning/sealing/approval, real task creation, retries, no-task cases, native direct checks, stale
approval, existing-task links, interrupted claims, cross-process contention and asynchronous
dispatch) and `packages/app/tests/services/improvement-review-effects.heavy.test.ts` (ordinary
documentation plus actual Superskill skill validation); each writes a repeatable run-scoped receipt
under `.spur/run/`. Failure cases cover real nonzero exits, post-check drift, changed sealed content,
strict receipt corruption and evidence drift between inventory and task creation. Verdicts and
completion evidence stay in the owning task and feature records; this satellite states the contract,
not a delivery receipt.


## 8. SIM writeback (task 1621, feature I628)

The review receipt stays the source of truth; SIM learn only from terminal, typed outcomes, after
the receipt is durable. `ImprovementReviewService` takes an optional lazy `evolution` accessor (the
action runner wires it from the existing `options.evolution.getDb` seam; production workflow-engine
composition is unchanged) and reconciles at `approve` (rejected), `fileTask` (tasked/linked),
`applyDirect` (applied with a passing result) and `finalize` (replay of every terminal effect):

| Review disposition | SIM outcome | Proposal status | Cooldown |
| --- | --- | --- | --- |
| `rejected` (operator) | `rejected` trial | `rejected` | default 336h (`reviewCooldownHours` var overrides) |
| `applied` (certified direct effect) | `promoted` trial | `promoted` | preserved |
| `tasked` / `linked` | neutral `evaluating` trial | `evaluating` | preserved |
| `deferred`, `stale`, `proposed`, failed checks | none | unchanged | unchanged |

Trial ids are deterministic from `(reviewId, actionKey, disposition)` and written through the
guarded `EvolutionTrialDao.recordOnceWithStatus`, so replays (retries, cancellation/continue,
competing review runs) never duplicate a trial or extend a cooldown. Only the exact active proposal
(`findingKey`, normalized `targetPath`) with a matching normalized hypothesis is updated; a missing
or mismatched proposal, an absent/unmigrated DB or a write failure surfaces as an advisory
`simDiagnostics` entry and never fails the review or replays an external effect.

`history-anatomy.yaml`'s publish state runs the deterministic `evolution.daily-attribution` action
(observation ledger + 7-day recurrence attribution, see
[rsi-proposal-queue-and-sim.md](rsi-proposal-queue-and-sim.md)) after publication, on the cache-hit
path as well; it is advisory and never gates `published`.


## 9. Measured Improvement Contract starter handoff (task 1623, feature I628)

When `fileTask` creates one meta intake for approved uncovered **Tier-2** (`autonomyTier === 2`,
`route: 'task'`) actions whose `targetSurface` is `skill`, `rule` or `workflow`, the task's existing
`--plan` body carries an **explicitly non-executable** `#### Measured Improvement Contract (Starter)`
block (one entry per qualifying action, action order):

- **Shape** — `measured-improvement-starter` v1: `{ actionKey, findingKey, targetSurface,
  targetPaths: [targetPath], evidenceRef, expectedDelta, failingRunIds, tuningSeeds,
  holdoutFixtures, metricName, metricDirection, requiredBindings }`. Built by the pure
  `buildMeasuredImprovementStarter` (`packages/app/src/services/improvement-review-contract-handoff.ts`)
  from sealed receipt metadata only and validated by its strict Zod schema. `executable: false`.
- **Bindings from sealed evidence only** — the `expectedDelta` and `failingRunIds` come from the
  sealed receipt action (Wave 3 metadata; older receipts omit them, leaving the binding marked
  unresolved in `requiredBindings` and the seeds empty — never guessed from prose). Each failing
  run id becomes a `tuningSeeds` reference to the action's `evidenceRef`; the operator converts a
  seed into an actual disjoint tuning case file.
- **Holdout separation** — `holdoutFixtures` lists only the real `split: "holdout"` entries from
  `config/templates/pipeline-eval/manifest.json` whose `.md` fixture exists (read through the
  injected FS, validated as safe repo-relative paths). A missing/malformed manifest is a diagnostic
  (`handoffDiagnostics`) and marks `holdout-cases-unresolved`; tuning never uses holdout inputs.
- **Metric orientation** — derived only from an unambiguous expectedDelta: exactly one nonzero
  numeric value and no competing numeric value → `positive = maximize`, `negative = minimize` and
  the metric name is that key. Zero, missing, ambiguous or non-numeric deltas leave both null and
  add `metric-direction-unresolved`. `metricName` names the intended outcome, not a measured score.
- **Operator-bound** — `requiredBindings` names every field the completed contract must supply
  (`inputPaths`, `evaluatorPaths`, `evaluator`, `minGain`, `tuningCases`, `finalCases`, repetitions,
  `maxAttempts`, `maxWallClockMs`, `evaluationTimeoutMs`, `maxConsecutiveMisses`) — the workflow-eval
  receipt evaluator is an explicit operator choice, not a default. The starter is **not** an
  executable contract: `normalizeMeasuredImprovementContract` rejects it; a fully bound contract is
  validated by the existing normalizer at the explicit `/sp:dev-improve` invocation. No experiment is
  dispatched, nothing is applied and no additional task write happens.

Excluded: ordinary `code` targets, other autonomy tiers, non-approved / direct-route actions and
existing linked tasks (they are never modified). Ordinary plans stay byte-identical (the base
investigation bullet only). The starter rides the same single `task create --template meta
--skip-ready --requirements … --plan …` call, so the existing intent/claim/freshness/dedup and
crash-retry behavior is unchanged; a retry finds the filed task and never re-creates it.
