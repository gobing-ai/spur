---
schema_version: 1
name: Remove no-op daisyUI variants from Board wrappers and the UI kit
status: todo
template: feature-impl
created_at: 2026-12-22T06:25:52.335Z
updated_at: "2026-12-22T06:32:56.751Z"
feature_id: A88
priority: P2
tags:
  - web
  - daisyui
  - ui-kit
estimate_hours: 2

---

## 1670. Remove no-op daisyUI variants from Board wrappers and the UI kit

### Background

Covers A88 R1 to R4 as one task: the wrappers, their call sites, the published Card type and the kit version are one reviewable change.

Checked on 2026-12-21: 27 names in the wrapper class maps under `apps/web/src/components/ui/` have no class in daisyUI 5.0.29 or 5.8.3.
- `Card`: `bordered primary secondary accent neutral imagefull compact normal`. `side` is real.
- `Join` and `Modal`: every colour, so the whole `variant` prop. No call site passes it.
- `Input`, `Select`, `Textarea`: `bordered`.

Call sites under `apps/web/src/modules/`:
- Card: `observability/TraceTab.tsx:848`, `projects/DatabaseView.tsx:843`, `task-kanban/TaskCard.tsx:77`.
- Input: `observability/ObservabilityFilters.tsx:236,324`, `task-kanban/NewTaskPanel.tsx:249`, `task-kanban/TasksShell.tsx:161`.
- Select: `features/FeatureDetail.tsx:869,889,939`, `task-kanban/NewTaskPanel.tsx:275`, `task-kanban/TaskDetail.tsx:560`.

`Card` is published through `@gobing-ai/spur/board/ui`; the other five wrappers are not. Whether a downstream module passes a removed Card name is unknown. Evidence: `docs/plans/2026-12-21-board-wrapper-noop-variants-brainstorm.md`.

**Refine corrections (2026-12-21)**
- The bump only needs a version note → `docs/design/board-module-ui-kit.md:137-138` defers a preflight-gate decision until a second kit major, which 2.0.0 is → decided in Q&A.
- One stale version text → two: line 81 (`1.0.0`) and line 151 (`1.1.0`) → R4 and Plan corrected. `docs/design/project-gateway.md:298` is history and stays.
- "No style change" was unproven → an existing local Board build (`dist/web`, 2026-12-21, daisyUI version not recorded in it) contains none of the 27 class names → strong evidence; Plan step 2 still repeats it on a fresh build.
- Types regenerate through the full bundle → `builder emit-board-types` alone is enough → Plan narrowed.
- The consumer type test can take a new case as is → it has one fixed source (`module-kit-consumer-types.test.tsx:20`) → its helper needs a source parameter.

### Requirements

- [ ] R1. Every class in the wrapper class maps under `apps/web/src/components/ui/` exists in the installed daisyUI stylesheet, and a test enforces it.
- [ ] R2. No call site passes a removed variant; typecheck and build pass and rendered styles do not change.
- [ ] R3. The published `Card` type accepts `side` and rejects the eight removed names.
- [ ] R4. The Board runtime manifest records kit version 2.0.0, and `docs/design/board-module-ui-kit.md` names the removed variants, states the current version and closes the preflight question.

### Acceptance Criteria

- [ ] AC1 — Every wrapper variant maps to a class daisyUI ships (req: R1)
- [ ] AC2 — Board screens look the same after the cleanup (req: R2)
- [ ] AC3 — The published kit offers only Card variants that work (req: R3)
- [ ] AC4 — The kit version signals the breaking Card change (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-22T06:32:55.876Z

- Should `serve` refuse modules built for an older kit major, now that a second major exists? **Closed:** no. This break affects types only, an unknown variant adds no class at runtime, and the host does not inspect downstream bundles. Reopen when a major breaks runtime behaviour.
- Is the breaking `Card` type change acceptable? **Closed for planning:** yes, as a major version. The operator was told on 2026-12-21 and can still limit the task to the internal wrappers before it runs.

### Design

Delete the names. Delete the `variant` prop and its class map from `Join` and `Modal`. Drop the prop at the twelve call sites.

Rejected:
- Deprecating the Card names: TypeScript cannot mark single members of a string union as deprecated, so editors would keep offering them.
- Mapping `bordered` to `card-border` or `compact` to `card-sm`: changes how cards look, which A88 excludes.

Breaking change: narrowing `CardProps.variant` breaks typecheck for a downstream module that passes a removed name. The kit contract (`docs/design/board-module-ui-kit.md:115`) calls for a major version, so `BOARD_UI_KIT_VERSION` goes from 1.1.0 to 2.0.0. At runtime an already built module renders as before, because an unknown name adds no class. Commit with a `BREAKING CHANGE:` footer.

Invariants:
- No replacement class is added at any call site.
- `apps/cli/board/kit/` is generated; never hand-edit it. Regenerate it before running the consumer type test, which resolves types through it.
- Test fixtures with `uiKitVersion: '1.0.0'` are sample input; leave them.
- `manifestVersion`, `catalogVersion` and `contributionApiVersion` stay 1.
- No new dependency.

Class check: `apps/web/tests/components/wrapper-classes.test.ts` reads the class maps from the wrapper sources and looks each class up in the installed `daisyui/daisyui.css`. It must fail if it finds no class map, so a renamed map cannot pass silently.

Ordering: A87 task 1669 also edits `TaskCard.tsx` and `TasksShell.tsx`. Either order works, but never run both at once; re-check line numbers if 1669 landed first.

Integrated acceptance proof (AC2, AC3, AC4):
- Command: `bun test --config=bunfig.heavy.toml --timeout=20000 ./apps/web/tests/modules/module-kit-template-browser.heavy.test.ts` from the repo root. It packs the CLI, builds the starter module against the installed kit and opens it in headless Chromium. A machine without a browser is reported as not proven, never as passed.
- Style comparison for AC2: search the built Board CSS for the 27 class names before the change. No match means that removing them cannot change a style.
- Evidence: `.spur/run/module-kit-proof/` screenshots and JSON report with `uiKitVersion` 2.0.0, plus the CSS search output in the task Solution.
- Run it on the integrated tree before the feature is certified.

### Plan

1. Write the checks first and see them fail: the class check (exactly the 27 names), and a case in `apps/web/tests/components/module-kit-consumer-types.test.tsx` (give `consumerDir()` a source parameter that defaults to `CONSUMER`) where `<Card variant="bordered">` must be a type error and `<Card variant="side">` must not.
2. Build the current Board (`bun run build`, output `dist/web`) and search its CSS for the 27 names, with `card-body` as a control that must match. Stop and report if any matches.
3. Remove the names from the six wrappers and fix their prop comments; the `Card` comment describes border and density, and only `side` remains.
4. Remove the prop at the twelve call sites; let typecheck confirm that none is left.
5. Set `BOARD_UI_KIT_VERSION` to 2.0.0. Regenerate the declarations from `apps/cli` with `bun run src/index.ts builder emit-board-types --source-root ../..` and confirm that only `Card.d.ts` changes under `apps/cli/board/kit/`.
6. Update `docs/design/board-module-ui-kit.md`: a 2.0.0 note that names the removed variants and says to delete the prop, the version texts at lines 81 and 151, and the preflight question at lines 137-138 (closed, see Q&A).
7. Run the browser proof, then `bun run spur-check` and `bun run build`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A88

### History
