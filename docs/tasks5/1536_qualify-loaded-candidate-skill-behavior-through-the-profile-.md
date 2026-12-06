---
schema_version: 1
name: Qualify loaded candidate-skill behavior through the profile catalog
status: done
template: feature-impl
created_at: 2026-12-04T19:27:23.575Z
updated_at: "2026-12-05T22:23:29.098Z"
feature_id: I65
priority: P2
tags:
  - measured-improvement
  - skill-evaluation
estimate_hours: 8

dependencies: ["1534"]
done_forced: "false"
done_reason: unforced close
---

## 1536. Qualify loaded candidate-skill behavior through the profile catalog

### Background

I65 requires actual candidate instruction execution rather than transcript keywords or installed-name fallback. Implements: R2 — Evaluate the actual candidate skill instructions; R3 — Qualify skill loading with sensitive controls; R4 — Report unsupported and failed evaluation honestly; R5 — Freeze profile fixtures and execution identity; R6 — Deliver both profiles through the existing improvement entry.

Depends on I64 task 1534 and its transitive preparation/structured-prompt prerequisites. scripts/commands/skill-eval.ts:7 only documents fixture replay and transcript judging; reuse cases where useful, not its loading claim. A real configured host is required for qualification; absent access remains an implementation blocker.

Rubric: parent E16 D2 L3 C1 R1 = 23, split by resource versus instruction-execution evidence. This child E8 D1 L3 C1 R1 = 14; keep profile, bridge contract, controls and real-host proof cohesive. Shared schema/doc call sites require serial edits, not a fabricated product dependency on the resource task.

### Requirements

- [x] R1. Deliver loaded-skill-behavior v1 through I64’s profile preparation and goal-first entry, including strict candidate/support-file manifests, bindings and needs-input with no execution.
- [x] R2. Apply actual frozen candidate instruction bytes in a fresh context via the explicitly configured bridge; validate consumed manifests and executor/model/version/settings identity without installed-skill substitution.
- [x] R3. Score exact structured case outcomes with mandatory correctness/final gates and good/broken instruction controls, separating unsupported capability from execution/receipt failure without fabricated scores.
- [x] R4. Freeze cases/controls/bridge/identities for drift-safe resume, show the complete call bound including controls, and propagate unknown cost honestly.
- [x] R5. Deliver installed-package evidence including one inspected real-host loading run, sensitive controls, negative cases, compatibility and authoring guidance; fixture replay alone is insufficient.

### Acceptance Criteria

- [x] AC1 — Evaluate the actual candidate skill instructions (req: R1;R2)
- [x] AC2 — Qualify skill loading with sensitive controls (req: R2;R3)
- [x] AC3 — Report unsupported and failed evaluation honestly (req: R3)
- [x] AC4 — Freeze profile fixtures and execution identity (req: R4)
- [x] AC5 — Deliver both profiles through the existing improvement entry (req: R1;R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Extend I64 structured-prompt request/response and strict bindings as docs/design/measured-improvement-evaluator-catalog.md §§3–4.2 and 5 specifies. The frozen trusted bridge applies entry/support contents as instructions, reports consumed hashes and actual execution identity, and uses a fresh conversation for every case. Compare full manifests, not names. Run identical good/broken controls per evaluator invocation; only valid behavioral assertion differences qualify loading. Exact scalar expected-field comparisons measure response behavior only; no tool-effect or native-discovery claim. Include controls in bounded call/cost accounting and raw receipts.

Decisions: reuse the existing stdio bridge and loop, not repo-only keyword judges or new provider adapters. Model-agnostic means an explicit qualifying bridge; unsupported hosts remain unsupported. No global skill installation, new dependency, universal quality score or automatic adoption.

### Plan

1. Inspect delivered I64 task 1534 and structured-prompt bridge/case implementation; validate a configured host can consume explicit skill instructions without installing or falling back to a baseline.
2. Write E2E failure cases before implementation: missing/wrong manifest, installed substitution, unchanged good/broken behavior, wrong execution identity, unavailable loader, malformed output, timeout, input drift, unknown cost and final-only mandatory failure.
3. Extend strict profile/bindings and adapter assets; pass actual candidate/support bytes, validate loading receipts, run protected controls and score only declared structured outcomes.
4. Wire frozen provenance, call-bound/readiness summaries and installed package assets. Keep existing JSON/YAML contracts and structured-prompt behavior intact.
5. Execute an installed-package flow with one real configured host/model; inspect actual instruction loading and preserve invocation, hashes, positive/broken controls and final receipts with secrets redacted. Record a blocker if unavailable; mocks only test refusal logic.
6. Update scenario-selection/contract examples and run focused workspace and task gates. Run one repo-wide I65 feature verification when both tasks and I64 prerequisites finish.

### Solution

New `loaded-skill-behavior` profile kind (version 1), delivered through the I64 catalog with no new
loader, verb, dependency or provider adapter; the runtime is the operator's configured stdio bridge.

- `packages/config/src/improvement.ts:14` admits the kind; `:24` declares `ImprovementSkillManifest`,
  `ImprovementSkillControls` and `ImprovementExecutionIdentity` (re-exported at
  `packages/config/src/index.ts:1514`).
- `packages/app/src/workflow/improvement/contract.ts:193` declares the kind's binding vocabulary
  (`skillFiles`, `controlSkills`, `executionIdentity`, `execution`, `settingsPath`, `maxCases`);
  `:212` the required set; `:225` the `maxCases` default; `:712` validates them, including the
  "control must not be the candidate" rule (`:741`) and the manifest/identity shapes.
- `packages/app/src/workflow/improvement/prepare.ts:564` normalizes skill/control paths;
  `:795` folds the candidate's declared skill files into `targetPaths` (they are the bytes being
  mutated) while both control manifests stay protected evidence (`:377`), so all consumed instruction
  bytes are frozen in `outputFiles`; `:723` publishes the declared call bound
  `r*((2+A)*(T+2C)+2*(F+2C))` with `controlCases`.
- `config/improvement/profiles/loaded-skill-behavior.json` — descriptor: unit `fraction`, metric
  `maximize`, aggregation `manifest`, required `skillFiles`/`controlSkills`/`executionIdentity`.
- `config/improvement/evaluators/loaded-skill-behavior.mjs` — self-contained Bun/stdlib asset:
  `readSkill` reads every declared file, hashes it and sends the actual bytes with a manifest hash;
  `assertConsumedSkill` refuses a receipt whose entry/manifest/file hashes differ (`skill-not-loaded`);
  `assertExecutionIdentity` refuses a different executor/model/version/settingsHash
  (`identity-mismatch`); `runControls` runs the frozen good/broken skills on the tuning-drawn subset
  and refuses `control-good-failed` / `control-not-discriminating` / `control-case-unavailable`;
  `measure` scores exact structured outcomes (shape violations and failed `mustPass` are hard,
  ordinary wrong values only lower the fraction), keeps cost unknown unless every call reports one,
  and separates `unsupported-capability` from `bridge-failed`/`bridge-protocol`.
- `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts` — 12 cases: descriptor shape,
  needs-input without executing, frozen evidence + call bound, a passing candidate, forged manifest,
  wrong model, installed-baseline substitution, unsupported host, malformed envelope, unknown control
  case, mandatory-case failure that keeps its score, and control-subset drift. Registered in
  `config/test-lanes.json:413`.
- Guidance: `plugins/sp/skills/measured-improvement/references/profile-guide.md:14` (selection,
  required bindings, fresh-conversation bridge, trust limits, fixture-vs-live boundary),
  `plugins/sp/skills/measured-improvement/SKILL.md:23`, `plugins/sp/commands/dev-improve.md:20`,
  `config/config.example.yaml:345`.

- Real-host qualification (R5): `docs/report/2026-12-05-loaded-skill-real-host/` runs the bundled
  evaluator outside the checkout against Claude Code `2.1.337` / `claude-haiku-5-5` through an
  operator bridge (`bridge.mjs`: fresh workspace, native skill install, `Skill,Read` only,
  transcript inspection that refuses `skill-not-loaded`). Receipts in `run/`: baseline 0.667 →
  candidate 1.000 tuning / 1.000 final, good control passes and broken control fails its mandatory
  case on every invocation, broken candidate fails, frozen-version drift refuses
  `identity-mismatch`, cross-directory manifest refuses `unsupported-capability`. Repeatable via
  `run.sh`; per-call invocation + stream-json transcript are the inspection receipts.
- Defects the live run exposed, fixed test-first (`improvement-loaded-skill-e2e.test.ts`, now 14 cases):
  `runControls` resolved control ids from the evaluated document, so every final validation refused
  `control-case-unavailable` — it now reads the frozen `bindings.tuningCases`; `manifestHash` hashed
  file contents, contradicting its `{path,sha256}` contract so no honest bridge could match — now
  `{path,sha256}` only. Bridge authoring rules added to `profile-guide.md:60`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/config/src/improvement.ts:42` manifest, `:49-50` controls; `packages/app/src/workflow/improvement/contract.ts:197`, `:727-734`; `packages/app/src/workflow/improvement/prepare.ts:646-647`; tests `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:210`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:219` |
| R2 | MET | `config/improvement/evaluators/loaded-skill-behavior.mjs:283` bridge call with actual bytes, `config/improvement/evaluators/loaded-skill-behavior.mjs:372` assertConsumedSkill, `config/improvement/evaluators/loaded-skill-behavior.mjs:415` assertExecutionIdentity, `config/improvement/evaluators/loaded-skill-behavior.mjs:262` reproducible `{path,sha256}` manifest; tests `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:255`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:269`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:286`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:308`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:329`; live: `docs/report/2026-12-05-loaded-skill-real-host/run/receipts/` transcripts show `Skill(claim-triage)` + body injected from the fresh workspace (`docs/report/2026-12-05-loaded-skill-real-host/bridge.mjs` refuses otherwise) |
| R3 | MET | `config/improvement/evaluators/loaded-skill-behavior.mjs:315` unsupported-capability vs bridge-failed, `config/improvement/evaluators/loaded-skill-behavior.mjs:324` bridge-protocol, `config/improvement/evaluators/loaded-skill-behavior.mjs:464` scoreCases, `config/improvement/evaluators/loaded-skill-behavior.mjs:492` runControls (tuning-drawn on every invocation, `:494`); tests `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:347`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:368`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:389`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:410`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:427`; live: `docs/report/2026-12-05-loaded-skill-real-host/run/negative-unsupported.envelope.json`, `docs/report/2026-12-05-loaded-skill-real-host/run/negative-broken-candidate.envelope.json` |
| R4 | MET | `packages/app/src/workflow/improvement/prepare.ts:261` call bound incl. controls, `:426-434` controls frozen, `config/improvement/evaluators/loaded-skill-behavior.mjs:474` unknown cost stays unknown; tests `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:233`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:443`; live: `docs/report/2026-12-05-loaded-skill-real-host/run/negative-identity.envelope.json` (frozen-version drift refused `identity-mismatch`) |
| R5 | MET | `docs/report/2026-12-05-loaded-skill-real-host/README.md` — bundled evaluator run outside the checkout against Claude Code 2.1.337 / claude-haiku-5-5: baseline 0.667 → candidate 1.000 tuning / 1.000 final, good control passes and broken control fails mandatory on every invocation, three negative outcomes; repeatable `docs/report/2026-12-05-loaded-skill-real-host/run.sh`, provenance hashes `docs/report/2026-12-05-loaded-skill-real-host/run/provenance.txt`; guidance `plugins/sp/skills/measured-improvement/references/profile-guide.md:60` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Evaluate the actual candidate skill instructions | MET | test | `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:233`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:255`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:329`; live receipts `docs/report/2026-12-05-loaded-skill-real-host/run/receipts/` |
| Qualify skill loading with sensitive controls | MET | test | `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:389`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:410`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:427`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:443`; live `docs/report/2026-12-05-loaded-skill-real-host/run/candidate-final.envelope.json` (good pass / broken 1 mandatory failure) |
| Report unsupported and failed evaluation honestly | MET | test | `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:347`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:368`; live `docs/report/2026-12-05-loaded-skill-real-host/run/negative-unsupported.envelope.json`, `docs/report/2026-12-05-loaded-skill-real-host/run/negative-identity.envelope.json` |
| Freeze profile fixtures and execution identity | MET | test | `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:233`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:308`, `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:443`; `docs/report/2026-12-05-loaded-skill-real-host/run/provenance.txt` |
| Deliver both profiles through the existing improvement entry | MET | test | `packages/app/tests/workflow/improvement-loaded-skill-e2e.test.ts:210` descriptor through the bundled catalog; installed-layout real-host run `docs/report/2026-12-05-loaded-skill-real-host/README.md` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-05T16:57:55.799Z todo → wip (system)
- 2026-12-05T22:23:18.916Z wip → testing (system)
- 2026-12-05T22:23:28.989Z testing → done (system)

