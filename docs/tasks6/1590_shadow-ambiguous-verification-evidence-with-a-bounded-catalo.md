---
schema_version: 1
name: Shadow ambiguous verification evidence with a bounded catalog decision
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.693Z
updated_at: "2026-12-14T07:05:27.480Z"
feature_id: P13
priority: P2
estimate_hours: 5

dependencies: ["1589"]
---

## 1590. Shadow ambiguous verification evidence with a bounded catalog decision

### Background

Implements P13 R1 and R2 after F97 task 1589 supplies a validated review evidence view. The existing workflow catalog action records the decision's provenance at packages/app/src/workflow/actions/decide.ts:345. Catalog precedence replaces an entire file by basename, as documented in config/decisions/task-pipeline.yaml:9.

**Refine corrections (2026-12-13)**

- A same-basename override missing the new decision cannot use its catalog fallback. Runtime lookup rejects unknown IDs at packages/app/src/workflow/actions/decide.ts:450 and composition lint rejects unknown references at packages/app/src/workflow/composition-lint.ts:322. Address both with an explicit optional fallback on this action only.
- Bound the pilot to the first validated ambiguous row per review attempt in task order and route the existing evidence reader through the shared service. Keep all shadow outcomes out of the certification and approval inputs.

### Requirements

- [ ] R1. Under explicit pilot opt-in, run at most one evidence-support decision per review attempt for the first validated ambiguous row in task order. Record supports, contradicts, or insufficient and the available invocation provenance independently of the verdict.
- [ ] R2. Record insufficient for disabled, unavailable, timed-out, low-confidence, or absent optional catalog policy. An older basename override must preserve workflow validation and deterministic completion. Document when to extract the policy to a shared catalog.

### Acceptance Criteria

- [ ] AC1 — Ambiguous evidence receives a bounded decision without completion authority (req: R1)
- [ ] AC2 — Pipeline-local catalog policy respects project overrides (req: R2)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
