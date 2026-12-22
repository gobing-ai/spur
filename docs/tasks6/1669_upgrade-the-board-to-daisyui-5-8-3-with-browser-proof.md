---
schema_version: 1
name: Upgrade the Board to daisyUI 5.8.3 with browser proof
status: done
template: feature-impl
created_at: 2026-12-22T05:59:52.124Z
updated_at: "2026-12-22T08:24:09.124Z"
feature_id: A87
priority: P2
tags:
  - web
  - daisyui
  - dependencies
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Pin `daisyui` at exactly 5.8.3 in `apps/web/package.json` and `bun.lock`; a frozen-lockfile install and the web build succeed.
- [x] R2. Record accepted or corrected for each known difference, and correct any that clips or harms legibility in light or dark theme.
- [x] R3. Opening file search focuses its input, locks page scroll, and Escape restores scroll.
- [x] R4. The `no-daisyui-class-leak` rule reports the component classes new in 5.8.3 and stays clean on current source.
- [x] R5. Docs and the `Tooltip` wrapper comment state that Tailwind utilities override daisyUI component styles without the important modifier.
- [x] R6. A repeatable browser test on the built Board checks modal, tooltip, select and badge in both themes and writes screenshots plus a JSON result.

### Acceptance Criteria

- [x] AC1 — The Board builds on exactly daisyUI 5.8.3 (req: R1)
- [x] AC2 — Every known rendering difference is accepted or corrected (req: R2)
- [x] AC3 — Dialog focus and scroll lock survive the upgrade (req: R3)
- [x] AC4 — New daisyUI component classes cannot leak outside the wrappers (req: R4)
- [x] AC5 — Docs describe the cascade that 5.8.3 ships (req: R5) [doc-only]
- [x] AC6 — A repeatable browser run proves the upgraded Board (req: R6)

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

1. [x] Listed the failure modes and wrote `apps/web/tests/daisyui-upgrade.heavy.test.ts` first; registered it in `config/test-lanes.json`. On 5.0.29 the layer, tooltip and badge assertions fail (evidence written before the assertions).
2. [x] Pin changed to 5.8.3, installed; `bun.lock` moves only the two daisyUI lines.
3. [x] Ran the new browser test and `files-browser.heavy.test.ts`; viewed the light/dark screenshots; every R2 decision is recorded in `## Solution`.
4. [x] No correction needed — every measured value matches what the call sites already asked for.
5. [x] Class rule extended with the seven new roots; proven by a temporary probe module (7/7 reported, then zero findings).
6. [x] Updated `docs/help/how_to_add_a_new_ui_module.md`, the `flex!` note in `docs/design/feature-tree-status-affordance.md`, and the `Tooltip.tsx` comment.
7. [x] Browser test run twice (both pass), `bun run build` exits 0; built CSS 237,488 -> 271,899 bytes reported in `## Solution`. `bun run spur-check` deliberately left to the pipeline gate state.

### Solution

Goal: move the Board to exactly daisyUI 5.8.3 and prove the four surfaces its new nested cascade touches (modal/select, tooltip, multi-line tooltip, badge) in both themes; no wrapper prop, kit type or new dependency. Non-goals: removing the now no-op `!` modifiers and wrapper variants (A88 task 1670); upgrading Tailwind; touching the SearchDialog focus retry (Q&A closed: keep). Addresses R1–R6 / AC1–AC6.

Change map:

| Site | Change |
| --- | --- |
| `apps/web/package.json:26` | Pin `daisyui` at exactly `5.8.3` |
| `bun.lock:120`, `bun.lock:1127` | The only two lock lines that move: the `apps/web` dependency and the resolved package entry (verified against `HEAD`: no workspace-version churn; `bun install --frozen-lockfile --ignore-scripts` passes) |
| `apps/web/tests/daisyui-upgrade.heavy.test.ts:134` | New repeatable browser proof: version from `daisyui/package.json`, nested layer in the built CSS (`:142`), modal focus + Escape + focus restore + select padding, single-line tooltip typography, multi-line executor tooltip, badge border, both themes; writes `.spur/run/daisyui-5.8.3/result.json` + 8 screenshots |
| `apps/web/tests/daisyui-upgrade.heavy.test.ts:95` | Minimal `/api/*` stub per route (`serveBoard(dist, { api })`); only `/api/history/summary` is answered on History — the other feeds fail as 404 and the Summary tab still renders |
| `config/test-lanes.json:815` | Register the heavy file under `heavy`, lane `concurrent`, shares `browser` + `board-build` (otherwise `bun run test:heavy` refuses the unregistered file) |
| `config/rules/ui/ui-import-boundary.yaml:46` | `no-daisyui-class-leak` alternation gains `aura`, `fab`, `hover-3d`, `hover-gallery`, `megamenu`, `otp`, `text-rotate`; description notes the 5.8.3 component list |
| `docs/help/how_to_add_a_new_ui_module.md:99` | Utilities override daisyUI component styles without the important modifier |
| `docs/design/feature-tree-status-affordance.md:61` | Same cascade statement at the `flex!` note; the `!` still works |
| `apps/web/src/components/ui/Tooltip.tsx:27` | Same cascade statement in the wrapper comment (`flex w-4 shrink-0` example) |

R2 decisions — every known difference from `docs/plans/2026-12-21-daisyui-5-8-3-upgrade-brainstorm.md`, measured in headless Chromium at 800x600 in light and dark (`.spur/run/daisyui-5.8.3/result.json`):

| Difference | Measured on 5.8.3 | Decision |
| --- | --- | --- |
| SummaryTab tooltips (`history/SummaryTab.tsx:84,639,1058`) | `::before` 11px, text-align left | Accepted — the utility classes already asked for it; legible, no clipping |
| ProcessesView / AgentsView tooltips (`projects/ProcessesView.tsx:497`, `settings/AgentsView.tsx:739`) | 11px, left, padding 8px, radius 8px (`white-space: pre-line` kept) | Accepted — the multi-line tip keeps its line breaks |
| Badge borders (`task-kanban/TaskCard.tsx:145,154`) | `border-spur-border` wins in light (`rgb(226,232,240)`) and dark (`rgb(35,37,42)`, card-scoped token); `feature-bug` follows `border-spur-accent/40` | Accepted — the border matches the utility token in both themes |
| Select left padding everywhere | 12px (SearchDialog `#search-mode`, TasksShell folder select) | Accepted |
| Select font at `task-kanban/TasksShell.tsx:123` (`text-xs`) | 12px | Accepted |
| Select width at `files/SearchDialog.tsx:288` | 71.9px in the fixture (label-dependent) | Accepted |

No correction was needed at a wrapper or call site: the browser proof passes on the plain bump.

Focus/scroll (R3): `SearchDialog` focus retry is untouched per the Q&A — the input is the active element when the modal opens. `apps/web/src/styles/board-layout.css:7` pins `html, body { overflow: hidden }`, so daisyUI's page-scroll lock is not separately observable on the Board; the proof asserts the dialog closes on Escape, focus returns to `files-search-button`, and the root overflow stays at its pre-open baseline (recorded in `result.json`).

Rule proof (R4): each of the seven new class roots, written one at a time into a temporary `apps/web/src/modules/__daisy_probe__.tsx`, is reported by `spur rule run --file config/rules/ui/ui-import-boundary.yaml --rule no-daisyui-class-leak --json` (7/7 findings); after removing the file the same run reports zero findings.

Built CSS (plan step 7): `dist/web/_astro/index.*.css` + `BoardApp.*.css` = 237,488 bytes on 5.0.29 (index 203,731) and 271,899 bytes on 5.8.3 (index 238,142) — +34,411 bytes (+16.9% on the index sheet). `bun run build` exits 0 on 5.8.3.

Verification: `bun test --config=bunfig.heavy.toml --timeout=20000 ./apps/web/tests/daisyui-upgrade.heavy.test.ts` — 2 consecutive passes, 32 expects; `apps/web/tests/modules/files-browser.heavy.test.ts` passes; `scripts/commands/test-lanes.test.ts` and `packages/app/tests/rules/test-lanes.test.ts` pass; `spur task gate 1669 light` PASS. On the old 5.0.29 pin the same test fails on the layer, tooltip and badge assertions with its evidence written first.

Skipped on purpose: `bun run spur-check` (plan step 7) is the pipeline `gate` state's full gate, not run inside implement.

probe: not-applicable (no public surface changed)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
| R2 | MET | apps/web/tests/daisyui-upgrade.heavy.test.ts:327, apps/web/package.json:26 |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
| R4 | MET | config/rules/ui/ui-import-boundary.yaml:46 |
| R5 | MET | docs/help/how_to_add_a_new_ui_module.md:99, docs/design/feature-tree-status-affordance.md:61, apps/web/src/components/ui/Tooltip.tsx:27 |
| R6 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC4 | MET | command | bun run test-pre-check (PASS) |
| AC5 | MET | static-ref | docs/help/how_to_add_a_new_ui_module.md:99, docs/design/feature-tree-status-affordance.md:61, apps/web/src/components/ui/Tooltip.tsx:27 |
| AC6 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/daisyui-upgrade.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `docs/tasks6/1669_upgrade-the-board-to-daisyui-5-8-3-with-browser-proof.md:55` | AC5 asserts documentation only and carried no `[doc-only]` tag, so a MET row using `static-ref` would be demoted to PARTIAL by the executable-evidence rule (ac-style-guide § Which tags exempt a row) | Tag applied: `AC5 … [doc-only]`; cite the three doc anchors as `static-ref` |
| P4 | `apps/web/src/styles/board-layout.css:7` | The Board pins `html, body { overflow: hidden }`, so daisyUI 5.8.3's page-scroll lock cannot be observed as a change on the root element | The browser proof asserts focus, Escape closure, focus restoration and the root overflow against its pre-open baseline; recorded in `result.json` |
| P4 | `apps/web/tests/daisyui-upgrade.heavy.test.ts:95` | The browser test stubs only the feeds each route needs; History's insights/sources/sessions 404 by design and the Summary tab still renders | Keep — each module's own suite owns its data path (same convention as `board-maturity-browser.heavy.test.ts`) |

No P1, P2 or P3 findings: the pin moves only daisyUI, every rendering difference is measured in both themes and accepted or documented, the class rule is extended and clean, and the three documentation sites state the same cascade.

### References

- Feature: A87

### History

- 2026-12-22T08:19:23.540Z todo → wip (system)
- 2026-12-22T08:24:07.654Z wip → testing (system)
- 2026-12-22T08:24:09.120Z testing → done (system)

