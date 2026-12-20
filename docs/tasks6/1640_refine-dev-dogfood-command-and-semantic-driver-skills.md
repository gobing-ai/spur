---
schema_version: 1
name: Refine dev-dogfood command and semantic driver skills
status: done
template: feature-impl
created_at: 2026-12-20T18:15:23.530Z
updated_at: "2026-12-20T22:10:06.563Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 4

dependencies: ["1639"]
done_forced: "false"
done_reason: unforced close
---

## 1640. Refine dev-dogfood command and semantic driver skills

### Background

Feature H41 R1/R4; depends on 1639 and transitive D67/1655. Current plugins/sp/commands/dev-dogfood.md:15-27 defines positional testee, testee-only --agent inline|auto|name, default retry 2, save no-op, task creates review task, chain-follow read-only, full. SKILL.md:248-271 testee scoped agent, single-dash lenient parsing at :63-71, proof-window/ledger semantics in monitor-ledger.md:26-50. Current default narrative sparse vs complete-report six headings mandatory. Nested workflow run refusal at apps/cli/src/commands/workflow/run.ts:61-69. D67 not landed.

**Refine corrections (2026-12-20)**
- Wrapper --agent is testee-only; driver must always host, omit forward nothing, unsupported flag finding not injection, no duplicate/conflicting forwarded args. Normalize explicit outer single-dash switch and reject invalid retry budget before dispatch.
- Derived doc steps are observation labels unless independently callable; actual user entry runs once per authorized attempt, workflow testee top-level from host pause, no driver nested dispatch. Chain-follow read-only; default stop attribution at testing.
- --full affects narrative verbosity, six required headings always; save no-op and --task explicit separate sink only once, driver observe-only still honest about report/authorized task bookkeeping and testee writes.

### Requirements

- [x] R1. Route existing dev-dogfood command to dogfood-pipeline.yaml from 1639 using host run/continue wrapper. Preserve exact testee quote parsing, slash/skill/shell kinds, testee-scoped --agent inline/auto/name, retry default/mandatory explicit/0, single-dash normalization, --save, --task, --chain-follow and --full; no new public flags or driver executor routing.
- [x] R2. Refine focused dogfood skill/references for semantic planning, diagnosis and scoped driver repairs using typed step/attempt/evidence inputs/outputs, actual testee invocation not recreated stages, nested guard preserved. Use 1639 deterministic admission, cursor and publication contracts, no duplicate full gate or testee invocation, no fabricated outcome/usage.
- [x] R3. Preserve report @1.2 headings, ledger, cost honesty, proof-window freeze, chain attribution and review task sink; explicit real permission boundaries and truthful residual, normalized parse/output and actual installed/source adapter parity including previously fixed mutation cases and additional verified omissions.

### Acceptance Criteria

- [x] AC1 — Admission and execution preserve testee authority and mutation policy (req: R1, R3)
- [x] AC2 — Dogfood skills and command retain flexible observable execution (req: R1, R2, R3)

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

- [x] Read landed 1639 graph and actual admission/host/report contracts; freeze command/caller fixture matrix (R1/R3).
- [x] Route wrapper, refine semantic driver skill/reference contents and exact inputs/outcomes; preserve testee agent and host driver (R1/R2).
- [x] Reconcile report, flag glossary, owner docs and contract tests; source/temporary installed adapter real invocation and chain evidence parity (R2/R3).
- [x] Run command/skill budget, bundle/plugin and focused E2E validation; handoff parity artifacts to 1641 (R3).

### Solution

Goal: route `/sp:dev-dogfood` to the 1639 dogfood-pipeline via the host run/continue wrapper, refine the dogfood-testing skill/references to own only semantic work-item guidance, and reconcile command/flag/design contracts without new public flags or driver executor routing.
Non-goals: new workflow engine/CLI flags/nouns, changing the command table defaults, or activating any new testee routing beyond the wrapper.
Addresses AC1 (R1, R3), AC2 (R1, R2, R3).

| Site | Change |
| --- | --- |
| `plugins/sp/commands/dev-dogfood.md:31` | Implementation now describes the host-only workflow wrapper: verbatim quoted testee, outer single-dash normalization, non-negative `--max-retry` validation before dispatch, testee-scoped `--agent` forwarding only (unsupported = finding), `spur workflow run dogfood-pipeline.yaml --vars '{"executor":"host",...}'` + host work-item JSON receipts + `spur workflow continue`; no nested workflow/testee replay; semantic work-item guidance still points to `sp:dogfood-testing`. |
| `plugins/sp/skills/dogfood-testing/SKILL.md:48` | New "Workflow-owned execution (H41 1639/1640)" section: graph owns admission/plan/reservation/cursor/attempts/ledger/publication; host work items are execute/repair; no nested workflow or duplicate gate/testee; `--max-retry 0` keeps report/task-sink bookkeeping while a mutating testee may still mutate; six headings mandatory (`--full` prose only); `--save` no-op; live ledger authoritative in proof window; stays inside the 39,266 B body budget (39,239 B). |
| `plugins/sp/skills/dogfood-testing/references/report-template.md:412` | New "Workflow-owned publication" contract: candidate + certification (coverage/identity/reserved paths/honest unknown cost), per-file atomic replace + dual-readback receipt, mirror frozen during proof windows and resumable after close, `--task` one-shot review-task sink, PASS/PARTIAL/FAIL grades the testee only. |
| `plugins/sp/skills/dogfood-testing/references/monitor-ledger.md:274` | New "Workflow-owned ledger and drift" contract: attempt receipts + state ledger, content-aware snapshot/delta attribution (testee vs driver repair vs `drift:external`), dirty-path content drift, authoritative live ledger in proof window, unknown usage never fabricated. |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:581` | `--max-retry`: outer single-dash normalization, inner testee value never acknowledges, `unclassifiedMutation` shell acknowledgement; `--full`: six headings mandatory, verbosity only; `--task`: one-shot review-task sink. |
| `docs/design/dev-agent-flag-and-dogfood-skill.md:132` | Task 1640 amendment recording the workflow-owned command/skill contract and executor boundary. |
| `docs/design/workflow-owned-dogfood.md:117` | §7 handoff note updated: command/skill parity landed in 1640. |
| `scripts/commands/command-contract.test.ts:1192` | Contract test for the wrapper routing, testee-scoped agent statement, skill/reference ownership sections and glossary entries. |
| `.spur/run/1640-adapter-parity.json:1` | Source vs temporary project-level adapter parity evidence (claude marketplace manifest + codex copied flattened skills; emitted dogfood skill/command carry the workflow-owned contract). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/commands/dev-dogfood.md:31, docs/design/dev-agent-flag-and-dogfood-skill.md:132 |
| R2 | MET | plugins/sp/skills/dogfood-testing/SKILL.md:48, plugins/sp/skills/dogfood-testing/references/report-template.md:412, plugins/sp/skills/dogfood-testing/references/monitor-ledger.md:274 |
| R3 | MET | plugins/sp/skills/spur-dev/references/flag-glossary.md:581, scripts/commands/command-contract.test.ts:1192, docs/design/workflow-owned-dogfood.md:117 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), bun run test-pre-check (PASS) |
| AC2 | MET | command | cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1640

**Scope:** task 1640 diff (dev-dogfood command wrapper, dogfood-testing skill/references, flag glossary, owner design docs, command-contract test)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture (focus all)
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition | Enforce |
|---|----------|-----------|---------|----------|-------------|---------|
| 1 | P4 (advisory) | correctness | Command Implementation documents the host wrapper in prose; the outer single-dash/negative-retry validation is owned by the caller/enterprise service (`parseDogfoodOuterArgs`) and echoed in the plan but not re-derived by a command probe. | `plugins/sp/commands/dev-dogfood.md:31` | ACCEPTED | test |
| 2 | P4 (advisory) | usability | The 1640 wrapper section adds ~900 chars to the dogfood-testing body while keeping under the 39,266 B baseline (now 39,239 B) and under the six-heading/report budget; future prose adds must replace, not grow. | `plugins/sp/skills/dogfood-testing/SKILL.md:48` | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 | MET | `plugins/sp/commands/dev-dogfood.md:31` host-only workflow wrapper (verbatim testee, outer single-dash normalization, non-negative `--max-retry`, testee-scoped `--agent` only, `spur workflow run dogfood-pipeline.yaml` + host receipts + `continue`); `docs/design/dev-agent-flag-and-dogfood-skill.md:132` amendment |
| R2 | MET | `plugins/sp/skills/dogfood-testing/SKILL.md:48` workflow-owned execution ownership + execute/repair work items; `plugins/sp/skills/dogfood-testing/references/report-template.md:412` publication contract; `plugins/sp/skills/dogfood-testing/references/monitor-ledger.md:274` attempt ledger/content-aware drift |
| R3 | MET | `plugins/sp/skills/spur-dev/references/flag-glossary.md:581` retry/full/task semantics; `scripts/commands/command-contract.test.ts:1192` wrapper/ownership contract test; `docs/design/workflow-owned-dogfood.md:117` parity handoff; `.spur/run/1640-adapter-parity.json:1` source vs temporary project-level adapter parity |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Admission and execution preserve testee authority and mutation policy | MET | command | gate test plugins/sp (PASS) (`gate:test:plugins/sp`); bun run test-pre-check (PASS) (`gate:rules:pre`) |
| AC2 — Dogfood skills and command retain flexible observable execution | MET | command | gate test scripts (PASS) (`gate:test:scripts`); gate test plugins/sp (PASS) (`gate:test:plugins/sp`) |

**Next:** none — approval decision point closes the task; parity handoff to 1641 in `.spur/run/1640-adapter-parity.json`.

Verdict: PASS

### References

- Feature: H41

### History

- 2026-12-20T22:08:26.016Z todo → wip (system)
- 2026-12-20T22:10:05.154Z wip → testing (system)
- 2026-12-20T22:10:06.558Z testing → done (system)

