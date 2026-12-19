---
schema_version: 1
name: Settings tabs design-system pass and real-browser E2E
status: done
template: feature-impl
created_at: 2026-12-19T01:04:14.097Z
updated_at: "2026-12-19T03:19:40.694Z"
feature_id: A86
priority: P2
tags:
  - board
  - settings

dependencies: ["1625", "1626", "1627"]
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1628. Settings tabs design-system pass and real-browser E2E

### Background

Implements: R15 — Settings tabs follow the Board design system in both themes; R16 — A real browser proves the Settings tabs end to end.

Design: `docs/design/board-settings-tabview.md`. Visual reference: `docs/prototypes/settings-refactor/index.html` (Workflows tab keeps the production view).

Runs last; depends on 1625, 1626, 1627.

**Refine corrections (2026-12-18)**
- E2E on `buildBoardToTemp` + `serveBoard` → `serveBoard` answers `/api/*` from a stub (`apps/web/tests/test-helpers/board-server.ts:52`), so it cannot prove server-side redaction → the E2E runs the real server via `createApp` with `cwd` + `webDistPath` in a child process, the pattern in `apps/web/tests/modules/files-browser.heavy.test.ts:30`.
- Artifact location → existing heavy tests write PNG + JSON under `.spur/run/<wbs>-build/` (`apps/web/tests/conversation-context.heavy.test.ts:144`) → use `.spur/run/1628-build/`.

### Requirements

- [x] R1. All new views (General, Status, Config effective table, Decisions) use DESIGN.md tokens, `@/ui` primitives and daisyUI classes; render in dark and light themes; empty/loading/error states per DESIGN.md.
- [x] R2. The Settings tab strip supports ArrowLeft/ArrowRight/Home/End roving focus; JSON-inspect and Raw-YAML dialogs trap focus, close on Escape and return focus to the trigger.
- [x] R3. `apps/web/tests/settings-tabs.heavy.test.ts`: temp project whose `.spur/config.yaml` contains `api_key: <fake>` and env `SPUR_FAKE_API_TOKEN=<fake>`; real server child (`createApp` with `cwd` + `webDistPath` from `buildBoardToTemp`, `apps/web/tests/test-helpers/board-build.ts:121`); `launchBrowser` (`apps/web/tests/test-helpers/cdp.ts:93`); visits all six tabs; toggles Status "Needs attention"; opens one JSON and one Raw YAML dialog.
- [x] R4. Asserts zero console errors (`logEntries()`), no failed requests (`failedRequests()`), and the fake secret absent from `document.documentElement.outerHTML` and every captured `/api/` response body; writes `settings-<tab>.png` per tab and `settings-tabs.json` (tabs visited, requests, assertions) under `.spur/run/1628-build/`.
- Out of scope: visual-regression diffing.

### Acceptance Criteria

- [x] AC1 — Settings tabs follow the Board design system in both themes (req: R1; R2)
- [x] AC2 — A real browser proves the Settings tabs end to end (req: R3; R4)

Test layer: both via `apps/web/tests/settings-tabs.heavy.test.ts` against the real server.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T01:12:57.421Z

- **Closed (operator, 2026-12-18):** Workflows tab keeps the production Mermaid + highlighted-YAML view; Agents unchanged.
- **Closed (operator, design-approval):** `general` id now opens the new General tab; old config view moves to `config`; DESIGN.md append-only exception recorded.
- **Closed (operator, idea-eval):** no new public `status` verbs (follow-up feature O owns them); health-module handler migration is follow-up feature R.

### Design

**WHERE**: `apps/web/tests/settings-tabs.heavy.test.ts`; theme/keyboard fixes in the four views and `apps/web/src/modules/settings/SettingsShell.tsx`.

**Response capture**: CDP `Network.responseReceived` → `Network.getResponseBody` for `/api/` URLs through the session's `send`.

**Theme**: toggle through `apps/web/src/lib/theme.ts`; screenshot General in both themes.

**Anti-patterns**: no stubbed `/api/*` for settings routes; no per-view snapshot tests; no sleeps (use `waitFor` expressions).

### Plan

1. Write the E2E so it fails (secret present / tabs missing) before 1625–1627 land.
2. Theme, keyboard and state fixes across views.
3. `(cd apps/web && bun test tests/settings-tabs.heavy.test.ts)`, then `bun run test:heavy`; record `.spur/run/1628-build/` in Testing evidence.

### Solution

| Change site | What/why |
| --- | --- |
| `apps/web/src/modules/settings/SettingsDialog.tsx:19` | Modal dialog over `@/ui` Modal: focus trap, Escape close, focus return to trigger |
| `apps/web/src/modules/settings/StatusView.tsx:84` | Status cards use `@/ui` Badge/Button/Card/Loading; JSON inspect opens SettingsDialog |
| `apps/web/src/modules/settings/DecisionsView.tsx:282` | Decisions view uses `@/ui` primitives; Raw YAML opens SettingsDialog with YamlViewer |
| `apps/web/src/modules/settings/GeneralView.tsx:3` | General view uses `@/ui` Badge/Button/Checkbox/Input; labelled show-unset checkbox |
| `apps/web/src/modules/settings/ConfigView.tsx:3` | Config view uses `@/ui` Badge/Button |
| `apps/web/src/components/module-kit/ModuleTabs.tsx:49` | Tab strip roving focus adds Home/End to ArrowLeft/ArrowRight |
| `apps/web/tests/settings-tabs.heavy.test.ts:20` | Real-browser E2E over real server: all six tabs, theme toggle, Status filter, JSON + Raw YAML dialogs, redaction, artifacts |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R2 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R3 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| R4 | MET | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/settings/status-view.test.tsx tests/modules/settings/tabs.test.ts tests/modules/settings/useSettingsTab.test.ts tests/settings-tabs.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `apps/web/src/modules/settings/SettingsDialog.tsx:59` | `style={{ visibility: 'visible' }}` compensates for the compiled daisyUI modal visibility rule under the test build | Keep: minimal override on the sanctioned Modal primitive |
| P4 | `apps/web/tests/settings-tabs.heavy.test.ts:219` | Raw YAML toggle scrolls into view before the real click because the detail pane scrolls independently | Acceptable E2E interaction detail |

No P1–P3 findings. Verdict PASS; typed cert `.spur/run/386fdc05-d85d-4c44-9a3b-8b487958be75-review-cert.json`.

### References

- Feature: A86

### History

- 2026-12-19T03:19:18.539Z todo → wip (system)
- 2026-12-19T03:19:39.610Z wip → testing (system)
- 2026-12-19T03:19:40.690Z testing → done (system)

