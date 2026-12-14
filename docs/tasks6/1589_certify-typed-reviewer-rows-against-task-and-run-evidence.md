---
schema_version: 1
name: Certify typed reviewer rows against task and run evidence
status: todo
template: feature-impl
created_at: 2026-12-14T06:58:41.690Z
updated_at: "2026-12-14T07:05:26.672Z"
feature_id: F97
priority: P2
estimate_hours: 6

---

## 1589. Certify typed reviewer rows against task and run evidence

### Background

Implements F97 R1 and R2. The reviewer produces Markdown in config/workflows/task-pipeline.yaml:680, the hidden verdict verb parses it at apps/cli/src/commands/task/verdict.ts:38, and packages/app/src/services/task-record-ops.ts:91 renders the artifact. A syntactically valid evidence claim can still lack proof.

**Refine corrections (2026-12-13)**

- Current-run evidence previously implied the gate ran on every attempt. The quality gate reuses a same-tree receipt and its full-tier receipt records the aggregate test command, so the typed handoff will attest receipt reuse explicitly and require specific runner output for named-test claims. See packages/app/src/services/quality-gate.ts:414 and packages/app/src/services/quality-gate.ts:1745.
- Freeze the input and producer boundary before implementation. Standalone verification remains a Markdown caller, and the typed branch does not retry as Markdown after rejection. See plugins/sp/skills/code-verification/SKILL.md:280.

### Requirements

- [ ] R1. Certify a typed review handoff only when it covers the task's declared R/AC identities and each MET row resolves to appropriate independently collected evidence for the review attempt. Reject duplicate, unknown, foreign, stale, or missing proof and preserve existing executable-evidence rules.
- [ ] R2. Preserve the legacy Markdown entry point, feature-scenario alias semantics, canonical verdict artifact, deterministic aggregate, and Testing output for equivalent valid evidence. A malformed typed submission cannot be promoted through a Markdown fallback or a previous PASS.

### Acceptance Criteria

- [ ] AC1 — Typed reviewer rows resolve to task criteria and current-run evidence (req: R1)
- [ ] AC2 — Verdict calculation and Testing projection remain deterministic (req: R2)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
