---
schema_version: 1
name: Make decision status operationally clear and actionable
status: done
template: feature-impl
created_at: 2026-12-09T05:38:33.775Z
updated_at: "2026-12-20T01:03:58.056Z"
feature_id: D9612
priority: P2
estimate_hours: 6

dependencies: ["1559"]
ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Show eight supported makers, effective default/source, selected decision count, static prerequisites and next actions without credential values.
- [x] R2. Distinguish catalog validity, selected/configured keys, static configuration, opt-in liveness and outcome-backed quality; stale decision overrides and disabled switches are advisory.
- [x] R3. Ordinary status never constructs/resolves a maker or starts network/process work; probes remain bounded, effective-maker-only and unlogged; preserve JSON keys and each mode's exit behavior.
- [x] R4. Label default evidence as retained-ledger history; retain --since as reliability-only. Show outcome coverage, acceptance, accuracy, fallback accuracy and latency distinctly with missing labels/maps represented as unknown.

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

`spur decision status` now separates four facts it previously blurred — selection, static
configuration, liveness and outcome-backed quality — and labels its evidence window.

| File | Change |
| --- | --- |
| `packages/app/src/decision/decision-service.ts:88,150,640,655` | `status()` gains `makerCapabilities` (per built-in: `staticConfigured` from the registry's own `configured()`, plus `requirements` guidance), `effectiveDefaultMaker` (`config-default` \| `implicit-default`), `workflowSwitches` (normalized to `false`) and `staleOverrides`; `DecisionStatusRow.makers` surfaces a catalog chain. Advisories never enter `errors`. |
| `packages/app/src/decision/decision-service.ts:700` | `MAKER_REQUIREMENTS` — credential/option names or one setup sentence per built-in; no credential value is ever read or printed. |
| `packages/app/src/decision/decision-status-readiness.ts:57,105,145,205` | `DecisionQualityEvidence` per (decision × maker) pair with the reliability aggregation's own accuracy, fallbackAccuracy, confidence and latency; `evidenceWindow`; `readDecisionStatusReadiness` passes the merged `outcomeMap` into one existing aggregation and skips the `quality` block for a pair with no recorded rows. |
| `apps/cli/src/commands/decision.ts:380,392,420,487,611` | Status gets the outcome map, emits `evidenceWindow`, and renders a `Readiness` block (catalog validity · selection · static configuration · probed · evidence window), `Advisories` (unconfigured built-ins, stale overrides, switched-off decision points), `STATIC` and `ACCURACY` columns, plus a chain-aware MAKER cell. `--reliability` keeps `{generatedAt, groups}` and adds the same window. |
| `apps/cli/tests/commands/decision.test.ts:842` | New operational-clarity suite: capability/default/switch/override projection, config-default source, a wire-level proof that ordinary status never reaches a maker (a counting local Kev server records zero hits), pair quality with and without an outcome map, and the reliability window. Human-output expectations updated for the new columns. |
| `docs/design/decision-observability-and-adoption.md:168,387` | §3.4.1 documents the extended marks and the additive contract; §7 records §7.1 as implemented. |
| `plugins/sp/skills/spur-cli/references/decision.md:49` | `status` reference rewritten for the readiness block, advisories, `STATIC`/`ACCURACY` and the reliability window. |

Verification: `spur task gate 1560 light` PASS; `apps/cli/tests/commands/decision.test.ts` 41 pass;
`packages/app/tests/decision` 105 pass.

Not in this task: the isolated evaluation fixtures, labelled replay corpus and adoption report —
those are 1561's scope.

**Compiled parity re-audit supersedes initial focused PASS.**

The fresh compiled CLI exits 1 on ordinary status because all six shipped catalogs cannot resolve their package schema from /$bunfs. The source/bundle and custom-catalog fallback proofs are green, but the custom catalog omitted the schema directive and did not cover shipped catalog parity. Task1559 is PARTIAL (compiled schema-resolution blocker); task1560 is PARTIAL pending the same loader dependency;1561 fixture/report proof remains PASS. No task was advanced by --next.

The feature pass run_704346ca-64df-422b-9321-2f50d41a9375 was intentionally stopped at its owned test process group after the compiled blocker appeared. Its receipt is FAIL, not a completed test suite: stages1–3 PASS, stage4 interrupted, stages5–13 NOT_RUN. No validation was bypassed. A small upstream CatalogLoadOptions resolver passthrough plus Spur embedded-schema wiring is proposed in P2-compiled-schema-blocker.md; scope/dependency approval is pending. No ts-libs write, package upgrade, publish or commit occurred.

Ignored fix-pass evidence: .spur/run/P2-compiled-schema-blocker.md:1-47; .spur/run/P2-status-proof.ts:1-26; .spur/run/P2-verify-status.log:1-13; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verdict.json:1-78; .spur/run/1560-verdict.json:1-73; .spur/run/1561-verdict.json:1-68.

**Forced inline verification, P2**

Current focused proofs: app decision suite 115 pass; CLI decision/evaluation suites 47 pass; workspace typechecks and focused Biome passed. Nine source/dist/type hashes match patched ts-ai-decision 0.9.1 and repaired upstream. Bundle/compiled offline fallback proofs pass. A tracked Bun patch carries the additive SDK schema resolver; frozen offline installation passes. No model installation or live-superiority claim.

1559 adds all-eight lazy success/construction-failure boundary proofs and actual low-confidence chain-stop coverage; no vendor/hardware capability is inferred. 1561 fixes exported backend availability, unknown-label denominators, attempts, installed-version provenance, shadow latency/model attribution and primary-only percentile populations. It adds same-available-case baseline scores and real wire shadow disagreement/failure invariance. Existing fallback baselines and authored labels remain intact; unknowns stay unknown.

Fix-pass artifacts (gitignored, retained): .spur/run/P2-verify-provenance.json:1-89; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/report.md:1-18; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verify-answer.txt:1-28; .spur/run/1560-verify-answer.txt:1-27; .spur/run/1561-verify-answer.txt:1-27. Per-task verdict JSON and record results are retained beside these answer files. Final feature gate is evaluated once after the batch; focused PASS does not assert feature shippability.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/decision/decision-service.ts:625`, `:645`; capability/default/switch projection, prerequisites/advisories and human/JSON status tests at `apps/cli/tests/commands/decision.test.ts:792` pass. No credential values added. |
| R2 | MET | `packages/app/src/decision/decision-service.ts:633`; `packages/app/src/decision/decision-status-readiness.ts:136`; separate catalog/configuration/liveness/outcome quality and advisory-only stale keys/switches verified in 47 passing CLI tests. |
| R3 | MET | `apps/cli/tests/commands/decision.test.ts:866` proves zero ordinary backend calls; installed registry configured() is static env/options-only. Bounded probes, no ledger writes, invalid-catalog/envelope contracts pass. Compiled human/JSON status with shipped catalogs passes (`.spur/run/P2-verify-status.log`); source/bundle/compiled invalid-schema rejection passes (`P2-verify-provenance.json`). |
| R4 | MET | `packages/app/src/decision/decision-status-readiness.ts:197`, `:213`; `apps/cli/tests/commands/decision.test.ts:897`, `:927` verify retained-ledger windows, acceptance versus accuracy/fallback accuracy and unknown labels/maps. --since remains reliability-only. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/src/decision/decision-service.ts:625`, `:645`; capability/default/switch projection, prerequisites/advisories and human/JSON status tests at `apps/cli/tests/commands/decision.test.ts:792` pass. No credential values added. `packages/app/src/decision/decision-service.ts:633`; `packages/app/src/decision/decision-status-readiness.ts:136`; separate catalog/configuration/liveness/outcome quality and advisory-only stale keys/switches verified in 47 passing CLI tests. `apps/cli/tests/commands/decision.test.ts:866` proves zero ordinary backend calls; installed registry configured() is static env/options-only. Bounded probes, no ledger writes, invalid-catalog/envelope contracts pass. Compiled human/JSON status with shipped catalogs passes (`.spur/run/P2-verify-status.log`); source/bundle/compiled invalid-schema rejection passes (`P2-verify-provenance.json`). `packages/app/src/decision/decision-status-readiness.ts:197`, `:213`; `apps/cli/tests/commands/decision.test.ts:897`, `:927` verify retained-ledger windows, acceptance versus accuracy/fallback accuracy and unknown labels/maps. --since remains reliability-only. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Final P2 certification (2026-12-09): PASS. Native feature run `run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed` completed all 13 stages on the final source tree: lint/pre-rules, 14,235 repository tests with coverage (zero failures), post-rules, dependency/script/reference/workflow/budget/importer contracts, 64 repository-wide tests, and 181 heavy tests (zero failures; one existing conditional skip). Receipt: `.spur/memory/evidence/P2-feature-verification.json`; full log: `.spur/run/run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed-feature-verification.log`. Final Cloudflare check PASS: `.spur/run/P2-verify-cf.log`. Build, bundle and compiled shipped-catalog proofs PASS. Strict task completion, strict feature completion and deterministic batch aggregate PASS: `.spur/run/P2-verify-batch.md`, `.spur/run/P2-verify-shippable.json`, `.spur/run/P2-verify-aggregate.json`. Tasks1559–1561 were already done, so --next is a no-op. Changes remain uncommitted. Live vendor/model quality remains unmeasured; SDK repairs are consumed through reproducible tracked Bun patches pending an upstream release.

### Review

Verdict: PASS (cert: `.spur/run/dev-runall-1560-6be3-review-cert.md`).

R1–R4 MET, AC1 MET. No open findings.

Handoff note for 1561: quality is reported per (decision × maker) pair and no maker-level average is
computed, so adoption evidence must aggregate pairs explicitly rather than read a maker total.

### References

- Feature P2; prerequisite 1559; dependent 1561. Owner docs/design/decision-observability-and-adoption.md §7.1.
- Verified apps/cli/src/commands/decision.ts:375, :415, :424, :479; packages/app/src/decision/decision-status-readiness.ts:148; packages/app/src/decision/decision-reliability.ts:14; packages/config/src/index.ts:915.
- Upstream installed registry.ts:293 exposes static-only configured(). Exact prerequisite guidance follows its builtinSpecs; never inspect secret values in output.
- Concurrent unrelated server/config-project edits and run-1558 worktree preserved; implement after 1559 in a clean lane.

### History

- 2026-12-09T07:00:21.701Z todo → wip (system)
- 2026-12-09T07:01:36.417Z wip → testing (system)
- 2026-12-09T07:01:40.494Z testing → done (system)
- 2026-12-20T01:03:58.056Z feature_id P2 → D9612 (system)

