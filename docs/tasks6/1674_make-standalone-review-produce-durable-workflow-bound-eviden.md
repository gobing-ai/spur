---
schema_version: 1
name: Make standalone review produce durable workflow-bound evidence
status: done
template: standard
created_at: 2026-12-22T08:12:05.057Z
updated_at: "2026-12-22T17:49:24.741Z"
feature_id: I34

done_forced: "false"
done_reason: unforced close
---

## 1674. Make standalone review produce durable workflow-bound evidence

### Background

Captured from the creation title: "Make standalone review produce durable workflow-bound evidence".

### Requirements

Extend existing task-pipeline review evidence and verdict artifacts to standalone dev-review and PR review flows without adding a public noun. Preserve report-only and triage authorization boundaries. Acceptance criteria: standalone review records scope identity, review inputs, normalized findings, and completion state; stale evidence is rejected; triage remains bounded and verified.

### Acceptance Criteria

- [x] AC1 — A standalone review workflow binds one run ID to a root-relative tracked target set, source revision, target digest, and normalized result artifact.
- [x] AC2 — Traversal, symlink/out-of-root, missing, malformed, or drifted inputs persist an incomplete/stale manifest and route the workflow to `failed`.
- [x] AC3 — A fresh complete result registers the manifest and result through workflow artifacts without mutating task/feature corpus or recursively invoking standalone review.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing state-machine workflow surface and a plugin-local manifest adapter rather than a
new public Spur noun. The adapter captures the engine run ID, validates canonical root-relative
tracked regular files with Git argv calls, and atomically persists a revision/content/mode/path
digest. The review agent writes only a normalized result; finalization revalidates identity and
freshness, registers both artifacts, and routes incomplete or stale evidence to the workflow's
failure state. The caller supplies the installed plugin script path so downstream projects do not
depend on this repository's checkout.

### Plan

Inspect existing review-evidence capture, task verdict, dev-review and pr-review contracts. Reuse typed artifacts and workflow actions. Add the smallest workflow or skill changes plus contract tests. Run focused review tests and the plugin gate.

### Solution

| File | Change |
| --- | --- |
| `config/workflows/standalone-review.yaml:1` | Adds a prepare → report-only review → finalize state machine bound to `__runId`, with failed transitions for incomplete/stale manifests and durable artifact registration. |
| `plugins/sp/scripts/standalone-review-manifest.ts:1` | Adds portable argv-based Git hashing, root/tracked/realpath validation, atomic manifest writes, run/result identity checks, and fail-closed finalization. |
| `plugins/sp/commands/dev-review.md:44` | Routes standalone review through the existing workflow and documents installed-plugin script resolution, result identity, stale handling, and coordinator-only triage. |
| `plugins/sp/skills/code-verification/SKILL.md:511` | Keeps review fragments report-only while naming the durable manifest owner. |
| `plugins/sp/tests/standalone-review-manifest.test.ts:1` | Covers capture, drift, traversal, and symlink/out-of-root rejection in disposable Git fixtures. |
| `plugins/sp/tests/standalone-review-workflow.test.ts:1` | Executes the real workflow with a fixture agent on a disposable repo and checks completed artifact registration. |

The workflow intentionally leaves task/feature corpus mutation outside the worker. A malformed or
stale review is retained as evidence but never presented as a clean completion.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| — | — | No requirements recorded; verify verdict PASS |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:48:29.363Z backlog → todo (system)
- 2026-12-22T08:48:29.882Z todo → wip (system)
- 2026-12-22T08:54:34.715Z wip → testing (system)
- 2026-12-22T17:49:24.586Z testing → done (system)

