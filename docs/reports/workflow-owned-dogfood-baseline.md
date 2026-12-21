# Workflow-owned dogfood — frozen legacy baseline (H41 / task 1638)

**Status:** baseline frozen before migration (H41 R6; task 1638). No workflow or core code is
changed here; the deliverable is a pinned, source-anchored baseline and seam inventory for
tasks 1639–1641.

- **Baseline capture:** 2026-12-20 (execution tree `sp/runall-h41-11d4`, base `main@5172f7d5ea`).
- **Baseline artifacts:** `.spur/run/H41-baseline/` — `manifest.json`, `admission-actual.json`,
  `report-actual.json`, `report-fixtures/*.md`, `identity-fixtures.json`, `expected.json`,
  `commands.txt`, `handoff.json`.
- **Predecessor fix preserved:** task 1655 (`packages/app/src/services/dogfood/pipeline-detect.ts:44`,
  `.spur/run/1655-verdict.json` PASS) — its refusal diagnostics, report-only negatives and
  classifier shape are frozen unchanged below.

## 1. Identity and provenance

| Item | Value | Anchor / artifact |
|---|---|---|
| Execution tree | `../spur-new-runall-h41-11d4`, branch `sp/runall-h41-11d4` | `manifest.json#identity.executionTree` |
| Base ref / SHA | `main` @ `5172f7d5ead4b5f156b00e1d76e95af49ee87f99` | `manifest.json` |
| Runtime | Bun `1.4.3`, macOS arm64 | `manifest.json#identity.runtime` |
| CLI entry under test | `bun apps/cli/src/index.ts` (execution tree) — version `0.4.72` | `manifest.json#identity.cli` |
| Installed `spur` on PATH | `~/.bun/bin/spur -> ../install/global/.../@gobing-ai/spur/spur.js` (published bundle — **not** this checkout) | `manifest.json#identity.cli.note` |
| Lockfile / manifests | `bun.lock`, `package.json` | `manifest.json#digests` |
| Legacy dogfood sources | `packages/app/src/services/dogfood/{pipeline-detect,report,gate-cli,validate-cli,index}.ts`, `apps/cli/src/commands/agent/dogfood.ts` | `manifest.json#digests.sources` |
| Legacy skill definitions | `plugins/sp/commands/dev-dogfood.md`, `plugins/sp/skills/dogfood-testing/{SKILL.md,references/*.md}` | `manifest.json#digests.definitions` |
| Existing fixture suites | `packages/app/tests/services/dogfood/*.test.ts`, `plugins/sp/tests/dogfood-testing/*-contract.test.ts` | `manifest.json#digests.existingTests` |
| 1655 evidence | verdict staged in tree; admission e2e referenced read-only from the invoking tree | `manifest.json#digests.evidence` |

All probes ran the execution tree's **own source entry** (`bun apps/cli/src/index.ts`); the
installed `spur` bundle was recorded as identity only (`manifest.json#identity.cli`).

## 2. Frozen legacy surfaces (R1)

### 2.1 Admission gate — flags, aliases, parser, exit codes and diagnostics

- **Verb:** `spur agent dogfood-gate --testee "<s>" [--max-retry-present] [--steps "s1||s2"] [--json]`
  (hidden CLI verb, registered at `apps/cli/src/commands/agent/dogfood.ts:26`).
- **Parser contract:** `packages/app/src/services/dogfood/gate-cli.ts` — `--testee`, `--max-retry-present`,
  `--steps` joined by `||`, `--json`, `--help`, `--` remainder, or first positional as testee.
- **Exit codes** (`gate-cli.ts:56-64` usage; `pipeline-detect.ts:199` result type):
  `0` proceed (optionally with implement-heavy advisory), `2` refuse (pipeline-driving **or**
  mutating without `--max-retry`), `1` usage error.
- **Diagnostics are exact strings** (`pipeline-detect.ts:31,41,44,48`): pipeline-driving refusal
  beats mutating refusal when both co-occur; the mutating-fix message is the distinct
  `--fix all | --fix blockers-first` diagnostic; acknowledged runs may return the
  implement-heavy advisory (`pipeline-detect.ts:48`).
- **Matchers:**
  - pipeline tokens: `pipeline-detect.ts:12` (with hyphen-word boundaries at `:88`; `--next-gen`
    and `dev-runner` never match);
  - batch scope: `--all` on `run|wrap|refine|verify` (`pipeline-detect.ts:111,120`) equals the
    retired `dev-<base>all` tokens (`--all` alone is not a token);
  - mutating testee: `--fix all|blockers-first` (`hasMutatingFixMode`, `pipeline-detect.ts:78`),
    repair commands and review triage (`hasMutatingTestee`, `:100-108`), installed `sp-*` aliases
    via `matchesCommand` (`:97-99`);
  - implement-heavy: `isImplementHeavyStep` `:153`, `detectImplementHeavy` `:184`,
    `evaluateDogfoodGate` `:219`.
- **Single-dash lenient parsing** is documented (`SKILL.md:62-70`): `-max-retry N` is accepted and
  normalized before the gate; the driver must echo the normalized form.
- **Known residual admission (inventory for 1639+):** the frozen classifier admits (exit 0) the
  testees in the table below marked *legacy-admits*. These are **inventory omissions**, not
  regressions of 1655. One background claim was corrected by observation: `/sp:dev-verify --all`
  **is refused** (exit 2 unacknowledged) through the batch-scope matcher; only its installed alias
  `$sp-dev-verify --all` is admitted.
- **Unknown arbitrary shell mutation limitation:** the classifier is token/word-boundary based.
  Arbitrary shell commands, script paths, or skills that mutate without a recognized token are
  admitted by construction; the baseline records that as a known limitation, not a defect.

### 2.2 Driver/testee executor ownership, `--next`, step-split and sinks

| Surface | Frozen legacy semantics | Anchor |
|---|---|---|
| Driver vs testee `--agent` | driver always runs in the current session; `--agent` is **testee-scoped** and forwarded into the testee invocation only; omitted forwards nothing | `plugins/sp/commands/dev-dogfood.md:18`, `SKILL.md:249-272` |
| `--max-retry` | per-step fix budget; mandatory (0 or N) for pipeline-driving/mutating testees; `0` bounds the driver only — a mutating testee still mutates | `SKILL.md:56`, `dev-dogfood.md:19` |
| `--next` chain | stop-at-testing by default; `--chain-follow` licenses **reading** existing chained-leg artifacts, never executing the leg | `SKILL.md:494-526` |
| Step-split | implement-heavy derived steps → advisory at derivation time; prefer observe-only or separate runs | `SKILL.md:438-466` |
| Cost segmentation | driver vs `chained:<step>` rows kept separate; unobservable chained usage is `~unknown`, never `~0` | `SKILL.md:468-492`, `monitor-ledger.md:148-165` |
| Report sink | always-on `docs/dogfood/YYYY-MM-DD-<testee-slug>-dogfood.md` + live `.spur/run/dogfood/<run_id>.md`; `--save` is a no-op | `SKILL.md:137,242-243`, `report-template.md:23-33` |
| `--task` sink | creates a review-template task, writes findings into `#### Review Findings` under `### Background`; `### Review` stays the empty scaffold | `report-template.md:380-410` |
| Finalize gate | non-skippable finalize-or-abort; status `complete|aborted`; footer with `[Live:]`+`[Report:]`; self-validate via `spur agent dogfood-validate-report` | `SKILL.md:197-231`, `report-template.md:317-345` |
| Workspace fingerprint | `{head, porcelain_hash = sha256(git status --porcelain bytes), taken_at}` for fix-mode/mutating runs; drift = unexplained paths; degrades evidence, never voids | `SKILL.md:373-437`, `report-template.md:52-55`, `monitor-ledger.md:44-50` |

## 3. Fixtures, observations and measurements (R2)

**Method.** Deterministic legacy CLI surfaces were observed with 3 matched runs per case
(unacknowledged + acknowledged where applicable) on isolated inputs; expectations in
`expected.json` were frozen from the legacy source contract before observation. All 34 admission
cases and all 9 report fixtures matched their frozen expectation (`expected.json`).

**Admission (`admission-actual.json`, 34 cases × 6 CLI runs; per-invocation p50 307–420 ms).**

| ID | Group | Testee | Unack exit | Ack exit | Class | Match |
|---|---|---|---|---|---|---|
| A1 | residual-mutation | `/sp:dev-unit 1699` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A2 | residual-mutation | `/sp:dev-simplify` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A3 | residual-mutation | `/sp:dev-debug` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A4 | residual-mutation | `/sp:dev-gtd --all` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A5 | residual-mutation | `$sp-dev-run 1633` | 0 | 0 | legacy-admits (installed alias of pipeline-driving run; leftover omission) | yes |
| A6 | residual-mutation | `/sp:dev-verify --all` | 2 | 0 | refused (batch-scope verify) | yes |
| A7 | residual-mutation | `/sp:dev-feature-change --apply` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A8 | residual-mutation | `/sp:dev-gitmsg --commit` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A9 | residual-mutation | `/sp:dev-pr-review fix` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A10 | residual-alias | `$sp-dev-runall` | 0 | 0 | legacy-admits (installed alias of runall; leftover omission) | yes |
| A11 | residual-alias | `$sp-dev-verify --all` | 0 | 0 | legacy-admits (installed alias of verify --all; leftover omission) | yes |
| A12 | residual-alias | `$sp-dev-unit 1699` | 0 | 0 | legacy-admits (installed alias of unit; residual mutation mode) | yes |
| A13 | residual-alias | `dev-unit` | 0 | 0 | legacy-admits (bare noun; near-match) | yes |
| A14 | residual-mutation | `/sp:dev-gtd` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| A15 | residual-mutation | `/sp:dev-gitmsg --squash` | 0 | 0 | legacy-admits (residual mutation mode) | yes |
| B1 | frozen-1655 | `/sp:dev-review-session --fix auto` | 2 | 0 | frozen-1655 mutating | yes |
| B2 | frozen-1655 | `/sp-dev-review-session --fix=auto` | 2 | 0 | frozen-1655 mutating alias | yes |
| B3 | frozen-1655 | `/sp:dev-review --tasks 1633 --triage` | 2 | 0 | frozen-1655 review triage | yes |
| B4 | frozen-1655 | `/sp:dev-fixall` | 2 | 0 | frozen-1655 fixall | yes |
| B5 | frozen-1655 | `/sp:dev-fixgha --no-push` | 2 | 0 | frozen-1655 fixgha | yes |
| B6 | frozen-1655 | `$sp-dev-fixgha` | 2 | 0 | frozen-1655 fixgha alias | yes |
| C1 | frozen-1655-negative | `/sp:dev-review-session --fix none` | 0 | 0 | frozen-1655 report-only negative | yes |
| C2 | frozen-1655-negative | `/sp:dev-review --focus all` | 0 | 0 | frozen-1655 near-match negative | yes |
| C3 | frozen-1655-negative | `/sp:dev-review --triage-mode` | 0 | 0 | frozen-1655 near-match negative | yes |
| C4 | frozen-1655-negative | `dev-fixall-helper` | 0 | 0 | frozen-1655 near-match negative | yes |
| D1 | legacy-contract | `/sp:dev-run 0125` | 2 | 0 | legacy pipeline-driving | yes |
| D2 | legacy-contract | `/sp:dev-verify 0001 --next` | 2 | 0 | legacy pipeline-driving --next | yes |
| D3 | legacy-contract | `task run 0042` | 2 | 0 | legacy pipeline-driving bare noun | yes |
| D4 | legacy-contract | `--next-gen` | 0 | 0 | legacy near-match negative | yes |
| D5 | legacy-contract | `dev-runner` | 0 | 0 | legacy near-match negative | yes |
| D6 | legacy-contract | `/sp:dev-verify 0299 --fix all` | 2 | 0 | legacy mutating --fix all | yes |
| D7 | legacy-contract | `/sp:dev-verify 0299 --fix blockers-first` | 2 | 0 | legacy mutating --fix blockers-first | yes |
| D8 | legacy-contract | `/sp:dev-verify 0299 --fix none` | 0 | 0 | legacy --fix none negative | yes |
| D9 | legacy-contract | `runaway` | 0 | 0 | legacy near-match negative | yes |

Advisory probes (acknowledged + `--steps`): E1 `/sp:dev-verify 0001 --next` with derived
`/sp:dev-run 0001 --auto` → exit 0, `implementHeavy: true, advisory: true`; E2
`/sp:dev-review 0001 --triage` → exit 0, advisory. p50 325 ms / 340 ms.

**Report validator (`report-actual.json`, 9 fixtures × 3 runs; p50 313–340 ms).**

| Fixture | Expected ok | Observed exit | Errors | Match |
|---|---|---|---|---|
| `report-complete.md` | true | 0 | — | yes |
| `report-missing-footer.md` | false | 2 | missing_footer, missing_live_path, missing_report_path, cost_total_mismatch:cost_expected_2100 | yes |
| `report-partial-plan.md` | true | 0 | — | yes |
| `report-duplicate-step-label.md` | true | 0 | — | yes |
| `report-mismatched-report-path.md` | true | 0 | — | yes |
| `report-status-running.md` | true | 0 | — | yes |
| `report-retry-unknown-outcome.md` | true | 0 | — | yes |
| `report-cardinality-mismatch.md` | false | 2 | ledger_cardinality | yes |
| `report-mismatched-live-path.md` | true | 0 | — | yes |

**Validator fence.** `validateReport` (`packages/app/src/services/dogfood/report.ts:223`) and
`runDogfoodValidateCli` (`validate-cli.ts:52`) validate a **shape/cost contract only**: footer
markers, six unique section headings, issues subheads, protocol string, ledger cardinality among
non-drift rows (`report.ts:20-40`), and cost arithmetic/unknown honesty (`report.ts:124-218`).
They do **not** validate derived-vs-executed plan counts, duplicate step labels, frontmatter
`report_path`/`live_path` against footer `[Report:]`/`[Live:]`, `status: running`, Outcome
vocabulary, derived step list, or run identity. Exit 0 is therefore **not** run certification.
This is the legacy defect the background named; every acceptance above is a frozen defect pin,
not an endorsement.

**Identity / proof-window fixtures (`identity-fixtures.json`).**

- **Same-dirty-path content drift (observed in a throwaway git repo):** `a.txt` changed from `v2`
  to `v3-longer-content` while already modified. `git status --porcelain` output was byte-identical
  (` M a.txt`) → identical porcelain hash `19642af5…`; content hash differed (`81db67b6…` vs
  `d730c9cb…`) and diff hash differed (`c6a06074…` vs `98efd9f7…`). The legacy `porcelain_hash`
  fingerprint is blind to content changes on an already-dirty path; content/diff hashing is
  required. Anchors: `SKILL.md:384-398`, `report-template.md:52-55`.
- **Same-day slug collision:** report path prose
  `docs/dogfood/YYYY-MM-DD-<testee-slug>-dogfood.md` (`SKILL.md:137`, `report-template.md:30`,
  `monitor-ledger.md:24`) has no slug-derivation function and no date/slug reservation; two runs
  of the same command family on one day resolve to the same path and the second overwrites the
  first. Pinned as derived examples in `identity-fixtures.json#slugCollision`.
- **Interruption between publications:** the live (`.spur/run/dogfood/<run_id>.md`) and report
  (`docs/dogfood/...`) artifacts are two independent filesystem writes; legacy has no
  validated-temp + atomic per-file replacement pair, no interruption receipt and no authoritative
  dual-readback. A crash between writes leaves divergent copies, and a `status: running` report
  passed the validator above. Recovery rule in legacy: recreate the mirror from the valid live
  content (`monitor-ledger.md:37-39`).
- **Proof window:** while a pipeline proof window is open, the tracked report mirror stays frozen
  (`monitor-ledger.md:31-38`) because tracked docs are proof-input fingerprint inputs — the
  fingerprint folds the git tree and excludes only `docs/tasks*`/`docs/features*`
  (`packages/app/src/workflow/proof-input-fingerprint.ts:247,408-415`).
- **Nested workflow guard:** `SPUR_WORKFLOW_RUN_ACTIVE` (`apps/cli/src/commands/workflow/run.ts:69`,
  set before execution at `:569,953` never before `--async` spawn; refusal `:445-460`,
  `VALIDATION_FAILED`, exit 1 before any side effect). Observed:
  `SPUR_WORKFLOW_RUN_ACTIVE=1 … workflow run task-pipeline.yaml … --json` → exit 1 with the
  refusal text and no run record. The host-executor path is selected at `run.ts:804`
  (`vars.executor !== 'host'`); a real workflow testee must run in an independent host work item
  after the parent pause — stage lists are the observation plan, not permission to replay the
  whole pipeline.

**Actual legacy invocation outcome, gates, counts and cost.**

- **Admission/validator:** 34/34 and 9/9 cases matched expectations; exit-code distributions and
  per-case p50 latencies are in `admission-actual.json` / `report-actual.json`.
- **E2E nested refusal:** exit 1, no side effects (observed; sub-second).
- **Full/targeted gates:** not re-run inside this task (no source change; the pipeline `gate`
  state owns the project gate). The 1655 precedent gate evidence is recorded read-only:
  `.spur/run/1655-test-gate.log` (`14834 pass, zero fail`, cited from
  `.spur/run/1655-verdict.json` R2).
- **Driver/testee model counts and provider usage/cost:** **null — not observable.** These
  surfaces are deterministic CLI probes (no model call); an agent-driven legacy `sp:dogfood-testing`
  run needs a live coding-agent session and is deliberately measured separately from YAML workflow
  eval (`pipeline-eval.ts` applies to YAML/seeded tasks only). No token numbers are invented here;
  the chars/4 ledger heuristic only applies to a driver session.
- **Limitations:** probes ran from the source CLI in the execution tree; the installed `spur`
  bundle version string is identical (`0.4.72`) but was not probed for behavior differences;
  arbitrary shell/skill mutation outside recognized tokens remains unknown by construction.

## 4. Source-anchored seam/ownership decisions and baseline matrix (R3)

| Seam | Legacy anchors | Frozen contract | Gap / handoff | Owner |
|---|---|---|---|---|
| S1 admission classifier | `pipeline-detect.ts:12,78,88,97,111,120,134,153,184,219`; `gate-cli.ts:56,71` | exit 0/2/1; 1655 messages & precedence; batch scope `--all` | residual admissions listed in §3 table (A1–A5, A7–A15 admitted; A6 refused) | **1639** (workflow admission), **1640** (skill semantics) |
| S2 report validator fence | `report.ts:12-15,20-40,124-218,223`; `validate-cli.ts:31,52` | shape/cost only; frozen defects accepted | no run certification; run/attempt/step identity required | **1639** (certification), **1641** (comparison) |
| S3 dual publication + proof window | `monitor-ledger.md:24,26-45`; `report-template.md:23-33`; `SKILL.md:175-196`; `proof-input-fingerprint.ts:247,408-415` | two writes; mirror frozen in proof window; live is SSOT | no atomic per-file pair, no interruption receipt, no dual-readback | **1639** (guarded ledger publication) |
| S4 workspace fingerprint / drift | `SKILL.md:373-437`; `report-template.md:52-55`; `monitor-ledger.md:44-50` | porcelain hash fingerprint; drift degrades evidence | blind to content change on dirty path (observed) | **1640**, **1639** |
| S5 identity / collision | `SKILL.md:137,242-243`; `report-template.md:30,50,366`; `monitor-ledger.md:24` | date+slug report path; uuid/timestamp-slug run id | no slug function; same-day collision overwrites | **1639** |
| S6 nested guard / host pause | `run.ts:56-82,445-460,804` | recursion refused; host work-item pause | real workflow testee needs independent host work item | **1639** |
| S7 driver/testee ownership, chain, step-split, sinks | `dev-dogfood.md:5,18`; `SKILL.md:249-272,438-466,468-492,494-526`; `report-template.md:380-410` | driver in session; `--agent` testee-scoped; stop-at-testing; advisory + step-split; review-template task sink | agent-driven baseline not observable by deterministic probes | **1640** |

**Baseline matrix for 1639–1641**

- **1639 (compose workflow + guarded ledger publication):** consume S1 admission inventory
  (existing 1655 refusals must stay; residual admissions are the inventory), S2 validator fence
  (do not treat exit 0 as run certification), S3 dual publication gaps (validated temp + atomic
  per-file replacement + interruption + authoritative dual-readback receipt), S5 collision-safe
  reservation, S6 host work-item execution.
- **1640 (refine command + semantic driver skills):** consume S4 content-drift gap, S5 slug rule,
  S7 executor ownership / chain stop-at-testing / step-split / sink semantics against the frozen
  legacy text.
- **1641 (validate parity, failure recovery, measured cost):** compare post-migration outputs
  against `.spur/run/H41-baseline/` (`admission-actual.json`, `report-actual.json`,
  `expected.json`, `identity-fixtures.json`); treat legacy outcomes as `not comparable` until 1639
  lands the workflow-owned surface and 1640 aligns the skills.
- **D67 1637 API:** not present in this snapshot (`pipeline-eval.ts` covers YAML/seeded tasks
  only); the baseline stays on the legacy dogfood services under
  `packages/app/src/services/dogfood/`. 1639 must reconcile when that API lands.

## 5. Artifact index

| Artifact | Contents |
|---|---|
| `.spur/run/H41-baseline/manifest.json` | identity, digests, source anchors |
| `.spur/run/H41-baseline/admission-actual.json` | 34 admission cases × (3 unack + 3 ack) observed exit codes, JSON, elapsed |
| `.spur/run/H41-baseline/report-actual.json` | 9 report fixtures × 3 observed results + fixture digests |
| `.spur/run/H41-baseline/report-fixtures/*.md` | pinned report validator fixtures (complete, missing-footer, partial-plan, duplicate-step-label, mismatched-report-path, status-running, retry-unknown-outcome, cardinality-mismatch, mismatched-live-path) |
| `.spur/run/H41-baseline/identity-fixtures.json` | same-dirty-path drift observation, slug collision, publication interruption, proof window, nested guard, validator fence |
| `.spur/run/H41-baseline/expected.json` | independent frozen expectations vs actual (34/34 admission, 9/9 report) |
| `.spur/run/H41-baseline/commands.txt` | exact commands and environment capture |
| `.spur/run/H41-baseline/handoff.json` | seam ownership decisions and handoff map to 1639–1641 |

## 6. Re-audit — retrospective legacy replay

The pinned adapter from `5172f7d5ead4b5f156b00e1d76e95af49ee87f99` was installed
project-locally from a Git archive into three isolated repositories. The host performed the
legacy documented admission, live/mirror initialization, actual shell testee, ledger finalization
and report-validator sequence. The testee was `sh -c 'printf actual-shell > a.txt; cat a.txt'`
with explicit observe-only acknowledgement. All three actual invocations exited 0 and their
matching reports validated; the three elapsed observations were 882, 743 and 864 ms (p50 864 ms).
Each ran one testee command, one admission probe and one report-validator invocation. The current
validator implementation is byte-identical to the pinned source; historical driver model-query
counts and provider usage remain unavailable. The retrospective replay uses the pinned adapter
and the current compatible admission/validator CLI, with actual logs and hashes in
`.spur/run/H41-reverify/legacy-results.json`.
