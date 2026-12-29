---
kind: design
title: Stack-neutral SDLC actions — builder.actions, spur self exec, and script-structure consolidation
status: implemented
created_at: 2026-10-16
updated_at: 2026-12-26
related:
  - docs/features/A92_stack-neutral-sdlc-actions-builder-actions-spur-self-exec-and-script-structure-consolidation.md
  - docs/design/harness-surface-governance.md
  - docs/design/configuration-contracts.md
  - docs/00_ADR.md#adr-139
tags: [builder, config, cli, scripts, portability]
---

# Stack-neutral SDLC actions

## 1. Issue and scope

Spur is a harness for any project, but its gates assume a bun + TypeScript + Biome repository.
Feature A92 (child of A9 placement contract) introduces a Spur-owned **SDLC action vocabulary**, a
per-project binding in `.spur/config.yaml` (`builder.actions`), and one executor
(`spur self exec <action>`). Spur's own gates and shipped workflows resolve commands through that
binding. The same vocabulary is the target shape for this repository's `package.json` scripts and
for the next pass of the `scripts/` / `plugins/sp/scripts/hooks` / `plugins/sp/lib` consolidation
(ADR-130, A91).

Status: **implemented** (feature A92, tasks 1222–1227). Migrating superskill and knowledge-kit is follow-up work per repository.

## 2. Context and constraints

**Hard-coded bun in the engine and shipped workflows (observed 2026-10-16):**

| Location | Literal |
| --- | --- |
| `packages/app/src/services/quality-gate.ts:554-576` (light tier) | `bunx biome check <files>`, `bun run test-pre-check`, `bun run test-post-check`, `cd <ws> && bun run typecheck`, `cd <ws> && bun test <paths>`; `workspaceHasTypecheck` reads `package.json` |
| `config/workflows/task-pipeline.yaml:174,180` | `qualityGateCmd: "bun run spur-check"`, `gateProbeCmd: "bun run lint"` |
| `packages/app/src/services/sdlc-actions.ts:37` (`check-feature` default) | `bun run spur-check-feature` |
| `config/workflows/wrapup-pipeline.yaml:132` | `jq '.scripts["test-repo-wide"]' package.json … bun run test-repo-wide` |
| `plugins/sp` commands/skills (≈30 files) | prose instructing `bun run spur-check`, `bun run gate`, `bun run lint` |

The full-tier commands can be replaced per run with `--vars`; the light-tier commands cannot be
replaced at all. A python + make project therefore cannot run the task pipeline's light gate.

**Cross-project survey (spur-new, superskill, knowledge-kit — all Spur-harnessed).** All three
repositories independently converged on the same `package.json` script names, with different
bodies:

| Script name | spur-new | superskill | knowledge-kit |
| --- | --- | --- | --- |
| `build`, `dev`, `format`, `autofix`, `lint`, `typecheck` | ✓ | ✓ | ✓ |
| `test`, `test:full` | ✓ | ✓ | ✓ |
| `test-pre-check`, `test-post-check` | ✓ | ✓ (also `:full`) | ✓ (also `:full`) |
| `spur-check`, `spur-check:full`, `gate` | ✓ | ✓ | ✓ |
| `check` | ✓ | ✓ (also `check:full`) | ✓ (also `check:full`) |
| `spur-check-feature` | ✓ | ✓ (`= spur-check`) | — (workflow uses `spur-check`) |
| `bump-ver`, `drop-tags` | ✓ | ✓ | ✓ |
| `test:heavy`, `corpus-check`, contract checks | ✓ | partial | — |

> **Current reading:** this table is the layering survey behind ADR-130. The `spur-new` build, emit, release
> and evaluation scripts it lists have since moved to `spur builder`, `spur workflow` and `spur self`.

**Common script layers.** Every file in the three trees falls into one of five layers:

| Layer | spur-new | superskill | knowledge-kit | Owning surface (ADR-130 reading) |
| --- | --- | --- | --- | --- |
| L1 build / package / release | `scripts/commands/build-*`, `bundle-*`, `emit-board-types`, `emit-migration-sql`, `verify-pack`, `plugin-install-smoke` | `scripts/builder.ts`, `build-plugin-zip.ts` | `scripts/bundle-plugins.ts`, `build-board.ts`, `publish*.ts`, `verify-sp-install.ts` | repo `scripts/`; release plumbing that any project needs moves to `spur builder` |
| L2 test runner / coverage | `run-tests.ts`, `coverage-*` | — (inline in `package.json`) | — (inline) | repo `scripts/`, bound to `test*` actions |
| L3 repo contract checks | `link-check`, `script-contract-check`, `transition-shim-check`, `dependency-drift-check`, `workflow-promotion`, `validate-*` | — | `check-tool-freshness.ts`, `rule-falsification-suites.test.ts` | repo `scripts/`, composed by `check-feature` |
| L4 dev runtime / eval | `dev-all`, `eval-pipeline`, `skill-eval`, `fleet-e2e` | — | — | repo `scripts/`, bound to `dev` / custom actions |
| L5 plugin runtime | `plugins/sp/scripts/hooks/*` + `plugins/sp/lib/*` | `plugins/cc/scripts/anti-hallucination/*` (+ `lib/env.ts`) | `plugins/kk/scripts/*-stages.ts` | plugin tree; standalone imports only |

Shared observations: (a) `plugins/sp/lib/env.ts` and superskill's
`anti-hallucination/lib/env.ts` are the same vendored env gateway (task 0669 standalone contract);
(b) test placement differs — spur-new colocates `*.test.ts` beside `scripts/commands/*.ts`, the
other two use `scripts/tests/`; (c) knowledge-kit's workflow-stage scripts are legitimate for a
third-party plugin and forbidden for `sp` only (ADR-130 §2 row `plugins/sp/scripts`).

## 3. Solution

### 3.1 The action vocabulary

Action names are kebab-case intents. Spur **consumes** the reserved names; projects may add custom
names that only `spur self exec` runs.

| Action | Intent | Consumed by | `bun` preset binding |
| --- | --- | --- | --- |
| `build` | produce shippable artifacts | — | `bun run build` |
| `dev` | run the local development loop | — | `bun run dev` |
| `clean` | remove build output | — | `bun run clean` |
| `format` | rewrite sources to the formatter's style | — | `bun run format` |
| `autofix` | format plus safe automatic fixes | task-pipeline pre-gate | `bun run autofix` |
| `lint` | static checks over the whole project (incl. typecheck when the stack has one) | task-pipeline `gateProbeCmd` | `bun run lint` |
| `typecheck` | type check the whole project | — | `bun run typecheck` |
| `test` | quick test suite | `check` composite | `bun run test` |
| `test-full` | full test suite with coverage | `check-full` | `bun run test:full` |
| `test-heavy` | slow / isolated-process proofs | `check-feature` | `bun run test:heavy` |
| `rules-pre` | Spur pre-check rule preset | light + full gate | `bun run test-pre-check` (preset `none` default: `spur rule run --preset recommended-pre-check --fail-on warning --no-logo`) |
| `rules-post` | Spur post-check rule preset | full gate only (the light tier does not run it; changed-file coverage is advisory there) | `bun run test-post-check` (preset `none` default: `spur rule run --preset recommended-post-check --fail-on warning --no-logo`) |
| `check` | task-local gate | task-pipeline `qualityGateCmd` | `bun run spur-check` |
| `check-full` | verbose task-local gate | — | `bun run spur-check:full` |
| `check-feature` | repo-wide gate, once per feature (ADR-119) | feature-verification | `bun run spur-check-feature` |
| `lint-changed` | lint the changed files `{files}` | light tier | `bunx biome check --no-errors-on-unmatched {files}` |
| `typecheck-changed` | typecheck one workspace `{workspace}` | light tier | `cd {workspace} && bun run typecheck` (only when the workspace `package.json` declares it) |
| `test-changed` | run related tests `{paths}` in `{workspace}` | light tier (and the `test-heavy:<ws>` heavy check) | `cd {workspace} && bun test --coverage --coverage-reporter=text {paths}` (the table only feeds the light tier's advisory changed-file coverage report, task 1721 — a shortfall never fails the gate) |

The `bun` preset bindings are exactly today's commands (legacy script names), so superskill and
knowledge-kit keep working with no config change. `rules-pre`/`rules-post` stay on the
`test-pre-check`/`test-post-check` scripts under `bun` because spur-new's `test-post-check` also runs
`coverage-provenance-check` first (`package.json:82`) and `test-pre-check` runs `test-lanes --check` first; the stack-neutral `spur rule run` bodies are
the `none`-preset defaults. The reserved set is closed in code
(`packages/config`); adding a reserved action is a schema change with a consumer.

### 3.2 Binding: `builder.actions` and `builder.preset`

```yaml
builder:
  preset: none            # bun (default) | none
  actions:
    build: make build
    lint: ruff check .
    typecheck: mypy src
    test: pytest -q
    test-full: pytest --cov
    lint-changed: ruff check {files}
    test-changed: pytest {paths}
    check: [lint, rules-pre, test, rules-post]   # composite: action names, run in order, fail-fast
    release: ./scripts/release.sh                # custom action: exec-only
```

Resolution for action `a`: `builder.actions[a]` → `preset[a]` → stack-neutral default
(`rules-pre`, `rules-post`, used by preset `none`) → **unbound**. `preset` defaults to `bun`, so a config without a
`builder` block resolves every reserved action to today's command (R11). `preset: none` exposes
only declared actions plus the stack-neutral defaults.

Values: a **string** is one shell command run by `/bin/sh -c` in the project root; a **list** is a
composite of action names (not raw commands), executed in order and stopping at the first non-zero
exit. Placeholders `{files}`, `{paths}`, `{workspace}` are allowed only in the three `*-changed`
actions; each substituted item is shell-quoted with the existing `shQuote`
(`quality-gate.ts:520`).

Load-time validation (Zod, `packages/config`): names match `^[a-z][a-z0-9-]*$`; composites
reference only resolvable actions; composite cycles are rejected with the cycle path; a placeholder is accepted only on the
`*-changed` action the light-gate planner supplies it for (`lint-changed` `{files}`, `typecheck-changed`
`{workspace}`, `test-changed` `{workspace}` `{paths}`), so a load-valid binding never throws at render time. Errors name the key path.

**Declared corpus→test mappings (`builder.scopeTestMap`, 1474).** The light tier selects tests from
code paths only (`<ws>/src/x.ts` → `<ws>/tests/x.test.ts`), so a change to workflow YAML, action
presets or a plugin manifest selects no suite and the regression surfaces at the feature-level full
gate. A project declares what guards those paths:

```yaml
builder:
  scopeTestMap:
    - when: "^plugins/kk/workflows/.*\\.yaml$"          # regex over each repo-relative changed path
      tests: ["apps/cli/tests/kk-news-generate-dag.test.ts"]   # repo-relative suites to select
```

Every matching entry contributes each of its `tests` that exists, deduped with all other selections;
the mapping is a **union**, never an override — a matching file keeps its generic mapping, and an
entry that matches nothing is not an error (R2). It never widens `scope.workspaces`: admission is per
test path, so the typecheck set stays exactly what the change implies (a compiled-in `RegExp` would
break the JSON Schema mirror, so `when`/`tests` stay plain strings). A malformed `when` fails config
load naming `builder.scopeTestMap.<i>.when`; a `tests` path that no longer exists is silently skipped
(R4). Markdown is not special-cased: `plugins/sp/**` keeps its built-in mapping, and migrating that
block onto this key is a separate, behaviour-preserving change.

Task 1721: an entry whose `tests` are `*.heavy.test.ts[x]` files maps the light tier's **heavy
proofs** — a heavy proof selected by the task delta (mapping, the changed heavy file itself, or a
heavy sibling suite) runs in its own `test-heavy:<ws>` check, never inside `test:<ws>`. At most 4
heavy files run per visit (sorted, 120 s per check); over-cap files and the no-selection case are
listed in the receipt's `skippedChecks`. The light tier's changed-file coverage is advisory only
(`light coverage advisory: <path>:<line> funcs=<f> lines=<l>`, receipt `coverageAdvisories`); the
90/90 per-file floor stays a full-gate check. Unmapped heavy proofs stay at the boundary gate.

### 3.3 Executor: `spur self exec`

```text
spur self exec <action> [-- <args...>]   run the action; exit code propagated
spur self exec --list [--json]           every reserved + declared action, resolved command, source
spur self exec <action> --dry-run        print the resolved command(s), run nothing
spur self exec <action> --dry-run --json print [{ name, command }] per resolved step, run nothing
```

- Runs in the project root with stdout/stderr inherited (the shared process seam never forwards
  stdin); sets `SPUR_ACTION=<name>` for the child.
- `-- <args>` are shell-quoted and appended to a string action; refused for composites.
- `--list --json` rows: `{ name, reserved, command | steps, source: config|preset|default|unbound }`.
- A resolved step still carrying `{files}`/`{paths}`/`{workspace}` → exit 2 before anything runs;
  only the light-gate planner supplies scoped values (`--dry-run` still prints the template).
- Unbound action → exit 2 with `action "<a>" is not bound; add builder.actions.<a> to .spur/config.yaml` (actionable error, no stack guess).
- Composite runs echo one `▶ <step>` line per step on stderr; `--json` (non-list) prints a final
  `{ action, steps: [{ name, exitCode, durationMs }], exitCode }`.

Placement: `self` owns project-local operations (`init`, `status`, `migrate`, `serve`,
`maintain`); `exec` lives in the `commands/self/` folder noun as
`apps/cli/src/commands/self/exec.ts`, registered through `registerSelfCommand`
(`apps/cli/src/commands/self/index.ts`) from the `selfCommand` block, with resolution in
`packages/app` (`services/sdlc-actions.ts`) so the quality gate and the CLI share one resolver.
Public-surface consent: the operator named `spur self exec <action>` in the A92 ask; the flags
above (`--list`, `--dry-run`, `--json`, `--`) are recorded here and need operator confirmation at
the implementing task's design review.

### 3.4 Consumers

| Consumer | Change |
| --- | --- |
| Quality gate light tier (`planLightChecks`) | resolve in-process (no `spur` subprocess) from `lint-changed`, `rules-pre`, `typecheck-changed`, `test-changed`; an unbound scoped action is skipped with a `skipped:unbound` plan note, never replaced by a bun literal. Plan ids (`format-lint:changed`, `rules:pre`, `typecheck:<ws>`, `test:<ws>`) are unchanged; task 1721 adds the separate `test-heavy:<ws>` rows for selected heavy proofs (bounded: 4 files, 120 s; skips in `skippedChecks`). Changed-file coverage is reported as advisories only (receipt `coverageAdvisories`), read from the `test:<ws>` table with no extra run. Test-scope discovery (`<ws>/tests/` split) is unchanged and stays bun-layout-shaped; a non-bun layout gets `test-changed` only once scope discovery learns it (follow-up) |
| Quality gate full tier / task-pipeline | `qualityGateCmd` default `${spurBin:-spur} self exec check`; `gateProbeCmd` default `${spurBin:-spur} self exec lint`; `formatCmd` default `${spurBin:-spur} self exec format`; `--vars` overrides still win. These vars run through `sh -c` (`quality-gate.ts:762`), and the CLI injects `spurBin` at run start, so the gate re-enters the same binary that drives the run, not whatever `spur` is first on `PATH` |
| feature-verification (YAML + `feature-verification-run.ts`) | default `spur self exec check-feature`. `verificationCmd` is launched through the safe argv splitter with no shell (`feature-verification-run.ts:219`), so `$spurBin` cannot expand there; `spur` resolves on `PATH`. The splitter invariant is kept; the action body that `self exec` runs is project-owned config, the same trust boundary as a `package.json` script today |
| wrapup-pipeline tripwire | run `$spurBin self exec test-repo-wide` only when `$spurBin self exec --list --json` shows it bound (spur-new declares it as a custom action) |
| `spur self init` | seed `builder.preset` + `builder.actions`: root Bun lockfiles select `bun`; otherwise `none` with matching Make targets, declared JS scripts and conservative Cargo/Go defaults; select only the root or one immediate child; provenance, working directory and unbound proposals are comments |
| sp plugin commands/skills | replace "run `bun run spur-check`" with "run `spur self exec check`" (and `lint`, `check-feature`, `autofix`) |

#### 3.4.1 Init discovery and inspection

Discovery reads manifests and target declarations at the selected root; it never executes a discovered command
or installs tools. A root Bun lockfile keeps the existing `bun` preset behavior. Otherwise, each reserved
action binds to an identically named Make target first, then an identically named, nonempty string
script in `package.json`. Script bodies and custom script names are never copied into commands;
there is no alias inference (for example, `test:full` does not bind `test-full`).

JavaScript fallback requires one unambiguous manager: `package-lock.json` or `npm-shrinkwrap.json`
indicates npm; `pnpm-lock.yaml` indicates pnpm; a supported `packageManager` declaration can select
the manager without a lockfile. Multiple lockfiles for the same manager agree. Conflicting lockfiles
(including `yarn.lock`) or a conflicting, unsupported, or malformed `packageManager` declaration leave
JS actions unbound. Invalid/missing manifests and scripts produce no inferred JS bindings. Valid
commands have the fixed form `npm run <action>` or `pnpm run <action>` under `preset: none`.

Language defaults require the matching executable on PATH. `Cargo.toml` proposes `build: cargo build`,
`typecheck: cargo check`, `test: cargo test` and `check: [typecheck, test]`. Commands leave Cargo's
[manifest/default-member selection](https://doc.rust-lang.org/cargo/commands/cargo-build.html#package-selection)
intact. `go.mod` proposes `build: go build ./...`, `test: go test ./...` and `check: [build, test]`
using the [Go build/test commands](https://pkg.go.dev/cmd/go);
Go build is not a lint binding. Matching explicit Make targets and declared JS scripts take precedence
per action, including an explicit `check`. Conflicting Cargo/Go manifests leave native defaults unbound.
`pyproject.toml` alone supplies no shell commands: Python actions require matching Make targets or
operator configuration; `project.scripts` is never treated as a shell action map. A missing Cargo/Go
executable leaves native defaults unbound with a reason. Missing Make/JS tools retain declared
proposals with availability warnings.

A root manifest wins, even without declared actions. Otherwise discovery examines only immediate
child directories (excluding hidden, dependency/vendor and outside-symlink roots). One candidate is
selected; multiple candidates remain unbound with sorted paths listed for operator selection. Discovery
never recurses or executes tools. Child commands prefix the selected relative root with `./` before
shell quoting and YAML escaping, bypassing `CDPATH` lookup and leading-dash option parsing;
composites retain action names. Each command therefore owns its directory even when
the executor runs successive steps from the project root. A child with a Bun lockfile binds only its
exact declared reserved scripts through `bun run`; it does not apply root-wide Bun preset defaults.
No `cwd` config field is introduced.

The generated YAML records declaration provenance, selected working directory, refusal reasons and tool availability
(PATH lookup only), and commented proposals for actions without an effective binding. These
comments add no schema fields.
Stack-neutral rule defaults resolve normally and are excluded from unbound proposals. Inspect accepted
bindings with `spur self exec --list --json` or `spur self exec <action> --dry-run --json`; no init preview
flag is added.

Re-init without `--force` preserves existing project configuration byte for byte, including custom
commands and comments. The existing explicit `--force` regeneration behavior remains available.

### 3.5 This repository: `package.json` and `scripts/`

Landed by task 1226. `.spur/config.yaml` declares `builder.preset: bun` and the custom actions the
dogfood needs (`test-repo-wide`, `plugin-smoke`, `corpus-check`, `eval`), each bound to a script that
already exists, so `spur self exec --list` reads one vocabulary over both layers.

`package.json` review rules — every entry is exactly one of: (1) a **binding** of a reserved action
under its preset name, (2) a **composition** of other scripts with no inline logic, or (3) a
**repo tool**. The table below classifies all 47 root scripts; a new script picks a class
and lands here in the same change.

| Script | Class | Binding / composition / tool |
| --- | --- | --- |
| `prepare` | repo tool | installs the git hooks (lefthook) |
| `tree` | repo tool | tree with the generated dirs pruned |
| `dev` | binding | bun preset `dev` |
| `clean` | binding | bun preset `clean` |
| `build` | binding | bun preset `build` |
| `typecheck` | binding | bun preset `typecheck` |
| `lint` | binding | bun preset `lint` |
| `format` | binding | bun preset `format` |
| `autofix` | binding | bun preset `autofix` |
| `gate` | repo tool | inline biome write + `typecheck` + `spur-check:tests` |
| `bump-ver` | repo tool | `spur builder bump-ver` |
| `drop-tags` | repo tool | `spur builder drop-tags` |
| `bundle:config` | repo tool | `spur-dev.ts bundle-config` (L1) |
| `refresh-plugin` | repo tool | reinstall the sp plugin into the local marketplace |
| `task-pipeline` | repo tool | `spur workflow run .spur/workflows/task-pipeline.yaml` |
| `tasks` | repo tool | `task-pipeline` with `wbs`/`profile` vars |
| `test-pre-check` | binding | bun preset `rules-pre` |
| `test-post-check` | binding | bun preset `rules-post` |
| `test-cf` | repo tool | workspace filter → `spur-server` `test-cf` |
| `verify-gha-ci` | repo tool | `act` over `.github/workflows/ci.yml` |
| `test` | binding | bun preset `test` |
| `test:heavy` | binding | bun preset `test-heavy` |
| `corpus-check` | repo tool | `spur task check --corpus` (custom action `corpus-check`) |
| `plugin-smoke` | repo tool | `spur-dev.ts plugin-install-smoke` (L1; custom action `plugin-smoke`) |
| `test:coverage` | repo tool | `bundle:config` + `spur-dev.ts run-tests --coverage` (L2) |
| `check` | composition | bun run lint && bun run test:coverage && bun run test:heavy |
| `spur-check:tests` | composition | bun run test-pre-check && bun run test && bun run test-post-check |
| `spur-check` | binding | bun preset `check` |
| `spur-check-feature` | binding | bun preset `check-feature` |
| `test-repo-wide` | repo tool | `spur-dev.ts run-tests` over `repo-wide-tests` (L2; custom action `test-repo-wide`) |
| `test:full` | binding | bun preset `test-full` |
| `spur-check:full` | binding | bun preset `check-full` |
| `eval` | repo tool | `spur-dev.ts skill-eval` (L4; custom action `eval`) |
| `transition-shim-check` | repo tool | `spur-dev.ts transition-shim-check` (L3) |
| `script-contract-check` | repo tool | `spur-dev.ts script-contract-check` (L3) |
| `workflow-promotion-check` | repo tool | `spur-dev.ts promotion check` (L3) |
| `validate-commands` | repo tool | `spur-dev.ts validate-commands` (L3) |
| `link-check` | repo tool | `spur-dev.ts link-check` (L3) |
| `fleet-e2e` | repo tool | `spur-dev.ts fleet-e2e` (L4) |
| `dependency-drift-check` | repo tool | `spur-dev.ts dependency-drift-check` (L3) |
| `importer-schema-check` | repo tool | `spur self migrate` + `--check` |
| `load-history` | repo tool | `spur history import` + `analyze` |

The L2 `run-tests` launcher owns a suite watchdog independently of Bun's per-test timeout:
`SPUR_TEST_WATCHDOG_MS` defaults to 60 minutes; `0` disables it. Expiry returns exit 124.
On POSIX the launcher snapshots its suite's descendant group leaders before signalling the
owned groups with `SIGTERM`, then `SIGKILL` after one second if needed. Escalation does not wait
for the suite to exit. Launcher SIGINT/SIGTERM use the same termination path, return 130/143
and stop subsequent heavy phases. On Windows the launcher attempts owned-tree
termination with `taskkill /PID <pid> /T /F`, bounds that tool to one second, and independently
kills its owned child handle after one second if needed. Completion clears watchdog and escalation
timers, and callbacks check child exit state before targeting its pid.

Duplicates and aliases: task 1226 removed the two exact duplicate aliases of `spur-check` /
`spur-check:full` and of `check`, and folded the verbose rule aliases into `--verbose` passthrough
on `test-pre-check` / `test-post-check` — `bun run test-pre-check --verbose` appends the flag to the
script's last command, which is exactly what the removed aliases spelled out. The removed names
survive only in dated reports/plans and task history; no live caller remains.

`scripts/commands` gets one entry style: every command is reachable through
`bun scripts/spur-dev.ts <command>`, and no `package.json` entry calls `bun scripts/commands/<x>.ts`
directly (task 1226 rerouted the last 14 lines). The dispatcher runs an L2–L4 module as a child
process with `args` forwarded verbatim, because those modules parse their own argv and own their
exit code. `validate-flag-contracts.ts` remains registered as `flag-contract-check`.
The broad surface inventory was retired in 1508 after explicit MCP recipes and metadata operands
moved to `plugins/sp/tests/cli-surface-parity.test.ts`; duplicate JSON/workflow/host probes were
removed rather than replaced with another crawler. Tests stay colocated (`*.test.ts` beside the module) — the spur-new
convention; the other repos may adopt it on their own migration. No folder reshuffle: the L1–L4
layer is recorded in the `spur-dev.ts` header table, not encoded in paths.

`plugins/sp/scripts/hooks` + `plugins/sp/lib` already satisfy ADR-130 (A91); re-running the
placement rule plus a reachability scan over the three folders reports zero findings (task 1226).

## 4. Contract and compatibility

- **Default behavior is unchanged.** No `builder` block ⇒ `preset: bun` ⇒ the gate executes the
  same commands it does today (R11). Light-tier `typecheck-changed` keeps the
  `workspaceHasTypecheck` check under the bun preset only.
- **Overrides keep precedence:** explicit `--vars qualityGateCmd/gateProbeCmd/verificationCmd` and
  `spur task gate run --cmd` beat the action map.
- **Errors:** invalid `builder.actions` fails config load with the key path (same surface as other
  config errors); unbound action → exit 2; child non-zero → same exit code.
- **Schema:** `BuilderConfigSchema` gains `preset` and `actions`; `bump-ver` unchanged.
  `config.example.yaml` documents both.
- **Migration for other repos:** none required; to go stack-neutral a repo sets `preset: none` and
  declares its actions.

## 5. Tradeoffs and open questions

- **Why not `<runner> run <script>` over package.json?** It keeps the npm assumption; make/just/
  poetry have no `package.json`. The map is one indirection that covers every stack.
- **Why not runtime stack detection?** Unreliable in monorepos and invisible to the reader; detection
  is limited to `spur self init` seeding, where the result is written down and reviewable.
- **Why drop the `cmd-` prefix?** The `actions` map already scopes the key; bare intents read as the
  contract (`spur self exec check`).
- **Why composites as action names only?** Raw command lists would duplicate `&&` chains — the
  drift the survey found. Composites keep each command defined once.
- **Open:** whether `check-feature`'s repo-wide checks (L3) should become one composite per repo or
  stay a `package.json` chain — decide in the package.json task once the duplicates are gone.
- **Open:** a future `spur builder` absorption of L1 release plumbing shared by ≥2 repos
  (`bundle-plugins`, `verify-pack`) — out of scope here; tracked as a follow-up candidate.

Decision record: [ADR-139](../00_ADR.md#adr-139-sdlc-commands-resolve-through-a-project-bound-action-map).
