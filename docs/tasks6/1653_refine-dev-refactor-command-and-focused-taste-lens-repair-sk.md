---
schema_version: 1
name: Refine dev-refactor command and focused taste-lens/repair skills
status: todo
template: feature-impl
created_at: 2026-12-20T18:17:08.374Z
updated_at: "2026-12-20T19:21:55.692Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1652"]
---

## 1653. Refine dev-refactor command and focused taste-lens/repair skills

### Background

Feature D97 R4; depends on 1652 graph and transitive 1637. plugins/sp/commands/dev-refactor.md:15-31 exposes description, scope, focus, fix, check, agent, auto; code-refactoring/SKILL.md:61-145 owns prose graph. Four native lens skills each define Spur contract (taste-refactoring-api:349, architect:486, tests:497, ui:305). docs/design/dev-refactor-command.md:140-167 preserves native output/principles and thin command. D67 not landed.

**Refine corrections (2026-12-20)**
- Freeze current command flag/selector and default focus/scope semantics, explicit comma order and actual host/subprocess/headless behavior; no extra public flags.
- Semantic skill returns native findings/proposed patch only; workflow owns deterministic merge/gate/approval/apply/rollback and report; no recursive dispatch or separate gate owner.
- Preserve other taste lens consumers and native principles, model verify text report-only, actual approved patch/receipt. Align original command design authority when activation lands.

### Requirements

- [ ] R1. Route dev-refactor existing public flags and actual scope/focus/policy, inline default and explicit auto/named executor through refactor-pipeline.yaml; preserve objective auto, headless confirm defer, report-only and exact existing artifact/report compatibility. No new public flag/verb.
- [ ] R2. Refine backing code-refactoring and four taste skill Spur contracts and focused patch proposal work item, retaining native lens principles, preserved-behavior inventory, rubric mapping and existing other callers. Clear machine-readable findings and scoped proposal evidence; never execute model verify command or edit live tree from proposal stage; workflow owns gating, approval/apply/rollback.
- [ ] R3. Update owning design/command/reference and adapter contracts, prove actual source/temporary installed command parity, no recursive dispatch or broad grants; validate plugin/bundle and publish evidence to 1654.

### Acceptance Criteria

- [ ] AC1 — Refactor skills and entry point preserve flexibility and evidence (req: R1, R2, R3)

Verification: actual command/adapter and existing lens path parity matrix, observed artifacts and gate/approval order.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:55.692Z

- New flags? No; preserve existing description, scope, focus, fix, check, agent, auto.
- Lens role? Semantic review and scoped proposal, deterministic workflow alone owns live apply/rollback.

### Design

- Targets plugins/sp/commands/dev-refactor.md, plugins/sp/skills/code-refactoring/SKILL.md and references/{finding-schema,fix-ladder,focus-detection}.md, all four taste-refactoring-*/SKILL.md Spur contract sections (preserve native principles/output), existing related flag glossary/dev-operations and docs/design/dev-refactor-command.md owner; supersede old prose orchestration only when landed graph owns it, link workflow-owned-refactor.md. Use existing host run/continue and explicit auto/named runner selection; retain wrapper tool grants or narrowly align required CLI, no global install/no handwritten generated adapters.
- Preserve description; scope recent/default or explicit path; focus auto ordered globs/single/comma-list; fix none, blockers-first auto P1/P2, all auto then confirm; trusted --check or configured project gate; --auto skips objective only, explicit host yes for confirm/cutting/breaking, headless defer. Workflow report existing bare finds schema/path and markdown summary plus actual receipts. Lens work item scope/description, native findings, preserved behavior inventory; no source mutation, semantic classifications grounded in actual evidence. Focused proposal work item emits exact patch/content in scratch with declared scope/preimage and evidence, no live writes, verify field descriptive. Workflow validates plan, authorizes apply and runs independent gate/rollback; no duplicate full check or model self-certification. Preserve other dev-simplify and code-review lens behavior by additive Spur contract, no global skill role drift.
- Proof scripts/commands/command-contract.test.ts, plugins/sp/tests/{command-flag-parity,skill-structure,bootstrap-budget}.test.ts, 1651 schema and 1652 graph fixtures, actual source and temporary Codex adapter via superskill --no-global. Test scope/focus variants/description, alias/executor, report-only, all confirm, headless defer, red baseline, approval and rollback, preserved artifact schema and existing direct taste consumers. Validate command, workflow bundle and plugin smoke. 1654 consumes real adapter identity and compatibility manifest.

### Plan

1. Load landed 1652 graph/1651 contract, confirm existing command/taste caller parity and author regression fixtures (R1/R2).
2. Route thin wrapper, update focused semantic skill and native lens contracts with exact findings/proposal input/output (R1/R2).
3. Reconcile owner docs, glossary and command/skill validators; real source/temporary installed adapter and caller tests (R2/R3).
4. Validate bundle/plugin and publish compatibility evidence/adapter identity to 1654 (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D97

### History
