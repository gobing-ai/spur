---
schema_version: 1
name: Align Files module layout, dark code viewer with line numbers, markdown rendering, and extension icons
status: todo
template: feature-impl
created_at: 2026-12-13T05:08:54.153Z
updated_at: "2026-12-13T05:08:54.249Z"
feature_id: L
priority: P2
tags:
  - web
  - files
  - ui
estimate_hours: 3

---

## 1573. Align Files module layout, dark code viewer with line numbers, markdown rendering, and extension icons

### Background

Covers feature L scenarios R1–R5 (inventory I1–I5). All five improvements edit the cohesive `apps/web/src/modules/files/` surface and its scoped styles in `apps/web/src/styles/global.css`:
- R1: Match `FeaturesShell.tsx` responsive floating-tree layout so the main preview panel matches the module header width on `3xl+` viewports.
- R2: Style code previews with the dark `#0d1117` canvas and dark prettylights syntax variables used by `Features` code blocks.
- R3: Add a synchronized 1-based line-number gutter to code previews.
- R4: Render `.md` / `.markdown` files through `MarkdownBody` instead of raw highlighted source.
- R5: Render extension-based file icons in the tree using an extensible hash table.

### Requirements

- [ ] R1. Align the Files main preview panel width with the module header by making the file tree panel a toggleable floating dock on 3xl+ viewports (matching FeaturesShell)
- [ ] R2. Render non-markdown code file previews on a dark #0d1117 canvas with dark prettylights syntax tokens matching Features code blocks
- [ ] R3. Display a synchronized 1-based line-number gutter alongside code file previews without line-wrap drift
- [ ] R4. Render .md and .markdown files using the shared MarkdownBody component (light prose, dark fenced code blocks, Mermaid support, sanitized HTML/links)
- [ ] R5. Display extension-based file icons in the file tree panel resolved from an extensible hash table with a default fallback icon

### Acceptance Criteria

- [ ] AC1 — Files preview panel matches header width with a toggleable floating file tree dock
- [ ] AC2 — Code file previews render with a dark canvas and dark syntax highlighting
- [ ] AC3 — Code file previews display synchronized line numbers
- [ ] AC4 — Markdown files render as rich formatted Markdown matching Features
- [ ] AC5 — File tree entries display extension-based icons from an extensible hash table

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Layout (`FilesShell.tsx`):** Adopt the `FeaturesShell.tsx` central container (`flex flex-col h-full w-full max-w-full 3xl:max-w-[1200px] 4xl:max-w-[1600px] mx-auto gap-3`), add a tree toggle button in `ModuleHeader` `filters`, and float `#files-tree-dock` (`3xl:absolute 3xl:right-[calc(100%_+_12px)] 3xl:top-0 3xl:bottom-0 3xl:z-20 3xl:w-72 4xl:w-80`) so the preview panel stays `w-full` on `3xl+` and uses in-flow flex on `<3xl`.
- **Markdown vs Code branching:** Detect `.md` / `.markdown` (case-insensitive) in `FilePreview` / `Source` and render `<MarkdownBody source={result.content} />` inside `[data-testid="files-markdown-body"]` (styled alongside `feature-body-section` in `global.css`).
- **Dark code + line numbers:** Render non-markdown code files in a dark `#0d1117` container (`[data-testid="files-code-viewer"]`) with dark prettylights variables in `global.css`. Split `content` into lines for the 1-based line-number gutter (`select-none text-right`) alongside the highlighted `MDEditor.Markdown` code block with `white-space: pre` so line numbers align 1:1 with code lines.
- **Extension icon hash table (`file-icons.tsx`):** Export `FILE_ICON_BY_EXTENSION: Readonly<Record<string, FileIconSpec>>` and `getFileIconSpec(fileName)` mapping lowercase extensions to `lucide-react` icon components and color classes, falling back to `FileText`.
- **Invariants:** Read-only preview (no `contenteditable`/inputs), `markdownPreviewSafety` preserved for `.md` files, and `files-browser.heavy.test.ts` updated for `.md` rich rendering plus new assertions.

### Plan

1. Create `apps/web/src/modules/files/file-icons.tsx` with the extensible `FILE_ICON_BY_EXTENSION` hash table and `getFileIconSpec` helper.
2. Update `apps/web/src/modules/files/FilesShell.tsx` to adopt the `FeaturesShell` floating-tree layout, toggle button, extension icons in `ProjectDirectory`, `MarkdownBody` for `.md`/`.markdown` files, and dark code viewer with line-number gutter for other files.
3. Update `apps/web/src/styles/global.css` to apply dark prettylights syntax variables and dark canvas styles to `[data-testid="files-markdown-body"]` and `[data-testid="files-code-viewer"]`.
4. Add unit tests for `file-icons.tsx` and update `apps/web/tests/modules/files-browser.heavy.test.ts` to verify all 5 scenarios.
5. Run `bun test`, `bun run lint`, `bun run build`, and the heavy browser test.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
