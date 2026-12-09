---
kind: plan
title: Decision maker adoption and evidence-driven improvement
status: proposed
created_at: 2026-12-08
updated_at: 2026-12-08
related: [P2, P11, P12, docs/design/decision-catalog.md, docs/design/decision-observability-and-adoption.md]
tags: [brainstorm, cli, observability]
needs_design: true
run_id: c1a57be3-10ff-43a8-8aa5-b4a7354344e3
---

# Decision maker adoption and evidence-driven improvement

## 1. Objective and outcome

Adapt Spur to the enhanced upstream decision library, make maker selection and status actionable,
and use observed decision quality to improve harness behavior. This record proposes work; it does
not change runtime defaults, machine configuration, or workflow authorization.

## 2. Premises and dependencies

Verified on 2026-12-08 against the local upstream checkout, whose working tree was clean:

- Spur pins `@gobing-ai/ts-ai-decision` 0.9.1 (`package.json:33`); upstream also declares 0.9.1
  (`/Users/robin/xprojects/ts-libs/packages/ai-decision/package.json:3`). Verify installed/published
  artifact parity before deciding whether a dependency update is necessary. Do not use a permanent
  checkout link or modify upstream during downstream implementation.
- Spur deliberately excludes Kev in `packages/app/src/decision/decision-service.ts:638`–664.
  Upstream registers eight lazy built-ins, exposes static `configured()`, and supports Kev options
  (`/Users/robin/xprojects/ts-libs/packages/ai-decision/src/registry.ts:20`–80).
- Kev uses a caller-managed endpoint by default, with optional library-owned startup and disposal.
  Startup requires a checkout and `uv`; first-use environment/model setup can take minutes
  (`/Users/robin/xprojects/ts-libs/packages/ai-decision/README.md:44`–82). Selecting Kev must not
  silently install Python tooling, download weights, or start an unmanaged service.
- Upstream already supplies ordered maker chains and shadow evaluation
  (`/Users/robin/xprojects/ts-libs/packages/ai-decision/README.md:198`–246). Chains advance on backend
  failures, not low confidence; shadowing adds calls and waits for the slower answer. Reuse these
  semantics rather than implement a separate routing engine.
- Live read-only `spur decision status --json` reported default `fm-local`, seven decisions,
  four registered makers, and stale overrides for `task-triage` / `review-failure-class`. The human
  headline was OK despite `failure-class` accepting 5/113 calls. Acceptance is not accuracy.
- P11 already owns readiness reporting; P12 owns served-model attribution. Extend their existing
  seams and reuse P12 rather than create a competing provenance mechanism.
- Kev superiority on Spur workloads is unverified. A default policy can prefer local inference,
  but a quality claim requires labeled replay and outcomes, latency and availability evidence.

## 3. Approaches

| Approach | Benefit | Cost / limitation |
| --- | --- | --- |
| Register Kev and flip one default | Small initial diff | Leaves invisible prerequisites, misleading status and no evidence of quality |
| Complete maker support, truthful status, bounded evaluation (recommended) | Addresses all three asks through existing services and ledgers | Requires config/default migration and representative replay fixtures |
| Autonomous decision optimizer across every workflow | Broad theoretical coverage | Unbounded scope, extra calls and authority risks without evidence of net benefit |

## Design Summary

Use the upstream registry as the capability inventory: all eight built-ins are discoverable and
selectable, lazily instantiated. Report static prerequisites separately from selection, live
reachability and observed quality. Prefer Kev for fresh installs and the implicit Spur default,
while preserving explicit project/global/per-decision/flag choices. Use its caller-managed endpoint;
make a missing endpoint an actionable degraded state with the declared decision fallback, never
silent hosted escalation. Existing configurations receive migration guidance, not automatic edits.

Preserve explicitly configured maker chains through that boundary: the current service reduces
them to the first name before calling the hub (`decision-service.ts:386`, `:451`, `:586`). Backend
failure should advance an explicit chain; low confidence should not. Do not synthesize hosted chains.

Keep `DecisionService` as the shared application boundary. Enhance its readiness data and CLI
presentation rather than add another doctor or noun. Status must distinguish catalog validity,
backend readiness, workflow switches, stale overrides, probe freshness and outcome-backed quality.
Keep existing JSON keys and exit semantics; human output should show concise summaries and next
actions, with unavailable makers visible. Ordinary status remains free of model calls/process starts.

Amplification begins with one bounded evaluation loop over existing decisions: redacted labeled
replay fixtures, existing outcome mappings and reliability reports, optional upstream shadowing,
and a recommendation for maker/threshold/adoption changes. Never infer accuracy from acceptance or
agreement. Record candidate coverage, wrong answers, fallback correctness, latency and availability;
leave unknown quality unknown. No automatic config, threshold, workflow-switch or authority changes.
Choose a new decision point only after evidence beats the existing deterministic/fallback behavior.

## 4. Execution sequence

1. Verify upstream API/artifact parity; implement the registry/default policy and document setup,
   precedence, migration and degraded behavior. Check source CLI, bundle and compiled constraints.
2. Build truthful status on that capability model, preserving current JSON/exit contracts and
   no-call behavior. Diagnose stale overrides and disabled workflow switches without treating them
   as catalog corruption. Keep reliability time windows explicit and recommendations actionable.
3. Add the bounded evaluation/adoption loop using existing outcome/reliability seams and upstream
   shadow capability where it can preserve attribution. Produce repeatable evidence for Kev versus
   FM/Laya where available; unavailable candidates are recorded as unavailable, never winners.

   First candidates are `failure-class` and the unmatched `executor-failure-class` rescue. Repeated
   verified rescue patterns can become proposed deterministic FAILURE_RULES entries. Gate-evidence
   remains constrained by existing operator policy; exact checks stay deterministic. Each proposed
   expansion names a measurable benefit over the current fallback and keeps a reversible rollout.

## 5. Risks and verification

Default changes can increase fallback rates on machines without Kev; fresh-install fallback and
explicit-config preservation are mandatory acceptance checks. Registering hosted makers changes
missing-credential reporting from an unknown-maker error to unavailable backend; document and test
that deliberate change while preserving actual unknown-name errors. Keep probes opt-in and out of
the production ledger; no implicit hosted chain. Reuse upstream resource cleanup.

Write behavior proofs before implementation, preferably CLI E2E with deterministic local test
backends. Cover all names, missing prerequisites, explicit override precedence, no-call status,
Kev success/outage, probe isolation, stale config, JSON compatibility and outcome scoring. Export
redacted machine-readable reports and repeatable commands. Live hardware/credential checks are
separate from simulated proofs. Run task-local gates during execution and the feature gate once.

## 6. Follow-up

Feature P2 owns ordered tasks 1559 (maker/default/chain policy), 1560 (status), and 1561 (evaluation),
estimated at 6 + 6 + 8 hours. P12 remains the served-model provenance owner. Stop at a planning handoff; no runtime
implementation or fleet dispatch is authorized by this planning record.

Spec self-review: PASS — no placeholders, no conflicting defaults, explicit unknown quality,
bounded adoption scope, and no automatic policy mutation. Planning gates follow the recommendation
under the host's auto planning profile; implementation remains a later action.
