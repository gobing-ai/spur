---
schema_version: 1
name: Integrate dev-verify command and skills with verification workflow
status: done
template: feature-impl
created_at: 2026-12-20T08:26:39.257Z
updated_at: "2026-12-20T23:29:09.226Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 4

dependencies: ["1635"]
done_forced: "false"
done_reason: unforced close
---

## 1636. Integrate dev-verify command and skills with verification workflow

### Background

Feature D67 R2; depends on 1635 defined workflow graph/vars and 1633 compatibility matrix. Current command wrapper delegates single to code-verification and batch to spur-dev (plugins/sp/commands/dev-verify.md:48-59); batch rolls up via existing hidden task verifyall-aggregate (plugins/sp/skills/spur-dev/references/dev-operations.md:143-152; apps/cli/src/commands/task/verifyall-aggregate.ts:9). Host default and eligible subagent semantics are documented in cross-cutting.md:151-174; supplied --agent inline explicitly uses host surface, not a forced subprocess. Source bundle and installed plugin materialization are separate.

**Refine corrections (2026-12-20)**
- Vague batch integration → freeze shared selector semantics, NOT-STARTED rollup and once-per-feature readiness coordinator; preserve mixed feature N/A and strict skip alias behavior.
- Command's existing metadata is least-privilege and direct repair belongs to backing skill → preserve wrapper allowed-tools and existing review-mode callers, no broad permission changes or recursive agent dispatch.
- Generic 'installed adapter verification' → source validation and temporary Codex adapter installation with actual execution smoke; no global overwrite or host config changes.

### Requirements

- [x] R1. Route single task verify and each frozen batch WBS through verify-pipeline.yaml, preserve all command flags, selector precedence, force/terminal/not-started rules, scope, JSON/batch output, worktree and next routing contract. Maintain existing note/error behavior where applicable.
- [x] R2. Default/inline uses existing host work-item run/continue; auto or named uses existing subprocess executor resolution, with no silent fallback or recursive dispatch. Keep code-verification review mode and task-pipeline reviewer path independent; preserve least-privilege wrapper.
- [x] R3. Batch coordinator owns once-after-all feature shippability and deterministic existing verifyall-aggregate contract, including NOT-STARTED excluded, all-NOT-STARTED UNKNOWN, mixed context N/A and shippable FAIL at least PARTIAL. Prove bundle, installed adapter and existing command contract with actual execution paths.

### Acceptance Criteria

- [x] AC1 — Command modes preserve existing verification behavior (req: R1, R2, R3)

Verification: AC1/R1-R3 requires source CLI and temporary installed adapter parity matrix, real host/subprocess paths, deterministic batch rollup results and command/bundle validation.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T08:33:55.250Z

- Global skill refresh? Outside this task; temporary installed adapter proves packaging, release/install is separate authorized work.
- Does inline require process dispatch? No, use the current host executor and documented eligibility; explicit auto/named dispatch uses current subprocess route.

### Design

- **Targets:** plugins/sp/commands/dev-verify.md, plugins/sp/skills/code-verification/SKILL.md and references/verify-remediation.md, plugins/sp/skills/spur-dev/references/{dev-operations,flag-glossary,cross-cutting}.md where contract changes; existing batch helpers and next-router only if needed. Use existing host run/continue receipt pattern from dev-idea/dev-run; existing workflow executor path for explicit subprocess. Pass 1635 vars with shared canonical selector and trusted command resolution, preserve scoped task/diff handling, status preflight, --auto, --force, --next, --fix, --focus, --bdd, --all, --tasks, --feature, --json, --worktree, both skip spellings. Wrapper tool grants remain Bash/Read/Skill; do not write generated adapters by hand.
- **Batch:** freeze selection and dependencies, existing worktree handling. Per-WBS graph uses shipMode=batch-deferred; preserve final row grammar PASS/PARTIAL/FAIL/NOT-STARTED/UNKNOWN and use `spur task verifyall-aggregate --from-file ... --json`. Only explicit or one shared nonempty feature context enables once-after-all strict shippability under fix all and no skip, with scoped repair and re-certification for affected tasks; no model-only rollup. Reuse 1635 shared feature-check operation/contract rather than reimplementing guard logic. Parent pipeline review path stays semantic + current certifier, not recursive workflow.
- **Evidence:** scripts/commands/command-contract.test.ts and executor-selection-contract.test.ts; plugins/sp/tests/{skill-structure,command-flag-parity,run-record-catalog,bootstrap-budget}.test.ts; apps/cli/tests/commands/task/verifyall-aggregate.test.ts; end-to-end source CLI + installed Codex host adapter and explicit subprocess fixture. Validate command metadata, workflow catalog/bundle and plugin smoke. Follow existing build:bundle and superskill install temporary --no-global; no global plugin install/release.
- **Handoff:** 1637 receives source/bundle identities and compatibility result matrix, checks measured candidate on same legacy fixtures. No new public verb/flag.

### Plan

1. Freeze 1633 flag/selector/output matrix and write parity/recursion failure fixtures before changing the wrapper (R1-R2).
2. Route workflow execution via existing host/subprocess run/continue and batch path; keep review mode and pipeline surface compatible (R1-R3).
3. Test full command mode matrix including aliases, all/selected/mixed feature and NOT-STARTED, worktree and terminal force; ensure next and feature guard ordering (R1-R3).
4. Validate command and workflow bundle, install in temporary Codex target via existing tool and exercise actual adapter; publish evidence and artifact digests for 1637.

### Solution

**Decision:** integrate the standalone verification surface with the shipped `verify-pipeline.yaml` graph by updating the command wrapper and the backing skill/reference contract — no new public flag or verb, no recursive dispatch, wrapper least-privilege (`Bash`/`Read`/`Skill`) unchanged.

**Change map**

| File | Change |
| --- | --- |
| `plugins/sp/commands/dev-verify.md:48` | Implementation contract: single answer and every frozen batch WBS drive `verify-pipeline.yaml` through `sp:spur-dev` (`verify` op) — host work-item `spur workflow run … executor=host` → `spur workflow continue --answer-text <receipt>` for omit/`--agent inline`, subprocess for `--agent auto`/named; flag→var map (`--fix`→`fixPolicy`, `--focus`, `--bdd`, `--force`, `--next`, `--auto`→`profile:"auto"`, `--skip-shippable`/`--skip-shipable`→`skipShippable`); batch legs run `shipMode:"batch-deferred"` with one coordinator-owned strict feature check after all legs and the `spur task verifyall-aggregate --from-file … --json` rollup; review mode and the task-pipeline reviewer path stay independent. Existing selectors, JSON, worktree, force/terminal and shippable strings preserved. |
| `plugins/sp/skills/code-verification/SKILL.md:76` | Mode: verify records the workflow-owned driver (graph owns preflight, full-tier gate, evidence manifest, deterministic certification, bounded repair, truthful record, strict ship) and that the skill supplies the semantic-review and repair work items; Step 10 notes the graph selects the `fixPolicy` route and caps. All step headings, evidence schema and Shippable contract preserved. |
| `plugins/sp/skills/code-verification/references/verify-remediation.md:73` | Policy routing table: `none` never repairs; `blockers-first` repairs red gate / FAIL certification / strict ship failure; `all` repairs every actionable FAIL/PARTIAL and ship failure; per-lane caps 2/2/2 incremented on actual repair entries, tree+evidence progress fingerprint stops identical no-progress repeats, standalone PASS requires a full-tier PASS receipt plus a PASS verdict. |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:138` | § 3 verify backing names the workflow driver and its vars; `:147` verifyall records the batch-deferred per-WBS legs and coordinator-owned once-after-all feature check + deterministic aggregate. |

**Evidence:** `scripts/commands/command-contract.test.ts` + `executor-selection-contract.test.ts` 79 pass; `plugins/sp/tests/{skill-structure,command-flag-parity,shipping-readiness-contract,run-record-catalog,bootstrap-budget}.test.ts` 236 pass; `apps/cli/tests/commands/task/verifyall-aggregate.test.ts` 10 pass; `bun run plugin-smoke` PASS (plugin standalone install clean); `superskill install sp --targets codex --no-global --dry-run` exit 0, no files written (installed-adapter materialization proof; no global install/release). Probe: not-applicable (no public CLI surface changed — command wrapper/skill prose + docs only). Pre-check: 49 rules pass; biome clean.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/commands/dev-verify.md:48 flag/selector mapping and batch-deferred routing; 240 plugin contract tests PASS; source workflow host d67-final/terminal actual PASS and red FAIL; 10 deterministic batch aggregation tests PASS. |
| R2 | MET | plugins/sp/skills/code-verification/SKILL.md:76 source contract; 3 host healthy and 3 subprocess healthy terminal PASS in paired-results.json; review and task-pipeline compatibility suites PASS; no recursive dispatch observed. |
| R3 | MET | superskill install sp --marketplace <repo> --targets codex --no-global actually installed into isolated fixture, generated adapter read and d67-adapter-1 terminal PASS; bun run plugin-smoke PASS, build:bundle PASS; verifyall-aggregate 10 PASS; strict ship once at batch feature scope. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | 240 plugin contract tests PASS; 10 batch aggregate tests PASS; actual installed Codex host adapter d67-adapter-1 PASS, Pi subprocess d67-process-1/2/4 PASS; bun run validate-commands and plugin-smoke and build:bundle exit 0. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | secua-finding:1:P4 | — | No unresolved D67 implementation findings. Feature receipt refresh is pending on the concurrent merged tree. |

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)
- 2026-12-20T19:45:53.064Z todo → wip (system)
- 2026-12-20T19:46:27.881Z wip → testing (system)
- 2026-12-20T19:46:29.047Z testing → done (system)

