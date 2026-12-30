---
schema_version: 1
name: Implement the global Board search shortcut and shared dialog ownership
status: done
template: feature-impl
created_at: 2026-12-30T23:29:54.318Z
updated_at: "2026-12-30T23:43:21.627Z"
feature_id: A342

done_forced: "false"
done_reason: unforced close
---

## 1756. Implement the global Board search shortcut and shared dialog ownership

### Background

Captured from the creation title: "Implement the global Board search shortcut and shared dialog ownership".

### Requirements

- [x] R1. Wire `⌘K` on macOS and `Ctrl+K` elsewhere to open the existing search dialog from first-party Board modules with the query input focused.
- [x] R2. Preserve the prior module and trigger focus on Escape and dismissal.
- [x] R3. Reuse the Files search behavior and preserve file selection, task deep links and feature deep links.
- [x] R4. Keep the shortcut out of editable controls, IME composition, competing modals, handled events and third-party iframes.
- [x] R5. Add browser-level regression coverage for opening, dismissal, navigation, shared controls and shortcut conflicts.

### Acceptance Criteria

- [x] AC1 — the global shortcut opens Board search (req: R1)
- [x] AC2 — dismissal preserves the operator context (req: R2)
- [x] AC3 — a result navigates to its existing destination (req: R3)
- [x] AC4 — the global and Files entry points share behavior (req: R3; R5)
- [x] AC5 — shortcut handling avoids conflicts (req: R4; R5)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use `BoardLayout` as the shared keyboard boundary and reuse the existing Files-owned `SearchDialog` and search API. Keep file selection in Files so the current preview and deep-link behavior remain the single implementation.

The shortcut is `⌘K` on macOS and `Ctrl+K` elsewhere. Ignore editable controls, IME composition, already-handled events, competing modals and third-party iframes. Do not add a second search service or a general command-execution palette.

### Plan

Use the existing Files-owned `SearchDialog` and search API. Lift only the minimal dialog state and trigger wiring needed into the shared Board layout, then keep Files responsible for selecting and previewing files. Audit the Global Agent Bar shortcut reservation and keep this feature limited to search. Run the focused web tests and the applicable web typecheck/lint gate.

### Solution

| Site | Change |
| --- | --- |
| apps/web/src/components/BoardLayout.tsx:149 | Mount shared search outside the route and disable shortcuts for framed workspaces. |
| apps/web/src/modules/files/BoardSearch.tsx:16 | Guard key events, retain one dialog across modules and select file hits in Files. |
| apps/web/src/components/LeftSidebar.tsx:210 | Show the shortcut and provide an accessible sidebar trigger. |
| apps/web/src/modules/files/FilesShell.tsx:251 | Share the selection and entry point with the existing Files preview. |
| apps/web/src/modules/files/SearchDialog.tsx:226 | Keep Escape local to search and respect composition. |
| apps/web/tests/modules/files-browser.heavy.test.ts:225 | Exercise shortcuts, conflicts, focus, dismissal, persisted results and navigation in Chromium. |
| apps/web/tests/modules/files/files-filter.test.ts:63 and apps/web/tests/modules/files/search-dialog.test.ts:275 | Render Files inside its Board search provider. |
| DESIGN.md:538, docs/design/hybrid-search.md:234 and docs/design/board-ui-layout-and-global-agent-bar.md:130 | Assign the shortcut to search and document shared behavior. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/web/src/modules/files/BoardSearch.tsx:29, apps/web/src/modules/files/SearchDialog.tsx:166 |
| R2 | MET | apps/web/src/modules/files/SearchDialog.tsx:188, apps/web/src/modules/files/SearchDialog.tsx:226 |
| R3 | MET | apps/web/src/modules/files/BoardSearch.tsx:61, apps/web/src/modules/files/SearchDialog.tsx:35, apps/web/src/modules/files/FilesShell.tsx:370 |
| R4 | MET | apps/web/src/components/BoardLayout.tsx:149, apps/web/src/modules/files/BoardSearch.tsx:31 |
| R5 | MET | apps/web/tests/modules/files-browser.heavy.test.ts:225 |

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

- Feature: A342

### History

- 2026-12-30T23:30:20.418Z backlog → todo (system)
- 2026-12-30T23:30:26.293Z todo → wip (system)
- 2026-12-30T23:43:19.406Z wip → testing (system)
- 2026-12-30T23:43:21.176Z testing → done (system)

