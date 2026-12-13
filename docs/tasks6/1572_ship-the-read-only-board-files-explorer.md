---
schema_version: 1
name: Ship the read-only Board Files explorer
status: done
template: feature-impl
created_at: 2026-12-12T07:24:26.133Z
updated_at: "2026-12-13T03:24:18.017Z"
feature_id: A85
priority: P2
estimate_hours: 3

done_forced: "false"
done_reason: unforced close
---

## 1572. Ship the read-only Board Files explorer

### Background

Board users need an in-context project source and document viewer.

Implements: R1 — Files is available in the default Board navigation; R2 — Expand a project folder and select a file; R3 — Preview code and document source with syntax highlighting; R4 — File review is read-only and confined to the project

### Requirements

- [x] R1. Expose Files as a separate built-in Board destination by default.
- [x] R2. Keep an expandable project tree on the left and the selected file in the main panel.
- [x] R3. Show original source with supported syntax highlighting and plain-text fallback.
- [x] R4. Keep the explorer read-only, confine it to the serving project's eligible files, and show actionable preview failure states.

### Acceptance Criteria

- [x] AC1 — Files is available in the default Board navigation
- [x] AC2 — Expand a project folder and select a file
- [x] AC3 — Preview code and document source with syntax highlighting
- [x] AC4 — File review is read-only and confined to the project

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Reuse Board module discovery and the shared header and shell. A typed GET API delegates bounded file access to packages/app. Use the Git inventory to exclude ignored local files. Commit snapshot reads would miss changes under review, while a raw directory traversal would include runtime metadata. See docs/design/board-file-explorer.md.

### Plan

- [x] Add a repeatable Board and API verification fixture that fails before implementation.
- [x] Add the confined inventory and bounded text read, then expose the typed routes.
- [x] Register Files and render the split tree and syntax preview.
- [x] Run the browser flow, boundary cases, build and task gates.

Touched surfaces are `apps/web/src/`, `apps/web/tests/`, `apps/server/src/`, `apps/server/tests/`, `packages/contracts/src/`, `packages/app/src/`, `DESIGN.md`, and `docs/design/board-file-explorer.md`.

### Solution

- The Files module registers by default through `apps/web/src/modules/files/index.tsx`. The split-panel layout and typed list/preview requests are in `apps/web/src/modules/files/FilesShell.tsx`.
- `packages/app/src/services/project-files.ts` owns the Git inventory, path confinement and bounded UTF-8 reads. `apps/server/src/modules/project-files/index.ts` binds the read-only procedures to the server context.
- `apps/server/tests/project-files.e2e.test.ts` exercises the live Hono routes. `apps/web/tests/modules/files-browser.heavy.test.ts` opens the built Board and previews source through those routes in Chromium.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/web/src/modules/files/index.tsx:5`, Chromium navigation from Tasks at `apps/web/tests/modules/files-browser.heavy.test.ts:11`. |
| R2 | MET | `apps/web/src/modules/files/FilesShell.tsx:170`, Chromium expands docs and checks pane positions at `apps/web/tests/modules/files-browser.heavy.test.ts:11`. |
| R3 | MET | `apps/web/src/modules/files/FilesShell.tsx:101`, Chromium verifies highlighted TypeScript and Markdown plus literal fallback at `apps/web/tests/modules/files-browser.heavy.test.ts:11`. |
| R4 | MET | `packages/app/src/services/project-files.ts:119`, read-only browser checks and HTTP refusals at `apps/server/tests/project-files.e2e.test.ts:71`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Files is available in the default Board navigation | MET | test | `apps/web/tests/modules/files-browser.heavy.test.ts:11` |
| AC2 — Expand a project folder and select a file | MET | test | `apps/web/tests/modules/files-browser.heavy.test.ts:11` |
| AC3 — Preview code and document source with syntax highlighting | MET | test | `apps/web/tests/modules/files-browser.heavy.test.ts:11` |
| AC4 — File review is read-only and confined to the project | MET | test | `apps/server/tests/project-files.e2e.test.ts:41`, `apps/server/tests/project-files.e2e.test.ts:71`, `apps/web/tests/modules/files-browser.heavy.test.ts:11`. |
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

- 2026-12-12T07:29:46.737Z todo → wip (system)
- 2026-12-12T07:33:42.602Z wip → testing (system)
- 2026-12-12T07:33:45.766Z testing → done (system)
- 2026-12-13T03:24:18.017Z feature_id L → A85 (system)

