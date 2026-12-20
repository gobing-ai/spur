---
kind: report
title: D67 verification parity and measured baseline
status: frozen
created_at: 2026-12-20
feature: D67
task: 1633
related: [D67, 1632, F97, D65]
tags: [verification, baseline, parity]
---

# D67 verification parity and measured baseline

Task 1633 (R1/R2/R3) freezes the current standalone-verification behaviour **before** any migration.
The scope authority is [workflow-owned-verification.md](../design/workflow-owned-verification.md) §6–7;
this report is the pinned fixture matrix, the measured baseline, and the seam/ownership audit the
downstream tasks (1634–1637) consume.

## 0. Provenance (pinned identities)

| Item | Value |
| --- | --- |
| Baseline commit | `ef0e76e85d33fdcc9549862ef92434d6e3657890` (`main`, 2026-12-20) |
| Worktree | `../spur-new-runall-d67-ffd0` (branch `sp/runall-d67-ffd0`), created from the same SHA |
| Bun | 1.4.3 |
| Spur (source-local CLI: `bun apps/cli/src/index.ts`) | 0.4.72 |
| Lockfile digest (`sha256 bun.lock`) | `0ea2bd6a748845dca6ea923b7131eff8fb9eba6432567eebc3e6371b4a2f1442` |
| Install state | `bun install --frozen-lockfile --ignore-scripts`; `bun run bundle:config` run once |
| Legacy surface under test | `plugins/sp/commands/dev-verify.md` → `plugins/sp/skills/code-verification/SKILL.md` (Mode: verify, Steps 1–14) |
| Gate defaults (pipeline v10 vars) | `qualityGateCmd=${spurBin:-spur} self exec check`; `deferQualityGate="true"` (light tier, `DEFERRED` token); `qualityGateMaxFixAttempts="2"`; `reviewGateMaxFixAttempts="2"`; `maxEscalations="2"`; `gateTimeoutMs="900000"` |
| Model / runner identity | Host session model `deepseek/deepseek-v4.1-flash` (inline batch driver); legacy-skill child runs used the pi `sp-super-reviewer` agent — see §3 |

Measurements that this environment cannot read are written as **`unavailable`** with the reason; they
are never reported as zero.

## 1. Parity matrix (R1) — frozen behaviour of the legacy direct entry point

The **legacy direct verification entry point** is a model-driven skill: `/sp:dev-verify <wbs>`
(`plugins/sp/commands/dev-verify.md:20-33` flags; `:48-59` dispatch) invokes `sp:code-verification`
Mode: verify (`plugins/sp/skills/code-verification/SKILL.md:86-506`). Only the CLI operations it
calls are deterministic; everything below marked *prose* has no CLI projection today.

| Surface | Frozen behaviour (source) | Class |
| --- | --- | --- |
| Flags | `<wbs>` XOR `--all`; `--tasks`, `--feature` (batch selectors, `--all` only), `--json`, `--worktree [name]` (`--all` only), `--agent <inline\|auto\|name>`, `--fix <none\|blockers-first\|all>` (default none), `--focus <lens>`, `--bdd`, `--auto`, `--force`, `--next`, `--skip-shippable` (alias `--skip-shipable`) — `plugins/sp/commands/dev-verify.md:16-33` | prose + flag table |
| Status guard | Terminal (`done`/`cancelled`) + no `--force` ⇒ skip, exit 0; `--force` proceeds — SKILL.md:106-110. Deterministic twin: `spur task preflight <wbs> --operation verify [--force]` (`code DONE` / `code FORCE`) — fixture F23 | mixed (deterministic admission only) |
| Scope recipe | WBS mode: union of commits whose subject carries `(<wbs>)`, else commits touching the task file, else working-tree diff (`git status --porcelain`); path mode: `git ls-files -- <path>` — SKILL.md:120-150 | prose-only |
| Requirements traceability | Per-`R{n}` MET/PARTIAL/UNMET with `file:line` anchors; external-evidence non-anchor form — SKILL.md:172-201 | prose-only (semantic) |
| Acceptance criteria | Per-AC MET/PARTIAL/UNMET/N/A + evidence-type token from `test\|command\|static-ref\|manual-review\|llm-judge\|n/a`; `--bdd` tightens scenarios — SKILL.md:217-247 | prose policy + CLI parse (`task verdict`) |
| Design conformance | Claim-by-claim DONE/PARTIAL/NOT DONE/CHANGED against `### Design`; silent deviation ⇒ major finding — SKILL.md:249-268 | prose-only |
| SECUA review | Priority-ranked findings (blocker/major/minor) across S/E/C/U/A (`--focus`) — SKILL.md:280-296 | prose-only (see gap G4) |
| Aggregate rule | UNMET any ⇒ FAIL; PARTIAL any or unresolved major ⇒ PARTIAL; all MET/N/A ⇒ PASS — SKILL.md:324-329, `references/verdict-schema.md` | **CLI**: `spur task verdict` (`apps/cli/src/commands/task/verdict.ts:20`; `packages/app/src/services/task-verdict.ts:51,100`) |
| Fix policy | `none` / `blockers-first` / `all`; repair, targeted recheck, final gate then verdict — SKILL.md:331-346, `references/verify-remediation.md` | prose-only (no CLI selector; fixture F27) |
| Verdict artifact | `.spur/run/<wbs>-verdict.json` (`{wbs, verdict, requirements[], acceptanceCriteria[], checks[], source}`); answer-file schema 4-column AC table with isolated evidence-type token — SKILL.md:348-420, `references/verdict-schema.md` | **CLI** (F01–F15) |
| Testing projection | `spur task record <wbs> --verdict-file …` renders `## Testing`, flips proven boxes, mirrors the artifact to `.spur/memory/evidence/<wbs>-verdict.json`; `## Review` fallback-only — SKILL.md:372-378; `packages/app/src/services/task-record-ops.ts:33` | **CLI** (F24) |
| Shippable readiness | Active only when `--fix all` + feature context + not `--skip-shippable`; `spur feature check <id> --as done --strict` + `--verify` receipt; classification PASS/FAIL/N/A — SKILL.md:425-498 | prose policy + **CLI** check (F25) |
| `--next` handoff | Advance through `testing → done` (guarded) then next-router only after final PASS; terminal re-audit is a no-op — SKILL.md:505-516; dev-verify.md:63-65 | prose policy + guarded CLI transition |
| Batch rollup | Per-task verdicts → deterministic batch verdict; NOT-STARTED excluded — `apps/cli/src/commands/task/verifyall-aggregate.ts:10`; `packages/app/src/services/task-verdict.ts:590,616` | **CLI** (F20–F22) |
| Gate semantics | `spur task gate <wbs> run\|recheck\|light\|deferred\|status` (`apps/cli/src/commands/task/gate.ts:8`; `packages/app/src/services/quality-gate.ts:1807,1821`). Receipt `check-receipt/v1` keyed by git tree digest (`quality-gate.ts:281,495,1466`); only the full tier writes `PASS`, the incremental `deferred` tier writes `DEFERRED`/`FAIL` (`quality-gate.ts:915-933`); one unchanged tree reuses the receipt and skips the command (`quality-gate.ts:1855-1875`) | **CLI** (F16–F19) |
| Proof / manifest | Attempt-bound manifest `.spur/run/<runId>-review-evidence.json` (`apps/cli/src/commands/task/verdict.ts:192`; `packages/app/src/services/task-review-evidence.ts:149`); typed cert `review-cert.json` validated against it (`task-review-evidence.ts:294`) | **CLI** (F07–F15) |
| Host work item | `WorkItem` / `WorkItemReceipt` (`packages/app/src/workflow/receipt.ts:27,53`), continuation admission (`receipt.ts:265`); `outcome-unknown`/`not-started` never resume — fixture F26 (`packages/app/tests/workflow/receipt.test.ts:186`) | **CLI/service** (existing test) |

## 2. Fixture matrix and measured outcomes (R1/R2)

Machine-readable paired inputs/results: `.spur/run/d67-verification-baseline/deterministic-results.json`
(volatile run scratch per ADR-131 — this report is the durable record). Fixture definitions are
retained in the existing test workspace: `apps/cli/tests/commands/task/d67-verification-fixtures.json`,
replayed by `apps/cli/tests/commands/task/d67-verification-baseline.test.ts`
(`cd apps/cli && bun test tests/commands/task/d67-verification-baseline.test.ts`).

Measured run (2026-12-20, isolated mkdtemp fixture root, git-initialised):

- Fixture suite: **23 tests / 23 pass / 0 fail**, 86 assertions, **1373 ms** wall (`bun test` report).
- Legacy deterministic fixtures F01–F25: 25 fixtures, all `deterministic-cli`.
- F26: covered by existing `receipt.test.ts` suite. F27: `prose-only`. F28: model observation (§3).

| Fixture | Scenario | Expected | Observed |
| --- | --- | --- | --- |
| F01 | clean PASS (legacy Markdown) | PASS, exit 0 | PASS, exit 0 |
| F02 | hollow MET row (empty evidence) | PARTIAL, exit 1 | PARTIAL, exit 1 |
| F03 | UNMET requirement | FAIL, exit 1 | FAIL, exit 1 |
| F04 | unparseable answer | UNKNOWN, exit 1 | UNKNOWN, exit 1 |
| F05 | minor finding P3 in SECUA table | PASS; priority table not captured | PASS; checks[] = `[spur task check]` only |
| F06 | blocker finding P1 in SECUA table | PASS; priority table not captured (**baseline** — gap G4; task 1634 closed it: the row now projects as a blocker semantic finding and the verdict is FAIL) | PASS; checks[] = `[spur task check]` only |
| F07 | typed clean PASS via manifest | PASS, exit 0 | PASS, exit 0, no rejections |
| F08 | malformed typed cert (`{not json`) | not PASS, exit 1 | UNKNOWN, exit 1; rejection `manifest-missing; schema-version:0; missing-id:R1; missing-id:AC1` |
| F09 | cert without attempt manifest | not PASS, `manifest-missing` | FAIL; rejection `manifest-missing; foreign-ref:test:fixture test name; missing-proof:AC1` |
| F10 | stale tree (tracked file changed) | not PASS, `tree-changed` | FAIL; rejection includes `tree-changed` |
| F11 | cross-run cert (other runId) | not PASS, `manifest-missing` | FAIL; rejection `manifest-missing` |
| F12 | foreign `test:` reference | not PASS, `foreign-ref` | FAIL; rejection includes `foreign-ref` |
| F13 | valid ref, irrelevant content | PASS (provenance-only) | PASS |
| F14 | unknown + missing row ids | not PASS, `unknown-id` + `missing-id` | FAIL; rejection includes both |
| F15 | MET test row without refs | not PASS, `missing-proof` | FAIL; rejection includes `missing-proof` |
| F16 | red gate | FAIL token, exit 1, findings | FAIL, exit 1, findings include `packages/foo/src/x.ts:12` |
| F17 | green gate + unchanged tree | PASS receipt; reuse skips commander | PASS; `check.reused` logged; **1** gate invocation across two `run` calls + `status` |
| F18 | deferred tier | token never PASS | `FAIL` token in the fixture root (never `PASS`) |
| F19 | all-MET verdict + red gate | two independent artifacts, no fold | verdict artifact `PASS`, gate token `FAIL` coexist |
| F20 | batch mixed + NOT-STARTED | PARTIAL, NOT-STARTED excluded | PARTIAL, exit 0 |
| F21 | batch PASS + NOT-STARTED | PASS | PASS, exit 0 |
| F22 | batch all NOT-STARTED | UNKNOWN | UNKNOWN, exit 0 |
| F23 | terminal re-audit / force | `skipped/DONE`, `runnable/FORCE` | `skipped/DONE`; `runnable/FORCE` |
| F24 | record Testing; done guard | Testing written; self-inconsistent PASS refused | `Testing written`, status `testing`; `task update done` refused with `artifact is self-inconsistent — stored aggregate PASS contradicts rows (computed FAIL)` |
| F25 | stale feature proof | exit 1, `L4.feature-receipt-missing` | exit 1; codes `[L4.feature-receipt-missing]` |
| F26 | interrupted host work item | `outcome-unknown` refused | pinned by `packages/app/tests/workflow/receipt.test.ts:186` (refuses `failed/not-started/outcome-unknown/contract-violation`) |
| F27 | fix policies (none/blockers-first/all, successful + exhausted) | prose-only | no deterministic CLI surface; policy text only (`references/verify-remediation.md:12-40`) |
| F28 | healthy-path legacy direct invocation | model observation | see §3 |

### 2.1 Step counts and gate invocations (R2)

| Measurement | Value | Source |
| --- | --- | --- |
| Deterministic fixture gate invocations | F17 = 1 command run for two `gate run` calls + one `gate status` (receipt reuse) | `deterministic-results.json` `F17.gateCommandInvocations` |
| Deterministic fixture model calls | 0 (all fixtures are CLI-only) | test harness |
| Fixture suite elapsed | 1373 ms (23 tests) | bun test report |
| Token / cost of deterministic fixtures | `unavailable` — CLI fixtures make no model call and the test runner reports no token data | — |
| Historical incident (task 1632) | recorded as **observed history only**: the 1632 verification incident (re-verified in `docs/tasks6/1632_support-per-job-scheduler-enable-switches.md:122-131` — 14,820 tests PASS, feature A2 `--verify` receipt `run_3958a0f5-…`) is not replayable as a deterministic model outcome | report text |

## 3. Legacy direct invocation — actual model observations (R2)

Three isolated fixture roots (`legacy-fixtures/run-{1,2,3}`, one per observation) each hold: a `wip`
task `0001` with one requirement (`R1`), one criterion (`Scenario: adds two numbers (req: R1)`), a
`Solution`/`Design`/`Plan`, a committed implementation commit `feat(0001): add thing` adding
`src/thing.ts` and `tests/thing.test.ts` (bun test green), a git repo with `.spur/` ignored.

Each run dispatched the legacy direct skill (Mode: verify, default flags) through a native
`sp-super-reviewer` subagent against the source-local CLI.

| Obs | Run | Child run id | Final verdict | Verdict artifact | CLI commands (reported) | Wall to completion (approx, concurrent) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M1 | run-1 | `3677936c-ca7f-4d31-b7c5-dbc0dfa981d5` | PASS | `.spur/run/0001-verdict.json` written (R1 MET; AC MET/test; checks `spur task check`, `evidence-rule-pass`) | 9 `spur` CLI + 1 `bun test` | ≈2 min | gate skipped (`reuse:false, reason:missing`, fixture declares no gate command); `task record` ticked the R1 box, AC checkbox left unchecked (G10) |
| M2 | run-2 | `a3029043-903c-480f-9800-34cc417056c2` | PASS | written (same row shape) | not self-counted in report; CLI steps visible: gate run (retry), gate status, verdict, record | ≈3 min | Step 3 `git diff-tree` loop returned empty on the root commit ⇒ scope fell back to `git show --stat` (G11); first gate `--cmd "$SP self exec check"` walked up to the parent repo because the fixture sits inside the repo tree, failed on unrelated files, then `--cmd "bun test"` PASS + `status {"reuse":true,"reason":"ok"}` |
| M3 | run-3 | `9dfaebb4-7a6a-48dd-84c9-d3eb78ed657c` | PASS | written (R1 MET; AC MET/test; 2 passing checks) | 6 `spur` CLI + 1 `bun test` | ≈4 min | gate `--cmd 'bun test'` PASS; `record` wrote Testing + Review; `task check --strict-core` PASS with one L4 advisory (`feature_id` missing); AC checkbox unchecked (G10) |

Fan-out window (all three, parallel): started `2026-12-20T11:09:16Z` → completed `2026-12-20T11:13:08Z` (**232 s** wall). Per-child exact elapsed: `unavailable` (the run receipt carries no per-child start/end); completion order was run-1 → run-2 → run-3.

Every observation: **Verdict PASS**, requirements/AC MET with pasted executable evidence (`bun test` 1 pass / 0 fail), no SECUA findings, `Shippable: N/A (no feature context, fix policy none)`, terminal status left at `wip` (no `--next`).

Measurement gaps, stated explicitly:

- **Tokens / cost of the legacy runs**: `unavailable` — the pi subagent run receipt reports wall
  time and tool counts, not provider token/cost telemetry.
- **Model identity**: the child agent inherits the host session's configured model; the run did not
  expose a per-child model id, so model identity is recorded as the agent name
  (`sp-super-reviewer`) + host session model, not a pinned provider version.
- **Deterministic vs actual**: the deterministic fixtures (F01–F26) measure the CLI operations the
  skill calls; they are **not** model observations. Only §3 is an actual model run, and only for
  the healthy path. Red-gate, exhausted-remediation and interrupted-host scenarios are
  deterministic fixtures only.

## 4. Seam / ownership audit (R3)

Confirmed reusable owners and confirmed gaps, mapped to the downstream D67 tasks.

| # | API / operation | Owner (`file:line`) | Status | Downstream |
| --- | --- | --- | --- | --- |
| S1 | Quality gate mode dispatch + receipts | `apps/cli/src/commands/task/gate.ts:8`; `packages/app/src/services/quality-gate.ts:1821,495,1466` | **Reusable**: tree-digest receipt, bounded modes, `DEFERRED` incremental token, receipt reuse | 1634/1635 consume; no change needed for standalone proof (read-only) |
| S2 | Attempt-bound manifest capture | `apps/cli/src/commands/task/verdict.ts:192`; `task-review-evidence.ts:149` | **Reusable**: attempt reset (clears stale certs), gate receipt + named test entries | 1634/1635 consume |
| S3 | Typed review certification | `task-review-evidence.ts:294` (`validateTypedReview`), `task-verdict.ts:100` (`finalizeVerdictRows`) | **Reusable**; confirmed gaps G1, G2 below | 1634 owns the combined-result seam |
| S4 | Legacy Markdown derivation | `task-verdict.ts:51` (`deriveVerdict`) | **Reusable** compatibility path; drops semantic findings (G4) | 1636 keeps it as fallback |
| S5 | Record / Testing projection | `apps/cli/src/commands/task/record.ts:17`; `task-record-ops.ts:33` | **Reusable**: Testing writer, fallback-only Review, durable mirror, re-record idempotent | 1635/1636 consume |
| S6 | Done guard | `task update <wbs> done` transition re-evaluates the persisted artifact (`self-inconsistent` refusal, F24) | **Reusable**, but inconsistent with `task check --as done` (G5) | 1634/1635 |
| S7 | Preflight quick readiness | `spur task preflight <wbs> --operation verify [--force]` | **Reusable** admission (`DONE` skip, `FORCE` run) | 1636 command adapter |
| S8 | Batch aggregation | `apps/cli/src/commands/task/verifyall-aggregate.ts:10`; `task-verdict.ts:590,616` | **Reusable** deterministic rollup, NOT-STARTED exclusion | 1636 keep contract |
| S9 | Host work-item receipts | `packages/app/src/workflow/receipt.ts:27,53,265`; `host-executor.ts:22,33,144` | **Reusable**: outcome vocabulary, confined-file checks, expectFiles | 1635/1637 consume |
| S10 | Feature readiness + receipt | `spur feature check <id> --as done --strict` / `--verify` | **Reusable** (F25) | 1636 shippable gate |
| G1 | Authoritative **combined** certification | no single CLI operation folds verdict rows + independently observed gate status; F19 shows `verdict=PASS` beside `gate=FAIL` | **Confirmed gap** — in the pipeline the fold is YAML shell (`config/workflows/task-pipeline.yaml:678-815` review state); outside it the skill prose owns it | **1634** (shared certifier seam) |
| G2 | `checks[]` projection from typed certs | `TypedReviewCert.checks` is parsed (`task-review-evidence.ts:63,173`) but never projected into `VerdictCheck[]` (`validateTypedReview:294` returns only `typed-review-rejected`) | **Confirmed gap** — semantic finding severities cannot enter certification | **1634** |
| G3 | Finding severity vocabulary | `VerdictCheck` has `severity?: 'blocker'\|'major'\|'minor'\|'advisory'` (`task-record.ts:70`) but no CLI input path sets it (typed rows have no severity field; Markdown `| Check \| Status \|` has none) | **Confirmed gap** — severity exists only in the rendered Review table (`task-record.ts:696-710`) | **1634/1635** |
| G4 | SECUA priority table not parsed | `extractChecks` (`task-verdict.ts:427`) recognises only `\| Check \| Status \|` / `\| Name \| Status \|` tables; the legacy `\| Priority \| Dimension \| Location \| Finding \|` table never reaches `checks[]` (F05/F06) | **Confirmed gap** — a P1 blocker row in a Markdown answer leaves the artifact PASS | **1634/1636** (legacy compatibility must not launder blockers) |
| G5 | Done guard vs `task check --as done` | the `done` transition refuses a self-inconsistent artifact (F24) while `spur task check <wbs> --as done` reports `pass: true` for the same tree/artifact | **Confirmed inconsistency** — two gates, two verdicts | **1634** |
| G6 | `feature check --verify` receipt lifecycle | F25 shows a done linked task still needs a current `feature-latest` receipt (`L4.feature-receipt-missing`); `--verify` runs the declared verification command and records the bound receipt | **Reusable**, no gap; `--verify` was not executed in the fixture root (no project gate there) — coverage deferred to 1637 | 1636/1637 |
| G7 | Fix-policy surface | `--fix none\|blockers-first\|all` exists only as skill prose (F27); no CLI selector, no deterministic repair budget | **Confirmed gap** | **1635** (policy routes in the workflow) |
| G8 | `spur workflow eval` comparator | `packages/app/src/workflow/pipeline-eval.ts:885-902` invokes `workflow run <pipeline> --vars {wbs, profile, spurBin}` on a seeded task — an **equivalent-YAML comparator**, not a driver for the legacy direct skill | **Scope decision**: reuse only for equivalent workflow comparison; the legacy direct skill is measured separately (§3) as `docs/design/workflow-owned-verification.md:43-46` requires | 1637 paired evaluation |
| G9 | Host item receipts | `receipt.ts:265` refuses non-`done` outcomes, wrong run/state, missing `expectFiles`, empty owned sections | **Reusable**, no gap (F26) | 1635/1637 |
| G10 | AC checkbox tick from a legacy Markdown verdict | `task record` ticks the `R<n>` requirement box but leaves the `Scenario: … (req: R1)` AC box unchecked (M1/M3): the derived AC id strips the `(req: R1)` suffix (`Scenario: adds two numbers`) while `parseChecklist` aliases only `AC<n>`/`R<n>`-prefixed lines (`task-review-evidence.ts:214`) | **Confirmed gap** — standalone verify leaves an open AC box on the task line; the `done` gate then requires a manual flip | **1634/1636** |
| G11 | Scope recipe root commit | SKILL.md Step 3's `git diff-tree --no-commit-id --name-only -r <c>` returns empty on a root commit (needs `--root`); the model fell back to `git show --stat` (M2) | **Confirmed defect in the legacy recipe** | **1637** paired evaluation notes |

### Scope decisions (R3)

1. **No new evaluator.** The baseline reuses `bun test` + existing CLI verbs; the retained fixtures
   live in the existing test workspaces (`apps/cli/tests/commands/task/`), not a new harness.
2. **Legacy vs workflow evidence stay separate.** Deterministic CLI fixtures and the model-run
   observations in §3 are labelled separately; no comparative performance claim is made here (1637
   owns the paired evaluation).
3. **The four confirmed missing seams (G1, G2/G3/G4, G5, G7)** are the input to task 1634 (shared
   run-bound evidence + gate operation seam) and 1635 (workflow + policy routing). This task ships
   no workflow or engine change.

## 5. Reproducibility

```bash
# Deterministic fixtures (from the baseline commit, apps/cli workspace)
(cd apps/cli && bun test tests/commands/task/d67-verification-baseline.test.ts)
# Result artifact when .spur/run/d67-verification-baseline/ exists in the repo root:
#   .spur/run/d67-verification-baseline/deterministic-results.json

# Receipt-contract fixture (existing suite)
(cd packages/app && bun test tests/workflow/receipt.test.ts)

# Legacy direct invocation (per isolated fixture root, §3)
cd <fixture-root> && bun <repo>/apps/cli/src/index.ts task verdict 0001 --from-answer ...   # CLI steps the skill ran
```

Artifacts and digests:

| Artifact | Location | Durable? |
| --- | --- | --- |
| Fixture definitions | `apps/cli/tests/commands/task/d67-verification-fixtures.json` | yes (tracked) |
| Fixture replay | `apps/cli/tests/commands/task/d67-verification-baseline.test.ts` | yes (tracked) |
| Deterministic results | `.spur/run/d67-verification-baseline/deterministic-results.json` | scratch (ADR-131); values transcribed in §2 |
| Legacy fixture roots (3) | `.spur/run/runall-d67-ffd0/legacy-fixtures/run-{1,2,3}` | scratch; per-run verdict artifacts summarised in §3 |
| Historical incident evidence | `docs/tasks6/1632_support-per-job-scheduler-enable-switches.md:122-131` | yes (tracked) |
