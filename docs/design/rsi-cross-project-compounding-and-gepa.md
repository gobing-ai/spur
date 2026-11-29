---
kind: design
title: "RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning (feature I624)"
created_at: 2026-11-28
updated_at: 2026-11-28
related: [I6, I62, I621, I622, I623, I624]
tags: [system, rsi, gepa, gateway, projects, skills, I624]
---

# RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning (feature I624)

**Area:** Local-first cross-project failure-signature aggregation across `~/.config/spur/projects.json`, reflective GEPA-style prompt/skill optimization targeting `plugins/sp/skills/`, and automatic Tier-2 PR/task generation against `spur-new` with holdout Pareto eval receipts.
**Program:** Culminating phase of parent feature **I62** (under **I6**), building directly on **I621** (Golden/Holdout Pareto eval), **I622** (`evolution_proposals` / `evolution_trials` / SIM), and **I623** (Worktree Ratchet + Tier 0–3 Autonomy).
**Surface constraint:** Zero new top-level CLI nouns (ADR-130, A35), strictly local-first (zero cloud telemetry), and Tier-2 shared changes are **never** auto-merged without operator approval.

---

## 1. Cross-Project Failure-Signature Aggregator (`packages/app/src/evolution/cross-project-aggregator.ts`)

### 1.1 Read-Only Local Fan-Out
- Reads registered local projects from `~/.config/spur/projects.json` (skipping remote entries, reusing `projects-summary.ts` registry conventions).
- For each local project with a readable `.spur/spur.db` (opened read-only with short busy timeout; missing, unmigrated, or locked DBs emit a structured `skippedProjects[]` warning rather than failing the pass):
  - Extracts normalized failure signatures from `evolution_proposals`, `verified-outcome` regressions, `rule_runs`, and `decision_logs`.
  - Redacts project-specific absolute paths, repo names, secrets, and user identifiers before hashing a canonical `signatureKey` (`(category, ownerSurface, normalizedPattern)`).
- Groups signatures across distinct projects:
  - `projectCount === 1`: stays scoped to that project's local Tier-1 loop (never promoted upstream).
  - `projectCount >= 2`: flagged as a **cross-project compounding candidate** and queued into `spur-new`'s `evolution_proposals` ledger (`autonomyTier: 2`, `source: 'cross-project-aggregator'`).

### 1.2 CLI & Gateway Surface (No New Top-Level Noun)
- Exposed via existing `spur projects` (e.g., `spur projects signals [--window-days <n>] [--min-projects 2] [--json]`) and invoked on a daily/weekly schedule by `spur self serve --gateway` (or `config/workflows/rsi-loop.yaml`).

---

## 2. Reflective GEPA Skill & Prompt Optimizer (`packages/app/src/evolution/gepa-skill-optimizer.ts`)

Applies **GEPA (Genetic-Pareto Reflective Prompt Optimization)** + **Meta-Harness raw trace inspection** to `plugins/sp/skills/**`:
1. **Evidence Assembly:** Collects anonymized raw failure inflection points from the `>= 2` affected projects' traces (`spur history`, `spur workflow trace`) + all prior SIM negative trials (`I622`) for the target skill path.
2. **Reflective Patch Proposal:** Generates a small bounded set (`k <= 2` per cycle) of **minimal, task-agnostic** diff patches to the target `SKILL.md` / reference file — explicitly forbidding project-specific names, hardcoded file paths, or prompt bloat (enforced by diff-size cap, e.g., `<= 40` net added lines).
3. **Fast Structural Pre-Gate (zero LLM tokens):**
   - Runs `plugins/sp/tests/skill-structure.test.ts` and `bun run plugin-smoke` inside the detached worktree (`I623`).
   - Any structural or standalone-contract violation discards the candidate immediately and logs a negative trial in SIM.
4. **Pareto Selection (`I621`):** Evaluates surviving candidates on `spur workflow eval --split tuning`, selects Pareto-non-dominated winner(s), and verifies generalization on `--split holdout` via `spur workflow promote-evaluate`.

---

## 3. Tier-2 Upstream PR Factory (`packages/app/src/evolution/tier-promotion.ts` extension)

When a cross-project candidate (`projectCount >= 2`) passes structural tests + held-out Pareto dominance:
- Reuses `I623`'s Tier-2 promotion path targeting the `spur-new` repository:
  - Creates a clean branch (`rsi/gepa-<signatureKey-short>`) from `main` in a detached worktree, commits the minimal skill/workflow patch, and opens a Git PR (`gh pr create`) — or files a Spur task in `spur-new` when offline / no remote.
  - PR/task body attaches: (a) anonymized cross-project recurrence summary (`projectCount`, signature key, redacted trace excerpts), (b) SIM negative-memory check confirming no repeat of rejected ideas, and (c) the full `I621` tuning + holdout Pareto eval receipt.
- **Hard invariant:** Never auto-merges Tier-2 PRs; operator retains final merge authority.
