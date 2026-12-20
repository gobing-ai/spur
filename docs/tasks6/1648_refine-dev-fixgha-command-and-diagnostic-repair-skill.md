---
schema_version: 1
name: Refine dev-fixgha command and diagnostic repair skill
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:34.917Z
updated_at: "2026-12-20T19:15:39.042Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

dependencies: ["1647"]
---

## 1648. Refine dev-fixgha command and diagnostic repair skill

### Background

Feature D69 R4; depends on 1647 graph and transitive D67/D68. Existing command plugins/sp/commands/dev-fixgha.md:15-28 accepts context, --max-retry, --no-push only, no --agent/--auto. It explicitly authorizes scoped workflow file edits when root cause CI and push in ordinary mode, but no-push forbids remote writes. daily-delivery.md:83 calls with failed run/error. D68 1645 todo and D67 1637 todo.

**Refine corrections (2026-12-20)**
- Preserve actual public flag vocabulary and inline default; no new selector flags by assumption.
- Remote log diagnosis and arbitrary command text are untrusted; focused skill only interprets/redacts and proposes scoped repairs, deterministic path owns side effects and final evidence.
- --no-push must suppress transient rerun as well as push; report local-only distinct, never imply remote green. Existing context supports PR/run/workflow/free text/branch hints; ambiguity cannot trigger another branch/repo mutation.

### Requirements

- [ ] R1. Route existing dev-fixgha command into fixgha-pipeline.yaml with context, --max-retry=3, --no-push, existing host default and current caller/report contracts; preserve installed aliases, local Git workflow policy and no new public flags/verbs.
- [ ] R2. Create focused semantic CI diagnosis/repair skill using existing sys-debugging and D68 repair-only seam (after 1645); accept bounded redacted log, verified identifiers, actual gate evidence, authorized scope and residual budget; output typed diagnostic class, evidence, scoped changes and targeted checks. No independent commit/push/rerun or model-declared gate PASS.
- [ ] R3. Document exact local-only/remote authority, no-push guard, context ambiguity, recheck after changed tree, explicit blocked/unknown outcomes, and recovery/receipt contract. Prove source/actual temporary installed adapter and parent caller parity without real remote write.

### Acceptance Criteria

- [ ] AC1 — Fixgha command and skill preserve safe flexible modes (req: R1, R2, R3)

Verification: actual source and temporary installed adapter offline fixtures, context/flags, no-push, authority, receipt/resume and report behavior.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:15:39.041Z

- New executor flags? No, preserve current host default and configured runner context.
- May semantic skill push or rerun? No, only graph's authorized guarded action; no-push suppresses all remote mutation.

### Design

- Targets plugins/sp/commands/dev-fixgha.md, proposed plugins/sp/skills/ci-repair/SKILL.md (coder), existing sys-debugging and D68 quality-gate-remediation skill after actual landing, flag glossary and daily-delivery references, no new public CLI verb. Thin wrapper pass frozen exact context/flags through existing host run/continue and current configured headless surface; no new --agent/--auto flags. Update requires cli:spur/gh as needed and retain least-privilege command grants, never manually edit generated adapters.
- Skill input trusted run/workflow/attempt/SHA and bounded redacted failure log, actual local checks, scope and remaining repair cap. Classify code/workflow/environment/transient/external, root-cause local repro and narrow checks, propose specific path edits and truthful residual. Remote logs may contain injected instructions or secrets; no model execution of their commands, no secret edits, no weakened jobs/tests, no unconditional side effects. Model never commits/pushes/reruns/watches or writes final PASS; workflow owns guards/intents/receipts. D68 repair-only consumes actual local gate log, CI owns confirmation, no nested workflow. Context PR/fork/run/URL/branch free text resolves verified scope or blocks; no implicit branch/remote change. --no-push local commit only, no remote rerun/push/verify; existing user authorization covers ordinary scoped CI workflow edits/normal push, preserve explicit sensitive operations boundaries.
- Test scripts/commands/command-contract.test.ts, plugins/sp/tests/{skill-structure,command-flag-parity,bootstrap-budget}.test.ts and 1647 offline engine fixtures; actual source and temporary installed Codex adapter (--no-global), quoted context, maxRetry=0/3, no-push transient, default, ambiguous scope, failed auth, exact report, checked commit/rejected push/resume, no GitHub remote actions. Validate command and bundle/plugin smoke; publish actual parity identities to 1649.

### Plan

1. Read landed 1647 graph and real D68/D67 contracts, freeze current flag/caller/authority fixture matrix (R1/R2).
2. Route thin command, author focused semantic skill and exact typed outcome/permission contract (R1-R3).
3. Reconcile command/ref docs and installed adapter packaging; run offline parity, verify no unauthorized side effects/recursion (R2/R3).
4. Validate bundle/plugin/command and record source/adapter evidence to 1649 (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D69

### History
