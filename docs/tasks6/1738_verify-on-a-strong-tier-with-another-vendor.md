---
schema_version: 1
name: Verify on a strong tier with another vendor
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T23:22:49.464Z"
feature_id: B22
priority: P2
tags:
  - routing
  - verification
estimate_hours: 5

dependencies: ["1734", "1736"]
done_forced: "false"
done_reason: unforced close
---

## 1738. Verify on a strong tier with another vendor

### Background

B22 R7–R8 require a strong verifier independent of the actual writers. The current distinctness guard in packages/app/src/services/review-independence.ts:70 compares executor identity without a vendor preference. See docs/design/stage-model-routing.md §3.5.

**Refine corrections (2026-12-28)**

- Both workflows already request session: fresh (task-pipeline.yaml:771 and verify-pipeline.yaml:226). The missing behavior is late election across all actual writers, including retries. Restore missing context and enforce independence on each attempt.

### Requirements

- [x] R1. Resolve the verifier at its first dispatch, at the policy tier for the task's priority, once the run's coders are known.
- [x] R2. Keep every verification in a fresh session.
- [x] R3. For P0 and P1, require an executor that wrote none of the run's code, repairs included, and fail closed otherwise.
- [x] R4. When prefer_other_vendor is enabled, prefer an eligible executor whose vendor differs from every vendor that wrote code in the run.
- [x] R5. When none is available, use the same vendor and record why; an `unknown` vendor never counts as different.

### Acceptance Criteria

- [x] AC1 — verification uses a fresh strong session (req: R1; R2; R3)
- [x] AC2 — verification prefers another vendor (req: R4; R5)

Focused checks: `packages/app/tests/services/review-independence.test.ts`, `packages/app/tests/workflow/verify-pipeline.test.ts` and the `agent.run` action suite.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.5): `executorVendor(executor)` beside `executorAccount`, reading the optional `vendor` field, else the model family, else `unknown`. Ordering by vendor extends the candidate order; `packages/app/src/services/review-independence.ts` keeps the hard P0/P1 rule and compares with all of the run's coders.

Reason: vendor is a preference and executor identity is a requirement, so they stay separate.

Rejected: using the account as the vendor, because Claude can be served through the Antigravity account.

Invariants: vendor preference never lowers the tier; explicit pins remain subject to mandatory independence; ADR-097 is not weakened.

Apply to the review state of `task-pipeline.yaml` and to `verify-pipeline.yaml`.

Recheck 1734 identity helpers and 1736 routed floors. With routing active defer the reviewer probe pin until first use. In agent-run.ts persist actual coder executor names and vendors per run across retries and resume, including verify-pipeline repairs. Revalidate each reviewer attempt at the existing pre-spawn guard (line 1507). Preserve ADR-097 evidence for standalone verification and fail closed on missing required identity. A conflicting explicit reviewer fails P0/P1. Filter writers before ranking, then prefer known different vendors among eligible candidates at the selected tier, preserving stable order and quota policy. Disable ranking when prefer_other_vendor is false. Infer anthropic from Claude, openai from GPT/Codex and google from Gemini after stripping provider, otherwise unknown. Record fallback reason for absent alternatives or unknown identity. Add vendor to config schema, JSON schema and example. Expose actual identities to 1740–1741.

### Plan

- [x] Assert fresh sessions, actual attempts across retries and repairs (`__coderIdentities`), conflicting pins, unavailable identities, unknown vendors, preference off and no eligible reviewer in agent-run, review-independence, executor-tier, resolver and verify-pipeline suites.
- [x] Write failing checks for P2 and P0 tiers, other-vendor choice, and same-vendor fallback with a reason.
- [x] Add the `vendor` field and helper.
- [x] Resolve verification late and collect every coder identity.
- [ ] Run the review, resolver and pipeline suites, then `bun run spur-check`. (Focused suites and typechecks passed; `bun run spur-check` is the pipeline `gate` state's job.)

### Solution

Goal: verification resolves at its first dispatch on the policy tier and prefers a strong, different vendor, while P0/P1 still require an executor that wrote none of the run's code. Non-goals: repair/quota decisions, routing telemetry. Addresses: AC1, AC2 (R1–R5).

| Change | Where |
| --- | --- |
| Optional executor `vendor` (trimmed, blank rejected) in schema, JSON schema and example | `packages/config/src/index.ts:419`, `apps/cli/schemas/spur-config.schema.json:322`, `config/config.example.yaml:147` |
| `executorVendor` (explicit → model family after stripping provider: Claude→anthropic, GPT/Codex→openai, Gemini→google → unknown) and stable `preferOtherVendorExecutors` | `packages/app/src/services/executor-tier.ts:92`, `packages/app/src/services/executor-tier.ts:110` |
| `AgentRoutingIdentity.vendor` parsed/preserved; `checkVerifierIndependence` checks every coder identity and fails closed on missing identity; `vendorFallbackReason` records same-vendor/unknown fallback | `packages/app/src/services/review-independence.ts:119`, `packages/app/src/services/review-independence.ts:170` |
| `agentService.executorVendorOf` exposes the actual executor's vendor from the effective roster | `packages/app/src/services/agent-service.ts:455` |
| Resolver verify routing: P0/P1 filters writers, `prefer_other_vendor` stably prefers known different vendors, tier floor untouched, fallback reason logged and returned | `packages/app/src/services/agent-resolver.ts:900`, `packages/app/src/services/agent-resolver.ts:932` |
| Reviewer dispatch carries coder executor/vendor lists and task priority; per-attempt pre-spawn guard revalidates every actual coder identity | `packages/app/src/workflow/actions/agent-run.ts:1458`, `packages/app/src/workflow/actions/agent-run.ts:1570` |
| Actual coder identities (with vendor) accumulate per run across retries, repairs and resume | `packages/app/src/workflow/actions/agent-run.ts:2223`, `packages/app/src/workflow/actions/agent-run.ts:2265` |
| With routing active precheck no longer pins the reviewer — election happens at first dispatch | `packages/app/src/workflow/actions/doctor-probe.ts:288` |
| Review/verify states declare `routeStage: verify` (fresh session retained) | `config/workflows/task-pipeline.yaml:882`, `config/workflows/verify-pipeline.yaml:227` |
| Design §3.5 vendor note marked implemented | `docs/design/stage-model-routing.md:104` |
| Tests: verifier independence (multi-coder, missing, distinct, fallback reasons), vendor inference/ranking, resolver vendor preference + P0 writer filter, vendor schema | `packages/app/tests/services/review-independence.test.ts:100`, `packages/app/tests/services/executor-tier.test.ts:99`, `packages/app/tests/services/agent-resolver.test.ts:398`, `packages/config/tests/config-schemas.test.ts:208` |

Non-obvious: the pre-spawn guard reads `__coderIdentities` (accumulated actual identities) and falls back to the legacy single `__agentRouting_<node>` record, so existing runs and tests keep their diagnostic while retries and repairs are checked (`packages/app/src/workflow/actions/agent-run.ts:1560`).

Consent: no new public noun/verb; `vendor` is an optional executor config key described in the committed design §4. `routeStage`/`routeScope` build on the 1736 option.

probe: not-applicable (config key and service routing only; schema parity and shipped-config tests cover the key)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/workflow/actions/doctor-probe.ts:288, packages/app/src/services/agent-resolver.ts:900, config/workflows/task-pipeline.yaml:882 |
| R2 | MET | config/workflows/task-pipeline.yaml:885, config/workflows/verify-pipeline.yaml:228 |
| R3 | MET | packages/app/src/services/review-independence.ts:119, packages/app/src/workflow/actions/agent-run.ts:1570 |
| R4 | MET | packages/app/src/services/executor-tier.ts:110, packages/app/src/services/agent-resolver.ts:932, packages/app/tests/services/agent-resolver.test.ts:415 |
| R5 | MET | packages/app/src/services/review-independence.ts:170, packages/app/tests/services/review-independence.test.ts:146 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/services/agent-service.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts tests/services/review-independence.test.ts tests/services/stage-routing.test.ts tests/services/task-create-ops.test.ts tests/services/task-readiness.test.ts tests/services/task-update-ops.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/actions/doctor-probe.test.ts tests/workflow/agent-run-fleet.test.ts tests/workflow/composition-baseline.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/task-pipeline-design.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config-schemas.test.ts tests/executor-update.test.ts tests/loader-layers.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/src/services/executor-tier.ts:92` | Vendor inference scans model, agent and executor name together, so a descriptive name containing `claude`/`gemini` wins when the model is silent | Keep the explicit `vendor` field as the tie-breaker when names are ambiguous |

### References

- Feature: B22

### History

- 2026-12-28T23:21:37.609Z todo → wip (system)
- 2026-12-28T23:22:48.525Z wip → testing (system)
- 2026-12-28T23:22:49.458Z testing → done (system)

