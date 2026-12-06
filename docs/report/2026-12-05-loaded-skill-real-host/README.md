# Loaded-skill-behavior: inspected real-host loading run (task 1536 R5)

Working-layer evidence for feature I65. It informs the task verdict and does not override
`docs/design/measured-improvement-evaluator-catalog.md` §4.2.

## Verdict

The `loaded-skill-behavior` v1 evaluator, run from a bundled config layout outside the checkout,
qualified a real Claude Code host:

- The host loaded the supplied candidate bytes as a native skill. Every transcript shows a
  `Skill(<name>)` tool call, then the host injecting the body from the fresh workspace's skill
  directory, then a `Read` of the declared support file.
- The good control passed and the broken control failed its mandatory case, on every invocation
  including final validation.
- The improved candidate measurably beat the baseline: 0.667 → 1.000 on tuning, 1.000 on final.
- Identity drift, an unloadable manifest and a broken candidate were refused or failed without
  fabricated scores.

## Runtime identity

| Item | Value |
| --- | --- |
| Host | Claude Code `2.1.337`, model `claude-haiku-5-5`, Bun `1.4.3` |
| Evaluator | `config/improvement/evaluators/loaded-skill-behavior.mjs`, bundled by `bun run bundle:config` and copied outside the checkout; sha256 in `run/provenance.txt` |
| Bridge | [`bridge.mjs`](bridge.mjs) (operator-owned, design §4.2; not a shipped provider layer); sha256 in `run/provenance.txt` |
| Frozen identity | `{executor: claude-code, model, version, settingsHash}`; settingsHash covers the fixed isolation flags |
| Isolation | Fresh temp workspace per call; `--setting-sources project`, `--strict-mcp-config`, `--no-session-persistence`, `--tools Skill,Read`. A probe in this environment confirmed that no user-level instructions leaked into the session |

## Repeatable command

```bash
bun run bundle:config
cp -R apps/cli/config "$TMPDIR/lsb-install/config"   # installed layout, outside the checkout
docs/report/2026-12-05-loaded-skill-real-host/run.sh "$TMPDIR/lsb-install/config" "$TMPDIR/lsb-out"
```

Fixtures are under [`fixtures/`](fixtures/): the baseline and improved candidates, a support file,
good and broken controls, and tuning and final cases. Their hashes are in `run/provenance.txt`.

## Results (`run/*.envelope.json`)

| Run | Score | Passed | Calls | Controls (good / broken mandatory failures) | Cost USD |
| --- | --- | --- | --- | --- | --- |
| baseline, tuning | 0.667 | yes | 5 | pass / 1 | 0.0070 |
| improved candidate, tuning | 1.000 | yes | 5 | pass / 1 | 0.0075 |
| improved candidate, final | 1.000 | yes | 4 | pass / 1 | 0.0060 |
| broken skill as candidate | 0.333 | no (mandatory failed) | 5 | pass / 1 | 0.0070 |
| frozen version `0.0.0-not-this-host` | — | refused `identity-mismatch` | 1 | — | — |
| support file outside the skill dir | — | refused `unsupported-capability` | 1 | — | — |

`run/` is raw generated evidence, byte-exact as written and excluded from Biome. The inspection
receipts are under `run/receipts/` and are **not committed**: they contain host session
transcripts and invocation ids, so they stay local and are gitignored
(`docs/report/*/run/receipts/`). Re-running `run.sh` regenerates them. Each bridge call leaves a
`*.invocation.json` with the argv, cwd, exit code and stderr, and a `*.transcript.jsonl` with the
raw stream-json. The bridge refuses with `skill-not-loaded`, which surfaces as `bridge-failed`,
unless the transcript shows both the `Skill` call and the injected body from this workspace.

## Defects found and fixed by this run

Fixture replay could not catch either of these.

1. **Final validation always refused.** `runControls` looked the tuning-drawn control ids up in
   whichever case document it was given. The finalEvaluator passes the final cases, so every
   final validation refused `control-case-unavailable`. Controls now resolve from the frozen
   `bindings.tuningCases`.
2. **Manifest hash not reproducible.** `manifestHash` hashed the file objects including their
   `content`, contradicting its own contract (ordered `{path,sha256}`). The fixture bridge only
   echoed the hash, so the mismatch stayed hidden; an honest bridge could never match it. The hash
   is now taken over `{path,sha256}` only.

Each fix has an e2e regression case that failed before the change, in
`packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts`.

## Limits

- The bridge self-reports. Hashes cannot stop a dishonest bridge (§4.2 trust limit); the raw
  transcripts are the audit trail.
- `Read` is not path-confined to the skill directory. The session is read-only, and the fresh
  workspace holds only the skill.
- One host and one model were qualified. Other hosts need their own bridge and qualification run.
