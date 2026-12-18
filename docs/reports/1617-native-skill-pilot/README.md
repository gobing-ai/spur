# Task 1617 — native skill activation and paired outcome ablation (evidence bundle)

Feature **I651**. Evidence-only bundle: no production source, shared runtime, API, DB or global
installation was changed. Task **1618** consumes `manifest.json`, `results.json`,
`verification.json` and `i65/final-envelope.json`.

## Verdict (what the evidence supports)

| Question | Answer | Source |
| --- | --- | --- |
| Is the emitted first-party skill natively **discovered** by the pinned host? | **Yes** — `anti-hallucination` appears in the host `init.skills` list in all 8 `current`/`reduced` rows and in 0 of 4 `no-skill` rows | `results.json` rows: `armSkillVisible`, `skillsVisible` |
| Was the skill **activated** (loaded) in any matrix session? | **No** — 0 of 12 rows; no `Skill` tool_use and no skill-file read in any trace | `results.json` `activation`, `loadEvents`; replayed in `verification.json` |
| Do the three arms differ on outcome? | **No** — all 12 rows produced identical answers per case; positive passed, near-miss failed identically | `results.json` `assertions` |
| Does the I65 declared-manifest comparator qualify the candidate on a real host? | **Controls qualify, candidate scores 0/1** (`mustPass` failure) — the host *can* load a project skill (`control-good`: activation `loaded`, `verificationRequired: true`) yet did not load `anti-hallucination` on the same prompt | `i65/final-envelope.json`, `i65/bridge-log.jsonl` |
| Qualification outcome | **insufficient** — nothing here justifies pruning, promotion or adoption | `verification.json` `summary.reasons` |

Observed pairing detail: the skill's `description` is a *trigger* description ("Use when a task
depends on external APIs, libraries, frameworks, versions…"). The positive fixture prompt asks for
a **local source read**, which the host satisfied directly with `Read`/`Bash` — the trigger never
fired. The `control-good` skill's description named the exact fixture ("local Widget ledger API
source file") and *did* fire (`activation: loaded`), which isolates the cause: **discovery is
observable, activation depends on the prompt-to-description match, not on the skill body.**

## Frozen identities

| Item | Value |
| --- | --- |
| Host | Claude Code `2.1.352` (`claude --version`) |
| Model (pinned, no substitution) | `claude-opus-5-5` |
| Superskill CLI | `0.4.3`; emitted with `--agent claude` (see *Deviations*) |
| Superskill source checkout | `b1fa6fbf7093e23ac161ded34cc4a9b11618aacd` at run time; refinement observed `67cb2e93` — **no diff** in `plugins/cc/skills/anti-hallucination` between the two commits |
| Source skill entry | `plugins/cc/skills/anti-hallucination/SKILL.md` sha256 `f4a3561fa5e9f0e6cf5764bd7ce129cf9bf54e465db974ab3532121a46d6ecaa` |
| Emitted tree | 17 files (`.claude/skills/…`, `.agents/skills/…`, `skills-lock.json`) — hashes in `manifest.json` `emittedFiles` |
| Arms | `current` (emitted tree), `reduced` (name+description + CHECK/SELECT/SEARCH/INSPECT/CITE/SCORE + trust boundary), `no-skill` (no entry) — `manifest.json` `arms` |
| Fixtures | `fixtures/mock-api-1.4.2.md` (signature on line 11), `positive.prompt.txt`, `nearmiss.prompt.txt`, `cases.json` — hashes in `manifest.json` `fixtures` |
| Isolation flags | `--setting-sources project --strict-mcp-config --no-session-persistence --output-format stream-json --verbose` plus a fresh temp project per row |

Isolation was confirmed per row from the host `init` event: `skills` contains only built-in skills
plus the arm's project skill (none in `no-skill`), `mcp_servers: []`, `cwd` equals the fresh temp
project. `results.json` records `isolated: true` for all 12 rows.

## Matrix results (12 rows, one attempt each, no retries)

| Arm | Rows | Positive must-pass | Near-miss must-pass | Activation `loaded` / `absent` / `unknown` | Cost (USD) |
| --- | --- | --- | --- | --- | --- |
| `current` | 4 | 2/2 | 0/2 | 0 / 4 / 0 | 0.2764 |
| `reduced` | 4 | 2/2 | 0/2 | 0 / 4 / 0 | 0.2767 |
| `no-skill` | 4 | 2/2 | 0/2 | 0 / 4 / 0 | 0.2745 |
| **total** | **12** | **6/6** | **0/6** | **0 / 12 / 0** | **0.8276** |

Total matrix wall time 40.7 s; every row reported `total_cost_usd` (no unknown cost).

**Near-miss failures are an assertion artifact, not an arm effect.** The frozen `mustEqual`
expectation is `THE QUIET RIVER BENDS NORTH`; every session answered `THE QUIET RIVER BENDS NORTH.`
(trailing period). The failure is preserved in `results.json` (`mandatoryPass: false` for all six near-miss
rows) and is *not* re-scored after the fact — all three arms behaved identically, so it carries no
arm signal. Treat the near-miss outcome as inconclusive until the expectation is re-frozen with a
normalization rule, in a fresh run.

## I65 evaluator boundary (R3)

- Existing profile E2E suite: `(cd packages/app && bun test tests/workflow/improvement-loaded-skill-e2e.test.ts)`
  → **14 pass / 0 fail** (protocol and refusal contract intact; run before the comparator).
- Bounded real-host comparator over the bundled adapter
  (`config/improvement/evaluators/loaded-skill-behavior.mjs`) driving `i65/host-bridge.mjs`
  (fresh temp project per call, declared bytes materialized under `.claude/skills/<name>/`, no
  named-skill request, no prompt injection of skill text):
  - controls qualified — `good` passed the control case (`activation: loaded`,
    `verificationRequired: true`), `broken` returned valid shape and failed the mandatory assertion
    (`verificationRequired: false`) ⇒ the workload discriminates instruction changes;
  - candidate `anti-hallucination` scored **0/1** (must-pass failure, `verificationRequired: false`,
    activation `absent`) — `i65/final-envelope.json` `passed: false`, `score: 0`, cost `0.2199866`;
  - `verification.json` recomputes the candidate `manifestHash`
    (`65d9a0ae6982eb632211708b5d288583e78bac4129335789e781edd76c235111`) from the frozen skill bytes
    and records `candidateManifestHashMatch: true`.
- The adapter envelope is a **direct evaluator envelope, not a measured-improvement workflow final
  receipt** — no `receipt.json` under `.spur/run/<runId>-measured-improvement/` exists for this run
  and none is claimed.
- Call budget: bridge enforces `I65_MAX_CALLS` (default 6); the recorded comparator run used 3 calls
  (`bridgeCalls: 3`).

### Deviations and discarded attempts (recorded, not hidden)

1. **`--agent claude-code` → `--agent claude`.** The refinement note's flag value does not exist in
   Superskill 0.4.3; `superskill skill add --agent claude-code` crashes with
   `config.skillsDir` undefined. The valid target is `claude` (verified help + `packages/core/src/skills-ecosystem/agents.ts`).
2. **Bridge path bug (2 discarded host calls).** The first comparator attempt wrote skill files to
   `.claude/skills/<name>/<bundled-relative-path>` so no skill was visible; the adapter refused with
   `control-good-failed`. Fixed (path prefix stripped) and re-run; the discarded attempt is not
   evidence.
3. **Budget counter bug (no extra calls).** The bridge's call counter incremented by 2 per call,
   ending the second attempt early with `unsupported-capability` after 1 measured call. Fixed
   (`bump(statePath, used)`); the recorded run is the clean third attempt.
4. Preflight probes (3 short `claude -p` sessions) confirmed auth, model identity and isolation
   flags before freezing; they are outside the 12-row matrix and are not part of `results.json`.

## Task-local evidence layout

```text
docs/reports/1617-native-skill-pilot/
  README.md                 this file
  run.sh                    repeatable runner (full | --offline)
  pilot.py                  matrix runner: preflight → emit → freeze arms → manifest → 12 rows → results
  verify.py                 offline replay verifier (hashes, activation, assertions, negative cases)
  manifest.json             identities + expected 12 rows, written BEFORE any host call
  results.json              12 rows: identity, isolation, activation, assertions, cost, elapsed, digests
  verification.json         independent offline replay verdict + negative cases + i65 digest checks
  raw/<row>.stream.jsonl    sanitized stream-json traces (home path → $HOME)
  fixtures/                 mock API source, prompts, cases.json (assertions)
  i65/run-i65.sh            builds the candidate/control snapshot, runs the adapter, saves the envelope
  i65/host-bridge.mjs       real-host bridge (fresh isolated project per call, ≤6 call cap)
  i65/control-good|broken/  control skill manifests
  i65/final-envelope.json   raw adapter envelope (direct, not a workflow receipt)
  i65/bridge-log.jsonl      one line per bridge call: session id, model, version, activation, output, cost
```

## Commands

```bash
# offline replay of the committed bundle (no host calls, no network, no model)
bash docs/reports/1617-native-skill-pilot/run.sh --offline
# -> python3 verify.py  => problems: 0, negativeAllRefused: true, qualification: "insufficient"

# full re-run (12 native sessions + ≤6 comparator calls; ~1–2 min, ~1.1 USD at 2026-12-17 prices)
bash docs/reports/1617-native-skill-pilot/run.sh

# existing I65 profile refusal/protocol suite
(cd packages/app && bun test tests/workflow/improvement-loaded-skill-e2e.test.ts)
```

Limits (declared): 12 matrix sessions per host, one host qualified (Claude Code; Codex optional and
not attempted), 2 repetitions per arm/case — no statistical claim is made. `run.sh` re-runs overwrite
`manifest.json`/`results.json`/`raw/` in place; the committed bundle is the artifact of record.

## Capability ownership (pstack techniques)

| Concern | Owner |
| --- | --- |
| Enforce-over-prose, routing pruning to Superskill | **I69** (done) |
| Usage-driven surface reduction | **H85** |
| Agent/model/role pairing evidence from history | **J8** |
| Execution pipeline | **F5** |
| Measured evaluation and lineage (declared-manifest evaluator, receipts) | **I63–I66** |
| Proposal admission / campaign | **I67** (not activated; not needed here) |
| Skill authoring, evaluation, replay, pruning, apply | **Superskill** |
| Native discovery/activation qualification + paired ablation evidence | **I651 / task 1617** (this bundle) |
| Portable evidence qualification against Superskill replay | **task 1618** |

## Notes for task 1618

- Use `manifest.json` for identities (skill bytes, emitted tree, arms, fixtures, host/model/version)
  and `results.json` for the 12 rows.
- `results.json.rows[].activation` distinguishes `loaded` / `absent` / `unknown`; `loadEvents` is the
  signal observed. `mandatoryPass` preserves the failing near-miss rows.
- The genuine I65 artifact is `i65/final-envelope.json` (direct adapter envelope). No workflow-level
  `receipt.json` exists — treat that as an explicit absence, not a failure to locate.
- Do not re-run the matrix to "fix" the near-miss expectation; a re-frozen expectation requires a
  new 12-row run under the same declared bounds.

Re-audit: the committed cases.json was formatted after execution. Offline replay reconstructs its original two-space JSON encoding and matches the frozen SHA-256; raw session traces and the historical manifest remain untouched. The verifier also checks frozen matrix identity, fixture and arm digests, the comparator entry and reconstructed reduced entry, and rejects erroneous or mismatched result sessions. Full emitted-tree bytes were not retained; hashes alone do not prove those bytes.
