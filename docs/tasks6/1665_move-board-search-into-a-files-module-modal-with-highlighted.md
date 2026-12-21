---
schema_version: 1
name: Move Board search into a Files-module modal with highlighted, line-numbered results
status: todo
template: feature-impl
created_at: 2026-12-21T22:48:28.874Z
updated_at: "2026-12-21T23:05:16.971Z"
feature_id: A341
priority: P2
tags:
  - search
  - web
  - files
  - ux

dependencies: ["1664"]
estimate_hours: 5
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

- [ ] R1. Delete `apps/web/src/modules/search/` and `apps/web/tests/modules/search/`; no sidebar entry or `/board/search` route remains; update `registry.test.ts`, `module-icon.test.tsx`, the `search` entry in `ModuleIcon.tsx`, and `board-maturity-browser.heavy.test.ts`.
- [ ] R2. Files "Project root" panel header gets a magnifier icon button mirroring the Features filter button (`FeaturesShell.tsx:309-336`: `Button` variant ghost, size xs, icon-only, `aria-label`, `title`) with `aria-haspopup="dialog"` and `aria-expanded`, opening `SearchDialog`.
- [ ] R3. `apps/web/src/modules/files/SearchDialog.tsx` uses the UI-seam `Modal`, focuses the query input on open, returns focus to the trigger on close/Escape/backdrop, and keeps mode/scope/regex controls, grouped results, inline skipped reason + hint and the task/feature board link.
- [ ] R4. Each hit renders highlighted by file-extension language through a `CodeBlock` extracted from `FilesShell.tsx` `Source` (same MDEditor/rehype path, same `languageAliases`); no new dependency.
- [ ] R5. The gutter shows real line numbers from `hit.lines` (fallback: `snippet` lines numbered from `startLine`), with match lines emphasized (accent gutter number + row band).
- [ ] R6. Activating a hit (click or Enter) closes the dialog and sets the Files selection to `hit.path`, showing its preview.

**Out of scope:** global shortcut (A342); revealing the selected path in the lazily loaded tree; focus trap; server/API changes.

### Acceptance Criteria

- [ ] AC1 — The standalone Search module is no longer a Board module
- [ ] AC2 — A search icon button in the Files left-panel header opens the search modal
- [ ] AC3 — The search modal keeps the hybrid search controls and degraded-backend hints
- [ ] AC4 — Search results render syntax-highlighted code for the file's language
- [ ] AC5 — Search results show real source line numbers with the match emphasized
- [ ] AC6 — Choosing a result opens the file in the Files preview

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

- [ ] Extract `CodeBlock` from `Source`; existing Files viewer tests stay green (R4).
- [ ] Build `SearchDialog` from the old module's form/groups, rendering hits with `CodeBlock` + bands; move tests to `apps/web/tests/modules/files/search-dialog.test.ts` covering controls, skipped hint, gutter numbers from `lines` and snippet fallback, match emphasis, board link (R3–R5).
- [ ] Header icon button + open state + focus return in FilesShell; hit activation sets selection (R2, R6) with a FilesShell test.
- [ ] Delete search module + its test; update registry, ModuleIcon (+test) and heavy browser proof (R1).
- [ ] `bun run test:heavy` browser proof opens the dialog from Files and selects a hit; browser-check the running Board; `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A341

### History
