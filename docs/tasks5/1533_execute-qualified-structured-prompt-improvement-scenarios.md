---
schema_version: 1
name: Execute qualified structured prompt improvement scenarios
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.861Z
updated_at: "2026-12-04T19:12:41.017Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531"]
ac_numbering: task-local
---

## 1533. Execute qualified structured prompt improvement scenarios

### Background

Implements: R3 — Run structured prompt experiments from a reusable profile. Depends on Resolve and persist qualified improvement profiles. Own the structured-prompt profile, candidate-content execution binding, task-output grader, protected assets and scenario E2E evidence. It can be reviewed independently of the code-latency adapter; shared-tree parallel writes remain forbidden. Premises: plugins/sp/skills/measured-improvement/SKILL.md:140 requires actual outputs rather than wording heuristics; packages/app/src/workflow/actions/measured-improvement.ts:674 uses the shared normalization/evaluation boundary; plugins/sp/skills/measured-improvement/references/best-practices.md:32 discusses final-case access limitations. Rubric: E8 D1 L2 C0 R1 = 12; one cohesive provider-independent evaluator scenario.

**Refine corrections (2026-12-04)**

- Configured model binding left to the implementer → raw agent stdout is not the required structured response protocol → freeze the one-shot stdio-JSON bridge, actual candidate bytes and supported flat-output schema in §8.4.
- Task accuracy versus hard correctness ambiguous → requiring every answer correct would prevent improving an imperfect baseline → hard-check shape plus mustPass cases and score exact-match accuracy separately.
- Case-count, unknown spend and subprocess lifetime unspecified → repeated cases can multiply model calls and the runtime owns the finite deadline → freeze maxCases, serial execution, case-call upper bound, unknown-cost propagation and no detached descendants.
- A baseline failure could be mislabeled universally as repair-required → unavailable transport is not hard-incorrect behavior → preserve no-score unavailable outcomes; reserve repair-required for hard-incorrect baselines.
- Stub/provider and installed candidate proofs were underspecified → existing fixture tests do not establish live model quality → require real bridge-process/candidate-identity and installed-asset proofs, disclose live binding availability and keep quality/cost claims separate.
- Scope triage: all retained issues are valid and unimplemented; none dropped or cancelled. Existing priority, estimate, feature link and dependency graph are unchanged. No wip task or other worktree overlaps this scope at audit time.

- Additional source-audit correction: the outer evaluator argv check cannot see project bridge scripts nested in bindings JSON -> explicitly bind/protect their source/dependency inputPaths and record this in the frozen protocol; no automatic import discovery or execution is introduced.

- Packaging dependency correction: installed profile proofs cannot assume task1534 entry exists -> prepare via1531 application API and execute the installed contract-only workflow, leaving goal-entry certification to1534.

### Requirements

- [ ] R1. Execute actual candidate prompt bytes through the frozen one-shot JSON bridge; score exact expected-value accuracy separately from hard output-shape and mustPass correctness constraints.
- [ ] R2. Enforce declared case limits, serial bounded execution and the maximum call-count summary, distinguish transport unavailability from wrong model outputs, preserve unknown total spend and leave no supported-platform hanging descendants.
- [ ] R3. Ship the versioned standalone profile/adapter with installed-asset, frozen fixture/settings and final-validation proof; distinguish real bridge-process functional tests from live-model quality evidence and never substitute text heuristics or an installed baseline.

### Acceptance Criteria

- [ ] AC1 — Run structured prompt experiments from a reusable profile (req: R1; R2; R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-04T19:08:00.078Z

Closed during ready-depth refinement on 2026-12-04: use the named future contracts in docs/design/goal-first-measured-improvement.md §8; no new public CLI verb/dependency/model platform. All retained work is valid and not implemented. The model boundary is the declared one-shot JSON bridge; raw transcripts and static prompt scoring are not substitutes. Existing task priority and estimate are retained. No feature link or task lifecycle is changed.

### Design

Own only the structured-prompt behavior in proposed design §8.4. Primary outputs: config/improvement/profiles/structured-prompt.json, config/improvement/evaluators/structured-prompt.mjs and packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts. Consume task 1531's profile/prepare/identity contract and shared protected argv layout. A configured one-shot stdio-JSON bridge receives actual candidate prompt bytes and case/settings data; it returns an output JSON value with optional per-call cost. Do not assume a generic agent CLI transcript is JSON or that an installed skill equals the candidate. No SDK, model-provider platform, network credential store or hardcoded model is added.

Freeze case grammar, flat-object output scope, required shape/key/types, mustPass handling and accuracy fraction exactly as §8.4. Wrong ordinary answers lower score; failed hard structure or mustPass answers set passed=false. Malformed bridge protocol/transport failure is no measurement; actual wrong model structure is a measured correctness failure. Missing compatible execution is unavailable rather than a static heuristic fallback. Enforce the declared maxCases without truncating; expose the exact repeated-case call upper bound. Serial bridge children cannot daemonize or write candidate metadata; keep outer ProcessExecutor deadline/process-group ownership and prove no hanging descendant survives on supported Unix hosts. Disclose unsupported-platform cleanup rather than promising it.

Freeze identity/settings/cases and preserve unknown cost: sum costUsd only if every call supplies it; total mutation/model spend is still not observable. Emit bounded per-case outcome diagnostics rather than credentials or uncontrolled transcripts. Handoff to 1534 is the production profile/adapter/protocol and actual candidate binding proof. Real stub processes are valid for protocol tests, not model-quality claims; record live-binding availability separately. Preserve custom argv, final-case and source-integrity behavior; no SIM or adoption writes.

Explicit bridge dependency freeze: bindings.inputPaths lists project-local bridge scripts and imported data/modules; settings/cases are automatically protected. The old outer argv validator cannot see script paths nested in bindings.json. Validate these declarations without executing/scanning imports and include their original hashes in semantic/frozen evidence. execution.identity is a declared nonempty bridge/model version string, not an automatic version probe.

Installed proof without a circular dependency: prepare with 1531 application API against packaged assets, then execute the installed CLI existing contract-only workflow route. Do not require the goal/profile entry owned by 1534 or invent a public preparation verb.

### Plan

1. Step 0: consume 1531's schema/API and confirm the chosen one-shot bridge availability without launching a model; generic agent stdout is not presumed compatible.
2. Write packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts first with real stdio bridge fixtures that inspect actual prompt/input bytes: ordinary wrong values, mustPass failure, missing/wrong fields, malformed transport, unknown costs, excessive cases, candidate metadata writes, hanging descendants and final drift.
3. Implement the standalone profile/adapter and typed case/settings binding: serial calls, exact-match fraction, distinct hard correctness, maxCases validation, unknown-cost propagation and the declared maximum call-count formula. Add no internal competing timeout.
4. Drive the existing real workflow/ProcessExecutor, prove candidate versus baseline identity, no-score unavailable paths, cleanup and final/source invariants. A static injected output string alone cannot certify the bridge carrying the behavior.
5. Prove installed-CLI asset execution and record the supported live-binding probe/dogfood result when available; mark unavailable honestly rather than fetching new tools. Run gates/review and deliver the protocol/evidence to 1534 without quality/cost claims from fixture stubs.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
