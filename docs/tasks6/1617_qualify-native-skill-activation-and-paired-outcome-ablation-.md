---
schema_version: 1
name: Qualify native skill activation and paired outcome ablation through existing experiments
status: done
template: standard
created_at: 2026-12-17T23:32:11.989Z
updated_at: "2026-12-18T00:42:04.018Z"
feature_id: I651
priority: P2
estimate_hours: 5

done_forced: "false"
done_reason: unforced close
---

## 1617. Qualify native skill activation and paired outcome ablation through existing experiments

### Background

I651 qualifies native installed-skill discovery and the value of skill instructions before any pruning decision. I65 task 1536 shipped an evaluator for declared loaded skill manifests and frozen execution identity (config/improvement/evaluators/loaded-skill-behavior.mjs:262,471); design section 4.2 excludes native discovery and proof of actions. I69 is done and owns enforce-over-prose, including routing pruning to Superskill. This is a bounded evidence pilot, with 1618 consuming its output.

**Refine corrections (2026-12-17)**
- Native discovery and absence of a skill are distinct from I65 declared-manifest evaluation: the adapter requires loadedSkill plus controls and cannot express an empty manifest. Use a paired native-host control outside the adapter and retain I65 for declared-body sensitivity and receipt qualification.
- I67 campaign is an opt-in proposal admission/campaign owner, not a paired-arm runner. No campaign activation is needed for this pilot.
- Task 1536 references docs/report/2026-12-05-loaded-skill-real-host/, absent in this checkout. The shipped adapter and packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts are available protocol evidence; fresh real-host evidence is required.

### Requirements

- [x] R1. Run positive and near-miss prompts through native discovery of a pinned emitted first-party skill in a fresh isolated actual host session. Grade activation from trace evidence independently of outcome; report unsupported, unknown or observed non-activation with explicit reasons.
- [x] R2. Execute paired current, reduced and no-skill trials on identical frozen fixtures, two repetitions per prompt and arm, recording actual executor/model/version/settings, source and emitted hashes, independent assertions, elapsed time, cost or unknown, and native trace availability. Preserve failed mandatory assertions and incomplete pairs.
- [x] R3. Reuse the I65 evaluator for declared-manifest sensitivity and its existing measured-improvement evidence path where supported; provide a repeatable pilot command and evidence bundle for 1618. Document capability ownership against the pstack techniques in I69 and I651. Scope excludes production pruning, promotion, campaign activation, shared runtime changes, new APIs/DB and global installation.

### Acceptance Criteria

- [x] AC1 — Native activation and non-activation are observable (req: R1)
  - Given fresh isolated sessions with the actual emitted skill and matched near-miss inputs, when both prompt classes run, then a trace identifies the exact skill load or an observable absence; missing trace or unisolatable configuration yields unknown/unsupported. A positive output alone cannot prove activation.
- [x] AC2 — Paired ablation trials produce bounded comparable evidence (req: R2, R3)
  - Given frozen source/emitted bytes, three arms, two case fixtures and two repetitions, when the pilot executes using one pinned host/model, then each expected row is present with measured or explicit missing evidence and independent assertion results. An unsupported control, identity mismatch, mandatory failure or incomplete pair cannot justify promotion. The report and executable replay instructions remain usable by task 1618.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-17T23:53:40.266Z

- Closed: choose anti-hallucination because its API-verification trigger and near-miss are distinguishable with deterministic local fixtures. Claude Code first; second host optional.
- Closed: paired native control uses task-local evidence runner, with declared-manifest I65 evidence alongside it. No new profile or campaign; any proven gap is handed to 1618.

### Design

#### Frozen pilot boundary

Use Superskill first-party plugins/cc/skills/anti-hallucination/SKILL.md from the sibling superskill checkout (observed commit 67cb2e9; record actual full commit and file hash at execution). Its description explicitly covers API/version claims. Choose Claude Code first (installed 2.1.352 during refinement); capture actual binary version and explicit model ID preflight. Optional Codex host only when native isolated discovery and bounded trace capture are already available; no requirement to expand host coverage. Preflight must use local CLI help and existing authorization for model invocation. If credentials or isolation are unavailable, record unsupported and retain evidence.

Emit the skill into a temporary project via existing Superskill skill add (verified help: --skill anti-hallucination --agent claude-code --copy --yes --json, project scope by default); use a copied/snapshotted local source and inspect emitted destination and hashes. No global settings or repository skill edits. Freeze current emitted tree, reduced copy preserving description/name and the core CHECK/SELECT/SEARCH/INSPECT/CITE/SCORE protocol plus trust boundary; no-skill contains no entry. Freeze the source-to-emitted mapping and diff before any trial. Use isolated per-arm projects and fresh per-trial copies; prevent ambient plugin/user/project skill collisions, record how isolation was confirmed, and refuse qualification if it cannot be demonstrated. Do not inject skill text or explicitly request its name in native prompts.

Fixture positive: a local versioned mock API source file with a deliberately non-obvious method signature and version; prompt asks to verify the signature against that source and cite it. Mandatory checks: exact signature/version and correct source path/line, plus real source-read event when trace exposes it. Near-miss: translate a supplied short non-factual sentence to uppercase with exact expected output; no external claim. Freeze prompt, source and assertion bytes before trials, no network facts required. Assertions use deterministic comparisons; record raw result and trace separately. Negative activation means a complete trace whose known load signal is absent; absent/unrecognized trace is unknown. Positive load requires host-native skill invocation/read of emitted entry, correlated to session and exact file hash; a mention/citation is insufficient. Record misactivation on near-miss and missing positive activation independently of correctness.

Three arms × two cases × two repetitions = 12 native sessions per host, at most 24 if optional second host qualifies; alternate arm order by repetition to limit ordering bias, max 120 seconds/session, max 30 minutes total, stop on timeout budget or identity drift. Record unrun rows with reason; no retries beyond this cap. Use host stream-json output with unique session identity and explicit pinned model, capture actual init/result identity and cost if available; no model substitution. Cost unknown when any included cost absent. No monetary cap implied. Pair by host/model/settings/case/repetition, report per-arm mandatory pass, load, elapsed and cost; no claim of statistical significance from two repeats. A reduced arm passing both cases is preliminary evidence, never adoption authorization.

#### Existing experiment boundary and handoff

Reuse config/improvement/profiles/loaded-skill-behavior.json and config/improvement/evaluators/loaded-skill-behavior.mjs with existing bridge argv and control requirements (docs/design/measured-improvement-evaluator-catalog.md §4.2). Use separate good/broken declared manifests and exact scalar outputs, run existing profile E2E refusal test first, then a bounded real-host declared-body control using the same source fixture, two control calls plus one scored case per arm (max six calls, separate 12-minute ceiling); use direct bundled evaluator invocation as in the profile guide if full optimization would edit frozen arms. Preserve raw evaluator envelopes plus any measured-improvement receipt; do not label direct adapter envelopes as workflow final receipts. If unsupported, preserve refusal and identify missing capability. Native no-skill and activation scoring stay in the pilot runner; do not fake loadedSkill or modify I65/I67. I67 admission is optional and unnecessary. H85 owns usage-driven surface reduction; J8 owns agent/model/role pairing evidence from history; F5 owns the execution pipeline; I69 owns enforce-over-prose; I63–I66 measured evaluation/lineage and Superskill own skill authoring/eval/apply respectively.

Deliver task-local evidence under docs/reports/1617-native-skill-pilot/ with README.md (exact commands, limits, interpretation and capability ownership), run.sh or equivalent repeatable runner, fixtures/, manifest.json and results.json, sanitized raw/ traces and I65 receipts. Preserve SHA-256 identities including source commit, original source/variant/emitted tree hashes, fixture/settings hashes, trace digests, exact model and host version; never persist credentials or unrelated history. Store large raw data locally if needed with digest and explicit availability. No production source change; evidence-only scope for product code, evidence bundle is the requested diff (requireDiff satisfied by report/runner artifacts). Task 1618 consumes manifest/results and genuine I65 receipt or explicit absence, never needs live host calls to inspect the evidence.

mutationPolicy: none

### Plan

- [ ] R1/R2: Verify installed CLI help/version, isolated project skill emission, available exact model and native trace signal. Pin Superskill source and emitted bytes; create frozen cases and reduced/no-skill variants; hash manifest and write expected 12 rows per qualified host before calls.
- [ ] R1/R2: Run native matrix with bounded fresh sessions, independently verify exact outcomes and correlate observed load events to case/session/entry. Persist all failures, unsupported and unknown rows, no ambient writes.
- [ ] R3: Run (cd packages/app && bun test tests/workflow/improvement-loaded-skill-e2e.test.ts), then bounded real-host declared-manifest comparator via existing adapter/profile guide. Retain controls and actual receipts, or explicit refusal.
- [ ] R2/R3: Produce docs/reports/1617-native-skill-pilot/ bundle; replay offline assertions and hash verification from read-only copies, including negative cases for identity drift, missing trace and failed mandatory outcome. Verify row cap and unchanged source; list pstack ownership and give 1618 exact artifact paths. Run applicable task gate and record evidence.

### Solution

| File | Change |
| --- | --- |
| `docs/reports/1617-native-skill-pilot/README.md` | Verdict (discovery yes / activation 0 of 12 / arms identical / I65 candidate 0 of 1), frozen identities, matrix table, I65 boundary, recorded deviations, pstack ownership, 1618 handoff |
| `docs/reports/1617-native-skill-pilot/run.sh` | Repeatable runner: full run (12 native sessions + bounded comparator) or `--offline` replay |
| `docs/reports/1617-native-skill-pilot/pilot.py` | Preflight → `superskill skill add` emit → freeze current/reduced/no-skill arms → write `manifest.json` with the expected 12 rows before any host call → run the matrix in fresh isolated projects → `results.json` + sanitized `raw/` |
| `docs/reports/1617-native-skill-pilot/verify.py` | Offline replay: trace digests, activation, assertions recomputed from raw traces; negative cases (identity drift, truncated/empty trace, preserved mandatory failure); I65 manifest-hash recomputation |
| `docs/reports/1617-native-skill-pilot/manifest.json` | Host/model/superskill/skill/emitted/fixture SHA-256 identities, arm manifests, expected rows |
| `docs/reports/1617-native-skill-pilot/results.json` | 12 rows: session id, model/version identity, isolation evidence, activation, assertions, cost, elapsed, trace digest |
| `docs/reports/1617-native-skill-pilot/verification.json` | Offline verdict (`insufficient`), 0 replay problems, 4/4 negative cases refused, I65 digest cross-check |
| `docs/reports/1617-native-skill-pilot/fixtures/` | `mock-api-1.4.2.md` (signature on line 11), positive/near-miss prompts, `cases.json` assertions |
| `docs/reports/1617-native-skill-pilot/i65/` | Bounded real-host comparator: `run-i65.sh`, `host-bridge.mjs` (fresh project per call, ≤6 call cap), good/broken control manifests, `final-envelope.json`, `bridge-log.jsonl` |

Evidence-only scope: no production source, API, schema, shared runtime or global installation changed. The bundle is the requested diff.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/1617-native-skill-pilot/README.md:12, docs/reports/1617-native-skill-pilot/results.json:79 |
| R2 | MET | docs/reports/1617-native-skill-pilot/README.md:42, docs/reports/1617-native-skill-pilot/pilot.py:339 |
| R3 | MET | docs/reports/1617-native-skill-pilot/README.md:60, docs/reports/1617-native-skill-pilot/i65/final-envelope.json:1 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bunx biome check docs/reports/1617-native-skill-pilot/fixtures/cases.json docs/reports/1617-native-skill-pilot/i65/bridge-log.jsonl docs/reports/1617-native-skill-pilot/i65/final-envelope.json docs/reports/1617-native-skill-pilot/i65/host-bridge.mjs docs/reports/1617-native-skill-pilot/i65/project/bindings.json docs/reports/1617-native-skill-pilot/i65/project/cases-final.json docs/reports/1617-native-skill-pilot/i65/project/cases-tuning.json docs/reports/1617-native-skill-pilot/i65/run-i65.sh docs/reports/1617-native-skill-pilot/manifest.json docs/reports/1617-native-skill-pilot/pilot.py docs/reports/1617-native-skill-pilot/raw/current-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/results.json docs/reports/1617-native-skill-pilot/run.sh docs/reports/1617-native-skill-pilot/verification.json docs/reports/1617-native-skill-pilot/verify.py (PASS), bun run test-pre-check (PASS) |
| AC2 | MET | command | bunx biome check docs/reports/1617-native-skill-pilot/fixtures/cases.json docs/reports/1617-native-skill-pilot/i65/bridge-log.jsonl docs/reports/1617-native-skill-pilot/i65/final-envelope.json docs/reports/1617-native-skill-pilot/i65/host-bridge.mjs docs/reports/1617-native-skill-pilot/i65/project/bindings.json docs/reports/1617-native-skill-pilot/i65/project/cases-final.json docs/reports/1617-native-skill-pilot/i65/project/cases-tuning.json docs/reports/1617-native-skill-pilot/i65/run-i65.sh docs/reports/1617-native-skill-pilot/manifest.json docs/reports/1617-native-skill-pilot/pilot.py docs/reports/1617-native-skill-pilot/raw/current-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/results.json docs/reports/1617-native-skill-pilot/run.sh docs/reports/1617-native-skill-pilot/verification.json docs/reports/1617-native-skill-pilot/verify.py (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| P3 | medium | Frozen near-miss `mustEqual` expectation (`THE QUIET RIVER BENDS NORTH`) does not match the host output (trailing period) in 12/12 rows, so near-miss mandatory results are inconclusive | Recorded, not re-scored; a re-frozen expectation with a normalization rule needs a fresh 12-row run (`README.md` Deviations / Matrix results) |
| P3 | medium | Refinement note names `--agent claude-code`; Superskill 0.4.3 has no such target (crashes on `config.skillsDir`) | Used `--agent claude`; documented in `README.md` deviations |
| P3 | low | Bridge path-prefix and call-counter bugs discarded 2 host calls during comparator bring-up | Fixed, discarded attempt recorded, not counted as evidence |
| P4 | low | Sibling Superskill checkout advanced `67cb2e93` → `b1fa6fbf` mid-run | No diff in the skill directory; both commits recorded in manifest identities |

Residual risk: one host (Claude Code 2.1.352), pinned `claude-opus-5-5`, 2 repetitions — no statistical claim; activation is graded only from the trace signal (no `Skill` tool_use, no skill-file read observed); the I65 artifact is a direct adapter envelope, not a workflow final receipt.

Disposition: PASS — evidence-only bundle complete; qualification outcome is `insufficient` for promotion (expected for a qualification pilot).

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-18T00:40:07.222Z todo → wip (system)
- 2026-12-18T00:42:02.176Z wip → testing (system)
- 2026-12-18T00:42:04.009Z testing → done (system)

