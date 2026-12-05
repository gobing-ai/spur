---
schema_version: 1
name: Execute qualified structured prompt improvement scenarios
status: done
template: feature-impl
created_at: 2026-12-04T18:47:09.861Z
updated_at: "2026-12-05T05:29:28.957Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 8

dependencies: ["1531"]
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Execute actual candidate prompt bytes through the frozen one-shot JSON bridge; score exact expected-value accuracy separately from hard output-shape and mustPass correctness constraints.
- [x] R2. Enforce declared case limits, serial bounded execution and the maximum call-count summary, distinguish transport unavailability from wrong model outputs, preserve unknown total spend and leave no supported-platform hanging descendants.
- [x] R3. Ship the versioned standalone profile/adapter with installed-asset, frozen fixture/settings and final-validation proof; distinguish real bridge-process functional tests from live-model quality evidence and never substitute text heuristics or an installed baseline.

### Acceptance Criteria

- [x] AC1 — Run structured prompt experiments from a reusable profile (req: R1; R2; R3)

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

| File | Line(s) | What / why |
| --- | --- | --- |
| `config/improvement/profiles/structured-prompt.json` | 1-18 | The versioned bundled `structured-prompt` descriptor frozen by §8.4: `kind: structured-prompt`, `metric: maximize`, `unit: fraction-correct`, `aggregation: mean`, evaluator asset `improvement/evaluators/structured-prompt.mjs`, the four required bindings (`targetPath`, `tuningCases`, `finalCases`, `execution`) and the starter budgets (`repetitions: 1`, `maxAttempts: 5`, `maxWallClockMs: 1200000`, `evaluationTimeoutMs: 120000`, `maxConsecutiveMisses: 3`). It declares NO `minGain`: a qualifying gain stays project/run evidence (asserted at `packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:378`). |
| `config/improvement/evaluators/structured-prompt.mjs` | 1-66 (header: frozen protocol, scoring, bounds, declared protection boundary), 67-105 (`BOUNDS`, `SCORING_POLICY`, `PROTOCOL`, captured intrinsics), 107-157 (`UnavailableMeasurement`, bounded text, single-shot `emit`/`refuse` with `toJSON` neutralisation), 160-249 (`readBindings`: maxCases 1-1000, declared `execution.identity`, argv/inputPaths types), 251-323 (`readExpected`/`readCases`: unique ids, nonempty flat scalar `expected`, boolean `mustPass`), 325-390 (`readBridgeAssets`/`readPrompt`/`readSettings`: protected bridge scripts validated as existing project-relative files, undeclared local file arguments refused, candidate prompt bytes read verbatim + hashed), 392-518 (`callBridge` one serial `spawnSync` child per case with no shell and no timeout → `parseEnvelope` strict single-object protocol → `shapeMismatches`/`exactMatch`), 521-600 (`measure`: serial case loop, exact-match accuracy fraction, shape/mustPass hard correctness, summed-or-omitted `costUsd`, bounded per-case diagnostics, exact `bridgeCalls` and the per-invocation `callBudget`) | The self-contained bundled daemon-free adapter shipped as an installed asset (only `node:*` imports). The measured subject is the candidate prompt bytes; each case is one stdin `{schemaVersion:1,caseId,prompt,input,settings}` → one stdout `{output,costUsd?}` bridge call. Score is the exact-match accuracy fraction; a hard output-shape violation or a failed `mustPass` case sets `passed: false` while a wrong ordinary value only lowers the score, so an imperfect baseline stays measurable. A malformed envelope or transport failure is NO measurement (nonzero exit + machine-readable reason), never a fabricated zero and never a wording heuristic. `costUsd` is summed only when every call reports it, otherwise omitted so the engine keeps `null`. All calls are serial and the adapter installs no timer: the ProcessExecutor deadline/process-group cleanup is the only bound and no child is detached. Deployment hardening is stated rather than overclaimed: nothing from the bridge is imported into this process, the report path uses captured intrinsics with no prototype dispatch, and the envelope is emitted once through a captured writer. |
| `packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts` | 1-376 (fixtures: real one-shot stdio-JSON bridge sources with a call log, malformed/extra-field/bad-cost/failing/hanging/metadata-writing variants, real tuning+final corpora, `driveRun` over the existing engine operations, `assertStandalone` incl. the no-timer assertion), 377-486 (descriptor contract, prepared binding/argv/hash proof, `minGain` needs-input), 488-721 (adapter protocol against real child processes), 723-915 (full engine runs: acceptance, cost, hard-incorrect, final drift, malformed protocol, metadata write, deadline + descendant cleanup), 917-969 (packaged-install asset discovery and execution) | Behaviour cases written BEFORE the assets. Protocol evidence: the exact frozen request shape, verbatim candidate prompt bytes (sha256 in diagnostics), literal argv, one serial call per case, accuracy-vs-shape-vs-mustPass separation, malformed/transport refusals, `maxCases` refused not truncated (zero calls made), undeclared/missing bridge inputs, blank `execution.identity`, invalid case documents, unknown-cost propagation. Engine evidence: an imperfect baseline (accuracy 0, `passed: true`) is improved to 1.0 and accepted only after calibration, source/case/bridge bytes stay unchanged, the winner snapshot carries the candidate prompt, evaluator cost is summed only when every call reports it, a hard-incorrect prompt is rejected without adoption, a tuning-only improvement fails final validation, a malformed protocol stays no measurement, a bridge that writes candidate metadata is refused by snapshot integrity, and the executor deadline ends a hanging bridge with a real descendant and no surviving process on this Unix host. The packaged proof bundles `config/` into an install layout outside the checkout, asserts identical adapter bytes and a valid catalog, prepares through task 1531's application API against the packaged root and executes that contract through the existing engine. Fixtures are protocol evidence only — no model quality or cost claim is made, and no live bridge is installed or fetched. |
| `packages/app/src/workflow/improvement/contract.ts` | consumed unchanged | Task 1531's seam already freezes `maxCases`, the `execution` binding, protected `inputPaths` hashing and the `execution.identity` projection; no resolver or config semantics are re-owned. |
| `packages/app/src/workflow/improvement/prepare.ts` | 232-240 (`ImprovementRunCallBound`), 697-725 (`structuredPromptCallBound`), 820 (published record) | The preparation manifest now exposes the exact §8.4 repeated-case ceiling (`repetitions*((2+maxAttempts)*tuningCases+2*finalCases)`) from the same frozen effective values and case documents the engine consumes. The adapter's per-invocation `callBudget` remains unchanged; malformed case documents still fail in the evaluator, not preparation. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Actual candidate prompt bytes are read verbatim and hashed (`config/improvement/evaluators/structured-prompt.mjs:369-376`) and sent through one literal-argv stdio-JSON call per case (`:392-404`). Exact-match accuracy is separate from hard shape/mustPass correctness (`:483-510`, `:552`, `:567-568`). Real bridge-process tests cover verbatim bytes, serial calls, wrong ordinary values, shape violations and mustPass failures (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:491-591`). |
| R2 | MET | `maxCases` refuses without truncation before any call; execution is serial with no internal timer; malformed transport is no measurement; unknown cost stays unknown. The exact repeated-case ceiling is now published by the frozen preparation manifest (`packages/app/src/workflow/improvement/prepare.ts:232-240`, `:697-725`, `:820`) and asserted numerically (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:782-790`). The deadline case proves a real hanging bridge and its spawned descendant are both dead after the executor's group kill (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:881-936`; 9 expects, PASS). |
| R3 | MET | The versioned standalone descriptor and adapter ship under `config/improvement/**`; packaged bytes match the repository asset, preparation uses the packaged catalog, and the contract executes from an install layout outside the checkout (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:938-995`). Frozen settings/cases/bridge identities and final-validation drift are covered. Fixtures are identified as protocol evidence only; no live bridge was available and no model-quality or cost claim is made. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Run structured prompt experiments from a reusable profile (req: R1; R2; R3) | MET | test | Real engine initialize→calibrate→evaluate→finalize accepts only a measured gain, rejects hard-incorrect candidates and tuning-only winners, and preserves source bytes. `(cd packages/app && bun test tests/workflow/improvement-structured-prompt-e2e.test.ts)` = 18 pass / 0 fail before the final targeted changes; the three affected cases were re-run individually and PASS. `--test-name-pattern "only watchdog"` = 1 pass / 9 expects. `bun apps/cli/src/index.ts task gate 1533 light` = PASS. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Review answer — task 1533 (feature I64), final scoped confirmation after remediation
Scope: config/improvement/profiles/structured-prompt.json, config/improvement/evaluators/structured-prompt.mjs, packages/app/src/workflow/improvement/prepare.ts, packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts. Authority: docs/design/goal-first-measured-improvement.md §8.4.

## Requirements

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | Actual candidate prompt bytes are read verbatim and hashed (`config/improvement/evaluators/structured-prompt.mjs:369-376`) and sent through one literal-argv stdio-JSON call per case (`:392-404`). Exact-match accuracy is separate from hard shape/mustPass correctness (`:483-510`, `:552`, `:567-568`). Real bridge-process tests cover verbatim bytes, serial calls, wrong ordinary values, shape violations and mustPass failures (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:491-591`). |
| R2 | MET | `maxCases` refuses without truncation before any call; execution is serial with no internal timer; malformed transport is no measurement; unknown cost stays unknown. The exact repeated-case ceiling is now published by the frozen preparation manifest (`packages/app/src/workflow/improvement/prepare.ts:232-240`, `:697-725`, `:820`) and asserted numerically (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:782-790`). The deadline case proves a real hanging bridge and its spawned descendant are both dead after the executor's group kill (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:881-936`; 9 expects, PASS). |
| R3 | MET | The versioned standalone descriptor and adapter ship under `config/improvement/**`; packaged bytes match the repository asset, preparation uses the packaged catalog, and the contract executes from an install layout outside the checkout (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:938-995`). Frozen settings/cases/bridge identities and final-validation drift are covered. Fixtures are identified as protocol evidence only; no live bridge was available and no model-quality or cost claim is made. |

## Acceptance criteria

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Run structured prompt experiments from a reusable profile (req: R1; R2; R3) | MET | test + command | Real engine initialize→calibrate→evaluate→finalize accepts only a measured gain, rejects hard-incorrect candidates and tuning-only winners, and preserves source bytes. `(cd packages/app && bun test tests/workflow/improvement-structured-prompt-e2e.test.ts)` = 18 pass / 0 fail before the final targeted changes; the three affected cases were re-run individually and PASS. `--test-name-pattern "only watchdog"` = 1 pass / 9 expects. `bun apps/cli/src/index.ts task gate 1533 light` = PASS. |

## Findings (ranked, disposition)

| # | Priority | Finding | Disposition |
| --- | --- | --- | --- |
| 1 | P3 | Exact repeated-case call bound absent from product surface | RESOLVED — `resolution.json` now carries `callBound` with the formula, frozen budgets, case counts and `maximumCalls`; acceptance asserts the value and observed calls stay within it (`packages/app/src/workflow/improvement/prepare.ts:697-725`; `packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:782-790`). |
| 2 | P3 | Hanging-descendant cleanup proof absent while claimed | RESOLVED — the bridge records both pids before blocking and the watchdog case asserts both are gone; the 15 s deadline leaves enough startup headroom on this loaded host without adding an adapter timer (`packages/app/tests/workflow/improvement-structured-prompt-e2e.test.ts:881-936`). |
| 3 | P4 | Bridge argv path heuristic is spelling-sensitive | ACCEPTED — declared defence-in-depth limitation; the engine snapshot allow-list still rejects undeclared files. |
| 4 | P4 | Adapter does not cross-check argv case path against frozen tuning/final bindings | ACCEPTED — generated argv and raw engine receipts preserve the split. |

## Verification performed

- `bun apps/cli/src/index.ts task gate 1533 light` → PASS.
- Full scenario suite → 18 pass / 0 fail before final scoped edits; `rejects a hard-incorrect candidate`, `fails final validation`, `packaged asset` each re-run individually → PASS.
- `bun test tests/workflow/improvement-structured-prompt-e2e.test.ts --test-name-pattern "only watchdog"` → 1 pass / 0 fail / 9 expects.
- Biome over the changed adapter/preparation/test files → clean.

## Unverified / assumptions

- No live model bridge is available on this host; fixture processes prove protocol behaviour only, not model quality or cost.
- Non-Unix descendant cleanup is not claimed.
- Bridge stdout above the 4 MiB cap and multi-byte capture splitting were not exercised.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T04:40:58.742Z todo → wip (system)
- 2026-12-05T05:29:25.731Z wip → testing (system)
- 2026-12-05T05:29:28.952Z testing → done (system)

