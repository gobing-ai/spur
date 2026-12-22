---
schema_version: 1
name: Make standalone review produce durable workflow-bound evidence
status: testing
template: standard
created_at: 2026-12-22T08:12:05.057Z
updated_at: "2026-12-22T09:03:36.005Z"
feature_id: I34

---

## 1674. Make standalone review produce durable workflow-bound evidence

### Background

Captured from the creation title: "Make standalone review produce durable workflow-bound evidence".

### Requirements

Extend existing task-pipeline review evidence and verdict artifacts to standalone dev-review and PR review flows without adding a public noun. Preserve report-only and triage authorization boundaries. Acceptance criteria: standalone review records scope identity, review inputs, normalized findings, and completion state; stale evidence is rejected; triage remains bounded and verified.

### Acceptance Criteria

- [ ] AC1 — A standalone review workflow binds one run ID to a root-relative tracked target set, source revision, target digest, and normalized result artifact.
- [ ] AC2 — Traversal, symlink/out-of-root, missing, malformed, or drifted inputs persist an incomplete/stale manifest and route the workflow to `failed`.
- [ ] AC3 — A fresh complete result registers the manifest and result through workflow artifacts without mutating task/feature corpus or recursively invoking standalone review.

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

- `plugins/sp`: `bun test tests/standalone-review-manifest.test.ts tests/standalone-review-workflow.test.ts tests/review-manifest-contract.test.ts` — 6 passed, 0 failed, 28 assertions.
- `spur workflow validate config/workflows/standalone-review.yaml --json` — `ok: true`, `valid: true`, composition findings empty.
- Workflow E2E: real `workflow run` on a disposable Git repo reached `done` and registered `status: complete`, matching run/review identity and a `git:<sha1>` target digest.
- `bun build scripts/standalone-review-manifest.ts --target bun --outdir /tmp/spur-standalone-review-build-2` — passed.

Coverage: N/A for this focused workflow/plugin evidence; the integrated repository feature gate is
deferred to the parent integration branch.

Integrated verification supersedes the earlier plugin-script implementation. The manifest now runs through `packages/app/src/workflow/actions/standalone-review.ts`, registered in the native workflow builtins, using the runtime process and filesystem ports and confined artifact paths. SHA-256 binds canonical target content and Git index/mode state. The corresponding test moved to `packages/app/tests/workflow/actions/standalone-review.test.ts`; the disposable CLI workflow test remains in the plugin. The runtime-port, workflow replay matrix, budget coverage and malformed-result tests pass (40 tests). The prior integrated feature gate ran 15,460 tests with 15,458 passing and two failures for missing budget/replay inventory entries; both entries have been corrected and focused tests passed. All 50 pre-check rules, 40 command validation gates, script-contract check, workflow-promotion check, reference inventory, test-lane check, plugin install smoke, and CLI bundle passed. A fresh integrated feature verification is required before claiming a feature PASS.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:48:29.363Z backlog → todo (system)
- 2026-12-22T08:48:29.882Z todo → wip (system)
- 2026-12-22T08:54:34.715Z wip → testing (system)

