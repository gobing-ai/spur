---
schema_version: 1
name: Fix confirmed plugin command and skill contract defects
status: testing
template: standard
created_at: 2026-12-22T08:10:59.103Z
updated_at: "2026-12-22T08:48:07.041Z"
feature_id: I34

---

## 1671. Fix confirmed plugin command and skill contract defects

### Background

Captured from the creation title: "Fix confirmed plugin command and skill contract defects".

### Requirements

- [ ] R1. Prevent credential disclosure by aborting the Gitmsg capture before emitting a diff when its scanner finds a secret (`plugins/sp/skills/spur-dev/references/dev-operations.md`, `plugins/sp/tests/gitmsg-secret-capture.test.ts`).
- [ ] R2. Use the installed CLI outside the Spur checkout and one live --session selector per analysis, pin the report artifact (`plugins/sp/skills/issue-finding/SKILL.md`, `plugins/sp/skills/issue-finding/references/session-formats.md`, `plugins/sp/tests/issue-finding-fallback.test.ts`).
- [ ] R3. Skip document customization for minimal initialization; customize from scaffold results and actual project manifests (`plugins/sp/commands/spur-init.md`, `plugins/sp/skills/doc-evolve/SKILL.md`).
- [ ] R4. Resolve next-feature sibling resources relative to the skill location (`plugins/sp/skills/next-feature/SKILL.md` and references).
- [ ] R5. Align PR review executor selection with the shared flag glossary (`plugins/sp/commands/dev-pr-review.md`).
- [ ] R6. Resolve quality gates through configured project SDLC actions, preserve unbound reporting and optional standalone testing (`plugins/sp/skills/spur-check/SKILL.md`, `plugins/sp/skills/code-testing/SKILL.md`, `plugins/sp/commands/dev-unit.md`, `plugins/sp/tests/runtime-requires.test.ts`, `plugins/sp/tests/skill-structure.test.ts`, `plugins/sp/README.md`).

### Acceptance Criteria

- [ ] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3, R4, R5, R6)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse existing Git and shell capture, history analyze/report operands and action resolver. Stop before emitting sensitive diff content and report redacted locations only. Preserve standalone skills' project-native test fallback if Spur is not initialized. Resolve installed references relative to their owning skill directory. No public CLI or schema changes. Verify the actual documented Git shell block in a temporary repository with synthetic credentials, and bind history recipes to the live Commander help.

### Plan

- [x] Reproduce Gitmsg secret leakage and unsupported history flags with focused tests.
- [x] Correct capture and history invocation, minimal init, reference resolution, executor semantics, and portability instructions.
- [x] Run focused plugin tests and command validation; record actual results.

### Solution

| File | Change |
| --- | --- |
| `plugins/sp/skills/spur-dev/references/dev-operations.md` | Capture the Git diff once, scan the captured bytes before emission, stop on suspected credentials, redact paths and clean up the private snapshot. |
| `plugins/sp/skills/issue-finding/SKILL.md`, `references/session-formats.md` | Installed CLI fallback for downstream projects, source-local resolution for Spur, single supported session selector and explicit report artifact. |
| `plugins/sp/commands/spur-init.md`, `plugins/sp/skills/doc-evolve/SKILL.md` | Skip minimal customization and detect actual project manifests/scaffold. |
| `plugins/sp/skills/next-feature/SKILL.md` and references | Resolve sibling resources relative to the installed skill. |
| `plugins/sp/commands/dev-pr-review.md` | Align inline executor semantics with the shared glossary. |
| `plugins/sp/skills/spur-check/SKILL.md`, `plugins/sp/skills/code-testing/SKILL.md`, `plugins/sp/commands/dev-unit.md` | Project-configured SDLC actions, explicit unbound behavior, updated CLI requirement metadata. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts`, `plugins/sp/tests/issue-finding-fallback.test.ts`, `plugins/sp/tests/runtime-requires.test.ts`, `plugins/sp/README.md` | Regression checks and synchronized dependency inventory. |

### Testing

**Pipeline verify results**

- Verdict: FAIL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/skills/spur-dev/references/dev-operations.md:710 |
| R2 | MET | plugins/sp/skills/issue-finding/SKILL.md:148 |
| R3 | MET | plugins/sp/commands/spur-init.md:23 |
| R4 | MET | plugins/sp/skills/next-feature/SKILL.md:72 |
| R5 | MET | plugins/sp/commands/dev-pr-review.md:25 |
| R6 | MET | plugins/sp/skills/spur-check/SKILL.md:37 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | PARTIAL | command |  |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

**Additional observed checks**

- Plugin workspace: 1328 passed, 0 failed; 40 thin-wrapper checks, scoped Biome and plugin TSC passed.
- Both full verification attempts, `a10a91ad-528b-4eda-b9cc-15400c73afe7` and `bbd8eccd-a6cb-434e-a4f9-639fd1d9c370`, reached repository coverage failure at unchanged `packages/app/src/settings/noun-status.ts:283`: 89.93% functions versus 90% threshold. First run had 15396 passing tests and zero assertion failures. The independent 1678 branch later passed its full gate without a change in that settings file; the original result is intermittent. Current task receipt FAIL, task stays testing; no bypass.

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: FAIL)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P1 | typed-review-rejected | — | 2 typed review submission defect(s): gate-missing; gate-not-full-tier:unknown |
| P1 | standalone-full-gate | — | Current full gate receipt rejected: failed |
| P1 | standalone-gate-run | — | Standalone workflow gate did not pass |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:11:55.402Z backlog → todo (system)
- 2026-12-22T08:11:55.755Z todo → wip (system)
- 2026-12-22T08:14:45.770Z wip → testing (system)

