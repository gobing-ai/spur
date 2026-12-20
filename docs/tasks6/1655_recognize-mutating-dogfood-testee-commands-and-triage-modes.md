---
schema_version: 1
name: Recognize mutating dogfood testee commands and triage modes
status: done
template: feature-impl
created_at: 2026-12-20T18:18:14.664Z
updated_at: "2026-12-20T18:26:53.095Z"
feature_id: H41

priority: P1
estimate_hours: 1
done_forced: "false"
done_reason: unforced close
---

## 1655. Recognize mutating dogfood testee commands and triage modes

### Background

Feature H41. Read-only audit reproduced dogfood admission incorrectly allowing review-session --fix auto/--triage, review --triage, dev-fixall and dev-fixgha (including --no-push); these can mutate the tree independently of the driver. The operator requested immediate correction before workflow planning. Preserve earlier --fix all/blockers-first diagnostic and pipeline token policy.

### Requirements

- [x] R1. Require explicit retry policy for the known mutating standalone repair commands, review triage and session review auto/triage modes, including installed aliases. With acknowledgement permit and advise; distinguish driver observe-only from testee mutation.
- [x] R2. Preserve existing pipeline-driving and explicit --fix detection, report-only/near-match behavior, exit codes and existing refusal text. Align command, glossary and skill documentation with the classifier.

### Acceptance Criteria

- [x] AC1 — Known mutating review and repair testees require acknowledgement (req: R1, R2)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend the existing dogfood pure classifier without changing GateResult shape or pipeline token array. Preserve legacy mutating --fix refusal message; new explicit mutating testee cases use truthful separate diagnostic. Match command-specific review/repair tokens and installed aliases at word boundaries. Use the same classification for admission and implement-heavy advisory; skill consumes JSON result for workspace fingerprint guard. Scope is the reproduced mutation modes; H41 baseline task inventories remaining mutation surfaces before workflow migration.

### Plan

1. Reproduce actual CLI incorrect admission and add failing regression tests first.
2. Extend shared classifier and align CLI usage, command/skill and glossary contracts.
3. Run focused service/CLI checks, plugin validation and project gate; record final verification and review.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/dogfood/pipeline-detect.ts:44` | Added command-aware mutation classification for reviewed modes and truthful refusal message, reusing existing admission/advisory decision. |
| `packages/app/src/services/dogfood/gate-cli.ts:72` | Clarified CLI refusal usage. |
| `packages/app/tests/services/dogfood/pipeline-detect.test.ts:312` | Regression cases for mutating command forms, aliases, acknowledgement and report-only/near matches. |
| `plugins/sp/commands/dev-dogfood.md:19` | Corrected flag admission semantics. |
| `plugins/sp/skills/dogfood-testing/SKILL.md:56` | Aligned mutation warning, JSON gate classification and drift fingerprint. |
| `plugins/sp/skills/dogfood-testing/references/report-template.md:52` | Aligned fingerprint eligibility. |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:575` | Clarified explicit retry acknowledgement and observe-only boundary. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/tests/services/dogfood/pipeline-detect.test.ts:312 and .spur/run/1655-dogfood-admission-e2e.jsonl:1 prove mode admission, aliases, exit 2, acknowledgement exit 0 and advisory. |
| R2 | MET | packages/app/tests/services/dogfood/pipeline-detect.test.ts:330 and :356 preserve report-only/legacy classifier; .spur/run/1655-test-gate.log:1062 records 14834 pass, zero fail; plugin smoke and 40 command contract checks pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | .spur/run/1655-dogfood-admission-e2e.jsonl:1 (six mutating admission/acknowledgement pairs and four report-only/near matches); packages/app/tests/services/dogfood/pipeline-detect.test.ts:312. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: H41

### History

- 2026-12-20T18:18:43.798Z backlog → todo (system)
- 2026-12-20T18:18:44.402Z todo → wip (system)
- 2026-12-20T18:26:48.532Z wip → testing (system)
- 2026-12-20T18:26:52.918Z testing → done (system)

