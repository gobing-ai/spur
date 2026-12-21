---
schema_version: 1
name: Move Board search into a Files-module modal with highlighted, line-numbered results
status: done
template: feature-impl
created_at: 2026-12-21T22:48:28.874Z
updated_at: "2026-12-21T23:33:28.761Z"
feature_id: A341
priority: P2
tags:
  - search
  - web
  - files
  - ux

dependencies: ["1664"]
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1665. Move Board search into a Files-module modal with highlighted, line-numbered results

### Background

Feature A341 (docs/design/hybrid-search.md §4 Board). The standalone Search module (`apps/web/src/modules/search/index.tsx`, registered `{id:'search', route:'search', order:15}`) is retired; search becomes a modal owned by the Files module with richer result rendering.

Implements: R1 — The standalone Search module is no longer a Board module; R2 — A search icon button in the Files left-panel header opens the search modal; R3 — The search modal keeps the hybrid search controls and degraded-backend hints; R4 — Search results render syntax-highlighted code for the file's language; R5 — Search results show real source line numbers with the match emphasized; R7 — Choosing a result opens the file in the Files preview.

Depends on 1664 (`hit.lines` contract field).

**Refine corrections (2026-12-21)**

- Design "Modal a11y (focus trap/return)" invariant → `apps/web/src/components/ui/Modal.tsx` has no focus trap, initial focus or focus return; it only closes on backdrop click and on Escape while focus is inside → SearchDialog owns initial focus (query input) and focus return to the trigger button; a focus trap stays out of scope (no other Modal caller has one).
- R1 "update any ModuleIcon/route references" → concrete sites: `apps/web/tests/modules/registry.test.ts:109` (enabled-module list), `apps/web/tests/components/module-icon.test.tsx:28,46` and `apps/web/src/components/ModuleIcon.tsx:54` (`search` entry), `apps/web/tests/modules/board-maturity-browser.heavy.test.ts:37`. No `search` id in `packages/config` or `config/*.yaml`. Server `apps/server/src/modules/search` (the API) stays.
- Old module's `resolveBoardHref` (task/feature docs → `/board/tasks/<wbs>` link) was unmentioned → it moves into the dialog as the existing secondary link, so retiring the module drops no behavior.
- R5 "match lines emphasized" had no mechanism → `Source` renders the whole text as one highlighted `<pre>`, so emphasis is a gutter-number accent plus a full-width background band per match row behind the code (rows are fixed `leading-6`).

### Requirements

- [x] R1. Delete `apps/web/src/modules/search/` and `apps/web/tests/modules/search/`; no sidebar entry or `/board/search` route remains; update `registry.test.ts`, `module-icon.test.tsx`, the `search` entry in `ModuleIcon.tsx`, and `board-maturity-browser.heavy.test.ts`.
- [x] R2. Files "Project root" panel header gets a magnifier icon button mirroring the Features filter button (`FeaturesShell.tsx:309-336`: `Button` variant ghost, size xs, icon-only, `aria-label`, `title`) with `aria-haspopup="dialog"` and `aria-expanded`, opening `SearchDialog`.
- [x] R3. `apps/web/src/modules/files/SearchDialog.tsx` uses the UI-seam `Modal`, focuses the query input on open, returns focus to the trigger on close/Escape/backdrop, and keeps mode/scope/regex controls, grouped results, inline skipped reason + hint and the task/feature board link.
- [x] R4. Each hit renders highlighted by file-extension language through a `CodeBlock` extracted from `FilesShell.tsx` `Source` (same MDEditor/rehype path, same `languageAliases`); no new dependency.
- [x] R5. The gutter shows real line numbers from `hit.lines` (fallback: `snippet` lines numbered from `startLine`), with match lines emphasized (accent gutter number + row band).
- [x] R6. Activating a hit (click or Enter) closes the dialog and sets the Files selection to `hit.path`, showing its preview.

**Out of scope:** global shortcut (A342); revealing the selected path in the lazily loaded tree; focus trap; server/API changes.

### Acceptance Criteria

- [x] AC1 — The standalone Search module is no longer a Board module
- [x] AC2 — A search icon button in the Files left-panel header opens the search modal
- [x] AC3 — The search modal keeps the hybrid search controls and degraded-backend hints
- [x] AC4 — Search results render syntax-highlighted code for the file's language
- [x] AC5 — Search results show real source line numbers with the match emphasized
- [x] AC6 — Choosing a result opens the file in the Files preview

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Approach:** move the query form, `HitGroup`, `HitRow`, `highlightSnippet` and `resolveBoardHref` from `modules/search/index.tsx` into `modules/files/SearchDialog.tsx`; extract `Source`'s renderer into `CodeBlock` so preview and hits share one highlighter. **Rejected:** keeping `/board/search` as a redirect (dead surface); a new highlighter library (MDEditor already bundled); client-side file fetch for context (1664 supplies `lines`).

**Frozen names / signatures:**
- `apps/web/src/modules/files/CodeBlock.tsx`: `CodeBlock({ path, content, startLine = 1, matchLines }: { path: string; content: string; startLine?: number; matchLines?: ReadonlySet<number> })`. `Source` becomes `<CodeBlock path content />` (preview unchanged: `data-testid="files-code-viewer"`/`files-line-numbers` kept on the preview).
- `apps/web/src/modules/files/SearchDialog.tsx`: `SearchDialog({ open, onClose, onSelect }: { open: boolean; onClose: () => void; onSelect: (path: string) => void })`.
- FilesShell state: `const [isSearchOpen, setIsSearchOpen] = useState(false)`; trigger ref for focus return; `onSelect={(p) => { setSelected(p); setIsSearchOpen(false); }}`.
- Test ids: `files-search-button`, `search-dialog`, `search-hit`.

**Rendering a hit:** `content = hit.lines ? hit.lines.map(l => l.text).join('\n') : hit.snippet`; `startLine = hit.lines?.[0]?.n ?? hit.startLine`; `matchLines` = `n` of lines with `match`, else `startLine..endLine`. Bands: absolutely positioned `h-6` rows at `(n - startLine) * 1.5rem` behind the code column.

**Anti-patterns:** no raw daisyUI `modal` classes (`no-daisyui-class-leak`); imports through `@/ui` (`ui-import-seam-only`); data only via `api.search.*`; no `dangerouslySetInnerHTML`; do not touch `apps/server/src/modules/search`.

**Assumes from 1664:** optional `lines: {n,text,match}[]` on `SearchHit`; absent lines handled by fallback.

### Plan

- [x] Extract `CodeBlock` from `Source`; existing Files viewer tests stay green (R4).
- [x] Build `SearchDialog` from the old module's form/groups, rendering hits with `CodeBlock` + bands; move tests to `apps/web/tests/modules/files/search-dialog.test.ts` covering controls, skipped hint, gutter numbers from `lines` and snippet fallback, match emphasis, board link (R3–R5).
- [x] Header icon button + open state + focus return in FilesShell; hit activation sets selection (R2, R6) with a FilesShell test.
- [x] Delete search module + its test; update registry, ModuleIcon (+test) and heavy browser proof (R1).
- [x] `bun run test:heavy` browser proof opens the dialog from Files and selects a hit; browser-check the running Board; `bun run spur-check`.

### Solution

Goal: retire the standalone Search Board module and move search into a Files-owned modal with highlighted, line-numbered results.
Non-goals: global shortcut (A342); revealing the selected path in the lazily loaded tree; focus trap; server/API changes.
ACs addressed: AC1, AC2, AC3, AC4, AC5, AC6.

| Site | Change |
| --- | --- |
| `apps/web/src/modules/files/CodeBlock.tsx:41` | Extracted the Files source renderer into `CodeBlock({path,content,startLine,matchLines})`; keeps extension language aliases, MDEditor/rehype highlighting, real line numbers, and adds accent match rows/bands. |
| `apps/web/src/modules/files/SearchDialog.tsx:143` | Files-owned `Modal` search dialog: mode/scope/regex controls, grouped exact/fuzzy hits, inline skipped reason+hint, initial focus on open, focus return on close, and hit selection (`:105`) closing the dialog. |
| `apps/web/src/modules/files/SearchDialog.tsx:42` | `HitGroup` and `HitRow` render context `lines` through `CodeBlock`, falling back to snippet lines numbered from `startLine`; board deep link retained (`:33`). |
| `apps/web/src/modules/files/FilesShell.tsx:253` | Added `isSearchOpen`, the Project-root header magnifier button (`:320`) with dialog ARIA state, preview now renders `CodeBlock` (`:158`), and `SearchDialog` selection sets the preview (`:378`). |
| `apps/web/src/components/ModuleIcon.tsx:42` | Removed the retired `search` built-in icon entry. |
| `apps/web/tests/modules/files/search-dialog.test.ts:77` | Dialog controls, focus lifecycle, skipped hint, gutter numbers from `lines` and snippet fallback, match emphasis, board link, and FilesShell integration (`:245`). |
| `apps/web/tests/modules/files-browser.heavy.test.ts:167` | Browser proof opens the dialog from the Files header and selects a hit into the preview. |
| `apps/web/tests/modules/registry.test.ts:104` | Enabled module list no longer contains `search`; `module-icon.test.tsx` and `board-maturity-browser.heavy.test.ts` updated for the removed module. |

Tests: targeted web unit tests 42 pass (search-dialog, files-filter, module-icon, registry); heavy browser proofs `files-browser.heavy.test.ts` and `board-maturity-browser.heavy.test.ts` pass; `@gobing-ai/spur-web` typecheck and biome on changed files pass; pre-check rule run reports no findings.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| R5 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| AC5 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
| AC6 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-icon.test.tsx tests/modules/board-maturity-browser.heavy.test.ts tests/modules/files-browser.heavy.test.ts tests/modules/files/search-dialog.test.ts tests/modules/registry.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: A341

### History

- 2026-12-21T23:32:29.367Z todo → wip (system)
- 2026-12-21T23:33:27.694Z wip → testing (system)
- 2026-12-21T23:33:28.757Z testing → done (system)

