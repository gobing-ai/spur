---
schema_version: 1
name: Stratified Golden Eval fixture suite and --split support for spur workflow eval
status: todo
template: feature-impl
created_at: 2026-11-29T06:39:42.484Z
updated_at: "2026-11-29T07:35:45.532Z"
feature_id: I621
priority: P2
tags: ["rsi", "eval", "workflow", "I621"]
estimate_hours: 8

---

## 1486. Stratified Golden Eval fixture suite and --split support for spur workflow eval

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §1. Currently `config/templates/pipeline-eval/` has only 1 fixture (`fixture-minimal.md`), which cannot distinguish real harness improvements from overfitting. Covers feature scenarios R1 and R6.

**Refine corrections (2026-11-28)**

- "Widening the flagless default to the manifest is local to `planEval`/`evalPipeline`" → three existing tests pin the single-fixture default: `packages/app/tests/workflow/pipeline-eval.test.ts:462` (non-dry `evalPipeline(['a.yaml'])`), `:481` (asserts `records` length 4 = 2 runs × 2 pipelines × 1 fixture and `variance.wallClockMs.fixture1`), and `apps/cli/tests/commands/workflow/eval.test.ts:~131` (`--dry-run` expects `records` length 1). These temp-root tests fall back to the bundled manifest → Plan step 6 now updates them (pin `--fixture fixture-minimal` where the test is about runs/variance, assert 10-fixture counts where it is about the default).
- "`parseArgs` can resolve the manifest" → `parseArgs(argv)` (`packages/app/src/workflow/pipeline-eval.ts:370–392`) takes no projectRoot and resolves via `roots()`; the default `fixture-minimal` is set at `:387` → manifest resolution happens in `planEval(argv, projectRoot)` (`:809`) / `evalPipeline` with the caller's projectRoot (project layer, then `bundledConfigRoot()`); `parseArgs` only records `split` and the explicit `--fixture`.
- Cost blast radius unstated → the flagless default now runs 10 fixtures, multiplying the operator command `spur workflow eval --runs 3` cited in `config/pipeline-budgets.json` by 10 → recorded in Design; no default change to `--runs`.

### Requirements

- [ ] R1. Add `config/templates/pipeline-eval/manifest.json` declaring 10 stratified fixtures — 7 `tuning` (`fast-doc-edit`, `fast-test-addition`, `standard-feature-small`, `bugfix-regression`, `refactor-multi-file`, `red-gate-recovery`, `safety-lane-sensitive`) and 3 `holdout` (`ambiguous-spec-guard`, `holdout-bugfix-edge`, `holdout-feature-integration`) — and author the 9 missing template bodies. `fixture-minimal.md` stays as the retained parity smoke fixture, selectable only by explicit `--fixture`; it is not part of the 7/3 split set, which keeps the authored 10-fixture / exactly-70-30 shape from design §1.1 while preserving the existing default fixture behaviour.
- [ ] R2. Extend `planEval` and `evalPipeline` (`packages/app/src/workflow/pipeline-eval.ts`) plus the verb (`apps/cli/src/commands/workflow/eval.ts`) with `--split <tuning|holdout|all>`: default `all` (the manifest set) only when no `--fixture` is passed, while an explicit `--fixture` (repeatable) keeps today's byte-identical selection including the `fixture-minimal` default.
- [ ] R3. Validate the manifest fail-closed before any worktree, fixture or pipeline spawn: duplicate names, a declared name with no resolvable template (project layer or bundled layer), a `split` outside `tuning|holdout`, or a fixture count outside 8–12 is a usage error (exit 2) that names the offending entry; an unknown `--split` value is the same usage error.
- [ ] R4. Report each fixture's `split` and aggregate `tuningPassRate` / `holdoutPassRate` in `spur workflow eval --json` and in the `--dry-run` plan, without adding a new top-level CLI noun.

### Acceptance Criteria

- [ ] AC1 — Golden Eval suite ships 8 to 12 stratified fixtures split ~70/30 into tuning and holdout (`spur workflow eval --dry-run --json` lists 10 manifest fixtures: 7 `tuning`, 3 `holdout`)
- [ ] AC2 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (no new top-level noun; `spur --help` unchanged)
- [ ] AC3 — `--split tuning` selects only tuning fixtures, `--split holdout` only holdout fixtures, `--split all` and the flagless default select the full manifest, and an explicit `--fixture <name>` wins over `--split`
- [ ] AC4 — `--split bogus`, a duplicate manifest name, a missing template body, or an out-of-range fixture count exits 2 with a message naming the offending entry, and no worktree is created
- [ ] AC5 — `spur workflow eval --json` carries `split` per record plus `tuningPassRate`/`holdoutPassRate`, with `null` (never `0`) for a split that produced no records

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T07:35:45.110Z

- **Default fixture set (closed 2026-11-28):** the flagless default is the full manifest (10 fixtures), not `fixture-minimal`; existing single-fixture tests pin `--fixture fixture-minimal` explicitly. Why: AC3 requires the flagless default to equal `--split all`.

### Design

- **Approach:** `config/templates/pipeline-eval/manifest.json` is the declarative SSOT (`schemaVersion`, `fixtures[{name, split, category, purpose}]`) beside the fixture bodies, resolved project-first (`.spur/templates/pipeline-eval/manifest.json`) then from the bundled config root — the same resolution order `resolveEvalFixture` already uses. Future I622/I623 phases add fixtures by editing one JSON file, not TypeScript.
- **Selection precedence:** explicit `--fixture` > `--split` > default. With neither flag the set becomes the manifest `all` set, which is a deliberate widening from the hard-coded single-fixture default at `packages/app/src/workflow/pipeline-eval.ts:387`; the dry-run plan must name the selected set so the wider default is visible, and the option help at `apps/cli/src/commands/workflow/eval.ts:27` must say so. Selection lives in `parseArgs` (`packages/app/src/workflow/pipeline-eval.ts:379`) so `planEval` and `evalPipeline` cannot disagree.
- **Report shape (additive only):** `EvalReport` (`packages/app/src/workflow/pipeline-eval.ts:139`) gains `tuningPassRate` and `holdoutPassRate`, each `null` when that split contributed no records (never 0); each `EvalRecord` (`:127`) gains `split`; `EvalPlan.fixtures` (`:801`–`:803`) gains `split`. Existing record fields (`wbs`, `verdict`, `gateOutcomes`, `artifactsWritten`, `tokenCost`, `wallClockMs`, `exitCode`) and the report path contract (`:764`) stay unchanged so existing comparators keep parsing. Pass rate is the share of records with `exitCode === 0` in that split, over the records actually produced.
- **Fixture bodies:** each new template uses the existing markdown shape of `config/templates/pipeline-eval/fixture-minimal.md` (Background / Requirements / Acceptance Criteria, `{{WBS}}` placeholder, no frontmatter), because the harness fills sections through `spur task create`/`spur task update` after copying the body. Category-specific shaping (fast-lane, safety-lane, red-gate, ambiguous-spec) belongs in the body text and declared `category`, never in harness code.
- **Error contract:** `assertNotNested()` (`packages/app/src/workflow/pipeline-eval.ts:685`, first statement in `evalPipeline` at `:708` and in the verb at `apps/cli/src/commands/workflow/eval.ts:55`) stays the first check. Manifest/`--split` rejections must reach the verb's exit-2 branch, which today keys on `/unknown fixture|--runs|unknown option/` (`apps/cli/src/commands/workflow/eval.ts:94`); either widen that predicate through the existing usage-error path or route a typed usage error, so a bad manifest or bad split never reports exit 1.
- **Decisions recorded:** no new CLI noun and no new route — everything stays on `spur workflow eval` (ADR-130 surface rule, design §1.2 at `docs/design/rsi-eval-and-measurement-spine.md:37`); split metadata is data beside the fixtures rather than code (rejected alternative: hard-coded split arrays in `pipeline-eval.ts`), and name-prefix inference (`holdout-*`) was rejected as the sole signal because a rename would silently move a fixture across the tuning/holdout boundary.
- **Premises verified against the tree:** the fixture catalog is one body plus a README row (`config/templates/pipeline-eval/README.md:10`); the default fixture is hard-coded (`packages/app/src/workflow/pipeline-eval.ts:387`); `--fixture` is a repeatable option defaulting to `fixture-minimal` (`apps/cli/src/commands/workflow/eval.ts:27`); `EvalRecord` has no split concept today (`packages/app/src/workflow/pipeline-eval.ts:127`); the bundled root already serves `templates/pipeline-eval` bodies (`packages/app/src/workflow/pipeline-eval.ts:73`); the design contract fixes the split flag and the two aggregate rates (`docs/design/rsi-eval-and-measurement-spine.md:37`, `:38`); the fixture count/ratio target is 8–12 at ~70/30 (`docs/design/rsi-eval-and-measurement-spine.md:21`); existing tests cover the dry-run plan and nesting guard (`packages/app/tests/workflow/pipeline-eval.test.ts:1`, `apps/cli/tests/commands/workflow/eval.test.ts:1`).

- **Refine amendment (2026-11-28) — resolution root:** `parseArgs` stays root-free and records only `split`/`fixture`; `planEval(argv, projectRoot)` and `evalPipeline` load and validate the manifest from that same `projectRoot` (project layer first, then `bundledConfigRoot()`), so dry-run and real run resolve the identical fixture set.
- **Refine amendment (2026-11-28) — cost:** the flagless default grows from 1 to 10 fixtures; `spur workflow eval --runs 3` now spawns 10× the pipelines. Accepted: the eval suite is an explicit operator command, not a gate step. Text output prints the resolved fixture count before spawning.

### Plan

1. Author `config/templates/pipeline-eval/manifest.json` (7 tuning / 3 holdout entries with `category` and `purpose`) and the 9 template bodies; keep `fixture-minimal.md` untouched and undeclared.
2. Add a manifest loader + validator in `packages/app/src/workflow/pipeline-eval.ts` (project layer, then `bundledConfigRoot()`), returning typed entries and throwing one usage error per defect class.
3. Extend `parseArgs`/`Args` (`:379`) with `split` and implement precedence (`--fixture` > `--split` > manifest `all`), then thread the resolved set through `planEval` (`:809`) and `evalPipeline` (`:708`).
4. Add `split` to `EvalRecord`, `EvalPlan.fixtures`, and compute `tuningPassRate`/`holdoutPassRate` in the report; keep the text renderer and JSON envelope unchanged apart from the new fields.
5. Register `--split <tuning|holdout|all>` in `apps/cli/src/commands/workflow/eval.ts` and extend the exit-2 usage predicate so manifest and split errors map to exit 2; update the `--fixture` help text's default claim.
6. Tests: (a) `packages/app/tests/workflow/pipeline-eval.test.ts` — manifest validation failures, split filtering, null rate for an empty split, explicit-`--fixture` override, `--dry-run --json` plan; (b) `apps/cli/tests/commands/workflow/eval.test.ts` — `--split holdout --dry-run --json` selects only holdout names, `--split bogus` exits 2, `--fixture fixture-minimal` still exits 0. Use `--dry-run` for every new case so no fixture process is spawned.
7. Regenerate the bundled config with `bun run --filter @gobing-ai/spur build:bundle` and confirm `apps/cli/config/templates/pipeline-eval/manifest.json` exists; run `bun run spur-check`.

**Refine amendment (2026-11-28) to step 6:** also update the three default-dependent tests — `packages/app/tests/workflow/pipeline-eval.test.ts:462` and `:481` pass `--fixture fixture-minimal` (they test runs × pipelines and variance keys, not the default), and `apps/cli/tests/commands/workflow/eval.test.ts:~131` asserts 10 dry-run records with `split` set (it tests the flagless default). Add one test that `planEval` resolves the manifest from its `projectRoot` argument (project-layer manifest wins over bundled).

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)

