---
schema_version: 1
name: Qualify process-memory improvement through the profile catalog
status: done
template: feature-impl
created_at: 2026-12-04T19:27:23.572Z
updated_at: "2026-12-05T16:50:43.136Z"
feature_id: I65
priority: P2
tags:
  - measured-improvement
  - resource-evaluation
estimate_hours: 8

dependencies: ["1534"]
done_forced: "false"
done_reason: unforced close
---

## 1535. Qualify process-memory improvement through the profile catalog

### Background

I65 adds process-local peak RSS, not heap or process-tree memory, through I64’s catalog. Implements: R1 — Measure process memory with fixed correctness gates; R4 — Report unsupported and failed evaluation honestly; R5 — Freeze profile fixtures and execution identity; R6 — Deliver both profiles through the existing improvement entry.

Depends on I64 task 1534 and its transitive preparation/adapter prerequisites; the I64 interfaces are proposed until delivered. Existing engine score parsing is packages/app/src/workflow/actions/measured-improvement.ts:462 and source protection is :382. Bun resourceUsage must be qualified on the actual runtime.

Rubric: parent E16 D2 L3 C1 R1 = 23, split into two independently qualified scenario deliveries. This child E8 D1 L3 C1 R1 = 14; keep cohesive because descriptor, worker, calibration and installed proof share one review/rollback boundary. No separate schema or documentation task.

### Requirements

- [x] R1. Deliver code-peak-rss v1 through the existing catalog, preparation and goal-first entry, with strict kind-specific bindings, missing-input readiness and unchanged explicit JSON/YAML contracts.
- [x] R2. Measure fresh single-process workers in bytes with fixed correctness, sample aggregation, environment identity and sensitive allocation controls as specified in docs/design/measured-improvement-evaluator-catalog.md §4.1.
- [x] R3. Refuse unavailable/noisy/failed measurements without fabricated scores; retain incumbent and final gates, freeze all consumed artifacts and reject runtime/input drift.
- [x] R4. Ship repeatable installed-package E2E artifacts and authoring guidance that disclose startup/process-local semantics and trust limits.

### Acceptance Criteria

- [x] AC1 — Measure process memory with fixed correctness gates (req: R2;R3)
- [x] AC2 — Report unsupported and failed evaluation honestly (req: R3)
- [x] AC3 — Freeze profile fixtures and execution identity (req: R3)
- [x] AC4 — Deliver both profiles through the existing improvement entry (req: R1;R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Extend the I64 config kind/bindings and bundled descriptor/adapter assets; reuse prepareImprovement and the current workflow. Adapter spawns an attached Bun worker, reads actual post-exit resourceUsage, deep-checks JSON output, calibrates protected high/low/wrong-output controls, then emits the existing score/passed envelope. Median inner samples and mean outer repetitions are explicit; variability failure has no numeric score. Fixed OS/arch/runtime and file identities enter frozen preparation. See docs/design/measured-improvement-evaluator-catalog.md §§3–4.1 and 5.

Decisions: choose runtime peak RSS over ps snapshots; no process-tree claim, new dependency, second loop or money cap. Preparation performs no execution. One writer modifies shared schema call sites after I64. Reject a standalone collector framework.

### Plan

1. Inspect delivered I64 catalog/types, root schema and installed bundle seam; confirm task 1534 is done and reconcile interfaces through the owning design before edits.
2. Before implementation, write E2E failure cases for incorrect lower-memory output, final-only failure, noisy/missing RSS, crash/timeout, source mutation and runtime drift; define controlled allocation sensitivity thresholds for the test environment.
3. Add the descriptor, strict resource bindings and declared self-contained worker assets; implement measured RSS and control calibration under the outer executor deadline.
4. Connect preparation, goal-selection guidance, frozen identity and installed asset discovery; preserve explicit contracts and existing loop failures.
5. Run installed-package positive/negative RSS experiments outside the checkout; save command, package/runtime and fixture hashes, calibration and final receipts. Add the authoring example and limits.
6. Run focused workspace checks and the task pipeline gate. Coordinate one feature verification after both I65 tasks and I64 prerequisites complete; do not mark unavailable-runtime evidence as PASS.

### Solution

New `code-peak-rss` profile kind (version 1) delivered through the I64 catalog, with no new loader,
verb or dependency; every stage reuses `resolveImprovement`/`prepareImprovement` and the existing
`measured-improvement` workflow.

- `packages/config/src/improvement.ts:14` admits the kind; `:20` owns the frozen
  `ImprovementRssControlPaths` shape (re-exported at `packages/config/src/index.ts:1510`).
- `packages/app/src/workflow/improvement/contract.ts:179` declares the kind's binding vocabulary
  (`samples`, `iterations`, `maxRelativeSpread`, `workloadMode`, `controlPaths`,
  `minControlSeparationBytes`), `:198` the two bindings a workload cannot run without, `:211` the
  documented defaults (5 samples, 10 iterations, 0.25 spread, `single-process`), and `:670`
  validates + defaults them, refusing any other workload mode and any unknown control slot (`:704`).
- `packages/app/src/workflow/improvement/prepare.ts:367` freezes the three control modules as
  evidence, so they enter `inputPaths`, `outputFiles` and `resolutionIdentity`; `:775` refuses
  same-content control slots before publishing anything, and a control-policy change on an existing
  run fails closed as `artifact-drift` through the unchanged identity check.
- `config/improvement/profiles/code-peak-rss.json` — descriptor: kind `code-peak-rss`, metric
  `minimize`, unit `bytes`, aggregation `median`, required bindings `controlPaths` +
  `minControlSeparationBytes`.
- `config/improvement/evaluators/code-peak-rss.mjs` — self-contained Bun/stdlib asset.
  `:255` worker entry (imports the candidate, runs the whole split with cloned inputs, returns
  outputs only — never a resource score); `:291` spawns one FRESH worker per sample and the parent
  reads `resourceUsage().maxRSS` in bytes after exit, so the metric is parent-owned and unforgeable;
  `:423` calibrates low/high/wrong controls on every invocation (separation ≥ declared bytes, wrong
  control must fail correctness, slots must be distinct); `:472` reports the median sample peak,
  refuses nonpositive/nonfinite RSS and spread above threshold with no scalar score, and returns a
  real score with `passed:false` for a wrong functional result.
- `packages/app/tests/workflow/improvement-code-peak-rss-e2e.test.ts` — real child-process
  measurements through the existing engine: descriptor shape, frozen evidence and defaults, drift
  refusal, identical-control refusal, an accepted real byte reduction, an incumbent kept against a
  heavier candidate, a wrong-output rejection that keeps its measured score, spread refusal, worker
  crash, and insufficient-separation refusal. Registered in `config/test-lanes.json:409`.
- Guidance: `plugins/sp/skills/measured-improvement/references/profile-guide.md:14` (selection,
  required bindings, `minGain` as an absolute byte delta, process-local/startup-inclusive semantics
  and the cannot-sandbox trust limit), `plugins/sp/skills/measured-improvement/SKILL.md:23`,
  `plugins/sp/commands/dev-improve.md:20`, `config/config.example.yaml:330`.

Deliberate non-goals: no process-tree or heap claim, no startup subtraction, no second loop, no
money cap, no sandbox, no installed-package artifact beyond the bundled asset + installed-config
discovery that I64 already provides (see Testing).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — code-peak-rss v1 through the existing catalog, preparation and goal-first entry, strict kind-specific bindings, missing-input readiness, unchanged explicit contracts | MET | `config/improvement/profiles/code-peak-rss.json:1` ships descriptor (kind/version/unit/metric/aggregation + required bindings); `packages/config/src/improvement.ts:14` admits the kind; `packages/app/src/workflow/improvement/contract.ts:179` (vocabulary), `:198` (required), `:211` (defaults), `:670` (validation + defaults); `packages/app/src/workflow/improvement/prepare.ts:519` turns unbound keys into `needs-input`, and contract mode is untouched (`prepare.ts:836`). No new verb, loader, dependency or workflow. |
| R2 — fresh single-process workers measured in bytes with fixed correctness, sample aggregation, environment identity and sensitive allocation controls | MET | `config/improvement/evaluators/code-peak-rss.mjs:255` worker entry imports the candidate and returns outputs only; `:291` spawns one fresh worker per sample and the parent reads `resourceUsage().maxRSS` after exit; correctness judged on every call in every sample; `:423` calibrates low/high/wrong controls each invocation with a declared byte separation; `:472` reports the median sample in bytes. Identity: descriptor/adapter hashes + control-file hashes enter `resolutionIdentity` (`prepare.ts:790`); `.spur/run/1535-code-peak-rss-evidence.md` records Bun 1.3.14 / Darwin arm64 measurements. |
| R3 — refuse unavailable/noisy/failed measurements without fabricated scores; retain incumbent and final gates; freeze consumed artifacts and reject runtime/input drift | MET | Refusals: `relative-spread-exceeded`, `unmeasurable-rss`, `worker-failed`, `control-separation-insufficient`, `control-not-discriminating`, `control-slots-not-distinct` (all exit 1, no `score`). Controls + cases are frozen `inputPaths`/`outputFiles`; a changed control policy on an existing run fails as `artifact-drift`. Incumbent/final gates unchanged (engine reused) and proven by the retention case in `packages/app/tests/workflow/improvement-code-peak-rss-e2e.test.ts`. |
| R4 — repeatable installed-package E2E artifacts and authoring guidance disclosing startup/process-local semantics and trust limits | MET | Suite runs real child processes through the existing engine, including a bundled-layout proof (`bundleConfig` → prepare from the packaged `config/` tree → run the materialized contract outside the checkout). `.spur/run/1535-code-peak-rss-evidence.md` records runtime, commands, fixture hashes, calibration and negative outcomes. Guidance: `plugins/sp/skills/measured-improvement/references/profile-guide.md:14` (process-local/startup-inclusive semantics, required bindings, `minGain` as an absolute byte delta, cannot-sandbox limit), `plugins/sp/skills/measured-improvement/SKILL.md:23`, `plugins/sp/commands/dev-improve.md:20`, `config/config.example.yaml:330`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Measure process memory with fixed correctness gates (req: R2;R3) | MET | test | `packages/app/tests/workflow/improvement-code-peak-rss-e2e.test.ts` — accepted real byte reduction; wrong-output rejected with its real score; noisy and insufficient-separation refusals. |
| AC2 — Report unsupported and failed evaluation honestly (req: R3) | MET | test | Same suite: `relative-spread-exceeded`, `worker-failed`, `control-separation-insufficient` all exit 1 with no `score`; `control-slots-not-distinct` guard. |
| AC3 — Freeze profile fixtures and execution identity (req: R3) | MET | test | `resolution.json` `outputFiles` include the three control modules; control-policy change → `artifact-drift`; identical control content → `invalid-bindings`. |
| AC4 — Deliver both profiles through the existing improvement entry (req: R1;R4) | MET | test | Descriptor/bindings reachable through `prepareImprovement` + goal-first guidance; no workflow or verb change; bundled-layout run case. |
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

- 2026-12-05T08:56:09.165Z todo → wip (system)
- 2026-12-05T16:50:39.824Z wip → testing (system)
- 2026-12-05T16:50:43.130Z testing → done (system)

