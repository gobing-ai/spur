---
kind: design
title: "CLI grammar, initialization, agents, teams and rules"
status: implemented
created_at: 2026-09-09
updated_at: 2026-12-19
related: ["0822", "0850", "0856", "0857", "0860", "0861", "1064", "1080", "1081", "1326"]
tags: [contract, cli, agent]
---

# CLI grammar, initialization, agents, teams and rules

Detailed non-UI contracts, indexed by [04 Design](../04_DESIGN.md).
Original section numbers remain stable; unqualified section references resolve through the 04 index.

<a id="1-cli-surface"></a>

## 1. CLI Surface

All commands accept `--json` for machine-readable output and return a meaningful exit code. The
binary is `spur` (`apps/cli/src/index.ts`, run under Bun).

**A94 (2026-11-20) command additions.** Thirteen leaf verbs joined existing nouns, each exactly
`spur <noun> <verb>`: `builder bundle-plugins|emit-board-types|emit-migration-sql|check-deps`,
`rule check-shims|certify-coverage|check-coverage-cert`, `workflow eval|promote-check|promote-evaluate|promote-resolve`,
`agent doctor-hosts`. Their flags are the wave-consented set plus the shared `--json`, `--json-envelope`
and `--source-root`; `repo-wide-tests/a94-surface-shape.test.ts` pins both the leaf shape and the flag
set. Two config surfaces carry the absorbed behavior: `builder.dependencyScope` (package globs for
`builder check-deps`) and `builder.actions.<name>.parallel` (2+ shell commands supervised as one unit).

**Startup banner policy (A31/0719):** the interactive entry `runCli()` prints the ASCII logo
exactly once unless the raw argv carries an exact `--no-logo`, `--json`, `--quiet`, or `--silent`
token. The policy is owned by the `shouldRenderBanner()` seam at the composition root
(`apps/cli/src/index.ts`): near-miss tokens do not match, command-owned banners (e.g. the history
report/staleness banners) are unaffected, and programmatic `main()` callers never receive the
logo. `--no-logo` is a root-level option: listed once in top-level help, accepted before or after
nested noun/verb tokens, and it changes no command output or exit code — it only removes the
startup decoration. `--json` output is therefore always JSON-first, including early config
failures.

<a id="per-noun-status-surface"></a>

#### Per-noun `status` surface (feature A861, 2026-12-18)

All ten public nouns (`agent`, `builder`, `decision`, `feature`, `history`, `projects`, `rule`, `self`,
`task`, `workflow`) expose exactly one read-only `status` leaf. The seven added leaves
(`builder|feature|history|projects|rule|task|workflow status`) accept only the shared `--json` /
`--json-envelope` flags, register `bootFree(..., 'status')`, and never create or migrate the project
database or mutate the tree, registry or repository. Human output prints the report heading, summary,
typed noun details and diagnostics; raw JSON is `{ "nounStatus": NounStatus }` (envelope opt-in).

`NounStatus` v1 stays additive: `details` is discriminated by `kind: StatusNoun` with typed fields
per noun (see [board-settings-tabview](board-settings-tabview.md) §3.3); counts/timestamps are `null`
when the owning source is unavailable and `evidenceState: available|empty|unavailable` marks
ledger-bearing details. Collection runs under one shared 5 s deadline; absent/unreadable/timed-out
sources report `unavailable`/`missing`/`error` instead of fabricated zeros, and `partial` is true when
any evidence is unavailable.

`spur agent status --json`, `spur decision status --json` and `spur self status --json` keep their
legacy fields, flags and exit semantics and add `nounStatus`; `self status` keeps `nounStatuses` (old
`self.*` envelopes). When the same project has a registered live local backend, CLI status prefers
the backend's typed `/project/settings/status` card for identical Board evidence; offline it degrades
ledger facts to explicit `unavailable`. New leaves exit 0 for ready/degraded/missing/not-applicable and
1 for unavailable/error while still emitting JSON. Credential values are redacted at both boundaries;
auth reference names remain visible.

<a id="10-cli-grammar"></a>

### 1.0 CLI grammar

The canonical invocation shape is:

```
spur <noun> [<verb>] [positionals] [--flags]
```

**Noun-verb contract:**

- Every multi-verb noun follows `spur <noun> <verb> …`. The verb is the second positional token.
- **`builder`** is the noun hosting release, build/package, and PR plumbing — release verbs
  `bump-ver`, `drop-tags`, `publish`, `show-branches` and the four flat PR verbs `pr-status`,
  `pr-check`, `pr-open`, `pr-review` (ADR-051 / feature A951; the former `pr <op>` pass-through
  was removed in task 1290), joined by the A93/A94 build/bundle/packaging verbs `build-cli`,
  `build-server`, `build-binaries`, `bundle-config`, `bundle-web`, `bundle-plugins`,
  `emit-board-types`, `emit-migration-sql`, `verify-pack`, and `check-deps`
  (19 verbs total; see `docs/design/harness-surface-governance.md` §3, `concrete-spur-self.md`, and
  `downstream-tooling-absorption.md`).
- **`self`** is the noun hosting the 9 self-management verbs —
  `spur self exec|init|install|maintain|migrate|search|serve|status|uninstall`.
  The legacy top-level hidden aliases (`init`, `maintain`, `migrate`, `serve`, `status`) were
  removed in task 1388 (feature A36), leaving `spur self <verb>` as the sole spelling for every
  self-management action. `exec` (feature A92) runs the project's `builder.actions` /
  `builder.preset` binding (see `docs/design/sdlc-actions.md` §3.3).
- All other nouns require a verb. Commander enforces this: calling `spur workflow` without a verb
  prints commander's help and exits 1.

**Help dispatch:**

| Invocation                           | Behavior                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `spur` / `spur help` / `spur --help` | Top-level help: commander's standard flat command listing (alphabetical, with summaries) |
| `spur <noun> --help`                 | Commander-generated command-scoped help (options, subcommands)                           |

The CLI surface is built on `commander` + `@commander-js/extra-typings`. Each noun exports a
`registerXxxCommand(program, context)` function from `apps/cli/src/commands/<noun>.ts`. Adding a
noun requires writing its registration function and importing it in `apps/cli/src/index.ts`.
Commander handles option parsing, `--help` rendering, and subcommand dispatch — no custom
help rendering overrides remain.

`spur task gate` dispatches before project database/bootstrap initialization. Its file and Git
checks still receive the merged builder configuration; `status`, `light`, `deferred`, `run` and
`recheck` do not create or migrate a database merely to inspect or record a gate receipt. The
full modes retain the host-wide lock; light/status remain lock-free.

For a failed full gate with a `0 fail` summary and no failing-test summary, coverage diagnostics
read `bunfig.toml` with the native TOML parser. Inline and standard-table thresholds are equivalent.
The `test.coverageThreshold` setting takes precedence whenever a `test` namespace exists; the
legacy root `coverageThreshold` snippet applies otherwise. Only finite numeric `functions` and
`lines` axes between 0 and 1 participate in shortfall findings. Missing settings stay silent.
Malformed TOML or an explicitly invalid threshold adds one bounded `bunfig.toml:1` diagnostic to
stdout, the gate log and findings; any valid axis still produces shortfalls. Diagnostics never
change the original gate verdict or relax Bun coverage enforcement.

<a id="101-shared-option-registry-0618"></a>

### 1.0.1 Shared option registry (0618)

Every option shared by two or more command modules is declared **once**, in
`apps/cli/src/commands/shared-options.ts`. The registry exports:

- `SHARED_OPTIONS` — `Record<string, readonly [flags, description]>` (`as const` tuples). One entry
  per **(flag, description) pair**, not per flag string: semantic homonyms (`--json` machine-output
  vs `--json` serve's `{port,url,pid}`; `--cwd` serve vs agent) and per-module one-off descriptions of
  a shared flag each get their own key. Spreading a tuple into `.option(...SHARED_OPTIONS.<key>)`
  preserves `@commander-js/extra-typings` inference; parser/default/collector args are appended after
  the spread at the call site.
- `SHARED_OPTION_FLAGS` — the derived membership set (28 flag strings). A flag string qualifies for
  the registry the moment it is declared in ≥2 command modules; **all** of its (flag, desc)
  declarations get entries so the parity test is total.

Enforcement: `apps/cli/tests/shared-option-parity.test.ts` fails on (a) any literal
`.option/.requiredOption` declaration of a flag string in `SHARED_OPTION_FLAGS`, (b) a registry entry
spread by zero command modules, or (c) a shared flag string consumed by fewer than two modules.
Adding a shared option: add the entry, spread it at every site — never re-declare inline.

<a id="11-committed-product-commands"></a>

### 1.1 Committed product commands

<a id="spur-self-exec-action----args---list---dry-run---json"></a>

#### `spur self exec <action> [-- <args...>] [--list] [--dry-run] [--json]`

Run one SDLC action resolved from the project's `builder` config (`.spur/config.yaml`), or list the
resolved action inventory. Resolution order: `builder.actions.<action>` → active `builder.preset`
(`bun` | `none`) → stack-neutral default; an undeclared reserved action under `preset: none` is
unbound. The resolver is shared with the quality gate (feature A92, ADR-139,
`docs/design/sdlc-actions.md` §3.1–3.3), so `spur self exec` and the gate never disagree about a
project's commands.

The resolved command runs through `sh -c` **in the project root** with stdout/stderr inherited
(the shared process seam never forwards stdin) and `SPUR_ACTION=<action>` exported to the child;
spur exits with the child's exit code. Trailing
`-- <args>` are shell-quoted and appended to a string action; a composite action runs its steps in
order, echoes `▶ <step>` per step on stderr, stops at the first non-zero exit, and refuses extra
arguments. `--dry-run` prints the resolved command (one line per composite step) and runs nothing;
`--dry-run --json` emits one `{ name, command }` object per step instead of text.
`--list` prints the action table; `--list --json` emits
`{ name, reserved, source: config|preset|default|unbound, command | steps }` rows. `--json` without
`--list` prints a final `{ action, steps: [{ name, exitCode, durationMs }], exitCode }` after the
streamed output. Exit codes: the child's code, or `2` for an unbound action, a composite given
arguments, and a missing action without `--list`.

<a id="spur-init---name-name---force---minimal---json"></a>

#### `spur self init [--name <name>] [--force] [--minimal] [--json]`

> **Canonical path:** `spur self init` (the legacy top-level `spur init` alias was removed in task 1388).

Scaffold a local Spur project. Writes `.spur/config.yaml` (§2.1) and records the config artifact. Unless
`--minimal`, materializes the project-owned assets from §2.3: `.spur/rules/`, `.spur/tasks/`, root docs,
and `AGENTS.md`. Workflows and natural-path templates remain bundled; init creates neither
`.spur/workflows/` nor `.spur/templates/`.
The set of scaffolded files is an explicit reviewed manifest (`scaffold-manifest.ts`) — adding a default
is a one-line manifest edit, not new control flow. Files are read from the resolved config source, not
embedded as string literals. Always creates `.spur/agents/` (with a `.gitkeep`) for hand-authored agent
specs, regardless of `--minimal`. On first run it seeds `~/.config/spur/` from the bundled package-root `config/`
assets (existing files are never overwritten), so `spur rule run` resolves a real ruleset from any
project. Re-running fills missing assets and preserves existing configuration/customized docs;
`--force` may replace only non-preserve assets. `--json` emits
`{ ok, project, config, created[], skipped[], globalConfigSeeded }`.

**Init ownership contract.** Two surfaces collaborate; their cut is strict (task 0188):

- **`spur self init` owns file materialization.** Copies every `SCAFFOLD_MANIFEST` entry from
  `bundledConfigRoot()` to `.spur/` (and the `docs/` stubs to the project root). Idempotent;
  `--force` overwrites non-preserve entries, never overwrites preserve-marked docs; `--minimal`
  skips bundled project-asset materialization. The manifest is pure data — adding a default is a
  one-line edit, no control-flow change. **AGENTS.md** (`preserve: true`): when scaffolding a
  *new* file from `config/templates/AGENTS.md`, init substitutes `{project-name}` (from `--name`
  or cwd basename) and `{project-description}` (stub: `local Spur project`) so fresh projects
  never ship residual brace tokens (task 0242). The seed names Spur and Superskill as complementary
  first-class harness tools, routes each operation to its owning plane, and conditionally makes a
  repository-root `DESIGN.md` authoritative for UI/UX work without colliding with this doc's surface
  ownership (task 0312; [portable contract](portable-agents-harness-contract.md)). Existing
  customized AGENTS.md is never overwritten.

- **`/sp:spur-init` owns content adaptation only.** Calls `spur self init` as its first step, then
  performs three classes of adaptation. Its scaffold step invokes `spur self init --json` exactly once,
  retains the result envelope, reports one concise created/skipped summary, and reuses
  `result.project` for customization without replaying the human transcript. Two probes sit between
  scaffold and customization:
  - *Functional probe (Phase 1.5):* `spur self status`, `spur task create`, `spur workflow validate`.
  - *Rule glob adaptation (Phase 1.6):* the `recommended-pre-check` preset ships globs calibrated
    to Spur's monorepo (`apps/**/*.ts` etc.). On any other layout these match zero files and `rg`
    exits 2, surfacing as `kind: "error"` findings. The command detects the project layout
    (monorepo / single-package / flat / polyglot) and writes adapted overrides under
    `.spur/rules/<category>/` — local-layer shadowing (first-layer-wins by relative path), not
    scaffold materialization. The probe `spur rule run --preset recommended-pre-check` must then
    report zero `kind: "error"` findings. Adapted rule files are customization overlays, analogous
    to the Phase 2 doc edits — NOT `SCAFFOLD_MANIFEST` entries.
  - *Doc customization (Phase 2):* routes every doc touch through `sp:doc-evolve` (project naming,
    stack detection, PRD/ADR drafts).
    The command NEVER creates `SCAFFOLD_MANIFEST` files itself — it edits content the CLI already
    wrote, or writes local-layer overlays the CLI never owned.

**Scaffold-variant parity invariant.** `SCAFFOLD_MANIFEST` ships exactly one
`templates/task/<variant>.md` entry per `TASK_VARIANTS`
(`standard·feature-impl·issue·review·brainstorm·meta`); enforced by
`apps/cli/tests/commands/init.test.ts` to prevent template/manifest drift.

<a id="spur-builder-bump-ver-package-id--all-version---push--spur-builder-drop-tags-package-id--all-version---remote"></a>

#### `spur builder bump-ver <package-id|--all> <version> [--push]` · `spur builder drop-tags <package-id|--all> <version> [--remote]`

**Release plumbing, promoted from `spur-dev` (ADR-051, task 0617).** `builder` hosts the two
release verbs formerly hidden behind the internal `bun run scripts/spur-dev.ts release` command.
The repo-local forwarder `scripts/commands/release.ts` and its `spur-dev` dispatcher cases were
retired in task 1173 — `bun run bump-ver` / `bun run drop-tags` route here directly. Alongside
these release verbs, `builder` hosts **`publish`** (CI npm publish; `bump-ver --check` is the
read-only pre-publish drift guard), **`show-branches`** (read-only branch topology report), the
four flat PR verbs (**`pr-status`**, **`pr-check`**, **`pr-open`**, **`pr-review`**; the former
hidden `pr` alias was removed in task 1290), and the A93/A94 build/bundle/packaging verbs
(`build-cli`, `build-server`, `build-binaries`, `bundle-config`, `bundle-web`, `bundle-plugins`,
`emit-board-types`, `emit-migration-sql`, `verify-pack`, `check-deps`). Any
further `spur-dev` → public-noun promotion requires its own consent-gate entry
(`docs/design/harness-surface-governance.md` §3).

- `bump-ver <package-id> <version> [--push]` — bump one workspace package: rewrite its
  `package.json` version (plus the in-source `binaryVersion` literal in `src/config.ts` when
  present and any `workspace:` pins of consumers), commit
  `chore(release): bump <pkg> to <version>`, create the annotated tag `<pkg>-v<version>`, and
  optionally `--push` the branch + tag.
- `bump-ver --all <version> [--push]` (or a bare `bump-ver <version>`) — bump every package pinned
  via `workspace:` by another workspace package **plus the aggregate package**, then add
  per-package trace tags plus the aggregate publish tag (the aggregate package's own
  `<pkg>-v<version>` tag, or `<rootName>-v<version>` when no aggregate package resolves).
- `drop-tags <package-id> <version> [--remote]` — delete the local tag; `--remote` also deletes it
  on origin.
- `drop-tags --all <version> [--remote]` — drop the per-package + aggregate tags.

A named, versioned root package without `workspaces` is the single release target. Version
checks, bumps, and tag removal use its root `package.json`; private root packages skip npm
version reservation checks. Root-only releases use annotated `v<version>` tags and the normal Git safeguards.

Package ids are unscoped short names (`@gobing-ai/spur` → `spur`). Unknown ids, invalid semver, a
dirty tree, a detached HEAD, or an existing local/origin tag abort with exit 1 and usage text
(`releaseUsage`). Before any manifest mutation `bump-ver` runs the plugin-install-smoke gate
(`bun run plugin-smoke`); a failed gate aborts with the refusal error ("fix the plugin surface
before releasing"), and a repo without the gate script (e.g. throwaway bump-ver test repos)
skips the gate with a visible note. Output and exit behavior are identical to the legacy
`spur-dev release` path.

**Release knobs are project config, not code (`.spur/config.yaml` `builder.bump-ver`).** The tag
separator, publish workflow, commit type/scope, and `gh run list` limit resolve from the merged
global+project config (zod defaults = the original hardcoded values), so projects with different
release conventions configure them instead of patching release scripts:

```yaml
builder:
  bump-ver:
    aggregatePackage: spur      # package whose own tag triggers the publish workflow
    tagVersionSeparator: "-v"   # release tag = <package><separator><version>
    publishWorkflow: publish.yml # workflow the pushed tag triggers
    releaseCommitType: chore
    releaseCommitScope: release
    ghRunListLimit: 5
```

**`aggregatePackage` names the publish trigger, and it must be a package `--all` bumps.** The
aggregate tag is the only tag `--all --push` pushes, so the package it names has to carry the
version the publish gate checks (`tag version == package.json version`). Default: the package
whose full name equals the workspace root manifest name — which only works when the root manifest
is the publishable package (the spur repo itself: `@gobing-ai/spur`). A repo whose root name is
unscoped (`knowledge-kit` vs `@gobing-ai/knowledge-kit`) matches nothing: `--all` bumped only the
`workspace:`-pinned packages and pushed `knowledge-kit-v<version>`, a tag no workflow consumes
(2026-09-15: 0.0.15 was committed and pushed but never published). Set `aggregatePackage` to the
unscoped id of the published package in that shape; an id that matches no workspace package
aborts before any mutation, listing the known ids.

**Marketplace/plugin version carriers.** When `.claude-plugin/marketplace.json` exists, every
listed plugin's `version` (and its own `<source>/plugin.json`) is bumped to the release version in
the same commit — superskill's update check reads the marketplace version first, so leaving it
stale silently degrades staleness detection. Entries are mutated in place; unrelated fields
(e.g. `description`) survive.

**Version carriers are project config (`builder.bump-ver.versionCarriers`).** Beyond the built-in
carriers (workspace `package.json` files; marketplace + entry `plugin.json`; the `binaryVersion`
literal in `src/config.ts`), a repo declares extra ones per project:

```yaml
builder:
  bump-ver:
    versionCarriers:
      - type: plugin-manifest            # repo-wide manifests no marketplace entry covers,
        paths: [.cursor-plugin/plugin.json, .codex-plugin/plugin.json]  # synced + staged with the release
      - type: ts-literal                 # override the probed file/identifier
        file: src/version.ts             #   (package-relative; default src/config.ts)
        identifier: APP_VERSION          #   (default binaryVersion)
```

Example: superskill's git-tracked `.cursor-plugin/` and `.codex-plugin/` mirrors previously went
stale (0.3.1 vs marketplace 0.3.27) because nothing reached them; declaring them as
`plugin-manifest` carriers folds them into every release commit.

**Adding a carrier type is one registration.** Types live in
`apps/cli/src/version-carriers.ts`: `registerCarrierType(name, { schema, ...hooks })` where a type
implements only what it needs — `syncRepoWide` for repo-wide manifest carriers, `probePackageLiteral`
for per-package version literals. Config parsing stays deliberately open (just `type` + fields); the
registry validates each instance at release time and fails loudly with the registered type names
before any mutation. The release flow itself never needs structural edits for a new type.

**Runtime-noise tolerance.** CLI startup eagerly creates the runtime SQLite state
(`.spur/spur.db*`, `.spur/logs/`), which dirties a pristine repo before dispatch; the clean-tree
gate ignores exactly those untracked paths (`status --porcelain -uall`) and still blocks on
anything else.

<a id="spur-builder-show-branches---format-markdownjsontext---base-ref---localremote---pr---limit-n---max-commits-n---hide-contained---theme-name"></a>

#### `spur builder show-branches [--format <markdown|json|text>] [--base <ref>] [--local|--remote] [--pr] [--limit <n>] [--max-commits <n>] [--hide-contained] [--theme <name>]`

**Read-only branch topology report (task 1218, feature A951).** The fifth `builder` verb and the only
read-only one: it enumerates refs through the shared `CommandRunner` seam and writes no ref, config
entry, index entry or worktree. Everything it reports lands in `packages/app`
(`src/services/branch-topology/`); `apps/cli/src/commands/builder/show-branches.ts` owns only the
flags, validation and exit codes (ADR-021).

- One row per branch — local, remote-only (named `<remote>/<branch>`), or the detached HEAD named
  by its short sha — carrying the fork point (`git merge-base` against the base), commits
  ahead/behind (`git rev-list --left-right --count`), the contained flag (`ahead == 0`), the last
  commit date/subject, the worktree path holding it, and, with `--pr`, the open pull-request
  number/state/review decision.
- Base resolution: `--base <ref>`, else the `origin/HEAD` symbolic target, else `main`. A remote ref
  whose local twin points at the same commit folds into one row. `--local` / `--remote` restrict the
  ref namespace (mutually exclusive, exit 1 together) and `--limit <n>` (default 30) caps rows by
  most recent last-commit with the omitted count reported.
- `--format markdown` (default) prints the summary table plus one condensed mermaid `gitGraph`;
  `--format json` prints the raw `BranchTopology` object `{ base, generatedAt, branches[], omitted,
  warnings[] }` (`--json` is its alias, and both formats expose the same row model as `text`).
  The graph keeps the base line, one branch per open ref, at most `--max-commits` (default 3) commit
  nodes per branch with a `+N earlier` summary node, `HIGHLIGHT` tips, `REVERSE` reverts, the tag
  names of the commits it shows, a join back for contained branches (unless `--hide-contained`) and
  an optional `--theme <name>` mermaid init directive.
- `--pr` is the only network path: one `gh pr list` call. A missing or unauthenticated `gh` leaves
  every PR field `null` and adds one warning naming the reason; it never fails the report.
  (`gh@2.102.0` HIGH, anchored at `https://cli.github.com/manual/gh_pr_list` read 2026-10-16: it
  accepts exactly the four requested JSON fields, reports `headRefName` without a remote prefix and
  returns `""` for an undecided review, which the report normalizes to `null` — measured this session
  against this repo's own pull requests.)
- The graph statements above are `mermaid@11.15.0` HIGH, anchored at `apps/web/package.json:28` and
  asserted by `apps/web/tests/branch-topology-graph.heavy.test.ts:155`.
- Exit codes: `0` ok, `1` usage (unknown `--format`, non-positive `--limit`/`--max-commits`, unknown
  base ref, `--local` with `--remote`), `2` git failure (not a repository, `git` missing).

<a id="spur-builder-pr-status--spur-builder-pr-check--spur-builder-pr-open--spur-builder-pr-review"></a>

#### `spur builder build-cli` · `spur builder build-server` · `spur builder build-binaries [--source-root <dir>] [--json] [--json-envelope]`

Compiled artifacts, absorbed from the repository build scripts by A93 1354 (ADR-130 2026-11-16
amendment; consent in `harness-surface-governance.md` §4). `--source-root` defaults to the invocation
cwd and must be a Spur checkout, validated before a lock is taken or a file is patched. Outputs:
`dist/cli/spur`, `dist/server/spur-server`, and the six `dist/cli/spur-<os>-<arch>` assets plus
`dist/cli/SHA256SUMS`. `--json` returns `{ok, sourceRoot, artifacts, diagnostics}`; failures exit
nonzero with `{error: {code: "build", message, sourceRoot}}`. One compile lock beside the patched
dependency dist; both source patches restore on every exit path, including a second-acquisition
failure. Never publishes and never mutates Git. Service:
`packages/app/src/builder/{compile,binaries}.ts` behind `@gobing-ai/spur-app/builder`.

#### `spur builder bundle-config` · `spur builder bundle-web` · `spur builder verify-pack`

Staging and archive inspection, absorbed by A93 1355 (consent: `harness-surface-governance.md` §4).
`bundle-config <out-dir>` and `bundle-web [out-dir]` take `--source-root`, validate the checkout, and
refuse a physically overlapping source/destination; `bundle-web` auto-builds only the checkout's own
missing `dist/web`. `verify-pack <tgz>` needs no checkout: it validates the archive listing before
extraction (no absolute/traversal/link/special members) and takes the version authority from
`package/package.json` inside the archive. Services:
`packages/app/src/builder/{bundle-config,bundle-web,verify-pack}.ts`; the Board facade specifiers
live in `@gobing-ai/spur-contracts` and are re-exported by the web manifest.

#### `spur builder pr-status [--since <iso>] [--head <sha>]` · `spur builder pr-check [--base <branch>] [--scan-only]` · `spur builder pr-open [--base <branch>]` · `spur builder pr-review [--force] [--focus <text>] [--no-wait] [--timeout <s>] [--interval <s>]`

**Four flat PR verbs replacing the `pr <op>` pass-through (task 1219, feature A951).** Each registers
only its own flags plus `--json` and `--status-file` (Commander validates them — an unknown flag
exits 1 naming it, never silently ignored), composes the absorbed `plugins/sp/scripts/pr-reviewing.ts`
operations inside `runPrVerb` (`packages/app/src/services/pr-review/index.ts`), and runs its git/gh
calls and relative status writes in the invocation cwd (ADR-021 — the CLI is a thin transport).

| Verb | Composes | Flags | `--status-file` verdict | Exit |
| --- | --- | --- | --- | --- |
| `pr-status` | status + collect (as `review`) | `--since`, `--head` | — (read-only; writes none) | 0, 2 |
| `pr-check` | preflight → hygiene | `--base`, `--scan-only` | `PASS\|WARN\|BLOCK\|FAIL` | 0, 2 |
| `pr-open` | push → ensure | `--base` | `FOUND\|CREATED\|FAIL` | 0, 2 |
| `pr-review` | request → (wait →) collect | `--force`, `--focus`, `--no-wait`, `--timeout`, `--interval` | `CLEAN\|FINDINGS\|PENDING\|FAIL` | 0, 2, 3 |

- One JSON object per verb: `pr-status` → the status record plus `review` (the collect record, or
  `null` with no PR); `pr-check` → `{ ok, verdict, preflight, hygiene }`; `pr-open` →
  `{ ok, verdict, push, pr }`; `pr-review` → `{ ok, verdict, request, findings }`.
- `pr-check`: preflight (git/gh/repo checks, clean tree, not the base branch) then the `base...HEAD`
  hygiene scan (secrets/`.env`/conflict markers → `BLOCK`, debug residue → `WARN`); a preflight
  `FAIL` stops before hygiene, and `--scan-only` runs hygiene alone for a local review on a dirty
  tree.
- `pr-open`: normal push only (never force; sets upstream when missing), then reuses the branch PR
  or creates one with `gh pr create --fill`; a rejected push stops before any PR work.
- `pr-review`: `--no-wait` posts the request and returns `PENDING`; an already-reviewed HEAD is
  collected without a new request unless `--force` re-requests; a wait timeout exits 3 with
  `PENDING`, never `FAIL`.
- The verbs are the sequencing surface: D66 task 1251 retired the workflow that used to drive them
  (check → precheck → open → review), and the `sp:pr-reviewing` skill now calls `pr-check` →
  `pr-open` → `pr-review` → `pr-status` directly with `--json`. The former `spur builder pr <op>`
  pass-through stayed hidden for one release and was removed by task 1290.

<a id="spur-decision-list---layer---json--spur-decision-show-id---json--spur-decision-run-id---param---evidence---maker---model---json--spur-decision-status---json"></a>

#### `spur decision list [--layer <project|registered|shared>] [--json] [--json-envelope]` · `spur decision show <id> [--json] [--json-envelope]` · `spur decision run <id> [--param <k=v>]... [--evidence <file>]... [--maker <name>] [--json] [--json-envelope]` · `spur decision status [--json] [--json-envelope]`

**Decision catalog surface (task 1093, ADR-117/134).** `decision` is the read/serve transport over
`DecisionService` (`packages/app`) and the `@gobing-ai/ts-ai-decision` hub. Decisions resolve
first-wins across the `project` (`<cwd>/.spur/decisions/`), `registered` (config `decisions.paths`
folders + programmatic registrations), and `shared` (bundled `config/decisions/`) layers.
Full authoring and config keys: `docs/design/decision-catalog.md`; agent-facing reference:
`plugins/sp/skills/spur-cli/references/decision.md`.

- `list [--layer <layer>]` — every visible decision as id/type/layer/catalog-file/description;
  `--layer` filters to one layer; any other value exits `1` (`VALIDATION_FAILED`). Unknown ids
  report `NOT_FOUND`; every other caller mistake reports `VALIDATION_FAILED`.
- `show <id>` — one served contract: parameters, criteria vocabulary, fallback, minConfidence, and
  the effective maker `{name, source}` (`flag → config-decision → config-default →
  catalog-decision → catalog-default`). Unknown id exits 1.
- `run <id>` — serve one outcome. `--param k=v` is repeatable and type-coerced against the
  decision's declared parameters; a parameter without a `default` is required. `--evidence <file>`
  is repeatable; files are redacted and bounded to 2000 chars and ride the hub's implicit
  `instructions` input. `run` **never writes a workflow resultFile**. Every backend-observed
  outcome serves with exit 0 (the envelope carries `source`/`confidence`); exit 1 is reserved for
  caller mistakes caught before the backend: unknown id, unknown parameter, missing required
  parameter, type-invalid parameter, unregistered `--maker`, unreadable evidence file.
- `status` — layer counts, registered makers, per-decision maker resolution, load errors; exit 0
  clean, exit 1 on catalog load errors. `--json` also carries the additive `nounStatus` readiness
  card (A86; [board-settings-tabview](board-settings-tabview.md) §3.3).

All verbs declare `--json` (bare payload) and `--json-envelope` (`{ok, data|error}`); failure
output for `--json` commands is the canonical error envelope only under `--json-envelope`
(ADR-091). The default maker is the hub built-in `typesafe`, so all four verbs work offline.

<a id="spur-agent-trace-runid---follow---timeout-ms---json"></a>

#### `spur agent trace <runId> [--follow] [--timeout <ms>] [--json]`

The ADR-132 execution record as one lineage (1076 R4): `trace <runId>` walks
`coordination_runs.parent_run_id` up to the root and back down, printing each run's kind, status,
parent, exact agent session ids and durable stream. Logic lives in `AgentTraceService`; the CLI is a
thin transport (ADR-130). `--follow` polls until every node is terminal and prints one checkpoint line
before exiting 1 on timeout, matching `spur workflow trace --follow`.

<a id="spur-agent-run-prompt---agent-name---spec-id---continue---model-name---mode-mode---cwd-path---drain---json"></a>

#### `spur agent run <prompt> [--agent <name>] [--spec <id>] [--continue] [--model <name>] [--mode <mode>] [--cwd <path>] [--drain] [--json]`

**The subprocess LLM execution surface.** Every out-of-process model invocation in Spur routes
through this verb: workflow `agent.run` actions, explicit `/sp:dev-* --agent auto|--agent <name>`
subprocess dispatches, and team-mode runs. This keeps subprocess agent resolution, auth, slash-command translation, and team
identity in one place, and is the seam where a future remote/SSE execution channel attaches without
touching callers.

Model-bearing `/sp:dev-*` commands invoked from a live coding-agent session use the host-native
skill/subagent surface by default; omitting `--agent` keeps the host-session default (eligible
model stages may use a native subagent, task 0508) and omitting `--agent` and explicit `--agent inline` resolve identically (task 0687 — eligible
model stages may use a native subagent with host-session fallback). `--agent auto` /
`--agent <name>` force this verb. The four dispatch-surface triggers select the subprocess path
when the selector is omitted/`auto`/a name; explicit `--agent inline` rides the same unified inline resolution (subagent-first, host fallback)
The applied trigger is named. Inline has no isolated workspace, per-stage subprocess action record,
independent timeout/abort boundary, or tier-selected executor. Interactive `dev-run --mode full`
and sequential `dev-runall` are ADR-047 control-inversion cases over `task-pipeline.yaml`;
`dev-idea` and `dev-plan` use the same host driver over `idea-pipeline.yaml` but never dispatch a
native subagent unless the operator asks. Task runs record a pipeline link; all inline runs append
`stage <id> executed inline in session <session-id>` provenance. Explicit dev-command executors
launch the workflow asynchronously so `workflow cancel` owns the worker process group; only a
`killed: true` result certifies that a live process stopped. Direct
`spur agent run`, headless `spur workflow run`, explicit executor selection, and parallel batches
remain subprocess surfaces.
Execute a prompt or slash command via a coding agent. `--agent` (default `auto`) takes a **role**
from the Layer-1 role table — `DEFAULT_AGENT_ROLES` in `packages/config` (ADR-061 / 0572:
`scribe`·cheap, `coder`·standard, `reviewer`·capable-1, `planner`·capable-2; `plugins/sp/references/roles.md`
is a parity-gated projection), optionally re-tiered/re-staged per-project via `agent.roles` (§2.1) —
a configured executor name, a coding-agent binary name, or `auto`. A **role** selects the *starting
tier* and resolution begins at that tier's cheapest eligible executor (R1); the resolved role, tier,
and executor ride the `--json` envelope. An **executor name** is a permanent pin that beats role
routing (R2 — load-bearing for `config/workflows/task-pipeline.yaml`'s deliberate pins; no
deprecation warning). A **bare binary name** (e.g. `codex`, `omp` with no matching executor entry)
keeps working during the transition under a registered shim, with a one-time warning
(`config/transition-shims.json`: `agent-bare-binary-name`). A value that is none of these is
rejected at the flag boundary **before any agent process spawns**, with a message naming both
accepted sets (R3). With no stage and no declaration, `agent.default` is resolved as the **default
role** (0542 R2 — the value domain moved from executor names to roles; recommended value `coder`):
a role uses the new semantics; a configured executor name fails (exit 2) with the fix — set a role
such as `coder` and pin the executor with `--agent <name>` (the `agent-default-executor` shim was
removed); any other value fails naming the accepted roles. On miss, Tier-1 priority applies. The legacy
`current`/`inherit` tokens were removed (ADR-047): they resolve as unknown executor names (exit 2) —
`inline` is the surviving value for "the agent running this session". Host-agent detection reads
`SPUR_AGENT`/`CLAUDE_CODE_ENTRYPOINT`/`TERM_PROGRAM` via `resolveAgentHint`, not `--agent current`.
(`default-by-phase` removed 0452; prompt-regex phase detection `extractPhase` removed 0536 R4 — the
prompt text never derives a stage or role.)
**Declaration sites (0538 R1/R3).** The role travels with the caller, never the prompt: every file
under `plugins/sp/commands/` declares `role:` in its YAML frontmatter (from its row in the Layer-1
table; enforced by `plugins/sp/tests/roles.test.ts`, which fails on a command with no `role:`),
and the command dispatcher threads it into `--agent` so subprocess dispatch routes by the declared
role; workflow `agent.run` steps declare `role:` beside their `agent:` pin; and
`.spur/config.yaml`'s `agent.fleet` members declare an optional `role` — the **primary axis** since 0543: a
member may name the role alone (executor optional) and the roster projection resolves an executor through
the tier ladder; a member declaring at least one of role/executor is the load rule (R4). (Both retired
carriers are gone: `agent.team` was removed with the roster runtime in 0857 and `.spur/fleet.json`
with the fleet-in-config move in 0858; a leftover of either now fails the config load.)
An explicit `--agent` value always wins over a declaration.
**Explicit `--agent` is role-first, then executor-aware (0346 / 0536).** An explicit `--agent <name>`
matches roles first (the vocabulary is closed and pairwise-disjoint from executor names, 0537 R4),
then reuses the executor-first-then-binary lookup as `agent.default` (`resolveExecutorSelector`):
if `agent.executors` has an entry whose `name` matches, that profile's `{ agent, model? }` is used
(the profile's `model` becomes the run model unless the user also passed `--model`); otherwise the
name is resolved as a legacy coding-agent binary. A profile with `disabled: true` (feature B5 / 0796)
**fails with exit 2 naming the profile and the enable-fix before any probe or spawn** — disabled
profiles are never silently substituted. Collision precedence: when an executor and an
agent binary share a name, **the executor wins** (to reach the bare binary, remove or rename the
executor entry). An explicit selector never consults phase / `default-by-phase` config (R8).
**Spec-id addressing (feature G4 / 0537 / 0542).** Under `--drain`, `--spec <id>` (canonical since
0542 R1) is matched against the project's addressable agent spec ids — the declared `agent.fleet`
members plus hand-authored `.spur/agents/<id>.yaml` specs (G72 R2: fleet members are DERIVED from
the declaration and are no longer materialized as files); a match rewrites the
selector to the spec's executor name before the executor-first lookup above runs, and the occupant
pin `spec-id` is set before the rewrite so the ADR-057 wave 1 record persists. The legacy
`--agent <spec-id>` is still accepted as fallback addressing; task 0849 retired its `agent-flag-spec-id`
deprecation warning once the flag-spec-id scan proved no caller remained. The three selector
namespaces — role names (`scribe`/`coder`/`reviewer`/`planner`, task 0535), executor names, and
spec ids — are proven pairwise disjoint at config load (0537 R4), so one `--agent` value can never
mean two things; a config that collides them (executor named `coder`, member id shadowing an
executor, composed spec id equal to an executor name) fails to load naming both colliding names.
**Stage-registry routing (ADR-033).** `auto` resolves on the canonical `stage_id` **derived from
the declared role** — each Layer-1 role folds its declared `stages` (the resolved role map:
`DEFAULT_AGENT_ROLES` merged per-field with any `agent.roles` override), and the dispatch routes
through the folded stage carrying the highest `min_tier` (ties → declaration order). That floor
equals the role's own tier, so derivation never moves where a run starts; it supplies the `model_policy` the escalation ladder needs. The prompt text
never derives a stage (0536 R4) and there is no CLI `--stage` flag — the role every pipeline
`agent.run` step declares (0538 R2) is the input. Before this, the stage was reachable only through
an internal flag no caller set, which left `model_policy`, the fallback chain, and
resource-exhaustion failover inert outside tests. The stage's
`model_policy` starts on the cheapest eligible executor at its `min_tier`
(`cheap`/`standard`/`capable-1`/`capable-2`/`capable-3`, matched against each executor's `tier`
field; 0343 split bare `capable` into quality sub-tiers) and escalates along the ordered `fallback`
chain on an objective failure signal
(`gate-fail`/`timeout`/`insufficient-evidence`/`retry-exhausted`/`resource-exhaustion`/`auth`),
with the escalation record naming the current executor and tier. Legacy bare `capable` normalizes to `capable-1` during
the deprecation window.

**Model binding and capability-filtered selection (task 1255).** A model chosen for the selected
executor — an explicit `--model`/action override or the executor pin's own model — binds to that
executor for the **initial dispatch only**. An escalation (0407/0482) or a disabled-pin re-resolution
(0894) replaces the executor, and the replacement dispatches its own model: a pin- or caller-derived
model name never travels onto a different executor, and model values stay opaque (no name translation,
no provider lookup). Separately, when a stage declares `requiresCapabilities`, every runtime
executor walk skips candidates that cannot satisfy the required execution axes (executor attestation) or
session axes (the runner capability record) — the same two evaluations the pre-spawn guard runs, so
selection and admission answer one question. The filtered walks are the auto/role resolution
(`--agent auto`, a declared role, `agent.default` routing through a role), the fresh disabled-pin
re-resolution, and the stage `model_policy` ladder including its same-tier availability failover, so
an incapable fallback no longer hard-fails a run whose next reachable tier could serve it (task 1261).
Skipping is reported warn-once per stage+candidate with the rejected executor and its unmet axes. A
candidate set with nothing capable fails naming each rejected executor and its unmet axes. The
legacy Tier-1 priority walk is deliberately unfiltered: it runs only when no executor roster exists,
has no attestation to evaluate, and the pre-spawn guard remains authoritative there too. An
**explicit named pin is never filtered or silently substituted**: it resolves as declared and an
incapable one still fails closed at the pre-spawn guard (ADR-118). No requirement means unchanged
resolution; no new flag, verb or policy is added. The stage-registry schema version is 1.3 (1.2 added the `auth` trigger; 1.3 added optional artifact `identity` — the exact task-section/file identity used for the one-writer-per-section projection (F92 0593)).
**Stage floors (cost-aware):** `plan` starts at `capable-2` (escalate to
`capable-3`) so Design is authored at create by default; `refine` floors at `standard` (fallback
`capable-2`) as the blank-Design fallback; `implement` stays `standard`; `verify`/`dogfood` floor at
`capable-1`. Unified `--skip-design` skips feature satellite **and** per-task Design at create.
`default-by-phase` was removed (task 0452 / ADR-033 retirement). Routing uses stage registry
`model_policy` only; migrate legacy configs to `agent.default` + executors + stage tiers.
`--continue` resumes the previous session. `--mode text|json` (default `text`) passes output format
to the agent CLI (Grok maps `text` → `--output-format plain`). `--cwd` sets the working directory.
`--json` emits a machine-readable envelope
(`{ exitCode: number|null, stdout, stderr, signal?, durationMs, resolved }`), where `resolved`
(`{ role?, roleOrigin?, tier?, executor?, agent, source }`, tasks 0536 R1/R2 + 0551) reports the
resolution decision:
the role selector and its resolved tier and the executor entry that won for role routing, the
executor pin for an explicit executor, the canonical agent, and the resolution source
(`role`/`explicit`/`default`/`stage`/`priority`). `roleOrigin` (`'declared' | 'inherited'`, task
0551) records whether the effective role was declared by the caller (a role selector, workflow
`role:` step, or explicit `--agent <role>`) or inherited from the dispatching run's `SPUR_ROLE`
environment (a fanned-out subagent that declared none). When the run is
addressed by a **spec id** (`--spec <id>`, or the legacy `--agent <specId>` matching an agent
spec), the envelope **adds** two optional keys (ADR-057 wave 1 / G4): `occupant`
(`{ specId, agentKind, processId|null, runId, generation }`) — the live occupant pin
retained even after `--drain` rewrites `--agent` to the spec's **executor name** (0537) — and `run`
(`{ status: 'running'|'exited'|'errored', startedAt, completedAt, artifactRefs }`), where
`artifactRefs` is a path-only array (`{ kind: 'result'|'log'|'verdict', path }`) to
project-relative files, never stdout/stderr bodies. A bare `spur agent run --agent codex`
(no spec) creates no occupant and emits neither key. Slash commands like
`/plugin:command` are translated per-agent (claude pass-through, codex `$`, pi/omp `/skill:…`,
others including grok/hermes/opencode → `/plugin-command`).
Team identity (purpose, tags, system prompt) is sourced from the agent **spec** (derived from
the fleet declaration, below), not from `run` flags. `--drain` resolves the addressed `--spec <id>` (or the legacy
`--agent <spec-id>` fallback, whose warn-once notice was retired by task 0849) as an **agent
spec id** (a different namespace from the coding-agent type), folds that spec's pending inbox
messages into the prompt, and rewrites `--agent` to the spec's **executor name** before dispatch
(Phase 1-3 has no live stdin, so prepending is how deferred messages reach the agent). A derived
fleet spec records the executor name beside the coding-agent kind (task 0537): the projected spec
carries `type: <kind>` **and** `executor: <name>`, so the
rewrite resolves back through `resolveExecutor`'s executor-first lookup and restores the
operator's `{ agent, model }` with the executor's declared tier — a spec bound to `codex-sol`
runs on `gpt-5.6-sol` at `capable-3`, not bare `codex` on the default model. For a **role-only**
member (0543 R1) `executor` is the executor the tier ladder resolved (cheapest eligible for the
role's tier — the same funnel `--agent <role>` uses), so the resolution is inspectable on the
spec, not implicit. A spec with no executor field fails at drain, naming the `executor:` field to
add (the `spec-without-executor-field` fallback to the coding-agent type was removed).
A spec whose executor is absent from `agent.executors` (renamed or removed) **fails loudly** at
drain, naming the spec and the missing executor, and no process spawns — it never silently
downgrades to a bare binary. It also
sets a `spec-id` flag (the spec id, **before** rewriting `agent`) so a spec-addressed run
persists an occupant pin + coordination-facing run row in `coordination_runs` (ADR-057 wave 1).
Every run that resolves a DB also records a **run→session mapping** in `history_run_session`
(feature E6 / task 0557): `AgentService` watermarks the agent's session root (a timestamp,
cheap) right before dispatch and, after the agent exits, walks the root for session files
written during the run. Exactly one candidate → `exactness: exact, mechanism: observed`; a
supplied `--session-id`/`--sessionDir` skips observation entirely (`mechanism: supplied`, still
exact); zero candidates, multiple candidates, a concurrent same-agent overlap (R3), or an
unreadable root (R5) record `unresolved` with a NULL `session_id` — never an exact row with a
guessed session. Resolution happens after the run outcome is decided and never fails the run
(R5).

**Retroactive correlation (task 0558, R1b) fills the pre-observation gap.** Imported history
rows predating the mapping (all 1.3M rows carry `run_id` NULL) are correlated by
`RetroCorrelator` (`packages/domain/src/analytics/retro-correlation.ts`): history sessions are
matched by `(source, cwd, ts)` span against run windows built from `system_events`
(`agent.invoke.start` → `agent.invoke.exit` pairs keyed by `run_id`, never `coordination_runs`
which holds 0 rows), writing `exactness: estimated, mechanism: inferred` rows. Invariants:
run cwd is not persisted so cwd is a session-identity dimension, not a per-run filter; an
`exact` row is never shadowed (guarded in `RunSessionDao.insertInferred`, R2); a session
matching zero or several run windows writes nothing and is counted, never a nearest-neighbour
guess (R3); the scan is bounded by an explicit window (indexed on `ts` / `occurred_at`) and
re-runs are idempotent (R4); the report carries correlated / ambiguous / no-candidate row
counts plus the window (R5). An open window (crash/kill, no `exit`) is bounded by the
correlation window's end — never treated as matching everything after it.
Exit 0 on success, 1 on agent-not-found, 2 on invalid arguments, 3 on agent execution failure.

<a id="spur-agent-list---json---specs"></a>
<a id="spur-agent-list---json---specs---server-url"></a>

#### `spur agent list [--json] [--server <url>]`

Detect installed agents; prints `ok|missing <name> [version]`. Backed by `ts-ai-runner`
`AgentDetector` / `DISPLAY_ORDER`. Canonical agents (ts-ai-runner 0.9.3): `claude`, `codex`, `gemini`,
`gemini-api`, `pi`, `omp`, `opencode`, `antigravity-cli`, `openclaw`, `hermes`, `grok`, `deepseek`, `fx`,
`fm` (`antigravity` is a deprecated alias of `antigravity-cli`; `gemini-api-cli` is an alias of
`gemini-api`). Use `spur agent status` to list addressable agent specs.

The hidden compatibility option `agent list --specs` lists declared `agent.fleet` members and
hand-authored `.spur/agents/` files (G72 R2)
(`<id> <type> <role> <executor> <purpose>` — role and executor are distinct columns; an undeclared
role renders `unset`, 0544 R2/R4; `--json` includes the spec path plus `role`/`executor` fields,
omitted when unset). Since 0848 `--specs` also merges live run status from the `spur self serve`
supervisor through `--server <url>`, each row gaining a
`running`/`stopped`/`errored`/`unknown` column and `pid=<n>` where a process exists; an unreachable
server falls back to all `stopped` with a stderr warning.

**Default server resolution (1088 R1, amended by 1444).** With no `--server`, resolution is explicit
flag → nearest ancestor registry entry matching normalized path **and local host** → that entry's
canonical `http://localhost:<gateway.port><prefix>/api`. A stopped upstream or dead recorded port
keeps the canonical route so the gateway can start it; a same-path remote row is never selected.
Only an unregistered project falls back to direct `http://localhost:<server.port>/api`, because no
prefix exists. The gateway root `/api` is never used as a project fallback. An explicit `--server`
always wins, so the flag declares no default. Same resolution for `spur agent status`,
`spur agent start`, and `spur agent stop`.

<a id="spur-agent-status---server-url---json"></a>

#### `spur agent status [--server <url>] [--json]`

One row per agent spec: `id`, `type`, live `status`, `pid=<n>` where a process exists, and the
member session (`<mode>` plus `id=<8-char short>` in resume mode; `-` when none). The CLI never
owns the supervisor: liveness and session come from `GET /api/processes` on the resolved server
(default resolution above, 1088 R1); an unreachable server reports every spec `stopped` with a
stderr warning naming the URL it tried. `--json` carries the full session object plus the spec
`path`, and the additive `nounStatus` readiness card (A86; [board-settings-tabview](board-settings-tabview.md)
§3.3) — present in the empty-spec branch too. Read-only — the state lives in the serve it queries.

<a id="spur-agent-doctor-agent---json---probe-health---force-refresh"></a>

#### `spur agent doctor [agent] [--json] [--probe-health] [--force-refresh]`

Readiness check per agent (same `DISPLAY_ORDER` as list). Text mode prints an aligned table —
`<✓|✗> <usable|missing> <executor-name> <agent-binary> <pinned-model> <capability-tier> <version> <caps> [<owner> <since> <reason>]` with a
`STATUS EXECUTOR AGENT MODEL TIER VERSION CAPS ROLES OWNER SINCE REASON` header and an `N usable, M missing` footer
(feature B4 / 0681; CAPS column feature B8 / 0889; OWNER/SINCE/REASON columns feature B6 / 0893 —
rendered on `disabled` rows only, `—` otherwise). Details per column:

- **EXECUTOR** carries the configured `agent.executors[].name`; the **AGENT** cell carries the underlying
  binary (`omp`, `pi`, …) so aliasing is visible; rows outside any executor config fall back to the agent name.
- **MODEL** shows the *pinned* config model (`agent.executors[].model`) or `—`; probed live model health is
  not a table concern — the single-executor detail view disambiguates via `pinned:` (config) vs `health:`
  (probe) lines. Health probing is **opt-in** (feature B4 / 0683): `--probe-health` passes pinned models
  through to the runner so it probes them; without the flag the models are withheld from the probe set and
  no network/model check runs. The MODEL column always reflects config either way.
- **STATUS** shows `disabled` for a profile with `agent.executors[].disabled: true` (feature B5 / 0796):
such rows are synthesized from config without a probe (`usable: false`, error `disabled by config`), a
full-set inventory still exits 0, and naming a disabled executor directly exits 1 with its row. Since
feature B6 / 0893, `disabled` accepts `boolean | {owner, since, reason}` (a bare `true` is
operator-owned) and disabled rows render their provenance in the OWNER/SINCE/REASON columns.
- **TIER** renders the executor's capability tier (`cheap|standard|capable-*`), distinct from support tier 1/2/3
  (routing introspection only — the task-pipeline size precheck stopped consuming it in 0723), which never appears
  in the table. Declared `agent.executors[].tier`
  wins when the probed name matches a configured executor, else inferred from the name.
- **ROLES** lists pipeline roles this executor could serve (`cheap→scribe`; standard adds coder/reviewer/planner),
  with `*` marking roles where it is the elected (cheapest-usable-by-tier, resolution-order-tiebreak) executor;
  a footer legend explains the star when any row has one.
- **CAPS** (feature B8 / 0889) renders the runner-declared session capability of the underlying agent binary as
  `r✓d✗s✓o✗` (`r`esume-by-id, session `d`ir, persistent `s`tdin, structured `o`utput), `—` when the binary is
  unknown to the runner. Spur reads the record from `@gobing-ai/ts-ai-runner` `getAgentSessionCapability` — it
  never re-declares capabilities. Staleness is core-level (0899): branding prefix/suffix on the detected
  string is not drift; drift is a detected version core that differs from the record's `verifiedAgainst`
  core. When
  it differs, a
  trailing `⚠` marks the cell and text mode emits a `capability-declaration-stale` stderr warning; `--json`
  stays stderr-clean and carries the same facts per agent entry as `capabilities` (the record, `note` included)
  and `capabilityStale: {verifiedAgainst, detected}` (`null` when fresh — or unverifiable: no version core on
  either side, e.g. an `unverified (CLI not installed)` record, never warns).

Arg semantics: a bare **agent/exec name** prints that executor's detail block; a **pipeline role id**
(`coder`, `reviewer`, …) instead renders the full eligible ladder for that role — one line per eligible
agent with the ELECTED marker and per-row failure reasons plus an `N eligible, M usable, elected: X`
summary. `--json` emits `{ agents: [...], cache? }`, each entry adding `capabilityTier`, `model` (pinned or null),
`roles`, and `elected`; each entry also carries `disabled` (feature B5 / 0796, config state) and, feature B8 / 0889,
`capabilities` + `capabilityStale`; feature B6 / 0893 adds `availability {disabled, owner|null, since|null, reason|null}`
per entry plus a top-level `usage` snapshot report (`{capturedAt, age, stale, unreportedExecutors}`; `usage: none` when no
`~/.config/spur/agent-usage.json` exists — informational only, never a warning, never gating; ≥6 h
renders text `stale` and sets `usage.stale: true`); feature 1419 adds `unreportedExecutors`: enabled executors the
current configured set still holds whose provider the usage source never reported (capture-time list intersected
with the executors enabled *now*, so a since-disabled one drops out), rendered as a `; unmeasured: a, b` suffix on the
text `usage:` footer and `[]` when there is nothing to report or the snapshot predates the field; a full-set run adds `cache: {hit, ageMs, path}` — detection results are cached for
60 s at `.spur/run/agent-doctor.json` keyed by an executor-set fingerprint (name/agent/model/tier/disabled), served
only on an exact fresh match, and corrupted/stale/unwritable states degrade silently to a live run; text
mode prints a dated footer note on a hit; `--probe-health` never reads or writes the cache and
`--force-refresh` skips the read, re-runs detection live, and rewrites the file. Under a role selector,
entries are ordered elected-first then resolution order (`agents[0]` is the electee). Auth is neither table column nor surfaced shape (liveness-only gate,
[agent-doctor-inspection-surface](agent-doctor-inspection-surface.md) §4). For **grok**, liveness is tri-state from `XAI_API_KEY` and/or non-empty `~/.grok/auth.json`
(no CLI auth-status verb). Exit 1 if any **tier-1** agent is not usable. Backed by `ts-ai-runner` `DoctorRunner`.
Selector precedence inside the arg: exact executor/agent name first, role id second.

<a id="spur-agent-usage---dry-run---source-name---json---json-envelope"></a>

#### `spur agent usage [--dry-run] [--source <name>] [--json] [--json-envelope]`

Run-once quota-usage producer (feature B6 / 0892, ADR-121; consent row in
[harness-surface-governance](harness-surface-governance.md) §4): executes the external `codexbar`
capture once (`--source <name>`, default `codexbar`), writes the snapshot to
`~/.config/spur/agent-usage.json` (`{captured_at, source, providers, unreported_executors, raw}`;
`SPUR_AGENT_USAGE_SNAPSHOT` overrides the path for tests), maps providers to executors per
[session-pinned-dispatch](session-pinned-dispatch.md) §3.4, and drains the resulting observations
as `owner: quota` events through the single availability writer. Feature 1419 adds
`unreported_executors`: the name-sorted enabled executors that no returned provider (healthy *or*
errored) maps to — the source said nothing about them, so their availability is **unmeasured**, never
headroom. The text output prints one `Unmeasured executors (not reported by <source>): …` line and
`--json` carries `unreportedExecutors`; the capture writes no `changes[]` row and no availability
change for them (the operator `disabled:` flag stays the only demotion lever), and the list drains on
the next capture once the source reports the provider. `--dry-run` computes the list but writes no
snapshot. `--dry-run` prints the would-be
executor changes and writes nothing. A missing/failing capture exits non-zero and changes nothing;
the capture is bounded by a finite deadline (300000 ms default in `CodexbarUsageSource` via
`@gobing-ai/ts-runtime` `NodeProcessExecutor.run({ timeout })`, overridable with
`bootstrap.options.agentUsageCaptureTimeoutMs`), and an interrupted run
(timeout/cancel/signal/error) is unusable even when partial stdout parses — it surfaces as
`UsageSourceError` naming the deadline, never an installation hint, before any write.
Per-provider error entries are skipped and reported; partial-provider application holds only for
normally completed runs, and only providers with a real signal (exhausted/headroom) drive
availability decisions — `no-usage` and errored providers stay diagnostic-only, so an absent
window can neither imply recovery nor hide valid headroom (0907). Reported change `action` values
are delivery semantics (`would-apply`/`applied`/`no-op`/`skipped`/`pending`), not byte-mutation
proof; decision and outcome detail lives in
[session-pinned-dispatch](session-pinned-dispatch.md) §3.4. An external
scheduler (cron/launchd) owns invocation — `spur self serve` never runs it (asserted by test), keeping
the no-hidden-automation posture: no poller, no timer, no serve-side loop. Mapping rules and the
recorded rejected shape (`spur agent doctor --refresh-usage`) live in
[harness-surface-governance](harness-surface-governance.md) §4 and
[session-pinned-dispatch](session-pinned-dispatch.md) §3.

<a id="agent-specs"></a>

#### Agent specs (declared `agent.fleet` members + hand-authored `.spur/agents/<id>.yaml`)

Agent specs are backed by `ts-ai-runner` agent-spec helpers and the app-layer `AgentCoordinationService` /
`FleetService`. There is no CLI authoring verb (`agent create|edit|delete` were removed at the G64
cutover, 2026-09-14): the fleet's specs are DERIVED from the `agent.fleet` declaration whenever they
are resolved (G72 R2 / ADR-086 A3 — instances are derived, not stored, so nothing is written to
`.spur/agents/`), hand-authored files there are merged in, and both are read
through `spur agent status` (`spur agent list --specs` is a hidden alias since A372 1594). Spec ids are validated (`[a-z][a-z0-9_-]{1,63}`).

- **Derived specs record the executor binding (0537).** The projection writes no file: it yields
  `<slug>-<localId>` with the coding-agent kind (`type`, required for the
  runner) **and** the configured executor name (`executor: <name>` beside `type`, e.g. `codex-sol`),
  so `--drain --spec <specId>` can resolve back to the operator's model + tier. `executor` is
  optional on disk for loading, but required to drain: a spec carrying only `type` fails at drain
  naming the field to add (the `spec-without-executor-field` fallback was removed). **Role is the primary axis (0543).** A member
  may declare `role: <scribe|coder|reviewer|planner>` (the Layer-1 role vocabulary —
  `DEFAULT_AGENT_ROLES` in `packages/config`, task 0535) with or without an executor; `purpose` stays human
  annotation. A member declaring a role **and** an executor pins the executor (R2, pin beats policy);
  a member declaring a role **alone** resolves at projection time through the shared tier ladder —
  cheapest executor eligible for the role's tier, the same funnel `--agent <role>` uses (0543 R1) —
  and the spec records **both** the role (`config.role`) and the resolved executor (`executor`), so
  the resolution is inspectable. A member declaring neither role nor executor fails config load
  naming the team id and member position (R4); an unknown role fails naming the value and the
  accepted set (R5). Local id stays `id ?? executor` (0251); a role-only member derives
  `<role>-<n>` by declaration order among same-role role-only members (frozen index — a shifting
  id would break inbox addressing, 0543 R3).

<a id="spur-agent-report---state-workingidleblocked---seq-ns---spec-id---json--spur-agent-join---role-name---id-id---session-id-sid---pid-n---executor-name---json--spur-agent-leave-id---session-id-sid---json"></a>

#### `spur agent report --state <working|idle|blocked> --seq <ns> [--spec <id>] [--json]` · `spur agent join --role <name> [--id <id>] [--session-id <sid>] [--pid <n>] [--executor <name>] [--json]` · `spur agent leave [<id>] [--session-id <sid>] [--json]`

Member lifecycle reporting and guest occupancy (1080/1081; ADR-057 A1, ADR-121 A2).

`agent report` is the lifecycle hook's only CLI call. The `sp` plugin's Claude hooks call it in the
background **only when `SPUR_SPEC_ID` is set** (outside a fleet they make no call), so the strategy
sees a member waiting on a human and the Board can show `needs human`.

- `--state` is required and restricted to `working | idle | blocked`; `--seq` is a required
  nanosecond sequence. A report whose `seq` is not strictly greater than the last accepted one is
  ignored (prints `ignored stale report`); either way the verb exits 0.
- The member id is `--spec` or `SPUR_SPEC_ID`; neither → exit 2 (`no member id (set SPUR_SPEC_ID or --spec)`).
  An unknown `--state` or a non-numeric `--seq` is also exit 2.
- An accepted report writes the `agent.lifecycle.changed` ledger row (`system_events`, no new table);
  the highest-seq accepted row for the actor (racing reports cannot regress it) is the member's current state. `--json` returns
  `{ member, state, seq, accepted, observation }`.
- A **bound** member's report (task 1282) requires `--pin <ownerEpoch>:<occupancyGeneration>`: a
  pinless or malformed pin and a stale pin are both exit 2 before any lifecycle write. The first
  matching report writes `handshakeAt` once (earliest kept) and sets `stageEligible`, completing the
  attached handshake. A plain guest's report path is unchanged.

`agent join` makes a live interactive session a **guest occupant** that pulls its own work instead of
being dispatched to; `agent leave` retires it. Identity is a `coordination_runs` row plus a
`.spur/run/guests/<id>.json` record; the lease is a `ProjectClaimDao` claim on slot `guest:<id>` with
the shared claim TTL. `join --member <id>` binds a **declared** member instead of registering a plain
guest (task 1281): the roster validates role and executor, a capability proof gates the binding, and
it takes the member's occupancy generation plus the `guest:<member-id>` claim, so the record id is the
member's inbox address. Boundary shapes: [verified attached occupants](fleet-attached-occupants.md) §4.

- `join` validates a known Layer-1 role (`scribe | coder | reviewer | planner`), allocates
  `<role>-g<n>` when `--id` is absent, and runs an expiry sweep first. An id colliding with a declared
  member or a live guest, or an unknown role, exits 2. Output: `guest <id> joined as <role>`.
- `leave` defaults to the guest whose record matches `CLAUDE_CODE_SESSION_ID` / `--session-id`; no
  match or an unknown id exits 2. Leaving releases the lease, returns claimed messages to `queued`,
  marks the occupant `exited`, then deletes the record.
- A bound member's leave drains first (task 1282): it stops new assignment and waits up to
  `--drain-timeout <ms>` (default `ATTACHED_DRAIN_GRACE_MS`, one claim TTL = 30 s) for the in-flight
  turn to settle, then retires the occupant; `--json` adds `drained`. An unsettled turn stays
  resumable, and no process is ever signalled.
- A guest is never supervised and never a stage target: role resolution counts declared members only,
  and `spur agent run --spec <guest>` is refused (no executor attestation for a `requiresCapabilities`
  stage). Guests are addressed by message (`--to <guest-id>`); the `fleet-join` skill loops
  `spur agent wait --inbox <id>`.

<a id="spur-agent-wait-specid---role-name---run-runid---until-state---timeout-ms---json--spur-message-send---to-id--role-name-body---from-id---json"></a>

#### `spur agent wait [<specId>] [--role <name>] [--run <runId>] [--until <state>...] [--inbox <id>] [--timeout <ms>] [--json]`

Identity-pinned wait on an occupant run (ADR-057 wave 2 / G4 R4–R5; role-addressed selector per the
ADR-075 amendment, 0685). Addressing is by spec id **or** `--role` — never both: `--role` resolves
against the declared fleet's members (`FleetService.resolve`; vocabulary = `AGENT_ROLE_NAMES` ∪ configured
executor names — the retired `AgentInstanceStore` over spec files is gone, G72 R1) and MUST match
exactly one enabled member. Zero matches → exit 1
(`selector_unmatched`, `count=0`, candidates `none`); multiple → exit 1
(`selector_ambiguous`) naming `count=N` + candidates;
unknown name → exit 2 naming the accepted vocabulary. The resolution collapses onto the SAME
spec-id path below; wait-bearing commands snapshot the same identity pin — pinning semantics are unchanged.
`agent wait` pins the occupant
(`specId`+`runId`+`generation`) and resolves when the first `--until` (OR) is satisfied; default
`idle`. `--run` pins an explicit run (default: latest). Replacement / generation bump / disappearance
fails fast. `message send` carries no wait (G82 1544 retired the occupant wait with the
`occupant-wait` module): it enqueues and returns. Wave 3 (0531)
replaced the 100 ms poll with `followSystemEventsAfter` over the shared ledger — snapshot
`sequence`, then follow `sequence > snapshot` (global monotonic cursor auto-assigned at persist
in `SystemEventDao.insert`).

`--inbox <id>` (1081) is the **guest pull** primitive instead of an occupant wait: it returns 0 as
soon as queued inbox work exists for the joined guest, heartbeating the guest lease on every tick
and retiring an expired guest; exit 1 when the guest is not joined, its lease was released, or
`--timeout` elapses — it never hangs. It is exclusive with a spec id / `--role`.

`--json` errors: `{ error: { code, message } }` with codes `occupant_gone | run_replaced |
wait_stalled | timeout` (exit 1); `--inbox` adds `not-joined | lease-released | timeout`. Member
`blocked` is first-class since 1080 (`agent.lifecycle.changed` via `spur agent report`), but this
projector derives from `agent.invoke.*` only, so `--until blocked` still exits 2 (wave-2 contract
unchanged). No oRPC wait path.

<a id="spur-message-retired-g82-1551"></a>

#### `spur message` — retired (G82 1551)

The noun and its six verbs are removed from the CLI (ADR-051 consent recorded in the G82 feature):
`send`, `inbox`, `show`, `read`, `reply`, `watch`. The operator conversation is an A2A `contextId`
thread — `a2a.threads.send` / `a2a.timeline` / `a2a.requests` over oRPC (`packages/contracts/src/a2a.ts`),
backed by the same private `inbox_messages` ledger `A2aTaskService` owns. The three `sp_message_*` MCP
tools retired with it.

#### `spur agent start <spec-id> [--server <url>] [--json]` · `spur agent stop <spec-id> [--server <url>] [--json]`

Supervised process lifecycle (backed by `SupervisorService` via `spur self serve`). The `spur team` noun was
removed at the G64 cutover (2026-09-14): `assign` → `spur task update --assignee`, `status` →
`spur agent status` (`agent list --specs` is a hidden alias), `up` → fleet roster derivation at serve start. There is no attach verb:
attach is `GET /api/processes/:id/stream` (SSE) plus Board/HTTP clients.

- POST to `<server>/agents/<id>/(start|stop)`. The server defaults to the registered local project's
canonical gateway API (`http://localhost:<gateway.port><prefix>/api`), falling back to direct
`http://localhost:<server.port>/api` only for an unregistered project (1088 R1, amended by 1444);
`--server` overrides. `--json` returns the raw server payload; otherwise `start` prints `started <id> (pid=<pid>, status=<status>)`, `stop` prints `stopped <id>`. Exit 1 on transport failure or server-side error. `start` launches `spur agent loop` under the supervisor and injects caller-identity env into that process: `SPUR_SPEC_ID` (spec id), `SPUR_RUN_ID` (process-generation UUID), and `SPUR_SERVE_URL` from the supervisor constructor or env (ADR-057 wave 1). `SPUR_AGENT` remains the host coding-agent hint, not a spec id. Process-pipe stdin (`POST /api/processes/:id/stdin`) is operator attach, not durable inbox delivery. The spawned loop's lifetime is bound to its serve (1088 R2 — §17 of `docs/03_ARCHITECTURE.md`).

<a id="spur-rule-run---preset-name---file-path---rule-id---fail-on-severity---stop-on-first-severity---fix-mode-mode---dry-run---verbose---json"></a>

#### `spur mcp [--cwd <path>] [--url <mcpUrl> | --gateway]`

Thin stdio→HTTP bridge to the embedded MCP 2.0+ server (`POST /mcp` on `spur self serve`, feature B9,
ADR-152): reads NDJSON from stdin, proxies stateless calls and translates the legacy stdio tool
lifecycle. Always sends `Mcp-Protocol-Version: 2026-07-28` and
`Content-Type: application/json`; attaches `Authorization: Bearer` only when the environment
variable `server.mcp.authEnv` names is set — unset/empty is a loud `CommandError`, never a silent
unauthenticated call. URL resolution: `--url` → the cwd project's canonical gateway prefix
(`http://localhost:<gateway.port><prefix>/mcp` for every registered local entry, independent of
gateway liveness) → direct `server.port` only when unregistered. `--gateway` uses the fixed gateway port
and its own bearer setting. The [embedded MCP server](embedded-mcp-server.md) owns tool and
resource execution.

#### `spur rule run [--preset <name>] [--file <path>] [--rule <id>] [--fail-on <severity>] [--stop-on-first [<severity>]] [--fix-mode <mode>] [--dry-run] [--verbose] [--json]`

Evaluate constraint rules over the working tree. `--preset` (default `recommended-pre-check`) or
`--file` for an ad-hoc rule file; `--rule <id>` filters to one rule. `--fail-on error|warning|info` (default
`error`) sets the exit-1 threshold. `--stop-on-first [<severity>]` (default `error` when bare) stops
evaluation after the first rule with findings at or above the given severity — this controls
**traversal** (when to stop), orthogonal to `--fail-on` which controls **verdict** (what to fail on).
They compose: stop early, then threshold the partial findings via `--fail-on`. Omitting
`--stop-on-first` preserves the default exhaustive scan.

`--fix-mode none|suggest|auto` (default `none`) controls fix collection and application:

- `none` — fixes not collected. Byte-identical to the pre-`--fix-mode` behavior.
- `suggest` — collect candidate fixes, surface them (`fixes[]` in `--json`), **write nothing**.
- `auto` — collect AND apply. Effective per-rule mode is `min(rule.fix.mode, maxFixMode)`.
  `--dry-run` previews the diff without writing.

Exit code is governed by `--fail-on` based on **findings** alone; applying a fix does NOT retroactively
clear the exit code (the operator re-runs to confirm green). `--verbose` streams per-rule progress with
execution time to stderr (e.g. `✓ passed - 0.12s`). Rule roots resolve highest-priority-first:
`SPUR_RULES_PATH`, local `.spur/rules`, the user-global `~/.config/spur/rules`, then the generic demo
rules bundled with `ts-rule-engine` as a fallback so a preset's categories resolve before `spur self init`
seeds the global layer. A run that resolves **zero rules** exits 1. Setting `SPUR_GLOBAL_RULES_DIR`
overrides the global root and suppresses the bundled fallback for a hermetic run. With
`SPUR_SKIP_GLOBAL_CONFIG=true` and no `SPUR_GLOBAL_RULES_DIR`, the user-global `~/.config/spur/rules`
layer is skipped entirely (the same switch that skips `~/.config/spur/config.yaml`), so a stale operator
copy cannot shadow the bundled presets; the bundled fallback still applies. An explicit
`SPUR_GLOBAL_RULES_DIR` always wins over the skip. Backed by `ts-rule-engine`.

<a id="spur-rule-validate---file-path--preset-namepath---kind-type---no-schema---json--spur-rule-list---preset-name---json--spur-rule-trace-run-id---preset-name---status-s---since-date---last-n---json"></a>

#### `spur rule validate [--file <path>|--preset <name>|<path>] [--kind <type>] [--no-schema] [--json]` · `spur rule list [--preset <name>] [--json]` · `spur rule trace [run-id] [--preset <name>] [--status <s>] [--since <date>] [--last <n>] [--json]`

- `validate` — load and normalize a rule file or preset without evaluating it.
- `list` — list the effective rule-file inventory grouped by source layer and category (`local`, `global`,
  and any `SPUR_RULES_PATH` override, deduped by relative path); with `--preset`, list the resolved preset
  rules.
- `trace` — query persisted rule run history from SQLite. No argument: list recent runs (default last 20,
  newest first) with filters `--preset`, `--status` (`done`|`failed`), `--since` (ISO date), `--last` (positive
  integer). With `<run-id>`: per-run detail showing summary metadata and per-rule evaluation rows in
  execution order with finding counts, duration, and status. `--json` returns structured DTOs.
  Runs are persisted inline by `spur rule run` when a DB is available (direct writes from the
  `ts-rule-engine` `RulePersistenceAdapter`; Spur writes via `DbRulePersistenceAdapter`).
  Human and JSON projections add project, source, timing, dry-run/fix policy, applied fixes, outcome,
  per-evaluation severity/evaluator/timestamps, and an exact preset command or source path when safe.
  Finding messages and fix replacement bodies are not projected; malformed optional JSON becomes
  explicit unavailable data without failing the command. Existing JSON keys remain present.
  Backed by `ts-rule-engine`. Help dispatch per §1.0.

<a id="spur-workflow-show-workflowyaml---format-mermaidtodo---json--spur-workflow-validate-workflowyaml---json---no-schema--spur-workflow-run-workflowyaml---run-id-id---vars-json---dry-run---async---from-state-id---from-run-run-id---no-plan---detail-minimalinvocationfull---quiet--silent--verbose---trace-file---steer---no-log---json--spur-workflow-continue-run-id---yes---answer-yesnocancel----answer-text-text---async---no-log---json--spur-workflow-cancel-run-id---json--spur-workflow-list---json--spur-workflow-trace-run-id---workflow-name---status-s---since-date---last-n---follow---poll-ms---output---timeout-ms---json--spur-workflow-clean---older-than-minutes---force---logs---dry-run---json--spur-workflow-progress-run-id---json"></a>

#### `spur workflow show <workflow.yaml> [--format <mermaid|todo>] [--json]` · `spur workflow validate <workflow.yaml> [--json] [--no-schema]` · `spur workflow run <workflow.yaml> [--run-id <id>] [--vars <json>] [--dry-run] [--async] [--from <state-id>] [--from-run <run-id>] [--no-plan] [--detail <minimal|invocation|full>] [--quiet|--silent|--verbose] [--trace-file] [--steer] [--no-log] [--json]` · `spur workflow continue [run-id] [--yes] [--answer <yes|no|cancel> | --answer-text <text>] [--async] [--no-log] [--json]` · `spur workflow cancel <run-id> [--json]` · `spur workflow list [--json]` · `spur workflow trace [run-id] [--workflow <name>] [--status <s>] [--since <date>] [--last <n>] [--view progress] [--follow] [--poll <ms>] [--output] [--timeout <ms>] [--json]` · `spur workflow clean [--older-than <minutes>] [--force] [--logs] [--dry-run] [--json]`

> **Shipped surface (ADR-045 / feature D2, tasks 0426–0429):** `run --no-log` opts out of the
> consolidated `.spur/run/<RUNID>.log` (retained by default otherwise); `trace --follow --output`
> streams that log as a tail -f-equivalent source and is rejected with `--json`; `spur workflow
clean` reclaims retained logs older than `workflows.logRetentionDays` (default 30 days). Shapes:
> [`design/workflow-run-log.md`](workflow-run-log.md).

- `trace <run-id> --view progress` renders the workflow progress projection. The hidden
  `workflow progress <run-id>` alias uses the same renderer. The view requires a run ID and
  rejects `--follow` and `--output`.
- `show <file> [--format <mermaid|todo>] [--json]` — read-only projection of a definition (0695/D7).
  Default prints the fenced mermaid FSM diagram, byte-identical to the pre-flag output (0620).
  `--format todo` prints a declared-step checklist — one `- [ ] <id>` per state/node in declaration
  order, markers after ` — ` (`initial` `terminal` `failure` `pause` `loop-back` `conditional`, then
  `nodeType` when not `action`); state-machine output declares itself an inventory, not a predicted
  execution path — no topological reordering, and `conditional` means "entered only through guarded
  transitions" (no `--vars` prediction). `--json` wraps the selected projection: `{name, kind,
  format: 'todo', steps: WorkflowStep[]}` (each step: `id` + `initial`/`terminal`/`failure`/
  `pause`/`loopBack`/`conditional`, optional `nodeType`) or `{name, kind, format: 'mermaid',
  diagram}`; bare `--json` returns the mermaid envelope. Both envelopes carry `source: {layer,
  path}`, the layer and file that name resolution picked (ADR-113). Unknown `--format` exits 1
  naming both values before file resolution; not-found and schema-invalid errors are identical for every
  format. Consumer: the dev-command layer-1 todo (0696; the original inline driver consumer was retired in 1242).
  Task 1104: the todo `--json` payload additionally carries `plan` — the two-layer A-Z/1-9
  phased plan projected from the definition's `display` annotations (`null` when no state declares
  display; unannotated projections keep the pre-1104 `steps` shape plus `plan: null`). `plan` rows are
  `{label, id, outcome, text, title?, parent?}` with ids `prepare`, `prepare.<n>`, `phase.<key>`,
  state ids, and `report`; letters cap at Z and digits at 9. `workflow validate` rejects a
  half-annotated phase table (missing non-terminal phases, display on terminals, >25 phases,
  >9 states per phase, conflicting `phaseTitle`) with findings naming the offending state or phase.
- `trace <run-id> --view progress [--json]` (hidden alias `progress <run-id> [--json]`) — read-only projection of one run's execution progress
  (D62 / ADR-117). The payload **is** `projectWorkflowProgress`
  (`packages/app/src/workflow/progress-projection.ts`): `{schemaVersion, runId, workflow, status,
  definitionDigest, version?, currentState, states[], transitions[], artifacts[],
  nextTransitions[], diagnostics[], projectedAt}` — current state, each action's attempts
  (`actionRunId`, status, `ok`, started/completed, `durationMs`, `provenance`,
  `estimated`), and the candidate next
  transitions with their eligibility. `apps/cli` renders only; it adds no projection logic and no
  query shape. `provenance` is `host-reported` for an inline-driver row (whose duration came from
  the host session, `estimated` when it was not timed around the action) and `unknown` for an
  engine-written or pre-stamp row. A running or incomplete run exits `0` and leaves
  unanswered values as `unknown`
  (`null` digest/state, absent attempts, `diagnostics` naming what is missing). An unknown run id
  exits `1` with `Run <run-id> not found.` (`NOT_FOUND` under `--json-envelope`).
- `run <file> --from <state-id> [--from-run <run-id>]` — begin a **fresh** run at a declared state
  instead of the definition's entry point (task 1072, ADR-051 consent 2026-10-05; engine
  `WorkflowRunOptions.startState`, ADR-035 in ts-libs). The target must be marked `startable: true`
  in the definition; every other target — undeclared (the refusal lists the valid `startable` ids),
  terminal, a failure state, not opted in, or any `kind: dag` workflow — exits `2` before any run
  row, run record, plan artifact or async worker exists. Var precedence is workflow defaults <
  the source run's last-snapshot effective vars (engine-internal `__*` keys excluded) < `--vars`.
  `--from-run` records `continuedFrom` + `continuedFromDigest` and never mutates the source;
  a differing definition digest warns rather than refusing. `--dry-run --from` walks from the start
  state without executing actions, and `--async --from` threads both flags to the worker.
  `spur workflow trace` (list and single, human and `--json`) and the `.state.json` run-record
  projection surface `startState` / `continuedFrom` additively; a run without `--from` gains neither
  key. The run-start plan marks states that precede the start point `unattempted` with note
  `before start state` — never `completed`.

**`run --async` registration confirmation (task 1259 R2/R7/R8).** After the spawn request the
launcher polls until the run row is traceable or `bootstrap.options.asyncRegisterTimeoutMs` expires.
Only the engine's own `Run not found:` observation counts as "not registered yet"; any other trace
failure (store, read, permission) stops polling and is reported as a **read failure** with a redacted
message — never as a deadline, and never followed by a synchronous replacement run. Both outcomes
exit non-zero with the existing `{status: 'failed', reason, hint}` JSON shape and omit the run id (an
unconfirmed id is not a handle a caller may poll). A deadline diagnostic states that registration was
**not confirmed** within the budget and that the detached worker may still be starting; a read
failure states that the worker may or may not be running. Both point at `spur workflow list` and then
`spur workflow trace <run-id>` and deliberately do **not** recommend an immediate replay. Confirmation
— including a successful observation on the final allowed poll — keeps the unchanged `started`
response, the plan-artifact stamp and exactly one dispatch.

**Async worker launch (`run` and `continue`).** The launcher preserves the executable, optional
runtime entrypoint and command arguments as separate argv elements, including paths with spaces.
POSIX uses individually quoted arguments through `nohup`; Windows uses PowerShell `Start-Process`
with the executable and a Windows-escaped argument line supplied through environment values.
Percent signs, exclamation marks, JSON quotes and trailing backslashes do not pass through `cmd`
expansion. Windows batch launchers (`.cmd` / `.bat`) and NUL-containing arguments are refused.

  Worked example — re-drive the publish tail of a completed daily run after fixing a credential:

  ```bash
  # The source run finished with publishing off, so it skipped the publish channels.
  spur workflow trace kk-daily-20261002 --json | jq '{startState, status}'

  # Continue the CURRENT definition from the publish gate, inheriting the source's vars
  # (its __* internals are dropped) and overriding only what changed.
  spur workflow run workflows/kk-daily-ai-voice.yaml \
    --from daily-publish-prep --from-run kk-daily-20261002 \
    --vars '{"publish_enabled":"true"}' --run-id kk-daily-20261002-tail

  # The new run is its own record; the source stays untouched.
  spur workflow trace kk-daily-20261002-tail --json | jq '{startState, continuedFrom}'
  ```

  A state whose `onEnter` assumes artifacts from earlier states still fails loud when it is used as
  a start point — that is why the marker is an author-level opt-in with no override flag. When a run
  genuinely has to redo an earlier gate, mark that gate `startable` too rather than weakening the
  refusal.
- `validate <file>` — load + Zod-validate a workflow definition.
- **YAML extensions (0533/D4):** a workflow may declare `extensions.actions: [./module.ts]` /
  `extensions.guards: [...]` — relative module paths resolved against the workflow file's own
  directory. `validate`, `run` (incl. `--dry-run`), and `continue` all load them onto the engine
  host before any step (same path for all three). The YAML declaration is the `allowExtensions`
  gate; a missing module, a module without the declared capability, an absolute path, or `..`
  traversal fails the command before any workflow step. Schema: both workflow JSON schemas carry
  `extensions` (0431 parity).
- **Composition findings (0614/ADR-069, ADR-115):** on the valid path `validate` also reports
  composition findings: `--json` adds `composition: {findings[]}` where each finding is
  `{workflow, state, actionKey, level, measure: {kind, measured, threshold?, severity?},
  recommendation}`. `level` is `warn` or `error`; `measure.kind` is `shell-lines`, `shell-chars`,
  `guard-lines`, `agent-run-chars` or `agent-run-output`; `threshold` is the cap the measure
  exceeded. A guard finding names its source state in `state` and `<from>→<to>` in `actionKey`.
  `shell-lines` and `guard-lines` count logical commands (split on newline, `;`, `&&` and `||`;
  blank, `#` and bare structure tokens skipped). Tiers are owned by
  [surface governance](harness-surface-governance.md) §1.2: a `shell` action warns at 6–10 and
  errors >10 logical commands or >800 characters; a shell guard warns at 4–5 and errors >5; an
  `agent.run` `input` errors >1000 characters whatever its shape and otherwise warns when it is
  not slash-led (severity by raw length: <200 low / ≤1000 medium); an `agent.run` with neither
  `expectFile` nor `requireDiff` warns. Human mode prints findings to stderr. Any error-level
  finding exits 1; warn-only findings keep exit 0. Findings are derived from the definition itself
  (`extractResolvedWorkflowFacts`) on the validate path only; `run`, `run --dry-run` and `continue`
  never compute or act on them. `spur-check` fails on an error-level finding in
  `config/workflows/*.yaml` and ignores warn-level ones.
- `run <file> [--run-id <id>] [--vars <json>] [--dry-run] [--async] [--no-plan]` — execute; prints `<status>: <name> -> <finalState>`;
  exit 1 unless `done`. `--vars` takes a JSON object of per-run variable overrides
  (e.g. `--vars '{"taskId":"0042"}'`), merged over the workflow's `vars` for `${vars.*}` resolution.
  `--dry-run` validates the definition and walks the transition graph without executing actions
  — useful for verifying workflow structure before committing side effects.
  **Observability (0114/0310/0365/1064, synchronous human runs):** default output prints the run id and
  plan preview only after the run row commits (latched `workflow.run.started` event, task 1064 / D3),
  ensuring pre-row failures print no run id and leave no orphan records. Output then prints correlated phase/action lines,
  resolved agent/model, redacted invocation summary, bounded live
  stdout/stderr, timeout budget, 30-second liveness, duration/outcome, and explicit `usage unavailable`.
  `--detail minimal` retains compact lines; `--detail invocation` is the default; `--verbose`
  implies full correlation and FSM transitions. `--quiet` keeps only the final summary;
  `--silent` suppresses routine output. `--json` emits only the existing result object.
  `--trace-file` appends the schema-versioned redacted stream under
  `.spur/workflow/<run-id>.jsonl` and propagates to the detached child. `--steer` enables
  synchronous in-process `continue|note|retry|abort` commands at an action's declared
  `steeringBoundary`; it conflicts with `--json` and `--async`, and retry additionally requires an
  explicit idempotent `retryPolicy`. `--no-plan` remains orthogonal. Mechanism, backpressure, redaction,
  and control boundaries:
  [`design/workflow-observability.md`](workflow-observability.md).
  `--async` starts the run in a detached background process and returns the run id immediately.
  0901 R1: a `--run-id` (or discovered) id whose run row already exists refuses before spawn
  instead of silently reusing the existing run (exit 1, `Run "<id>" already exists`); the async
  launcher performs the same pre-flight check, and `continue` reuses the guard for its target id.
  1146 R1 / 1448: a `run` or `continue` that reaches a terminal status (not `paused`) writes
  `.spur/run/<run-id>-summary.md` + `.json` (`writeRunCloseSummary`) and adds `summaryFile` to the
  `--json` result, relative to the run's launch project; a dry run, pause or summary failure omits the key
  and never changes the exit code. `--no-summary` on either verb (forwarded to the `--async` worker) skips the
  files and the field (1146 AC3).
- `continue [run-id] [--yes] [--answer <yes|no|cancel>] [--async] [--no-log]` — resume a paused or
  interrupted (0901 R2) HITL run (E3, design §6 / D04). Omit `run-id` to
  discover the most-recent paused run and confirm (skipped with `--yes`). A headless resume
  (`--json` or non-TTY stdout) without an explicit `--answer` is refused with exit 2 — `--yes`
  only skips the CLI confirm and never answers gates (0901 R3); the `--async` worker forwards the
  caller's `--answer`, so detached CI resumes must pass it too. With `--async` the launcher spawns
  a detached worker, reports `started` once the worker has claimed the run (run-row status leaves
  paused/interrupted, 0901 R4) or `failed` with a hint to rerun synchronously. Resumed runs
  persist the consolidated `.spur/run/<RUNID>.log` and pass shell streams through the secret
  redactor + 64 KiB tail (0901 R5/R6) unless `--no-log`. With a recorded launch
  source (0784 R1), resume replays that exact recorded file from the recorded launch workdir — a
  missing recorded source refuses rather than resolving a same-named replacement; pre-pin rows
  resolve by `workflow_name` with an explicit degraded-identity warning (0784 R2). Checkpoint
  freshness validates in the launch workdir; associated checkpoints must project a nonterminal
  engine state (`pending`/`running`/`approved`). Then `resumeRun`. Works for both lifecycle and
  pipeline runs; exit 1 if no resumable run, the run isn't resumable (only `paused` or
  `interrupted` qualify), or it doesn't resolve to `done`.
  (A state pauses when it declares `pause: true`; the workspace schema supports `pause`.)
- `cancel <run-id>` — mark a single non-terminal run failed; SIGTERM the worker process group when live. Idempotent: already-terminal runs report no change. Bulk/stale variant is `clean`.
- `list` — list workflow YAML files by layer, in resolution order (ADR-113): `project`
  (`<cwd>/.spur/workflows`, always listed, even when missing), one `registered` layer per extra
  `workflows.paths` folder, then `shared` (the installed package's `config/workflows`). `--json`
  returns `{layers: [{id, path}], entries, totalFiles}`; an entry's `source` is its layer id and its
  `description` is the definition's top-level `description`, or `null`. Human output prints every
  layer header, including empty ones.
- `trace` — query persisted workflow run history. No argument: list recent runs (default last 20,
  newest first) with filters `--workflow`, `--status`, `--since`, `--last`. With `<run-id>`:
  per-run timeline of state entries, transitions, and action executions interleaved by `created_at`.
  The supplied id may be any unique prefix of a run id — progress lines print the 8-char prefix, so a
  prefix must resolve. An exact full id wins over a prefix; a unique prefix resolves to that run;
  several matches fail as `Ambiguous run id prefix: <input>; candidates: <ids…>` (at most 20 ids, the
  lookup itself bounded to 21 rows, `substr` not `LIKE`); no match fails as `Run not found: <input>`.
  Resolution runs once, before `--follow` or `--follow --output` opens a record path or starts polling,
  so both watches read the resolved run's durable record.
  The run summary carries `terminalReason` — the authoritative `runs.terminal_reason` (`done`,
  `cancelled`, `failed-check`, `interrupted`, …) — alongside `failureReason`, which is only present
  when the run metadata recorded one.
  `--follow` requires a run id, replays that durable timeline, polls every `--poll` milliseconds
  (default 1000; minimum 50), emits changed action rows, and exits at terminal status. It is a
  human stream and cannot be combined with `--json`. `--output` (requires `--follow`) swaps the
  follow source to a raw tail of the run record in `.spur/memory/runs/<RUNID>.md` (scratch `.spur/run/` and legacy `.log` fallback),
  also a human stream rejected with `--json`; a run started with `--no-log` prints a clear no-log message at terminal
  status instead of hanging. `--timeout <ms>` (0930, requires `--follow`, positive integer) bounds
  the watch: when the deadline passes before the run is terminal — including the `Run not found`
  registration retry window — the follow writes one checkpoint line naming the run id and last
  observed status (`Follow timed out after <ms>ms: run <id> status=<status> — run continues; resume
  with spur workflow trace <id> --follow`) and exits 1; the run itself is never cancelled or
  relaunched by a watch timeout. List/detail/follow share project, run timing/duration/outcome, and exact
  next-action fields. Detail transitions show both endpoints and their persisted time; actions show
  id/node/status/timestamps, allow-listed invocation metadata, bounded error, cost, and existing run
  or partial-work artifacts. Arbitrary action stdout/stderr/argv is never projected; malformed
  `result_json` produces explicit unavailable fields. Existing JSON keys remain present.
- `clean [--older-than <minutes>] [--force] [--logs] [--dry-run]` — housekeeping: finalize orphaned
  runs stuck in `running`/`pending` past a staleness threshold (default 30 min) as failed, and
  reclaim retained run logs older than `workflows.logRetentionDays` (`.spur/config.yaml`, default 30
  days) across both durable run records (`.spur/memory/runs/`) and scratch (`.spur/run/`), protecting
  active runs. Every clean also executes durable evidence migration (`migrateRunStorage`, ADR-131 / E71),
  persisting eligible lasting task verdicts, feature verification receipts, and terminal run-record
  pairs from `.spur/run/` into `.spur/memory/evidence/` and `.spur/memory/runs/` before housekeeping;
  JSON adds `migration: { dryRun, logsOnly, entries, failures }` (honoring `--dry-run` and `--logs`),
  and human mode prints migration counts. After a successful migration, a full clean also reclaims
  top-level `.spur/run/` scratch entries whose newest file mtime is past the same retention (JSON
  `scratch: { retentionDays, dryRun, reclaimed: [{ name, path, mtime }], failures }`), skipping `.log`
  files, `guests/`, git worktrees and entries named for an active run; an ownership-read failure
  reclaims nothing. `--logs` scopes to log reclamation and log-only migration;
  `--dry-run` lists what would be cleaned without writing; `--force` overrides `--older-than`.
  Action lines include the action kind, duration when finalized, and an in-flight/success/failure marker.
  **Per-step cost (0311 / task 0559):** `agent.run` lines carry token usage + cache-hit joined from
  `history_message`'s typed token columns through the `history_run_session` mapping — the action's
  run id → mapped `(source, session_id)` pairs → their message rows. Exact (task 0557) and estimated
  (task 0558 retroactive) mappings are folded and rendered apart, never summed (R2), with `~` marking
  estimated figures; `· cost n/a` when no mapped usage matches (never `$0.00` — 0281/0284
  never-fabricate). An unjoined step appends a footer hinting `spur history import`. Tokens only — no
  currency value is computed or emitted (R3); `history_message.cost_usd` and the pricing tables stay
  unread. `--json` gains a nullable per-action `cost` object (`exact`/`estimated` attribution, each
  with token dims + `cacheHitRatio`), additive so existing consumers are unaffected. Cost is read from
  already-imported history; `trace` never triggers an import. Join + math:
  `packages/domain/src/analytics/run-cost.ts`.
  Backed by `ts-dual-workflow-engine` (`WorkflowService` + `DbWorkflowPersistenceAdapter`).

### Optional DecisionMaker for executed HITL actions

Set the project/global config switch through the existing merged config loader:

```yaml
workflows:
  hitlDecisionMaker: true
```

Absent or `false` returns the existing interactive/default responder unchanged: no DecisionMaker
construction, credentials or network calls are needed. Setting it back to `false` disables the
integration without changing workflow YAML. Existing `hitl.confirm`, `hitl.select`, `hitl.input`
action names, options, events, cancellation and answer variables remain authoritative.

When enabled, the application-owned responder uses A2 for confirm/select and delegates free-text
input. It supplies at most the latest 20 completed non-HITL action outcomes for the same run:
node/kind/success plus bounded error and stdout/stderr/summary text. It excludes environment,
workflow variables, command fields, arbitrary result fields and files; known credentials and configured
secret values are redacted before transmission. Enabling the switch therefore authorizes sending
these selected workflow outputs and the question/options to the configured A2 provider.

The default provider uses `TYPESAFE_API_KEY` from the process environment (never project config),
a 15-second request timeout and zero retries. The served model comes from the SDK's own
`TYPESAFE_DEFAULT_MODEL` environment variable (absent, it falls back to `jev-latest`), also never
project config: the hub forwards a catalog `model:` field to whichever maker runs, and
the provider treats a per-call `model` as its own selector, so the model stays an
environment decision (task 1436 R6). Deploy with an upstream `ts-ai-runner` release that
contains A2: the previously installed 0.5.0 artifact predates these exports, despite the local
upstream source version also being 0.5.0. An unavailable API/export/key, missing evidence, malformed
answer, explicit defer, or confidence/selected probability below 0.9 falls back to the same original
responder. Other options must have strictly lower probabilities. This threshold is conservative
policy, not calibrated proof of better judgments. The fallback retains existing policy, including
an explicitly configured automatic confirm default; it does not force denial or invent an approval.

Stock `task-pipeline.yaml` with `profile=auto` skips approval, so no responder runs there. This
switch affects executed `hitl.*` actions only; it does not change the graph, CLI resume confirmation,
or the requirement for an explicit answer when resuming a paused headless run (ADR-122).

#### Explicit decision modes (task 0911)

`hitl.confirm` and `hitl.select` accept an optional `decision` option making participation explicit
per action. `hitl.input` rejects `decision` at parse time.

```yaml
- kind: hitl.confirm
  options:
    prompt: "Publish?"
    decision:
      mode: never            # always the human responder, even when the switch is on

- kind: hitl.select
  options:
    prompt: "Which route?"
    options: [tutorial, reference]
    decision:
      mode: evidence
      statusVar: decisionStatus   # required identifier, must differ from the answer var
      evidenceNodes: [assess]     # producer state/node ids in this workflow (1..20, unique)
      summaryArtifact: s.md       # optional registered artifact; envelope must match producer evidence
```

Semantics per mode (absent `decision` = 0910 implicit participation, unchanged):

| Mode | Enabled switch | Disabled/absent switch |
| --- | --- | --- |
| `never` | always the original responder; provenance `policy-never` | identical |
| `evidence` | answers only from verified evidence (below) | defers (`disabled`) |
| absent (legacy) | 0910 implicit behavior | 0910 passthrough |

Evidence mode accepts only when: every `evidenceNodes` producer has a completed, unambiguous
latest attempt in the same run; confidence ≥ 0.9 with the selected choice strictly dominant; and,
when a `summaryArtifact` is declared, that it resolves to a registered artifact whose JSON envelope
(`schemaVersion 1`,
matching `runId`/producer node/action id and a summary equal to the producer's recorded redacted
outcome) is at most 8 KiB. Evidence is capped at 20 rows and 2000 redacted characters per row
(32 KiB serialized). Any failure defers: the answer var is cleared to `""` (a stale previous answer
cannot steer the next transition) and, for evidence mode, `statusVar` records `deferred` (`accepted`
on success). Provenance — mode, outcome, reason, provider, confidence, selected probability,
evidence action ids, evidence digest, artifact id, duration — is persisted with the action result
(`action_runs.result_json`) and projected by `spur workflow trace` (a `decision` object on the JSON
action event, plus the human `decision=` line). It is not attached to the run's event metadata, and
raw evidence text and provider exception text never enter it.

`workflow validate` (and `run`) reject: `decision` on `hitl.input`; unknown keys/modes; evidence
mode in `pause: true` states/nodes; more than one evidence action per state/node; select choices
violating the evidence invariants (<2, duplicate, empty, a `defer` choice); and producer nodes
that do not exist in the workflow. Bundled workflows ship explicit `mode: never` on their human
gates, and the `decision-routing-example` fixture (retired from the catalogue by task 0946, D64
§10, kept at `packages/app/tests/services/fixtures/`) demonstrates all three modes.

Offline readiness is projected by `spur self status` as `decisionMaker: {enabled, provider,
credentialPresent, state, connectivity, inlineSupport}` with states `disabled`, `missing-key`,
and `configured-not-probed` (presence check only — no live probe, never echoes the key value).
The aggregate that carries it is additive (A93 1352): `schemaVersion: 1`,
`overallState: ready|degraded|missing`, and ten `sections` (`installation`, `configuration`,
`schema`, `dependencies`, `projects`, `agents`, `decisions`, `corpus`, `workflows`, `gateway`) each
`{state, scope, source, message, data?}`. The machine-scoped `gateway` section (1385) probes
`localhost:<server.gateway.port>/api/health`: `ready` with `data.counters` when the one-port gateway
answers, `not-applicable` when the port is free, and `degraded` when a foreign listener holds it
(a project serve or anything that is not the gateway). Text mode prints one
`gateway counters: requests=… 4xx=… 5xx=… restarts=… since=…` line under it only when the section is
`ready`, so a probe that did not answer is never rendered as zeroes. `spur self status` and the hidden `spur self status` alias
render the same app-owned collector and dispatch before database boot, so reporting readiness never
creates the schema it reports on; ledger-backed sections report `unavailable` rather than empty
counts while the installed ts-db facade has no proven non-mutating read.
Unavailable sections degrade `overallState` without changing the project-scaffold exit contract.
A86 adds an additive `nounStatuses: NounStatus[]` card list built by the shared `collectNounStatuses`
mapper the Board Status tab also reads ([board-settings-tabview](board-settings-tabview.md) §3.3).
Agent process rows use the same reader as `agent status`; decision catalog rows use
`DecisionService.status()` without reading the ledger or calling makers. Optional probes run
concurrently under the shared deadline, and configuration reports the actual global/project paths.
Known limitations: no hot reload (config is read at process start), no live connectivity probe,
and provider probabilities are uncalibrated policy, not measured quality.
