---
kind: design
title: "RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning (feature I624)"
created_at: 2026-11-28
updated_at: 2026-11-29
related: [I6, I62, I621, I622, I623, I624]
tags: [system, rsi, gepa, gateway, projects, skills, I624]
---

# RSI Phase 4: Cross-Project Compounding and GEPA Skill Tuning (feature I624)

**Area:** local-first aggregation of failure signatures across `~/.config/spur/projects.json`, reflective GEPA-style optimization of `plugins/sp/skills/`, and Tier-2 task/PR delivery to the Spur source repo with holdout Pareto eval receipts.
**Program:** The culminating phase of parent feature **I62** (under **I6**). It builds on **I621** (split eval and the Pareto comparator), **I622** (ledger and SIM) and **I623** (lanes, tiers, the ratchet and `rsi-loop`).
**Surface constraint:** no new CLI nouns (ADR-130, A35). The single new verb, `spur projects signals`, has operator consent (2026-11-29). Execution is strictly local-first: the only egress is the operator's own configured agent provider, and prompts are redacted first. Tier-2 changes are **never** merged automatically.
**Tasks:** 1497 (§1), 1498 (§2), 1499 (§3).
**Status:** §1–§3 are implemented as library seams (1497–1499): `cross-project-aggregator.ts`, `gepa-skill-optimizer.ts`, the `tier-promotion.ts` extension and the `cross-project-ingest` step in `rsi-loop.yaml`. The composition root does not yet supply `EvolutionActionsDeps` or `RatchetDeps.optimizeSkill` — tests do — so a skill target fails closed and the loop's `evolution.*` builtins are registered only where that deps object is injected. The wiring notes at the end of §2 and §3 mark that boundary.

---

## 1. Cross-Project Failure-Signature Aggregator (`packages/app/src/evolution/cross-project-aggregator.ts`, task 1497)

### 1.1 Read-Only Local Fan-Out
- **Projects:** `ProjectRegistry.list()` (`packages/app/src/services/project-registry.ts`). Remote entries (non-local `host`) are skipped.
- **Identity:** a project is its `realpath`. Entries sharing a git root commit (clones, template copies) collapse into one project, so copies cannot inflate `projectCount`. Output uses a short `projectRef` hash, never a name or path.
- **Database access:** `openExistingDb` after a file-existence check; only `SELECT`s run; the handle closes in `finally`. Skip reasons: `missing`, `locked` (`SQLITE_BUSY`), `unmigrated` (no source table at all), `remote`, `error`. A missing *table* skips only that source. True read-only opening (`mode=ro`) is a proposed ts-db facade change.
- **Signature sources:**
  - `rule_eval_runs.status = 'failed'` (the rule itself broke) → `('rule-error', rule_id)`;
  - `decision_logs` with a fallback+rejected share ≥ 50% and n ≥ 5 → `('decision-unreliable', decision_id)`;
  - `evolution_proposals.finding_key`, where present → `('proposal', finding_key)`.

  Verified-outcome is reported per project as context only, since it is a rate rather than a signature.
- **Key and redaction:** `signatureKey = sha256(category, artifactId)`, computed over identifiers only. Excerpts are redacted (project realpath → `<project>`, home → `~`, configured secrets via `redactAndBound`, registry names dropped) and are never hashed.

### 1.2 Upstream Eligibility
- An artifact counts toward `projectCount ≥ 2` only if it resolves to a **bundled** artifact in the Spur source repo (rule catalog, `config/decisions/`, `plugins/sp/`, `config/`). Project-local artifacts stay local, which is the feature's R6.
- `toUpstreamProposals` maps eligible signals to `evolutionProposalInputSchema` items (`source: 'cross-project-aggregator'`) and writes `.spur/evolution/signals/<signatureKey>.json` as each item's `evidenceRef`.

### 1.3 Surface
- `spur projects signals [--window-days <n>] [--min-projects <n>] [--json]` is read-only (consent granted 2026-11-29).
- Ledger writes happen only in the rsi-loop `cross-project-ingest` step (§3).

---

## 2. Reflective GEPA Skill Optimizer (`packages/app/src/evolution/gepa-skill-optimizer.ts`, task 1498)

`optimizeSkill` is the **mutation strategy** I623's `runRatchetTrial` uses for `targetSurface === 'skill'`. It is not a separate loop: caps, lanes, receipts and SIM recording stay in I623.

1. **Evidence:** the hypothesis, the redacted 1497 excerpts and SIM negative trials for the target. Raw cross-project trace text never enters a prompt.
2. **Proposal:** at most `k = 2` candidates, generated sequentially through `spur agent run --agent coder --cwd <lane>`, each from a clean lane reset to the base commit.
3. **Overfit guard (no LLM tokens):** added lines must not contain registry names, the home path or absolute paths, and net added lines must be ≤ 40.
4. **Structural pre-gate (no LLM tokens):** `plugins/sp/tests/skill-structure.test.ts` and `bun run plugin-smoke` inside the lane. `plugin-smoke` needs `superskill`; if it is missing, the result is `pre-gate-unavailable`, not a pass.
5. **Skill-under-test override:** agents load the *installed* `sp` plugin, not the lane. Eval runs with `SPUR_EVAL_PLUGIN_DIR=<lane>/plugins/sp`, and executors declaring `canLoadPluginDir` pass it to their agent. Without that capability the candidate fails closed with `skill-eval-unsupported`; otherwise the Pareto gate would score the unpatched skill.
6. **Pareto selection:** commit, run tuning eval for every candidate, and run holdout only for the Pareto-best. Both are compared against HEAD-baseline reports with the I621 comparator.

**Wiring:** the strategy is injected as `RatchetDeps.optimizeSkill`; without it a `skill` target is rejected `skill-eval-unsupported` before a lane opens. The adapter flag is looked up per agent — only `claude → --plugin-dir` is verified against that agent's docs, and the shared fallback flag is unverified for the rest, so an adapter declares `canLoadPluginDir` only once its own flag is confirmed.

---

## 3. Tier-2 Upstream Delivery (`packages/app/src/evolution/tier-promotion.ts` extension, task 1499)

- **Ingest step:** the `evolution.cross-project-ingest` builtin sits in `rsi-loop.yaml` between `canary-settle` and `cycle`. It runs only when `evolution.rsi.crossProject: true` (default `false`) **and** the checkout is `@gobing-ai/spur`, so downstream projects never file against themselves.
- **Publish gate:** `publishCrossProjectTier2` re-reads everything at publish time: the source-repo check, the signal sidecar (`crossProject && projectCount ≥ 2`), the holdout Pareto PASS in the I623 receipt, and the SIM no-repeat check.
- **Delivery:** reuse I623's Tier-2 dispatch. A Spur task is created by default. Only with `evolution.rsi.tier2Pr: true` is the lane branch pushed as `rsi/gepa-<signatureKey[0:12]>` and `gh pr create` run, with a task fallback when that fails.
- **Receipt:** signature key, category, `projectCount`, first/last seen, redacted excerpts, the SIM check, and the tuning and holdout comparison table.
- **Hard invariant:** the `gh` runner allowlists only `pr create`, with no `merge` and no `--auto`, so the operator keeps merge authority.
- **Wiring:** the step's builtin is registered, but `crossProjectEnabled` and `ingestCrossProject` come from `EvolutionActionsDeps`, which the composition root does not supply yet — the step reports `evolution-not-configured`. `publishCrossProjectTier2` is exported and tested; `runRatchetTrial` still delivers Tier 2 through `promoteTier2` until a caller wires the cross-project gate.
