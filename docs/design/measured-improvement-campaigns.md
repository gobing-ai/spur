---
kind: design
title: Opt-in bounded measured improvement campaigns
status: proposed
created_at: 2026-12-04
updated_at: 2026-12-05
related: [I67, I64, I66]
tags: [contract, I67, workflow]
---

# Opt-in bounded measured improvement campaigns

## 1. Issue and scope

I67 adds explicitly activated recurring coordination over [I64 experiments](goal-first-measured-improvement.md)
and [I66 lineage](measured-improvement-lineage.md). This is a proposed design; no campaign or
scheduler is activated by planning. Campaigns own aggregate admission and recovery, not optimization,
adoption, SIM recording, canary settlement or a second scheduler. ADR-158 establishes the durable
admission boundary. Implementation waits for task 1538 and its prerequisites. The I64 preparation
seam it consumes is current.

Discovery v1 is bounded selection from retained proposals. Fresh history analysis, a reflective
model discovery loop, universal cost guarantees and the retired RSI cycle are outside this delivery.
Existing owners may independently produce new proposals; a campaign does not claim or spend their
budgets. New state lives in the existing project SQLite database, not a separate store.

## 2. Current mechanisms and owners

`apps/server/src/serve.ts:299` registers existing scheduler entries; `:394` enqueues configured
`scheduler.custom` jobs. Its active-job unique index protects a job name, not aggregate credits or
proposal claims. `packages/app/src/services/scheduler-custom-job-service.ts:18` owns bounded queued
command execution. Keep that route and its current cron/local-time behavior; no new timer/daemon.

`WorkflowRunOptions.runId` at `packages/app/src/services/workflow-service.ts:75` and the existing
`workflow run --run-id --async` transport permit a preselected child id. Reconcile that id through
the existing run/trace/cancel owners; repeated creation is not assumed idempotent. Released
ResourceLeaseDao admission is useful for short controller ownership, but expired leases do not
prove a child is dead and must never reset durable reservations.

`packages/config/src/improvement-campaign.ts` will own strict manifest/operation schemas, exported
through the config facade. `packages/app/src/improvement-campaign/{service,dispatch,monitor}.ts`
will own validation/admission, child dispatch and monitoring. A narrow domain
`ImprovementCampaignDao` owns SQL and is exported through the domain facade. Register campaign
workflow actions through existing builtins and lazy project DB composition. No CLI noun/verb or
new dependency is introduced. Keep app transports thin and plugin assets standalone.

## 3. Definition, activation and controls

An explicit JSON/YAML `ImprovementCampaignDefinition` v1 contains:

- `campaignKey`: stable safe identifier; `targetAllowlist`: nonempty explicit project-relative paths.
- `proposalFilter`: allowed target surfaces and optional exact proposal ids. Candidate scan limit
  defaults to 20, integer 1–100; no unbounded queue traversal.
- `bindingsByTarget`: exact proposal target to a complete I64 profile/contract preparation request.
  Child run id and I66 proposal binding are injected only from the persisted admission. Conflicting
  supplied ids refuse preparation. There is no model inference of missing targets or evaluators.
- `limits`: required positive integers `maxExperiments` (1–100), `maxCandidateAttempts` (1–1500),
  `maxReservedWallMs` (at most 24 hours), and `lifetimeMs` (at most 30 days). No unlimited values.
- A pinned, available background executor and declared child limits. Host-session editing cannot
  run unattended; missing support blocks admission. A requested `maxCostUsd` is refused because
  complete mutation/evaluator cost is not observable. Unknown cost remains unknown.

Reject unknown keys, path escapes, symlinks, invalid bounds, missing bindings and incompatible
request/metric identity. Use I64/I66 validators rather than a second contract resolver. Definitions
are data and cannot execute commands or grant source/adoption authorization.

The bundled `config/workflows/improvement-campaign.yaml` exposes `operation` and either
`campaignPath` or `activationId`; valid operations are `preview|activate|tick|pause|resume|stop`.
Use the existing workflow run API as transport. The measured-improvement skill documents those
invocations; no extra slash command or flags are needed for v1.

`preview` is the default and does no model/evaluator work or campaign DB mutation. `activate` is
an explicit invocation that persists a fresh activation id, frozen canonical definition and file
hashes, initial zero reservations, activation time and immutable expiry. It returns an activation
receipt without launching an experiment, editing config or enabling a scheduler. At most one
non-closed activation exists for a campaignKey; retry/duplicate activation returns the existing
identity or a definition conflict, never fresh credits. A new activation after closure is a new
explicit operator decision; neither expiry nor a tick reactivates it.

Freeze resolved profile defaults, evaluator assets and declared binding files at activation through
I64's existing resolution seam; later ticks use those snapshots rather than live config. Proposal
and target source bytes are frozen at their admission, since they are discovered later. Drift in
consumed frozen policy/assets refuses work; unrelated live config does not retune an activation.

`pause` stops new admissions. `resume` resumes admissions under the original expiry/credits,
never a paused child's operator gate. `stop` prevents admissions, requests cancellation of owned
nonterminal children through the native owner and reconciles cleanup. A missing/stopped/expired
activation tick is a non-spending observation. Expiry includes idle time and host pauses; it is
not extended by process restart, monitoring, pause/resume or a retry.

## 4. Durable admission and schema

Add two tables in the next available CLI migration (0060 was next when planned; recompute at
implementation). Register embedded SQL through `packages/domain/src/migrations.ts`, preserving
source/embedded parity and testing upgrade on an existing 0059 DB.

`improvement_campaigns` stores activation id, campaignKey, frozen definition/hash, status,
monotonic revision, epoch-ms activation/expiry/update times and cumulative experiment/attempt/wall
reservations. Status is `active|paused|stopping|exhausted|closed`. A partial unique key on
campaignKey where status is not closed protects against duplicate active lifetimes. Exhaustion
blocks admission while unresolved children/decisions remain; close only when ownership is settled.

`improvement_campaign_experiments` stores admission id, activation FK, proposal FK, unique reserved
child run id, ordinal, admission revision, state, reserved bounds, immutable launch spec/hash and bounded reconciliation
result. States are `reserved|launching|running|paused|interrupted|awaiting-decision|blocked|closed`.
Unique `(activation_id,proposal_id)` prevents repeat attempts within one activation. A partial
unique proposal id for non-closed admissions prevents two campaigns owning the same proposal.
Keep claims for uncertain children and pending adoption decisions; lease expiry never deletes them.

Admission is one domain atomic batch: an `INSERT ... SELECT` conditioned on active status,
unexpired activation, expected revision, sufficient remaining credits and eligible proposal snapshot,
then a guarded campaign counter/revision update. Unique-claim collisions roll back the entire batch.
The counter update also requires the inserted admission id at that expected admission revision;
a zero-row insertion cannot consume credits. Replay returns the existing reservation without a
second counter update.
The service observes a committed reservation before any child launch. Parameterize SQL; never
increment credits through file writes, unguarded metadata merge or a count-then-insert race.

Reserve one experiment, the child's entire maxAttempts and entire maxWallClockMs. Never silently
clamp the child contract. If its declared bounds do not fit, refuse admission. Reservations are
never refunded, including a failed launch, so interrupted work cannot mint credits. The candidate
attempt ceiling excludes the one negative-control edit per child; the summary reports the maximum
edit calls as reserved attempts plus admitted experiments. Evaluator/model bridge call limits remain
the qualified profile's owner. Reserved wall ceilings, actual measured wall and activation lifetime
are distinct summary fields; none becomes a total-money guarantee.
The full declared child wall bound must also fit before activation expiry. Expiry gates admission
at a check boundary; already-running work stops through native deadlines/cancellation, not an
instantaneous campaign watchdog. Report delayed cleanup honestly rather than promising exact
real-time preemption.

An optional short ResourceLeaseDao controller lease reduces redundant ticks, but all durable writes
remain revision/snapshot guarded after a lease expires. A stale controller cannot reserve a second
slot, release another owner's claim or launch a replacement id. Two processes must exercise these
constraints against the same real SQLite file in E2E tests.

## 5. One bounded tick and child recovery

Every tick first reconciles owned admissions. V1 allows only one nonterminal experiment per
activation; after reconciliation it admits at most one new proposal. Monitoring is bounded by
maxExperiments, and proposal lookup by candidateScanLimit. Do not hold a long-lived scheduler worker
while a child experiment runs.

Read retained proposals through EvolutionService. Within the bounded candidate window sort by
created_at then id; disclose truncation, with no global fairness claim. Only queued, unclaimed,
in-scope proposals with no keyed cooldown and no prior admission in this activation are eligible.
I64/I66 preparation must be qualified before reservation/launch. Missing semantics are a visible
needs-input/skip; they do not trigger a model to guess. Freeze selected proposal/context and launch
spec. Existing suppression and hypothesis override rules remain with EvolutionService.

Reserve admission id/child id deterministically from activation and ordinal before dispatch. Child
ids use only safe ASCII path-segment characters. Dispatch the existing installed CLI as argv through
the process executor: `workflow run measured-improvement.yaml --run-id <reserved> --async --vars
<frozen-json> --json`. The configured executable and argv are trusted transport settings; candidate
text or proposal evidence is never shell-interpolated. No nested/inlined child state machine and no
recursive campaign command is allowed. Child execution uses the explicitly pinned background
executor; tiers/autonomy metadata do not grant adoption authority.

Crash before launch leaves a reserved id. Recovery looks up that id: absent permits launching only
the same id; present requires matching workflow definition/request identity and becomes monitoring.
Crash after launch before receipt uses the same rule. Concurrent launch attempts must contend on
native run creation; a duplicate must reconcile, not retry with another id. Persisted mismatch,
missing identity evidence, corrupt artifacts or ambiguous liveness becomes blocked/manual recovery.
Do not infer a successful launch solely from an async spawn response or exit code.

Paused/interrupted children remain with native workflow continue/cancel. Ticks never answer HITL,
rerun a child stage, reset calibration or create another child. Whole child wall/attempt limits remain
enforced by the experiment owner; expiry/stop additionally prevent new dispatch and request native
cancellation. Report cancellation requested separately from observed terminal state and actual
process cleanup. A killed:false result for an unresolved child or uncertain cleanup keeps ownership visible and blocks
replacement. Use existing process-group cancellation, not terminal scraping or new watchdogs.

## 6. Monitoring, outcomes and opt-in recurrence

Monitoring reads WorkflowAppService/RunDao results, frozen I66 lineage and recorded decisions, plus
existing canary settlement receipts where applicable. Display `candidate-success/pending-decision`,
`no-improvement`, `inconclusive`, `adopted`, `rejected`, and blocked/cleanup states with evidence.
An experiment done state alone proves neither improvement nor adoption. Campaigns do not invoke
I66 record-only mode, apply source, open PRs, settle canaries or bypass task/Superskill gates.

When a child ends inconclusively, close its claim only after terminal status and cleanup are
reconciled; the proposal remains excluded within this activation and no SIM negative is written.
An improved winner awaits separately authorized adoption/rejection. Retain that claim until I66
records a matching decision, or an explicit stop/release operation settles a genuinely terminal
child without inventing an outcome. Late results cannot overwrite a newer admission revision.
Monitor-only ticks remain available after exhaustion/expiry to reconcile existing ownership;
they cannot spend model/evaluator budget or activate another campaign.

Optional recurrence uses the existing `bootstrap.scheduler.jobs` route with a stable campaign job
name, a finite tick command timeout and the exact persisted activation id. Supply a documented,
inert configuration snippet; do not insert it in a user's active config or shipped defaults. The
existing global scheduler enabled gate and explicit job configuration remain required. Never enable
the global scheduler, disturb unrelated jobs, or claim per-job timezone/DST behavior it lacks.
Configured shell commands are trusted operator input; quote the generated fixed invocation safely.

Each scheduled invocation runs the campaign workflow with `operation:tick`, never activate.
Queue single-flight is an optimization; the campaign DB constraints still arbitrate duplicate
daemons, manual ticks and restarted/expired queue workers. Missed ticks are not replayed in an
unbounded catch-up loop. No scheduler adapter, automatic startup hook, history.refresh trigger,
ordinary task hook or child callback can recursively start a campaign.

## 7. Verification and implementation slices

1. **Explicit activation and atomic admission:** schema/DAO/application and preview/activate/control
   workflow operations, real DB concurrency, immutable expiry/credits and inert-definition proof.
2. **Child dispatch and interruption:** retained proposal selection, qualified I64/I66 requests,
   stable native child identities, actual CLI launch-gap recovery and stop/cleanup behavior.
3. **Recurring monitoring:** read-only owner reconciliation, operator-configured scheduler example,
   duplicate tick/restart proof, installed full flow and compatibility/authoring guidance.

Each owns an observable capability with its own E2E proof. Shared workflow/schema call sites require
serial edits. Write failure cases before production code. Proposed tests live under
`packages/app/tests/improvement-campaign/`, domain migration/DAO tests under existing domain tests,
and scheduler integration tests under server tests. Do not add mirror unit tests after code.

Required installed-package artifact: package/runtime/database schema identity, frozen manifest and
activation, exact commands, real admission rows/counters, child trace/receipt hashes and negative
outcomes. Exercise definition-only and ordinary tasks (zero children), concurrent activation/ticks,
all aggregate caps, cooldown/binding rejection, lease loss, before/after launch crashes, duplicate
run creation, paused child, cancel uncertainty, expiry, separate I66 adoption, source unchanged and
existing scheduler/standalone JSON/YAML behavior. Mock clocks may cover expiry; real SQLite and a
native child workflow must prove admission/recovery. Do not activate any real scheduler while
planning or use fixture-only success as runtime delivery proof.

## 8. Tradeoffs and decisions

Durable DB reservations cost one additive migration, but survive duplicate schedulers and expired
leases without repeating work. File-only state and queue-name dedupe cannot provide those
guarantees. Conservative nonrefundable reservations may underuse a budget; refund accounting and
parallel experiments are excluded until actual usage demands them. Existing workflow child dispatch
preserves current ownership and avoids engine forks. There is no new public spur noun/verb,
dependency, optimizer, scheduler or SIM store. ADR-158 owns the shared admission invariant; this
satellite owns the feature's concrete schema and operation behavior.

## 9. Delivered surface — slice 1 (task 1539)

Explicit activation and atomic admission are implemented; child dispatch (§5) and recurring
monitoring (§6) remain tasks 1540/1541. The surface, exactly:

- **Definition** (`packages/config/src/improvement-campaign.ts`) — strict v1 JSON/YAML schema:
  `campaignKey`, `targetAllowlist`, `proposalFilter` (`targetSurfaces`, optional `proposalIds`,
  `candidateScanLimit` 1–100 default 20), `bindingsByTarget` (exactly one of `profileId` or
  `contractPath` per target), `limits` (`maxExperiments` ≤100, `maxCandidateAttempts` ≤1500,
  `maxReservedWallMs` ≤24 h, `lifetimeMs` ≤30 d) and `child` (`executor`, `maxAttempts`,
  `maxWallClockMs`). Unknown keys — `maxCostUsd` included — fail the load.
- **Workflow** (`config/workflows/improvement-campaign.yaml`) — the only invocation surface.
  Vars: `operation` (`preview|activate|tick|pause|resume|stop`, default `preview`), `campaignPath`,
  `activationId`. A refusal routes to `failed` with the reason code; there is no new noun, verb,
  slash command or dependency.
- **Service** (`packages/app/src/improvement-campaign/service.ts`) — definition load, path guard
  (project-relative, no `..`, realpath-confined so a symlink cannot escape), freeze of the canonical
  definition plus every declared binding asset — a `contractPath` file, or a `profileId`'s bundled
  descriptor and the evaluator asset it names (version-pin drift, a missing descriptor or an
  unconfigured assets root refuses activation rather than freezing nothing) — and the refusal vocabulary
  `missing-definition | invalid-definition | unsafe-path | missing-binding | unknown-target |
  unattended-executor-required | limits-do-not-fit | binding-unresolved | definition-conflict |
  unknown-activation | invalid-transition | expired`. `preview` opens no database. `activate` refuses `child.executor:
  host` and a child bound that cannot fit the limits or the lifetime.
- **Domain** (`ImprovementCampaignDao`, migration `0060`) — `improvement_campaigns` (frozen limits,
  monotonic revision, epoch-ms activation/expiry, cumulative reservations; partial unique key on
  `campaign_key` where `status <> 'closed'`) and `improvement_campaign_experiments` (deterministic
  admission id, reserved child run id, ordinal, admission revision, reserved bounds, launch
  spec/hash; unique `(activation_id, proposal_id)`, unique `child_run_id`, one non-closed admission
  per activation, one non-closed owner per proposal). Admission is one atomic batch: a guarded
  `INSERT … SELECT`, then a counter/revision update that re-requires the inserted admission id, so a
  zero-row insert cannot consume credits and a replayed id returns the reservation without spending.
- **`tick` — dispatch and recovery (task 1540, §5)** — reconciles every owned admission against the
  native `runs` row first (absent → only the SAME reserved id may launch; present with a matching
  workflow identity → monitoring; a foreign owner, a paused child or unreadable evidence → `blocked`
  with the claim retained), then admits and dispatches at most one eligible proposal. Selection is
  bounded (`candidateScanLimit`, disclosed truncation) over queued, in-scope, uncooled, unclaimed
  proposals; the launch spec (proposal, target, binding, reserved bounds, reserved child id) is
  frozen into the admission row before the argv spawn, and the child is launched as argv
  (`workflow run measured-improvement.yaml --run-id <reserved> --async --vars <frozen> --json`),
  never through a shell and never as an in-process state machine. `stopping` requests native
  cancellation and keeps the ownership row; a paused or interrupted child keeps its native
  continue/cancel owner and a tick never answers its gate. Outcome interpretation and claim
  settlement remain task 1541.

## 10. Opt-in recurrence guidance (inert)

A campaign never enables itself. Recurrence is the existing `bootstrap.scheduler.jobs` route with a
stable job name, a finite timeout and the exact persisted activation id — copy this into a project's
own config only when you mean it, and replace `<activationId>` with the id `activate` returned:

```yaml
bootstrap:
  scheduler:
    jobs:
      - name: improvement-campaign-weekly-latency
        cron: "0 6 * * 1"
        command: "spur workflow run improvement-campaign.yaml --vars '{\"operation\":\"tick\",\"activationId\":\"<activationId>\"}' --json"
        timeoutMs: 900000
```

Rules this snippet carries: the operation is always `tick` (never `activate`), the run id is the
activation's, the command is a fixed argv-safe string with no candidate text, and the timeout is
finite. The global scheduler gate and explicit job configuration remain required. Queue
single-flight is only an optimization — the campaign's own DB constraints arbitrate duplicate
daemons, manual ticks and restarted workers, and a missed tick is never replayed in a catch-up loop.
No shipped default contains this job, and nothing here inserts it into a live config.
