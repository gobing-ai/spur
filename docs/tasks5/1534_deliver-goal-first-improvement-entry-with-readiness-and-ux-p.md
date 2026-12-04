---
schema_version: 1
name: Deliver goal-first improvement entry with readiness and UX proof
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.862Z
updated_at: "2026-12-04T19:08:04.323Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531", "1532", "1533"]
ac_numbering: task-local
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

- [ ] R1. Prepare and execute a qualified goal without a contract through the frozen command/skill request grammar, managed resolver API and concise resolved summary, with no mandatory confirmation for authorized unambiguous intent.
- [ ] R2. Preserve explicit JSON/YAML/custom argv, contract-only workflow entry, executor/resume/dry-run and private edit behavior; reject conflicting modes, semantic resume changes and frozen drift while retaining source and adoption boundaries.
- [ ] R3. Integrate one visible preparation/baseline/control admission path using injected config/run identity; report missing semantics, unavailable measurements and hard-incorrect baselines honestly without extra hidden subprocesses or duplicated smoke calls.
- [ ] R4. Produce real engine/process and recorded host dogfood evidence for code/prompt goal/profile/contract flows, actual user effort/questions and unavailable paths; retain strict gates, explicit unknown costs and no automatic adoption, scheduling or SIM writes.

### Acceptance Criteria

- [ ] AC1 — Prepare and execute a qualified goal without a contract (req: R1)
- [ ] AC2 — Preserve explicit contracts custom evaluators and replay (req: R2)
- [ ] AC3 — Prove preparation readiness and user effort honestly (req: R3; R4)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
