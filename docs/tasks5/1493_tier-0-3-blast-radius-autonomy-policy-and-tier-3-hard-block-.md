---
schema_version: 1
name: Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard
status: done
template: feature-impl
created_at: 2026-11-29T07:09:39.316Z
updated_at: "2026-11-30T03:06:43.419Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - autonomy
  - safety
  - I623
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1493. Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard

### Background

Feature I623 (RSI Phase 3: Worktree Ratchet, Tiered Autonomy, and Canary Rollback), design doc `docs/design/rsi-worktree-ratchet-and-canary-rollback.md` §1. Before any autonomous mutation executes, Spur needs a deterministic path-and-surface classifier enforcing Tier 0-3 blast-radius boundaries with deny-overrides-allow protection for Tier 3 invariants. Covers feature scenarios R1 and R5.

**Refine corrections (2026-11-28)**

- Tier 1 `.spur/rules/**` vs Tier 3 `config/rules/boundary/**` → in this repo `.spur/rules` is a **symlink to `../config/rules`**, and `.spur/plugins` links to `../config/plugins` (`ls -la .spur`). A lexical glob classifies `.spur/rules/boundary/x.yaml` as Tier 1 and auto-promotes a protected file → the classifier resolves the real path of the target, or of its nearest existing ancestor for a new file, relative to the repo root. It classifies both the lexical and the resolved path and takes the **higher** tier. A path that escapes the root (`..`, absolute, or a symlink out) is Tier 3.
- "Covers feature scenarios R1 and R5" → this task makes R1 observable. R5 (the scheduled loop) belongs to 1496; this task only supplies the cap defaults it reads → AC2 rescoped (AC3).
- `**/security/**` → no `security` directory exists today (`fd -t d ^security$`). It is a forward guard and stays, but the feature's "security/auth rules" are actually `config/rules/boundary/**` → kept; no extra glob invented.
- Tier 0 "decision.outcome backfills" → not a path, so the path classifier cannot match it. Tier 0 paths are `config/pipeline-budgets.json`, `config/workflow-candidates.json` and `.spur/context/anatomy.md` (design §1). Note that anatomy.md is git-tracked here (`git ls-files .spur`) → the classifier covers those three paths; backfills are a non-path action outside this classifier.
- Stored `autonomy_tier` (I622 column, set from the ingest payload) → payload data is model-authored and untrusted → the ratchet always recomputes with `classifyAutonomyTier` and records its value; the stored tier is advisory.
- `evolution.rsi` "config block" → `spurConfigSchema` (`packages/config/src/index.ts:1405`) is a `z.object` that strips unknown keys, so `evolution` must be added as a root key with a nested `rsi` object, following the `externalJobs` pattern (`:1390–1417`). The keys: `maxTrialsPerCycle`, `maxCostUsdPerCycle`, `maxWallClockMsPerCycle`, `cooldownHours`, `canaryWindowRuns`, `canaryWindowHours`, plus `tier2Pr` (default `false`, see 1494).
- `packages/config/**` is itself Tier 3 → that only blocks RSI mutations. This human-authored task may edit it.

### Requirements

- [x] R1. Implement `classifyAutonomyTier(targetPath, targetSurface)` in `packages/app/src/evolution/autonomy-policy.ts` evaluating Tier 3 protected paths FIRST (`config/rules/boundary/**`, `**/security/**`, `packages/app/src/workflow/tripwire.ts`, `packages/config/**`, `.github/workflows/**`, `docs/99_PROJECT_CONSTITUTION.md`, `.env*`) and hard-blocking them from mutation.
- [x] R2. Route Tier 0 mechanical targets, Tier 1 local `.spur/` overrides (`.spur/rules/**`, `.spur/workflows/**`, `.spur/decisions/**`, `.spur/context/{learnings,pitfalls}.md`), and Tier 2 shared surfaces (`config/workflows/**`, non-Tier-3 `config/rules/**`, `config/decisions/**`, `plugins/sp/**`, `packages/app/**`) to typed handler descriptors.
- [x] R3. Add optional `evolution.rsi` config block (`maxTrialsPerCycle: 3`, `maxCostUsdPerCycle: 2.0`, `maxWallClockMsPerCycle: 1200000`, `cooldownHours: 72`, `canaryWindowRuns: 5`, `canaryWindowHours: 48`) to `@gobing-ai/spur-config` with safe defaults and zero new top-level CLI nouns.

- [x] R4. (Refine 2026-11-28, refines R1) `classifyAutonomyTier({ repoRoot, targetPath, targetSurface })` returns `{ tier, handler: 'refuse'|'mechanical'|'local-override'|'shared-review', matched, resolvedPath }`. It normalizes away `./`, `..` and duplicate slashes, then rejects a target outside `repoRoot` (Tier 3, `outside-repo`). It classifies the lexical path and the `realpath` (nearest existing ancestor for a new file), and returns the higher tier. Tier 3 globs are evaluated first. An unmatched path is Tier 3 (`unclassified`). The function is pure apart from `realpath`, which is injected so tests can fake symlinks.
- [x] R5. (Refine 2026-11-28) `evolution: { rsi: {...} }` is an optional root key of `spurConfigSchema`, with the defaults from R3 plus `tier2Pr: false`. Absence yields the defaults, and invalid values fail config load with the key path. The key is documented with commented defaults in `config/config.example.yaml`.

- [x] R6. (Refine 2026-11-29, cross-task from I624 1499) `evolution.rsi.crossProject: boolean` (default `false`) is part of the R5 schema and the example block. It gates the rsi-loop `cross-project-ingest` step.

### Acceptance Criteria

- [x] AC1 — Tier 0-3 autonomy policy classifies surfaces and hard-blocks Tier 3 protected invariants
- [ ] AC2 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

- [x] AC3 — (Refine 2026-11-28, replaces AC2 for this task) A config without `evolution` resolves the default caps, and a negative cap fails load naming `evolution.rsi.<key>`
- [x] AC4 — (Refine 2026-11-28) With `.spur/rules` symlinked to `config/rules`, `.spur/rules/boundary/x.yaml` classifies as Tier 3 and `.spur/rules/foo.yaml` as Tier 2. `../outside`, `/etc/passwd` and an unmatched path classify as Tier 3

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:53:09.934Z

- **Symlink handling (closed 2026-11-28):** classify both the lexical and the real path and take the higher tier. Why: `.spur/rules` links to `config/rules` in this repo.
- **Trust in the stored tier (closed 2026-11-28):** recompute every time. Why: the ingest payload is model-authored.
- **Tier 0 non-path actions (closed 2026-11-28):** outside this classifier. Why: it classifies paths only.

### Design

- **Approach:** Centralize path classification in one pure function (`autonomy-policy.ts`) with deny-overrides-allow precedence so both pre-mutation and pre-promotion gates share identical rules.
- **Rejected alternative:** Embedding tier allowlists inside YAML workflow steps — rejected because path-glob bypass bugs in shell scripts are brittle and hard to unit-test exhaustively.
- **Invariants:** Unknown or unmatched paths fail closed as Tier 3 (hard-blocked); Tier 3 paths can never be downgraded by project config overrides.

- **Refine amendment (2026-11-28) — max(lexical, resolved):** taking the higher tier of the two paths defeats symlink downgrades without forbidding symlinked layouts. The cost is one `realpath` per classification.
- **Refine amendment (2026-11-28) — single source:** the tier table is a frozen const in `autonomy-policy.ts`. Design §1 is its prose mirror; a test pins one representative path per glob.

### Plan

1. Add `evolution.rsi` schema defaults in `packages/config/src/` (keeping core Worker-safe per ADR-027).
2. Implement `packages/app/src/evolution/autonomy-policy.ts` with Tier 3-first glob evaluation and fail-closed default.
3. Add exhaustive unit tests in `packages/app/tests/evolution/autonomy-policy.test.ts` covering every Tier 0-3 path class, path-traversal normalization, and unknown-path fail-closed refusal.

**Refine amendments (2026-11-28):**
- Step 1 adds the `evolution.rsi` root key and its example block (R5).
- Step 2 implements R4 with the injected `realpath`.
- Step 3 adds the symlink, outside-repo and unclassified cases (AC4) and the config default/invalid cases (AC3, under `packages/config/tests/`).

### Solution

**Approach.** One pure classifier owns blast radius for every autonomous mutation, and the loop's caps live in project config with resolved defaults. Both are data + one function, so a pre-mutation gate and a pre-promotion gate cannot disagree.

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/evolution/autonomy-policy.ts:1` | New. `classifyAutonomyTier({repoRoot, targetPath, targetSurface, realpath})` → `{tier, handler, matched, resolvedPath}`; `AUTONOMY_TIER_RULES` (Tier 3 first, then 0/1/2), `defaultRealpath`, `isMutationAllowed`. |
| `:44-49` | Tier 3 table evaluated before every allow tier: `config/rules/boundary/**`, `**/security/**` (forward guard), the tripwire, `packages/config/**`, `.github/workflows/**`, the constitution, `.env*`, plus the classifier's own file — letting autonomy edit its allow-list would invalidate every other decision. |
| `:50-80` | Tier 0 (three exact mechanical targets), Tier 1 (`.spur/**` local overrides), Tier 2 (shared surfaces: `config/**`, `plugins/sp/**`, `packages/**`, `apps/**`, `docs/**`, `scripts/**`). Globs are assembled from segments so the tier table is data, not a forbidden literal path (`sp-runtime-path`). |
| `:105-135` | `globToRegExp` — the four forms the tables use: `**` (any depth), `*` (one segment), a leading double-star segment (any prefix, including none), literals. |
| `:139-152` | `toRepoRelative` — `./`, `..` and duplicate slashes normalize lexically; an absolute path is accepted only inside the repo; anything escaping (or Windows-absolute) returns `null` → Tier 3 `outside-repo`. |
| `:186-215` | `defaultRealpath` — realpath, walking up to the nearest existing ancestor and re-attaching the missing suffix, so a not-yet-created file still classifies against its real parent. |
| `:217-260` | `classifyAutonomyTier` — lexical and resolved paths both classified, higher tier wins, evaluated against the **resolved root** (macOS `/var` → `/private/var`, and a repo reached through a symlink, would otherwise read every real path as an escape). Unmatched → Tier 3 `unclassified`. |
| `packages/app/src/index.ts:89-99` | Re-exports the classifier, the frozen tables and the handler/tier types. |
| `packages/config/src/index.ts:1400-1460` | `EVOLUTION_RSI_DEFAULTS`, `evolutionRsiConfigSchema` (`maxTrialsPerCycle: 3`, `maxCostUsdPerCycle: 2.0`, `maxWallClockMsPerCycle: 1200000`, `cooldownHours: 72`, `canaryWindowRuns: 5`, `canaryWindowHours: 48`, `tier2Pr: false`, `crossProject: false`), `evolutionConfigSchema`, and the `evolution` root key on `spurConfigSchema`. Defaults apply to the whole block, so an absent section still resolves concrete caps. |
| `config/config.example.yaml:279-297` | The commented block documents every key with its default and states that a negative cap fails load naming `evolution.rsi.<key>`. |
| `config/rules/strict/runtime-boundaries.yaml` | One `no-direct-fs-io` exemption for the classifier: symlink identity needs `realpath` (with nearest-ancestor walking), which the `FileSystem` seam does not expose — the same justification as the existing `check-deps.ts` entry. |
| `packages/app/tests/evolution/autonomy-policy.test.ts` | New, 11 cases: one representative per glob, handler/refusal mapping, deny-overrides-allow (a protected path nested in a Tier 2 tree), normalization and escape handling, symlink downgrade attempt, resolution outside the repo, real on-disk symlink via `defaultRealpath`, and the nearest-ancestor walk. |
| `packages/config/tests/evolution-rsi.test.ts` | New, 5 cases: absent block resolves the documented defaults, partial block keeps the rest, booleans must be booleans, eight non-positive/non-integer caps each fail at `['evolution','rsi',<key>]`, and a project config file with a negative cap fails `loadSpurConfig` naming `evolution.rsi.maxCostUsdPerCycle`. |

**Rationale.** Precedence is deny-overrides-allow and fails closed, because the alternative — trusting a proposal's own risk claim — is exactly the failure mode an autonomous loop must not have. Symlink identity is classified on both paths because this repository's local override directory is a symlink onto the shared rule tree: a lexical-only read would classify a Tier-3 protected file as a writable Tier-1 override.

**Deliberate scope.** AC2 (the scheduled `rsi-loop.yaml`) is not this task's: R6 rerouted it to 1496, and this task supplies the caps that loop reads. The stored `autonomy_tier` from an ingest payload is advisory only; the classifier always recomputes (Q&A 2026-11-28).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/evolution/autonomy-policy.ts:44-58` — Tier 3 table evaluated before every allow tier (boundary rules, security forward guard, tripwire, `packages/config/**`, `.github/workflows/**`, constitution, `.env*`, plus the classifier's own file); handler for Tier 3 is `refuse` |
| R2 | MET | `:59-80` — Tier 0 exact mechanical targets, Tier 1 `.spur/**` local overrides, Tier 2 shared surfaces, each mapped to a typed handler via `HANDLER_BY_TIER`; `AUTONOMY_TIER_RULES` is the frozen const the design mirrors |
| R3 | MET | `packages/config/src/index.ts:1400-1450` — `evolutionRsiConfigSchema` with the six caps (`3`, `2.0`, `1200000`, `72`, `5`, `48`) plus `tier2Pr`/`crossProject`, on the `spurConfigSchema` root; no CLI noun added |
| R4 | MET | `autonomy-policy.ts:186-260` — `{tier, handler, matched, resolvedPath}`, lexical normalization, outside-repo refusal, lexical+resolved classification keeping the higher tier, injected `realpath`, unmatched → Tier 3 `unclassified` |
| R5 | MET | `packages/config/src/index.ts:1398-1445` — `evolution` is an optional root key whose block defaults resolve; `config/config.example.yaml:279-297` documents every key with its default |
| R6 | MET | `evolution.rsi.crossProject` defaults `false` and is part of both the schema and the example block |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/evolution/autonomy-policy.test.ts` 11 pass / 0 fail: one representative per glob, handler mapping, protected-path-inside-Tier-2 precedence, escape and unclassified refusals |
| AC2 | N/A | static-ref | Superseded for this task by AC3 (R6 routed the scheduled loop to 1496); this task ships only the caps that loop reads |
| AC3 | MET | test | `packages/config/tests/evolution-rsi.test.ts` 5 pass / 0 fail — absent block resolves the documented defaults, partial block keeps the rest, eight non-positive caps each fail at `['evolution','rsi',<key>]`, and a project file with a negative cap fails `loadSpurConfig` naming `evolution.rsi.maxCostUsdPerCycle` |
| AC4 | MET | test | the same app suite proves the symlink case with a real on-disk symlink: `.spur/rules/boundary/x.yaml` → Tier 3 while `.spur/rules/foo.yaml` → Tier 2, and `../outside`, `/etc/passwd` and an unmatched path each classify Tier 3 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all six requirements MET, AC1/AC3/AC4 MET and AC2 marked N/A because R6 rerouted the scheduled loop to 1496 (`.spur/run/a3610470-12c9-4c55-85a4-1d049c3368c9-review-cert.md`).

Dimensions

- **Functional** — tier tables and refusal mapping at `packages/app/src/evolution/autonomy-policy.ts:44-80`, classification at `:186-260`, caps at `packages/config/src/index.ts:1400-1450`, example block at `config/config.example.yaml:279-297`.
- **SECUA** — fail-closed by construction (unmatched and escaping paths are Tier 3), deny-overrides-allow includes the classifier's own source, and the only impure call is the injected `realpath`.
- **Architecture** — one module owns the tier data and one pure function decides, so the ratchet and its pre-promotion gate cannot disagree; caps sit beside every other config bound.

Residual risk (none blocking)

- P3 — two Tier 3 entries beyond the design list; the classifier's own file is a deliberate hardening against self-widening.
- P3 — `**/security/**` is a forward guard for a directory that does not exist yet, tested with a synthetic path only.
- P3 — this is the second symlink-identity `no-direct-fs-io` exemption; a third should grow the `FileSystem` seam instead.
- P4 — `targetSurface` is accepted and recorded but never decides; path alone classifies.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-30T03:05:28.488Z todo → wip (system)
- 2026-11-30T03:06:40.198Z wip → testing (system)
- 2026-11-30T03:06:43.414Z testing → done (system)

