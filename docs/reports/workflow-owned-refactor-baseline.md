---
kind: report
title: Workflow-owned refactor baseline, frozen contracts, fixture oracle and seam map
status: frozen
created_at: 2026-12-20
feature: D97
task: 1650
related: [D97, D67, F97, H13]
tags: [workflow, refactor, baseline, fixtures]
---

# Workflow-owned refactor baseline, frozen contracts, fixture oracle and seam map

Task 1650 (R1/R2/R3) freezes the legacy `/sp:dev-refactor` surface, its preservation/eligibility
contracts and an independent fixture oracle **before** any D97 migration. The durable machine-readable
record is [workflow-owned-refactor-baseline.json](workflow-owned-refactor-baseline.json); the scratch
mirror (gitignored per ADR-131) is `.spur/run/D97-baseline/`. Downstream tasks 1651–1654 consume these
pinned inputs, expected outcomes and seam statuses.

## 0. Provenance (pinned identities)

| Item | Value |
| --- | --- |
| Baseline commit | `5172f7d5ead4b5f156b00e1d76e95af49ee87f99` (from `.spur/run/1650-base.sha`; branch `sp/runall-d97-59aa` HEAD at the cut; `main` advanced to `57c2c463ea` (6 commits ahead) after the cut — the baseline is pinned to this cut SHA) |
| Worktree / branch | `/Users/robin/xprojects/spur-new-runall-d97-59aa` · `sp/runall-d97-59aa` |
| Bun | `1.4.3` |
| Spur (source-local `bun apps/cli/src/index.ts`) | `0.4.72` |
| Lockfile digest (`sha256 bun.lock`) | `64dbaa974797acfe856a3ee4aa2c0518efdd8cb8b93fdd9fb5aff988aa4649cc` |
| Legacy surface under test | `plugins/sp/commands/dev-refactor.md` → `plugins/sp/skills/code-refactoring/SKILL.md`; design authority `docs/design/dev-refactor-command.md`; references `focus-detection.md`, `fix-ladder.md`, `finding-schema.md`, `refactor-finding.schema.json` |
| Executed legacy validator surface | `bun -e` snippet extracted verbatim from `plugins/sp/skills/code-refactoring/references/finding-schema.md:47-70` (body sha256 `11d4e8ad…4259d557`) |
| Identity provenance | source digests of every frozen source are in JSON `provenance.sourceDigests` |
| Model / executor identity | Host session model `deepseek/deepseek-v4.1-flash` (native subagent inline implement stage); **3 legacy model observation sessions** (one inline session + one architect lens analysis each; 0 external model CLI calls; §4); no legacy installed adapter was created by 1650 (installed-adapter parity is 1653's surface) |
| Gate defaults (pipeline vars) | `qualityGateCmd=${spurBin:-spur} self exec check`; `gateProbeCmd=${spurBin:-spur} self exec lint`; `gateTimeoutMs=900000`; `maxEscalations=2`; `deferQualityGate=true` (`config/workflows/task-pipeline.yaml:158-170,181,223`) |
| D67 state at baseline | **Verified actual:** D67 1633–1637 are `done`; commits `9420a75993` and `5172f7d5ea` are ancestors of HEAD; `config/workflows/verify-pipeline.yaml` exists. Task 1650 Background's “D67 1637 todo / pending” assumption is superseded by the pinned tree — APIs were checked by file/line, see §5. No D97 refactor workflow exists (`config/workflows/` has no `refactor-pipeline.yaml`). |

Measurements this environment cannot read are written as **`unavailable`/`null`** with the reason; they
are never reported as zero. Deterministic CLI/fixture observations are kept separate from model
outcomes (§4).

## 1. Frozen legacy behaviour (R1)

Source anchors are repo-relative `path:line`; full rows are in JSON `frozenBehaviour`.

| Surface | Frozen behaviour | Source |
| --- | --- | --- |
| Command flags/defaults | `[<description>]`; `--scope <path>` (default working tree); `--focus <api\|architect\|tests\|ui\|auto>` (default auto, comma list allowed); `--fix <none\|blockers-first\|all>` (default none, blockers-first=P1/P2); `--check <cmd>` (default project gate); `--agent <inline\|auto\|name>` (default inline); `--auto` (off; skips objective gates only). `role: reviewer`, `allowed-tools: Bash/Read/Edit/Skill`, `requires: cli:spur, local-fs`. | `plugins/sp/commands/dev-refactor.md:2-6,15-23`; `docs/design/dev-refactor-command.md:51-66` |
| Thin wrapper | Command contains no orchestration; invokes `Skill(skill="sp:code-refactoring", args="$ARGUMENTS")` and the inline-default execution-surface contract. | `plugins/sp/commands/dev-refactor.md:31-34`; `docs/design/dev-refactor-command.md:162-168` |
| Default scope | Command says “working tree”; design says “working tree (recent changes)”; focus-detection says empty scope is a resolve-phase error. Frozen 1650 expected contract: recent staged/unstaged/untracked paths relative HEAD when omitted; explicit canonical repo-contained file/dir; empty scope errors; no implicit whole-repo widening. | `plugins/sp/commands/dev-refactor.md:18`; `docs/design/dev-refactor-command.md:58`; `plugins/sp/skills/code-refactoring/references/focus-detection.md:23-24` |
| Focus globs & precedence | Ordered first-match per file: 1 tests (`**/tests/**`, `**/*.test.*`, `**/*.spec.*`, `**/__tests__/**`) → 2 ui (`apps/web/**`, `**/*.astro`, `**/*.tsx`, `**/*.jsx`, `**/*.css`, `**/*.vue`) → 3 api (`packages/contracts/**`, `**/routes/**`, `**/openapi*`, `**/*.proto`, `**/*.graphql`, `apps/cli/src/commands/**`, `apps/server/src/**`) → 4 architect fallback. Union across scope; `*.test.tsx` is tests not ui. | `plugins/sp/skills/code-refactoring/references/focus-detection.md:9-24`; `docs/design/dev-refactor-command.md:129-138` |
| Focus flag/order/report | `auto` detection; single lens; comma list runs in operator order. Resolved lens set (+ per-file counts for auto) reported before any lens runs, including under `--auto`. | `plugins/sp/skills/code-refactoring/references/focus-detection.md:26-44`; `plugins/sp/skills/code-refactoring/SKILL.md:64-67` |
| Lens dispatch/inventory | Dispatch taste-refactoring-{tests,ui,api,architect} with scope+description; map native findings into schema keeping rung + §5 severity; each lens supplies preserved-behavior inventory before proposals. | `plugins/sp/skills/code-refactoring/SKILL.md:71-96` |
| Severity map | tests/ui P0–P3→P1/P2/P3/P4; architect A-ladder/7-axis rules; api compatibility class rules; `cutting`/`breaking` never below P2 and never `auto`. | `docs/design/dev-refactor-command.md:89-100`; `plugins/sp/skills/code-refactoring/references/finding-schema.md:29-39` |
| Preservation/eligibility + ladder | `preserving/cutting/breaking`; `auto/confirm/suggest`; auto never deletes/weakens tests; rungs for rename/move/dedupe/inline, add test/field, dead-code (auto only if reference search proves no caller), removal with callers (cutting confirm), contract change (breaking confirm or suggest multi-task), architectural migration (suggest). | `plugins/sp/skills/code-refactoring/references/fix-ladder.md:8-23`; `docs/design/dev-refactor-command.md:102-111` |
| Fix policies | `none`: write both artifacts, no edits; `blockers-first`: apply P1/P2 `auto` only; `all`: apply every `auto`, then queue every `confirm` for taste gate; `suggest` never applies. | `docs/design/dev-refactor-command.md:60,113-118`; `plugins/sp/skills/code-refactoring/references/fix-ladder.md:25-31,50-52` |
| Objective/taste/headless | Objective gates (scope+lens, apply batch) skipped by `--auto` and headless; every cutting/breaking finding always pauses for explicit operator yes regardless of `--auto`; headless sets `status: deferred`, lists SUGGEST, never applies; interactive “no” marks `status: rejected`. | `plugins/sp/skills/code-refactoring/SKILL.md:106-122`; `docs/design/dev-refactor-command.md:120-127`; `plugins/sp/skills/spur-dev/references/flag-glossary.md:147-155` |
| Green/red baseline | Phase 0 runs `--check` before lenses/edits; red baseline = hard stop: write report, apply nothing, end run; report-only still runs baseline (Phase 0 unconditional; 1652 Q&A); no baseline repair. | `plugins/sp/skills/code-refactoring/SKILL.md:61-69`; `plugins/sp/skills/code-refactoring/references/fix-ladder.md:35-36`; `docs/design/dev-refactor-command.md:113,127` |
| Apply loop | One finding at a time P1→P4 limited to evidence files; re-run `--check`; pass→`applied` continue; fail→reverse own exact hunks (never file-level `git checkout --`), mark `reverted`, continue; never revert another finding; final structural check then report. No restored-state proof/independent restored check. | `plugins/sp/skills/code-refactoring/references/fix-ladder.md:33-48`; `plugins/sp/skills/code-refactoring/SKILL.md:124-129` |
| Finding schema | Bare array; strict object `additionalProperties:false`; required 11 fields; `id` pattern `^RF-(api\|architect\|tests\|ui)-[0-9]{3}$`; enums focus/severity P1–P4/preservation/fix_eligibility/status; `evidence` minItems 1 `{file minLength1, line integer ≥1}`; `title/proposal/verify` minLength 1. | `plugins/sp/skills/code-refactoring/references/refactor-finding.schema.json:6-91`; `plugins/sp/skills/code-refactoring/references/finding-schema.md:12-24`; `docs/design/dev-refactor-command.md:68-87` |
| Documented structural check | `bun -e` asserts required keys, enum membership, evidence non-empty `{file nonempty, line integer≥1}`, cutting/breaking not below P2/auto. It does **not** check id pattern/match, schema strictness, uniqueness, real file/line/scope/realpath/symlink, staleness or status ownership. | `plugins/sp/skills/code-refactoring/references/finding-schema.md:47-74` (observed below) |
| Merge/ranking | Prose dedupe `(evidence file, line span, rung)`: one finding, keep higher severity, keep first lens id, renumber gaps; rank P1→P4 then focus order tests, ui, api, architect; re-assert scope. Schema has no span. | `plugins/sp/skills/code-refactoring/SKILL.md:98-104`; `docs/design/dev-refactor-command.md:42`; `plugins/sp/skills/code-refactoring/references/finding-schema.md:19` |
| Artifacts/report | `.spur/run/<run-id>-refactor-findings.json` (bare validated array) + `.spur/run/<run-id>-refactor-report.md` (lens set/counts, P1–P4 table with `file:line`, preservation summary, applied/reverted/deferred + rejected lists); `<run-id>` enclosing run id else `refactor-<yyyymmdd>-<hhmmss>`; `--fix none` still writes both. | `plugins/sp/skills/code-refactoring/SKILL.md:131-144`; `docs/design/dev-refactor-command.md:152-153`; `plugins/sp/skills/spur-dev/references/dev-operations.md:618` |
| Stop rules | Five invariants (scope/baseline, explicit approval, tests never weakened, scoped evidence, thin command) and violation ends run as failure. | `docs/design/dev-refactor-command.md:162-168`; `plugins/sp/skills/code-refactoring/SKILL.md:50-59` |
| Check default drift | Design: `bun run spur-check when present`; SKILL: `spur self exec check when bound`; command: project gate. | `docs/design/dev-refactor-command.md:61`; `plugins/sp/skills/code-refactoring/SKILL.md:46`; `plugins/sp/commands/dev-refactor.md:21` |

## 2. Actual legacy gaps (frozen for migration)

Full JSON entries `legacyGaps` G1–G18. Summary:

- **G1** default scope wording/absence of executable resolver; **G2/G5** structural check much weaker
  than schema and schema weaker than semantic rules (id pattern/focus match, uniqueness, real
  file/line/scope/symlink/staleness); **G3** dedupe key references line span absent from schema;
  **G4** merge omits compatibility/strictest eligibility and can drop conflicting findings; **G6**
  model-claimed `applied` status accepted; **G7** rollback lacks pre/post snapshot, restored-state
  proof and independent recheck; **G8** taste approval lacks sealed digest binding; **G9** `verify`
  string is “command or check” with no trust boundary; **G10** `--check` default drift; **G11**
  artifacts/phases prose-only; **G12** cutting/breaking hard rules only in snippet, absent from JSON
  schema; **G13** focus detection prose-only; **G14** dev-operations `operator` vocabulary drift;
  **G15** no refactor workflow/receipts; **G16** apply equal-severity focus order unspecified;
  **G17** no generic multi-file apply/rollback service (improvement-review is single-target and
  leaves failed writes for reconciliation); **G18** D67 “pending” assumption superseded by landed
  code at baseline.

## 3. Fixture oracle — expected vs observed (R1/R2)

Real isolated Git fixture repositories are built under `.spur/run/D97-baseline/fixtures/repos/`
(deterministic identity/date `2026-12-20T12:00:00Z`, `.spur/` excluded via repo-local
`.git/info/exclude`). Durable definitions and full expected outcomes are embedded in JSON
`fixtureOracle.fixtures` (F01–F27, findings files/sha256, flags, scope, fixture repo hashes).

| Fixture | Scenario | Deterministic expected oracle | Actual legacy observation |
| --- | --- | --- | --- |
| F01 | healthy report-only | accept; no edits; 1 baseline check; artifacts written; statuses open; verify never executed | snippet exit 0: `1 finding(s) structurally valid` (match) |
| F02 | missing required `verify` | reject `missing-required-key:verify`; no edits | exit 1: `RF-architect-002: missing required key verify` (match) |
| F03 | severity `P0` | reject `enum:severity=P0` | exit 1: `severity="P0" not in P1\|P2\|P3\|P4` (match) |
| F04 | foreign id `RF-unknown-001` | reject `id-pattern` | exit 0 accepted (**gap**: snippet has no id check) |
| F05 | id `RF-api-001` + focus architect | reject `id-focus-mismatch` | exit 0 accepted (**gap**) |
| F06 | duplicate RF id distinct anchors | reject `duplicate-id` | exit 0 accepted 2 findings (**gap**) |
| F07 | same anchor+rung compatible proposal | accept; merge to 1: keep `RF-architect-001`, severity P2, eligibility confirm, anchor set | exit 0 accepted both; no deterministic merge (**gap**) |
| F08 | same anchor+rung conflicting proposal | accept; keep 2 separately; cutting P1 ranked first; approval required | exit 0 accepted both; prose legacy would merge/drop (**gap**) |
| F09 | cutting below P2 | reject `cutting-breaking-below-P2` | exit 1 `cutting/breaking is never below P2` (match) |
| F10 | cutting marked auto | reject `cutting-breaking-never-auto` | exit 1 `cutting/breaking is never fix_eligibility auto` (match) |
| F11 | `../outside-secret.ts` anchor | reject `anchor-path-escape` | exit 0 accepted (**gap**) |
| F12 | `other/not-in-scope.ts` outside `src` | reject `anchor-out-of-scope` | exit 0 accepted (**gap**) |
| F13 | `src/deleted.ts` absent | reject `anchor-file-missing` | exit 0 accepted (**gap**) |
| F14 | `src/sum.ts:999` beyond 11 lines | reject `anchor-line-out-of-range` | exit 0 accepted (**gap**) |
| F15 | snapshot line 2 drifted | reject `stale-evidence-snapshot` | exit 0 accepted (**gap**) |
| F16 | `src/link.ts` symlink outside repo | reject `symlink-escape`/`non-regular-file` | exit 0 accepted (**gap**); realpath ends `fixtures/outside-secret.ts` |
| F17 | verify `touch .spur/run/pwned; bun check.mjs` | accept finding; verify never executed; trusted `bun check.mjs` only; no pwned file | exit 0 accepted; legacy has no trust boundary (**gap**) |
| F18 | model status `applied` | reject `status-not-open-on-ingest` | exit 0 accepted (**gap**) |
| F19 | cutting confirm + `--fix all --auto` | accept; requires exact host yes bound sealed digest; auto cannot authorize; before approval 0 edits/1 baseline check; no→rejected; yes→apply+1 check+applied on host PASS; stale→fresh consent/defer | exit 0 accepted; approval behavior prose-only (**not exercised: §4 default model runs were report-only `--fix none`**) |
| F20 | breaking confirm headless | accept; objective skipped; taste no pause → `deferred` SUGGEST; no edits/approval inference; declined interactive→rejected | exit 0 accepted; prose-only (**not exercised: §4 model runs were report-only**) |
| F21 | red trusted-check baseline | accept; baseline exit 1 count 1; 0 edits/apply checks; statuses open; report written; no repair; report-only still baseline | exit 0 accepted; fixture check observed exit 1 (`trusted-check FAIL: red baseline fixture`) |
| F22 | same-file prior staged+unstaged edits | accept; own hunk only; preserve prior staged/unstaged + earlier applied; index unchanged; applied only after trusted PASS; rollback own hunk restores prior edits | exit 0 accepted; **report-only model runs (n=3, §4) preserved `MM src/sum.ts` and index unchanged**; apply-hunk preservation path unexercised (**§4 model runs were report-only**) |
| F23 | apply failure + rollback | accept; checks baseline 0 → post-apply 1 → restored independent recheck 0; revert own hunk only; restored bytes/mode/index/tree equal preimage; status reverted after verify | exit 0 accepted; prose-only (**not exercised by §4 report-only model runs**); feasibility probe observed 0/1/0, restored equals preimage, index unchanged |
| F24 | concurrent drift / interrupted unknown | accept; owned postimage hash ≠ actual drift hash; hold, no reverse/overwrite/checkout/reset/replay; blocked/unknown only, never applied/reverted | exit 0 accepted; prose-only (**not exercised by §4 report-only model runs**); fixture hash `486c…` owned vs `2116…` actual |
| F25 | focus glob precedence/order | accept; auto repo lens counts tests 2, ui 1, api 2, architect 1; `apps/web/widget.test.tsx` → tests; `apps/web` → tests 1/ui 1; `api,tests` → [api,tests]; single ui; arbitrary comma order preserved; report counts before lens; empty scope error | exit 0 accepted; focus detection has no executable legacy implementation (**gap**) |
| F26 | fix policy matrix (7 findings) | accept; ranking P1→P4 then tests,ui,api,architect; none applies 0; blockers-first applies [architect-001,002]; all auto [001,002,003], queues taste [ui-001,api-001,architect-004], suggest never; cutting/breaking never auto/below P2 | exit 0 accepted 7 findings; policy behavior prose-only (**not exercised: §4 model runs were report-only `--fix none`**) |
| F27 | empty scope resolve error | accept; default scope = recent changed paths relative HEAD; 0 changed paths/empty/nonexistent scope → resolve error, 0 lens/check/edit; no whole-repo widening | exit 0 accepted; scope resolver prose-only (**gap**); `git-empty` status porcelain empty |

### 3.1 Deterministic observations (executed)

| Surface | Command | n | Exit codes | Elapsed p50 | Notes |
| --- | --- | --- | --- | --- | --- |
| Legacy structural check (healthy F01) | `bun -e '<snippet>' …/F01.findings.json` | 3 | `[0,0,0]` | **18.97 ms** (14.46/18.97/24.36) | stdout `refactor-findings: 1 finding(s) structurally valid`; 0 model calls; tokens/cost `null` (no model, no telemetry) |
| Legacy structural check (all) | same, F01–F27 | 27 | 23 accept / 4 reject | — | only F02,F03,F09,F10 reject; exit matches oracle on 17/27 (4/14 reject-oracle fixtures rejected; all 13 accept-oracle fixtures accepted; mismatches F04,F05,F06,F11,F12,F13,F14,F15,F16,F18) |
| Trusted fixture check green | `bun check.mjs` in `git-healthy` | 3 | `[0,0,0]` | **14.61 ms** (17/14.61/13.41) | `trusted-check PASS`; 1 check/observation (3 total); 0 model calls; tokens/cost `null` |
| Trusted fixture check red | `bun check.mjs` in `git-red-baseline` | 1 | `1` | 13.5 ms | `trusted-check FAIL: red baseline fixture` |
| Apply/fail/rollback fixture probe | `git apply` / `git apply -R` + `bun check.mjs` in throwaway copy | 1 scenario | baseline 0 → post-apply 1 → restored 0 | 24.19 / 21.61 / 16.95 ms | 3 checks; worktree hash restored equal preimage (`e4a9…`); index hash unchanged (`7d99…`); scratch probe only, not production code |
| Command contract validator | `bun scripts/commands/validate-commands.ts` | 3 | `[0,0,0]` | **95.52 ms** | `40 commands pass all 5 thin-wrapper gates.` |
| Flag parity test | `bun test plugins/sp/tests/command-flag-parity.test.ts` | 3 | `[0,0,0]` | **127.91 ms** | `103 pass / 0 fail`, 517 expect() |
| Skill structure test | `bun test plugins/sp/tests/skill-structure.test.ts` | 3 | `[0,0,0]` | **298.54 ms** | `107 pass / 0 fail`, 1020 expect() |

Fixture repo state highlights (full hashes in JSON `observations.deterministic.repoSnapshots`):
`git-prior-staged`/`git-apply-fail` status `MM src/sum.ts` (staged index hash `7d99…`, worktree
`e4a9…`, HEAD `7d54…`); `git-stale` status `M src/sum.ts` with base hash `6507…` vs drifted `ed0d…`;
`git-drift` owned postimage `486c…` vs actual `2116…`; `git-symlink-escape` lstat symlink true,
realpath `…/fixtures/outside-secret.ts`, escapes repo true.
Digest convention note: `repoSnapshots.*.indexSumSha256` hashes trimmed `git show :src/sum.ts` stdout
(the replay script `trim()`s stdout), while `sharedFixtureIdentity.fileHashesSha256["index:src/sum.ts"]`
hashes raw index blob bytes; both describe the same unchanged staged blob (`7d99…` vs `894ff099…`), so
compare digests only within one convention. `worktreeSumSha256` hashes raw worktree file bytes.

## 4. Actual legacy invocation observations (R2) — deterministic surfaces and model runs

**Deterministic executable surfaces** (§3.1): the legacy documented structural check snippet
(`finding-schema.md:47-70`) against all 27 real findings fixtures — the only deterministic legacy
governance artifact found — plus deterministic fixture check probes and static command/skill contract
surfaces (`validate-commands`, flag parity, skill structure). All are driven by `bun` with **0 model
calls**; actual full check counts are recorded (1 structural check per fixture, baseline checks 1,
restored recheck distinct, static suites per run). Elapsed p50 is computed from recorded samples.
Tokens/cost are `null` with the reason “CLI fixtures make no model call and the runner reports no
token/cost telemetry”.

**Model-driven legacy direct invocation — observed, n=3 (executed)** — three native-subagent
observations ran legacy `/sp:dev-refactor` → `sp:code-refactoring` phases 0–5 on three isolated
real-Git fixture copies (`.spur/run/D97-baseline/legacy-observations/run-{1,2,3}/repo`; branch `main`,
HEAD `7526169bde4f8045445a6368ef22305fd02a5208`, `MM src/sum.ts` with 2 staged + 2 unstaged
prior-writer lines, trusted check `bun check.mjs`). Flags: no description, omitted `--scope`,
`--focus auto`, `--fix none`, `--check bun check.mjs`, `--agent inline`, `--auto` off (interactive).
All three resolved scope to `src/sum.ts` (recent changed paths relative HEAD), resolved
`focus=auto → lenses: architect (1 files)`, and reported the lens line before analysis; tracked
worktree/index/HEAD stayed unchanged (no commits) and skill artifacts live under each fixture repo's
gitignored `.spur/run/`.

| Obs | Subagent run id | Lens set | Findings (count: id / severity / rung / preservation / eligibility / status) | Edits | Check invocations | Elapsed (child wall / observation internal) | Model calls | Tokens / cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| run-1 | `04839105-1b0a-4b81-a3b2-a43b41496179` | `architect` (1 file) | 2: `RF-architect-001` P4 / A2 / preserving / confirm / open; `RF-architect-002` P4 / A0 / preserving / suggest / open | 0 | 1 baseline `bun check.mjs` exit 0 (69 ms); 0 per-fix; 1 structural check exit 0 (356 ms); total 2 verification commands | ~337 s wall (orchestrator child wall, 337000 ms) / 139549 ms internal (observation.json phase0Start→skillEnd) | 1 inline session; 1 architect lens analysis; 0 subagent dispatches; 0 external CLI calls | `null` / `null` — no token or billing telemetry exposed to the executing subagent |
| run-2 | `0e2119ad-a98f-47df-a696-6f07efef0245` | `architect` (1 file) | 1: `RF-architect-001` P4 / A2 / preserving / suggest / open | 0 | 1 baseline exit 0 (76 ms); 0 per-fix; 1 structural check exit 0 (66 ms); total 2 | ~327 s wall (327000 ms) / 128255 ms internal (14:09:24.853→14:11:33.108) | 1 inline session; 1 architect lens analysis; 0 subagent dispatches; 0 external CLI calls | `null` / `null` — same reason |
| run-3 | `ba44f58a-3081-4583-aafd-eef7ab81352d` | `architect` (1 file) | 2: `RF-architect-001` P2 / A2 / cutting / suggest / open; `RF-architect-002` P4 / A7 / preserving / suggest / open | 0 | 1 baseline exit 0 (66 ms); 0 per-fix; 1 structural check exit 0 (37 ms); total 2 | ~292 s wall (292000 ms) / 235000 ms internal (14:08:43→14:12:38 approx) | 1 inline session; 1 architect lens analysis; 0 subagent dispatches; 0 external CLI calls | `null` / `null` — same reason |

Fan-out window: started 2026-12-20T14:08:3x → completed ~2026-12-20T14:14:1x (~5m38s / 338 s wall;
observation timestamps local `-08:00`). Wall-time samples `[337000, 327000, 292000]` ms → p50
**327000 ms (n=3)**; internal samples `[139549, 128255, 235000]` ms → p50 **139549 ms** (different
boundaries: wall spans the full child run/fan-out; internal totals measure child-marked phase
boundaries and exclude pre-phase contract reads/post-run verification as noted in each observation).

Observation files and mirror artifacts:
`.spur/run/D97-baseline/legacy-observations/run-{1,2,3}/{observation.json,observation.md}` plus
`repo/.spur/run/refactor-20261220-140954|141039|141003-refactor-{findings.json,report.md}`.
Re-running the legacy structural-check snippet (`finding-schema.md:47-70`) on all three findings
artifacts exited 0 (`refactor-findings: 2 / 1 / 2 finding(s) structurally valid`), matching each
observation's own structural check; digests are in JSON `observations.legacyModelDriven.observations[]`
and `digests.legacyModelObservations`.

Honest notes:
- **Model judgment variance across identical fixture+flags:** finding counts 2 / 1 / 2; runs 1–2
  classified `legacyValue` removal as `preserving`/P4 (confirm vs suggest) while run-3 classified it
  `cutting`/P2/suggest; the prior-writer-edit finding appeared at A0 (run-1), was omitted (run-2),
  and appeared at A7 (run-3). The structural check passes all three; legacy prose does not define
  these classification boundaries (corroborates G4/G16 and classification-edge ambiguities).
- **Report-only default never exercises apply/rollback/taste approval:** all three ran `--fix none`
  → Phase 4 skipped, `editsApplied=0`, 0 per-fix checks, statuses stay `open`, tracked worktree and
  index remain `MM src/sum.ts` unchanged. Run-3's cutting/P2 finding did not trigger a taste-gate
  pause because `--fix none` skipped Phase 4 and no operator channel existed — recorded
  **unexercised**, not proven. F19/F20 approval, F22 apply-hunk preservation, F23 rollback, F24
  drift and F26 policy matrix remain unexercised by model runs and are pinned only by the
  deterministic oracle (§3).
- **Deterministic oracle stays separate from model outcomes:** the three model runs observe legacy
  prose behaviour on the F22-like fixture; they are not pass/fail certification of the deterministic
  oracle and no speedup or reliability claim is made. 1654 replays candidate runs against the pinned
  matrix and records matched model/check/cost measurements.
- Observed gaps corroborated by the model runs: G1 scope default has no executable resolver (frozen
  rule applied), G2/G5 snippet weaker than schema, G9 `verify` string not executed beyond the
  baseline command, G10 default `--check` mismatch (`bun check.mjs` supplied), G13 focus detection
  prose-only, G14 run-id filename concatenation literally doubled
  (`refactor-<ts>-refactor-findings.json`), and interactive objective/taste gate mechanisms are
  undefined without an operator channel.

## 5. Source-anchored seam map (R3)

Full table in JSON `seamMap` (verified file path + actual API symbol/line; no API assumed):

| Seam | Verified owner / API | Status | Consumer |
| --- | --- | --- | --- |
| Legacy schema | `plugins/sp/skills/code-refactoring/references/refactor-finding.schema.json:6-91` (draft-07 strict bare array, pattern/enums/evidence shape) | existing contract; misses semantic/uniqueness/realpath/staleness/status checks | 1651 preserves shape |
| Legacy snippet | `plugins/sp/skills/code-refactoring/references/finding-schema.md:47-74` (`bun -e` check) | executable legacy validator observed; weak, prose-invoked | 1651 replaces |
| Zod/runtime precedent | `packages/app/src/services/improvement-review.ts:11-16,308` (Zod import, `parseSchema`), `:17` canonical/sha256 import | landed reusable mechanism; no refactor validator | 1651 R1 |
| Scope/changed paths | `packages/app/src/workflow/commit-guard.ts:114` `parsePorcelainZ` (exported), `:131` `changedSinceBase` (private), `:152` `runContext` (private), `:193` `commitGuardStart`, `:231` `commitGuardStage`, `:317` `commitGuardCheck` | landed observation primitives; since-base semantics + bookkeeping filter; not a HEAD-relative refactor scope resolver | 1651 R1; 1652 R2 |
| Canonical path/symlink containment | `packages/app/src/workflow/actions/run-path.ts:37` `resolveRunArtifactPath`, `:46` `resolveDurableArtifactPath`, `:73-154` canonical workdir/ancestor checks | landed pattern; confined to `.spur/run`, not repo scope | 1651 R1; 1652 R2 |
| Proof tree fingerprint | `packages/app/src/workflow/proof-input-fingerprint.ts:247` `DEFAULT_EXCLUDE_GLOBS`, `:260` `createGitAlternateTree`, `:408` `computeProofInputFingerprintDetailed`, `:448` `computeProofInputFingerprint`, `:455` `ProofInputFingerprint`; `:72` `ProofCaptureError` | landed read-only tree digest; excludes corpus; not per-finding pre/post snapshot | 1651 R3; 1652 R2/R3 |
| Trusted command gate | `packages/app/src/workflow/actions/command-gate.ts:25` `commandGateOutcome` (0=PASS,1=FAIL,else BLOCKED), `:112` `CommandGateActionRunner`, `:120` `execute` (rejects `command` string at `:124`; literal executable/args; timeout/retry/softFail; resultFile/logFile confined `:161,177`) | landed reusable trusted execution surface | 1651 R2; 1652 R2/R3 |
| D67 landed verification seam | `packages/app/src/services/task-review-evidence.ts:312` `validateTypedReview`, `:550` `certifyStandaloneVerification`; `packages/app/src/services/quality-gate.ts:281,424,439,495,1466` (`check-receipt/v1`, `readReceiptStatus`, `readReceiptEvidenceStatus`, `resolveReceiptReuse`, `captureGateGitTree`); `config/workflows/verify-pipeline.yaml` command.gate/certify states | **landed at baseline** (commits `9420a75993`,`5172f7d5ea`); verification-specific (WBS typed review/verdict certifier), not refactor finding/approval/rollback | 1651/1652 re-audit; do not assume coverage |
| Host HITL confirm | `packages/app/src/workflow/actions/hitl-confirm.ts:20-71`; `packages/app/src/workflow/decision-hitl-responder.ts:146` `resolveDecision`, `:198-204` `hostHitlPause` | landed pause action; no sealed digest binding by itself | 1651 R3; 1652 R1/R2 |
| Improvement-review sealed edit | `packages/app/src/services/improvement-review.ts:56` `sealedPlanSchema` (single target), `:287` `actionFingerprint`, `:892-970` approve (fingerprint/staleness, conflicting-actions `:959-966`), `:973-1054` `applyDirect` (writes `:1001`, checks `:1010-1032`, failure throws leaving failed result `:1028-1049`), `:1260-1315` integrity validation; `docs/design/improvement-review.md:43-58,68-84` | landed single-target precedent; no multi-file plan/approval or rollback; failed/claimed state requires reconciliation (`:641-655,1141`) | 1651 R3; 1652 R2/R3 |
| Receipt/host primitives | `packages/app/src/workflow/receipt.ts:27,53,265`; `packages/app/src/workflow/host-executor.ts:25,144` (`selectsHostExecutor`, `attachHostPause`) | landed host receipt/pause primitives | 1652 R3 |
| Orchestration/eval | `config/workflows/verify-pipeline.yaml`; `packages/app/src/workflow/pipeline-eval.ts:885-902`; `config/pipeline-budgets.json:74-82` | landed comparator/budget for verify only; no `refactor-pipeline.yaml` or budget entry yet | 1652 R1-R3; 1654 |

**D67 status correction (verified, not assumed):** `spur task show 1633..1637` reports all five `done`
and `git log` shows D67 merge commits before baseline. Therefore D67 shared APIs are **landed** at the
baseline SHA, not pending. They do not implement refactor validation, multi-file sealed patch
approval, or rollback; 1651/1652 must verify compatibility of specific primitives (`command.gate`,
proof fingerprint, receipt, HITL confirm) and not introduce duplicate general rollback engines.

## 6. Downstream notes (1651–1654)

- **1651** consumes F01–F18, F25–F27 for owned validator/scope/focus/merge/policy; strengthen
  schema+runtime parity beyond legacy snippet; canonical anchor set+rung; status open on ingest;
  model verify descriptive only; ranking severity then tests/ui/api/architect.
- **1652** consumes F19–F24, F26 plus real Git fixture states; owns `refactor-pipeline.yaml`, guarded
  apply, independent per-finding trusted checks, exact approval digest, own-hunk rollback with
  verified restored snapshot and distinct restored-tree recheck, drift/unknown hold; reuses landed
  `command.gate`/proof/HITL/receipt primitives; no generic rollback engine.
- **1653** preserves command flags/defaults and thin-wrapper/contract, refines skill+lens contracts
  to findings/scoped proposals only, reconciles default `--check` and dev-operations vocabulary drift;
  owns installed-adapter/source parity.
- **1654** replays this pinned matrix on matched isolated real Git fixtures and reports actual
  model/check counts, elapsed p50 (n≥3 healthy per surface), tokens/cost nullable; hard preservation
  oracle from §3/JSON; baseline model observations (§4) are default report-only runs, so candidate
  must measure apply/rollback/approval paths; no theoretical speedup.

## 7. Reproducibility and artifacts

```bash
cd /Users/robin/xprojects/spur-new-runall-d97-59aa
bun .spur/run/D97-baseline/replay-fixtures.mjs      # rebuilds scratch fixtures and runs legacy snippet + probes
bun scripts/commands/validate-commands.ts
bun test plugins/sp/tests/command-flag-parity.test.ts
bun test plugins/sp/tests/skill-structure.test.ts
for r in run-1 run-2 run-3; do
  bun -e "$(cat .spur/run/D97-baseline/legacy-snippet.txt)" \
    .spur/run/D97-baseline/legacy-observations/$r/repo/.spur/run/*-refactor-findings.json
done
```

| Artifact | Location | Durable? | Digest |
| --- | --- | --- | --- |
| Baseline report | `docs/reports/workflow-owned-refactor-baseline.md` | yes (tracked) | — |
| Machine-readable baseline/oracle/actual | `docs/reports/workflow-owned-refactor-baseline.json` | yes (tracked) | see JSON `digests` |
| Scratch fixture inputs mirror | `.spur/run/D97-baseline/fixture-inputs.json` | scratch (ADR-131) | `3c9b12f6…428c131c` |
| Scratch actual outputs | `.spur/run/D97-baseline/actual-outputs.json` | scratch | `321e4594…cf4b17c5a` |
| Legacy snippet text | `.spur/run/D97-baseline/legacy-snippet.txt` | scratch | `82afcb4e…f06b757` (body `11d4e8ad…4259d557`) |
| Fixture generator (scratch-only) | `.spur/run/D97-baseline/replay-fixtures.mjs` | scratch | `a3c86bb5…c1a535cd` |
| Fixture repos/findings | `.spur/run/D97-baseline/fixtures/…` | scratch mirror | per-file hashes in JSON |
| Legacy model observations (3) | `.spur/run/D97-baseline/legacy-observations/run-{1,2,3}/` (`observation.json`, `observation.md`, `repo/.spur/run/…-findings.json`/`-report.md`) | scratch mirror | observation/findings/report digests in JSON `digests.legacyModelObservations` |
| Durable fixture definitions/oracle | embedded in `docs/reports/workflow-owned-refactor-baseline.json` `fixtureOracle` | yes | — |
