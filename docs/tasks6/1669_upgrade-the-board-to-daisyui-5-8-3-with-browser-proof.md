---
schema_version: 1
name: Upgrade the Board to daisyUI 5.8.3 with browser proof
status: todo
template: feature-impl
created_at: 2026-12-22T05:59:52.124Z
updated_at: "2026-12-22T06:00:27.381Z"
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
- Tooltip utilities take effect. `apps/web/src/modules/history/SummaryTab.tsx:84,639`: text 14px to 11px, centre to left. `apps/web/src/modules/projects/ProcessesView.tsx:497` and `apps/web/src/modules/settings/AgentsView.tsx:739`: text 14px to 11px, plus padding and radius (left alignment is already forced there).
- Badge borders follow their utility colour: `apps/web/src/modules/task-kanban/TaskCard.tsx:145,154`.
- Select left padding 16px to 12px everywhere; font 11px to 12px at `apps/web/src/modules/task-kanban/TasksShell.tsx:123`; width 90px to 85.4px at `apps/web/src/modules/files/SearchDialog.tsx:288`.

Not measured: dynamic class names, hover and focus states, transitions, `astro build`. Full evidence: `docs/plans/2026-12-21-daisyui-5-8-3-upgrade-brainstorm.md`.

### Requirements

- [ ] R1. Pin `daisyui` at exactly 5.8.3 in `apps/web/package.json` and `bun.lock`; a frozen-lockfile install and the web build succeed.
- [ ] R2. Record accepted or corrected for each known difference, and correct any that clips or harms legibility in light or dark theme.
- [ ] R3. Opening file search focuses its input, locks page scroll, and Escape restores scroll.
- [ ] R4. The `no-daisyui-class-leak` rule reports the component classes new in 5.8.3 and stays clean on current source.
- [ ] R5. Docs state that Tailwind utilities override daisyUI component styles without the important modifier.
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

Class rule: add the root classes of aura, fab, hover3d, hovergallery, megamenu, otp and textrotate, using the class names in the installed package. Edit `config/rules/ui/ui-import-boundary.yaml` only; `apps/cli/config/` is generated.

Focus: `SearchDialog.tsx:160-190` retries focus across the modal visibility transition, which changed upstream. Change it only if the browser test shows a failure.

Integrated acceptance proof (AC1, AC2, AC3, AC6):
- Command: `bun test --config=bunfig.heavy.toml --timeout=20000 ./apps/web/tests/daisyui-upgrade.heavy.test.ts` from the repo root, and `bun run test:heavy` for the feature. Register the file in the heavy-lane manifest `config/test-lanes.json`, or the lane silently skips it.
- Environment: temporary Board build, local server, headless Chromium. A machine without a browser is reported as not proven, never as passed.
- Evidence: `.spur/run/daisyui-5.8.3/result.json` plus light and dark screenshots.
- Expected: search input is the active element, root overflow is hidden while open and restored after Escape, and the tooltip, badge and select values match the recorded decisions.
- Run it on the integrated tree before the feature is certified.

### Plan

1. List the ways the upgrade can fail, then write `apps/web/tests/daisyui-upgrade.heavy.test.ts` before any change. On 5.0.29 the layer, tooltip and badge checks must fail.
2. Change the pin, install, and confirm the lockfile changes only daisyUI.
3. Run the browser test, view each affected call site in both themes, and record each decision in the task Solution.
4. Correct what fails at the wrapper or call site.
5. Extend the class rule. Prove it with a temporary module file that must be reported, then remove the file and confirm the source is clean.
6. Update `docs/help/how_to_add_a_new_ui_module.md` and the `flex!` note in `docs/design/feature-tree-status-affordance.md`.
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
