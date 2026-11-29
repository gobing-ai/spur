---
schema_version: 1
name: Tier 0-3 blast-radius autonomy policy and Tier-3 hard-block guard
status: todo
template: feature-impl
created_at: 2026-11-29T07:09:39.316Z
updated_at: "2026-11-29T08:07:00.892Z"
feature_id: I623
priority: P1
tags:
  - rsi
  - autonomy
  - safety
  - I623
estimate_hours: 4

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

- [ ] R1. Implement `classifyAutonomyTier(targetPath, targetSurface)` in `packages/app/src/evolution/autonomy-policy.ts` evaluating Tier 3 protected paths FIRST (`config/rules/boundary/**`, `**/security/**`, `packages/app/src/workflow/tripwire.ts`, `packages/config/**`, `.github/workflows/**`, `docs/99_PROJECT_CONSTITUTION.md`, `.env*`) and hard-blocking them from mutation.
- [ ] R2. Route Tier 0 mechanical targets, Tier 1 local `.spur/` overrides (`.spur/rules/**`, `.spur/workflows/**`, `.spur/decisions/**`, `.spur/context/{learnings,pitfalls}.md`), and Tier 2 shared surfaces (`config/workflows/**`, non-Tier-3 `config/rules/**`, `config/decisions/**`, `plugins/sp/**`, `packages/app/**`) to typed handler descriptors.
- [ ] R3. Add optional `evolution.rsi` config block (`maxTrialsPerCycle: 3`, `maxCostUsdPerCycle: 2.0`, `maxWallClockMsPerCycle: 1200000`, `cooldownHours: 72`, `canaryWindowRuns: 5`, `canaryWindowHours: 48`) to `@gobing-ai/spur-config` with safe defaults and zero new top-level CLI nouns.

- [ ] R4. (Refine 2026-11-28, refines R1) `classifyAutonomyTier({ repoRoot, targetPath, targetSurface })` returns `{ tier, handler: 'refuse'|'mechanical'|'local-override'|'shared-review', matched, resolvedPath }`. It normalizes away `./`, `..` and duplicate slashes, then rejects a target outside `repoRoot` (Tier 3, `outside-repo`). It classifies the lexical path and the `realpath` (nearest existing ancestor for a new file), and returns the higher tier. Tier 3 globs are evaluated first. An unmatched path is Tier 3 (`unclassified`). The function is pure apart from `realpath`, which is injected so tests can fake symlinks.
- [ ] R5. (Refine 2026-11-28) `evolution: { rsi: {...} }` is an optional root key of `spurConfigSchema`, with the defaults from R3 plus `tier2Pr: false`. Absence yields the defaults, and invalid values fail config load with the key path. The key is documented with commented defaults in `config/config.example.yaml`.

- [ ] R6. (Refine 2026-11-29, cross-task from I624 1499) `evolution.rsi.crossProject: boolean` (default `false`) is part of the R5 schema and the example block. It gates the rsi-loop `cross-project-ingest` step.

### Acceptance Criteria

- [ ] AC1 — Tier 0-3 autonomy policy classifies surfaces and hard-blocks Tier 3 protected invariants
- [ ] AC2 — Scheduled rsi-loop.yaml runs single-flight under spur self serve within nightly caps and existing CLI nouns

- [ ] AC3 — (Refine 2026-11-28, replaces AC2 for this task) A config without `evolution` resolves the default caps, and a negative cap fails load naming `evolution.rsi.<key>`
- [ ] AC4 — (Refine 2026-11-28) With `.spur/rules` symlinked to `config/rules`, `.spur/rules/boundary/x.yaml` classifies as Tier 3 and `.spur/rules/foo.yaml` as Tier 2. `../outside`, `/etc/passwd` and an unmatched path classify as Tier 3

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
