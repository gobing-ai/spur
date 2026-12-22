---
kind: design
title: "Design — `/sp:dev-refactor` lens-routed refactoring with a preservation contract"
status: implemented
created_at: 2026-09-17
updated_at: 2026-12-20
related: [H13, D97, D67, D65, D66, "0883", "0884", "0885", "0886", "1653"]
tags: [contract, H13, plugin]
---

# Design — `/sp:dev-refactor` lens-routed refactoring with a preservation contract

Feature: [`H13`](../features/H13_dev-refactor-lens-routed-refactoring-command-with-preservation-contract.md).  
Decision: no new ADR — composes ADR-028 (spine dispatches competencies), ADR-032 (commands are thin
wrappers), ADR-054 (spine vs facade ownership).  
Working evidence: [`2026-09-17-dev-refactor-brainstorm.md`](../plans/2026-09-17-dev-refactor-brainstorm.md)
(skill review G1–G9, approach comparison).  
Status: built — command, coordinator skill, taste-lens contracts, and surface bookkeeping landed in H13 (tasks 0883–0885). Workflow-owned activation landed in D97 (task 1653): the thin command routes
through `refactor-pipeline.yaml`; the coordinator skill supplies the semantic `analyze` and
`prepare-patch` work items; the workflow owns deterministic validation, gates, approval, guarded
apply/check/rollback and the report. Workflow contract: [workflow-owned-refactor.md](workflow-owned-refactor.md).

## 1. Problem

The four taste-refactoring skills (`api`, `architect`, `tests`, `ui`) are strong interactive lenses
but are unreachable from the `/sp:dev-*` surface and carry no shared contract: severities diverge,
only two of four have a preservation contract, none defines an apply loop, and a cheaper executor
cannot merge or gate their prose output. `/sp:dev-review` is report-only (its later `--triage` mode
fixes only small findings and files the rest); `/sp:dev-simplify` is
generic. There is no safe "refactor this path and keep every feature" entry point.

## 2. Chosen approach

**Thin command → `refactor-pipeline.yaml` → semantic work items supplied by `sp:code-refactoring` and the four lens skills (D97).** The workflow owns everything deterministic (frozen scope/focus, one trusted baseline check, finding validation/merge/ranking, objective and taste gates, sealed approval, guarded apply, independent trusted check, verified own-hunk rollback and report). The coordinator supplies only the semantic `analyze` and `prepare-patch` work items, and each lens keeps its principles and native output with a short `## Spur contract`. Rejected: logic in the command body (breaks ADR-032 / `validate-commands.ts`); prose-only gating (D97 pre-migration baseline); extending `sp:code-improvement` (review-only inside `dev-review`; `super-reviewer` never edits).

The `dev-simplify` command reuses this workflow for initialized projects with a trusted check.
It maps recent scope to the default changed paths, all scope to the repository root, and an explicit
path to the same frozen path selector. Simplification supplies a behavior-preserving intent and
`fixPolicy=all`. The semantic coordinator keeps cutting/breaking proposals as suggestions and
requires taste confirmation for removal of speculative abstractions or cross-file consolidation.
The independent `code-simplification` technique remains available for focused implementation and
standalone repositories with a trusted native check.

```text
/sp:dev-refactor [<description>] [--scope <path>] [--focus …] [--fix …] [--check <cmd>] [--agent …] [--auto]
  └─ refactor-pipeline.yaml (host executor by default; --agent auto|name is the subprocess runner)
       ├─ resolve     frozen scope, focus set/order, trusted check identity, run vars
       ├─ baseline    one trusted check even for report-only; red = hard stop, no repair
       ├─ analyze     host work item: lenses → native findings + preserved-behavior inventory → schema array
       ├─ validate    deterministic schema/anchor/scope/staleness validation, merge, rank, frozen cursor
       ├─ confirm-scope/confirm-batch   objective host gates (skipped by --auto or headless)
       ├─ select/seal   one finding at a time; prepare-patch scratch proposal → sealed plan digest
       ├─ approve|defer  explicit host taste yes bound to the sealed plan; headless defers
       ├─ apply/check/rollback/record/next   guarded exact apply; one independent check; verified own-hunk rollback + restored recheck
       └─ report      .spur/run/<run-id>-refactor-findings.json + -refactor-report.md + ledger/receipts
```

The workflow's deterministic host service is `packages/app/src/services/refactor-run.ts`; the
validator/policy/sealed-plan contract is `packages/app/src/services/refactor-findings.ts` (tasks
1651–1652).

## 3. Command surface

File: `plugins/sp/commands/dev-refactor.md` — frontmatter `role: reviewer` (the analysis is the
product; applies are mechanical and run in the same session), `allowed-tools: ["Bash", "Read",
"Edit", "Skill"]`.

| Flag | Meaning | Default |
| --- | --- | --- |
| `[<description>]` | Free-text steering for the lenses (e.g. "pagination consistency"). | — |
| `--scope <path>` | Path bound; no edit may land outside it. Glossary `#flag-scope`. | working tree (recent changes) |
| `--focus <api\|architect\|tests\|ui\|auto>` | Lens set; comma list allowed (`api,tests`). Glossary `#flag-focus`. | `auto` |
| `--fix <none\|blockers-first\|all>` | Apply policy; `blockers-first` = P1/P2. Glossary `#flag-fix`. | `none` |
| `--check <cmd>` | Trusted verification command for the baseline and per-finding checks. | configured project gate (wrapper passes its bound literal; unbound stops `trusted-check-missing`) |
| `--agent <inline\|auto\|name>` | Execution surface; inline is this session. Glossary `#flag-agent`. | `inline` |
| `--auto` | Skip objective gates only. Glossary `#flag-auto`. | off |

Positional and `--scope` follow the family convention (H8 flag normalization); operator-approved
2026-09-17 over `[<scope>] --target <path>`. No new public flag or verb (D97).

**Execution surface and vars (D97).** Omitted/`--agent inline` runs `refactor-pipeline.yaml` on the
host executor (`executor: host`, interactive work items performed by the invoking session through
`spur workflow run` → work item → `spur workflow continue --answer-text <receipt>`); `--agent auto`
or a named executor runs the same definition as a subprocess (no `executor` var, headless mode). Flag
→ var map: positional description → `description`; `--scope` → `scope` (empty = canonical recent
changed paths relative HEAD; empty resolved scope errors without widening); `--focus` → `focus`
(`auto`, single lens, comma list in operator order); `--fix` → `fixPolicy`; `--check` →
`checkCommand` (trusted literal argv; explicit command verbatim, omitted = the wrapper passes the
bound project-gate literal — configured `qualityGateCmd`, or source-local `spur self exec check` when
that gate is bound; an unbound gate passes nothing and resolve stops `trusted-check-missing`, never a
guessed command or a model `verify`); `--auto` → `auto: "true"` (skips objective gates only; taste
still pauses interactively and defers headless); `--agent` selects host interactive vs subprocess
headless. `<run-id>` is the enclosing workflow run id.

## 4. Shared finding schema (`references/refactor-finding.schema.json`)

One JSON object per finding; the findings artifact is a bare array.

| Field | Type | Values / notes |
| --- | --- | --- |
| `id` | string | `RF-<focus>-<nnn>` |
| `focus` | enum | `api` `architect` `tests` `ui` |
| `severity` | enum | `P1` `P2` `P3` `P4` (see §5) |
| `rung` | string | lens-native rung (`A0–A7`, `T0–T7`, api compatibility class, ui pass name) |
| `title` | string | one line |
| `evidence` | `{file, line}[]` | at least one `file:line` inside `--scope` |
| `preservation` | enum | `preserving` (behavior identical) · `cutting` (a user-visible feature/test/endpoint/control is removed) · `breaking` (contract or behavior changes for a consumer) |
| `fix_eligibility` | enum | `auto` (mechanical, behavior-preserving, checkable) · `confirm` (needs an operator answer) · `suggest` (report only) |
| `proposal` | string | what to change, imperative |
| `verify` | string | descriptive check text only; never executed and never the trusted check (the trusted check is operator/project `--check`) |
| `status` | enum | `open` `applied` `reverted` `deferred` `rejected` — model proposals enter `open`; host receipts own the rest |

Structural check: the host deterministic validator (`packages/app/src/services/refactor-findings.ts`)
is authoritative for schema, IDs, anchors/scope/staleness, merge, ranking and eligibility before any
mutation. The documented `bun -e` snippet in `finding-schema.md` is legacy diagnostic reference
only; a failed validation is a hard stop that reports the failure and applies nothing.

## 5. Severity map (lens-native → P1–P4)

Authority: `super-reviewer.md` Output Format and the L3 `review-priority-table`.

| Lens | Native | → P1 (blocker) | → P2 (major) | → P3 (minor) | → P4 (advisory) |
| --- | --- | --- | --- | --- | --- |
| tests | P0–P3 | P0 | P1 | P2 | P3 |
| ui | P0–P3 | P0 | P1 | P2 | P3 |
| architect | A-ladder + 7-axis scores | any axis ≤1 with a correctness/safety consequence | axis ≤2 or A5–A7 seam problems | A3–A4 | A0–A2, ADR candidates, deferred questions |
| api | compatibility class | `breaking` change already shipped or contract ambiguity that corrupts data | `risky` inconsistency across ≥2 endpoints | `additive` cleanups | naming/docs |

Rule: a `cutting` or `breaking` finding is never below P2 and never `fix_eligibility: auto`.

## 6. Fix ladder and eligibility (`references/fix-ladder.md`)

| Rung | Example | `preservation` | `fix_eligibility` |
| --- | --- | --- | --- |
| Rename / move / dedupe / inline with identical behavior | A3 consolidate, T3 fixture cleanup, ui token normalization | preserving | `auto` |
| Add missing test, contract field, a11y attribute | T4, api additive, ui P3 | preserving | `auto` |
| Remove dead code with zero references | A1 direct removal proven dead | preserving | `auto` only when a reference search finds no caller; else `confirm` |
| Remove a test, endpoint, control, or code path with callers | T1, A1/A2 live, api removal, ui control removal | cutting | `confirm` |
| Change a contract or observable behavior | api breaking, A5–A7 seam moves | breaking | `confirm` (or `suggest` when multi-task) |
| Architectural migration plan | A6–A7, ADR candidates | — | `suggest` |

Workflow-owned apply loop (D97): one trusted baseline `--check` must be green before any edit
(including report-only); the host applies one validated finding at a time from its sealed exact plan,
runs one independent trusted `--check` after it, and on failure reverses only that finding's exact
owned edit back to the sealed preimage, verifies restored bytes/mode/index/tree and re-runs the
trusted check on the restored tree before marking `reverted` (never a file-level `git checkout --`,
reset or `--hard`; never reverts another finding's work; pre-existing staged/unstaged edits are
preserved and the index stays byte-identical). Unknown drift or an interrupted mutation holds as
`blocked` with residual kept and status truthful. Tests are never deleted or weakened by an `auto`
fix. `--fix blockers-first` applies P1/P2 with `auto`; `--fix all` applies every `auto` finding and
queues every `confirm` finding for the host taste gate; `suggest` never applies.

## 7. HITL matrix

| Gate | Class | `--auto` | Headless (`--agent auto|name`) |
| --- | --- | --- | --- |
| Confirm resolved scope + lens set | objective | skipped | skipped |
| Confirm apply batch of `auto` findings | objective | skipped | skipped |
| Each `cutting` / `breaking` / `confirm` finding | taste | **pauses** | deferred: `status: deferred`, listed as SUGGEST in the report |
| Baseline check red | hard stop | stop, report | stop, report |

Every gate is a host `hitl.confirm` with `decision: {mode: never}` (no profile binding auto-resolves
taste); the taste prompt/answer binds the exact sealed plan digest, patch digest, scope, trusted
check identity and current tree proof. `--auto` skips the two objective gates only, so an interactive
`--auto` run still reaches the taste gate and requires an explicit host yes; a declined interactive
answer marks the finding `rejected`; a deferred headless taste finding is never applied and appears
as SUGGEST in the report.

## 8. Focus auto-detection (`references/focus-detection.md`)

Deterministic, first match per file, union across files; the workflow's resolve state applies this
table and reports/freezes the lens set before the analyze work item runs.

| Order | Glob | Lens |
| --- | --- | --- |
| 1 | `**/tests/**`, `**/*.test.*`, `**/*.spec.*`, `**/__tests__/**` | tests |
| 2 | `apps/web/**`, `**/*.astro`, `**/*.tsx`, `**/*.jsx`, `**/*.css`, `**/*.vue` | ui |
| 3 | `packages/contracts/**`, `**/routes/**`, `**/openapi*`, `**/*.proto`, `**/*.graphql`, `apps/cli/src/commands/**`, `apps/server/src/**` | api |
| 4 | anything else | architect |

## 9. Lens refinements (additive, per taste skill)

- `## Spur contract` section (≤40 lines) in each `SKILL.md`: inputs (frozen scope/description),
  what to read, native output → schema mapping (§4/§5), preserved-behavior inventory requirement,
  stop rules, and the D97 workflow boundary (semantic review + scoped proposal only; `verify` text
  descriptive only; no live tree writes, merge/gate/apply/rollback, recursive dispatch, duplicate
  gate owner or receipt claims — the prepare-patch proposal is exact `{findingId, edits:[{path,
  afterContent}]}` in run scratch with declared scope/preimage/evidence).
- Frontmatter: `license: Apache-2.0` + `metadata` (author, version, platforms, category, interactions)
  matching sibling skills; README version column filled.
- `taste-refactoring-api/references/protocol-modes.md`: new `## CLI mode` (nouns/verbs, flag
  vocabulary, exit codes, `--json` envelope, help text parity) — Spur itself is the first consumer.
- No change to principles, pass orders, or native output sections; other direct taste-lens callers
  (review/simplify/audit sessions) keep their native behavior unchanged.

## 10. Artifacts and bookkeeping

- `.spur/run/<run-id>-refactor-findings.json` (bare validated array, schema §4, host-owned statuses)
  and `-refactor-report.md` (lens set, P1–P4 table, preservation summary, applied / reverted /
  deferred / rejected / blocked lists). `<run-id>` is the enclosing workflow run id.
- Host run evidence: `-refactor-run.json` ledger, `-refactor-plan.json` frozen cursor,
  `-refactor-objective.json` objective-gate receipt, baseline gate receipt, and per-attempt
  `-refactor-attempt-N-*` sealed plan/approval/patch/snapshots/check/rollback/outcome artifacts.
  A green `--fix none` run writes both primary artifacts with zero edits and one baseline check; a red
  baseline writes the report only (findings artifact absent).
- `flag-glossary.md`: `dev-refactor` stays declared for `--auto`, `--focus`, `--fix`, `--scope`,
  `--agent`, `--check`; refactor-specific `--check`/`--fix` semantics are reconciled with the workflow.
- `plugins/sp/references/roles.md`: `dev-refactor → reviewer`.
- `plugins/sp/README.md`: command row + `code-refactoring` skill rows.
- `spur-dev/references/dev-operations.md`: `### 17. refactor` dispatch row/backing.
- Validators/evidence: `validate-commands.ts` (a–e), `validate-flag-contracts.ts` (C1/C2),
  `roles.test.ts`, plugin structure/parity/budget tests, workflow validate/bundle, plugin smoke and a
  temporary Codex adapter via `superskill install --no-global` (never global, never hand-edited).

## 11. Invariants

1. No edit outside `--scope`; no edit before a green baseline.
2. `cutting` / `breaking` / `confirm` findings are applied only after an explicit operator `yes`
   bound to the sealed plan (headless defers, declined marks `rejected`).
3. Tests are never removed or weakened by an `auto` fix.
4. Every finding carries `file:line` evidence inside scope.
5. The command file contains no orchestration logic (ADR-032).
6. The workflow owns deterministic validation/merge/ranking, gates, approval, guarded apply,
   independent trusted check, verified rollback and report; host receipts alone write statuses.
7. Model work items never edit the live tree from the proposal stage, never execute a finding's
   descriptive `verify` text, never recurse or duplicate the gate owner.

## 12. Deferred

- Lenses `code` (route to `sp:code-improvement` / `sp:code-simplification`) and `data`
  (schema / DAO / migrations).
- Turning `deferred` findings into tasks via `spur task create`.
