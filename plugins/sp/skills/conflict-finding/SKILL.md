---
name: conflict-finding
description: "Authority-aware semantic audit across source, task files, feature files, and project authority files — detect conflicts, resolve claim-specific authority, collect reproducible evidence, and route confirmed repairs through owner surfaces. Triggers: find conflict, conflict audit, semantic conflict, authority mismatch, stale projection."
requires: [cli:spur, local-fs]
license: Apache-2.0
version: 1.0.0
metadata:
  author: spur
  platforms: "claude-code,codex,openclaw,opencode,antigravity,pi"
  category: analysis-core
  interactions:
    - audit
    - remediation
  pipeline_steps:
    - discover
    - compare
    - resolve
    - report
    - remediate
  openclaw:
    emoji: "🧭"
see_also:
  - sp:doc-evolve
  - sp:spur-cli
  - sp:code-verification
  - sp:spur-dev
---

# sp:conflict-finding — Authority-Aware Indexed Conflict Audit

A prompt-first, authority-aware audit across the four pillars — **source code**, **task files**,
**feature files**, and **project authority files** — that discovers conflicts, resolves claim-specific
authority, collects reproducible evidence, and routes confirmed repairs through each artifact owner's
existing harness surface.

**Honesty contract:** v1 is prompt-first. The model performs subject clustering, claim-specific
authority reasoning, and semantic comparison; existing deterministic tools (`git`, `rg`,
`spur task/feature --json`, `spur … check`, `sp:doc-evolve` audit surfaces) gather facts. V1 adds no
TypeScript analyzer, database, vector index, embedding pipeline, persistent cache, new runtime
dependency, or dedicated subagent.

## When to Use

**Trigger phrases:** "find conflict", "conflict audit", "semantic conflict", "authority mismatch",
"stale projection", "do the docs and code agree", "audit the corpus"

**Use PROACTIVELY when:**

- A claim in one pillar appears to contradict another pillar (source↔task, source↔feature,
  source↔authority, task↔feature, task↔authority, feature↔authority).
- A task or feature's status, AC, or requirements may have drifted from the implemented surface.
- A derived projection (architecture/design/docs) may have diverged from its authority (ADR/PRD).
- The operator wants a reproducible evidence envelope before authorizing any repair.

**Do NOT use for:**

- Debugging a specific runtime failure — use `sp:sys-debugging`.
- Code review — use `sp:code-review` / `sp:code-verification`.
- General documentation drift maintenance — use `sp:doc-evolve`.
- Performing repairs automatically — this skill only audits and (with `--resolve`) proposes
  confirmed, owner-routed repairs; it never mutates without explicit confirmation (interactive, or
  the operator's explicit `--auto` pre-approval of eligible items).

## Arguments

| Argument                                             | Description                                                                                                                                          | Default         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `--tasks <selector>`                                 | Task set (comma WBS list or `feature:<id>`, batch selector grammar) seeding the audit.                                                                | —               |
| `--feature <id>[,<id>]`                              | Union of the `feature:<id>` task sets plus the feature records themselves, seeding the audit.                                                        | —               |
| `--scope <path>[,<path>]`                            | Tracked files under one or more existing paths, seeding the audit.                                                                                   | —               |
| `[<wbs\|path>]`                                      | Deprecated positional alias for `--tasks <wbs>` / `--scope <path>` (one release).                                                                    | —               |
| `--pillar <source\|tasks\|features\|authority\|all>` | Limit the internal audit to one pillar; the minimum authorities needed to judge it still load.                                                       | `all`           |
| `--mode <adaptive\|full>`                            | Scan protocol — `adaptive` reuses fresh, provenance-verifiable indexed context and discloses skipped areas; `full` forces a cold comprehensive scan. | `adaptive`      |
| `--resolve`                                          | Enable the proposal, confirmation, and owner-routed remediation workflow. Its absence guarantees no source/corpus/numbered-doc mutation.             | off             |
| `--auto`                                             | Under `--resolve`, pre-approve the eligible repair set at the confirmation gate (Step 10). Requires `--resolve`.                                    | off             |
| `--agent <inline\|auto\|name>`                       | Who runs the model-bearing analysis. `inline` is the default; `--agent auto`/a named executor isolates the analysis. Not a dedicated subagent.       | `inline`        |
| `--json`                                             | Emit the same result envelope as Markdown as JSON. Never implies deterministic semantic reasoning.                                                   | off             |

## The 10-Step Audit Protocol

```
target + flags
  → PARSE & GUARD     resolve + freeze the target set; confirm repository root; set audit-only vs resolve mode
  → DISCOVER AUTHORITY  read entry/process rules; build the claim-specific authority matrix
  → PREFLIGHT         git, rg, spur task/feature --json, relevant spur … check, doc-evolve audit
  → INVENTORY         four-pillar inventory: pillar, identity, path, anchor, freshness, scan status
  → CANDIDATE GRAPH   join claims via explicit links, WBS/feature IDs, AC titles, symbols, commands,
                      flags, schemas, config keys, normalized domain terms
  → WITHIN-PILLAR     contradictions, stale projections, duplicates, omissions, orphans, ambiguity
  → CROSS-PILLAR      all six applicable boundaries
  → CLASSIFY          lifecycle, supersession, abstraction-level, intentional-deprecation challenges
  → REPORT            order by severity then confidence; coverage, unresolved authority, scan cost
  → REMEDIATE         only with --resolve and explicit (or --auto pre-) confirmation + freshness recheck
```

### Step 1 — Parse and guard

Resolve the target and `--pillar`; confirm the repository root; establish **audit-only** versus
`--resolve` mode.

**Target selection.** At most one of `--tasks`, `--feature`, `--scope` (a deprecated positional
beside an explicit selector counts as a second kind) — more than one refuses the audit naming the
conflicting selectors. None → the whole project. Resolve the set **once** and freeze it:

- `--tasks` / `--feature` go through the shared batch resolver
  ([execution-batch.md § Step 1](../spur-dev/references/execution-batch.md#step-1--selector-resolution-r1));
  `--feature <id>[,<id>]` is sugar for the union of the `feature:<id>` sets, and the feature records
  join the seed set. Status pseudo-lists and `ready` are refused. An unresolvable WBS/feature refuses
  the audit.
- `--scope` paths must exist; normalize them, drop duplicates, collapse nested paths to the ancestor.
- Deprecated positional: a `^\d{4}$` token with a resolvable task → `--tasks <wbs>`; an existing path
  → `--scope <path>`; anything else refuses. Emit a deprecation warning naming the replacement.

The frozen objects **seed one audit** — they are the starting nodes of the candidate graph (Step 5),
not the boundary of what may be read: the authorities and counterpart artifacts needed to judge them
still load. One audit, not one per object, so conflicts *between* selected objects stay visible.
Every finding names the seed object(s) it traces to; `coverage` accounts per seed object.

For a resumed audit, load the [investigation continuation contract](../spur-dev/references/investigation-continuation.md)
before resolving the selector. Reuse its frozen seed set, scope digest, source revision, inventory,
and evidence artifacts; do not run a fresh selector and call it continuation.

`--auto` without `--resolve` refuses the audit (it has no gate to skip in audit mode).

Without `--resolve`, the run is strictly read-only: no source, corpus, or
numbered-document mutation of any kind. With `--resolve`, no write happens until a repair set is
presented, explicitly confirmed, and freshness-revalidated.

Validate every enum flag against the domain declared by the command surface
(`plugins/sp/commands/dev-find.md`, conflict lens): `--pillar` ∈ `source|tasks|features|authority|all`,
`--mode` ∈ `adaptive|full`, `--agent` ∈ `inline|auto|name`. An out-of-domain value **refuses** the
audit before any discovery work — report the received value, the flag's valid domain, and stop;
never silently coerce or ignore it.

### Step 2 — Discover local authority

Read entry/process rules (`AGENTS.md`, `docs/99_PROJECT_CONSTITUTION.md`) before interpreting any
difference. Build the claim-specific authority matrix — authority is resolved for a **subject +
claim type**, never for a whole file. The default authority set is `AGENTS.md`, `docs/00_ADR.md`,
`docs/01_PRD.md`, `docs/03_ARCHITECTURE.md`, `docs/04_DESIGN.md`, `docs/05_FEATURES.md`,
`docs/99_PROJECT_CONSTITUTION.md` when present; absent optional files are reported without blocking
the audit. Full matrix and fallback rules: [references/authority-resolution.md](references/authority-resolution.md).

### Step 3 — Run deterministic preflight

Use `git`, `rg`, `spur task/feature … --json`, relevant `spur … check`, and `sp:doc-evolve` audit
surfaces when available. Tool failures become **coverage evidence**, never silent omission; record
them in `errors` and degrade `coverage.complete` accordingly.

### Step 4 — Build inventories

For each pillar record: identity, path, anchor, provenance/freshness, and scan status. Optional
files may be absent; a selected pillar may **not** be silently omitted. Unavailable line numbers
must be replaced with a stable structural anchor (heading, symbol, WBS, feature ID, command), never
fabricated.

### Step 5 — Build the candidate graph

Join claims using explicit links, WBS/feature IDs, dependencies, AC titles, paths, symbols,
command/flag names, DTO/schema/config keys, and normalized domain terms. **Do not compare every
artifact with every other artifact** — an unbounded all-pairs comparison is prohibited. See
[references/comparison-protocol.md](references/comparison-protocol.md).

### Step 6 — Audit within each pillar

- **Source**: contracts/implementations/tests/config/registrations.
- **Tasks**: requirements/AC/dependencies/status/solution.
- **Features**: hierarchy/AC/status/index projections.
- **Authority**: ownership/decision/scope/process projections.

### Step 7 — Audit all applicable cross-pillar boundaries

source↔task, source↔feature, source↔authority, task↔feature, task↔authority, feature↔authority —
every boundary applicable to the selected scope.

### Step 8 — Classify and challenge

Before asserting a conflict, test each candidate against lifecycle, supersession,
abstraction-level, and intentional-deprecation explanations. Mere wording or abstraction-level
difference is **not** a conflict. Low confidence never disappears — it is reported as a candidate or
unresolved item, not promoted to a definitive conflict.

### Step 9 — Report

Order findings by severity then confidence. Show clean boundaries, unresolved authority, coverage
gaps, reused context, scan cost, and the recommended owner. Markdown and `--json` carry the same
findings, evidence, authority provenance, coverage, unresolved decisions, and remediation state. See
[references/finding-contract.md](references/finding-contract.md).

### Step 10 — Remediate only when requested

With `--resolve`: present the proposed repair set, obtain explicit confirmation (or, under
`--auto`, the pre-approval of the eligible subset — [remediation-routing.md §2.2a](references/remediation-routing.md#22a---auto-pre-approval)),
revalidate evidence freshness, then route each approved repair through its verified owner surface. Report the completed,
failed, and untouched sets; never silently roll forward past a partial failure. See
[references/remediation-routing.md](references/remediation-routing.md).

## Output

**Default:** a Markdown audit report with ordered findings, coverage accounting, and unresolved
items; no mutation.

**With `--json`:** the same envelope as machine-readable JSON.

```json
{
  "schema_version": 1,
  "command": "dev-find-conflict",
  "scope": "scope:docs/00_ADR.md",
  "mode": "adaptive",
  "pillars": ["authority"],
  "authority_map": {},
  "inventory": [],
  "findings": [],
  "unresolved": [],
  "coverage": { "complete": true },
  "cost": {},
  "remediation": {},
  "errors": []
}
```

Top-level JSON keys: `schema_version, command, scope, mode, pillars, authority_map, inventory,
findings, unresolved, coverage, cost, remediation, errors`.

Every long-running audit also records the `spur.investigation-resume/v1` payload in the existing
handoff/checkpoint/run artifacts: frozen scope, source revision, evidence paths/status, unresolved
questions, and ordered next actions. A stale or missing artifact is reported as stale and remains
unverified; it is never replaced by a broader rediscovery pass.

## Integration

- **Authority matrix + fallback** — [references/authority-resolution.md](references/authority-resolution.md)
- **Comparison protocol + token controls** — [references/comparison-protocol.md](references/comparison-protocol.md)
- **Finding/result contracts + false-positive rules** — [references/finding-contract.md](references/finding-contract.md)
- **Confirmed remediation routing** — [references/remediation-routing.md](references/remediation-routing.md)
- **Cross-session continuation** — [investigation-continuation.md](../spur-dev/references/investigation-continuation.md)

## Required Permissions

| Capability      | Purpose                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------- |
| `Read`          | Authority files, task/feature files, source, numbered docs                               |
| `Grep` / `Glob` | Pattern search and scope discovery                                                       |
| `Bash`          | `git`, `rg`, `spur task/feature ... --json`, `spur ... check`, `sp:doc-evolve` audit     |
| `Write`         | Only for temp files / owner-routed repair payloads after confirmation (with `--resolve`) |

**Search routing** (hybrid search, ADR-147): concept, cross-file, or "how does X work" questions → semantic first — the zg MCP tool `zvec_grep_search` when the host exposes it, else `spur self search "<query>" --mode fuzzy --json`. Literal, symbol, regex, or exhaustive occurrence lists → `rg`. If zg is absent or the search response carries a `skipped` reason → fall back to `rg`.

## Platform Notes

### Claude Code

- Invoke via `/sp:dev-find --lens conflict …` or `Skill(skill="sp:conflict-finding", args="…")`.
- Prefer structured tools for discovery; read full artifacts only for candidate subjects.

### Codex / OpenClaw / OpenCode / Antigravity / Pi

- Read this skill and follow the 10-step protocol (slash commands adapted at install time).
- Prefer `rg` for scanning; expand globs carefully; treat `.spur/context/` as optional, freshness-gated evidence.

## Shipped command

### `/sp:dev-find --lens conflict`

Thin wrapper: `Skill(skill="sp:conflict-finding", args="$ARGUMENTS")`.

```
/sp:dev-find --lens conflict
/sp:dev-find --lens conflict --scope docs/00_ADR.md
/sp:dev-find --lens conflict --tasks 0486,0487 --pillar tasks --mode full
/sp:dev-find --lens conflict --feature H11 --resolve
/sp:dev-find --lens conflict --scope apps/cli --resolve --auto --json
```

## Common rationalizations

| Rationalization                            | Reality                                                                                                                                                         |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "A textual difference is a conflict."      | Only contradiction, stale, duplicate, omission, orphan, or ambiguous-authority supported by evidence counts; wording/abstraction differences are not conflicts. |
| "Lower-numbered docs always win."          | Authority is claim-specific; the constitution's precedence applies only within its stated boundary.                                                             |
| "Code is always right."                    | Code is authoritative for what currently happens, not automatically for what should happen.                                                                     |
| "`--resolve` authorizes automatic repair." | It opens the proposal/confirmation workflow; every repair still needs explicit confirmation and a freshness check, then the owner surface.                      |
| "`--auto` approves everything."            | It pre-approves only eligible items (resolved authority, `high` confidence, verified owner surface); authority decisions still pause; freshness still applies. |
| "Adaptive can reuse any context."          | Reuse requires freshness + verifiable provenance; absent/stale/unverifiable context degrades to a cold scan or an explicit incomplete-coverage result.          |

## Red flags

- Asserting a conflict from wording alone or an unbounded all-pairs comparison.
- Forcing an ambiguous/missing authority through a global ranking instead of an unresolved HITL item.
- Silently omitting a selected pillar or a tool failure (no coverage accounting).
- Claiming "comprehensive" when `coverage.complete` is false.
- Any mutation in audit mode, or automatic mutation merely because `--resolve` is present (without `--auto`).
- Under `--auto`, applying an ineligible item or settling a `needs-authority-decision` item.
- Editing a derived projection before correcting a defective authority, or changing a correct authority merely to repair its stale projection.
- Adding a production analyzer, index/cache/database, dependency, or dedicated subagent in v1.

## Reference files

- **[references/authority-resolution.md](references/authority-resolution.md)** — authority discovery, claim taxonomy, fallback matrix, ambiguity protocol
- **[references/comparison-protocol.md](references/comparison-protocol.md)** — inventories, subject clustering, internal/cross-pillar comparisons, token controls
- **[references/finding-contract.md](references/finding-contract.md)** — classifications, evidence rules, Markdown/JSON schemas, severity/confidence/coverage
- **[references/remediation-routing.md](references/remediation-routing.md)** — HITL, freshness recheck, owner routing, partial-failure/idempotency behavior
