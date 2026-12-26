---
schema_version: 1
name: Send decisions the right evidence and pick a maker per decision
status: done
template: standard
created_at: 2026-12-26T03:52:24.634Z
updated_at: "2026-12-26T08:20:44.709Z"

done_forced: "false"
done_reason: unforced close
feature_id: D9612
ac_altitude: task-local
---

## 1723. Send decisions the right evidence and pick a maker per decision

### Background

Captured from the creation title: "Send decisions the right evidence and pick a maker per decision".

### Requirements

- [x] R1. `idea-pipeline.yaml` calls the `idea-recommendation` maker only when the text parser returns `unknown`. It never calls a maker for `needs-design`: a saved boolean `needs_design` is used, and anything else means `design`. The recommendation fallback stays `unknown`.
- [x] R2. When `idea-recommendation` is called, its evidence is the end of the evaluation report, so the 2,000-character limit cannot cut off the recommendation.
- [x] R3. `failure-class` evidence is the gate's actual error lines, redacted and bounded, instead of bare `file:line` anchors. The anchor file that `remediate` reads keeps its format, and a green gate still makes no maker call.
- [x] R4. The project config sets `idea-recommendation` to `fm-local` and `executor-failure-class` to `typesafe`.
- [x] R5. `failure-class` moves to `fm-local` only if it accepts at least 80% of 20 or more hand-labelled real failures with no wrong `stop`. Otherwise it stays on its safe default without a model call, and the result is recorded.

### Acceptance Criteria

- [x] AC1 — With a parsed recommendation or a saved `needs_design`, the idea pipeline makes no maker call; without a saved boolean the route is `design` (req: R1)
- [x] AC2 — With an unparsed report longer than the evidence limit, the evidence sent contains the end of the report (req: R2)
- [x] AC3 — A red gate writes redacted, bounded error lines for `failure-class` and leaves the findings file unchanged; a green gate writes none and makes no call (req: R3)
- [x] AC4 — `spur decision show` resolves `idea-recommendation` to `fm-local` and `executor-failure-class` to `typesafe` from project config (req: R4)
- [x] AC5 — `failure-class` is switched or turned off according to the recorded retest, and turning it off leaves the other decisions on (req: R5)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-26T04:31:44.568Z

**R5 retest result (2026-12-25): failed, so `failure-class` is off.** Apple local (`fm-local`) was asked about 30 real gate failures, labelled by hand before asking (20 `fix`, 10 `stop`; 10 of 40 sampled were excluded as ambiguous).

- Accepted: 22 of 30 (73%; the bar is 80%).
- Wrong `stop`: 2 (the bar is 0). Both were plain assertion failures, answered with confidence 1.0.
- Wrong `fix`: 5, which only costs a repair attempt.

The project config lists it under `decisions.disabled`, so the workflow uses the `fix` fallback without a model call.

### Design

- **One maker per decision, no chain.** Apple's wrong answers came with confidence 1.0, so a TypeSafe fallback would never have been reached.
- **`needs-design` makes no model call.** The answer was already saved in 93 of 94 reports, and no tested maker was reliable on the rest.
- **Error lines go in a separate `.spur/run/<wbs>-test-gate.errors` file**, so the findings format that `remediate` reads stays as it is.
- **New optional config key `decisions.disabled`.** It lists decision ids that write their catalog fallback without a maker call. The existing switch covers all workflow decisions at once, which would also turn off the two that work.
- **Privacy.** Only redacted executor error text goes to TypeSafe, a hosted service. The rest stays on this machine.

### Plan

1. Failing workflow and gate tests for R1-R3.
2. Change the two workflows and the gate evidence.
3. Set the makers and verify the effective choice.
4. Label real failures, run the retest and apply R5.

### Solution

Goal: give each decision the evidence it needs, and call a maker only where one proved reliable.

| File | What / why |
| --- | --- |
| `config/workflows/idea-pipeline.yaml:134` | The recommendation maker runs only when the parser returns `unknown`, on the last 1,900 bytes of the report (R1, R2). |
| `config/workflows/idea-pipeline.yaml:164` | The `needs-design` maker call is gone: a saved boolean wins, anything else means `design` (R1). |
| `packages/app/src/services/quality-gate.ts:189` | `extractGateErrors` picks the first error lines of a red gate log, bounded to 1,900 characters (R3). |
| `packages/app/src/services/quality-gate.ts:2237` | Each gate visit resets `<wbs>-test-gate.errors`; only a red one fills it. The `.findings` format is unchanged (R3). |
| `config/workflows/task-pipeline.yaml:596` | `failure-class` reads the errors file (R3). |
| `packages/config/src/index.ts:1118` | New optional `decisions.disabled` list; the JSON schema is regenerated (R5). |
| `packages/app/src/workflow/actions/decide.ts:430` | A listed decision writes its catalog fallback without a maker call (R5). |
| `.spur/config.yaml:118` | `idea-recommendation: fm-local`, `executor-failure-class: typesafe`, `failure-class` disabled (R4, R5). |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/idea-pipeline.yaml:134, config/workflows/idea-pipeline.yaml:164, packages/app/tests/workflow/idea-pipeline-routing.test.ts:491 |
| R2 | MET | config/workflows/idea-pipeline.yaml:143, packages/app/tests/workflow/idea-pipeline-routing.test.ts:555 |
| R3 | MET | packages/app/src/services/quality-gate.ts:189, config/workflows/task-pipeline.yaml:596, packages/app/src/workflow/decide.ts:146 |
| R4 | MET | .spur/config.yaml:120 |
| R5 | MET | .spur/config.yaml:123 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Improvement review finding `6a3344c6b68067837c87c3772ef22321546ea82a873c0ea4bf02eb30dc2ce9d8`, target `config/decisions/task-pipeline.yaml` (review `ir-24532e73fa6940977a5b2a945`)
- Improvement review finding `def326dd08065753cda5badaba32538b1be62843ba6726a0b2c841ee1d73c184`, target `config/decisions/idea-pipeline.yaml` (review `ir-9d7fa826db4d55c41c1a503a1`)
- Improvement review finding `f43277e91857abb8f6eac434d8e10ce7c74086b4532b6d337465ab5ac3511cfd`, target `config/decisions/idea-pipeline.yaml` (review `ir-9d7fa826db4d55c41c1a503a1`)
- Improvement review finding `6a3344c6b68067837c87c3772ef22321546ea82a873c0ea4bf02eb30dc2ce9d8`, target `config/decisions/task-pipeline.yaml` (review `ir-d02fcae29e8856123a9f5cbf7`)
- Improvement review finding `def326dd08065753cda5badaba32538b1be62843ba6726a0b2c841ee1d73c184`, target `config/decisions/idea-pipeline.yaml` (review `ir-d02fcae29e8856123a9f5cbf7`)
- Improvement review finding `f43277e91857abb8f6eac434d8e10ce7c74086b4532b6d337465ab5ac3511cfd`, target `config/decisions/idea-pipeline.yaml` (review `ir-d02fcae29e8856123a9f5cbf7`)

### History

- 2026-12-26T04:54:50.118Z backlog → todo (system)
- 2026-12-26T04:54:50.882Z todo → wip (system)
- 2026-12-26T04:54:56.868Z wip → testing (system)
- 2026-12-26T05:29:53.618Z testing → done (system)

