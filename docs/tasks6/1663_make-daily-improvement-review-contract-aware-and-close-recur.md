---
schema_version: 1
name: Make daily improvement review contract-aware and close recurring findings through task lineage
status: done
template: standard
created_at: 2026-12-21T19:43:14.447Z
updated_at: "2026-12-21T20:52:44.768Z"
priority: P2
tags:
  - improvement-review
  - history
  - harness
estimate_hours: 8

ac_altitude: task-local
feature_id: I628
done_forced: "false"
done_reason: unforced close
---

## 1663. Make daily improvement review contract-aware and close recurring findings through task lineage

### Background

Daily improvement review 2026-12-21 05:00 America/Los_Angeles; analysis window 2026-12-20 local day. Report docs/report/2026-12-20-history-anatomy.md; forensic artifact .spur/run/2ae01afa-6897-413e-845f-1a35532b3ac7-history-anatomy-current.json; review ir-d02fcae29e8856123a9f5cbf7, workflow run 6b912ec5-d123-46dd-bf2b-9a00791cb606. Baseline has three sources versus five, so daily comparisons are not comparable.

coverage:history-daily:bucket-boundary-split → packages/domain/src/analytics/forensic-query.ts (#/daily, #/selector): 19209 and 17041 records in UTC Dec 20/21 buckets sum to 36250. docs/design/history-cli-contracts.md:243 explicitly keeps UTC bucket labels while selection uses local-day instant bounds. Reject original timezone-offset query change; teach report to explain UTC display and use local-day totals. Cache remediation targets nonexistent packages/app/src/services/agent-runner.ts. At initial filing, three reviews were paused at host planning: Dec 19 ba7b8116-26e8-4dfa-a1fb-60513b5cbc7c / ir-a15e3f4b1f642dccc278f2252; Dec 20 30036f48-7680-47bf-ba01-1a700358ffa8 / ir-64074181e84ce810ad590b18d; Dec 21 6b912ec5-d123-46dd-bf2b-9a00791cb606 / ir-d02fcae29e8856123a9f5cbf7. Time decomposition recurs in all three proposal receipts; Dec 20 also flags duplicate top-step rows; task 1662 owns this diagnostic and sole matching prior-review marker. Previous tasks 1620, 1621, 1622 and 1623 implemented daily validation/SIM/curation/handoff foundations. Positive evidence: 178 files parsed with no reported errors, two successful pi coder pairings at $0.386498 combined, high pi cache reuse; preserve these as regression context.

**Refine corrections (2026-12-21)**

- Dec 21 review is now sealed and paused at approval, not planning (work-item.json state=approval; review receipt pending/proposed). Dec 19 and 20 remain paused at planning. Tasks 1659-1663 already contain unique current findingKey+targetPath markers; native fileTask matches these across all configured folders (improvement-review.ts:680-699). Do not create duplicate tasks. Existing scope approval is filing, not per-fingerprint approval to execute original hypotheses; separate host workflow decisions remain pending.
- UTC bucket contract at docs/design/history-cli-contracts.md:243 is intentional; raw coverage vs folded counts now proven in 1660 (13 agy watermark +114 Claude dedup). `fmtToolDur` already renders all-unmeasured n/a; 1661 owns additive source model composition and telemetry, 1662 owns previous duplicate top-step investigation. Remove duplicate substantive analytics investigation from this task while preserving markers for review linkage.
- History-anatomy report contract and operations are under plugins/sp/skills/history-anatomy/references/{report-contract,operations}.md; existing native history-anatomy.ts:673-692 guards only valid empty sidecar contradictions. Existing review target hash accepts missing (improvement-review.ts:36) and native direct plan validates target; this is intentional for future task owners. Missing target must trigger explicit reconciliation for proposed repository edits, not global refusal of task intake/new-file findings. Preserve SIM suppression/override and current task link behavior. Native approval and stale-target tests already exist (apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:306,325,379). Prior reviewed tasks 1620-1623 are completed; extend, not duplicate, their contracts.

### Requirements

- [x] R1. Teach report enrichment/validation to use the owning history contract for UTC daily buckets, raw vs folded accounting, missing telemetry, causal hypotheses and prior model/identity uncertainty. Keep report-only advisories, positive patterns and comparability honest.
- [x] R2. Check proposed existing-target paths and evidence reference shape at report/triage boundary; record actionable reconciliation when a path is missing or evidence cannot support the hypothesis. Preserve valid new-file task-route proposals and existing direct-plan validation, SIM suppression and empty-sidecar guard.
- [x] R3. Reconcile all three exact review IDs against tasks 1659-1663 by stable finding+target markers; recommend explicit task-route decisions, reject UTC grouping remedy, defer or separately reconcile stale/nonexistent targets, and route prior duplicate-top-step marker to 1662. Use native approvals and link receipts only with explicit per-fingerprint operator decisions; preserve pending state when unavailable.
- [x] R4. Extend existing bounded host E2E to exercise changed report contract, reconciliation and idempotent task linkage with explicit approval and SIM outcome, preserving freshness and retained evidence; report actual run/receipt states and unsupported cases.

### Acceptance Criteria

- [x] AC1 — Given a valid local-day artifact with two UTC buckets, explained raw/folded counts and unsupported timing, when report enrichment and validation use the revised contract, then correct UTC behavior is documented, unsupported causality is qualified, and positive/advisory evidence remains visible. (req: R1)
- [x] AC2 — Given a missing existing repository target, a legitimate proposed new file and a valid target, when triage/validation runs, then missing target is explicitly reconciled, new-file task route is preserved, and existing direct plan safety/sidecar empty checks still pass. (req: R2)
- [x] AC3 — Given the three exact run/receipt IDs, when owner mapping is prepared, then each proposal is linked to a specific task or explicit rejected/deferred/unresolved disposition recommendation; prior duplicate ranking marker maps to 1662; live decisions without approval remain pending and no duplicate tasks are created. (req: R3)
- [x] AC4 — Given isolated fixture approvals, when the existing improvement-review CLI E2E executes prepare/plan/approve/file-task/retry, then existing matching tasks are linked once, stale targets and unapproved effects remain blocked, and SIM outcomes are recorded natively. (req: R4)
- [x] AC5 — Daily review reconciles contract-aware findings with existing task lineage (req: R1, R2, R3, R4)

Feature acceptance trace: I628 R11 — Daily review reconciles contract-aware findings with existing task lineage. AC5 rolls up the four task-local regression criteria above and passes only with their recorded evidence; it introduces no additional implementation scope. The detailed task criteria intentionally sit at task-local altitude.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T19:51:42.432Z

- Closed: Use the stated bounded design and existing interfaces. Review linkage uses native receipts and explicit fingerprint decisions; actual operator approval remains separate. No automatic feature link.

### Design

**Interpretation.** Update owning capability under plugins/sp/skills/history-anatomy/references/{report-contract,operations}.md via Superskill capability lifecycle (read current install/source owner; no generated adapter edits). Document UTC `daily` labels versus local selector totals, raw import coverage versus watermark/dedup analytics (1660), unmeasured timing/model composition and step denominators (1661), Q13 candidates/aliases/poll repeats (1662). Maintain artifact-only evidence, distinct observations vs inference, positive baselines, known coverage mismatch and no made-up deltas. Reuse existing validation functions/checkReportStructure in history-anatomy.ts and history-anatomy-cli.ts; use deterministic validation only for provable contradictions. No general semantic guessing or blanket rejection of missing target: require explicit existing-vs-new target intent in review triage guidance, verify existing path against repository and confine evidence paths, mark unresolved target as task/reconciliation; do not invent an API or reject legitimate proposals for new files. Existing sidecar shape and empty guard remain authoritative. Test via packages/app/tests/services/{history-anatomy,history-anatomy-cli}.test.ts and plugins/sp/tests/improvement-review-contract.test.ts. No new workflow or public noun.

**Review linkage.** Receipt ir-d02fcae29e8856123a9f5cbf7 is paused at approval. All 10 markers have unique owners: 1659 (three decision signals), 1660 (time, null digest, count discrepancy), 1661 (duration, unknown model), 1662 (cache), 1663 (UTC report interpretation). Previous Dec 19/20 reports share findings; 1662 now owns duplicate-rows diagnostic. Inspect exact work-item/review fingerprints; prepare recommendation for each action. For original UTC analytics remedy reject, preserve report-contract remediation in 1663. For task routes whose original hypothesis is overbroad, show corrected owner and scope and obtain explicit operator action decision; missing target original cache action needs reconciliation/defer rather than claiming implemented change. Native fileTask links active task if content includes findingKey+targetPath, so keep those stable markers even when corrected target differs. Never invent approval, mutate receipt JSON directly, relaunch paused review, replay uncertain effects, or create duplicate corpus tasks. Report absent operator decisions as pending and test linkage/SIM in a temporary project with fixture approvals. 1659/1660/1661/1662 implementation completion is not prerequisite for spec refinement or review linking; future applied outcomes must await verified task evidence. The live three run reconciliation is operator-gated; no new RSI or unattended activation. Workflow/capability policy edits need existing authorization.

### Plan

1. [x] [R1,R2] Read owning history-anatomy contract/validation/ownership and updated report-contract/operations guidance for UTC buckets, accounting, telemetry/denominators, hypotheses and explicit target intent/evidence confinement; added deterministic target reconciliation at check boundary and additive improvement-review action reconciliation without rejecting new-file proposals.
2. [x] [R1,R2] Added app/plugin/CLI fixtures for UTC/accounting guidance, missing existing target, valid new file, existing target, unconfined evidence; capability validation and focused app/plugin tests pass; empty-sidecar and direct-plan guards preserved.
3. [x] [R3] Inventoried three exact paused review receipts/fingerprints and mapped every marker to 1659–1663 in `.spur/run/1663-review-reconciliation.json`; prior duplicate-rows marker mapped to 1662; UTC remedy rejected; missing agent-runner target reconciled/deferred; no live approvals/duplicate tasks/receipt mutations.
4. [x] [R4] Extended bounded host improvement-review E2E for missing-target reconciliation + new-file task route + approval/retry idempotence; verified existing matching-task link/stale/SIM suites, retained run receipt, ran focused suites and `spur task gate 1663 light` PASS.

### Solution

| File | What / Why |
| --- | --- |
| `plugins/sp/skills/history-anatomy/references/report-contract.md:142` | Owning contract interpretation for task 1663: UTC daily buckets vs local-day selection, raw import vs watermark/dedup accounting via `messageAccounting`, missing telemetry/denominators (1661), prior model/identity uncertainty and report-only hypotheses (1662); keyed remediation options add explicit `**target intent:** existing|new` and confined evidence references (no blanket new-file rejection). |
| `plugins/sp/skills/history-anatomy/references/operations.md:43` | Enrich/validate rubric applies the revised contract and target-intent/evidence-shape reconciliation while preserving empty-sidecar/direct-plan authority and pending approvals. |
| `packages/app/src/services/history-anatomy.ts:590` | `ReportStructureOptions.repoRoot` + deterministic `auditRemediationTargets` (1663 R2): invalid/unconfined target shape, explicit existing target missing → `remediation-target-missing-reconciliation`, unannotated missing target → `remediation-target-intent-missing`; valid `new` proposals stay valid. |
| `packages/app/src/services/history-anatomy-cli.ts:121` | `anatomy-check` passes its project cwd as `repoRoot` so target reconciliation runs at the report boundary. |
| `packages/app/src/services/improvement-review.ts:100` | Additive optional action `reconciliation` text and prepare-time detection for missing existing target, missing evidence file, or evidence path escaping the repository; new-file task routes remain `proposed`/task and existing direct-plan validation, SIM suppression and stale/approval guards are unchanged. |
| `packages/app/tests/services/history-anatomy.test.ts:1571` | AC2 deterministic target-intent tests: existing missing reconciles, new-file valid, valid existing passes, unannotated missing requires intent, invalid/unconfined fails. |
| `packages/app/tests/services/history-anatomy-cli.test.ts:102` | AC2 CLI-seam test: check cwd as repoRoot fails missing existing AGENTS.md then passes once created. |
| `packages/app/tests/services/improvement-review.test.ts:76` | AC2 triage receipt test: missing target/evidence/outside-evidence record actionable reconciliation, new-file task route preserved, valid existing action clean. |
| `packages/app/tests/services/improvement-review.test.ts:76` | Same test cross-checks existing direct-plan/SIM/sidecar behavior stays governed by existing suites. |
| `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:223` | AC4 bounded host E2E extension: missing existing target action is reconciled, host plan/approval creates one nonempty task, retry/relink is idempotent, receipts retained in `.spur/run/improvement-review-cli-e2e-receipt.json`. |
| `plugins/sp/tests/improvement-review-contract.test.ts:39` | Contract test pins the revised history-anatomy interpretation and target reconciliation guidance. |

R3 live reconciliation remains read-only/pending: exact review IDs `ir-d02fcae29e8856123a9f5cbf7` (run `6b912ec5-d123-46dd-bf2b-9a00791cb606`, work-item approval), `ir-a15e3f4b1f642dccc278f2252` (run `ba7b8116-26e8-4dfa-a1fb-60513b5cbc7c`, planning), `ir-64074181e84ce810ad590b18d` (run `30036f48-7680-47bf-ba01-1a700358ffa8`, planning) are mapped marker-by-marker to tasks 1659–1663 in `.spur/run/1663-review-reconciliation.json`; no live receipt mutated, no paused review relaunched, no duplicate task created, explicit per-fingerprint approvals remain pending.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/improvement-review-contract.test.ts tests/skill-structure.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/decision-evaluation.e2e.test.ts tests/workflow/improvement-review-cli-e2e.heavy.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |
| R4 | MET | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/decision-evaluation.e2e.test.ts tests/workflow/improvement-review-cli-e2e.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/improvement-review-contract.test.ts tests/skill-structure.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/decision-evaluation.e2e.test.ts tests/workflow/improvement-review-cli-e2e.heavy.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS) |
| AC4 | MET | command | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/decision-evaluation.e2e.test.ts tests/workflow/improvement-review-cli-e2e.heavy.test.ts (PASS) |
| AC5 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/history-anatomy-cli.test.ts tests/services/history-anatomy-final-provenance.test.ts tests/services/history-anatomy.test.ts tests/services/history-service.test.ts tests/services/improvement-review-contract-handoff.test.ts tests/services/improvement-review-effects.heavy.test.ts tests/services/improvement-review-effects.test.ts tests/services/improvement-review.test.ts tests/workflow/idea-pipeline-routing.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/decision-evaluation.e2e.test.ts tests/workflow/improvement-review-cli-e2e.heavy.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/improvement-review-contract.test.ts tests/skill-structure.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | packages/app/src/services/improvement-review.ts:814 | Live per-fingerprint approvals for the three paused review receipts remain pending operator decisions. | Surface the reconciliation recommendations separately and obtain explicit per-fingerprint approvals before any receipt action becomes applied; never auto-approve or create duplicate tasks. |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-21T20:52:11.642Z todo → wip (system)
- 2026-12-21T20:52:43.869Z wip → testing (system)
- 2026-12-21T20:52:44.764Z testing → done (system)

