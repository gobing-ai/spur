---
schema_version: 1
id: "A6"
name: "Harness trust and operational controls"
status: done
priority: P0
tags: []
created_at: "2026-08-28T23:07:08.583Z"
updated_at: "2027-01-02T16:35:01.227Z"

---

# A6: Harness trust and operational controls

## Goal

Make Spur's harness completion claims and unattended execution controls mechanically trustworthy: a PASS names one
immutable proof state, every constrained executor stage proves the native controls it relies on, runtime limits stop at
safe boundaries, escalation is actionable, review is independent, memory is fresh, and operational success is measured
as verified outcomes rather than activity.

## Scope

**In scope**

- Task and docs workflow verdict integrity using the existing proof fingerprint, verdict, and completion-gate surfaces.
- A deterministic UTF-8 byte sensor for always-loaded project and portable AGENTS guides.
- Fixed executor capability attestations and per-stage requirements at the current config/`agent.run` seam.
- Honest typed live usage propagation and hard token/cost enforcement at supported safe boundaries.
- A fixed initial trip-wire catalog and canonical escalation projection over current events/artifacts.
- Fresh-context review/verification plus risk-tiered distinct executor enforcement.
- Versioned checkpoint/index freshness and bounded cleanup through current memory owners.
- Verified-result, correction, duration, and attributable-cost metrics through existing history analysis.

**Out of scope**

- A new workflow engine, agent framework, sandbox implementation, policy DSL, vector database, billing platform, remote
  control plane, external ticketing integration, or public CLI noun.
- Automatic rollback, unbounded repair, fabricated token/cost estimates, model-based trip-wire decisions, or automatic
  deletion of authoritative/operator-authored memory.
- Copying the source PDF's architecture. Each delivery extends Spur's current seams and preserves its local-first,
  native-agent, Markdown/SQLite authority model.

### Approved follow-up — 2026-11-05

W8 / R7: the existing destructive-command guard must distinguish executable commands from quoted literal search patterns while still inspecting shell substitutions and nested interpreters. Keep permission decisions and portable standalone boundaries; no blanket search-command allowlist or guard disablement.

## Acceptance Criteria

```gherkin
Feature: Harness trust and operational controls

  @core
  Scenario: R1 — PASS certifies one unchanged state
    Given quality, review, verification, and completion operate on one task
    When the task reaches done
    Then every accepted evidence record names the same unchanged proof digest

  @core
  Scenario: R2 — Satisfied docs task completes
    Given a docs-only deliverable satisfies its requirements and acceptance criteria
    When docs-pipeline completes
    Then its PASS is derived from measured read-only verification rather than a synthetic artifact

  @core
  Scenario: R3 — Current guides retain headroom
    Given the root and portable always-loaded guides
    When repository contract checks run
    Then each remains within the deterministic UTF-8 byte budget

  @core
  Scenario: R4 — Sufficient enforced capability dispatches
    Given an unattended stage declares native execution-control requirements
    When an executor is resolved
    Then dispatch occurs only when its attestation satisfies every required control

  @core
  Scenario: R5 — Measured usage is propagated
    Given a native runner reports structured usage
    When an agent action completes
    Then Spur preserves the measurement and enforces declared hard budgets without fabricating unavailable values

  @core
  Scenario: R6 — Known invariant stops the run
    Given a retry, budget, capability, proof, or output invariant crosses its fixed trip-wire condition
    When the workflow reaches the next safe boundary
    Then the run fails closed and dispatches no subsequent action

  @core
  Scenario: R7 — Trip wire creates one actionable packet
    Given a run stops on a trip wire or eligible terminal failure
    When escalation is recorded
    Then one bounded redacted packet references existing evidence and states the unresolved operator decision

  @core
  Scenario: R8 — Reviewer starts without implementation context
    Given implementation has a resumable conversation session
    When review or final verification starts
    Then it uses fresh context and material-risk work uses a distinct eligible executor

  @core
  Scenario: R9 — Fresh checkpoint resumes
    Given a resumability checkpoint and indexed context are schema-valid and current for their source state
    When routing or cleanup evaluates them
    Then only fresh state is consumed and only expired unreferenced regenerable memory is deleted

  @core
  Scenario: R10 — Clean verified result is counted
    Given a task completes through a proof-valid PASS without later correction
    When history analysis covers the run
    Then verified-result, correction, duration, and attributable-cost metrics report it with explicit coverage

  @core
  Scenario: R11 — Destructive-command policy distinguishes literal data from execution
    Given quoted ripgrep patterns containing destructive vocabulary and destructive commands inside executable positions or substitutions
    When the shared classifier and host hook evaluate the command
    Then literal data causes no false permission prompt while all destructive positive controls still request approval without weakening nested-execution detection
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1766 | Enforce destructive shell policy on unattended Fleet workers | done |
| 0705 | Enforce a byte budget for always-loaded harness guides | done |
| 0706 | Attest executor capabilities before constrained agent stages | done |
| 0710 | Enforce fresh-context independent review and verification | done |
| 0709 | Render canonical escalation packets from existing run evidence | done |
| 0707 | Propagate measured agent usage and enforce hard run budgets | done |
| 0704 | Replace docs-pipeline synthetic PASS with measured verification | done |
| 0711 | Govern checkpoint and indexed-context freshness and retention | done |
| 0712 | Derive verified-result and correction-cost operational metrics | done |
| 0708 | Fail closed on operational trip wires at workflow safe boundaries | done |
| 0720 | Fix E31 integration friction: orphaned serve daemons defeat worktree removal; corpus gate runs full test suite; R2d replay discards verdicts | done |
| 0703 | Lock task-pipeline verification to one immutable proof state | done |
| 1313 | Classify executable shell positions without blocking literal read-only searches | done |
<!-- END AUTO-GENERATED -->

## Notes

### Current reading — 2026-10-21

D65 / ADR-140 retired the proof-chain machinery. Trust controls that remain implemented retain their ownership here; historical proofDigest/fingerprint requirements below describe the former mechanism.

### Historical notes

This feature is the traceability umbrella for the implementation lane approved in
`docs/plans/2026-08-28-harness-documentation-immediate-enhancement.md`. Its ten tasks intentionally split the five
roadmap workstreams at code-owner and commit boundaries. Cross-task dependencies encode the proof/capability/usage
prerequisites; no task may bypass its own verify/review gate merely because the feature-level scenario is covered.

Implementation should preserve the comparison report's adaptation rule: reuse Spur's existing workflow actions,
executor registry, event ledger, artifact ownership, cleanup surface, and history plane. The PDF is an external design
input, not source code or an authority to reproduce.

### Approved simplification follow-up — 2026-11-05

Robin approved this plan and requested feature updates/new features and implementation tasks on 2026-11-05; continued the same corpus conversion in the next message. Approval covers planning this scope, not deployment, new public verbs, new dependencies, gate weakening, or production data changes.

Plan: `docs/plans/2026-11-05-simplification-and-product-enhancement.md`. Review: `docs/reports/2026-11-05-codebase-review.md`. Historical scenarios, completed tasks and verification receipts remain intact; new scenarios describe follow-up work and do not retroactively certify implementation. Conditional cleanup remains unscheduled until the named decision/evidence gate is met.

## History

- 2026-08-30T06:27:38.149Z backlog → active (system)
- 2026-08-30T06:27:38.475Z active → verifying (system)
- 2026-08-30T06:46:01.192Z verifying → done (system)
- 2026-11-05T19:58:52.674Z done → active (system)
- 2026-11-07T02:23:40.915Z active → verifying (system)
- 2026-11-07T02:23:41.979Z verifying → done (system)
- 2027-01-02T15:56:16.745Z done → active (system)
- 2027-01-02T15:56:48.419Z active → verifying (system)
- 2027-01-02T16:35:01.227Z verifying → done (system)
