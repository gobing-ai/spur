---
schema_version: 1
name: Remove no-op daisyUI variants from Board wrappers and the UI kit
status: done
template: feature-impl
created_at: 2026-12-22T06:25:52.335Z
updated_at: "2026-12-22T08:34:12.941Z"
feature_id: A88
priority: P2
tags:
  - web
  - daisyui
  - ui-kit
estimate_hours: 2

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Every class in the wrapper class maps under `apps/web/src/components/ui/` exists in the installed daisyUI stylesheet, and a test enforces it.
- [x] R2. No call site passes a removed variant; typecheck and build pass and rendered styles do not change.
- [x] R3. The published `Card` type accepts `side` and rejects the eight removed names.
- [x] R4. The Board runtime manifest records kit version 2.0.0, and `docs/design/board-module-ui-kit.md` names the removed variants, states the current version and closes the preflight question.

### Acceptance Criteria

- [x] AC1 — Every wrapper variant maps to a class daisyUI ships (req: R1)
- [x] AC2 — Board screens look the same after the cleanup (req: R2)
- [x] AC3 — The published kit offers only Card variants that work (req: R3)
- [x] AC4 — The kit version signals the breaking Card change (req: R4)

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

1. [x] Wrote the checks first and saw them fail: `apps/web/tests/components/wrapper-classes.test.ts` reported the 27 missing names; the new `A88 R3` case in `module-kit-consumer-types.test.tsx` failed because `bordered` still typechecked.
2. [x] Built the current Board (`bun run build`, `dist/web`) and searched its CSS for the 27 names — no match; control `card-body` matched 2 selectors (`card-side` 5).
3. [x] Removed the names from the six wrappers and fixed their prop comments (`Card` now describes only `side`).
4. [x] Removed the prop at the twelve call sites; `bun run --filter @gobing-ai/spur-web typecheck` is clean.
5. [x] `BOARD_UI_KIT_VERSION` set to 2.0.0; `builder emit-board-types --source-root ../..` changed only `apps/cli/board/kit/ui/Card.d.ts`.
6. [x] Updated `docs/design/board-module-ui-kit.md`: the 2.0.0 note names the removed variants and says to delete the prop, both version texts say 2.0.0, and the preflight question is closed per the Q&A.
7. [x] Ran the browser proof (4 pass, `uiKitVersion` 2.0.0 in `.spur/run/module-kit-proof/report.json`), `bun run build` (exit 0) and `spur task gate 1670 light` (PASS). `bun run spur-check` is left to the pipeline gate state.

### Solution

Goal: remove every wrapper variant that names a class daisyUI does not ship (27 names), drop the dead `variant` prop from `Join` and `Modal`, and signal the breaking `Card` type as kit 2.0.0. Non-goals: mapping removed names to other classes, replacing them at call sites, changing runtime behaviour of already built modules, adding a dependency. Addresses R1–R4 / AC1–AC4.

Change map:

| Site | Change |
| --- | --- |
| `apps/web/tests/components/wrapper-classes.test.ts:37` | New check: reads every `*_CLASSES` map in `apps/web/src/components/ui/*.tsx` and requires each class in the installed `daisyui/daisyui.css`; fails when no map is found; reported the 27 missing names before the cleanup and none after |
| `apps/web/tests/components/module-kit-consumer-types.test.tsx:48` | `consumerDir(source = CONSUMER)` takes the source; `:105` adds the A88 R3 case: `<Card variant="side">` compiles, each of the eight removed names is a type error |
| `apps/web/src/components/ui/Card.tsx:3` | `VARIANT_CLASSES` keeps only `side`; the prop comment (`:12`) describes horizontal layout only |
| `apps/web/src/components/ui/Join.tsx:2` | `VARIANT_CLASSES` and the `variant` prop deleted; `ORIENTATION_CLASSES` (`:3`) and `JoinProps` (`:10`) stay |
| `apps/web/src/components/ui/Modal.tsx:2` | `VARIANT_CLASSES` and the `variant` prop deleted; `boxClasses` (`:25`) keeps caller `className` only |
| `apps/web/src/components/ui/Input.tsx:3` | `bordered` removed from `VARIANT_CLASSES`; comment now says colour variant |
| `apps/web/src/components/ui/Select.tsx:3` | `bordered` removed from `VARIANT_CLASSES`; comment now says colour variant |
| `apps/web/src/components/ui/Textarea.tsx:3` | `bordered` removed from `VARIANT_CLASSES`; comment now says colour variant |
| `apps/web/src/modules/observability/TraceTab.tsx:848`, `apps/web/src/modules/projects/DatabaseView.tsx:843`, `apps/web/src/modules/task-kanban/TaskCard.tsx:76` | `variant="compact"` / `variant="bordered"` dropped from `Card`; no replacement class |
| `apps/web/src/modules/observability/ObservabilityFilters.tsx:235,322`, `apps/web/src/modules/task-kanban/NewTaskPanel.tsx:248`, `apps/web/src/modules/task-kanban/TasksShell.tsx:160` | `variant="bordered"` dropped from `Input` |
| `apps/web/src/modules/features/FeatureDetail.tsx:868,887,936`, `apps/web/src/modules/task-kanban/NewTaskPanel.tsx:273`, `apps/web/src/modules/task-kanban/TaskDetail.tsx:559` | `variant="bordered"` dropped from `Select` |
| `apps/web/src/components/module-kit/exports.ts:35` | `BOARD_UI_KIT_VERSION` 1.1.0 → 2.0.0 (breaking `Card` prop contract) |
| `apps/cli/board/kit/ui/Card.d.ts:2-10` | Regenerated by `bun run src/index.ts builder emit-board-types --source-root ../..` from `apps/cli`; only this file changed under `apps/cli/board/kit/` |
| `docs/design/board-module-ui-kit.md:81,113,145,160` | `uiKitVersion` text says 2.0.0; a 2.0.0 note (`:113`) names the removed variants and says to delete the prop; the preflight question (`:145`) is closed per the Q&A (types-only break, reopen on a runtime change); §6 states the version is 2.0.0 |

Style proof (AC2): `dist/web/_astro/*.css` built from this tree contains none of the 27 class names
(`card-bordered`, `card-primary`, `card-secondary`, `card-accent`, `card-neutral`,
`card-image-full`, `card-compact`, `card-normal`, `input-bordered`, `select-bordered`,
`textarea-bordered`, the eight `join-item-*` colours, the eight `modal-*` colours); the control
`card-body` matched 2 selectors and `card-side` 5. Removing them cannot change a style.

Browser proof (AC2/AC3/AC4): `bun test --config=bunfig.heavy.toml --timeout=20000 ./apps/web/tests/modules/module-kit-template-browser.heavy.test.ts` — 4 pass; `.spur/run/module-kit-proof/report.json` records `uiKitVersion: 2.0.0` with light/dark built-in vs module screenshots.

Line note: 1669 landed first in this tree; the `TaskCard.tsx` and `TasksShell.tsx` call sites were
re-read and are at the line numbers above (1669 did not touch either file).

Verification: `bun run --filter @gobing-ai/spur-web typecheck` exit 0; `apps/web` tests
`wrapper-classes`, `module-kit-consumer-types`, `module-kit`, `module-kit/exports`,
`runtime-distribution` — 31 pass; `bun run build` exit 0; `spur task gate 1670 light` PASS.

probe: not-applicable (no public surface changed: the CLI/API verbs are untouched; the breaking change is the published board/ui type surface proven by the consumer type test)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun run typecheck (PASS), cd apps/cli && bun run typecheck (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
| R4 | MET | apps/web/src/components/module-kit/exports.ts:35, docs/design/board-module-ui-kit.md:113 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC3 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
| AC4 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/components/module-kit-consumer-types.test.tsx tests/components/module-kit/exports.test.ts tests/components/wrapper-classes.test.ts tests/daisyui-upgrade.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/tests/components/wrapper-classes.test.ts:37` | The class check reads `*_CLASSES` maps only, so a future class authored outside a map is invisible to it | Keep — the wrappers author classes in those maps, and the no-daisyui-class-leak rule covers literal classNames elsewhere |
| P4 | `apps/cli/board/kit/ui/Card.d.ts:9` | The regenerated mirror is the only changed file under `apps/cli/board/kit/`; it must be regenerated before the consumer type test in any later edit | Operational note — `cd apps/cli && bun run src/index.ts builder emit-board-types --source-root ../..` |
| P4 | `docs/design/board-module-ui-kit.md:113` | The 2.0.0 note sits between the components paragraph and the Manifest paragraph | Accepted — the section reads in contract order (exports, components, breaking change, manifest, failure, compatibility) |

No P1, P2 or P3 findings: all 27 non-existent class names are gone from the wrappers and the built CSS, the twelve call sites drop the prop with no replacement class, the published `Card` type narrows to `side`, and the kit version is 2.0.0 with the regenerated declaration mirror and the updated contract doc.

### References

- Feature: A88

### History

- 2026-12-22T08:32:38.696Z todo → wip (system)
- 2026-12-22T08:34:11.180Z wip → testing (system)
- 2026-12-22T08:34:12.934Z testing → done (system)

