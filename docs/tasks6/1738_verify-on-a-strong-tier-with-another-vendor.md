---
schema_version: 1
name: Verify on a strong tier with another vendor
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.161Z
updated_at: "2026-12-28T22:26:28.976Z"
feature_id: B22
priority: P2
tags:
  - routing
  - verification
estimate_hours: 5

dependencies: ["1734", "1736"]
---

## 1738. Verify on a strong tier with another vendor

### Background

B22 R7–R8 require a strong verifier independent of the actual writers. The current distinctness guard in packages/app/src/services/review-independence.ts:70 compares executor identity without a vendor preference. See docs/design/stage-model-routing.md §3.5.

**Refine corrections (2026-12-28)**

- Both workflows already request session: fresh (task-pipeline.yaml:771 and verify-pipeline.yaml:226). The missing behavior is late election across all actual writers, including retries. Restore missing context and enforce independence on each attempt.

### Requirements

- [ ] R1. Resolve the verifier at its first dispatch, at the policy tier for the task's priority, once the run's coders are known.
- [ ] R2. Keep every verification in a fresh session.
- [ ] R3. For P0 and P1, require an executor that wrote none of the run's code, repairs included, and fail closed otherwise.
- [ ] R4. When prefer_other_vendor is enabled, prefer an eligible executor whose vendor differs from every vendor that wrote code in the run.
- [ ] R5. When none is available, use the same vendor and record why; an `unknown` vendor never counts as different.

### Acceptance Criteria

- [ ] AC1 — verification uses a fresh strong session (req: R1; R2; R3)
- [ ] AC2 — verification prefers another vendor (req: R4; R5)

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

1. In packages/app/tests/workflow/actions/agent-run.test.ts assert fresh sessions and actual attempts after failover, repair and resume. Test conflicting pins, unavailable identities, unknown vendors, preference off and no eligible reviewer in review-independence.test.ts and verify-pipeline.test.ts.
2. Write failing checks for P2 and P0 tiers, other-vendor choice, and same-vendor fallback with a reason.
3. Add the `vendor` field and helper.
4. Resolve verification late and collect every coder identity.
5. Run the review, resolver and pipeline suites, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
