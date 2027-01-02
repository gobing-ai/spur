---
kind: design
title: "Workflow run observability"
status: implemented
created_at: 2026-06-25
updated_at: 2027-01-02
related: [D2, D3, D9, "0109", "0114", "0365", "0597", "0603", "0604", "1064", "1326"]
tags: [system, D2, D9, workflow, observability]
---

# Workflow run observability

**Area:** `spur workflow run`, `spur workflow trace`, workflow/agent lifecycle events.
**Status:** built; D5 persisted progress projection accepted and shipped (ADR-070).
**Authority:** derived; CLI shapes are indexed by `04_DESIGN §1`; ADR-035 owns the control-plane boundary.

## Runtime contract

The workflow database is the replay authority. `ObservableWorkflowAdapter` mirrors successful persistence
writes to `WorkflowObservabilityBus`; the bus is a low-latency, read-only in-process projection, never a
command channel. Human foreground rendering and optional JSONL tracing consume that projection. Detached
following polls persisted run, phase, transition, and action rows.

Canonical workflow lifecycle events use envelope version 1:

| Field | Contract |
|---|---|
| `schemaVersion` | `1`; breaking payload changes increment it |
| `eventId` | unique UUID for deduplication |
| `sequence` | monotonic within the producing run projection |
| `runId` | non-empty; an uncorrelated finish event is suppressed |
| `workflowName` | present after run creation when known |
| `at` | ISO timestamp |
| `actionId` | required on action start/finish |

Canonical agent lifecycle events use the same schema/version/identity fields plus a non-empty
`executionId`; workflow dispatches also carry the persisted action row's `actionId`. A retry retains the
outer `actionId` and creates a new `executionId`, preventing an attempt from being double-counted as a
second workflow action.

Released upstream seams consumed by Spur:

- `@gobing-ai/ts-runtime@0.4.14`: `ProcessOptions.onOutput` tees stdout/stderr without changing the buffered
  result contract.
- `@gobing-ai/ts-ai-runner@0.4.14`: `AgentRunOptions.onOutput` and
  `{runId, executionId, actionId?}` correlation.
- `@gobing-ai/ts-dual-workflow-engine@0.4.14`: persisted `ActionRunContext.actionId` reaches action runners.

Resolved action options cross the engine's optional `saveActionStart(..., options?)` seam. Engine
persistence ignores that argument. Spur projects an allow-list (`agent`, `model`, `role`, `timeoutMs`,
`maxTokens`, `maxCostUsd`, invocation summary) before emitting; prompt bodies and shell commands never
enter the bus. `timeoutMs` accepts a finite positive number or numeric string (`${vars.stepTimeoutMs}`
arrives as a string) and is truncated to integer milliseconds, so the rendered action line states the
effective budget (`timeout=60m 0s`); anything else is omitted rather than rendered as a budget, and
execution is unaffected.

## Producer/subscriber/persistence audit (0365)

| Producer | Canonical projection | Subscribers | Durable source/export |
|---|---|---|---|
| Adapter run start/finalize | workflow envelope, name/status | CLI, trace writer, board-capable bus | `workflow_runs`; optional JSONL |
| Adapter phase | workflow envelope, phase/status | CLI, trace writer | `phase_runs`; optional JSONL |
| Adapter transition | workflow envelope, from/to/trigger | full-detail CLI, trace writer | `transition_runs`; optional JSONL |
| Adapter action start | persisted action identity, node/kind, safe declared metadata | CLI, trace writer | `action_runs`; optional JSONL |
| Adapter action finish | correlated action identity, duration/outcome/error, `usage: unavailable` | CLI, trace writer | updated `action_runs`; optional JSONL |
| Agent service dispatch | resolved agent/model/invocation, execution correlation | direct server bus or workflow bus | optional JSONL in workflow runs |
| Runtime output callback | bounded redacted stdout/stderr chunks | async bounded relay → workflow bus | optional JSONL |
| Agent lifecycle timer/finish | elapsed/budget, outcome/signal/reason, `usage: unavailable` | CLI, trace writer | optional JSONL |
| Engine shell/HITL actions | adapter action lifecycle; engine-native HITL events remain available to server consumers | CLI action lines; server lifecycle bus | action rows/system events |
| Steering controller | targeted ack/nack with actor, version, operation, redacted note/reason | CLI, trace writer | optional JSONL |
| `workflow cancel` / Ctrl-C | persisted terminal reason and/or correlated agent cancellation | trace/follow and lifecycle consumers | run metadata/action rows; optional JSONL |

Engine-native node/action/HITL events remain transport facts for server consumers. The adapter action
projection is the canonical operator lifecycle, so the foreground renderer does not subscribe to both and
does not double-count the same action. Shell and HITL prompts are represented by their redacted action
lifecycle; prompt content remains deliberately absent.

## Cancelling local Fleet work

In `spur workflow cancel <run-id> --json` and the HTTP cancel response, `killed` records a signal
sent to the workflow worker. Separately supervised local Fleet turns appear in `memberCancels`
when they were running at cancellation. Each entry has the child `runId` and `stopped`, which
records whether the coordination row left running within the ten-second cancellation window.
Cancellation targets the current turn. The member remains available for unrelated requests.

If any entry has `stopped: false`, keep the workspace isolated and check the member trace before
reuse. A leased task worktree refuses a replacement while the cancelled owner's local turn is
still running. A queued Fleet stage for an already cancelled parent fails before invoking an agent.
Remote workers and external jobs have separate cancellation paths.

## Human output modes

`--json` is a separate machine mode and wins over human flags.

| Mode | Plan | Phase/action | Live agent output | Heartbeat | Transition/correlation | Final summary |
|---|---:|---:|---:|---:|---:|---:|
| default (`--detail invocation`) | yes | rich | yes | every 30 s | no | yes |
| `--detail minimal` | yes | compact | no | no | no | yes |
| `--verbose` / `--detail full` | yes | rich | yes | every 30 s | yes | yes |
| `--quiet` | no | no | no | no | no | yes |
| `--silent` | no | no | no | no | no | no |
| `--json` | no prose | no prose | no prose | no prose | no prose | one existing JSON result |

`--quiet` conflicts with `--verbose`; `--silent` conflicts with both. `--no-plan` remains orthogonal.
The run header (`Run: <id>`) and plan preview are printed on the committed `workflow.run.started` bus event (task 1064 / D3), ensuring pre-row failures print no run ID and any printed run ID is immediately queryable.
Foreground action lines identify run, state/node, kind, declared agent/model, safe invocation summary,
timeout budget, duration, outcome, and `usage unavailable`. Once dispatch resolves the actual profile, the
agent-start event supersedes declared metadata and its heartbeat replaces the generic action heartbeat.

## Live output and backpressure

Agent execution remains buffered and non-interactive for workflow actions. The upstream output callback is
a tee: it observes chunks while the canonical final stdout/stderr remains available to capture,
`answerFile`, and response validation.

Spur redacts and truncates each callback chunk to 4,096 characters, then enqueues at most 64 pending chunks.
Per-stream carry protects configured secret values that span adjacent process chunks; the carry is flushed
through the same redactor at execution finish.
The child callback never awaits a terminal, EventBus, or file observer. Overflow increments a dropped count
and later emits explicit `dropped` telemetry. Observer exceptions are isolated from execution semantics.

## Durable follow and optional file traces

`spur workflow trace <run-id> --follow [--poll <ms>]` replays the persisted timeline and polls until the run
leaves `running`/`pending`. A changed action row is emitted again, exposing in-flight-to-terminal updates.
The command retries the initial lookup briefly to cover the detached-launch/create-row race. `--follow
--json` is rejected because follow is a human stream; ordinary `trace --json` remains the stable snapshot
DTO.

`spur workflow run --trace-file` appends the already-redacted bus projection to
`.spur/workflow/<safe-run-id>.jsonl`. Each record has `traceSchemaVersion: 1`, an append-order
`traceSequence`, event type, and event envelope. Detached runs propagate the option to the child. Definition
roots remain read-only.

## Redaction and bounds

- Action metadata is allow-listed before bus emission.
- Raw prompt bodies become `[prompt N chars]`; shell commands become `[shell command redacted]`.
- Common secret shapes and configured secret environment values become `[REDACTED]`.
- Stream chunks are redacted before the 4,096-character bound and before queueing.
- Steering notes are redacted before the 1,024-character bound and before acknowledgement/state mutation.
- Other renderable strings are capped after redaction; result projection exposes only bounded error text
  and the explicit usage availability marker.
- `http.request` sanitizes requester exceptions before returning an action error: the original
  request URL loses userinfo, query values and fragment, and non-empty request-header values are
  replaced longest first so overlapping credentials cannot leave a suffix exposed. Structured
  header dumps are also removed; useful non-secret transport failure context remains visible.
- 0901 R5 (persisted shell tails): shell action output is redacted across the FULL stream first
  (`redactAndBound` with an effectively unbounded char budget), then tail-bounded to 64 KiB per
  stream (`utf8SafeByteTail`, no multi-byte splits); the persistence projection carries
  `stdoutTail`/`stderrTail` verbatim plus `stdoutTruncated`/`stderrTruncated` booleans. The same
  redactor shape (`ActionRedactor`) is applied by the CLI (`run` + `continue`, both sync and async
  worker paths) from configured secret environment values.

The policy is intentionally lossy. Reconstruction uses the workflow definition and protected agent
history, not the observability projection.

## Safe synchronous steering

`spur workflow run --steer` enables a local in-process controller and is rejected with `--json` or
`--async`. It reads `continue`, `note <text>`, `retry`, and `abort` from stdin. Each internally constructed
command carries a unique command ID, run/action target, expected state/version, actor, deadline, and
operation. Every submission produces an ack/nack; duplicate, stale, expired, mistargeted, unauthorized, and
unsafe-retry commands are rejected.

An `agent.run` opts into a post-attempt safe boundary:

```yaml
steeringBoundary: true
steeringTimeoutMs: 30000
retryPolicy:
  idempotent: true
  maxAttempts: 2
```

Boundary timeout defaults to `continue`, is a positive integer, and is capped at five minutes. Retry
attempts are capped at ten. `retry` is permitted only after a failed attempt and only with the explicit
idempotent policy; it never rewrites completed attempt history. Completed actions reject every steering
mutation. `abort` is also valid while the child is active and propagates through the runner's abort signal.
Direct `spur agent run` emits the same correlated execution lifecycle, but has no workflow-declared safe
retry boundary; its controls remain ordinary signal cancellation.

Cross-process steering is intentionally disabled. Its required durable protocol is a design-only follow-up:
[`workflow-steering-control-channel.md`](workflow-steering-control-channel.md).

## D5 detailed progress projection

**Status:** built (ADR-070; task 0603).

`WorkflowProgressProjection` is an internal application DTO. It is derived on demand and is not a
new table or event payload:

```ts
interface WorkflowProgressProjection {
    schemaVersion: 1;
    runId: string;
    workflow: string;
    status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';
    definitionDigest: string | null;
    currentState: string | null;
    states: WorkflowStateProgress[];
    transitions: WorkflowTransitionProgress[];
    artifacts: WorkflowArtifactRef[];
    nextTransitions: WorkflowNextTransition[];
    diagnostics: WorkflowProgressDiagnostic[];
    projectedAt: string;
}

interface WorkflowStateProgress {
    state: string;
    visit: number;
    status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
    actions: WorkflowActionProgress[];
}

interface WorkflowActionProgress {
    actionKey: string;
    kind: string;
    stateEffect: 'read' | 'write' | 'may-write';
    evidenceEffect: 'none' | 'write';
    status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped' | 'ambiguous';
    attempts: WorkflowActionAttempt[];
}

interface WorkflowActionAttempt {
    actionRunId: string;
    status: string;
    ok: boolean | null;
    startedAt: string | null;
    completedAt: string | null;
    durationMs: number | null;
    // 1070 R4: who reported `durationMs` — the inline host session stamps `host-reported` into the
    // row's `result_json`; engine, legacy and unparseable rows read `unknown` (unlabelled).
    provenance: 'host-reported' | 'unknown';
    estimated: boolean;
}

interface WorkflowTransitionProgress {
    from: string;
    to: string;
    trigger: string | null;
    at: string;
}

interface WorkflowNextTransition {
    from: string;
    to: string;
    trigger: string | null;
    eligibility: 'eligible' | 'blocked' | 'unknown';
}

interface WorkflowArtifactRef {
    kind: string;
    path: string;
}

interface WorkflowProgressDiagnostic {
    code:
        | 'definition-unavailable'
        | 'definition-digest-missing'
        | 'definition-drift'
        | 'orphan-row'
        | 'orphan-action-row'
        | 'unvisited-state-row'
        | 'ambiguous-action';
    message: string;
}
```

The projection maps existing sources as follows:

| Projection field | Persisted/definition source |
|---|---|
| workflow, terminal status, launch definition digest | `runs` + merged `runs.metadata_json.definitionDigest` |
| state visits | resolved definition plus ordered `phase_runs`/transition history; a run with **no** transition history derives them from its ordered `action_runs` rows (1085) |
| taken edges and current state | ordered `transition_runs` plus run status; with no transition history, the last derived visit (1085) |
| action attempts | ordered `action_runs` (`node`, `kind`, attempt id, timing, outcome) |
| action effect and pending actions | resolved definition plus the composition baseline |
| artifacts | existing run-linked artifact metadata; path and kind only |
| next transitions | outgoing resolved-definition edges whose guards are statically reportable |

Definition actions use `<state>:<onEnter|onExit>:<ordinal>` after extensions resolve. Existing
action rows do not carry that definition key, so the projector matches ordered rows by node/kind
within a state visit. Zero matches leave the definition action pending; more than one valid mapping
emits `ambiguous-action` naming every candidate action-run row id and marks the action `ambiguous`.
It never guesses or mutates stored rows.

### Visit derivation for transition-less runs (1085 / E72 R10)

Inline-driven runs write `action_runs` rows and no state or transition rows — the engine's
`DbWorkflowPersistenceAdapter` is not part of the inline path — so with `transitions: []` the
recorded rows are the only visit evidence. `deriveInlineStateVisits` groups rows whose `node` names
a declared state into contiguous same-node runs in recorded order (`ORDER BY action_runs.created_at`);
each group is one visit, numbered per state, so a re-entered `loopBack` state reads as visit 1 then
visit 2. A visit maps **its own** rows, so a repeated visit is not a replay of the first. Visits keep
row order, declared states with no recorded row are appended as `visit: 1, pending` as before, and a
non-terminal (`running`/`pending`) run's `currentState` is its last derived visit. A failed
transition-less run names its failing state the same way (its last derived visit reads `failed`, as
the engine path does); a `completed`/`cancelled` transition-less run keeps a null `currentState`.
Only the last visit of a re-entered current state reads `running`; earlier visits read `passed`.

With transition rows present `transition_runs` stays the visit source and the engine's visits, attempts
and statuses are unchanged; the diagnostic split below also applies, so a row recorded for a declared
state the run did not visit is now named (`unvisited-state-row`) where the older projection claimed it
silently. Unclaimed rows are reported by cause
(0868 #7, extended by 1085 R4): `orphan-action-row` when the `node` matches no declared state action,
`unvisited-state-row` when the row's `node` is a declared state the run did not visit. Each unclaimed
row yields exactly one diagnostic naming it. Same-kind rows beyond the first match of a single
declared action surface as additional attempts in recorded order (retries stay visible). The latest
recorded attempt supplies that action's current status; earlier failed attempts remain in its history.
No recorded row of a visited state is dropped unsurfaced; rows claimed under a multi-same-kind-action
mapping keep the `ambiguous-action` behaviour above.

### Definition digest persistence

The canonical digest is `sha256:<hex>` over UTF-8 canonical JSON of the loaded definition after
extensions resolve but before per-run vars are injected: object keys sorted recursively, array order
preserved, and no runtime values or secrets included. The persistence adapter computes it before the
first action and merges it into the run record:

```json
{
    "definitionDigest": "sha256:<hex>"
}
```

The merge is atomic and object-preserving. Existing `dryRun`, `failureReason`, `staleReason`, and
unknown keys remain unchanged; only `definitionDigest` is added. The existing replace-style
`RunDao.stampMetadata` contract is not used for this write and must be migrated to merge semantics
before D5 can ship. A continue/replay operation retains the launch digest. If the current resolved
definition differs, the projection emits `definition-drift`; it never overwrites the launch value.
Legacy rows without the key return `definitionDigest: null` plus `definition-digest-missing`.

### Launch source pinning (0784 R1)

Launches additionally record the resolved source in the same identity merge (one `json_set`, no
partial rows): `metadata_json.definitionSource = {path, layer, workdir}` — the absolute launched
file, the resolver layer (`project` | `bundled`), and the launch working directory. `RunDao.
stampRunIdentity` is conditional on an absent `definitionDigest`, so an attach/race can never
overwrite a stamped digest — or a legacy row's documented absence — with a later resolution.

Resume (`workflow continue`) honors the pin before any name-based lookup: it verifies the recorded
file still exists (a missing source refuses; no same-named replacement is resolved), requires
resolution to land exactly on the recorded path, and grounds checkpoint artifacts, git HEAD, and
the engine resume snapshot in the recorded `workdir`. Pre-pin rows resume by `workflow_name` with
an explicit degraded-identity warning (0784 R2). Consented definition drift merges
`resumeDefinitionDigest`/`resumeWorkflowVersion` alongside the immutable launch identity, and the
resume's `__definitionDigest` var carries the executed digest so proof bindings cannot read as the
launch digest.

### Snapshot and follow

The read-side follower uses the existing System Event ledger only as a wake-up channel:

```text
snapshot latest system-event sequence
  → query definition + workflow/phase/transition/action/artifact rows
  → return projection
  → follow system events strictly after the snapshot
  → on correlated workflow event, re-query persisted truth
  → on timeout or abort, stop following
```

An event payload never advances projected state directly. Reconnect repeats snapshot-then-follow.
The ledger poll uses `pollIntervalMs` (default 100 ms); events recorded between polls remain visible
to the next query. Poll sleep is abortable, so an external abort or the follow deadline interrupts a
long cadence promptly. Terminal completion and normal consumer return release the deadline timer
and external abort listener. A consumer waiting on a pending `next()` uses the abort signal to
interrupt that wait.

### Inline record-only journal

Inline task execution remains host-controlled. Its adapter may record run, phase, transition, and
action observations through the existing workflow persistence interface, but the adapter cannot
request transitions, execute actions, or infer success. The host owns execution; the journal owns
only idempotent observation writes. Inline and engine-driven runs therefore share projection rows
without creating a second controller.

### Contract fixtures

The implementation fixture matrix must cover:

- state machine and transition-flow definitions;
- repeated state visits and retry attempts;
- running, failed, cancelled, and clean terminal runs;
- definition digest drift, missing definition, orphan rows, and ambiguous action mapping;
- metadata merge preservation across `dryRun`, terminal failure, stale finalization, and unknown keys;
- event loss, duplicate wakeups, reconnect after snapshot, and poll-only convergence;
- engine-driven and inline record-only runs producing the same projection shape;
- artifact path-only projection and recursive secret redaction.

No public `spur workflow trace` JSON or human-output field changes in D5. A future public projection
requires explicit ADR-051 consent and a same-change `04_DESIGN` surface update.

## Decision provenance on HITL actions (0911)

When a `hitl.confirm`/`hitl.select` action carries a `decision` option (ADR-123, task 0911), the
provenance object is persisted inside the action's own result (`action_runs.result_json` →
`data.decision`, additive: the historical `data.answer` and `setVars` fields are unchanged) and
read back by `spur workflow trace`: the JSON action event gains a `decision` object and the human
renderer prints one `decision=` line. Fields: `mode` (`legacy` | `never` | `evidence`), `outcome`
(`accepted` | `deferred` | `fallback` | `disabled`), `reason` (closed vocabulary, e.g.
`accepted`, `policy-never`, `disabled`, `missing-evidence`, `stale-evidence`, `invalid-evidence`,
`oversized-evidence`, `explicit-defer`, `uncertain`, `provider-unavailable`), `provider`,
`confidence`, `selectedProbability`, `evidenceActionIds`, `evidenceDigest` (sha256 over the redacted
canonical evidence payload), `artifactId`, `durationMs`. Values are bounded and pass through the same
secret redaction as the rest of the trace projection; raw evidence text and provider exception text
are never part of the object. Evidence mode additionally records the declared `statusVar` and its
resolved value (`accepted`/`deferred`) in the action's persisted `setVars`.

`spur workflow show` and `spur workflow trace <run-id> --view progress` (hidden alias `spur workflow progress`) project no per-action results, so they do not carry
the object — `trace` is the surface for decision provenance.

## Resource-preflight waits on the shared progress DTO (1765)

A run whose opted-in local fleet verification stage is blocked by host pressure carries a
`resourcePreflight` object on the shared progress projection (`workflowProgressProjectionSchema`
in `packages/contracts/src/runs.ts`, projected by `projectResourcePreflight`). The field is
additive and optional: a run that never declared `options.resourcePreflight` keeps its exact
legacy payload (`'resourcePreflight' in projection === false`), and the existing `status` enum and
`waitingOn: 'external-job'` marker are unchanged, so a capacity wait stays distinct from both an
external-job wait and a HITL gate.

Fields (identical in `spur workflow trace <run-id> --view progress --json` and the Board's
`TraceTab` `RunDetailBody`) — `status` (`waiting` | `admitted` | `stale` | `exhausted` |
`cancelled`), `state`, `generation`, `reason`, `maxLevel`, `probes`/`maxProbes`, `startedAt`,
`deadlineAt`, `dueAt`, `nextAction`, and the 1-based `observations[]` (`n`, `observedAt`, `level`
or `null` when unavailable, `reason`, `nextProbeAt`, `deadlineAt`, `nextAction`).

Redaction and bounds: the read view never carries the record's pinned `identity` digest, launch
`workdir`, member id or the evaluated policy's timing fields; only the limit, counts, times and
bounded reason/action strings above. Raw probe stdout, argv and stderr never leave the action.
A read-only `trace` keeps its normal query exit; synchronous `workflow run`/`continue --json`
report the pause payload and exit `1`.
