---
schema_version: 1
name: Stratified Golden Eval fixture suite and --split support for spur workflow eval
status: done
template: feature-impl
created_at: 2026-11-29T06:39:42.484Z
updated_at: "2026-11-30T00:37:59.303Z"
feature_id: I621
priority: P2
tags: ["rsi", "eval", "workflow", "I621"]
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
---

## 1486. Stratified Golden Eval fixture suite and --split support for spur workflow eval

### Background

Feature I621 (RSI Phase 1: Eval and Measurement Spine), design doc `docs/design/rsi-eval-and-measurement-spine.md` §1. Currently `config/templates/pipeline-eval/` has only 1 fixture (`fixture-minimal.md`), which cannot distinguish real harness improvements from overfitting. Covers feature scenarios R1 and R6.

**Refine corrections (2026-11-28)**

- "Widening the flagless default to the manifest is local to `planEval`/`evalPipeline`" → three existing tests pin the single-fixture default: `packages/app/tests/workflow/pipeline-eval.test.ts:462` (non-dry `evalPipeline(['a.yaml'])`), `:481` (asserts `records` length 4 = 2 runs × 2 pipelines × 1 fixture and `variance.wallClockMs.fixture1`), and `apps/cli/tests/commands/workflow/eval.test.ts:~131` (`--dry-run` expects `records` length 1). These temp-root tests fall back to the bundled manifest → Plan step 6 now updates them (pin `--fixture fixture-minimal` where the test is about runs/variance, assert 10-fixture counts where it is about the default).
- "`parseArgs` can resolve the manifest" → `parseArgs(argv)` (`packages/app/src/workflow/pipeline-eval.ts:370–392`) takes no projectRoot and resolves via `roots()`; the default `fixture-minimal` is set at `:387` → manifest resolution happens in `planEval(argv, projectRoot)` (`:809`) / `evalPipeline` with the caller's projectRoot (project layer, then `bundledConfigRoot()`); `parseArgs` only records `split` and the explicit `--fixture`.
- Cost blast radius unstated → the flagless default now runs 10 fixtures, multiplying the operator command `spur workflow eval --runs 3` cited in `config/pipeline-budgets.json` by 10 → recorded in Design; no default change to `--runs`.

### Requirements

- [x] R1. Add `config/templates/pipeline-eval/manifest.json` declaring 10 stratified fixtures — 7 `tuning` (`fast-doc-edit`, `fast-test-addition`, `standard-feature-small`, `bugfix-regression`, `refactor-multi-file`, `red-gate-recovery`, `safety-lane-sensitive`) and 3 `holdout` (`ambiguous-spec-guard`, `holdout-bugfix-edge`, `holdout-feature-integration`) — and author the 9 missing template bodies. `fixture-minimal.md` stays as the retained parity smoke fixture, selectable only by explicit `--fixture`; it is not part of the 7/3 split set, which keeps the authored 10-fixture / exactly-70-30 shape from design §1.1 while preserving the existing default fixture behaviour.
- [x] R2. Extend `planEval` and `evalPipeline` (`packages/app/src/workflow/pipeline-eval.ts`) plus the verb (`apps/cli/src/commands/workflow/eval.ts`) with `--split <tuning|holdout|all>`: default `all` (the manifest set) only when no `--fixture` is passed, while an explicit `--fixture` (repeatable) keeps today's byte-identical selection including the `fixture-minimal` default.
- [x] R3. Validate the manifest fail-closed before any worktree, fixture or pipeline spawn: duplicate names, a declared name with no resolvable template (project layer or bundled layer), a `split` outside `tuning|holdout`, or a fixture count outside 8–12 is a usage error (exit 2) that names the offending entry; an unknown `--split` value is the same usage error.
- [x] R4. Report each fixture's `split` and aggregate `tuningPassRate` / `holdoutPassRate` in `spur workflow eval --json` and in the `--dry-run` plan, without adding a new top-level CLI noun.

### Acceptance Criteria

- [x] AC1 — Golden Eval suite ships 8 to 12 stratified fixtures split ~70/30 into tuning and holdout (`spur workflow eval --dry-run --json` lists 10 manifest fixtures: 7 `tuning`, 3 `holdout`)
- [x] AC2 — All Phase 1 capabilities live under existing Spur CLI nouns and SQLite storage (no new top-level noun; `spur --help` unchanged)
- [x] AC3 — `--split tuning` selects only tuning fixtures, `--split holdout` only holdout fixtures, `--split all` and the flagless default select the full manifest, and an explicit `--fixture <name>` wins over `--split`
- [x] AC4 — `--split bogus`, a duplicate manifest name, a missing template body, or an out-of-range fixture count exits 2 with a message naming the offending entry, and no worktree is created
- [x] AC5 — `spur workflow eval --json` carries `split` per record plus `tuningPassRate`/`holdoutPassRate`, with `null` (never `0`) for a split that produced no records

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

**Approach.** The stratified Golden Eval set is data, not code: a `manifest.json` beside the fixture bodies declares `{name, split, category, purpose}` for 10 fixtures (7 `tuning`, 3 `holdout`), and `fixture-minimal` stays undeclared as the parity smoke fixture. Selection is one shared helper, so the dry-run plan and the real run cannot disagree.

**Change map**

| File | Change |
| --- | --- |
| `config/templates/pipeline-eval/manifest.json` | New — the declarative split SSOT (`schemaVersion: 1`, 10 fixtures, 7/3). |
| `config/templates/pipeline-eval/{fast-doc-edit,fast-test-addition,standard-feature-small,bugfix-regression,refactor-multi-file,red-gate-recovery,safety-lane-sensitive,ambiguous-spec-guard,holdout-bugfix-edge,holdout-feature-integration}.md` | New — the 10 fixture bodies in the `fixture-minimal.md` markdown shape (`###` sections, `{{WBS}}`, no frontmatter); category shaping lives in body text + declared `category`, never in harness code. |
| `packages/app/src/workflow/pipeline-eval.ts:127` | `EvalSplit` / `EvalSplitSelection` / `EvalManifestFixture` types. |
| `:141` | `EvalUsageError` — the one typed usage error the verb maps to exit 2. |
| `:168` | `resolveEvalManifest` — project layer (`.spur/templates/pipeline-eval/manifest.json`) then the bundled asset root; fail-closed on duplicate name, split outside `tuning|holdout`, missing template body, or a count outside 8–12, each naming the offending entry. Returns `null` only when no manifest exists at all (a pre-suite project driving explicit `--fixture`). |
| `:225` | `selectEvalFixtures` — precedence `--fixture` > `--split` > the manifest all-set; an explicit undeclared fixture carries `split: null`. Called by both `planEval` and `runEval`. |
| `:241` | `splitPassRate` — share of a split's records with `exitCode === 0`, `null` (never 0) when the split produced no records. |
| `:257`, `:908` | `EvalRecord.split` and `EvalReport.tuningPassRate`/`holdoutPassRate` (additive; every pre-existing field and the report path contract unchanged). |
| `:498`, `:510` | `Args.split` and `--split` parsing; the `fixture-minimal` literal default is gone, and `--runs` now throws `EvalUsageError` so its exit-2 mapping is typed rather than regex-matched. |
| `:696` | `runOnce` threads the selection so each record carries its own split. |
| `:963` | `planEval` resolves the same selection and reports `split` per fixture. |
| `apps/cli/src/commands/workflow/eval.ts:28` | `--split <selection>` registered; `--fixture` help no longer claims a `fixture-minimal` default. |
| `…eval.ts:81` | Text runs print the resolved fixture count and per-split breakdown *before* any pipeline spawn, so the 10× wider flagless default is never discovered from the bill. |
| `…eval.ts:106` | `EvalUsageError` → exit 2, alongside the retained legacy predicate. |
| `packages/app/src/index.ts` | Re-exports the new types, `EvalUsageError`, `resolveEvalManifest`, `selectEvalFixtures`. |
| `config/templates/pipeline-eval/README.md`, `docs/help/cmd_workflow.md`, `docs/help2/workflow.md`, `plugins/sp/skills/spur-cli/references/workflows.md` | Surface docs: manifest row, `--split` row, `split` + pass-rate record contract. |

**Rationale.** Splits are declared data beside the fixtures (a rename cannot silently move a fixture across the tuning/holdout boundary, which name-prefix inference could), and the two aggregates are computed from records actually produced so "no evidence" reads as `null` rather than a failing 0.

Reverification fixes (2026-11-29, e48bcf06a): `apps/cli/src/commands/workflow/eval.ts:80` suppresses the fixture progress line in JSON mode; the transport regression now parses all stdout. `packages/app/src/workflow/pipeline-eval.ts:908-909` returns null split pass rates for dry runs, preventing synthetic planning success from becoming holdout promotion evidence. The existing CLI and app tests were changed before production code; red and green artifacts are `.spur/run/I621-json-red.log`, `.spur/run/I621-rates-red.log`, `.spur/run/I621-cli-eval-green.log`, and `.spur/run/I621-eval-green.log`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `config/templates/pipeline-eval/manifest.json:1` declares 10 fixtures (7 tuning/3 holdout); all 10 source and bundled bodies passed the fresh existence loop. `packages/app/tests/workflow/pipeline-eval.test.ts:550-618` covers project-layer resolution and validation. |
| R2 | MET | `packages/app/src/workflow/pipeline-eval.ts:225-238` implements explicit-fixture > split > manifest-all precedence; `packages/app/src/workflow/pipeline-eval.ts:963-973` and `:825-827` use the same selector for plan and run. Fresh tests at `packages/app/tests/workflow/pipeline-eval.test.ts:560-586` passed. |
| R3 | MET | `packages/app/src/workflow/pipeline-eval.ts:168-207` fails closed before run creation; fresh tests at `packages/app/tests/workflow/pipeline-eval.test.ts:589-637` passed for duplicate/invalid split/missing body/count/unknown split. Live `--split bogus` exited 2 and left `git worktree list --porcelain` unchanged (`.spur/run/verifyall-I621-20261130T003022Z-1486-bogus.stderr`). |
| R4 | MET | `packages/app/src/workflow/pipeline-eval.ts:257-291` adds record/report fields and `:908-909` keeps dry-run rates null. Live golden path exited 0 with 10 records, split 7/3 and both rates null: `.spur/run/verifyall-I621-20261130T003022Z-1486-golden.json`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC-1 | MET | command | `bun run apps/cli/src/index.ts workflow eval --dry-run --json` exited 0; `.spur/run/verifyall-I621-20261130T003022Z-1486-golden.json` has 10 records (7 tuning/3 holdout). Fresh manifest/body loop also passed. |
| AC-2 | MET | test | The capability is registered under the existing workflow noun at `apps/cli/src/commands/workflow/eval.ts:23-31`; both fresh owning suites passed (app 33/33, CLI 10/10) with no new top-level command in scope. |
| AC-3 | MET | test | `packages/app/tests/workflow/pipeline-eval.test.ts:560-586` and `apps/cli/tests/commands/workflow/eval.test.ts:163-200` passed: tuning/holdout/all, flagless default, and explicit-fixture precedence. |
| AC-4 | MET | test | `packages/app/tests/workflow/pipeline-eval.test.ts:589-637` and `apps/cli/tests/commands/workflow/eval.test.ts:178-186` passed; live bogus split exited 2, named `bogus`, and created no worktree. |
| AC-5 | MET | test | Live JSON golden path `.spur/run/verifyall-I621-20261130T003022Z-1486-golden.json` carries per-record `split` and null `tuningPassRate`/`holdoutPassRate`; `packages/app/tests/workflow/pipeline-eval.test.ts:640-674` passed, including null empty-split rates. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — all four requirements and all five acceptance criteria are MET with cited evidence (`.spur/run/7333e58e-fa28-4110-9a5c-33ade15203b2-review-cert.md`).

Dimensions

- **Functional** — R1–R4 and AC1–AC5 trace to `packages/app/src/workflow/pipeline-eval.ts:168,225,241,257,510,908`, `apps/cli/src/commands/workflow/eval.ts:28,81,106`, the 11 new fixture files, and named tests in both suites; AC1 is also proven live (`spur workflow eval --dry-run --json` → 10 records, 7 tuning / 3 holdout).
- **SECUA** — no new trust boundary (committed-config `JSON.parse` in a naming try/catch; fixture names reach `spur task create` as argv, never a shell string); one typed `EvalUsageError` owns exit 2 with the legacy predicate retained; "no evidence" is `null`, never 0; the plan and the run share one selection helper.
- **Architecture** — the split set is declarative data beside the fixtures, the loader keeps one error vocabulary, and the report change is additive against the frozen 0596 record contract. No new noun, route, or engine seam.

Residual risk (none blocking)

- P3 — a dry run reports `tuningPassRate`/`holdoutPassRate` of `1` because no pipeline spawns; correct by definition, but a dry-run rate must not be read as measured quality.
- P3 — `fixture-minimal` is deliberately undeclared, so the flagless default omits the parity smoke fixture (per R1, documented in the catalog README).
- P3 — a manifest name containing a path separator would escape the template directory; the manifest is repository-controlled config, the same trust level as the templates (pre-existing resolution behaviour).
- P4 — the manifest `purpose` field is unvalidated free text with no consumer yet.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T06:49:41.362Z feature_id L1 → I621 (system)
- 2026-11-29T08:57:05.480Z todo → wip (system)
- 2026-11-29T09:04:19.368Z wip → testing (system)
- 2026-11-29T09:04:21.395Z testing → done (system)

