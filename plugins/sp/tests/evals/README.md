# Skill behavioral eval harness (task 0215 R2)

`skill-structure.test.ts` checks skill **file shape**. This harness checks skill **behavior** — that a
gate-bearing skill shapes an agent under pressure: a rationalization is resisted, a red flag is caught,
or a gate blocks a premature "done". The fixture corpus covers ten situations, including downstream
portability, stale evidence, quota recovery, conflicting writes, unbound checks, unverified findings,
stale restructuring plans, and adversarial task data.

## Two tiers (free vs paid)

| Tier | What runs | Cost | Entry point |
|---|---|---|---|
| **Deterministic (free)** | The pure `judgeTranscript` judge asserted against example fixtures (a disciplined transcript passes, an undisciplined one fails). | none — no agent | `bun test ./plugins/sp/tests/evals/judge.test.ts` (also part of the default `bun run test`), and `bun run eval -- --fixtures` for the end-to-end report. |
| **Live (paid)** | Each scenario is driven through `spur agent run`; the live transcript is judged. | an LLM call per scenario | `bun run eval` — requires an installed, authenticated coding agent; an absent executor (ENOENT) reports SKIPPED, while a timeout, non-zero exit or empty stdout is FAIL (task 1175 R3). |

## Why it is a separate entry point

The costly live tier is **not** wired into `spur self exec check` or the default `bun run test`: a paid,
non-deterministic behavioral eval must never gate the always-on structural suite (D4). The runner
(`scripts/commands/skill-eval.ts`) is a standalone script, not a `*.test.ts`, so `bun test` never picks it up. Only the
fast, deterministic judge unit test (`judge.test.ts`) runs in the default suite.

## Layout (task 1175: corpus under the plugin test owner)

- `scenarios.ts` — the scenario corpus (`EVAL_SCENARIOS`) + positive and negative examples (`EVAL_FIXTURES`). The nine 1678 additions are synthetic fixtures.
- `judge.ts` — the deterministic `judgeTranscript` judge (an LLM-judge can replace it in the paid tier).
- `judge.test.ts` — the free-tier assertion that the discipline fires (in the default suite).
- `scripts/commands/skill-eval.ts` (repository tooling, not shipped) — the `bun run eval` runner
  (live tier + `--fixtures` deterministic demo).

## Scaling the corpus

Add a scenario to `EVAL_SCENARIOS` and one positive/negative fixture pair to `EVAL_FIXTURES`.
State the example provenance. Keep live prompts response-only for simulated failure situations.
Use `requiredAny` for alternative wording, `requiredAll` for independent obligations, and `forbidden`
for disallowed assertions. The keyword judge is a screening mechanism and can misclassify natural
language. The fixture tier exercises the evaluator; only live execution measures agent responses.

For a bounded host-specific sample, run `bun run eval -- --agent codex --scenario code-verification/stale-receipt`.
Repeat with an authenticated installed executor name. Use `--json` for a machine-readable report.
