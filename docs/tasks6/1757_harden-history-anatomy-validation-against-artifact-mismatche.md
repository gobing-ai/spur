---
schema_version: 1
name: Harden history-anatomy validation against artifact mismatches
status: done
template: feature-impl
created_at: 2026-12-31T05:03:46.144Z
updated_at: "2026-12-31T05:55:21.890Z"
feature_id: I82

done_forced: "false"
done_reason: unforced close
---

## 1757. Harden history-anatomy validation against artifact mismatches

### Background

Captured from the creation title: "Harden history-anatomy validation against artifact mismatches".

### Requirements

- [x] R1. Report validation rejects cache-gap arithmetic that does not match the cited artifact
- [x] R2. Report validation preserves exact tool identifiers from the artifact
- [x] R3. Existing valid reports continue to pass the structure and validation gates

### Acceptance Criteria

- [x] AC1 — Validation feedback loop is reconciled

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing history-anatomy structure gate as the single validation boundary. Pass parsed current and baseline artifacts into the gate, and add two bounded checks. Named field range claims must match an artifact's min/max. Backticked tool names that normalize to an artifact tool name must use the exact spelling. Keep the legacy placeholder check and all existing arithmetic checks unchanged apart from allowing the lowercase `todo` tool name as evidence.

The CLI resolves run-scoped artifacts from explicit flags or cited report paths. Missing artifacts keep legacy validation behavior, so old callers remain compatible.

### Plan

- [x] Add deterministic checks or contract rules for artifact operand ownership and exact identifiers
- [x] Add focused regression fixtures for the Dec 28 failures
- [x] Run the history-anatomy contract and CLI tests

### Solution

| File | What / Why |
| --- | --- |
| `packages/app/src/services/history-anatomy.ts:522` | `FIELD_RANGE_CLAIM` + `indexArtifacts`/`auditArtifactClaims`: named-field range claims must match artifact min/max and quoted tool identifiers must be verbatim; wired into `checkReportStructure` at `:943`. |
| `packages/app/src/services/history-anatomy.ts:853` | Placeholder check is uppercase-only so the artifact's lowercase `todo` tool name is valid evidence instead of forcing the `to-do` misspelling. |
| `packages/app/src/services/history-anatomy-cli.ts:50` | `citedArtifactPaths` resolves the report's own cited current/baseline artifacts; `:123` check op adds `--artifact`/`--baseline` flags and passes parsed artifacts to the gate. |
| `apps/cli/src/commands/history/anatomy.ts:20` | Hidden verb synopsis documents the artifact flags; reference inventory regenerated. |
| `config/workflows/history-anatomy.yaml:290` | Structure gate passes the run's current and baseline artifact paths to `anatomy-check`. |
| `packages/app/tests/fixtures/history-anatomy/2026-12-28-artifact.json:1` | Focused regression fixture for the Dec 28 cache-gap range and tool-name failures. |
| `packages/app/tests/services/history-anatomy.test.ts:1636` | Unit regressions: mismatch rejection, corrected range pass, exact `todo` accept, `to-do` reject, legacy no-artifact compatibility. |
| `packages/app/tests/services/history-anatomy-cli.test.ts:1120` | CLI regressions for explicit `--artifact` and auto-resolved cited artifact paths. |
| `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:383` | Updated the pinned anatomy-check argv for the artifact flags. |
| `plugins/sp/skills/history-anatomy/references/report-contract.md:124` | Documents the deterministic artifact-fidelity rules and placeholder/tool-name distinction. |
| `plugins/sp/skills/history-anatomy/references/operations.md:146` | Validate rubric owns the same artifact-fidelity failures by name. |
| `docs/design/history-anatomy.md:167` | Design satellite records the artifact-fidelity gate and its failure codes. |
| `plugins/sp/skills/spur-cli/references/history.md:24` | Generated verb inventory reflects the new anatomy-check flags. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/history-anatomy.ts:522-600` compares named range claims with artifact min/max. The focused fixture and `history-anatomy-cli.test.ts` reject the Dec 28 `885591` lower bound against `31454`. |
| R2 | MET | `packages/app/src/services/history-anatomy.ts:590-620` rejects normalized but non-verbatim tool names. The regression rejects `to-do` when the artifact records `todo`. |
| R3 | MET | Missing-artifact callers retain legacy structure checks. The targeted app, CLI, plugin, and workflow tests all passed, and the corrected Dec 28 candidate passes the CLI gate. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/history-anatomy.test.ts` and `history-anatomy-cli.test.ts` cover the Dec 28 range mismatch, exact `todo` identifier, `to-do` rejection, and corrected-candidate pass. `bun run spur-check` light receipt `.spur/run/1757-check-receipt.json` is PASS. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: I82
- [Daily review reconciliation](../reports/2026-12-30-improvement-reconciliation.md)

### History

- 2026-12-31T05:15:23.066Z backlog → todo (system)
- 2026-12-31T05:15:31.059Z todo → wip (system)
- 2026-12-31T05:15:34.545Z wip → testing (system)
- 2026-12-31T05:16:08.360Z testing → done (system)
- 2026-12-31T05:55:08.602Z feature_id N → I82 (system)

