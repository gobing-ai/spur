---
schema_version: 1
name: Integrate dev-verify command and skills with verification workflow
status: todo
template: feature-impl
created_at: 2026-12-20T08:26:39.257Z
updated_at: "2026-12-20T08:35:27.714Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 4

dependencies: ["1635"]
---

## 1636. Integrate dev-verify command and skills with verification workflow

### Background

Feature D67 R2; depends on 1635 defined workflow graph/vars and 1633 compatibility matrix. Current command wrapper delegates single to code-verification and batch to spur-dev (plugins/sp/commands/dev-verify.md:48-59); batch rolls up via existing hidden task verifyall-aggregate (plugins/sp/skills/spur-dev/references/dev-operations.md:143-152; apps/cli/src/commands/task/verifyall-aggregate.ts:9). Host default and eligible subagent semantics are documented in cross-cutting.md:151-174; supplied --agent inline explicitly uses host surface, not a forced subprocess. Source bundle and installed plugin materialization are separate.

**Refine corrections (2026-12-20)**
- Vague batch integration → freeze shared selector semantics, NOT-STARTED rollup and once-per-feature readiness coordinator; preserve mixed feature N/A and strict skip alias behavior.
- Command's existing metadata is least-privilege and direct repair belongs to backing skill → preserve wrapper allowed-tools and existing review-mode callers, no broad permission changes or recursive agent dispatch.
- Generic 'installed adapter verification' → source validation and temporary Codex adapter installation with actual execution smoke; no global overwrite or host config changes.

### Requirements

- [ ] R1. Route single task verify and each frozen batch WBS through verify-pipeline.yaml, preserve all command flags, selector precedence, force/terminal/not-started rules, scope, JSON/batch output, worktree and next routing contract. Maintain existing note/error behavior where applicable.
- [ ] R2. Default/inline uses existing host work-item run/continue; auto or named uses existing subprocess executor resolution, with no silent fallback or recursive dispatch. Keep code-verification review mode and task-pipeline reviewer path independent; preserve least-privilege wrapper.
- [ ] R3. Batch coordinator owns once-after-all feature shippability and deterministic existing verifyall-aggregate contract, including NOT-STARTED excluded, all-NOT-STARTED UNKNOWN, mixed context N/A and shippable FAIL at least PARTIAL. Prove bundle, installed adapter and existing command contract with actual execution paths.

### Acceptance Criteria

- [ ] AC1 — Command modes preserve existing verification behavior (req: R1, R2, R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)

