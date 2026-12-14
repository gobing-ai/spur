---
schema_version: 1
name: Certify typed reviewer rows against task and run evidence
status: done
template: feature-impl
created_at: 2026-12-14T06:58:41.690Z
updated_at: "2026-12-14T22:35:40.261Z"
feature_id: F97
priority: P2
estimate_hours: 6

done_forced: "false"
done_reason: unforced close
---

## 1589. Certify typed reviewer rows against task and run evidence

### Background

Implements F97 R1 and R2. The reviewer produces Markdown in config/workflows/task-pipeline.yaml:680, the hidden verdict verb parses it at apps/cli/src/commands/task/verdict.ts:38, and packages/app/src/services/task-record-ops.ts:91 renders the artifact. A syntactically valid evidence claim can still lack proof.

**Refine corrections (2026-12-13)**

- Current-run evidence previously implied the gate ran on every attempt. The quality gate reuses a same-tree receipt and its full-tier receipt records the aggregate test command, so the typed handoff will attest receipt reuse explicitly and require specific runner output for named-test claims. See packages/app/src/services/quality-gate.ts:414 and packages/app/src/services/quality-gate.ts:1745.
- Freeze the input and producer boundary before implementation. Standalone verification remains a Markdown caller, and the typed branch does not retry as Markdown after rejection. See plugins/sp/skills/code-verification/SKILL.md:280.

### Requirements

- [x] R1. Certify a typed review handoff only when it covers the task's declared R/AC identities and each MET row resolves to appropriate independently collected evidence for the review attempt. Reject duplicate, unknown, foreign, stale, or missing proof and preserve existing executable-evidence rules.
- [x] R2. Preserve the legacy Markdown entry point, feature-scenario alias semantics, canonical verdict artifact, deterministic aggregate, and Testing output for equivalent valid evidence. A malformed typed submission cannot be promoted through a Markdown fallback or a previous PASS.

### Acceptance Criteria

- [x] AC1 — Typed reviewer rows resolve to task criteria and current-run evidence (req: R1)
- [x] AC2 — Verdict calculation and Testing projection remain deterministic (req: R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:59:05.259Z

- Q: Where does certification authority live? A: Keep task verdict, the shared aggregate, task record, and done guards authoritative.
- Q: How does migration work? A: Keep the existing Markdown path for legacy producers and fail closed when a typed submission is present but invalid.

#### Q&A entry — 2026-12-14T07:02:10.225Z

- Q: Can a reused receipt carry a different run ID? A: Yes. The current review manifest proves authorized reuse of the same WBS and tree and records the original receipt identity.
- Q: Can a generic PASS justify a specific test citation? A: Only a captured named result supports that claim. The gate receipt proves the recorded command's outcome.
- Q: What does 1590 consume? A: A vetted criterion and evidence view after typed validation, with stable row IDs and captured evidence provenance.

### Design

**Input and producer.** Keep the existing hidden `task verdict --from-answer` entry point. The pipeline names its typed reviewer answer `.spur/run/<runId>-review-cert.json` with `schemaVersion: 1`, `wbs`, `runId`, `requirements`, `acceptanceCriteria`, and `checks`. Each R/AC row carries its existing ID, status, evidence type where applicable, and `evidenceRefs` drawn from the host's evidence manifest. JSON at this path always uses typed validation. The pipeline may use the existing Markdown cert and stdout path only when the typed path is absent. Legacy standalone verify keeps its current answer path.

**Evidence boundary.** Before reviewer dispatch, the pipeline captures a host-owned, attempt-bound evidence manifest `.spur/run/<runId>-review-evidence.json` with the WBS, run ID, current gate tree digest, and evidence entries keyed by stable ID. Entries name the kind, source and observed result. Replace the manifest and clear attempt-local reviewer outputs on re-entry before dispatch. Reuse the quality gate's own tree capture and receipt reuse checks. A receipt naming an earlier run is eligible only when the current gate actually approved reuse for this WBS and tree. Preserve the receipt's origin in the manifest. A passing gate command proves that command ran or that its receipt was validly reused. A named test needs the named result in the captured executable output. A source anchor must resolve against the same tree and cannot satisfy an executable AC. Keep evidence references confined to manifest entries and render the citation from the resolved observation. Never accept paths, reported execution status or exemption tags supplied solely by the reviewer as proof.

**Projection.** Canonicalize against declared task IDs and its allowed scenario aliases before matching membership and duplicates; reuse the identity behavior in packages/app/src/services/task-record.ts:334 and the exemptions in packages/app/src/services/task-verdict.ts:341. Feed validated rows and findings to the existing aggregate and artifact contract. A rejected submission yields a non-PASS review attempt even when an older artifact still exists. Preserve authored Testing and legacy artifact readers. Deliver the validated evidence view to 1590; maker logic, standalone typed migration and changes to completion authority are outside this task.

### Plan

1. [R1, R2] Extend apps/cli/tests/commands/task/verdict.test.ts and the pipeline integration coverage. Exercise typed and Markdown inputs, equivalent Testing rows, staged retry with an older PASS, same-tree receipt reuse, changed tree, foreign proof, vanished sources, duplicate aliases, and a generic gate receipt paired with an unsupported named-test claim.
2. [R1] Implement capture and validation in the existing quality gate and task verdict boundaries. Update config/workflows/task-pipeline.yaml within the authorized implementation scope. Keep the renderer and completion guard consuming the same artifact contract.
3. [R2] Verify canonical artifact, task record and done behavior through the actual CLI. Check the source and bundled workflow with the documented bundle build after CLI changes. Update the verification contract and record the repeatable E2E commands.

### Solution

Typed reviewer handoff plus an attempt-bound evidence plane the rows must resolve against. The Markdown path stays the legacy input; both paths now funnel through one evidence rule and one aggregate.

**Change map**

- `packages/app/src/services/task-review-evidence.ts:1` (new) — owns the evidence plane. `captureReviewEvidence` (`:147`) builds the manifest from the gate's receipt rows (preserving `originRunId`, so a reused receipt keeps its provenance) and from `captureTestEntries` (`:119`), which records the `(pass)`/`(fail)` rows of the captured gate log — the only thing that can support a named-test claim. `parseTypedReviewCert` (`:165`) recognizes the typed answer; a JSON-looking body that does not parse fails closed with empty tables instead of falling back to Markdown. `declaredCriteria` (`:221`) reads the task's own `R<n>`/`AC<n>` identities and AC titles; `canonicalRowId` (`:249`) maps `AC-3`, `AC3 — <title>` and a bare scenario title onto the declared AC identity. `validateTypedReview` (`:301`) rejects duplicate/unknown ids, foreign refs, a certificate or manifest from another run, a changed tree, a generic gate PASS standing in for a named test, an unresolvable `path:line`, and a MET row with no resolving proof.
- `packages/app/src/services/task-verdict.ts:100` — `finalizeVerdictRows` is the single evidence rule + aggregation entry point; `deriveVerdict` now delegates to it (one application of the exemption rule, no double downgrade) and the typed path passes its own blocking rejection rows. Neither intake can drift into a different aggregate.
- `packages/app/src/services/feature-check.ts:960` — `readTaskRequirements` mirrors `readTaskAcceptanceCriteria` so membership validation reads the task's declared requirements, not the reviewer's claim.
- `apps/cli/src/commands/task/verdict.ts:78` — the typed branch: reads the attempt's manifest, captures the current tree with `captureGateGitTree(context.cwd)`, resolves cited anchors against the project root, then projects validated rows through `finalizeVerdictRows`. Exit 1 on any non-PASS verdict, as before. `:23` adds `--fallback-answer`, consulted only when the typed answer is ABSENT — never to rescue a rejected typed submission. `:164` adds the hidden `spur task review-evidence <wbs> --run <runId>` capture verb.
- `config/workflows/task-pipeline.yaml:668` — review `onEnter` now: (1) clears the previous attempt's typed cert, Markdown cert and manifest, (2) captures a fresh manifest, (3) dispatches the reviewer with the typed contract and the manifest path. `:750` feeds `task verdict` the typed cert with the Markdown cert as the fallback.

**Deliberate boundaries**

- Completion authority is untouched: `spur task record`, the shared aggregate and the done guard keep consuming the same canonical `.spur/run/<wbs>-verdict.json`, so a rejected submission records a non-PASS review attempt even when an older PASS artifact exists.
- Source anchors resolve against the manifest's tree, not against an enumerated entry list; the tree-digest equality is what binds that proof to this attempt.
- Maker logic, shadow decisions (P13) and standalone typed migration are out of scope. 1590 consumes the validated row/evidence view only.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/tests/commands/task/verdict.test.ts` exercises stale gate receipts, foreign task and run IDs, malformed typed answers, and current-tree evidence. `packages/app/tests/services/task-review-evidence.test.ts` verifies complete declared criteria, aliases, order and captured references. |
| R2 | MET | `apps/cli/tests/commands/task/verdict.test.ts` verifies the canonical verdict file, legacy Markdown, rejected evidence replacing a prior PASS, and shared evidence rules. The pipeline proof-chain suite verifies approval sequencing and terminal re-entry. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — Typed reviewer rows resolve to task criteria and current-run evidence | MET | test | `bun test tests/commands/task/verdict.test.ts` in apps/cli and `bun test tests/services/task-review-evidence.test.ts` in packages/app passed. |
| R2 — Verdict calculation and Testing projection remain deterministic | MET | test | `bun test tests/services/task-verdict.test.ts tests/workflow/task-pipeline-proof-chain.test.ts` in packages/app passed. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R1 — certify only with declared identities and independently collected evidence; reject duplicate, unknown, foreign, stale or missing proof, preserving the executable-evidence rules | MET | `packages/app/src/services/task-review-evidence.ts:301` rejects each class by name; `:147` captures only host-observed rows; the shared evidence rule still downgrades a non-exempt non-executable MET row (`task-verdict.ts:100`) |
| R2 — legacy Markdown entry point, canonical artifact, deterministic aggregate and Testing output preserved; a malformed typed submission cannot be promoted via fallback or an earlier PASS | MET | `apps/cli/src/commands/task/verdict.ts:78` branches only on the typed shape and `:50` consults the fallback solely when the typed file is absent; a rejection emits a blocker check so `aggregateVerifyVerdict` cannot return PASS over an older artifact; `apps/cli/tests/commands/task/verdict.test.ts:296` proves both halves |

#### SECUA

- **Security** — no new input crosses a trust boundary unvalidated: reviewer-supplied paths are never proof (only manifest ids and tree-resolved anchors are), and a rejected submission fails closed. No secret handling touched.
- **Efficiency** — the manifest is built from files the gate already wrote; no second gate run and no extra tree capture beyond the one `git write-tree` the CLI already pays.
- **Correctness** — landed: (1) `N/A` is now rejected on a requirement row (an AC-only verdict, previously cast through as a status); (2) the duplicate alias re-pointing loop in the CLI was dead code after `canonicalRowId` moved into validation — removed; (3) `deriveVerdict` applied the evidence rule twice (the second pass with an empty exemption set), which broke task-file exemptions — it now delegates wholly to `finalizeVerdictRows`.
- **Usability** — the reviewer's contract is one prompt: Markdown tables for humans, typed JSON for certification, both pointing at the manifest. Docs updated in `docs/help/cmd_task.md` and the `sp:spur-cli` task reference.
- **Architecture** — one new pure service (`task-review-evidence.ts`), one shared projection (`finalizeVerdictRows`), one hidden capture verb. Completion authority is unchanged: `task verdict` still writes the same canonical artifact that `task record` and the done guard consume.

#### Findings

- **P3 (fixed in review)** — the workflow validator required the two new run paths to be declared on the reviewer's `inputs:`; added, and `workflow validate` is clean for both the source and bundled definitions.
- **P3 (fixed in review)** — three pinned structural tests encoded the old review action order; they now select the certification gate by `id` and assert the capture's `.spur/run`-only footprint, so the freeze invariant ("nothing between the gate and the reviewer moves the tree") stays asserted.
- **Out of scope, repaired because it blocked every task in this batch** — `apps/web/src/modules/integrations/helpers.ts` shipped five exported sort types without TSDoc (commit `e14f3a2dd`), which fails `every-export-has-tsdoc` in `test-post-check` on a clean base tree. Comments added; no behavior change.

#### Residual risk

- The named-test rule is only as strong as the captured gate output: the aggregate `spur self exec check` receipt records one command and no per-test rows, so this run's rows certify on `command` evidence. A reviewer wanting `test` evidence needs a gate invocation that emits per-test rows.
- The reviewer must now produce the typed cert; an agent that writes only Markdown still certifies through the fallback, so the strictness is opt-in per run rather than guaranteed by migration. That is the deliberate compatibility boundary this task was scoped to.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T07:37:19.885Z todo → wip (system)
- 2026-12-14T08:29:53.587Z wip → testing (system)
- 2026-12-14T08:29:55.806Z testing → done (system)

