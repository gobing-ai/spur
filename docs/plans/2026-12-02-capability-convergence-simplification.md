---
kind: plan
title: Capability convergence — simplify Spur onto its new substrates
status: proposed
created_at: 2026-12-02
updated_at: 2026-12-13
related:
  - docs/plans/2026-11-05-simplification-and-product-enhancement.md
  - docs/plans/2026-11-15-multi-agent-task-orchestration.md
  - docs/plans/2026-11-16-concrete-spur-self-brainstorm.md
  - docs/00_ADR.md#adr-134
  - docs/00_ADR.md#adr-140
  - docs/00_ADR.md#adr-143
  - docs/00_ADR.md#adr-148
  - docs/plans/2026-11-14-a2a-agent-orchestration-brainstorm.md
  - docs/00_ADR.md#adr-149
  - docs/00_ADR.md#adr-152
  - docs/features/G81_a2a-task-as-the-single-agent-dispatch-contract-over-the-inbox.md
tags: [plan, simplification, cli, fleet, a2a, mcp]
needs_design: true
---

# Capability convergence — simplify Spur onto its new substrates

## 0. Conclusion

The 2026-11-05 plan fixed trust defects and is fully executed (tasks 1294–1316 done), yet the
implementation **grew**: non-test TS/TSX is now ~227.6k lines (method in §2) against the 188,960-line
baseline that plan recorded. Growth came from new substrates — `spur decision` (ADR-134), the fleet
kernel (ADR-140/145/149), the inbox (ADR-143), `spur builder` (A95), `spur projects` + gateway
(ADR-151), the embedded MCP server (ADR-152) — being **added beside** the mechanisms they were meant
to replace, not **instead of** them.

So the simplification lever is no longer "dedupe inside a module". It is **convergence**: make each
new substrate the single owner of its concern and retire the older parallel path. Seven convergences,
in order of return:

| # | Substrate that wins | What it retires | Expected cut |
| --- | --- | --- | --- |
| C1 | MCP `sp_*` tools + engine builtins | 47 plumbing verbs on the public CLI help; most of the 6.4k-line `spur-cli` skill | Public verbs 143 → ~96 visible; ~4–5k prose lines |
| C2 | A2A Task contract over the inbox (L1); fleet kernel keeps policy (L3) | Four dispatch rungs and four result types; guests/attached occupants; cold-subprocess rung; worktree/batch prose; `AgentCoordinationService` | ~2.5k code + ~1.3k prose lines; one contract local/remote |
| C3 | — | **Deferred:** kept as is until the ts-libs decision upgrade ships | — |
| C4 | Inbox (`InboxService`) | Direct DAO reads (facade removal now runs inside C2 step 5) | One coordination API |
| C5 | `projects` + one supervisor | Four process lifecycles (serve, gateway, projects start/stop, agent start/stop) | ~3.3k lines in scope; target −25% |
| C6 | `builder` | Split product vs Spur-repo release plumbing; `self exec` living outside its owner | Clear noun ownership |
| C7 | One verb per read model | Overlapping run-history views (`workflow progress/summary/profile/cost`), duplicate agent-spec listing, destructive `history reset` on the public help | Public verbs ~87 → ~85 (profile/cost merge withdrawn 2026-12-14); fewer names for agents to guess |

Plus two conditional cuts selected by measurement: **evolution/RSI** (3.5k lines, 7 runs ever) and
**history anatomy plumbing** (inside E94).

No rewrite, no new engine, no new noun. Every public-surface change below needs Robin's consent
under ADR-051; this plan names exactly which ones.

## Design Summary

- **Decision:** the A2A Task is the single L1 dispatch contract. The inbox and `coordination_runs`
  stay the store. The member runtime (L2) and coordination policy (L3) are unchanged. C3 is excluded.
- **Approaches compared:**
  - (A) A2A as the contract over the inbox: **chosen**.
  - (B) minimum cut, retiring guests and prose only: keeps four result types and keeps A2A a side path.
  - (C) A2A mesh replacing the inbox: rejected by ADR-148.
- **Spike evidence (discovery, run 3f9d0257):**
  - Errors are subprocess `agent.run` exits, not the member loop.
  - The A2A E2Es pass on exec stubs only.
  - There are 0 guest records.
  - Stub cold-start latency is 1706 ms against 1535 ms for a warm turn.
- **This feature (G81, tasks 1510–1515):** C2 steps 1–5 and 7, plus C4. **Follow-up features:**
  C1 → A37, C5 → K46, C6 → A95, EV → I626, JE/ADR ledger → F951, gateway/third-party members
  (A2A-3) → A822, anatomy fold → E94, and the `coordination_runs` status mismatch → E73.

## 1. Objective and outcome

**Goal:** same capabilities, fewer mechanisms. Each concern has one owner; older parallel paths are
deleted after parity, not kept "for compatibility" indefinitely.

**Done when:**

- `spur --help` per noun shows only operator-facing verbs; every hidden verb still works and has an
  MCP or builtin equivalent where an agent calls it.
- `/sp:dev-run --all` (sequential and parallel) drives zero `git` commands from skill prose.
- One config switch enables decision makers; behavior per decision point is unchanged.
- One process supervisor owns every long-lived child Spur starts.
- Net non-test source and plugin prose shrink in each touched area, measured by §2's command, with
  all fixture journeys and existing gates green.

**Preservation contract** (inherits 2026-11-05 §1): command names keep working (hidden ≠ removed),
JSON shapes, config precedence, lifecycle guards, receipts/fencing, migration history, redaction,
plugin standalone install, local-first. Removal of a verb or a JSON shape is a separate, explicit
consent item, never a side effect.

## 2. Evidence (2026-12-02)

| Fact | Evidence |
| --- | --- |
| Source/test/prose size | `rg --files apps packages plugins scripts -g '*.ts' -g '*.tsx' -g '!**/tests/**' -g '!*.test.ts'` → 227,571 src; `*.test.ts` → 290,037; `plugins/sp/**/*.md` → 36,898 |
| CLI surface | 12 nouns, 143 verbs (`spur <noun> --help`): task 25, workflow 27, builder 19, history 15, agent 11, feature 11, self 9, projects 7, rule 7, message 6, decision 5 |
| Docs weight | 158 ADRs / 3,173 lines; 103 design satellites; 60+ plans |
| Real usage (`.spur/spur.db`, `runs`) | task-lifecycle 860, task-pipeline 646, feature-lifecycle 631, wrapup 267, history-anatomy 158, idea 145, **rsi-loop 7** |
| Decisions used | task-semantic-risk 121, failure-class 103, idea-recommendation 32, needs-design 32 — catalog is live and load-bearing |
| Messaging used | `inbox_messages`: 9 rows (chat only); `coordination_runs`: 169 |
| Real verb usage (`history_tool_call.args_raw`, 2026-04-19 → 2026-12-14, 96,222 calls naming `spur`) | Core: `task update` 17,318, `task show` 13,548, `task check` 13,171. Hidden plumbing still hot: `task verdict` 4,803, `task record` 3,457, `task run-link` 989, `commit-guard-*` ~710, `persist-*` ~376. Read views: `workflow trace` 1,905, `progress` 461, `summary` 95, `cost` 75, `profile` 20. Guessed non-verbs: `task transition` 11, `task refine` 11, `task assign` 11, `workflow resume` 11, `agent show` 11, `task status` 5. Counts include sessions that built the verbs (inflated for new verbs). The counts come from timestamped sources only: claude, codex and agy `history_tool_call` rows carry a NULL `started_at` until [E21](../features/E21_history-tool-call-import-leaves-started-at-null-for-claude-codex-and-agy-sources.md) lands (task 1600), so those three sources are undercounted here |
| Evolution data | 15 proposals, 8 trials total |
| Orchestration prose still present after ADR-149 | `execution-worktree.md` 498, `execution-worktree-landing.md` 565, `execution-batch.md` 662 lines; ADR-149 §P3 planned their deletion; G76 is `done` |
| Decision switches | `workflows.hitlDecisionMaker`, `workflows.decideDecisionMaker` (`packages/config/src/index.ts:888-890`) plus `decisions.maker` (ADR-134) |
| Dual JSON contract | `--json-envelope` handled in 83 CLI files; ADR-091 deprecation window still open |
| Inbox single-owner leak | direct `InboxDao` reads in `integrations-service.ts:206`, `agent-loop-service.ts:629` (reads only; ADR-143 says sole reader and writer) |

## 3. Convergences

### C1 — Public vs plumbing surface (MCP + builtins win)

**Problem.** ADR-140 §4 made gate/decision/commit-guard/corpus steps engine builtins and ADR-152
gave agents typed `sp_*` tools, but the shell verbs those replaced stayed on the public help. They
are called only from workflow YAML or skill prose (caller counts from `rg "spur <verb>"` over
`config/workflows` and `plugins/sp`).

**Plumbing set (47):**

- `task`: verdict, verifyall-aggregate, wrapup, record, run-link, diffstat, batch-plan-children,
  refresh-roster, scaffold-tests, migrate
- `workflow`: commit-guard-start/stage/check, persist-out/check, promote-check/evaluate/resolve,
  proposals, proposal-ingest, memory, trial-record
- `history`: anatomy-digest/check/paths/assert-clean/probe/stamp/refresh/publish
- `agent`: dogfood-gate, dogfood-validate-report, doctor-hosts
- `rule`: check-shims, certify-coverage, check-coverage-cert
- `feature`: verify (already deprecated alias)
- `builder` (Spur-checkout only): build-cli, build-server, build-binaries, bundle-config,
  bundle-web, bundle-plugins, bundle-laya-worker, emit-board-types, emit-migration-sql, verify-pack

**Change.**

1. Mark them `{ hidden: true }` in commander. Zero behavior change; help shrinks 143 → ~96.
2. For each YAML caller: switch to the existing builtin where one exists; otherwise add the step as
   a builtin only if ≥2 workflows call it (else keep the hidden verb — YAGNI). **Audited 2026-12-14
   (A372 task 1592):** these plumbing verbs have no YAML callers — `task run-link`,
   `task verifyall-aggregate`, `workflow commit-guard-*` and `workflow persist-*` appear in zero
   workflow YAMLs. The two that are called are `task verdict`
   (`config/workflows/task-pipeline.yaml:755`) and `task record` (`:844`), both `command.gate` args. A372 task 1595 covers their visibility under
   consent row (d).
3. For each skill caller: point prose at the `sp_*` MCP tool when the session exposes it (the
   existing `mcp-tools.md` map), CLI otherwise — no new tools unless a skill call has no equivalent.
4. Regenerate `spur-cli` references from commander metadata + `mcp-tools.yaml` instead of
   hand-maintained prose. Keep only semantics help cannot carry (lifecycle rules, guard meaning).
5. **Consent item C1-b (optional, later):** delete hidden verbs with zero callers after one release.

**Keep visible:** `task gate`, `task preflight`, `task batch-plan`, `workflow trace`, `workflow summary`, `workflow cost`, `workflow profile`, `workflow eval`
— operators use them directly.

**Exit:** `validate-commands` + `flag-contract-parity` green; hidden-verb smoke (each still runs);
`spur-cli` skill line delta recorded.

### C2 — A2A-native orchestration: one task contract over the inbox (revised 2026-12-02)

**Operator steer (2026-12-02).** Build multi-agent orchestration on the A2A server and the inbox
rather than extending the older team/fleet member machinery.

**What exists.** There are three layers, and A2A covers only the first:

| Layer | Today | Can A2A own it? |
| --- | --- | --- |
| L1 Address + contract: how work is sent to a named agent and how its result is read | Four rungs: warm inbox request, A2A turn, cold subprocess, attached guest. Each has its own result type (`MemberDispatchResult`, `FleetReceiptStatus`, `A2aTurnResult`, `ReceiptExecutor`), mapped in `member-dispatch.ts` (242), `fleet-dispatch.ts` (386), `fleet-dispatcher.ts` (150) and `agent-run.ts` (2,520) | **Yes.** A2A v1.0 Task (SendMessage / GetTask / CancelTask, Agent Card) is a complete L1 contract |
| L2 Member runtime: keeping an agent warm, claim/lease, turn drivers | `agent-loop-service` (922), warm-turn drivers (ADR-145), `agent-run-executor` (1,225), guests/attached occupants (`fleet-guest-service` 737, `occupant-wait` 276) | **No.** `a2a server --exec` spawns cold for every request and keeps tasks in memory. Spur's member loop stays the runtime behind its own A2A endpoint |
| L3 Coordination policy: dependency order, one writer per tree, lanes, integration | `StrategyRuntime` (1,246), lanes (225), integration queue (274), foreground loop (176) | **No.** A2A has no dependency ordering, no write fencing apart from Spur's `urn:spur:write-fencing:v1` extension, and no merge step |
| Store: durable, idempotent record | inbox (`request_key`) + `coordination_runs` (already has `remote_task_id`, `remote_context_id`) | **No.** ADR-148 keeps this, and its reasons still hold |

The A2A server (`apps/server/src/modules/a2a/`, 614 lines; ADR-148 G9) is already a facade over
that store: SendMessage writes one keyed inbox request, GetTask reads `coordination_runs`, and
CancelTask stops the run.

**Decision proposed.** The A2A Task becomes the **only L1 contract** for every member, inside Spur
and outside it. The inbox and `coordination_runs` stay as the task store. This amends ADR-148: A2A
was a hidden transport for one rung; now A2A is the contract and the inbox stores its tasks. It does
not reverse ADR-148, because the reason A2A was rejected as a *store* still stands.

**Change.**

1. **Move the facade into `packages/app`.** `A2aTaskService` provides `send`, `get`, `cancel` and
   `card`, built from today's `projection.ts` logic over `InboxService` and `CoordinationRunDao`.
   The server module becomes only the HTTP binding. In-process callers call the service directly,
   with no HTTP hop for local members: `StrategyRuntime`, `agent.run`, `spur agent run`, and the
   MCP tools `sp_message_*` / `sp_agent_status`.
2. **Use one result vocabulary.** A2A `TaskState` plus Spur metadata (`outcome-unknown`,
   `not-started`, `remoteBranch`, `runId`) replaces the four result types. ADR-126 A4 meanings are
   kept unchanged in that mapping.
3. **Make the ladder a card lookup, not a set of branches.** A member name resolves to a card.
   - A **local card** goes to `A2aTaskService.send`. A live member loop claims the task. If no loop
     is live, the service starts an **ephemeral member loop** for that one task. This replaces the
     cold-subprocess rung and is the 11-15 plan's Q3 ("subprocess becomes an ephemeral member").
   - A **remote card** goes through the existing `a2a` CLI client (`a2a-member-transport.ts`).
   - The `delivery: warm|a2a|cold` branching goes away; the result records which path was taken.
4. **Retire guests and attached occupants (G75), after a usage check.** An interactive session that
   wants work reads its inbox through MCP (`sp_message_inbox` / `sp_message_reply`); it is not a
   fleet occupant. Remove `fleet-guest-service`, the guest half of `occupant-wait`, and the hidden
   `agent join|leave|wait|report` verbs (hidden since ADR-148). **Consent item A2A-2.**
5. **Fold `AgentCoordinationService` (C4) into the same move.** Its messaging becomes
   `InboxService`; its assignment and spec listing go to `FleetService`.
6. **Add cross-project and cross-machine members through the gateway.** Each project behind the
   ADR-151 gateway publishes its member cards, so one Spur project can dispatch to another
   project's members by card URL. This replaces the old "agent team" idea with a standard protocol.
   Third-party A2A agents (`claude-a2a`, `@bacnh85/pi-a2a`, `a2a server --exec` for agy/gemini) join
   as remote, read-only members with no driver work. It extends ADR-057/148, which today keep
   same-machine members off A2A. **Consent item A2A-3.**
7. **Keep L2 and L3.** Warm-turn drivers, the member loop, `StrategyRuntime`, lanes, the
   integration queue and write fencing stay. The prose cleanup from the first draft still applies:
   sequential `dev-run --all` becomes the foreground loop with `maxWriters=1`, and
   `execution-worktree*.md` is deleted.

**Evidence gaps that gate the build (spike, wave 3a):**

| Gap | Evidence today | Spike exit |
| --- | --- | --- |
| Run reliability (resolved 2026-12-02) | Only 4 of 169 `coordination_runs` carry inbox messages. The 50 errored rows are workflow `agent.run` subprocess exits, e.g. history-anatomy `validate` exited with code 3 after 60 min (`.spur/memory/runs/8e098284-….md`). They are not member-loop failures | The ephemeral member maps executor exit, timeout and partial work onto A2A states with no loss |
| A2A path never used on real data | 0 inbox rows from sender `a2a`; `remote_task_id` is never set | Real E2E: `self serve` with A2A on → `a2a send` to a local member → GetTask → Cancel; then Spur→Spur through the gateway |
| Guest usage | not measured | Count of `agent join` records and guest turns over 30 days; retire only if near zero |
| Ephemeral member start cost | not measured | Overhead ≤ 10% against today's cold subprocess on `fleet-e2e-turn-perf`. Otherwise the ephemeral rung stays a subprocess adapter behind the same contract |

**Failure matrix, written before code:**
- Send twice with the same `messageId` → one task.
- Crash after enqueue, before claim → task survives and is claimed later.
- Crash mid-turn → `outcome-unknown`, never re-sent.
- Cancel while queued, running, or terminal.
- Write-shaped task to a card without fencing → refused before enqueue.
- Remote card unreachable → `not-started`.
- Ephemeral loop dies → the lease expires and the task is reported, not lost.
- Two writers to one tree → refused by L3, not by the transport.
- Reuse the ADR-149 F1–F12 fixtures for lanes.

**Exit:**
- `a2a-member-e2e`, `a2a-two-install-e2e` and `fleet-e2e` are green.
- One result type remains (`rg 'FleetReceiptStatus|A2aTurnResult|MemberDispatchResult'` returns 0
  outside the mapping module).
- Sequential batch wall time is ≤ 1.05× the old path; the 0.6× parallel target holds.
- `rg 'git (worktree|rebase|merge)' plugins/sp/skills` returns 0.
- Line target: −2.5k across the ~12k lines of fleet, A2A and coordination app code listed above,
  measured with the §2 method.

### C3 — Decision catalog — DEFERRED (operator, 2026-12-02)

Kept as is until the upstream `ts-libs` decision packages ship their new version. This plan does not
touch the three switches (`workflows.hitlDecisionMaker`, `workflows.decideDecisionMaker`,
`decisions.maker`), the ADR-123 implicit default, the inline `decide` vocabulary or the `--auto`
gate tables. Re-plan it
against the new upstream API once that is released, since the switch semantics may change upstream.

### C4 — Inbox is the coordination API

**Problem.** `InboxService` (509) is the sole writer by ADR-143, but `AgentCoordinationService`
(570, 6 importers) remains a parallel facade for messaging + assignment, and two services read
`InboxDao` directly. Real traffic is small (9 messages, 169 coordination runs here), so this is
maintenance cost, not throughput.

**Change.** Move the remaining non-inbox responsibilities of `AgentCoordinationService` (spec
listing, assignment) to `FleetService`/task services; route all message ops through `InboxService`;
replace the two direct DAO reads with `InboxService` queries. Delete the facade. Keep `spur message`
verbs and `sp_message_*` tools unchanged.

**Exit:** inbox/occupant-wait/A2A E2E (`a2a-member-e2e`, `a2a-two-install-e2e`) green; no import of
`InboxDao` outside `inbox-service.ts` (add to an existing boundary rule, not a new one).

### C5 — One supervisor; `projects` owns multi-project lifecycle

**Problem.** Four ways to run long-lived processes, each with its own spawn/identity/inspection:
`self serve` (+ `--gateway`), `self install|uninstall` (gateway LaunchAgent), `projects start|stop`
(`project-start.ts` 524, `project-process.ts` 295, `project-stop.ts` 219), `agent start|stop`
(`supervisor-service.ts` 535) and fleet members (`fleet-service.ts` 791, `member-session.ts` 390),
plus `process-inventory/inspector/identity` (474).

**Change.**

1. Investigation (1 day): matrix of spawn, PID identity, orphan cleanup, log location per path.
2. One `ProcessSupervisor` (extend `SupervisorService`, don't add) with one identity/inspection
   module; project servers, gateway and members register through it.
3. Surface: `projects start|stop` manages project servers *and* the gateway (`projects start
   --gateway`); `self serve` stays the foreground primitive; `self install` keeps machine setup but
   delegates the LaunchAgent to the same code. **Consent item C5-b** if any verb moves.

**Exit:** `projects clean` finds zero orphans after kill -9 of each process kind (fixture); K3/K4
E2E green; target −25% lines across the files listed.

### C6 — `builder` owns all SDLC/build/PR operations

**Problem.** `builder` mixes product verbs (pr-*, show-branches, check-deps, bump-ver) with
Spur-checkout release plumbing (C1 list), while SDLC actions bound under `builder.actions` are
executed by `self exec`.

**Change.** Hide the checkout-only verbs (C1). **Consent item C6-b:** add `builder exec` as the
canonical spelling of `self exec` (same service; `self exec` stays as hidden alias). 27 skill
references move in one sweep.

**Exit:** `self exec`/`builder exec` parity test; skill sweep line-count-neutral.

### C7 — One verb per read model (added 2026-12-13)

**Problem.** C1 hid the plumbing verbs, but the visible surface still answers some questions
several ways. Agent history (§2) shows agents guessing verbs that do not exist (`task transition`,
`workflow resume`, `agent show`), so every redundant name is a wrong guess waiting to happen and a
row the `spur-cli` skill must keep documenting.

**Rule.** One visible verb per read model or write path. A verb stays visible only when it reads a
different model, has different side effects, or serves a different caller. Variants of one model
become flags.

**Candidates (help text and caller audit required per row before work starts):**

| Today | Read model | Proposal |
| --- | --- | --- |
| `workflow trace [run-id]`, `workflow progress <run-id>` | One run's persisted history | `progress` → `trace <run-id> --view progress`; `progress` becomes a hidden alias — **Granted 2026-12-14 (consent row (a), task 1592)** |
| `workflow summary`, `workflow profile <workflow>`, `workflow cost` | Aggregates over many runs | **Withdrawn 2026-12-14** (task 1593 refine; A372 R2 dropped): the three verbs take unrelated flags and data sources (`profile` reads node timings from trace, `cost` reads the database and runs the budget gate), so one `--by` switch would make guessing worse. All three stay visible; not put to the operator. |
| `agent list --specs`, `agent status` | Agent specs (status adds live process state) | `status` owns specs; `list` keeps detected coding agents only. The `sp_agent_status` tool is unchanged — **Granted 2026-12-14 (consent row (b), task 1594)** |
| `history reset` | Destructive wipe of every `history_*` table | Move under `self maintain` (operator database maintenance); hidden alias for one release — **Granted 2026-12-14 (consent row (c), task 1594)** |
| `history summary`, `history timeline`, `history report` | Conditional: merge into `report --view` only if the audit shows they share one computed artifact; otherwise keep | **Audited 2026-12-14 (task 1592 R5): keep all three.** Each loads a different `spur-app` entry point — `apps/cli/src/commands/history/report.ts:2` (`runHistoryReport`), `history/summary.ts:30` (`@gobing-ai/spur-app/daily-summary`), `history/timeline.ts:27` (`@gobing-ai/spur-app/session-timeline`). No shared artifact, so no merge row and no consent ask |
| `projects signals` | Evolution aggregator | Decided with consent item EV, not here |

**Kept on purpose (looked redundant, are not):** `task resolve` (file → WBS) and `task path`
(WBS → file) are inverses; `decision outcome` records ground truth that `decision status
--reliability` reads; `feature advance` walks several legal hops where `update` sets one;
`feature handoff` finalizes the idea pipeline; `builder pr-open` publishes the branch and reuses or
creates the PR, which is more than `gh pr create`; `workflow eval` compares pipelines over fixtures,
not runs; `agent usage` captures provider usage.

**Out of scope here.** The hot hidden plumbing's *visibility* (`task verdict`/`record`/`run-link`,
`commit-guard-*`, `persist-*`) is A372 task 1595, decided per verb by consent row (d) on
2026-12-14: `task record` and `task verdict` become visible, the rest stay hidden. C1 step 2 turned
out to have no YAML caller among them except those two (see C1 step 2's audit note).

**Change.**

1. Per row: audit the help text and every caller (`config/workflows`, `plugins/sp`, `scripts`,
   `package.json`, MCP descriptors) and record the decision in the C7 task.
2. Add the flag on the surviving verb; turn the old verb into a hidden alias that calls the same
   service. No output-shape change behind the alias.
3. Sweep callers and `spur-cli` references to the surviving spelling; regenerate the reference
   inventory and the help docs.
4. **Consent item C7-b:** remove the aliases in the wave-8 cleanup release, with zero-caller proof.

**Exit:** each alias returns byte-identical `--json` to its target on a fixture run;
`cli-surface-parity`, `help-docs-parity`, `mcp-tool-map-parity` and `spur-cli-parity` green; the
visible verb count and `spur-cli` line delta are recorded in the wave receipt.

### Conditional — evolution/RSI (decide by evidence)

`packages/app/src/evolution` (3,503 lines: GEPA optimizer, canary cohort/watch, tier promotion,
ratchet, cross-project aggregator) + `evolution-service` + promotion commands/evaluation (1,361) +
4 workflow verbs + `rsi-loop.yaml`. Usage: 7 runs, 15 proposals, 8 trials since inception.

**Options:** (a) keep as is; (b) **recommended:** freeze — keep proposal/memory/trial data and the
aggregator (`projects signals` uses it), delete modules with no production caller outside
`rsi-loop` after a caller audit, and move `rsi-loop` to an optional registered workflow layer;
(c) extract to a separate plugin package. **Consent item EV.**

### Conditional — history anatomy plumbing

Fold the eight `history anatomy-*` verbs into builtins called by `history-anatomy.yaml` (158 runs,
real) under E94. Do not touch analytics semantics outside E94's parity fixtures.

### Cross-cutting — output contract and docs

- **JSON envelope (consent item JE):** close ADR-091's window. Recommended: envelope stays opt-in for
  CLI (no break), MCP is the typed agent interface, and new verbs stop adding dual paths. Removing
  the raw shape is a breaking change and is *not* recommended now.
- **ADR ledger:** move superseded ADR bodies (e.g., 141 and superseded halves of 123/125) into
  `docs/00_ADR-history.md` with numbers preserved, per the constitution's condensing rule; `00_ADR.md`
  keeps current decisions. Check §6.8 authorization before touching governance metadata.
- **Plans folder:** mark 2026-06-25 orchestration and other superseded plans `status: superseded`.

## 4. Execution sequence

Each wave ships independently, one writer per tree; tasks go through `spur task` after approval.

| Wave | Work | Depends on | Size | Behavior change |
| --- | --- | --- | --- | --- |
| 0 | ADR amendments (148 A2A-as-contract, 140/149 subprocess→ephemeral member, 143 facade removal) + consent answers; baseline receipts (§2 command, verb count, fixture timings) | — | 1d | none |
| 1 | C1 steps 1, 3, 4 (hide, MCP pointers, generated references); C6 hide | 0 | 2–3d | help output only |
| 2 | C2 step 7 prose (sequential = foreground loop; delete worktree prose) | 0 | 3–4d | internal |
| 3a | C2 spike: member-loop error root cause, real A2A E2E (`g81-real-agent-a2a-receipt.json`), guest usage (0 records), ephemeral cost (`g81-ephemeral-turn-perf.json`, ratio 1.0337 ≤ 1.10) | 0 | 2–3d | done (G81) |
| 3b | C2 steps 1–3, 5 (`A2aTaskService` in app, one result type, card ladder + ephemeral member, fold coordination facade) | 3a | 6–8d | done (G81 1510–1513) |
| 4 | C2 step 4 (retire guests) ‖ step 6 (gateway cards, third-party members: A822) | 3b + A2A-2 / A2A-3 | 2d ‖ 3–4d | guests removed (1512); A822 pending |
| 5 | C4 residual DAO reads ‖ C5 investigation | 0 | 1d ‖ 1d | internal |
| 6 | C5 consolidation (supervisor also hosts ephemeral member loops) | 3b, 5 | 4–6d | possible verb move (C5-b) |
| 7 | C1 step 2 (YAML → builtins; audited 2026-12-14: only `task verdict`/`task record` have YAML callers — visibility is A372 1595, no builtin needed), anatomy fold, EV per decision | 1 | 3–5d | internal |
| 7b | C7 audit, flags and hidden aliases, caller sweep | 1 | 2–3d | new flags; old verbs become hidden aliases |
| 8 | Cleanup release: remove aliases/hidden verbs with zero callers (C1-b, C7-b) | 1–7b + one release | 1d | breaking, consent-gated |
| — | C3 decision convergence | ts-libs decision release | re-plan | — |

Waves 1, 2, 3a and 5 are independent after wave 0 (separate worktrees if run in parallel).

## 5. Consent items for Robin

| ID | Question | Recommendation |
| --- | --- | --- |
| C1 | Hide 47 plumbing verbs from help (still callable)? | Yes |
| C1-b | Delete zero-caller hidden verbs one release later? | Yes, per verb with caller proof |
| A2A-1 | Amend ADR-148: the A2A Task is the single internal and external dispatch contract; the inbox stays the store | Yes, after spike 3a — **Accepted** (1510 Q&A; `g81-real-agent-a2a-receipt.json`) |
| C2 | Cold subprocess becomes an ephemeral member behind that contract? (already "retire after parity" in 11-15 Q3) | Yes, ≤10% overhead — **Accepted** (1511 Q&A; `g81-ephemeral-turn-perf.json` 1.0337 ≤ 1.10) |
| A2A-2 | Retire guests/attached occupants (G75) and hidden `agent join\|leave\|wait\|report`? | Yes, if usage is near zero — **Accepted** (0 guest records; built in 1512) |
| A2A-3 | Allow Spur→Spur dispatch through gateway cards and third-party A2A agents as read-only members (extends ADR-057/148)? | Yes |
| C5-b | `projects start --gateway` as the gateway entry; `self serve --gateway` hidden alias? | Yes, after investigation |
| C6-b | `builder exec` canonical, `self exec` hidden alias? | Yes |
| EV | Evolution/RSI: keep / freeze / extract? | Freeze (b) |
| JE | JSON envelope: keep opt-in, close window without breaking? | Yes |
| C7 | Fold overlapping read verbs into flags on one verb per read model, keeping the old names as hidden aliases? | Yes, per row after the audit |
| C7-b | Remove the C7 aliases in the cleanup release? | Yes, per verb with zero-caller proof |

### C7 consent answers (2026-12-14, A372 task 1592)

Asked one at a time in the A372 runall session; the recorded answers, verbatim:

- **(a) `workflow progress <run-id>` → `workflow trace <run-id> --view progress`** — **Granted**
  ("Grant (Recommended)"). Old spelling stays a hidden alias; removal is C7-b.
- **(b) agent-spec listing → `agent status`** — **Granted** ("Grant (Recommended)").
- **(c) `history reset` → `self maintain --reset-history --yes`** — **Granted** ("Grant (Recommended)").
- **(d) visibility of the hot hidden plumbing verbs** — **"Unhide record + verdict (Recommended)"**:
  `task record` and `task verdict` become visible; `task run-link`, `task verifyall-aggregate`,
  `workflow commit-guard-start|stage|check` and `workflow persist-out|check` stay hidden.
- **`workflow profile`/`cost` → `summary --by`** — withdrawn at task 1593's refine (the verbs read
  disjoint inputs), recorded as withdrawn, never put to the operator.
- **`history summary`/`timeline`/`report` merge** — not raised: the R5 audit found three different
  `spur-app` entry points, so all three stay.

## 6. Risks and verification

- **Hidden verbs drift untested.** Mitigation: the existing command-contract test enumerates hidden
  verbs too; smoke each once.
- **Ephemeral member regresses subprocess latency.** Decision point: if turn spawn overhead > 10%
  on `fleet-e2e-turn-perf`, keep subprocess as a member *adapter* rather than routing through the
  inbox.
- **Warm path barely exercised.** 4 inbox-linked runs and 0 guest records exist, so a parity claim needs
  the real-agent E2E, not the stub fixtures alone.
- **Exposure.** Gateway cards are public (ADR-148 A82); tasks stay bearer-only and write-shaped work
  needs fencing. No credentials are stored.
- **Supervisor merge breaks LaunchAgent lifecycle.** Keep the gateway plist path and label
  unchanged; K4 E2E is the gate.
- **Simplification as a goal deletes behavior.** Every deletion cites a parity receipt; no coverage
  threshold lowered, no test moved to an unrun lane.

**Verification per wave:** focused workspace tests, `bun run spur-check`; `spur-check-feature` once
per feature; E2E artifact under `docs/reports/` with before/after counts (verbs, lines via §2,
prose lines, fixture timings). CLI relink + `build:bundle` after CLI changes; `plugin-smoke` after
plugin changes.

## 7. Deliberately not doing

New nouns, a new orchestration/workflow engine, a query library, a plugin SDK, removing the raw
JSON shape, squashing migrations, touching analytics semantics outside E94, expanding messaging
features (usage doesn't justify it), or deleting any verb without a caller audit and consent.
