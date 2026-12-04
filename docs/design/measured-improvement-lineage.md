---
kind: design
title: Measured improvement proposal and memory lineage
status: proposed
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I66, I64, I622, I625]
tags: [contract, I66, workflow]
---

# Measured improvement proposal and memory lineage

## 1. Issue and scope

I66 connects [I64 preparation](goal-first-measured-improvement.md) to the existing
[proposal/SIM ledger](rsi-proposal-queue-and-sim.md). This is proposed behavior. Preparation and
experimentation remain optional; outcome recording is a distinct explicit operation after an
experiment. Accepted candidates are not adopted improvements. No new database, migration,
dependency, public CLI noun/verb, autonomous adoption, campaign or retired mutation loop is needed.

The two deliverables are optional proposal/recall binding and evidence-qualified terminal recording.
I622 owns proposal/SIM semantics; I625 owns positive recall. I66 consumes those owners rather than
rewriting suppression, positive vocabularies, canary settlement or existing manual trial recording.

## 2. Current evidence and dependencies

`EvolutionService.lookupMemory` already returns positive and negative trials and cooldowns
(`packages/app/src/services/evolution-service.ts:183`). Its `recordTrial` creates a fresh id on
every call (`:345`), so retrying it is not idempotent. The DAO atomically inserts a trial and
updates its proposal (`packages/domain/src/dao/evolution-trial-dao.ts:138`), but migration 0059
has no unique run/proposal constraint. The trial primary key can enforce a deterministic decision
identity without a schema change. SQL remains solely in the domain DAO.

Current finalization accepts nonnegative final gain
(`packages/app/src/workflow/actions/measured-improvement.ts:1059`), including an unchanged
incumbent. A `done` run, an accepted tuning candidate, or a `pr-opened` trial cannot prove adoption.
Normal experiment source integrity deliberately requires unchanged source; post-adoption recording
must validate the frozen experiment evidence and the adopted target separately.

Execution requires I64 task 1534 and its transitive prerequisites, plus I625 task 1509 (done by
direct task lookup; its feature roster is stale). An active I64 worktree contains preparation changes; this plan does not modify that lane.
Resolve against its delivered interfaces before implementation. No I65-specific adapter is required.

## 3. Owners and flow

Extend the proposed `packages/config/src/improvement.ts` request schemas and application
preparation seam. New application helpers live in
`packages/app/src/workflow/improvement/{lineage,outcome}.ts`. The existing builtin composition root
injects lazy EvolutionService access; no database is opened when lineage is omitted. Pure profile
resolution stays pure and config is not reloaded. The workflow preparation action reads proposal
and memory through EvolutionService, then passes the validated snapshot to filesystem preparation
before I64 publishes its final contract/resolution manifest. Do not edit a sealed manifest afterward.

`EvolutionService.recordMeasuredOutcome` is a new service method for validated I66 decisions. It
shares existing trial/status vocabulary but uses a guarded domain write. Existing `recordTrial`,
CLI `trial-record`, canary callbacks, positive recall and suppression retain their semantics.
No caller outside the domain directly writes the database.

The skill frontdoor gains optional `--proposal <id>` and `--measurement-context <path>` for binding.
It gains mutually exclusive `--record-outcome <path>` for explicit recording. These are slash-skill
options, not new public `spur` verbs. The last mode accepts no goal/profile/contract, edit mode,
semantic overrides or experiment resume; its request identifies the prior experiment.

Reuse `config/workflows/measured-improvement.yaml`, adding `outcomeEvidencePath` and an initial
record-only branch. With that variable nonempty, the action dispatches to outcome validation and
recording, then terminates with a recording receipt. It never enters initialization, candidate edit,
calibration or finalization. With it empty, the existing experiment path runs unchanged. The
workflow engine owns routing; no shell trial writes or second wrapper workflow is introduced.
The recording invocation has a new workflow run id; trial `run_id` remains the original experiment id.

## 4. Proposal binding and qualified recall

The additive `ImprovementLineageRequest` contains `proposalId` and optional `measurementContext`.
It is per invocation, never a default proposal in global/project profile configuration. An existing
proposal must be `queued` or `evaluating`, target the same surface and a canonical project-relative
file in the explicit target set or a directory containing that entire set, and have no active keyed
cooldown. A directory binding never expands the declared files. Unknown ids, escaping/aliased paths,
target mismatch, terminal/suppressed proposals or active cooldown refuse binding without writes.
Retain finding key, hypothesis, autonomy tier and relevant proposal fields in a frozen snapshot.
An experiment is an explicit operator action; tier metadata does not grant adoption permission.

Measurement context v1 freezes metric id, direction, unit, aggregation, profile id/version or an
explicit-contract marker, evaluator identities, tuning/final input identities, workload settings,
and relevant runtime/executor identity. Profile fields come from the resolved descriptor. Explicit
JSON/YAML contracts require the missing semantic labels in `--measurement-context` (JSON/YAML);
do not infer units from score magnitude or invent a metric name. Conflicts yield invalid and missing
labels yield needs-input. The context cannot override the normalized contract, evaluator or scope.

Store `lineage.json` and `memory.json` with hashes under the existing preparation root. Include
both as protected inputs in the effective contract before sealing it. The resolution semantic
identity binds their logical-path content and measurement context, not physical run directory or
timestamps. Record source hashes for replay but exclude candidate/source code hashes from the
comparison key: those change between hypotheses. Use a canonical hash of the remaining complete
comparison context. No self-referential resolution hash is stored inside its own input sidecar.

Call `lookupMemory` with the bound finding key and target path, limit 200 per sign. Partition returned
rows into `compatible`, `advisory` and `invalid-context`, preserving the original outcome category
and reason. Only I66 envelope v1 with equal comparison context can carry comparable deltas. A
positive row additionally requires its verified-adoption evidence marker; `pr-opened` remains
prior-success recall but is not adopted proof. Legacy, malformed, partial or different-metric rows
are visible as bounded advisory history, never ranked against current numeric scores. Indicate
the lookup limit; an empty compatible set is not proof that no history exists.

Recall is read-only evidence for the host, not an instruction to widen targets, replace the
evaluator, seed a candidate silently, bypass cooldown or normalize incompatible scores. Existing
ingest suppression remains intact. Persist the selected bounded memory snapshot so resume does
not replace it with live history; missing/changed consumed sidecars refuse resume. No SIM trial or
proposal status transition occurs merely from binding, calibration or candidate acceptance.

## 5. Evidence-qualified outcomes

`MeasuredOutcomeRequest` is strict JSON/YAML v1 with `experimentRunId`, `proposalId`,
`lineageHash`, `finalReceiptHash`, `decision:'adopted'|'rejected'`, plus the decision-specific fields
below. Files are explicit project-local regular files, no traversal/symlinks. Freeze the request
and evidence before mutation and keep secret-redacted stdout/stderr bounded. File data and
historical memory never grant authorization to change source or publish anything.

### 5.1 Adopted

Require a terminal calibrated experiment, an actually accepted non-baseline incumbent, passing
independent final validation, positive final gain meeting the frozen minGain, and intact frozen
proposal/context/contract/evaluator/input/winner evidence. An unchanged incumbent or tuning-only
winner is insufficient. If final validation was not independent, refuse positive recording.

The operator/owning task applies the winner separately. Recording does not copy or commit it.
Require current declared target hashes to equal the final winner hashes. The request supplies
`verification:{command,args,timeoutMs}` with a finite positive timeout no greater than 10 minutes.
This is an explicitly selected trusted verification command, executed as argv through the existing
process executor; no shell interpolation, implicit history command or new watchdog. Run it as a
separate post-adoption check, capturing target hashes before and after and exit/status/output
evidence. Nonzero exit, timeout, changed targets or absent proof refuses recording. A bare PASS
string supplied by the caller is insufficient. The selected check's scope remains the operator's
responsibility; this proves that declared check on those bytes, not universal correctness.

Write a managed verification receipt before the DB write, binding request, experiment, proposal,
context, winner hashes, command identity, timestamps and result. Preserve its hash in the trial
envelope. Verification commands are trusted and run with user permissions; unchanged target checks
detect mutation but are not a sandbox. Caller-supplied timestamps or hashes cannot replace the
actual check. Map the validated decision to existing `outcome:'promoted'`; no `pr-opened` event is
invented and no canary settlement is claimed.

### 5.2 Rejected

Require an explicit terminal hypothesis rejection with `rootCause`, finite nonnegative
`cooldownHours`, and a bound evidence file identifying the relevant terminal receipt and conclusive
failed assertion. The application validator checks matching experiment, context, hypothesis and
failure classification. Candidate-local losses, no gain, cancellation, missing/noisy evaluators,
calibration failures, timeouts and infrastructure errors are inconclusive by themselves and create
no SIM negative. A correctly evaluated terminal candidate failure on an independent hard final
assertion can support rejection; malformed/missing measurements cannot.

Map only this decision to existing `outcome:'rejected'` and the required root cause. A failed attempt
inside a still-active experiment is never terminal evidence. Existing `error`/`reverted` and
canary writes remain with their existing owners; I66 does not reinterpret their legacy semantics.

### 5.3 Stored envelope

Use the existing `measured_delta_json` object with an `improvement` namespace containing
`schemaVersion:1`, decision key/fingerprint, proposal snapshot identity, experiment id, frozen
lineage/context hashes and comparison context, baseline/winner measurements, direction-qualified
delta when available, outcome justification, verification/evidence refs and hashes. Preserve unknown
cost as unknown. Do not mix quantities or label a candidate's tuning score as adopted gain.

The deterministic decision key is `(namespace:'measured-improvement/v1',proposalId,experimentRunId)`.
Only one terminal adoption-or-rejection decision is allowed for that pair. A rollback is a later
event owned elsewhere, not a conflicting I66 retry. Use `evt_mi_` plus the full SHA-256 of canonical
key JSON as the trial id. Canonical decision fingerprint binds all normalized semantic request and
evidence values, including selected verification argv and cooldown duration, excluding attempt
timestamps, recorder workflow ids and physical request paths. Store it inside the envelope.

## 6. Atomicity, retries and conflicts

Extend EvolutionTrialDao with `findById` and `recordOnceWithStatus`, leaving existing methods
unchanged. The service first looks up the deterministic id. Equal stored fingerprint returns the
original trial with the current proposal state and a historical-record/replay label; differing
fingerprints reject. Replay never changes current status, cooldown, timestamp or source, and never
re-runs adoption or the verification command. Missing historical evidence is reported as unavailable
while preserving the committed row's identity; it does not manufacture a fresh adoption claim.

For a new decision capture the eligible proposal snapshot, validate evidence and run verification
when needed. The domain operation uses the existing atomic `DbAdapter.batch`:

1. A normal primary-key-constrained `INSERT ... SELECT` inserts the deterministic trial only when
   the proposal still matches the expected relevant snapshot, status and `updated_at`.
2. A guarded update of that same proposal snapshot changes status/cooldown in the same batch.
3. Read the deterministic trial. A present matching row is success; absent means proposal conflict.
   A primary-key collision rolls back the entire batch; reread that id and compare its fingerprint.
   Do not treat unrelated SQL failures as replay. Do not use INSERT OR REPLACE or an ignored insert
   followed by an unconditional status update.

SQLite serializes the atomic batch: snapshot mismatch makes both guarded statements no-ops; a
duplicate insert rolls back before any update. The DB primary key arbitrates concurrent retries,
not a read-before-write check, filesystem marker or new lock. Include all relevant proposal fields
in the guard so stale hypotheses or targets cannot overwrite newer work.

Write the local outcome receipt only after the committed service result. Crash before DB commit
leaves no trial/status update; crash after commit before receipt replays the same row. Cooldown
starts at the first successful DB decision and is never extended by replay. A late old retry cannot
revert newer proposal state. Malformed or conflicting evidence produces no new trial/status write.

## 7. Verification and compatibility

Write failure-first E2E cases before production code, following the existing measured-improvement
workflow E2E and real SQLite service/DAO conventions. Preparation proof covers explicit/unknown/
mismatched proposals, active cooldown, compatible/legacy/incompatible positive and negative memory,
context collision, declared target/evaluator invariance, sidecar drift and frozen resume.

Recording proof must use the real EvolutionService and SQLite DAO, not a mocked recordTrial. Cover
actual improved winner adoption, baseline-only/final-failed refusal, separate failing verification,
changed source, justified rejection, inconclusive no-write cases, same/different payload retries,
two concurrent recorders, stale proposal snapshot, injected batch failure and interruption after
DB commit before local receipt. Assert exactly one trial and atomic status/cooldown changes.

Use a temporary project DB and an installed CLI outside the checkout for a repeatable full flow:
bind proposal, inspect frozen recall, run bounded experiment, apply winner as an explicit test
fixture step, run separate verification and record/retry. Prove record-only mode launches no edit
agent or experiment and changes no source. Also prove unbound JSON/YAML experiments and existing
manual/canary callbacks retain behavior. Preserve commands, package/runtime identity, fixture and
receipt hashes, queried trial rows and negative receipts as a verifiable artifact.

## 8. Tradeoffs and decisions

Existing preparation plus EvolutionService is selected over manual-only recording or a new memory
platform. A deterministic trial primary key gives narrow retry safety without changing old callers
or adding a schema. Context-qualified recall favors honest limited reuse over universal scores.
Explicit record mode adds one branch to the existing workflow rather than another lifecycle wrapper.

This preserves existing persistence ownership and architectural boundaries; it needs no new ADR.
Current architecture docs do not claim implementation. I65 adapters, campaigns (I67), workflow-eval
composition (I68), suppression redesign and canary settlement remain outside this feature. No open
scope decision blocks decomposition; actual runtime and package proofs remain implementation work.
