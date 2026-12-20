---
schema_version: 1
name: Refine dev-dogfood command and semantic driver skills
status: todo
template: feature-impl
created_at: 2026-12-20T18:15:23.530Z
updated_at: "2026-12-20T19:27:56.123Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 4

dependencies: ["1639"]
---

## 1640. Refine dev-dogfood command and semantic driver skills

### Background

Feature H41 R1/R4; depends on 1639 and transitive D67/1655. Current plugins/sp/commands/dev-dogfood.md:15-27 defines positional testee, testee-only --agent inline|auto|name, default retry 2, save no-op, task creates review task, chain-follow read-only, full. SKILL.md:248-271 testee scoped agent, single-dash lenient parsing at :63-71, proof-window/ledger semantics in monitor-ledger.md:26-50. Current default narrative sparse vs complete-report six headings mandatory. Nested workflow run refusal at apps/cli/src/commands/workflow/run.ts:61-69. D67 not landed.

**Refine corrections (2026-12-20)**
- Wrapper --agent is testee-only; driver must always host, omit forward nothing, unsupported flag finding not injection, no duplicate/conflicting forwarded args. Normalize explicit outer single-dash switch and reject invalid retry budget before dispatch.
- Derived doc steps are observation labels unless independently callable; actual user entry runs once per authorized attempt, workflow testee top-level from host pause, no driver nested dispatch. Chain-follow read-only; default stop attribution at testing.
- --full affects narrative verbosity, six required headings always; save no-op and --task explicit separate sink only once, driver observe-only still honest about report/authorized task bookkeeping and testee writes.

### Requirements

- [ ] R1. Route existing dev-dogfood command to dogfood-pipeline.yaml from 1639 using host run/continue wrapper. Preserve exact testee quote parsing, slash/skill/shell kinds, testee-scoped --agent inline/auto/name, retry default/mandatory explicit/0, single-dash normalization, --save, --task, --chain-follow and --full; no new public flags or driver executor routing.
- [ ] R2. Refine focused dogfood skill/references for semantic planning, diagnosis and scoped driver repairs using typed step/attempt/evidence inputs/outputs, actual testee invocation not recreated stages, nested guard preserved. Use 1639 deterministic admission, cursor and publication contracts, no duplicate full gate or testee invocation, no fabricated outcome/usage.
- [ ] R3. Preserve report @1.2 headings, ledger, cost honesty, proof-window freeze, chain attribution and review task sink; explicit real permission boundaries and truthful residual, normalized parse/output and actual installed/source adapter parity including previously fixed mutation cases and additional verified omissions.

### Acceptance Criteria

- [ ] AC1 — Admission and execution preserve testee authority and mutation policy (req: R1, R3)
- [ ] AC2 — Dogfood skills and command retain flexible observable execution (req: R1, R2, R3)

Verification: actual source and temporary installed adapter invocation matrix, normalized admission, testee-only agent, chain/task/report sink and proof-window/receipt behavior.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:27:56.122Z

- Is --agent driver selector? No, host driver always; forward supported testee flag once.
- Omit headings when not full? No, six mandatory headings; verbosity only changes narrative.
- Does observe-only mean no files written? Driver product edits disabled, report and explicitly authorized task sink remain, testee may mutate.

### Design

- Targets plugins/sp/commands/dev-dogfood.md, plugins/sp/skills/dogfood-testing/SKILL.md and references/{report-template,monitor-ledger}.md, relevant cross-cutting/flag glossary and docs/design/dev-agent-flag-and-dogfood-skill.md; centralize deterministic graph rather than duplicating retry/finalize prose. Thin wrapper host run/continue; --agent only forwards into testee if supported, omit preserves default, explicit outer overrides testee selection once or conflicting invocation rejected with evidence, unsupported flag logged as finding and not forced. Preserve actual positional testee quote and normalized single-dash legacy flags; validate explicit nonnegative retry and echo normalized plan, do not use inner testee retry as outer acknowledgement. No public new flags/verbs, driver always host. Temporary adapter via superskill --no-global, existing least-privilege grants. Keep skill body below existing budget.
- Focused semantic stages: derive executable groups and observation labels from actual command/skill entry, call actual testee once per authorized attempt while engine host-paused (not simulate or nested launch). Document chain-follow read-only even when intermediate artifacts available, default testing boundary attribution, preserve step-split recipe and implement-heavy advice. Capture actual exit/log/run links and review evidence, diagnose/redact bounded output, perform smallest authorized scoped driver repair only under explicit retry policy; no untrusted log commands, no test weakening, no self-certified PASS, no repeated unchanged tests/gates. Delegate run/outcome and mirror publication to graph. `--max-retry 0` driver product writes disabled; testee may still mutate as acknowledged; reporting and explicit review-task sink are distinct bookkeeping. Task sink create new review-template with findings once, not testee WBS update; --save compatibility no-op, --full expands prose but six headings always.
- Tests scripts/commands/command-contract.test.ts, plugins/sp/tests/{skill-structure,command-flag-parity,bootstrap-budget}.test.ts, plugins/sp/tests/dogfood-testing/ proof-window/tree-freeze and existing contract tests, packages/app/tests/services/dogfood/ and 1639 actual graph fixtures. Actual source and temporary installed adapter for quoted slash/skill/shell, normalized single-dash, outer/inner flags, testee agent support/omit/explicit, no recursive workflow/testee, mutating gate aliases/negative, retry0/default, proof window/chain/task sink/report both paths, full/sparse. Validate bundle, command/plugin smoke; publish parity and adapter identity to 1641.

### Plan

1. Read landed 1639 graph and actual admission/host/report contracts; freeze command/caller fixture matrix (R1/R3).
2. Route wrapper, refine semantic driver skill/reference contents and exact inputs/outcomes; preserve testee agent and host driver (R1/R2).
3. Reconcile report, flag glossary, owner docs and contract tests; source/temporary installed adapter real invocation and chain evidence parity (R2/R3).
4. Run command/skill budget, bundle/plugin and focused E2E validation; handoff parity artifacts to 1641 (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H41

### History
