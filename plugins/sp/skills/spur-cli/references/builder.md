---
name: spur-cli-builder
description: "spur-cli noun reference: operate `spur builder` as the release plumbing surface - bump a workspace package (or the `workspace:`-pinned release set) with `bump-ver`, delete release tags with `drop-tags`, with commit + annotated tag + optional push; publish a package to npm with `publish` (and guard version drift with `bump-ver --check`); run the `/sp:dev-pr-review` PR loop with the four flat verbs `pr-status` (read-only status), `pr-check` (submission gate), `pr-open` (push + ensure PR) and `pr-review` (Codex request + wait + collect); report base-relative branch topology with `show-branches`. Promoted from spur-dev (task 0617, ADR-051); frozen at these eight verbs plus, since A93, the six artifact verbs `build-cli`, `build-server`, `build-binaries`, `bundle-config`, `bundle-web`, `verify-pack`."
see_also:
  - spur-cli
---

# spur builder - release plumbing

## MCP tools → CLI fallback

Prefer the `sp_*` tool when the harness exposes it; otherwise run the CLI verb — the result
shapes match. Mapping SSOT: [mcp-tools.md](mcp-tools.md).

| Tool | CLI fallback |
| --- | --- |
| `sp_builder_check_deps` (MCP) | CLI fallback: `spur builder check-deps` |
| `sp_builder_show_branches` (MCP) | CLI fallback: `spur builder show-branches` |


`spur builder` is the CLI for **version bumps and release tags**, plus the PR-review loop and the
read-only branch report. It wraps the internal
`release-ops` implementation behind a public eight-verb surface. The repo-local release forwarder
and its `spur-dev` dispatcher cases were retired in task 1173; the
root `bun run bump-ver` / `bun run drop-tags` names route to `spur builder` directly. Package ids are
the unscoped short names (`@gobing-ai/spur` → `spur`); the released set and the aggregate tag are
discovered from the repo's own workspace manifests, so the same code serves any git+semver
monorepo.

This noun is **frozen at exactly thirteen verbs** (`bump-ver`, `drop-tags`, `publish` from the 2026-10-15
script-absorption entries; `show-branches` and the four flat PR verbs `pr-status`, `pr-check`,
`pr-open`, `pr-review` from the 2026-10-16 feature-A951 entries; `build-cli`, `build-server`,
`build-binaries`, `bundle-config`, `bundle-web`, `verify-pack` from the A93 2026-11-16 entry; plus, since A94 1410, `bundle-plugins`,
`emit-board-types`, `emit-migration-sql` (`bundle-laya-worker` was removed by P12 1529 with its
source package `ts-laya-mlx`); and since A94 1411, `check-deps`,
which absorbed `link-check` and `dependency-drift-check`) by operator consent
(`docs/design/harness-surface-governance.md` §3 and the A93 row in §4) — do not invent additional
`builder` subcommands.
The former `pr <op>` pass-through was removed by task 1290 (two-level `spur <noun> <verb>` rule).

## Verb map

<!-- generated:inventory:noun:builder -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `build-binaries` | *Plumbing (hidden).* — | `--entry` `--json` `--json-envelope` `--name` `--out` `--source-root` `--targets` |
| `build-cli` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `build-server` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `bump-ver` | Bump one workspace package (or every released package with --all), rewrite workspace pins, commit, and tag. A bare version bumps all: spur builder bump-ver 0.1.4 # every released package spur builder bump-ver spur 0.1.4 # one package by id spur builder bump-ver --check spur # pre-publish drift guard (read-only) --check fails (exit 1) when .claude-plugin/marketplace.json or a listed plugin.json drifted from the package version; target defaults to the aggregate package. | `--all` `--check` `--json` `--json-envelope` `--push` |
| `bundle-config` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `bundle-plugins` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `bundle-web` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `check-deps` | — | `--json` `--json-envelope` `--scope` |
| `drop-tags` | Delete one package release tag (or every released tag plus the aggregate with --all / a bare version). Use --remote to also delete on origin. | `--all` `--json` `--json-envelope` `--remote` |
| `emit-board-types` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `emit-migration-sql` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--source-root` |
| `pr-check` | Preflight (git/gh/repo checks, clean tree, not the base branch) then the hygiene scan of base...HEAD for secrets/.env/conflict markers (BLOCK) and debug residue (WARN). A preflight FAIL stops before hygiene. `--scan-only` runs hygiene alone, for a local review on a dirty tree. Exit codes: 0 ok · 2 BLOCK/preflight FAIL/probe failure. | `--base` `--json` `--scan-only` `--status-file` |
| `pr-open` | Push the branch (normal push only — never force; sets upstream when missing), then reuse the branch PR or create one with `gh pr create --fill`. A rejected push stops before any PR work. Exit codes: 0 ok · 2 push rejected or ensure failed. | `--base` `--json` `--status-file` |
| `pr-review` | Post the `@codex review` request (per-HEAD dedupe unless --force), poll for the result, then collect it. An already-reviewed HEAD is collected without a new request; an in-flight request or --no-wait returns PENDING. Exit codes: 0 ok · 2 hard failure · 3 wait timeout (verdict PENDING — pending, never failure). | `--focus` `--force` `--interval` `--json` `--no-wait` `--status-file` `--timeout` |
| `pr-status` | Read-only composition of the status and collect operations: repository, branch, PR/base, local changes, CI and Codex state, plus `review` — the current-HEAD Codex record when the branch has a PR, else null. Writes no verdict: a status probe is not a gate. Exit codes: 0 ok · 2 probe failure. | `--head` `--json` `--since` `--status-file` |
| `publish` | CI publish for npm Trusted Publishing (OIDC): rewrite workspace:/catalog: ranges in <dir>/package.json, run `bun run build:bundle`, `npm publish --access public`, and restore the manifest on every exit path. | `--otp` |
| `show-branches` | Report every branch against a base ref, read-only: fork point, commits ahead/behind, contained flag, last commit, worktree binding, and (with --pr) open pull-request state. Base resolution: --base, else the origin/HEAD target, else main. markdown (default) prints the summary table and one condensed mermaid gitGraph; json prints the raw BranchTopology object; text prints the aligned table only. Exit codes: 0 ok · 1 usage (bad --format/--limit/--max-commits, unknown base ref, --local with --remote) · 2 git failure (not a repository, git missing). | `--base` `--format` `--hide-contained` `--json` `--limit` `--local` `--max-commits` `--pr` `--remote` `--theme` |
| `verify-pack` | *Plumbing (hidden).* — | `--json` `--json-envelope` `--require` |
<!-- /generated:inventory:noun:builder -->

A bare `bump-ver <version>` (single positional that parses as semver) or explicit `--all` bumps
every package pinned via `workspace:` by another workspace package, then adds per-package trace
tags plus the aggregate `@<scope>/<root>-v<version>` publish tag. `drop-tags --all` mirrors that
for deletion.

**Exit codes:** `0` success, `1` error (invalid semver, unknown package id, dirty tree, detached
HEAD, or an existing local/origin tag). Release preflight errors abort before mutation. `publish` temporarily rewrites dependency
ranges for packaging and restores the original manifest in `finally`, including build/publish
failures; npm publication itself is an external side effect.

## `build-cli` / `build-server` / `build-binaries` - compiled artifacts

```bash
spur builder build-cli                       # this checkout -> dist/cli/spur
spur builder build-server --source-root ../other-checkout
spur builder build-binaries --json           # six targets + dist/cli/SHA256SUMS
```

The compile implementation lives in `@gobing-ai/spur-app/builder`; package scripts and CI call
the source CLI directly (`bun apps/cli/src/index.ts builder …`), which boots without the generated
config bundle, so a build never depends on its own output (A94, task 1410). `--source-root`
must be a Spur checkout and is validated before any lock or patch. Both compile patches are restored
on every exit path, a second patch-acquisition failure still restores the first, and the single
`.spur-compile.lock` refuses a concurrent build. Failures exit nonzero and never publish.

A94 1410/1411 retire the matching `scripts/spur-dev.ts` routes (`link-check` and
`dependency-drift-check` both point at `spur builder check-deps`). Specifically: the retired `bundle-plugins` dispatcher route
(and `emit-board-types`, `emit-migration-sql`) now prints the replacement and
exits 2, and the package build chains call `spur builder <verb>` instead.

## `bundle-config` / `bundle-web` / `bundle-plugins` / `emit-board-types` / `emit-migration-sql` / `verify-pack` - staging, generation and inspection

```bash
spur builder bundle-config apps/cli/config
spur builder bundle-web --source-root ../checkout
spur builder verify-pack apps/cli/spur-0.4.36.tgz --json
spur builder bundle-plugins --source-root ../checkout --json
spur builder emit-board-types --source-root ../checkout
spur builder emit-migration-sql --source-root ../checkout
```

`bundle-config` prunes authoring fixtures, injects `$schema` directives and refuses a target that
physically overlaps its source (symlinks resolved) — the guard that once deleted a real `config/`.
`bundle-web` stages `dist/web` into `apps/cli/web`, auto-building only the checkout's own missing
`dist/web`, and refuses a board whose `board-runtime.json` or import map is missing, invalid, or
maps a facade to an absent asset. `verify-pack` validates the archive listing (absolute, traversal,
link and special members are refused) BEFORE extraction, extracts into a private temp dir that is
always removed, and compares plugin/marketplace versions against the archive's own
`package/package.json` — never the verifier's checkout.

## `bump-ver` - bump and tag a release

```bash
spur builder bump-ver --check               # aggregate marketplace/plugin version drift, read-only
spur builder bump-ver --check spur          # named package drift, read-only
spur builder bump-ver spur 0.1.4            # one package: manifest, pins, commit, tag @gobing-ai/spur-v0.1.4
spur builder bump-ver --all 0.1.4           # every workspace:-pinned package + aggregate tag
spur builder bump-ver --all 0.1.4 --push    # also push branch + tags to origin
```

`--check` accepts only an optional package id; it rejects a version argument and `--all`/`--push`.
Normal bump mode requires a version. `publish <dir> [--otp <code>]` builds and publishes the
package using native argv, then restores the original manifest on success or failure.

## `drop-tags` - delete release tags

```bash
spur builder drop-tags spur 0.1.4           # delete the local tag @gobing-ai/spur-v0.1.4
spur builder drop-tags --all 0.1.4 --remote # delete per-package + aggregate tags, locally and on origin
```

## `pr-status`, `pr-check`, `pr-open`, `pr-review` - the PR-review loop

```bash
spur builder pr-status --json                          # read-only composite status + .review
spur builder pr-check --base main --json               # preflight + hygiene submission gate
spur builder pr-check --scan-only --json               # hygiene alone (local review on a dirty tree)
spur builder pr-open --base main --json                # push, then reuse or create the PR
spur builder pr-review --focus "migration safety" --json   # request → wait → collect
spur builder pr-review --no-wait --json                # post the request, return PENDING
spur builder pr-review --force --json                  # force a fresh review of the current HEAD
```

Four flat verbs over the ops absorbed from `plugins/sp/scripts/pr-reviewing.ts` (script-absorption
PR-7); sequenced directly by `sp:pr-reviewing`. Each composes existing ops and embeds their records in
one JSON object per verb: `pr-status` → the status object plus `review` (collect, or `null` with no
PR); `pr-check` → `{ ok, verdict, preflight, hygiene }`; `pr-open` → `{ ok, verdict, push, pr }`;
`pr-review` → `{ ok, verdict, request, findings }`.

- **`--status-file`** holds the verb's one-word verdict: `PASS`/`WARN`/`BLOCK`/`FAIL` (`pr-check`),
  `FOUND`/`CREATED`/`FAIL` (`pr-open`), `CLEAN`/`FINDINGS`/`PENDING`/`FAIL` (`pr-review`).
  `pr-status` is read-only and writes none.
- **Exit codes:** `0` ok, `1` usage, `2` hard failure, `3` wait timeout — exit 3 is `PENDING`
  (pending, never failure; collect later with `pr-status`).
- **`--head`:** `pr-status` pins the reviewed commit; it defaults to the current local HEAD, and an
  explicit pin that no longer matches the PR head fails loud instead of reporting a moved commit.
- **Deduping:** `pr-review` collects without a new request when the exact HEAD is already reviewed,
  and returns `PENDING` when a marked request is still in flight; `--force` requests a fresh review
  of the current HEAD regardless. Never force-pushes.

## `show-branches` - read-only branch topology report

```bash
spur builder show-branches                      # markdown: summary table + condensed mermaid gitGraph
spur builder show-branches --base origin/main   # measure every branch against another base
spur builder show-branches --format json        # raw { base, generatedAt, branches[], omitted, warnings[] }
spur builder show-branches --pr --limit 50      # add open pull-request state, keep up to 50 rows
```

One row per branch — local, remote-only, or the detached HEAD by short sha — with the fork point,
commits ahead/behind the base, the contained flag (`ahead == 0`, i.e. everything in it is already in
the base), the last commit, and the worktree path that has it checked out. Base resolution is
`--base <ref>`, else the `origin/HEAD` target, else `main`. `--local` / `--remote` filter the ref
namespace (mutually exclusive), `--limit <n>` (default 30) caps rows by most recent commit and
reports the omitted count, and `--pr` adds the open pull-request number/state/review decision from a
single `gh pr list` call (a missing or unauthenticated `gh` degrades to null PR fields plus one
warning, never a failure).

| Flag | Description |
| ---- | ----------- |
| `--format <markdown\|json\|text>` | Output format; `markdown` is the default |
| `--json` | Alias of `--format json` |
| `--base <ref>` | Base ref (default: the `origin/HEAD` target, else `main`) |
| `--local` / `--remote` | Restrict to local or remote branches |
| `--pr` | Enrich rows with open pull-request state (one `gh pr list` call) |
| `--limit <n>` | Maximum branch rows (default 30) |
| `--max-commits <n>` | Maximum commit nodes per branch line in the graph (default 3) |
| `--hide-contained` | Drop contained branches from the graph instead of drawing their join |
| `--theme <name>` | Mermaid theme for the graph init directive |

The graph draws the base line, one `branch` per open branch, a `+N earlier` summary node for the
commits a cap hides, `HIGHLIGHT` tips, `REVERSE` reverts and the tag names of the commits it shows.
Read-only: it never creates, moves or deletes a ref, config entry, index entry or worktree.

The graph rules are `mermaid@11.15.0` HIGH, pinned at `apps/web/package.json:28` and asserted by
`apps/web/tests/branch-topology-graph.heavy.test.ts:155`. The `--pr` vocabulary is `gh@2.102.0` HIGH at
`https://cli.github.com/manual/gh_pr_list` (read 2026-10-16), measured against this repo's own PRs.

**Exit codes:** `0` ok, `1` usage (unknown `--format`, non-positive `--limit`/`--max-commits`,
unknown base ref, `--local` with `--remote`), `2` git failure (not a repository, `git` missing).
