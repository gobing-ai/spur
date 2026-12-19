---
schema_version: 1
name: Settings tabs design-system pass and real-browser E2E
status: todo
template: feature-impl
created_at: 2026-12-19T01:04:14.097Z
updated_at: "2026-12-19T01:13:15.121Z"
feature_id: A86
priority: P2
tags:
  - board
  - settings

dependencies: ["1625", "1626", "1627"]
estimate_hours: 5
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

- [ ] R1. All new views (General, Status, Config effective table, Decisions) use DESIGN.md tokens, `@/ui` primitives and daisyUI classes; render in dark and light themes; empty/loading/error states per DESIGN.md.
- [ ] R2. The Settings tab strip supports ArrowLeft/ArrowRight/Home/End roving focus; JSON-inspect and Raw-YAML dialogs trap focus, close on Escape and return focus to the trigger.
- [ ] R3. `apps/web/tests/settings-tabs.heavy.test.ts`: temp project whose `.spur/config.yaml` contains `api_key: <fake>` and env `SPUR_FAKE_API_TOKEN=<fake>`; real server child (`createApp` with `cwd` + `webDistPath` from `buildBoardToTemp`, `apps/web/tests/test-helpers/board-build.ts:121`); `launchBrowser` (`apps/web/tests/test-helpers/cdp.ts:93`); visits all six tabs; toggles Status "Needs attention"; opens one JSON and one Raw YAML dialog.
- [ ] R4. Asserts zero console errors (`logEntries()`), no failed requests (`failedRequests()`), and the fake secret absent from `document.documentElement.outerHTML` and every captured `/api/` response body; writes `settings-<tab>.png` per tab and `settings-tabs.json` (tabs visited, requests, assertions) under `.spur/run/1628-build/`.
- Out of scope: visual-regression diffing.

### Acceptance Criteria

- [ ] AC1 — Settings tabs follow the Board design system in both themes (req: R1; R2)
- [ ] AC2 — A real browser proves the Settings tabs end to end (req: R3; R4)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A86

### History
