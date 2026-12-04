---
kind: plan
title: Goal-first measured improvement and reusable scenario profiles
status: approved
created_at: 2026-12-04
updated_at: 2026-12-04
related: [I64, I63, I622, I625, I626, I65, I66, I67, I68]
tags: [brainstorm, measured-improvement, planning]
needs_design: true
run_id: b7575979-2ca0-4e67-8bab-35deac77cda4
---

# Goal-first measured improvement and reusable scenario profiles

## Overview

Make dev-improve the main opt-in improvement entry point, with goal, profile and explicit-contract
inputs converging on one frozen experiment. Preserve the existing measured-improvement engine,
custom argv protocol, source preservation and adoption gates. Users describe outcomes; application
services resolve profile defaults and project evidence, and retain an inspectable contract plus
resolution manifest. First delivery supports code latency and structured-prompt task evaluation.
The authoritative operator ask is `.spur/run/b7575979-2ca0-4e67-8bab-35deac77cda4-idea-input.md`.

## Approaches

### A. Skill-only contract generation

Lowest implementation cost and compatible with current skill framing. Agent-authored defaults and
file selection vary across hosts, and replay provenance remains informal. Useful as preparation
assistance but insufficient as the final deterministic mechanism.

### B. Typed profiles and preparation over one engine — recommended

Resolve bundled defaults, project configuration and explicit overrides in application services.
Persist the effective contract and provenance before candidate mutation. Package a small versioned
catalog of evaluator adapters; scenario data changes defaults without cloning the state machine.
Costs include config/schema ownership, preparation-status semantics and behavioral E2E fixtures.
This is the approved approach, with a deliberately limited initial catalog.

### C. A workflow per scenario and a separate RSI engine

Allows arbitrary sequences but duplicates controls and risks reviving I626's retired engine.
Reject for scenarios sharing calibration/attempt/finalization. A later campaign workflow may
coordinate distinct discovery/monitoring steps while invoking the same experiment owner.

## Evidence and premises

- Existing workflow starts at contractPath and already owns the bounded state machine:
  `config/workflows/measured-improvement.yaml:12`.
- Goal framing exists as agent guidance, not a typed profile resolver:
  `plugins/sp/skills/measured-improvement/SKILL.md:22`.
- The runtime accepts inline or file contracts and normalizes them before evaluation:
  `packages/app/src/workflow/actions/measured-improvement.ts:674`.
- Baseline must pass hard correctness; optimization is not a generic failing-test repair loop:
  `packages/app/src/workflow/actions/measured-improvement.ts:761`.
- Existing workflow comparison refuses nesting:
  `apps/cli/src/commands/workflow/eval.ts:1`.
- EvolutionService owns cross-run proposal/SIM suppression, not this experiment engine:
  `packages/app/src/services/evolution-service.ts:1`.
- Runtime defaults must be resolved before freeze; later overrides cannot silently change a run.
- Real evaluator adapters must run the candidate artifact. Static prompt wording is not task quality.

## Recommendation

Proceed with B. The operator approved this design in discussion and explicitly requested the
ideation pipeline to create solid features/tasks. Existing authorization covers the same planning
scope; profile=auto follows measured gates and does not authorize implementation or publication.

## Design Summary

One application-owned profile resolver and preparation boundary produce an immutable execution
contract and a separate versioned resolution manifest. A profile declares applicability, required
bindings, evaluator identity/version, units/direction, correctness, calibration and bounded defaults.
JSON/YAML explicit contracts remain authoritative and backward compatible. Profile-mode precedence
is bundled defaults -> project settings -> explicit overrides -> policy validation; explicit contract
mode never silently acquires a profile. Overrides of a supplied contract generate a derived artifact
only when explicitly requested, preserving the original and provenance. The candidate actor cannot
change the prepared evaluator, profile identity or fixtures after freeze.

Preparation is explicit in status: ready, needs-input, unavailable or invalid. Discovery and config
resolution do not run hidden model/evaluator work; cost-bearing smoke/calibration happens visibly
under the authorized run's limits. Ask only when scope, success criteria or resource exposure is
materially ambiguous. Baseline failures route to existing repair work before optimization. No credible
evaluator means no optimization run, not an invented score. An unchanged validated baseline is success
without a claimed gain. First delivery does not automatically adopt winners or write SIM trials.

Implement the core as four independently verifiable deliverables: typed profile/config resolution;
the code-latency evaluator; the structured-prompt evaluator; and goal-first entry combining
preparation/workflow binding, command/skill integration and behavioral E2E/dogfood proof. Decomposition
preserves feature scenario identity and uses task dependencies for shared boundaries. Broader evaluator coverage,
proposal/SIM lineage, recurring campaigns and supported workflow-eval composition remain separate
backlog features, each with explicit scope and exit criteria.

## Verification and scope review

Use code and prompt fixtures through real evaluator processes, plus host and configured-executor
paths. Check defaults/overrides, frozen identities, source preservation, custom argv compatibility,
malformed JSON/YAML, unavailable dependencies, baseline failure, ambiguity, calibration rejection,
ties/noise and final regression. Dogfood goal-only entry against the manual-contract baseline on
fixed fixtures, recording preparation steps, consequential questions and reproducibility without
claiming cross-model quality or token savings. Normal review and adoption gates remain separate.

Self-review: no unresolved scope choices, placeholders, invented current flags or production actions.
Future API/config shapes are proposed and owned by the design satellite. No implementation is run.

## Next steps and follow-ups

Core feature I64 is filed under I6 beside completed I63. Tasks 1531–1534 are content-ready:
1531 resolves/persists profiles; 1532 and 1533 deliver code-latency and structured-prompt scenarios
after 1531; 1534 delivers goal-first entry after all three. The native idea-pipeline handoff binds
their planning digests, checks and dependencies. No implementation has run.

Follow-ups I65 (evaluator catalog), I66 (proposal/memory lineage), I67 (opt-in campaigns) and I68
(supported workflow-evaluation composition) retain scoped outcomes as backlog planning context.
Their formal acceptance criteria and tasks are intentionally deferred to their own dev-plan runs,
avoiding orphan executable scenarios without implementation tasks. I66 reuses I622/I625 memory.
The core is implemented first; these follow-ups require later refinement.
