---
schema_version: 1
name: Refine dev-fixgha command and diagnostic repair skill
status: done
template: feature-impl
created_at: 2026-12-20T18:16:34.917Z
updated_at: "2026-12-21T06:11:54.375Z"
feature_id: D69
priority: P2
tags:
  - workflow
  - fixgha
estimate_hours: 4

dependencies: ["1647"]
done_forced: "false"
done_reason: unforced close
---

## 1648. Refine dev-fixgha command and diagnostic repair skill

### Background

Feature D69 R4; depends on 1647 graph and transitive D67/D68. Existing command plugins/sp/commands/dev-fixgha.md:15-28 accepts context, --max-retry, --no-push only, no --agent/--auto. It explicitly authorizes scoped workflow file edits when root cause CI and push in ordinary mode, but no-push forbids remote writes. daily-delivery.md:83 calls with failed run/error. D68 1645 todo and D67 1637 todo.

**Refine corrections (2026-12-20)**
- Preserve actual public flag vocabulary and inline default; no new selector flags by assumption.
- Remote log diagnosis and arbitrary command text are untrusted; focused skill only interprets/redacts and proposes scoped repairs, deterministic path owns side effects and final evidence.
- --no-push must suppress transient rerun as well as push; report local-only distinct, never imply remote green. Existing context supports PR/run/workflow/free text/branch hints; ambiguity cannot trigger another branch/repo mutation.

### Requirements

- [x] R1. Route existing dev-fixgha command into fixgha-pipeline.yaml with context, --max-retry=3, --no-push, existing host default and current caller/report contracts; preserve installed aliases, local Git workflow policy and no new public flags/verbs.
- [x] R2. Create focused semantic CI diagnosis/repair skill using existing sys-debugging and D68 repair-only seam (after 1645); accept bounded redacted log, verified identifiers, actual gate evidence, authorized scope and residual budget; output typed diagnostic class, evidence, scoped changes and targeted checks. No independent commit/push/rerun or model-declared gate PASS.
- [x] R3. Document exact local-only/remote authority, no-push guard, context ambiguity, recheck after changed tree, explicit blocked/unknown outcomes, and recovery/receipt contract. Prove source/actual temporary installed adapter and parent caller parity without real remote write.

### Acceptance Criteria

- [x] AC1 — Fixgha command and skill preserve safe flexible modes (req: R1, R2, R3)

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

- [x] Read landed 1647 graph and real D68/D67 contracts, freeze current flag/caller/authority fixture matrix (R1/R2).
- [x] Route thin command, author focused semantic skill and exact typed outcome/permission contract (R1-R3).
- [x] Reconcile command/ref docs and installed adapter packaging; run offline parity, verify no unauthorized side effects/recursion (R2/R3).
- [x] Validate bundle/plugin/command and record source/adapter evidence to 1649 (R3).

### Solution

Goal: activate the persisted CI repair workflow behind the existing command and focused semantic skill. Covers R1–R3 and AC1. No public flag/verb additions or external GitHub mutation.

| File | Change |
| --- | --- |
| `plugins/sp/commands/dev-fixgha.md:11` | Thin workflow wrapper, existing flags/defaults, host work item receipt and explicit no-push/remote authority. |
| `plugins/sp/skills/ci-repair/SKILL.md:13` | Focused typed scratch-only proposal, root-cause and repair-only D68 method, no independent gate or Git mutation. |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:600` | No-push suppresses all remote writes and observation. |
| `plugins/sp/skills/spur-dev/references/daily-delivery.md:83` | Parent caller consumes truthful terminal result. |
| `plugins/sp/README.md:148` | Active command and skill index. |
| `plugins/sp/tests/fixtures/d69-legacy-dev-fixgha.txt:1` | Preserved legacy command bytes and original SHA-256 for baseline replay. |
| `plugins/sp/tests/d69-fixgha-baseline.test.ts:57` | Pinned baseline fixture and active flag/authority/skill contract test. |
| `docs/design/workflow-owned-fixgha.md:60` | Active lifecycle and host mutation/receipt contract. |
| `docs/03_ARCHITECTURE.md:259` and `docs/04_DESIGN.md:38` | Reconciled current mechanism and design index. |
| `docs/reports/workflow-owned-fixgha-baseline.md:92` | Durable pointer to frozen legacy command fixture. |

**Actual evidence:** 239 scoped plugin tests passed before adding the new active contract test; the baseline and new contract then passed 17/17. Script command and flag parity 113/113, validate-commands 40 wrappers PASS, plugin smoke PASS, pre-check 49 rules PASS. Temporary Codex adapter installed with `superskill install sp --marketplace <repo> --targets codex --no-global`; source `e4a68b4f…`, adapter `16f3aa2e…`, skill `c4a2dc81…`. Three source healthy, three adapter healthy, and adapter local-only actual source CLI host graph fixtures passed. All use real isolated Git/fake gh and zero production calls. Raw parity records in `.spur/run/D69-reverify/1648-adapter-parity.json` and `live-parity-results.json`. The standalone Superskill command validator flags the required sibling plugin links as escaping its command-directory root (same behavior on existing dev-refactor); repository plugin-aware command/link validators pass. The skill's standalone structural validation passed with only host CLI availability advisory. Final adoption and empirical gate evidence are owned by 1649.

**Full-gate remediation:** updated runtime-requires inventory to account for the new scratch-only skill and the command’s actual gh/spur dependencies; retained the existing flag surface in the executor-selection guard and used the authoritative skill link for host work item dispatch. All command contract, selector and flag tests passed (129), all focused plugin tests passed (244), and the 40-command thin-wrapper gate passed. Reinstalled the temporary Codex adapter and repeated three healthy source runs, three healthy adapter runs and one local-only adapter case; all passed. Current adapter and source digests are in `.spur/run/D69-reverify/1648-adapter-parity.json`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/commands/dev-fixgha.md:15, plugins/sp/commands/dev-fixgha.md:28, plugins/sp/tests/d69-fixgha-baseline.test.ts:665 |
| R2 | MET | plugins/sp/skills/ci-repair/SKILL.md:13, plugins/sp/skills/ci-repair/SKILL.md:25, plugins/sp/skills/ci-repair/SKILL.md:32 |
| R3 | MET | docs/design/workflow-owned-fixgha.md:60, plugins/sp/skills/spur-dev/references/flag-glossary.md:600, plugins/sp/skills/spur-dev/references/daily-delivery.md:83 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: D69

### History

- 2026-12-21T05:42:41.227Z todo → wip (system)
- 2026-12-21T05:44:20.221Z wip → testing (system)
- 2026-12-21T06:11:54.161Z testing → done (system)

