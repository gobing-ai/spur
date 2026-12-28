---
kind: plan
title: "Brainstorm: Stage-based model routing policy"
status: proposed
created_at: 2026-12-28
updated_at: 2026-12-28
related: [B2, B3, B5, B6, B61, B7, H9, J8]
tags: [brainstorm, agent, config]
needs_design: true
run_id: 1b1c69a1-83a0-4195-a399-291f0aadf7fe
---

# Brainstorm: Stage-based model routing policy

## Overview

Strong models should design and verify; cheaper models should implement. Spur already has tiers,
roles, quota availability and escalation (B2, B3, B5, B6, H9, all built), but the choice of tier per
stage is spread across role defaults, code-owned stage seeds and workflow vars. Nothing represents
task complexity, and nothing stops coding from starting before a design is approved.

## Design Summary

One optional `agent.routing` block, resolved by the existing layered config, states which tier each
stage gets, by complexity and priority. The existing resolver, escalation ladder and independence
check consume it. Quota availability stays a separate, Spur-maintained record. With no block, today's
behaviour is unchanged.

## Approaches

### Approach 1: Policy block read by the existing resolver ⭐ Recommended

**Description:** Add `agent.routing` to `AgentConfigSchema` and resolve it to a tier floor before the
existing cheapest-eligible walk. Extend the task pipeline with complexity, a design approval check
and a repair climb.

**Trade-offs:**
- **Pros:**
  - One place to edit, global or per project; no new service or public noun.
  - Reuses attribution, availability and session-independence code.
- **Cons:**
  - Touches config, resolver, stage registry, task schema and pipeline together.
  - Precedence against `agent.roles` and stage seeds must be specified exactly.

**Implementation Notes:**
- Fix provider-account exclusion first; it is an independent defect.
- Ship opt-in, then trial before changing the default.

**Sources:** `packages/config/src/index.ts:944`, `packages/app/src/services/agent-resolver.ts:425`,
`packages/domain/src/stage-registry/schema.ts:443`

### Approach 2: Retune `agent.roles` tiers only

**Description:** Raise coder, reviewer and planner tiers in the existing config and stop there.

**Trade-offs:**
- **Pros:**
  - No code; available immediately.
- **Cons:**
  - One tier per role: cannot express complexity, priority, quota or repair rules.

**Implementation Notes:**
- Useful as an interim setting while Approach 1 is built.

**Sources:** `packages/config/src/index.ts:243`

### Approach 3: Model-based router per task

**Description:** Let a model or learned router pick the executor for every dispatch.

**Trade-offs:**
- **Pros:**
  - Could adapt to measured results.
- **Cons:**
  - Opaque, adds cost per dispatch, and there is too little per-stage history to train or judge it.

**Implementation Notes:**
- Revisit once per-stage outcome data exists.

**Sources:** B2 (declarative, config-owned selection), J8 (measured pairings, recommendation only)

## Recommendations

Approach 1. It meets every stated rule with the existing kernel. Approach 2 is a subset, and
Approach 3 lacks the evidence it would need.

## Next Steps

- Operator decides the evaluation gate, including the quota-climb default.
- Specify precedence, complexity storage and the approval point in system design.
