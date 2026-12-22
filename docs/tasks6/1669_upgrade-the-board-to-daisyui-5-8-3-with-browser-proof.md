---
schema_version: 1
name: Upgrade the Board to daisyUI 5.8.3 with browser proof
status: todo
template: feature-impl
created_at: 2026-12-22T05:59:52.124Z
updated_at: "2026-12-22T06:32:54.843Z"
feature_id: A87
priority: P2
tags:
  - web
  - daisyui
  - dependencies
estimate_hours: 4

---

## 1669. Upgrade the Board to daisyUI 5.8.3 with browser proof

### Background

Covers A87 R1 to R6 as one task: the pin, the style fixes, the class rule, the docs and the browser proof are one reviewable change.

Measured on 2026-12-21 against 5.0.29 (scratch Tailwind 4.3.2 compile, 118 static class combinations, default state): no class was removed; component styles moved into nested `daisyui.l1.l2.l3` layers, so Tailwind utilities now win. Known differences:
- Tooltip utilities take effect. `apps/web/src/modules/history/SummaryTab.tsx:84,639,1058`: text 14px to 11px, centre to left. `apps/web/src/modules/projects/ProcessesView.tsx:497` and `apps/web/src/modules/settings/AgentsView.tsx:739`: text 14px to 11px, plus padding and radius (left alignment is already forced there).
- Badge borders follow their utility colour: `apps/web/src/modules/task-kanban/TaskCard.tsx:145,154`.
- Select left padding 16px to 12px everywhere; font 11px to 12px at `apps/web/src/modules/task-kanban/TasksShell.tsx:123`; width 90px to 85.4px at `apps/web/src/modules/files/SearchDialog.tsx:288`.

Not measured: dynamic class names, hover and focus states, transitions, `astro build`. Full evidence: `docs/plans/2026-12-21-daisyui-5-8-3-upgrade-brainstorm.md`.

**Refine corrections (2026-12-21)**
- Two History tooltips change → three do; `SummaryTab.tsx:1058` has the same classes → added above.
- New class roots are `hover3d`, `hovergallery`, `textrotate` → those are file names; the classes are `hover-3d`, `hover-gallery`, `text-rotate` → Design corrected.
- An unregistered heavy test is silently skipped → `bun run test:heavy` fails and names the file (`scripts/commands/run-tests.ts:351-354`) → Design corrected.
- Dialog focus has no browser check → `apps/web/tests/modules/files-browser.heavy.test.ts:171` already asserts it → kept as a regression check; the new test adds scroll lock and Escape.
- The cascade note lives in two docs → `apps/web/src/components/ui/Tooltip.tsx:25-27` says the same thing → added to R5 and the Plan.
- Custom tooltip CSS was not considered → `apps/web/src/styles/global.css:315-320` styles daisyUI's `.tooltip` → a multi-line tooltip joins the browser test.
- The CSS banner shows the version → the 5.0.29 package's banner says 5.0.28 → read `daisyui/package.json` instead.

### Requirements

- [ ] R1. Pin `daisyui` at exactly 5.8.3 in `apps/web/package.json` and `bun.lock`; a frozen-lockfile install and the web build succeed.
- [ ] R2. Record accepted or corrected for each known difference, and correct any that clips or harms legibility in light or dark theme.
- [ ] R3. Opening file search focuses its input, locks page scroll, and Escape restores scroll.
- [ ] R4. The `no-daisyui-class-leak` rule reports the component classes new in 5.8.3 and stays clean on current source.
- [ ] R5. Docs and the `Tooltip` wrapper comment state that Tailwind utilities override daisyUI component styles without the important modifier.
- [ ] R6. A repeatable browser test on the built Board checks modal, tooltip, select and badge in both themes and writes screenshots plus a JSON result.

### Acceptance Criteria

- [ ] AC1 — The Board builds on exactly daisyUI 5.8.3 (req: R1)
- [ ] AC2 — Every known rendering difference is accepted or corrected (req: R2)
- [ ] AC3 — Dialog focus and scroll lock survive the upgrade (req: R3)
- [ ] AC4 — New daisyUI component classes cannot leak outside the wrappers (req: R4)
- [ ] AC5 — Docs describe the cascade that 5.8.3 ships (req: R5)
- [ ] AC6 — A repeatable browser run proves the upgraded Board (req: R6)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-22T06:32:54.009Z

- Should the `SearchDialog` focus retry go, now that 5.8.3 no longer starts the dialog hidden? **Closed:** no. Keep it; removing it is a separate cleanup with no user benefit here.
- Should the now unnecessary `!` modifiers on tooltips go? **Closed:** no. They still work; only the text that calls them required changes.

### Design

Bump in place and reconcile. Accept a difference when the code already asked for it; correct it in the wrapper under `components/ui/` when shared, at the call site when local.

Rejected:
- Bump only: ships unreviewed style shifts and leaves dialog focus unproven.
- Upgrading Tailwind too: 4.3.2 compiles 5.8.3, so do it only if the real build fails, and ask first.
- Removing no-op wrapper variants here: filed as A88.

Invariants:
- `@/ui` stays the only import seam and `components/ui/` the only place for component classes.
- No wrapper prop or published kit type changes.
- No new dependency; reuse `buildBoardToTemp`, `serveBoard` and `launchBrowser` from `apps/web/tests/test-helpers/`.

Class rule: add `aura`, `fab`, `hover-3d`, `hover-gallery`, `megamenu`, `otp` and `text-rotate` to the existing alternation; none is used in `apps/web/src` today. The rule sees only literal `className="…"` strings, and that limit stays. Edit `config/rules/ui/ui-import-boundary.yaml` only; `apps/cli/config/` is generated.

Focus: `SearchDialog.tsx:160-190` retries focus because 5.0.29 opens the modal from `visibility: hidden`. 5.8.3 starts from `opacity: 0` only, so focus should get easier (read from the CSS, not run). Change it only if the browser test fails.

Browser test shape (`serveBoard(distDir, { api })` stubs `/api/*`; see `apps/web/tests/conversation-context.heavy.test.ts:24-75`; skip with `test.skipIf(availableBrowserBinary() === undefined)`):

| Check | Route and target |
| --- | --- |
| Modal, select | `/board/files`: click `files-search-button`; `search-dialog`, `#search-query`, `#search-mode` |
| Tooltip | `/board/history`: `summary-overview-tooltip`, `:before` styles |
| Multi-line tooltip | `/board/settings`, Agents: executor tooltip keeps its line breaks and left alignment |
| Badge | `/board/tasks`: the badges at `TaskCard.tsx:145,154` |

Set the theme with `data-theme` on the root element. Read the version from `daisyui/package.json`, and check that the built CSS contains the nested `daisyui.l1.l2.l3` layer.

Integrated acceptance proof (AC1, AC2, AC3, AC6):
- Command: `bun test --config=bunfig.heavy.toml --timeout=20000 ./apps/web/tests/daisyui-upgrade.heavy.test.ts` from the repo root, and `bun run test:heavy` for the feature. Register the file under `heavy` in `config/test-lanes.json` (lane `concurrent`, shares `browser` and `board-build`, like `files-browser.heavy.test.ts`); otherwise `test:heavy` fails.
- Environment: temporary Board build, local server, headless Chromium. A machine without a browser is reported as not proven, never as passed.
- Evidence: `.spur/run/daisyui-5.8.3/result.json` plus light and dark screenshots.
- Expected: search input is the active element, root overflow is hidden while open and restored after Escape, and the tooltip, badge and select values match the recorded decisions.
- Run it on the integrated tree before the feature is certified.

Ordering: A88 task 1670 also edits `TaskCard.tsx` and `TasksShell.tsx`. Either order works, but never run both at once; re-check line numbers if 1670 landed first.

### Plan

1. List the ways the upgrade can fail, then write `apps/web/tests/daisyui-upgrade.heavy.test.ts` before any change, and register it in `config/test-lanes.json`. On 5.0.29 the layer, tooltip and badge checks must fail.
2. Change the pin, install, and confirm the lockfile changes only daisyUI.
3. Run the new browser test and `files-browser.heavy.test.ts`, view each affected call site in both themes, and record each decision in the task Solution.
4. Correct what fails at the wrapper or call site.
5. Extend the class rule. Prove it with `spur rule run --file config/rules/ui/ui-import-boundary.yaml --rule no-daisyui-class-leak --json`: a temporary module file using each new class must be reported; remove the file and confirm zero findings.
6. Update `docs/help/how_to_add_a_new_ui_module.md:97-101`, the `flex!` note at `docs/design/feature-tree-status-affordance.md:60`, and the comment at `apps/web/src/components/ui/Tooltip.tsx:25-27`.
7. Run the browser test twice, then `bun run spur-check` and `bun run build`. Report the built CSS size before and after.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A87

### History
