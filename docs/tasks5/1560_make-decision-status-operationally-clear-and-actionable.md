---
schema_version: 1
name: Make decision status operationally clear and actionable
status: todo
template: feature-impl
created_at: 2026-12-09T05:38:33.775Z
updated_at: "2026-12-09T05:59:04.334Z"
feature_id: P2
priority: P2
estimate_hours: 6

dependencies: ["1559"]
ac_altitude: task-local
ac_numbering: task-local
---

## 1560. Make decision status operationally clear and actionable

### Background

Implements: R2 — Decision status distinguishes configuration readiness liveness and measured quality.

Depends on the maker capability/default task. Contract: docs/design/decision-observability-and-adoption.md §7.1. P11 owns readiness; P12 owns served-model attribution.

Verified premises: apps/cli/src/commands/decision.ts:479 renders status; packages/app/src/decision/decision-status-readiness.ts:1 owns evidence overlay. Live status on 2026-12-08 showed structural OK with failure-class accepted 5/113 and retired task-triage/review-failure-class overrides. Acceptance is not correctness.

**Refine corrections (2026-12-08)**
- The design said "reuse configured()" without freezing the meaning of readiness → upstream configured() checks only static options/env and intentionally does not check reachable Kev, ONNX files, hardware or installed agent availability (registry.ts:293) → label this static configuration, never live readiness.
- The plan left --since ambiguous → CLI rejects it without --reliability (decision.ts:424), and default readiness reads unfiltered aggregation (decision-status-readiness.ts:148) → preserve that contract; default evidence is retained-ledger history and reliability has an explicit since window.
- Readiness alone cannot show accuracy → readDecisionStatusReadiness does not pass outcomeMap (decision-status-readiness.ts:148) → feed existing quality aggregation with the merged map; preserve unknown nulls and existing recorded counters.
- "Catalog/config error exit preserved" was too broad → reliability mode currently returns before status.ok enforcement (decision.ts:415) → preserve each existing mode's exit behavior rather than introduce a new reliability failure contract.
- Static reasons are not exposed by upstream registry → configured() supplies the authoritative boolean, while prerequisite names are guidance → do not resolve factories, read model directories, duplicate hardware checks or manufacture an upstream readiness API.
- Unrelated server/config-project edits are present; no wip task listed → preserve starting changes and use the same clean implementation lane as 1559 after its commit.
- AC previously had one title checkbox without task-requirement bindings → retain the normalized feature scenario identity in Gherkin AC1 with explicit req bindings and enable ac_numbering: task-local.

### Requirements

- [ ] R1. Show eight supported makers, effective default/source, selected decision count, static prerequisites and next actions without credential values.
- [ ] R2. Distinguish catalog validity, selected/configured keys, static configuration, opt-in liveness and outcome-backed quality; stale decision overrides and disabled switches are advisory.
- [ ] R3. Ordinary status never constructs/resolves a maker or starts network/process work; probes remain bounded, effective-maker-only and unlogged; preserve JSON keys and each mode's exit behavior.
- [ ] R4. Label default evidence as retained-ledger history; retain --since as reliability-only. Show outcome coverage, acceptance, accuracy, fallback accuracy and latency distinctly with missing labels/maps represented as unknown.

### Acceptance Criteria

```gherkin
Feature: P2 task 1560

  Scenario: AC1 — Decision status distinguishes configuration readiness liveness and measured quality (req: R1; R2; R3; R4)
    Given isolated projects with missing prerequisites stale overrides and labeled or unlabeled evidence
    When status is requested in default probe and reliability modes
    Then selection liveness quality windows and mode-specific compatibility satisfy R1 through R4
```

Feature P2 R2 / task R1–R4: CLI E2E in apps/cli/tests/commands/decision.test.ts runs actual main against isolated projects. Verify valid catalog plus absent Kev is structurally valid and unprobed, static configuration never claims reachability, unknown accuracy stays unknown, stale overrides/switches are advisory, and invalid catalog retains its existing mode-specific exit behavior. Check both plain and enveloped JSON, retained-history versus --since windows, effective-maker-only probe scope and before/after ledger counts. Save repeatable human/JSON artifacts.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-09T05:39:19.681Z

Closed planning decisions: use existing service/ledger boundaries; preserve explicit selection; no automatic provisioning, hosted escalation or policy mutation. Tests are authored before implementation and emit repeatable redacted artifacts.

Selection and static prerequisites are separate facts; disabled switches/stale overrides are advisory. Keep JSON and exit semantics, effective-maker-only probes and no-call ordinary status.

Sizing: 6 hours; independent operational reporting review/rollback boundary. Sequence 1559 → 1560 → 1561; engine handoff applies WBS dependencies.

#### Q&A entry — 2026-12-09T05:56:42.377Z

Ready-depth freeze (2026-12-08): registry.configured() means static config only; it cannot certify hardware/service readiness. Default status remains retained-history; --since stays reliability-only. Use one existing quality aggregation with outcomeMap, no new scoring/DAO. Add makerCapabilities/effectiveDefaultMaker/workflowSwitches/staleOverrides/evidenceWindow without changing old keys or mode-specific exits. No probe timestamps are persisted; no new flags, storage or policy mutation. Dependency 1559 supplies inventory/selection/chain policy; 1561 consumes these report contracts.

### Design

Consume 1559's eight-maker registry, implicit Kev floor and optional chain metadata without changing selection again. Extend existing status/readiness DTOs additively: DecisionStatus.makerCapabilities is an array of {name, staticConfigured: boolean, requirements: string[]}; requirements contain credential/option names or setup descriptions only. Derive staticConfigured from the same serving registry.configured(), not another process/env/FS probe. For missing static config show required keys; for Kev/FM/llm-agent show runtime-needs guidance with liveness unknown unless explicitly probed. Keep registered/configuredBy/evidence meanings intact.

Add DecisionStatus.effectiveDefaultMaker {name, source: 'config-default' | 'implicit-default'} (config default or Kev floor, not a claim that every catalog uses it), workflowSwitches {decideDecisionMaker, hitlDecisionMaker, executorFailureDecisionMaker} normalized to false on absence, and staleOverrides: string[] for configured decision IDs absent from loaded service.list(). Advisories do not enter errors/ok. Add optional makers[] on decision rows from 1559 chains and show chain membership, while historical evidence remains keyed by actual terminal maker. Existing probe semantics still inspect first effective makers only; do not launch every registered maker merely to populate a table.

In readDecisionStatusReadiness accept an optional existing DecisionReliabilitySpec/outcomeMap input; call the current decisionReliability aggregation once, preserving retained-history counters. Attach each pair's existing accuracy/fallbackAccuracy/latency plus observed outcome count computed from outcomes, without new DAO schema or score. Maker totals are counts only; never average pair accuracies. Default human report shows catalog-valid/invalid separately, static-configured/selected/unprobed summary, concise unavailable/stale/disabled advisories and next commands, then existing maker/decision/catalog tables. Each pair's quality is labeled unknown without outcomes/map. No historical probe freshness claim: probes are ephemeral, from this invocation only.

JSON additions: the fields above and evidenceWindow {since: null|string, basis: 'retained-ledger'}; default since is null, reliability uses the supplied --since, and since does not imply all historical samples survived retention. Keep reliability {generatedAt,groups} keys and all group fields; add evidenceWindow only. --since without --reliability and --probe with --reliability keep rejecting. Preserve raw/enveloped JSON, stderr probe progress, default catalog/config failure exit and existing reliability-mode behavior. No flags/verbs, database migration, Board/server changes or composite health score.

Owned files: packages/app/src/decision/decision-service.ts, decision-status-readiness.ts, decision-reliability.ts only for additive window metadata if needed, apps/cli/src/commands/decision.ts. Tests: apps/cli/tests/commands/decision.test.ts and packages/app/tests/decision/decision-status-readiness.test.ts; existing reliability tests may cover added metadata. Sync observability owner §3.4/§7 and decision reference. Handoff to 1561: explicit quality/window semantics and additive report shapes, with unchanged production ledger scoring.

### Plan

1. Before code, extend CLI E2E for all eight visible makers, absent prerequisites, explicit default source, stale overrides, false switches, empty labels/maps and invalid catalogs; pin mode-specific JSON/exit behavior and --since/probe incompatibilities.
2. Add static-only capability/default/switch/advisory projection using registry.configured() and existing config. Freeze added DTO names above; preserve existing fields and first-maker probe semantics.
3. Thread merged outcomeMap into one existing reliability read for readiness; attach pair-level observed quality without rewriting recorded/accepted counters or conflating shadow/production evidence.
4. Render concise summary/advisories and clearly labeled tables. Ordinary status tests must observe zero resolve/factory/network/process calls with real service flow, not a mocked status result. Verify probes leave decision ledger/log counts unchanged.
5. Run focused workspace CLI/readiness/reliability checks, sync owner docs and reference, and save redacted JSON/human report commands. Run task-local gate on final implementation. No global config or switch changes.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature P2; prerequisite 1559; dependent 1561. Owner docs/design/decision-observability-and-adoption.md §7.1.
- Verified apps/cli/src/commands/decision.ts:375, :415, :424, :479; packages/app/src/decision/decision-status-readiness.ts:148; packages/app/src/decision/decision-reliability.ts:14; packages/config/src/index.ts:915.
- Upstream installed registry.ts:293 exposes static-only configured(). Exact prerequisite guidance follows its builtinSpecs; never inspect secret values in output.
- Concurrent unrelated server/config-project edits and run-1558 worktree preserved; implement after 1559 in a clean lane.

### History
