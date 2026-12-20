---
kind: design
title: "Harness surface governance"
status: accepted
created_at: 2026-08-21
updated_at: 2026-12-02
related: [G64, A9, "0613", "0614", "0617", "0625", "0670", "0693", A37]
tags: [contract, G64, plugin, cli]
---

# Harness surface governance

**Area:** the composition measures (shell actions, shell guards, agent.run), their warn and error
tiers and enforcement posture, and the script placement table with dated
operator-consent applications. The §2 table became six rows under ADR-130 (feature A9, 2026-09-28).
**Status:** authority landed (ADR-069 amendment + promotion, ADR-051 amendment); advisory tooling is
sibling tasks 0614/0615; consent record updated by task 0695 on 2026-08-27. The ADR-115 tiers in §1
are accepted (feature I21; §4 consent of 2026-09-10). The §2 `plugins/sp/scripts` row records the
ADR-065 `repo-only` sub-category of that surface (conflict-audit repair, 2026-09-15).
**Authority:** derived; ADR-069 (composition measures), ADR-115 (composition budgets, enforcement
posture), ADR-051 (surface boundary, consent gate), ADR-065 (plugin-script entrypoint contract,
cross-referenced), ADR-043 (slash-command preference). On conflict, `00_ADR.md` wins (lower number
wins on content, constitution §4.1).

---

## 1. Composition measures (ADR-069 R1–R3, ADR-115)

### 1.1 Measures

- **Unit — logical command (ADR-115):** a `shell` `command` split on newline, `;`, `&&` and `||`,
  skipping blank segments, `#` comments and bare structure tokens (`then`, `else`, `fi`, `do`,
  `done`, `esac`, `{`, `}`, `(`, `)`, `;;`). A pipeline counts once. ADR-069 split on newline and
  `;` only, so `&&` chains hid whole programs.
- **Scope:** every state-hook `shell` action (`onEnter`/`onExit`), every shell transition guard and
  every `agent.run` action of the definition being validated. The ADR-069 guard exemption ends.
- **Fix vocabulary (closed):** the five owner options recorded in
  `docs/design/workflow-shell-ownership.md` — (a) public `spur` verb, (b) application service,
  (c) least-privilege built-in action kind, (d) workflow-relative external extension,
  (e) deliberately-stays-shell exception with a `#` reason. Option (e) applies only inside the
  warn band; above a cap the program moves to (a)–(d).
- **agent.run:** a non-slash `input` is the ADR-043 preference made detectable; the fix moves the
  operation behind a centralized agent skill or slash command.

### 1.2 Tiers

| Element | Clean | Warn (advisory) | Error |
| --- | --- | --- | --- |
| `shell` action | ≤5 logical commands | 6–10 | >10, or `command` >800 chars |
| Shell transition guard | ≤3 | 4–5 | >5 |
| `agent.run` `input` | slash-led, ≤1000 chars | non-slash (severity by raw length: <200 low, ≤1000 medium) | >1000 chars, slash-led or not |
| `agent.run` output check | `expectFile` or `requireDiff` declared | neither declared | — |

Measured 2026-09-10 across the 11 shared definitions:

| Element | n | Warn | Error |
| --- | --- | --- | --- |
| `shell` action | 84 | 17 | 27 (25 by commands, 2 by characters) |
| Shell transition guard | 99 | 12 | 2 |
| `agent.run` input | 22 | 9 non-slash | 3 |
| `agent.run` output check | 22 | 7 | — |

The warn threshold (>5) was calibrated by task 0613 and frozen by task 0614 (2026-08-21).

**Ratchet.** Lowering a number changes this table, the validator constant and the taught reference
(`workflow-fit-and-tuning.md` §3) together. Raising one needs an ADR-115 amendment with measured
evidence, like a `pipeline-budgets` raise.

### 1.3 Posture (ADR-115 amends ADR-069)

1. Warn-level findings never change a `workflow validate` exit status, never block a run and are
   not in `spur-check`.
2. An error-level finding makes `workflow validate` exit 1 and fails the `spur-check`
   shared-workflow composition gate over `config/workflows/*.yaml`. The composition ladder's
   validate gate therefore stops promotion (`spur-artifact-evolution.md` §7).
3. No composition finding blocks `workflow run`, `run --dry-run` or `continue`. Findings are
   computed on the validate path only, so an adopting project's workflows keep running after an
   upgrade and surface their findings the next time they are validated.

Runtime budgets (step duration, idle gaps, cache hits) are not validate findings; `sp:spur-doctor`
judges them from step profiles ([workflow composition](workflow-composition-contract.md#composition-budgets-adr-115)).

## 2. Script placement (ADR-051 R4 amendment, ADR-130)

ADR-130 (amended 2026-11-16) governs, with the 2026-11-19 downstream-use amendment. The earlier script-absorption
migration completed in tasks 1211–1213: no skill scripts, generated app bundles, `.mjs` twins or
migration exceptions remain.

**A94 (2026-11-20) — the downstream-use test.** Retention is decided by whether a downstream Spur
project would use the behavior, not by whether a coherent shipped contract exists. Twelve script
routes moved behind existing nouns and one new config form appeared:

| Noun | Verbs |
| --- | --- |
| `builder` | `bundle-plugins`, `emit-board-types`, `emit-migration-sql`, `check-deps` (scoped by the new `builder.dependencyScope` key), plus the generalized `build-binaries --entry` / `verify-pack --require` |
| `rule` | `check-shims`, `certify-coverage`, `check-coverage-cert` |
| `workflow` | `eval`, `promote-check`, `promote-evaluate`, `promote-resolve` |
| `agent` | `doctor-hosts` |

Two config shapes carry behavior that used to be code: `builder.dependencyScope: string[]` (globs;
empty skips the dependency checks) and the `builder.actions.<name>` parallel form
`{parallel: string[], graceMs?}`, which `spur self exec <name>` supervises (per-child process groups,
bounded SIGTERM→SIGKILL). The sp-plugin contract gates stay repository fixtures; their generic form
is Superskill's.

| Surface | Hosts | Selection condition |
| --- | --- | --- |
| `apps/cli/src/commands` (+ `packages/app`) | public `spur` verbs; the logic lives in `packages/app` | a Spur **end user** runs it on any Spur-managed project, or it reads/validates/mutates Spur's own nouns (task, feature, workflow run, history, self). Placed under the **owning existing noun**; each new noun, verb or flag needs the consent gate (§3–4). A new noun additionally records why no existing noun can own the action |
| `scripts/commands` | irreducible repository tooling and bootstrap entrypoints | Source generators, repository policy/fixture orchestration, and minimal source-build entrypoints needed to avoid a self-build cycle. Build/package/release behavior with a coherent shipped contract belongs to `builder`; machine setup/readiness belongs to `self`. Existing routes remain until their replacement is proven. Tests/fixtures follow the owning workspace. Reusable noun queries/rules are application-owned even when this repo is the only caller; repository policy may compose those services. DB reads open through `packages/domain` (`openExistingDb`) and query through a domain function — no raw DB adapter |
| `package.json` scripts | repo-wide developer entrypoints | a **repo developer** invokes it by name (`bun run …`); it composes existing binaries, adds no logic, and its name is the contract |
| `plugins/sp/scripts` | registered hook entries only (`hooks/<id>.ts`, next row) | nothing else: no skill, command or pipeline scripts, helpers, tests, `.mjs` twins or manifest. Skills, commands, agents and workflows call the installed `spur` CLI; a missing CLI contract goes through the consent gate (§3–4), never a new script |
| `plugins/sp/hooks` | the `hooks.json` registry | `hooks.json` only. Pi renders it through superskill's native Pi hook adapter; the plugin-owned `pi/guard-extension.ts` is retired (2026-10-15). No hook entries: one would shadow the staged entry on native installs, and staged targets never receive this tree (2026-10-15, superskill ADR-039) |
| `plugins/sp/scripts/hooks` | registered host hook entries | one authored entry per registered hook identity, `<id>.ts`; an entry may serve several events. It normalizes host input and delegates. Installed hooks run through `superskill hook run sp <id>`, which finds this path on every target: it is in the native plugin tree, and staged installs place it at `.agents/scripts/sp/hooks/`. An entry prints nothing on allow, or one decision object. The hook-script exception to the scripts row: no manifest row or `.mjs` twin. Helpers/cores belong in lib, unit tests/fixtures in `plugins/sp/tests` |
| `plugins/sp/lib` | plugin-local helpers and justified local hook cores | pure skill helpers, shared transport helpers and ADR-129 bounded capture/guard cores may live here, including a substantial core extracted from one entry for a clear adapter boundary. A trivial single-use helper stays inline. No application behavior hidden here to pass an entry LOC check; no generated app bundles; no corpus parsing or DB access. Nothing outside the plugin imports lib at runtime |
| `plugins/sp/tests` | plugin unit tests and fixtures | owns hook, extension and skill-helper tests, including behavioral-eval judge/fixtures. Live evaluation runner is repository tooling, opt-in, outside normal gates (`scripts/commands/skill-eval.ts`, task 1175). No eval surface ships: the corpus sits under `plugins/sp/tests/evals` and the packager prunes `tests/`/`evals/` |

### 2.1 Decision procedure and exception boundary

1. Is it still needed? Check runtime registrations, imports, package scripts and installed consumers before
   deleting it. Test-only references can mean an obsolete implementation or a legitimate fixture; inspect both.
2. Does it implement reusable task, feature, workflow, history, self, projects or builder behavior? Put the
   implementation in `packages/app`, reuse existing services and invoke an existing owning-noun contract.
   A missing public contract requires a concrete operator consent brief before implementation, including flags,
   hidden commands, output/error changes and compatibility. `--auto` on a planning pipeline is not that consent.
3. Does it require irreducible source generation, repository policy or test fixtures? Keep only that portion
   in scripts. Under ADR-130's 2026-11-16 amendment, build/package/release behavior with a coherent shipped
   contract belongs to `builder`, and machine setup/readiness belongs to `self`; source inputs alone do not
   establish an exemption. Retain a minimal first-binary bootstrap and source entrypoints when needed to avoid
   self-build cycles. Existing routes remain until their caller-complete replacement is proven. The
   [A93 proposed contract and inventory](concrete-spur-self.md) defines the migration, not shipped availability.
4. Is it host-event translation or immediate local guard/capture? Hook entry → plugin lib core. Preserve
   ADR-129 standalone capture, redaction, bounded execution and error policy without requiring a CLI round-trip
   per tool event. This is a named runtime exception, not permission to implement task/feature policy locally.
5. Is it skill-specific argument/host translation? The skill prose calls the existing `spur` contract directly;
   if none fits, step 2's consent brief applies. There is no plugin script tier. Config holds declarative
   inputs, not executable domain evaluators.

Generated app bundles and ADR-065 twins are retired (task 1213); do not reintroduce either as a way to run app
code inside the plugin. Superskill owns adapter generation; never hand-edit emitted adapters.

The audited migration is recorded in [the consolidation plan](../plans/2026-10-11-harness-script-consolidation.md).
This accepts placement policy, not any public CLI expansion or premature removal of working runtime paths.

### 2.2 Enforcement and migration

**Current enforcement (any finding fails; no baseline or exception registry):**

| Check | Runs in | Covers |
| --- | --- | --- |
| `sp-script-placement` (`script-contract-check --placement-only`) | every recommended pre-check | 250 LOC hook-entry budget; DB-driver import and corpus-path literal in plugin scripts/hooks/lib (lib has no line budget — a line count is a review trigger, not an architecture test); raw DB driver in `scripts/commands` (2026-10-16); `scripts/commands` basename clashing a public noun; hook layout (task 1173) |
| `bun run script-contract-check` | `spur-check-feature` | hook-only `plugins/sp/scripts` (task 1213); one authored entry per registered identity, no shadow entry under `hooks/`; no `@gobing-ai/*` value import in plugin scripts/hooks/lib; no retired script invocation (`bun plugins/sp/scripts/…`, script-path probes, `superskill script path`) in shipped commands/skills/agents/README or `config/workflows` |

A small entry is not proof of correct ownership, and import checks cannot classify behavior: review still
applies the §2 table, especially to helpers added to lib and to new `scripts/commands` modules.
Retain strict corpus, test, verification and standalone correctness gates; do not restore the removed
host-wide gate lock or add a lock manager. SQLite busy retries and corpus allocation locks are separate concerns.

## 3. Consent record (ADR-051 R5 amendment, feature A3)

Operator consent granted 2026-08-20 for the feature's six public-surface changes:

| Change | Task | Surface shape |
| --- | --- | --- |
| `spur self` noun (aggregates `init`/`migrate`/`serve`/`status` legacy standalone verbs) | 0616 | new public noun |
| `spur builder` noun (`bump-ver`, `drop-tags` promoted from spur-dev) | 0617 | new public noun |
| `--fix` on `spur task check` / `spur feature check` | 0619 | new flag on existing verbs |
| `spur workflow show` (mermaid FSM renderer) | 0620 | new public verb |
| `spur agent doctor` AUTH-column removal | 0621 | observable-output change of existing verb |
| `workflow validate` composition advisory output | 0614 | observable-output change, advisory-only (ADR-069 R3) |

Each landing task cites this record; none re-litigates the gate. The 2026-08-16 amendment precedent
(consent gate covers observable output changes of existing verbs) applies to rows 5–6.

**No-further-promotion rule (0617).** The `spur builder` noun is **frozen at exactly the two
promoted verbs** (`bump-ver`, `drop-tags`) — this consent record is scoped to that pair and to
nothing else. No additional `spur-dev` verb may be promoted onto `builder`, and no further
spur-dev → public-noun promotion of any kind may ride this record. Every future promotion needs
its **own** consent-gate entry (audience + surface + justification) exactly like the rows above;
without one, the command stays internal under `scripts/commands/`.

**Amendment (2026-10-15, script absorption PR-7).** Owner decision Q1 of
`docs/plans/2026-10-14-spur-script-absorption.md` (no new nouns) is the consent-gate entry for a
third `builder` verb: `spur builder pr <op>` (audience: the `/sp:dev-pr-review` spine and its
operator; surface: the eight PR-review ops of the retired `plugins/sp/scripts/pr-reviewing.ts`;
justification: plugin scripts may only be thin wrappers, and the ops are release-adjacent repo
plumbing). `builder` is now frozen at `bump-ver`, `drop-tags`, `pr`.

**Amendment (2026-10-15, script absorption PR-9).** Owner decision Q5 of the same plan is the
consent-gate entry for a fourth `builder` verb, `spur builder publish <dir> [--otp]` (audience: the
`publish.yml` release job and a local maintainer; surface: the retired `scripts/commands/publish.ts`
— workspace/catalog range resolution, `build:bundle`, `npm publish --access public`, manifest
restore; justification: publishing is release plumbing and the CI job should call the shipped CLI,
not a repo script), and for the read-only `--check` flag on `bump-ver` (the retired
`check-marketplace-version` pre-publish guard). `builder` is now frozen at `bump-ver`, `drop-tags`,
`publish`, `pr`.

**Amendment (2026-10-16, feature A951).** The operator's feature-A951 ask ("add one more CLI
`spur builder show-branches`") is the consent-gate entry for a fifth `builder` verb, read-only
branch topology (audience: the operator's daily branch triage and the `/sp:dev-pr-review status`
mode; surface: a new public verb — base-relative per-branch fork point, commits ahead/behind, the
contained flag (`ahead == 0`), last commit, worktree binding, and optional `gh pr list`
pull-request state, rendered as `markdown` (default; summary table plus one condensed mermaid
`gitGraph`), `json` (the raw `BranchTopology` object) or `text`; justification: nothing in Spur
reported branch relationships — 26 of 31 `origin/*` branches had 0 commits ahead of `main` on
2026-10-16 — so the report replaces ad-hoc `git log --graph` reads, and it never writes a ref,
a config entry, the index or a worktree). Rejected shapes recorded at the gate: a bare `branches`
noun, a full-history gitGraph, and a `--prune` flag. `builder` is now frozen at `bump-ver`,
`drop-tags`, `publish`, `show-branches`, `pr`.

**Amendment (2026-10-16, feature A951 — flat `pr-<verb>` verbs).** The operator's feature-A951 choice
of four flat verbs over a `pr` sub-noun (task 1219) is the consent-gate entry for replacing the
`pr <op>` pass-through with `spur builder pr-status`, `pr-check`, `pr-open` and `pr-review`
(audience: the operator's daily PR loop, the `sp:pr-reviewing` skill and the `/sp:dev-pr-review`
spine; surface: four new public verbs, each composing the absorbed ops — status+collect,
preflight+hygiene, push+ensure, request+wait+collect — with only its own flags plus `--json` and
`--status-file`, its documented verdict words (`PASS|WARN|BLOCK|FAIL`, `FOUND|CREATED|FAIL`,
`CLEAN|FINDINGS|PENDING|FAIL`) and the unchanged exit contract `0 ok · 1 usage · 2 hard failure ·
3 wait timeout` where exit 3 is `PENDING`, never a failure; justification: `pr [argv...]` was a raw
pass-through with `allowUnknownOption`, so per-op help did not exist and typos were silently
accepted, and the sequencing now lives once in `runPrVerb`, which lets `pr-review.yaml` shrink from
eight states to four and drop the `prSince`/`prHead` `file.read.into-var` plumbing; D66 task
1251 then deleted that four-state definition outright — see
[workflow-consolidation.md](workflow-consolidation.md) — which does not disturb the consent
recorded here, whose subject is the verb set). Rejected shapes
recorded at the gate: eight `pr <op>` Commander subcommands (adds a command layer), eight flat
`pr-<op>` verbs (noisy `builder --help`, eight consent rows), and deleting `pr` immediately
(installed plugin copies in other projects may still call it). `spur builder pr <op>` stayed
registered but **hidden** for one release; task 1290 removed it. `builder` was frozen at `bump-ver`,
`drop-tags`, `publish`, `show-branches`, `pr-status`, `pr-check`, `pr-open`, `pr-review`; A93
(2026-11-16, row below) extended the set with `build-cli`, `build-server`, `build-binaries`,
`bundle-config`, `bundle-web` and `verify-pack`; A94 (2026-11-20, §2 block) then moved
`bundle-plugins`, `emit-board-types`, `emit-migration-sql` and `check-deps`
behind the same noun, so the registered set is the table below — the prose above is history, the
table is the key set.

### Frozen builder verb set

One row per verb **registered** under `spur builder`, with the entry that consented to it. This
is the machine-readable half of the record: `plugins/sp/tests/cli-surface-parity.test.ts` asserts
set equality in both directions against the live commander registration, so a verb that lands
without a row here — or a row naming a verb that no longer exists — fails the suite. Adding a
builder verb means adding its row in the same change.

| Verb | Consent entry |
| --- | --- |
| `build-cli` | A93 (2026-11-16, §4 row) |
| `bundle-config` | A93 (2026-11-16, §4 row) |
| `bundle-web` | A93 (2026-11-16, §4 row) |
| `bundle-plugins` | A94 (2026-11-20, §2 block) |
| `emit-board-types` | A94 (2026-11-20, §2 block) |
| `emit-migration-sql` | A94 (2026-11-20, §2 block) |
| `verify-pack` | A93 (2026-11-16, §4 row) |
| `build-server` | A93 (2026-11-16, §4 row) |
| `build-binaries` | A93 (2026-11-16, §4 row) |
| `check-deps` | A94 (2026-11-20, §2 block) |
| `bump-ver` | 0617 (§3 row); `--check` added by PR-9 (2026-10-15) |
| `status` | feature A861 (2026-12-18, operator feedback on Settings; task 1631) |
| `drop-tags` | 0617 (§3 row) |
| `publish` | PR-9 (2026-10-15, §3 amendment) |
| `show-branches` | A951 (2026-10-16, §3 amendment) |
| `pr-status` | A951 flat `pr-<verb>` amendment (2026-10-16); replaced PR-7's `pr <op>` |
| `pr-check` | A951 flat `pr-<verb>` amendment (2026-10-16); replaced PR-7's `pr <op>` |
| `pr-open` | A951 flat `pr-<verb>` amendment (2026-10-16); replaced PR-7's `pr <op>` |
| `pr-review` | A951 flat `pr-<verb>` amendment (2026-10-16); replaced PR-7's `pr <op>` |

## 4. Subsequent consent applications

| Date | Task | Public change | Granted scope and reason |
| --- | --- | --- | --- |
| 2026-08-21 | 0625 | `spur feature refresh` adds `--all`; a bare invocation now exits 2 unless `--feature <id>` is supplied | Require an explicit one-feature or all-feature breadth token. The A3 wrap-up's bare refresh rewrote unrelated D3/D5/D6/E5 rosters, so implicit global mutation is no longer an acceptable default. |
| 2026-08-27 | 0695 | `spur workflow show` adds `--format <mermaid\|todo>` (mermaid stays default; `todo` is a declared-step checklist projection) and `--json` (machine envelope for both formats) | Extend the existing read-only `show` verb for feature D7 per the idea-evaluation gate. Rejected shapes recorded at the gate: a boolean `--todo` flag and a separate `spur workflow todo` verb (flag-not-action); no output caching. |
| 2026-08-29 | 0719 | New root-level global option `--no-logo` (feature A31): listed once in top-level help, accepted before or after nested noun/verb tokens; suppresses only the startup ASCII logo. Exact-token `--json`/`--quiet`/`--silent` auto-suppression preserved and made explicit via the `shouldRenderBanner()` composition-root seam | Give scripts and agents an explicit decoration opt-out without forcing machine mode. Observable-output change is limited to the startup banner: no verb signatures, JSON envelopes, exit codes, or command-owned banners change. |
| 2026-09-10 | 0822, 0826 | `spur workflow validate` adds a finding `level` (`warn`/`error`) and the measure kinds `shell-chars`, `guard-lines`, `agent-run-chars` and `agent-run-output`, and exits 1 on any error-level finding; `bun run spur-check` gains the shared-workflow composition gate | Make the ADR-115 caps enforceable at authoring time. Warn stays advisory; an error-level finding fails validate and the gate but never blocks a run. Operator consent 2026-09-10 (feature I21). |
| 2026-09-12 | 0846, 0847 | `spur projects migrate [path]` — new verb under the existing `projects` noun. `--dry-run` (default; previews and writes nothing) previews the conversion; `--apply` converts the single resolving `agent.team.<id>` roster to `.spur/fleet.json` (backup of a differing prior file, then an atomic write); `--json` for both modes. Exit `2` when conflicts block the run | Convert legacy team rosters and generated specs to project fleet declarations with verbatim spec-id preservation (feature G64). End-user audience on any Spur-managed project; no other noun owns config-plus-spec conversion. Rejected shapes recorded at the gate: a top-level `spur self migrate` noun (collides with the hidden `self migrate` alias; `spur self migrate` owns SQL schema migrations) and a `spur fleet` noun (0835 already rejected one). Operator consent granted in the G64 runall session. |
| 2026-09-13 | 0848 | `spur agent start <spec-id>` and `spur agent stop <spec-id>` (new verbs); `--assignee <spec-id>` on `spur task update` (new flag); `spur agent list --specs` merges live run status from the server (observable-output change; new `--server <url>` flag on that verb) | Give every `spur team` capability a home under its owning noun before the noun retires (feature G64, R1/R6), so no function is deleted with the command. `agent` owns spec process lifecycle; `task` owns task frontmatter. Rejected shapes recorded at the gate: keeping a `spur team` noun with fewer verbs, and a new `spur fleet` noun (0835 already rejected one). Operator consent granted in the G64 runall session. |
| 2026-09-14 | G64 cutover (dev-idea direct cleanup) | `spur team` noun removed (all six verbs; `team-noun-retired` shim deleted); `spur agent create`, `agent edit` and `agent delete` removed; `spur agent loop` hidden from `--help` and its legacy `--agent <id>` addressing dropped (`--spec <id>` only) | Close the G64 cutover: every team capability already had an owning-noun home (0848), and specs are materialized from the fleet declaration at serve start, so CLI spec authoring was a second, unvalidated write path. `loop` is supervisor-internal (`SupervisorService` spawns it with `--spec`). Operator consent granted in the 2026-09-14 dev-idea evaluation. |
| 2026-09-15 | 0856 | `spur projects migrate [path]` (and its `--dry-run` / `--apply` flags) removed — the 2026-09-12 grant above is superseded; `spur projects migrate` is now an unknown command with no shim or alias | The verb existed only to convert an `agent.team` roster into `.spur/fleet.json`, and G65 retires both carriers: `agent.team` is deleted by 0857 and the fleet is declared under `agent.fleet`. No registered project carries a roster to convert, so the conversion has no subject and a tombstone would be unobservable surface. `spur task migrate` and the hidden `spur self migrate` alias are different verbs and stay. Operator consent granted in the 2026-09-14 G65 idea-eval. |
| 2026-09-17 | 0892 | `spur agent usage` — new verb under the existing `agent` noun. `--dry-run` (prints would-be executor changes; writes nothing), `--source <name>` (default `codexbar`), `--json`. One run-once pass: capture provider usage, record `owner: quota` availability observations, drain them through the single availability writer; an external scheduler (cron/launchd) owns invocation — `spur self serve` never runs it (asserted by test) | Refresh executor availability from provider quota data per `session-pinned-dispatch.md` §3.4 (feature B6): one run-once command instead of a serve-side poller, per the no-hidden-automation posture. Rejected shape recorded at the gate: `spur agent doctor --refresh-usage` (doctor is read-only readiness; mutation belongs to an explicit producer verb). Operator consent granted at the B6 design approval, 2026-09-17 (ADR-051). |
| 2026-09-23 | 0930 | `spur workflow trace` adds `--timeout <ms>` (requires `--follow`; positive-integer milliseconds, else `VALIDATION_FAILED`): a non-terminal run at the deadline — including the `Run not found` retry window — stops the follow with one checkpoint line naming run id + last observed status and exits 1; the run is never cancelled or relaunched | Give batch drivers/watchers one caller deadline per watch (`spur workflow trace <run-id> --follow --timeout 600000`), replacing the ambiguous "10 minutes or 20 polls" guidance. Flag on an existing verb reusing `SHARED_OPTIONS.timeout` (prior art: `spur message send --wait`); no new verb, no output-shape change beyond the checkpoint line. Operator consent recorded in the task Q&A 2026-09-22/23 (feature H53). |
| 2026-09-24 | 0932 | `spur workflow continue` adds `--answer-text <text>` (mutually exclusive with `--answer`; empty text rejected): a headless operator can answer a pending `hitl.input` gate — the text is injected into the gate's answer var (`options.var`, else `__hitlInput`) before guards re-evaluate. Answer flags are validated against the pending gate kind before any resume claim (`--answer` for confirm/select, `--answer-text` for input; mismatch → `VALIDATION_FAILED` exit 2, run stays paused); `--answer` now honors the gate's `options.var` instead of hard-coding `__hitlAnswer`. Headless guard accepts either flag and names both. `--async` validates first, then forwards the flag to the worker. | Input gates were unanswerable headless (`continue` carried only the yes/no/cancel enum), and a mismatched `--answer` silently wrote the wrong var. Flag on an existing verb; gate-kind matching lives in `WorkflowService.pendingGate` so the async worker shares the rule. Operator consent for `--answer-text` granted 2026-09-22 (feature H1 R27/R28). |
| 2026-09-28 | A9 (W2–W3 tasks) | C1 `spur task check <wbs> --precheck`; C2 `spur task verdict` lints the answer and folds residual findings (output change); C3 `spur feature check <id> --inventory <report>`; C4 `spur feature sync` no-ops when linked task states are unchanged and writes verification steps (output change); C5 `spur workflow progress <run-id> --profile`; C6 `spur history report --anatomy` | Move plugin-resident task/feature/workflow/history logic behind existing nouns per ADR-130 (plan `docs/plans/A9-script-placement-migration.md` §2.1). No new noun or verb. Operator consent granted at the A9 design approval, 2026-09-28. Refinement narrowed use: C2 lints only (residual fold stays in `record`); C4 suppresses only a repeated BLOCKED sync (verification steps stay in `feature-verification-steps`); C5/C6 unexercised (no fit; logic moves via lib bundles) — a future verb needs fresh consent. |
| 2026-10-05 | 1072 | `spur workflow run` adds `--from <state-id>` and `--from-run <run-id>` (the latter only with `--from`); `spur workflow trace` (list and single, human and `--json`) gains `startState` / `continuedFrom`; the `.state.json` run-record projection gains the same two optional fields | Re-drive a tail of a completed run without re-executing expensive earlier states — the 20261002 knowledge-kit publish tail had no engine entry point and was hand-driven, silently omitting three channels while the run still reported `full` — and re-drive one segment after fixing a credential. Fresh run, never a mutation of the source: a new run id with lineage, so no finalized record is falsified (rewriting a `done` run via `reseedRun` + `continue` was the rejected shape). Refusals are loud and side-effect free; the opt-in marker is per-state `startable: true` with no workflow-level blanket and no CLI override, since an override recreates exactly the silent skip the change prevents. Operator consent granted 2026-10-05 (feature D6). |
| 2026-11-16 | A93 (1352/1353/1354) | `spur self install [--with <tool>]...` (new verb); additive `spur self status` output (`schemaVersion`, `overallState`, nine `sections`) plus the boot-free dispatch it needs; `spur builder build-cli`, `build-server`, `build-binaries [--source-root <dir>]`, `bundle-config <out-dir>`, `bundle-web [out-dir]`, `verify-pack <tgz>` (six new verbs) | ADR-130's 2026-11-16 amendment moves reusable machine setup to `self` and coherent build behavior to `builder`. Rejected shapes at the gate: `self init` doing installs, `self migrate` doing non-SQL setup, a `self dev <command>` dispatcher, promoting all repository fixture runners, and a raw dispatcher pass-through. Scope granted exactly as listed — publishing, deployments and workflow/IAM edits stay out. Operator consent granted 2026-11-16 in the A93 runall session (recorded in `docs/design/concrete-spur-self.md` §7). |
| 2026-11-03 | 1290 | Two-level conformance (feature A35): `spur workflow commit-guard-start` / `commit-guard-stage` / `commit-guard-check`, `spur agent dogfood-gate` / `dogfood-validate-report`, `spur history anatomy-digest` / `anatomy-check` / `anatomy-paths` / `anatomy-assert-clean` / `anatomy-probe` / `anatomy-stamp` / `anatomy-refresh` / `anatomy-publish` and `spur task batch-plan-children` replace their nested spellings, which are removed outright (BREAKING: no deprecation shims); hidden `spur builder pr <op>` alias removed; `batch-plan` usage text renamed (output change) | Close the ADR-051 2026-10-17 grandfathered list. Hyphenated flat verbs keep the noun help discoverable and the parity inventory flat. Rejected shapes: a new noun per group (noun sprawl) and one-release deprecation shims (operator chose a clean break; bundled plugin, workflows and rules call only the flat verbs). Hidden `init\|maintain\|migrate\|serve\|status` top-level aliases stay. Operator consent granted 2026-11-03 (A35). |
| 2026-12-02 (granted) | A37 | **Granted (consent C1, convergence plan §8; task 1517).** The plumbing verbs (task 10, workflow 12, history 8, agent 3, rule 3, feature 1, builder 9 after D96112 1529 retired `bundle-laya-worker`) gain commander `{ hidden: true }`: absent from `spur <noun> --help`, still registered and callable with unchanged arguments, JSON, exit codes and `docs/help/cmd_*.md` pages (observable-output change limited to help listings). Hidden-ness has one source: an exported command-surface snapshot (name, summary, description, flags, hidden) built from `buildProgram`, read by both surfacing gates and by a generator that rewrites only marker-delimited inventory regions of `plugins/sp/skills/spur-cli/references/*.md` from the snapshot plus one machine-readable `sp_*` tool-to-verb map | Shrink the public surface to what operators type (plan C1) without breaking any caller. Rejected shapes: deleting verbs now (callers exist; deletion is follow-up A371 with per-verb caller proof), a `spur self plumbing <verb>` noun (ADR-051 depth/one-noun rules), new MCP tools for CLI-only verbs, and hand-maintained hidden lists in each gate. `spur decision` is untouched (C3 deferred). |
| 2026-12-02 (granted) | K46 (1522) | **Granted (consent C5-b, convergence plan §5; task 1522).** `spur projects start [target]` adds `--gateway` (making `<target>` optional when `--gateway` is supplied): spawns a detached `spur self serve --gateway` through `project-start.ts`'s nohup path and records a `gateway` entry (`ownerPid: null`) in `~/.config/spur/run/supervised.json`; refuses with daemon status when the macOS LaunchAgent is loaded or a recorded `gateway` entry is live | Make `projects start --gateway` the canonical gateway start entry while keeping `spur self serve --gateway` as the foreground primitive. Rejected shapes: moving `self serve --gateway`, adding a `gateway` noun (ADR-051 depth), or bootstrapping launchd outside `self install`. |
| 2026-12-14 (granted) | A372 | **Granted (consent C7, convergence plan §5; task 1592).** (a) `workflow progress` → `workflow trace <run-id> --view progress`; (b) agent-spec listing moves from `agent list --specs` to `agent status`; (c) `history reset` → `self maintain --reset-history --yes` — each old spelling stays a hidden alias returning byte-identical `--json` for one release (removal is C7-b). (d) visibility of the hot hidden plumbing verbs, decided per group: `task record` and `task verdict` become visible; `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-start\|stage\|check` and `workflow persist-out\|check` stay hidden. Withdrawn before the ask: `workflow profile`/`cost` → `workflow summary --by` (the verbs read disjoint inputs, task 1593). Not raised: the `history summary`/`timeline`/`report` merge — the audit found three different `spur-app` entry points (`history/report.ts:2`, `history/summary.ts:30`, `history/timeline.ts:27`), so all three stay (task 1592 R5). | One visible verb per read model or write path (plan C7): fewer names for agents to guess. Rejected shapes: deleting the old spellings now (callers exist), new MCP tools for the hot hidden verbs, moving them to workflow builtins (no workflow YAML calls `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-*` or `workflow persist-*`; `task verdict` and `task record` are `command.gate` args at `config/workflows/task-pipeline.yaml:755,834`). Each row was granted or refused separately at the A372 runall session on 2026-12-14; nothing ships before its grant is recorded here. |
| 2026-12-14 (granted) | 1602 | **Granted (consent C1-b, convergence plan §5; task 1602).** Remove the hidden `spur history anatomy-digest` verb outright (no shim or alias), together with its help entries, generated inventory row and visibility-fixture entry; the remaining `history anatomy-*` verbs stay hidden and callable and the shared digest behavior and package entry point are preserved | The C1-b compatibility window has elapsed (hidden since 0.4.55; 0.4.64 published) and a fresh sweep found zero callers of the verb, the only candidate with no matching invocation or operating instruction. Rejected shapes: keeping a deprecation alias (C1-b removes, not renames) and removing other hidden verbs without their own caller proof (outside this slice). Operator consent granted 2026-12-14 in the 1602 dev-run session. |

The 2026-08-21 grant changes only refresh breadth selection. It does not change the `## Tasks` marker format,
the deterministic global `INDEX.md` regeneration, or lifecycle status; those shapes are in
`lifecycle-projection-integrity.md`.

## 5. Known follow-ups (none open)

Both 0613 follow-ups closed by task 0614 (2026-08-21): the shell-ownership doc's
`learning-capture:onEnter:1` key is re-keyed to `doc-sync:onEnter:1` with the frozen-rule measure
(7 lines, GLUE), and the threshold is frozen at `>5` in the ADR-069 amendment with the
steady-state record (0 shell findings, 25 suppressed, 8 agent.run findings across all 10
`config/workflows/*.yaml`).
