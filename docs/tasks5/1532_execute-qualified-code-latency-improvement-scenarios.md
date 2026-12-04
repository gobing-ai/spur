---
schema_version: 1
name: Execute qualified code latency improvement scenarios
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.860Z
updated_at: "2026-12-04T19:12:39.195Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531"]
ac_numbering: task-local
---

## 1532. Execute qualified code latency improvement scenarios

### Background

Implements: R2 — Run code latency experiments from a reusable profile. Depends on Resolve and persist qualified improvement profiles. Own the code-latency profile, self-contained adapter assets, actual JSON-callable binding (arbitrary benchmarks remain custom argv) and scenario E2E evidence. Keep shared resolver behavior with its owner and preserve the existing state machine. Premises: packages/app/src/workflow/actions/measured-improvement.ts:761 refuses failing baselines; config/workflows/measured-improvement.yaml:27 initializes the existing experiment; plugins/sp/skills/measured-improvement/references/best-practices.md:21 requires repeated baseline evidence. Rubric: E8 D1 L2 C0 R1 = 12; one cohesive scenario adapter with its own real-process verification.

**Refine corrections (2026-12-04)**

- Generic benchmark-or-callable support → no universal benchmark-output protocol exists in the current engine → freeze a JSON-callable adapter first; arbitrary benchmarks retain custom argv support.
- Timing aggregation and noise qualification unspecified → the engine averages repeated scalar scores and a timing score needs declared units → freeze per-call samples, median adapter score, spread diagnostics and unavailable-noise behavior in §8.3.
- Hard correctness and timing were conflated → a wrong result is different from an unmeasurable/noisy run → preserve passed=false for functional failure and no measurement for unavailable timing.
- Packaging/deadline ownership unspecified → installed assets are external bundled config and ts-runtime already owns timed process groups → ship standalone bundled assets, use the existing outer deadline and prove installed execution/cleanup without competing timers.
- Scope triage: all retained issues are valid and unimplemented; none dropped or cancelled. Existing priority, estimate, feature link and dependency graph are unchanged. No wip task or other worktree overlaps this scope at audit time.

- Packaging dependency correction: installed profile proofs cannot assume task1534 entry exists -> prepare via1531 application API and execute the installed contract-only workflow, leaving goal-entry certification to1534.

### Requirements

- [ ] R1. Execute the actual declared JSON-callable candidate against all expected code cases, retain hard correctness and compare only measured ms/call gains through the existing calibration and final engine flow.
- [ ] R2. Implement the frozen warmup/sample/aggregation and relative-spread policy with declared gain units; report unqualified/noisy timing as no measurement and functional failure as passed=false, without a competing watchdog.
- [ ] R3. Deliver a standalone versioned bundled profile/adapter that works from an installed CLI and preserves protected case/dependency identities, source files, final validation and explicit custom benchmark compatibility.

### Acceptance Criteria

- [ ] AC1 — Run code latency experiments from a reusable profile (req: R1; R2; R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-04T19:07:56.274Z

Closed during ready-depth refinement on 2026-12-04: use the named future contracts in docs/design/goal-first-measured-improvement.md §8; no new public CLI verb/dependency/model platform. All retained work is valid and not implemented. The first bundled code scenario is JSON-callable latency; arbitrary benchmarks retain explicit custom argv support. Existing task priority and estimate are retained. No feature link or task lifecycle is changed.

### Design

Own only the code-latency behavior in proposed design §8.3. Primary outputs: config/improvement/profiles/code-latency.json, config/improvement/evaluators/code-latency.mjs and packages/app/tests/workflow/improvement-code-latency-e2e.test.ts. Use task 1531's ImprovementProfileDefinition, prepareImprovement, protected binding file and materialized argv [adapterPath,bindingsPath,casesPath]; do not re-own resolver semantics. The installed asset is a self-contained Bun/stdlib script with no checkout imports or @gobing-ai value imports. It executes the candidate JSON-callable, not a static text metric.

Freeze bindings/case grammar, warmup/sample defaults, bounds, ms/call aggregation and relative-spread formula exactly as §8.3. Clone inputs before calls; compare all outputs outside the timed interval. The adapter emits median sample milliseconds as score, whereas the existing engine averages repeated adapter scores. minGain must come from qualified project/run evidence, not an invented universal threshold. A functional mismatch sets passed=false; an unmeasurable/noisy run yields a nonzero no-score result with bounded diagnostics. Do not call a noise heuristic statistical significance or turn no measurement into a zero. Existing arbitrary benchmark support is through custom argv; no automatic output parser is added.

The existing ProcessExecutor deadline remains the only outer watchdog. Use the same protected tuning/final protocol and engine source-integrity rules. No state-machine fork, database, new dependency or automatic adoption. Handoff to 1534: production profile id/version, actual adapter bytes, concrete applicability/errors and installed-engine E2E receipts. A fixture benchmark may demonstrate a deliberately slower/faster implementation, but timings must be measured rather than mocked or used as universal performance claims.

Installed proof without a circular dependency: prepare with 1531 application API against packaged assets, then execute the installed CLI existing contract-only workflow route. Do not require the goal/profile entry owned by 1534 or invent a public preparation verb.

### Plan

1. Step 0: consume the verified 1531 schema/API/output paths and recheck installed bundle availability; do not re-own shared resolver/config semantics.
2. Write packages/app/tests/workflow/improvement-code-latency-e2e.test.ts failure/behavior cases before implementation: actual import/call identity, mutated inputs, wrong outputs, missing dependencies, invalid counts, noisy timing, tie/regression, final drift, output pollution and timeout descendants.
3. Implement the code-latency descriptor and standalone JSON-callable adapter with frozen sampling, ms/call median score, hard comparisons and bounded diagnostics. Keep test control over real fixture behavior, not mocked measured timestamps.
4. Prepare and execute through the real engine with actual evaluator processes, protecting tuning/final/dependency files; verify accepted/rejected outcomes, no-score noise, unchanged source and the sole outer deadline.
5. Build/package a consuming CLI fixture outside the checkout and prove profile/adapter discovery and execution there; retain repeated measurements and artifact identities. Run required checks/review and hand profile/protocol evidence to 1534.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
