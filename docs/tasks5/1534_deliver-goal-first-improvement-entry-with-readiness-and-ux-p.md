---
schema_version: 1
name: Deliver goal-first improvement entry with readiness and UX proof
status: done
template: feature-impl
created_at: 2026-12-04T18:47:09.862Z
updated_at: "2026-12-05T07:07:37.035Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531", "1532", "1533"]
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1534. Deliver goal-first improvement entry with readiness and UX proof

### Background

Implements: R4 — Prepare and execute a qualified goal without a contract; R5 — Preserve explicit contracts custom evaluators and replay; R6 — Prove preparation readiness and user effort honestly. Depends on all three earlier slices. Own the thin command/skill goal/profile grammar, deterministic preparation action and workflow routing, concise summaries, compatibility integration, readiness outcomes and repeatable user-flow dogfood. These belong together because they share one user-entry/state-machine review context. Premises: plugins/sp/commands/dev-improve.md:34 delegates to the skill; config/workflows/measured-improvement.yaml:12 currently requires a contractPath; packages/app/src/workflow/actions/measured-improvement.ts:761 enforces passing baseline; plugins/sp/skills/measured-improvement/references/contract-guide.md:9 separates intent from executable contract fields. Rubric: E8 D1 L3 C1 R1 = 14; one cohesive entry-point deliverable, not separate command/docs/testing chores.

**Refine corrections (2026-12-04)**

- Goal/profile transport and override grammar unspecified → current command only declares contract/executor/resume/dry-run and private edit modes → freeze flags, typed JSON overrides, mutually exclusive modes and nonrecursive edit routing in §8.5.
- Preparation state versus measured qualification ambiguous → current baseline/control actions already own execution → add one deterministic preparation operation and explicit readiness outputs, with no duplicate evaluator/model smoke pass.
- Run/config ownership left implicit → workflow-engine-factory injects composition dependencies and profile may mean approval policy elsewhere → inject context run id/config/assets, use profileId projection and reject mismatches instead of reloading config or overloading profile.
- Generic resume advice could rediscover against new config → the existing engine refuses unsafe entry replay and hashes consumed inputs → preserve refusal and frozen managed artifacts, with no semantic overrides during resume.
- Goal UX proof could be mocked away → fixture engine tests do not exercise live host goal framing → require recorded host dogfood plus real process/engine tests, report actual actions/questions/timestamps and never describe host reasoning as free inference.
- Scope triage: all retained issues are valid and unimplemented; none dropped or cancelled. Existing priority, estimate, feature link and dependency graph are unchanged. No wip task or other worktree overlaps this scope at audit time.

### Requirements

- [x] R1. Prepare and execute a qualified goal without a contract through the frozen command/skill request grammar, managed resolver API and concise resolved summary, with no mandatory confirmation for authorized unambiguous intent.
- [x] R2. Preserve explicit JSON/YAML/custom argv, contract-only workflow entry, executor/resume/dry-run and private edit behavior; reject conflicting modes, semantic resume changes and frozen drift while retaining source and adoption boundaries.
- [x] R3. Integrate one visible preparation/baseline/control admission path using injected config/run identity; report missing semantics, unavailable measurements and hard-incorrect baselines honestly without extra hidden subprocesses or duplicated smoke calls.
- [x] R4. Produce real engine/process and recorded host dogfood evidence for code/prompt goal/profile/contract flows, actual user effort/questions and unavailable paths; retain strict gates, explicit unknown costs and no automatic adoption, scheduling or SIM writes.

### Acceptance Criteria

- [x] AC1 — Prepare and execute a qualified goal without a contract (req: R1)
- [x] AC2 — Preserve explicit contracts custom evaluators and replay (req: R2)
- [x] AC3 — Prove preparation readiness and user effort honestly (req: R3; R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-04T19:08:03.944Z

Closed during ready-depth refinement on 2026-12-04: use the named future contracts in docs/design/goal-first-measured-improvement.md §8; no new public CLI verb/dependency/model platform. All retained work is valid and not implemented. Only qualified evidence-complete goals avoid routine questions; preparation does not bypass calibration or authorize adoption. Existing task priority and estimate are retained. No feature link or task lifecycle is changed.

### Design

Own the goal-first entry and qualification integration in proposed design §8.5. Primary files: plugins/sp/commands/dev-improve.md; plugins/sp/skills/measured-improvement/SKILL.md and references; config/workflows/measured-improvement.yaml; packages/app/src/workflow/actions/measured-improvement.ts and builtins.ts; packages/app/src/services/workflow-engine-factory.ts; packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts. Consume 1531's frozen resolver/artifact API and 1532/1533's real production profiles/assets. Do not redesign their protocols or insert source imports into standalone adapters.

Freeze positional goal, repeatable --target, --profile and --overrides JSON {defaults?,bindings?}. Preserve --contract/executor/resume/dry-run and private --edit. Contract mode rejects semantic goal/profile/target/overrides; resume rejects new semantic inputs. Private --edit performs the old edit procedure directly. The skill interprets prose using actual project context and submits a structured profile request. No new deterministic NLP parser or extra model platform. Inconsequential details use declared defaults; ambiguity in objective/scope/required semantics returns needs-input and asks only the missing fact.

Add one preparation operation with preparationRequest JSON, profileId projection, contractPath and private preparation status/reason vars. Inject context.runId and the already-loaded config/bundled roots through existing factory/builtin composition; reject supplied run-id/profile-id conflicts. Never overload approval profile or load config twice. Preserve contract-only entry routing when request is empty, iteration bounds and pipeline-cost accounting; add no hidden model/evaluator stage. Ready means prepared for visible baseline then negative-control qualification. Preserve old explicit-caller error/receipt behavior while adding structured diagnostic reasons for goal/profile paths: hard-incorrect baseline is repair-required, unavailable measurement is not.

Produce the compact target/metric/unit/correctness/cases/limits/call-bound/artifact summary and retain source/adoption separation. No routine yes/no gate, scheduler activation, SIM write, monetary-cap claim or automatic adoption. Observe actual engine/process behavior and record host dogfood separately from framing-fixture tests: actual questions/actions/timestamps, zero manually authored contracts on qualified cases, and honest unavailability/unknown spend. Unsupported replay is reported, never forced. Recheck concurrent work before implementation; current refinement found no wip task or other worktree.

### Plan

1. Step 0: require 1531/1532/1533's actual delivered interfaces and assets, recheck concurrent work and metadata, and read proposed design §8.5 plus all existing explicit/edit/resume callers.
2. Write packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts and command/skill contract failure cases before integration: each input mode, host/configured executor, semantic conflicts, targets/gain/cases ambiguity, no hidden preparation process, baseline correctness versus unavailable measurement, dry-run and unsafe resume.
3. Wire the frozen goal/profile flags and typed overrides into the thin command/fat skill, and add one preparation operation with injected config/run identity and derived vars. Preserve private edit dispatch, contract-only entry, current constraints and conditional graph/cost-budget inventories.
4. Exercise real code and prompt adapter processes through the actual engine, not mocked measurement/preparation collaborators; prove qualification, structured reason handling, frozen artifacts, unchanged source and no extra smoke/model stage.
5. Run recorded host dogfood for qualified goal cases and fixed manual-contract baselines. Retain actual timestamped actions/questions, summary/call bounds and normalized identities; prove zero user-authored contracts and zero routine confirmations where evidence is complete, plus correct needs-input/unavailable cases.
6. Run task/feature and capability/installation gates, review all affected callers and update command flags/glossary, skill/schema references and owning current docs as behavior lands. Report any unavailable live/platform path explicitly. Do not automatically adopt experiment winners, write SIM trials or activate schedules as part of this task.

### Solution

| File | Line(s) | What / why |
| --- | --- | --- |
| `plugins/sp/commands/dev-improve.md` | 1-43 | Freezes the goal-first surface: positional goal, repeatable `--target`, `--profile`, typed `--overrides {defaults?,bindings?}`, plus preserved contract/executor/resume/dry-run and private edit modes. Contract and resume modes reject conflicting semantic inputs; a complete authorized request has no routine confirmation and asks only for missing consequential semantics. |
| `plugins/sp/skills/measured-improvement/SKILL.md` | 15-63 (preparation), 64-105 (start/resume), 106-138 (private edit), 139-180 (evidence/summary) | The fat skill interprets the goal with project context and submits a typed profile request, not a deterministic NLP parse. It preserves direct private-edit routing and contract-only entry, reports preparation versus measured qualification separately, and produces the compact target/metric/unit/correctness/cases/limits/call-bound/artifact summary without adoption or scheduler/SIM side effects. |
| `plugins/sp/skills/measured-improvement/references/profile-guide.md` | 1-54 (new) | Operator reference for the two bundled profiles, required bindings, override grammar, needs-input/unavailable outcomes and fixture-vs-live evidence boundary. |
| `plugins/sp/skills/measured-improvement/references/contract-guide.md` | compatibility note | Keeps explicit JSON/YAML/custom-argv contracts as the unchanged alternative to goal/profile preparation and points to the new profile guide. |
| `config/workflows/measured-improvement.yaml` | 9-23 (vars), 31-47 (prepare/start), 99-108 (routing) | Adds one deterministic preparation stage with `preparationRequest`/`profileId` inputs and private status/reason vars. Empty request preserves the old contract-only route; ready continues to the existing visible baseline and negative control, with no duplicate experiment graph or hidden smoke stage. |
| `packages/app/src/workflow/actions/measured-improvement.ts` | 439-451 (typed preparation outcome), 466 (operation dispatch), 482-581 (preparation), 735-736 (baseline diagnostics) | Implements the single preparation operation: strict JSON request parsing, context run-id injection and conflict refusal, profile-id projection, config/asset-root injection and 1531 API invocation. Empty requests preserve legacy behavior. Goal/profile baseline failures distinguish `repair-required` from `baseline-unavailable`; explicit-contract errors/receipts retain their old shape. |
| `packages/app/src/workflow/builtins.ts` | 73 (option), 143-148 (injection) | Threads the bundled improvement asset root into the measured-improvement action through the existing builtin composition; no second loader or adapter source import. |
| `packages/app/src/services/workflow-engine-factory.ts` | 116-120 | Supplies the already-merged `improvement` config and installed bundled root from the ADR-027 composition root, so preparation never reloads global/project config and never overloads approval `profile`. |
| `packages/app/src/workflow/improvement/prepare.ts` | 232-240, 697-725, 820 | Publishes the exact structured-prompt repeated-case call bound in `resolution.json` from frozen budgets and case counts (`repetitions*((2+maxAttempts)*tuningCases+2*finalCases)`), used by the concise goal summary. |
| `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts` | 1-757 | Tests-first goal-entry E2E: all input modes and conflicts, strict override errors, context/profile identity conflicts, no hidden preparation process, dry-run and unsafe resume, baseline-incorrect versus unavailable diagnostics, real code-latency and structured-prompt engine processes, explicit JSON/YAML custom-argv compatibility, and exact call-bound evidence. Final result: 10 pass / 0 fail. |
| `packages/app/tests/workflow/measured-improvement-e2e.test.ts`, `packages/app/tests/workflow/measured-improvement-contract.test.ts`, `packages/app/tests/workflow/actions/measured-improvement.test.ts`, `packages/app/tests/workflow/improvement-{code-latency,structured-prompt}-e2e.test.ts` | fixture-root selection in each file | Moves real-process fixtures to POSIX `/tmp` (Windows retains the OS temp dir). The per-user temp directory on this host had ~65k entries and Bun startup itself timed out there; this removes host-environment flakes without weakening any assertion or changing production behavior. |
| `.spur/run/1534-goal-dogfood.md` | full record | Timestamped host dogfood for code/prompt goal flows, explicit JSON/YAML contracts, needs-input/unavailable paths and dry-run/replay: zero hand-authored contracts and zero routine experiment confirmations on qualified fixtures, actual actions/questions, call bounds, unchanged source and explicit unknown live-model cost. |
| `docs/03_ARCHITECTURE.md` | 472-474 | Records the preparation seam in the current workflow architecture: typed goal/profile resolution through injected merged config and bundled assets before the existing baseline/control flow. |
| `docs/design/measured-improvement.md` | 28-35 | Documents that goal/profile preparation does not change engine ownership or qualification, and distinguishes hard-incorrect baselines from unavailable measurement. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Goal/target/profile/typed-override grammar is frozen at `plugins/sp/commands/dev-improve.md:18-25`; host interpretation and typed submission are defined at `plugins/sp/skills/measured-improvement/SKILL.md:19-58`; the resolved summary and no-routine-confirmation contract are at `plugins/sp/skills/measured-improvement/SKILL.md:84-97`. Real prepared code/prompt workflows pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:585-671`; qualified-fixture effort is recorded at `.spur/run/1534-goal-dogfood.md:11-22`. |
| R2 | MET | Contract/resume/private-edit boundaries are preserved at `plugins/sp/commands/dev-improve.md:22-25` and `plugins/sp/skills/measured-improvement/SKILL.md:55-62,77-82,108-109`. Empty request keeps the authored contract authoritative at `packages/app/src/workflow/actions/measured-improvement.ts:487-501`; explicit JSON/YAML custom-argv workflows pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:673-715`; unsafe replay is refused without another action at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:717-752`. |
| R3 | MET | The one prepare operation parses once, injects `context.runId`, checks profile/contract conflicts and calls the managed resolver at `packages/app/src/workflow/actions/measured-improvement.ts:482-576`. Already-merged config/assets enter only through `packages/app/src/services/workflow-engine-factory.ts:116-119` and `packages/app/src/workflow/builtins.ts:141-145`. The graph remains prepare → visible start → negative control at `config/workflows/measured-improvement.yaml:31-65,99-110`; zero preparation processes and strict override errors are proven at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:394-468`. Baseline reason codes are implemented at `packages/app/src/workflow/actions/measured-improvement.ts:723-742` and tested at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:503-581`. |
| R4 | MET | Real code and prompt engine/adapter/bridge flows, source preservation and exact call bound pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:584-671`; dry-run creates no actions/artifacts at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:474-500`. The host record separates fixtures from live provider evidence, records timestamps/actions/questions/zero hand-authored contracts/zero routine confirmations on qualified fixtures, and retains unknown cost at `.spur/run/1534-goal-dogfood.md:3-27`; readiness/unavailable/replay outcomes are recorded at `.spur/run/1534-goal-dogfood.md:29-47`. No adoption, scheduler or SIM behavior was added. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Prepare and execute a qualified goal without a contract | MET | test | `plugins/sp/commands/dev-improve.md:18-25`; `plugins/sp/skills/measured-improvement/SKILL.md:19-58,91-97`; `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:585-671`; `.spur/run/1534-goal-dogfood.md:11-22`; fresh goal-entry suite 10/10. |
| AC2 — Preserve explicit contracts custom evaluators and replay | MET | test | Empty-request compatibility at `packages/app/src/workflow/actions/measured-improvement.ts:487-501`; JSON/YAML custom argv and unsafe replay tests at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:673-715,717-752`; fresh explicit+goal suites 13/13. |
| AC3 — Prove preparation readiness and user effort honestly | MET | test | Preparation/no-hidden-process and baseline diagnostics at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:394-581`; dry-run at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:474-500`; timestamped effort, unavailable and fixture-vs-live boundaries at `.spur/run/1534-goal-dogfood.md:3-47`; prompt call bound at `packages/app/src/workflow/improvement/prepare.ts:697-725`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1534
**Scope:** 1534-owned goal-entry command/skill/workflow/action/factory/builtin wiring, goal-entry E2E, documentation, host dogfood and real-process fixture stabilization in the uncommitted tree; 1531–1533 resolver, profiles and adapters treated as the delivered API. Authority: `docs/design/goal-first-measured-improvement.md:340-378`.
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS
##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | P4 (advisory) | — | No P1–P3 findings: the frozen entry grammar, single injected preparation seam, explicit-contract compatibility, visible baseline/control admission and real code/prompt process evidence are present; no new hardening or review-ladder class was opened. | `packages/app/src/workflow/actions/measured-improvement.ts:482-576`; `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:307-757` | ACCEPTED |
| 2 | P4 (advisory) | test-robustness | One tie/regression case accepted its first candidate when all four targeted suites were fanned out concurrently; the immediately isolated full suite passed 28/28. The failure did not reproduce sequentially and implicated no 1534 production path, so it is recorded as load-sensitive test evidence rather than a product regression. | `packages/app/tests/workflow/improvement-code-latency-e2e.test.ts:1101-1124` | ACCEPTED |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | Goal/target/profile/typed-override grammar is frozen at `plugins/sp/commands/dev-improve.md:18-25`; host interpretation and typed submission are defined at `plugins/sp/skills/measured-improvement/SKILL.md:19-58`; the resolved summary and no-routine-confirmation contract are at `plugins/sp/skills/measured-improvement/SKILL.md:84-97`. Real prepared code/prompt workflows pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:585-671`; qualified-fixture effort is recorded at `.spur/run/1534-goal-dogfood.md:11-22`. |
| R2 | MET | Contract/resume/private-edit boundaries are preserved at `plugins/sp/commands/dev-improve.md:22-25` and `plugins/sp/skills/measured-improvement/SKILL.md:55-62,77-82,108-109`. Empty request keeps the authored contract authoritative at `packages/app/src/workflow/actions/measured-improvement.ts:487-501`; explicit JSON/YAML custom-argv workflows pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:673-715`; unsafe replay is refused without another action at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:717-752`. |
| R3 | MET | The one prepare operation parses once, injects `context.runId`, checks profile/contract conflicts and calls the managed resolver at `packages/app/src/workflow/actions/measured-improvement.ts:482-576`. Already-merged config/assets enter only through `packages/app/src/services/workflow-engine-factory.ts:116-119` and `packages/app/src/workflow/builtins.ts:141-145`. The graph remains prepare → visible start → negative control at `config/workflows/measured-improvement.yaml:31-65,99-110`; zero preparation processes and strict override errors are proven at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:394-468`. Baseline reason codes are implemented at `packages/app/src/workflow/actions/measured-improvement.ts:723-742` and tested at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:503-581`. |
| R4 | MET | Real code and prompt engine/adapter/bridge flows, source preservation and exact call bound pass at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:584-671`; dry-run creates no actions/artifacts at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:474-500`. The host record separates fixtures from live provider evidence, records timestamps/actions/questions/zero hand-authored contracts/zero routine confirmations on qualified fixtures, and retains unknown cost at `.spur/run/1534-goal-dogfood.md:3-27`; readiness/unavailable/replay outcomes are recorded at `.spur/run/1534-goal-dogfood.md:29-47`. No adoption, scheduler or SIM behavior was added. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Prepare and execute a qualified goal without a contract | MET | test+static-ref+manual-review | `plugins/sp/commands/dev-improve.md:18-25`; `plugins/sp/skills/measured-improvement/SKILL.md:19-58,91-97`; `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:585-671`; `.spur/run/1534-goal-dogfood.md:11-22`; fresh goal-entry suite 10/10. |
| AC2 — Preserve explicit contracts custom evaluators and replay | MET | test+static-ref | Empty-request compatibility at `packages/app/src/workflow/actions/measured-improvement.ts:487-501`; JSON/YAML custom argv and unsafe replay tests at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:673-715,717-752`; fresh explicit+goal suites 13/13. |
| AC3 — Prove preparation readiness and user effort honestly | MET | test+manual-review+static-ref | Preparation/no-hidden-process and baseline diagnostics at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:394-581`; dry-run at `packages/app/tests/workflow/improvement-goal-entry-e2e.test.ts:474-500`; timestamped effort, unavailable and fixture-vs-live boundaries at `.spur/run/1534-goal-dogfood.md:3-47`; prompt call bound at `packages/app/src/workflow/improvement/prepare.ts:697-725`. |

##### Verification Evidence

- `bun apps/cli/src/index.ts task gate 1534 light` → PASS; all ten checks were reused from matching-tree receipts.
- `cd packages/app && bun test tests/workflow/improvement-goal-entry-e2e.test.ts` → 10 pass / 0 fail / 97 expects.
- `cd packages/app && bun test tests/workflow/improvement-code-latency-e2e.test.ts` → isolated rerun 28 pass / 0 fail / 242 expects. The earlier concurrent fan-out produced one failure at `packages/app/tests/workflow/improvement-code-latency-e2e.test.ts:1114`; it did not reproduce in isolation.
- `cd packages/app && bun test tests/workflow/improvement-structured-prompt-e2e.test.ts` → 18 pass / 0 fail / 226 expects.
- `cd packages/app && bun test tests/workflow/measured-improvement-e2e.test.ts tests/workflow/improvement-goal-entry-e2e.test.ts` → 13 pass / 0 fail / 144 expects.

##### Residual Risks / Not Independently Verified

- No live model-provider session was available or added; fixture bridges establish protocol behavior only, not live quality or provider cost. This review did not independently repeat the interactive natural-language host invocation; UX effort is bounded to the supplied timestamped host record plus the freshly rerun typed engine/process flows.
- Concurrent test fan-out can perturb the latency fixture; certification uses the passing isolated full-suite rerun, not the failed parallel observation.
- Settled 1532 shared-process threat-model and 1533 argv-heuristic advisories were not reopened.

**Next:** No remediation required by this review; retain the recorded evidence boundaries.
Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T06:54:06.665Z todo → wip (system)
- 2026-12-05T07:07:35.027Z wip → testing (system)
- 2026-12-05T07:07:37.030Z testing → done (system)

