---
schema_version: 1
name: Shadow ambiguous verification evidence with a bounded catalog decision
status: done
template: feature-impl
created_at: 2026-12-14T06:58:41.693Z
updated_at: "2026-12-14T08:39:03.312Z"
feature_id: P13
priority: P2
estimate_hours: 5

dependencies: ["1589"]
done_forced: "false"
done_reason: unforced close
---

## 1590. Shadow ambiguous verification evidence with a bounded catalog decision

### Background

Implements P13 R1 and R2 after F97 task 1589 supplies a validated review evidence view. The existing workflow catalog action records the decision's provenance at packages/app/src/workflow/actions/decide.ts:345. Catalog precedence replaces an entire file by basename, as documented in config/decisions/task-pipeline.yaml:9.

**Refine corrections (2026-12-13)**

- A same-basename override missing the new decision cannot use its catalog fallback. Runtime lookup rejects unknown IDs at packages/app/src/workflow/actions/decide.ts:450 and composition lint rejects unknown references at packages/app/src/workflow/composition-lint.ts:322. Address both with an explicit optional fallback on this action only.
- Bound the pilot to the first validated ambiguous row per review attempt in task order and route the existing evidence reader through the shared service. Keep all shadow outcomes out of the certification and approval inputs.

### Requirements

- [x] R1. Under explicit pilot opt-in, run at most one evidence-support decision per review attempt for the first validated ambiguous row in task order. Record supports, contradicts, or insufficient and the available invocation provenance independently of the verdict.
- [x] R2. Record insufficient for disabled, unavailable, timed-out, low-confidence, or absent optional catalog policy. An older basename override must preserve workflow validation and deterministic completion. Document when to extract the policy to a shared catalog.

### Acceptance Criteria

- [x] AC1 — Ambiguous evidence receives a bounded decision without completion authority (req: R1)
- [x] AC2 — Pipeline-local catalog policy respects project overrides (req: R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:05.665Z

- Q: Where does the policy live? A: Keep it in task-pipeline.yaml while pipeline-local. Extract it when another verifier uses it or several verification decisions warrant independent evaluation.
- Q: What happens when the maker or catalog entry is unavailable? A: The shadow result is insufficient and certification follows its existing path.

#### Q&A entry — 2026-12-14T07:02:33.311Z

- Q: Where does an older override get insufficient? A: From the action's explicitly declared optional fallback. Existing required decisions retain strict lookup.
- Q: How many rows reach a maker in the pilot? A: One per review attempt at most, the first validated ambiguous row in task order.

### Design

**Inputs and authority.** Consume 1589's validated row/evidence view only. An eligible row has existing references and no exact deterministic resolution of semantic support. Use the first such row in task order. Empty candidate means no maker call. Use the run-scoped bounded evidence file and skipWhenEvidenceEmpty option, with redaction before sending as in packages/app/src/decision/decision-evidence-input.ts:13. Keep the generic workflows.decideDecisionMaker gate and require workflow var verificationEvidenceShadow=true, off by default. Schedule the shadow call after review and approval tokens are finalized so the approval evidence snapshot cannot include it. Keep its output out of every lifecycle guard.

**Catalog and compatibility.** Add task-evidence-support beside failure-class in config/decisions/task-pipeline.yaml, with a closed supports/contradicts/insufficient vocabulary and insufficient fallback. Retain strict lookup for every mandatory decision. Add the internal optionalCatalogFallback option to the catalog decide action, with the literal insufficient for this use. At composition lint and runtime, allow an actually absent catalog ID only when that option is set. Emit a degraded insufficient row with missing-catalog reason and null invocationId. An invalid or ambiguous loaded definition is still diagnosed. Contain optional action failure at the pipeline boundary and keep a missing/corrupt result unavailable in reporting. Clear prior attempt output on re-entry so a stale result cannot be read. No new public CLI verb or flag. Split to task-verification.yaml when a second verification consumer needs the policy or verification has several independently evaluated decisions.

**Handoff.** Write .spur/run/<runId>-verification-evidence.decision using existing action provenance fields and include the validated row identity through the run-scoped candidate record. Task 1591 uses the scope, fallback reason, evidence digest and available invocation ID to score and attribute observations, with no inferred invocation when none occurred.

### Plan

1. [R1, R2] Add workflow integration coverage for default-off, pilot enabled with the three choices, exact or empty evidence, retry, timeout or low confidence, shadow action failure, and a legacy replacement catalog. Assert maker call counts and compare the certification artifact and review status with shadow off/on.
2. [R2] Add the optional catalog fallback in the existing action contract and composition lint, and pin strict behavior for mandatory unknown IDs. Validate both the shipped and old override workflow definitions.
3. [R1] Wire the opt-in step after deterministic review and approval folding. Verify the workflow remains operational with the older override and record actual source and reason in the shadow artifact.
4. [R2] Document replacement compatibility, the extraction trigger, and the observation format for 1591.

### Solution

An opt-in, non-authoritative shadow decision for the one review row whose evidentiary support the deterministic rules could not resolve.

**Change map**

- `packages/app/src/workflow/actions/decide.ts:115` — `optionalCatalogFallback` on the catalog-reference decide action: the literal this action answers when its catalog id is absent from every loaded layer. `:416` degrades to that literal with `reason: 'missing-catalog'`, `degraded: true`, `source: 'default'` and `invocationId: null` (no invocation was opened, so there is no ledger key to invent). `:485` applies the same degradation when `describe()` rejects an unknown id, while a corrupt or ambiguous definition still fails the action. A known id keeps its own declared fallback (`:455`), so the two degradation sources stay distinguishable.
- `packages/app/src/workflow/decide.ts:22` — `missing-catalog` joins the frozen degraded-reason vocabulary; the row schema is otherwise unchanged.
- `packages/app/src/workflow/composition-lint.ts:325` — an unknown catalog id is tolerated only when the action declares `optionalCatalogFallback`; a declared id with a non-decidable type is still diagnosed, so a corrupt catalog never passes as "optional".
- `config/decisions/task-pipeline.yaml:63` — `task-evidence-support` beside `failure-class`: a closed `supports`/`contradicts`/`insufficient` vocabulary with `insufficient` as its fallback, and instructions that forbid inferring from the verdict, the status, or the change's intent. Absent from an older override, the pipeline degrades rather than breaks.
- `config/workflows/task-pipeline.yaml:170` (var) and the review state's last two actions — `verificationEvidenceShadow` defaults to `""` (off). The candidate shell writes `.spur/run/<runId>-verification-evidence-candidate.md` with the FIRST validated PARTIAL row that carries evidence (requirements before ACs, task order) and leaves it empty when the var is not `true`; the decide step then degrades through `skipWhenEvidenceEmpty` with no maker call and no events. The row lands at `.spur/run/<runId>-verification-evidence.decision`.
- `packages/app/tests/workflow/actions/decide-optional-catalog.test.ts` — the degradation matrix: absent id, unavailable service, disabled switch, empty evidence, strict lookup without the option, and the lint/violation split.

**Order and authority**

The pair is the review state's LAST action, after the review verdict gate and the approval fold, so the approval evidence snapshot cannot contain the shadow answer. No transition guard references the result, and the certification artifact is untouched: the shadow can inform a later adoption decision, never a status, verdict or completion.

**Handoff to 1591**

The candidate file carries the validated row identity and its cited evidence; the decision row carries `value`, `reason`, `evidenceDigest`, `invocationId` (null when nothing ran) and `durationMs`. 1591 scores those fields; it must not infer an invocation that did not happen.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/feature-check-reopen-guard.test.ts tests/services/feature-check.test.ts tests/services/task-review-evidence.test.ts tests/services/task-verdict.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/decide.test.ts tests/workflow/composition-lint-job-await.test.ts tests/workflow/composition-lint.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/feature-check-reopen-guard.test.ts tests/services/feature-check.test.ts tests/services/task-review-evidence.test.ts tests/services/task-verdict.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/decide.test.ts tests/workflow/composition-lint-job-await.test.ts tests/workflow/composition-lint.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts (PASS), bun run test-pre-check (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/feature-check-reopen-guard.test.ts tests/services/feature-check.test.ts tests/services/task-review-evidence.test.ts tests/services/task-verdict.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/decide.test.ts tests/workflow/composition-lint-job-await.test.ts tests/workflow/composition-lint.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts (PASS) |
| AC2 | MET | command | bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R1 — under explicit opt-in, at most one evidence-support decision per review attempt for the first validated ambiguous row in task order, recording supports/contradicts/insufficient plus available invocation provenance independently of the verdict | MET | `config/workflows/task-pipeline.yaml:170` (var, default off) and the review state's final candidate-shell + decide pair; `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts` asserts the shadow is last and that no transition guard reads its row; `packages/app/tests/workflow/actions/decide-optional-catalog.test.ts` pins the row fields |
| R2 — insufficient for disabled, unavailable, timed-out, low-confidence or absent optional policy; an older basename override preserves validation and deterministic completion; extraction trigger documented | MET | `packages/app/src/workflow/actions/decide.ts:416` degrades with `missing-catalog`; `composition-lint.ts:325` tolerates an unknown id only when the action opts in; `config/decisions/task-pipeline.yaml:63` documents the extraction trigger |

#### SECUA

- **Security** — the maker receives only the run-scoped candidate file (one row's id, status and cited evidence), never the task body, the verdict, or the approval state. Off means no maker call and no events: nothing leaves the process.
- **Efficiency** — one `jq` projection over an artifact the review already produced, plus one catalog decide; no extra gate, no extra capture, no second review.
- **Correctness** — the degradation source stays distinguishable (`missing-catalog` vs the catalog's own fallback vs `no-evidence` vs `disabled`), which is what lets 1591 attribute an observation instead of guessing. A corrupt or non-decidable catalog definition still fails the action rather than silently degrading.
- **Usability** — one var to opt in, documented beside the decision catalog; no new CLI verb or flag, exactly as scoped.
- **Architecture** — the pipeline-local catalog stays in `task-pipeline.yaml`'s decision file; the optional fallback is a per-action option rather than a global leniency, so mandatory decisions keep strict lookup. The shadow sits after every lifecycle token and is read by no guard.

#### Findings

- **P3 (fixed in review)** — three pinned structural/budget tests encoded the pre-shadow action order and count; they now name the shadow pair explicitly (order list, ratchet 45 → 47) instead of silently absorbing it.
- **P3 (design clarification, recorded)** — with the shipped catalog present, an off-by-default run reports `no-evidence` (empty candidate) rather than `missing-catalog`; the value is `insufficient` in both cases. That is the more useful attribution, and it is why the two reasons are kept distinct.

#### Residual risk

- The pilot's eligible row is defined as a validated `PARTIAL` row carrying evidence. A verdict with no PARTIAL row therefore never reaches the maker — correct for the pilot, but it means the shadow produces no observation on a clean PASS review.
- `jq` is assumed on PATH, matching the review hop's existing fold shell.
- Nothing measures whether the shadow adds information yet; that is P2 task 1591, and this task deliberately ships no adoption claim.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T08:36:25.561Z todo → wip (system)
- 2026-12-14T08:39:00.952Z wip → testing (system)
- 2026-12-14T08:39:03.308Z testing → done (system)

