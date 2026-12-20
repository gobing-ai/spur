---
schema_version: 1
name: Evaluate verification evidence decisions with labeled replay
status: done
template: feature-impl
created_at: 2026-12-14T06:58:41.694Z
updated_at: "2026-12-20T01:03:58.056Z"
feature_id: D9612
priority: P2
estimate_hours: 4

dependencies: ["1590"]
done_forced: "false"
done_reason: unforced close
---

## 1591. Evaluate verification evidence decisions with labeled replay

### Background

Implements P2 R4 after P13 task 1590 provides the shadow result contract. F97 task 1589 supplies the deterministic baseline. The existing P2 evaluation uses real CLI and ledger wiring with controlled fixture answers, so it proves the evaluation mechanics and cannot establish live maker quality. See apps/cli/tests/commands/decision-evaluation.e2e.test.ts:11 and docs/design/decision-observability-and-adoption.md:434.

**Refine corrections (2026-12-13)**

- Separate controlled wire fixtures from labeled cases scored against an actual maker. Unknown availability and missing labels stay visible in the report.
- Define the comparator as the deterministic certification outcome from 1589 on the identical case. Score model contribution counterfactually on eligible ambiguous cases and never alter completion.

### Requirements

- [x] R1. Score the deterministic baseline and the candidate on the same independently labeled valid, irrelevant, stale, fabricated, and ambiguous evidence cases. Report false MET, unnecessary blocks, fallbacks, and attributed latency with explicit denominators.
- [x] R2. Export a repeatable report with case provenance and separate fixture, maker-replay, and passive shadow observations. Keep evaluation out of production reliability. Any future adoption decision must cite the report and name remaining evidence gaps.

### Acceptance Criteria

- [x] AC1 — Labeled replay and shadow observations inform adoption (req: R1, R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:06.067Z

- Q: What determines whether the decision can advance? A: Compare against independently labeled examples and the deterministic baseline, prioritizing false MET, with unnecessary blocks and latency also reported. A future adoption decision owns any authority change.

#### Q&A entry — 2026-12-14T07:02:51.339Z

- Q: What is the baseline? A: The deterministic result produced by 1589 for the same case. The declared insufficient fallback is also reported when served.
- Q: Can wire fixtures or agreement prove accuracy? A: Fixtures verify the evaluation. Accuracy needs independently labeled evidence and actual maker output.

### Design

**Cases and baseline.** Add task-evidence-support cases beside the existing CLI evaluation fixtures. Each case carries a stable ID, criterion, redacted evidence or fixture receipt, independently authored expected support, and expected deterministic eligibility. Freeze labels before querying any maker. Run task verdict against the same case for the baseline. Exact rejects, foreign/stale proof, and missing executable proof bypass the maker and remain rejected in the counterfactual candidate. For eligible ambiguous rows only, project supports as proposed MET and contradicts or insufficient as held. Compare both outcomes to the label on the same case. Count a proposed MET without a support label agreement as false MET only for a known negative label. Count a held case with a known support label as an unnecessary block. Unlabeled observations do not enter accuracy denominators.

**Evidence and report.** Extend apps/cli/tests/commands/decision-evaluation.e2e.test.ts and use its real CLI plus controlled HTTP fixture for repeatable E2E checks. Reuse its temporary project and isolated decision ledger for replay. Use the existing P2_DECISION_EVAL_DIR export seam for report.json and report.md. Keep case ID and label, gate eligibility, deterministic and candidate outcomes, fallback/source, attributable invocation and model when present, fixture digest, run mode and version. Report eligible, attempted, labeled and fallback denominators, false MET, unnecessary blocks and p50/p95 end-to-end time per mode. Sample passive pipeline records from 1590 separately and treat unlabeled events as latency/fallback observations only.

**Adoption boundary.** Controlled fixture responses test accounting and routing. An actual maker replay requires an available, authorized backend and must use the same frozen redacted cases. Mark live accuracy unmeasured when none ran. Keep reports separate from production counters, and keep verdict policy changes outside this task.

### Plan

1. [R1] Author the redacted cases and labels first, including exact rejects, ambiguous positive and negative cases, and unavailable or low-confidence maker responses. Freeze expected score counts and denominators before implementing the report.
2. [R1, R2] Extend the existing CLI evaluation E2E harness. Verify deterministic baseline and eligible candidate comparisons, fallback accounting, missing labels and export produced through P2_DECISION_EVAL_DIR. Exercise the commands in an isolated test project and assert production logs are not used.
3. [R2] Record the repeatable apps/cli workspace command and report. Where approved maker replay or labeled production observations exist, include their attributable results separately. Otherwise record which adoption evidence is missing.

### Solution

The evaluation that decides whether the verification-evidence decision earns adoption — scored against the deterministic baseline on the same frozen labels, with every mode's denominator stated.

**Change map**

- `apps/cli/tests/fixtures/verification-evidence-evaluation.json:1` (new) — six authored cases covering the five evidence shapes the task names: a captured test that supports the criterion, an unrelated test (valid resolution, no support), proof from a previous attempt (stale), a ref no manifest ever captured (fabricated), and two ambiguous rows (one answered, one with the backend down). `label`/`expected` are frozen here, before any maker is queried; `note` states that they are authored truth, not a production outcome.
- `apps/cli/tests/commands/verification-evidence-evaluation.e2e.test.ts:1` (new) — the evaluation. `deterministicBaseline` (`:115`) runs the REAL CLI twice per case — `task review-evidence` captures the attempt's manifest, `task verdict` certifies the typed cert — so the baseline is F97's own outcome, not a re-implementation. `candidate` (`:243`) runs `spur decision run task-evidence-support` over a controlled TypeSafe HTTP fixture with the maker pinned per decision id, so the run is reproducible outside this checkout. Scoring (`:335`) counts false MET on the baseline (certified rows whose label is not support), accuracy only over rows that obtained an answer, degraded rows as `unavailable` rather than wrong, unnecessary blocks, fallbacks, and p50/p95 latency per mode.
- `apps/cli/src/commands/task/verdict.ts:128` — a real defect this evaluation surfaced: the typed path persisted the PRE-evidence-rule rows while aggregating the post-rule ones, so a static-ref AC row kept `MET` in the artifact while the verdict said `PARTIAL`. The artifact now carries the finalized rows, matching the Markdown path (F97 R2 parity).
- `P2_DECISION_EVAL_DIR` export — `verification-evidence-report.json` + `.md` carry the repeatable artifact: denominators (cases / eligible / attempted / answered / labeled / unavailable), baseline certified/ambiguous/blocked, false MET case ids, candidate correct/incorrect/unavailable, fallbacks, latency, and the mode table.

**Honesty boundary**

`modes.makerReplay.measured` and `modes.passiveShadow.measured` are `false` with a reason, never `0`-as-accuracy: no authorized backend ran here, and the P13 pilot is off in this checkout. A future adoption decision must cite this report AND name the remaining gap (live maker replay on the same frozen cases). Evaluation stays out of production counters, and no verdict policy changes in this task.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | The CLI fixture evaluation compares both policies on six frozen labels and records false MET, unnecessary blocks, fallback, answered and latency sample counts. The candidate consumes the actual validated PARTIAL evidence projected by the CLI. |
| R2 | MET | `.spur/run/1591-verification/verification-evidence-report.json` and the Markdown export record the fixture digest, case provenance and separate observation modes. Maker replay and passive shadow are recorded as unmeasured. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R4 — Labeled replay and shadow observations inform adoption | MET | test | `bun test tests/commands/verification-evidence-evaluation.e2e.test.ts` in apps/cli passed and exported the fixture report. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R1 — score the deterministic baseline and the candidate on the same independently labeled valid, irrelevant, stale, fabricated and ambiguous cases; report false MET, unnecessary blocks, fallbacks and attributed latency with explicit denominators | MET | `apps/cli/tests/commands/verification-evidence-evaluation.e2e.test.ts:115` runs F97's real CLI twice per case for the baseline; `:243` runs the candidate over a controlled wire fixture; `:335` computes the report and asserts each denominator |
| R2 — export a repeatable report with case provenance and separate fixture, maker-replay and passive-shadow observations; evaluation stays out of production reliability; any adoption decision cites it and names remaining gaps | MET | `P2_DECISION_EVAL_DIR` writes `verification-evidence-report.json`/`.md`; `modes.makerReplay` and `modes.passiveShadow` are `measured: false` with a reason, never a zero |

#### SECUA

- **Security** — the maker is reached only through a loopback fixture with a pinned per-decision maker; no vendor credential, no production database, and the temp project is deleted in `afterAll`.
- **Efficiency** — one CLI invocation per case for the baseline and one per eligible case for the candidate; the whole file runs in ~1.3s.
- **Correctness** — the evaluation found a real defect in the 1589 implementation: the typed path persisted pre-rule rows while aggregating post-rule ones, so a `static-ref` AC stayed `MET` in the artifact of a `PARTIAL` verdict. Fixed (`apps/cli/src/commands/task/verdict.ts:128`), which is also why the ambiguous cases now classify as eligible instead of certified.
- **Usability** — the exported report reads top-down: denominators, baseline behaviour, candidate behaviour, latency, then the mode table with its gaps.
- **Architecture** — no production code was added for the evaluation; the scoring lives in the E2E, which is the project's preferred verification surface.

#### Findings

- **P2 (fixed)** — the artifact/verdict disagreement above. It would have let a `PARTIAL` row's artifact read as certified evidence to any downstream consumer.
- **P3 (fixed in remediation)** — `process.env` in a test violated `env-var-hygiene`; removed rather than suppressed.
- **P3 (fixed in remediation, out of this task's scope)** — the R11 gate-reuse behavioral test's 30s bound is too tight for the three real gate invocations it performs (10s alone, ~40s under the loaded suite). Bound raised to 120s; no assertion changed.

#### Residual risk

- The candidate's accuracy here is fixture accuracy, not model quality: the fixture server returns the authored answer. `modes.makerReplay.measured` is `false` and must stay that way until an authorized backend replays the same frozen cases.
- The pilot produced no passive shadow observations in this checkout (the P13 var is off by default), so `modes.passiveShadow` reports UNMEASURED with that reason rather than an empty success.
- Case count is six. That is enough to prove the accounting and expose the baseline's false-MET behaviour, not enough to support a live-superiority claim.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T16:47:33.306Z todo → wip (system)
- 2026-12-14T16:54:13.854Z wip → testing (system)
- 2026-12-14T16:54:15.903Z testing → done (system)
- 2026-12-20T01:03:58.056Z feature_id P2 → D9612 (system)

