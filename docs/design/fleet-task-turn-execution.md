---
kind: design
title: Fleet task turns and measured warm execution
status: implemented
created_at: 2026-10-21
updated_at: 2027-01-01
related: [G74, G75]
tags: [contract, G74, agent, workflow]
---

# Fleet task turns and measured warm execution

## 1. Issue and scope

G74 selects A2: keep deterministic scheduling responsive and run keyed tasks in warm Codex, Claude
Code and Pi processes without losing completion evidence. G75 consumes the same turn contract.
Related session and coordination behavior is documented by
[session-pinned dispatch](session-pinned-dispatch.md) and
[inter-agent control](inter-agent-control-plane.md).
The [measurement contract](../plans/2026-10-21-fleet-performance-measurement.md) owns KPI definitions,
trial controls and provisional performance targets.

Keyed requests retain the traced run/action contract and may reuse a qualified correlated worker.
The orchestrator conversation has separate in-flight state from its serialized scheduling tick.
Sending input establishes acceptance only; native terminal evidence and artifact validation are
separate completion boundaries.

## 2. Ownership and boundaries

- The existing workflow engine owns lifecycle transitions and action contract validation.
- `AgentRunActionRunner`, `runFleetWorkItem` and `AgentRunExecutor` retain result/artifact,
  execution-record, permission, routing and lineage responsibilities.
- ts-ai-runner owns reusable native process/protocol lifecycle and terminal-event normalization.
  No source copy, generic protocol workaround or value import from another repository enters Spur.
- `MemberSession` manages loop-lifetime reuse eligibility, reset and resume observations.
- The durable inbox remains the sole coordination transport. Native stdio is the final executor
  adapter, not a second agent-to-agent message plane.
- One scheduling owner, one active task turn per worker and one writer per worktree remain invariant.
- GTD write-lane dispatch carries `deferFeatureSync: "true"` into the task pipeline. Members leave
  the shared feature file to the serialized integration queue, which syncs it after landing;
  lane-local task tables and timestamps must not compete across independent branches.
- Startup resume reconciles orphan lanes before dispatch begins. Scheduling ticks and selection
  preserve lanes whose dispatch may still be enqueueing. A keyed receiver refuses a missing
  write lane as not-started; it never substitutes the project root as its writing workspace.

## 3. Scheduling and execution flow

The orchestrator independently runs a serialized wake/reconcile/select/enqueue loop. Its conversation
consumer has separate in-flight state and uses the same inbox/ledger accounting. It cannot retain a
scheduler mutex while awaiting a model response. Coalesce wakes and rerun selection after the current
tick; do not launch concurrent ticks or lose arrivals during long chat. Preserve rest behavior,
owner renewal, strategy epochs and bounded shutdown of both consumers.

Keyed work remains claimed once and follows the shared traced boundary:

```mermaid
sequenceDiagram
    participant I as Durable inbox
    participant S as Spur traced action
    participant R as Runner session
    participant A as Native agent
    I->>S: claimed request plus generation
    S->>R: correlated turn and effective policy
    R->>A: native prompt
    A-->>R: accepted and progress
    R-->>S: accepted and progress
    A-->>R: terminal native result
    R-->>S: normalized terminal result
    S->>S: validate artifact and action contract
    S->>I: durable completion receipt and settlement
```

Transport acceptance and message delivery stay distinct from task success. Existing work-item
receipts remain the stage completion shape; normalized native events are input evidence, not a
replacement workflow or an independent success authority.

**Baseline-first composition (1558).** An ordinary member loop runs the installed-agent CLI with
native-ID resume — `AgentRunExecutor.runPromptCommand` plus `MemberSession`'s durable resume id — and
creates no warm pool, no idle sweeper and no `openTurnSession` attempt. Native correlated turns
remain available only behind an explicit `AgentLoopDeps.warmPool` injection: the exported pool
helpers and the accepted `agent.fleet.warmIdleTtlMs` schema are retained for compatibility, and that
field does not itself enable a pool. Only the injected path uses the correlated-turn shape in the
diagram above. Explicit in-process callers own pool disposal; the public CLI has no warm opt-in flag.

### 3.1 Compatibility and interactive limits

| Capability | Ordinary CLI/resume | Explicit injected warm pool |
| --- | --- | --- |
| Keyed work and artifact validation | Existing traced CLI action and receipt | Same action/receipt after a qualified native terminal |
| Native identity | Observed CLI session id; resume by that id | Driver-observed session/turn ids, when available |
| Artifact input-required answers | Durable A2A task/run/context identity; existing member continuation receiver | Same coordination receiver; warm transport does not own the answer lifecycle |
| Fresh review | Existing fresh-role session reset | Fresh-role fallback; no implementation conversation reused |
| Cancellation/deadline | Existing executor/process cancellation and timeout | Handle cancellation and automatic turn deadline/abort use native cancellation with bounded grace provided by `@gobing-ai/ts-ai-runner` 0.9.7. Accepted uncertainty stays unknown and is not replayed |
| Live native approvals or streaming user input | No claim of equivalence to a native interactive session; configured CLI policy applies | Driver-specific support requires native evidence; artifact continuation is not that proof |
| Unknown or unqualified adapter | CLI behavior and failures remain visible | Named fallback before acceptance; never a fabricated warm success |

The executor forwards its effective per-attempt timeout through `WarmTurnContext` to the SDK's
`startTurn`, alongside the abort signal. CLI and injected warm dispatch therefore use the same
resolved budget; the SDK owns native cancellation and bounded terminal settlement.

The installed-Codex CLI baseline proof is
`packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts`; production two-answer/restart
coordination is exercised by `apps/cli/tests/commands/agent/member-continuation-production.test.ts`
and `packages/app/tests/services/a2a-remote-continuation.test.ts`. The MCP workflow boundary has
its own two-receipt round trip in `apps/server/tests/modules/mcp/tools-workflow.test.ts`; it keeps
workflow run identity, while A2A owns member task/context identity. Injected pooling and recreated
member workflows are composed with a replay subprocess in
`packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts`. These proofs have distinct scopes:
artifact answers and replay frames do not certify installed-agent native approval handling or a
live input stream.

Real batch CLI provenance is admitted through the installed shim's version probe, independently
of optional warm-driver qualification. Native timing and token requirements remain fail-closed;
admitting a current CLI executable supplies no warm qualification or performance verdict.
Codex session observation excludes transcripts whose `session_meta` record has an absolute cwd
identifying a different workspace, using canonical paths. Unknown metadata remains a candidate under
existing identity rules; multiple candidates remain unresolved rather than supplying a guessed resume identity.

### 3.2 Composition and retained surface inventory

| Surface | Disposition and reason |
| --- | --- |
| CLI `runAgentLoop` pool construction/disposal | Removed; ordinary loops own no pool or sweeper |
| App keyed-local warm dispatcher | Retained only when `AgentLoopDeps.warmPool` is injected; targeted/A2A work keeps its existing route |
| `createLoopWarmPool`, `WarmSessionPool`, `warmPoolHolder` exports | Retained for explicit in-process callers; caller owns disposal and lease lifetime |
| `createWarmTurnDispatcher` and SDK native drivers | Retained; qualification, policy/workspace/generation fences and no-replay rules remain mandatory |
| `MemberSession` warm-holder methods | Compatibility-only; no implicit keyed-drain holder is composed |
| `agent.fleet.warmIdleTtlMs` | Retained validation/default; it does not enable a pool |
| CLI native-ID resume and legacy persistent stdin | Retained; process reuse and correlated native turns are separate mechanisms |
| Public command/config/environment surface | No new enablement switch; no generated capability adapter changes are needed for this internal composition change |

ADR-145 already permits keyed warm execution without requiring it as the default; the baseline
composition does not change its SDK ownership, artifact authority or fencing invariants. The frozen
performance targets still require real measured evidence; functional CLI success does not qualify
the optional warm driver or establish a speed improvement.

## 4. Released runner-facing contract

The released `AiRunner.openTurnSession` facade supplies this lifecycle. Spur consumes the facade
and its qualified driver registry; it does not implement the native transports.

| Operation | Required behavior |
| --- | --- |
| Open | fix effective executable/version, model/provider/reasoning, workspace, tools, permission policy and supported session features |
| Start one turn | accept execution/request/attempt/occupant-generation identity and prompt; return native session/thread/turn linkage when observable |
| Observe | stream bounded progress, output, usage and terminal result; correlate every event to the active turn |
| Cancel | request native interruption, await evidence of terminal state, and report unknown if completion cannot be established |
| Close/reset | stop a supervised process through existing runtime policy; detach a human-owned session without killing it |

Spur pins run ID, execution ID, action/state, request/message ID, attempt, member ID, owner epoch,
occupant generation and effective policy. Native thread/session and turn IDs may be unavailable;
represent missing observations explicitly. With one active turn, an adapter may supply a local
correlation token, but must prove native terminal boundaries; do not invent an exact native ID.

Normalized outcomes: definite success, definite failure, interrupted, not-started, and
outcome-unknown. Preserve contract-violation as a terminal action failure. A definite native success
still fails if required artifacts or the action contract fail.

Reject foreign/late events, malformed framing and terminal duplicates deterministically. A frame
after epoch transfer is diagnostic evidence only. Retain redacted bounded stderr and actionable
errors. Permission/operator waits advertise blocked capacity and preserve the current task rather
than misclassify idle readiness or silently bypass controls.

## 5. Agent integration and compatibility

| Agent | Candidate adapter | Mandatory proof |
| --- | --- | --- |
| Claude Code | current CLI stream-json input/output framing | result versus partial output/error; serialized turns; interruption; fresh review |
| Pi | current RPC framing | command response versus completed agent activity; fragmented/interleaved records; exact executable provenance |
| Codex | App Server stdio | initialize/thread/turn sequence, turn terminal status, cancellation and native identity |

Official sources verified 2026-10-21:
[Codex App Server](https://learn.chatgpt.com/docs/app-server),
[Claude streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode),
[Pi RPC](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md).
Each installed binary still needs a version/mode-specific qualification; documentation is not a
local runtime proof. No new SDK dependency is assumed.

Spur checks each local unattended Fleet launch, including persistent restarts, warm turns and
fallback attempts. Only Pi has a qualified shell guard. Other shell-capable hosts are refused
before dispatch with a diagnostic directing operators to Pi or an interactive run. SDK-declared
text-only agents remain eligible. This check applies to local worker processes. Remote A2A
services control their own execution environment.

Unattended Pi Fleet processes start with Bash and PowerShell removed from the default tool list.
Spur passes the bundled `plugins/sp/lib/pi-member.ts` extension on cold, persistent and warm
RPC launches. The extension registers the shared destructive-command policy before enabling Bash.
A classified command requires operator intervention. The member records a refusal without copying
the command into the refusal entry. Even with `--no-session`, the member writes the Pi session ID,
scratch path and outcomes to a private `.spur/logs/spur-member-<token>.jsonl` in its workspace.
Bash remains disabled if the log cannot be opened. This covers Pi's Bash tool. It does not confine arbitrary
code, other tools or other agent hosts.

Each session gets a new `TMPDIR`. At shutdown the extension checks the canonical path and
filesystem identity and only removes the original empty directory. It records retained paths for
inspection. Interrupted processes may leave scratch behind. Never clear a guessed path on retry.

Pi's released RPC driver qualifies the version in its runner record (`verifiedAgainst`); the
repository pins no Pi, so runs use the host install. The performance receipt records the selected
executable plus the separate host PATH Pi path/version; a different host version remains
unqualified. The real-agent lane uses the requested agent in its
scratch fleet; the deterministic lane keeps the common stub. Warm rows record qualification,
without claiming model latency. Prompt acceptance and `agent_end` do not certify completion:
the registered driver waits for `agent_settled`, then Spur validates the declared artifacts.
Pre-acceptance rejection settles `not-started` and permits one named fallback; the fallback
receipt retains that native outcome separately from the fallback's validated result.
The runner 0.6.4 Pi driver supplies no `finalText`; file-writing work can use `expectFile`, while
`answerFile` capture remains unsatisfied. Protocol decoding stays entirely in ts-ai-runner.

Codex's released App Server driver qualifies `codex-cli` 0.164.0 (`@gobing-ai/ts-ai-runner` 0.7.1).
The handshake is `initialize`, an `initialized` notification, then `thread/start`. Each `turn/start`
response (`status: inProgress`) is acceptance. The only turn terminal is `turn/completed`, whose
status is `completed` → success, `failed` → failure, or `interrupted` → interrupted. A caller cancel
sends `turn/interrupt` and waits for that native completion, or `outcome-unknown` when the grace
expires. Receipts record the observed thread id and the distinct turn id. A version outside
`verifiedAgainst` falls back once with reason `unqualified-version`. The performance receipt's warm
row is qualification evidence only.

Reuse requires the same effective policy and workspace. Related coder remediation may resume;
independent review starts fresh. Prefer a fresh native conversation in the same process only when
that operation is supported and qualified; otherwise use the existing fresh-process path.
Role session affinity and executor distinctness continue to be enforced by the current action.

Before acceptance, unsupported persistence falls back to verified resume, then one-shot, with a
named reason. After ambiguous acceptance, reconcile first: never use fallback as an automatic replay
of possibly executed writes. On recovery, query native/durable outcomes where supported, keep the
task uncertain otherwise, and require an explicit resolved recovery decision before replacement.

The released runner exposes correlated task sessions through its driver registry. Driver presence
and version qualification do not certify every outcome or artifact contract. Integration tasks must
first inspect the current released package. If insufficient, record the exact
upstream contract/release prerequisite and leave that task blocked; do not fabricate availability or
edit ts-libs without separate authorization. Baseline and scheduling work can proceed independently.

## 6. Performance evidence and roll-out

`fleet-e2e --perf --modes batch --real-agents --agents <agent> --trials <n>` selects genuine
installed-agent serial/parallel batches. The default batch lane remains a deterministic fixture
and cannot qualify a real-agent release. Native version qualification, source-local CLI provenance,
dirty-source/settings/workload digests, correlated task/run/attempt IDs, actual gate receipts and
exact history-token observations accompany the real receipt. Gate timing records its source;
missing or mismatched evidence stays unqualified.
Qualification also requires executable/version, source, settings and command provenance, with the
same observed model across the serial and parallel task sets; partial provenance cannot certify gains.

Warm drivers supply their native session identity directly to the existing run-to-history observer.
The observer releases any pending filesystem-observation lease when it accepts that identity.
Fleet identity preambles carry agent, workspace, task, purpose and peer facts; scoped work items
carry delivery instructions. The identity renderer does not inject retired communication commands.

Raw measurements also retain `serialGateExecutions` and `parallelGateExecutions`: an append-only
audit of actual full builder checks, including failed and repeated attempts. Each execution records
its ID, command, workspace, start/end time and exit code. Final landing receipts prove acceptance;
their count cannot substitute for execution count. Missing or unfinished audit evidence leaves the
gate-count KPI unmeasured, and reused receipts do not create an execution record.
Completion validation and the benchmark's lane commit share one liveness boundary. When integration
disposes that lane during validation, the next poll reads the landed base; failures in a live lane
still fail the run.

Total batch duration uses the monotonic clock; UTC timestamps correlate and clip the native events.
An interval union longer than the measured batch leaves overhead unmeasured.
Warm intervals end at the SDK's `TurnOutcome.terminalAt`, retained as `turn.terminalAt`.
CLI Codex intervals use the native transcript's paired `task_started`/`task_complete` timestamps
and matching turn ID, only for an exactly linked session with one turn inside the claimed execution
window. Missing, ambiguous or mismatched boundaries stay unmeasured. Later drain completion never
extends native work.
Token and model facts use exact run/session links restricted to the native interval; resuming one
session across tasks never assigns its whole-session token total to each task.
Orchestration share subtracts the clipped union of native accepted-to-terminal execution intervals
from total batch wall time. This boundary is accepted agent execution, including its tool work;
it is not provider-only inference latency. Parallel durations are never summed before subtraction.
Real `qualificationPass` and exit status require every target: positive complete measurements,
at least two writers, overhead below 5%, parallel/serial at most 0.60, full gates per landed task
at most 1.2, finite measured input tokens for the full workload and valid linear landings.
Fixture measurement/ratio results retain their existing exit semantics with null real qualification.

Extend the existing fleet E2E driver; reuse trace/output observers rather than a new telemetry service.
Record queue/capacity wait separately from preparation, first useful output, agent work, required
checks and completion. Pin policy, trials and resource conditions. Keep failure denominators and
unknown phases explicit. See the measurement contract for trial counts and candidate thresholds.

`fleet-e2e --perf` keeps the fleet-task baseline and native-binary qualification rows, and adds a
separate `turnComparison` over paired cold, resumed and warm keyed work. This deterministic lane
pins its Bun child, fixture model/provider/reasoning, workload digest and correlation identities.
Every mode runs the same bounded response through `runFleetWorkItem` and its artifact validator.
Cold/resume samples launch separate children; resume restores the fixture's persisted state;
warm samples use the released correlated-session facade and retain one child per agent. Pair
order alternates, and injected artifact failures remain in the completion-rate denominator.
The JSON records all samples and per-mode p50/p95, completion rate and useful throughput; Markdown
projects those comparisons. Fixture transport measurements never claim native model speed or
provider-cache behavior. Opt-in real-agent task rows remain separate from these fixture samples.

`--modes <csv>` selects the perf lanes — `supervised-cold`, `supervised-warm`, `attached-ready`;
absent means all three and an unknown name fails loudly (task 1283). The `attached-ready` lane drives
a bound occupant through the ADR-146 attached transport on the same workload digest as the supervised
lanes, marks `attach`, busy-wait and terminal phases, and keeps an unanswered injected failure in the
completion-rate denominator. `attachedComparison` pairs it with supervised-warm per agent:
`material-gain` only when p50 drops ≥15% and p95 ≥10% (the plan's provisional thresholds),
`convenience-only` for a positive under-threshold delta, `no-gain` when attached is slower and
`inconclusive` when either side is unmeasured. The attached column measures the fleet-task lane while
the warm column measures the turn fixture, so a verdict compares ergonomics across layers and never
claims a like-for-like paid-model delta. `batch2Probes` rows (Grok Build, Antigravity CLI) carry
qualification evidence only — `unsupported` with a reason — and never enter a gain.

Before each implementation, write failure cases and E2E fixtures first. Required scenarios include
duplicate/late events, native failure, dropped connection after acceptance, changed policy,
independent review, permission wait, quota refusal, cancellation and crash. Native fixtures prove
correctness; only opt-in paired real-agent runs substantiate model execution gains.

Roll out each adapter independently; unqualified adapters retain current fallback. Grok Build and
Antigravity CLI are batch 2; generic scheduling and measurement improvements apply without declaring
new native support. Broader context/orchestration changes remain measurement-driven follow-up.

## 7. Alternatives and decision

A1-only scheduling is a useful first increment but leaves task startup overhead. Direct stdin reuse
is rejected because acceptance is not completion. A separate persistent workflow executor is rejected
because it duplicates existing action validation and recovery. A2 extends the existing traced seam
and supports the concrete second caller G75; see ADR-145.

