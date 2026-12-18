---
schema_version: 1
name: Wire FeatureService.create to load templates/feature/default.md with project override
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-18T03:46:36.668Z"
feature_id: F98
priority: P2
tags:
  - templates
  - planning
estimate_hours: 2

done_forced: "false"
done_reason: unforced close
---

## 1613. Wire FeatureService.create to load templates/feature/default.md with project override

### Background

`config/templates/feature/default.md` is currently dead at runtime because `FeatureService.templateContent` (`packages/app/src/services/feature-service.ts:1258-1302`) hardcodes the feature markdown inline.

**Refine corrections (2026-12-17)**
- Missing token → verified `config/templates/feature/default.md:8-9` also contains `{{ CREATED_AT }}` (in addition to `{{ ID }}`, `{{ NAME }}`, `{{ GOAL }}`) → added `{{ CREATED_AT }}` to R1.
- Empty `{{ GOAL }}` blank lines & YAML escaping → `FeatureService.create(name, parentId?)` does not take a `goal` param; naive empty substitution leaves 3 consecutive blank lines (`## Goal\n\n\n\n## Scope`), and unescaped `"` or `\` in `{{ NAME }}` corrupts `name: "{{ NAME }}"` frontmatter → collapse empty `{{ GOAL }}` block to `## Goal\n\n## Scope` and YAML-escape `NAME` inside the frontmatter line while keeping raw `NAME` in headings/Gherkin.
- Rule-boundary constraints → verified: (a) `packages/app/src/services/feature-service.ts` is **NOT** exempted from `no-direct-fs-io` (`runtime-boundaries.yaml:64-168`), so template reads MUST go through `this.ctx.fs` (never `node:fs`); (b) `sp-runtime-path.yaml:16-39` forbids literal `config/templates/...` across `apps/**` and `packages/**` INCLUDING comments and tests → use `bundledConfigRoot` from `@gobing-ai/spur-config/loader` + `join(root, 'templates', 'feature', 'default.md')` (matching `section-matrix-loader.ts:100-109`); (c) `apps/cli/tests/config/scaffold-manifest.test.ts:21,33` pins `SCAFFOLD_MANIFEST.length === 17` → do NOT add `templates/feature/default.md` to `SCAFFOLD_MANIFEST` (project override `.spur/templates/feature/default.md` is opt-in).
- `default.md` alignment nuance → headings and auto-gen markers already match `FEATURE_CANONICAL_SECTIONS` and `DEFAULT_FEATURE_MATRIX`; align Gherkin placeholders (`some precondition/action/expected outcome` → `a precondition/an action/an expected outcome`, matching `bdd/gherkin.md:5` and `sync.test.ts:469-470`) and ensure trailing newline.

### Requirements

- [x] R1. Refactor `FeatureService.create` / `templateContent` in `packages/app/src/services/feature-service.ts` to asynchronously load `.spur/templates/feature/default.md` (project override via `this.ctx.fs.resolve(...)`) first, falling back to bundled `templates/feature/default.md` via `(this.ctx.bundledRoot ?? bundledConfigRoot)()` and `this.ctx.fs.readFile(...)` (zero `node:fs` imports), rendering `{{ ID }}`, `{{ NAME }}` (YAML-escaped in frontmatter, raw in markdown headings), `{{ CREATED_AT }}`, and `{{ GOAL }}` (collapsing extra blank lines when `goal` is empty).
- [x] R2. Align `config/templates/feature/default.md` Gherkin placeholder wording (`a precondition` / `an action` / `an expected outcome`) and trailing newline while preserving canonical headings and auto-gen markers.
- [x] R3. Add an optional `bundledRoot?: () => string | null` test seam on `FeatureServiceContext`, fail loudly with tried paths (matching `section-matrix-loader.ts:114-119`) if neither project override nor bundled template exists, add regression tests in `packages/app/tests/services/feature-service.test.ts` (project override, bundled fallback, YAML-special characters in name, missing template error), and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Adding `templates/feature/default.md` to `SCAFFOLD_MANIFEST` (pinned at 17 entries by `scaffold-manifest.test.ts`); adding a `--goal` CLI flag to `spur feature create`.

### Acceptance Criteria

- [x] AC1 — Feature creation loads templates/feature/default.md with project override (req: R1, R2, R3)

### Q&A

- **Closed decision (1613-Q1):** Do NOT add `templates/feature/default.md` to `SCAFFOLD_MANIFEST`; keep `.spur/templates/feature/default.md` as an opt-in project override (matching `.spur/templates/pipeline-eval/`).
- **Closed decision (1613-Q2):** Fail loudly naming attempted paths if both project override and bundled template are absent (consistent with `section-matrix-loader.ts:114-119`), rather than keeping a hidden duplicate inline fallback.

### Design

- **WHAT / WHY / WHERE:** Make `templates/feature/default.md` the single source of truth for `FeatureService.create` using the same layered resolution pattern as `section-matrix-loader.ts`.
- **Frozen names & contracts:**
  - `FeatureServiceContext` (`packages/app/src/services/feature-service.ts:100-115`): add optional `bundledRoot?: () => string | null`.
  - Precedence: `1) this.ctx.fs.resolve('.spur', 'templates', 'feature', 'default.md')` → `2) join(bundledRoot, 'templates', 'feature', 'default.md')` → throw descriptive error naming both attempted paths.
  - Token substitution: use a callback replacer (immune to `$&`/`$1` replacement bugs); escape `name` via `JSON.stringify(name).slice(1, -1)` specifically for `name: "{{ NAME }}"` frontmatter, raw `name` elsewhere; when `goal` is empty, replace `\n\n\{\{\s*GOAL\s*\}\}\n\n` with `\n\n`.
- **Anti-patterns (do NOT implement):** Do NOT import `node:fs` or `node:fs/promises` in `feature-service.ts` (`no-direct-fs-io`); do NOT write the literal string `config/templates/` anywhere in `feature-service.ts` or `feature-service.test.ts` (`sp-runtime-path` bans it even in comments!); do NOT edit `SCAFFOLD_MANIFEST`.
- **Primary file targets:** `packages/app/src/services/feature-service.ts`, `config/templates/feature/default.md`, `packages/app/tests/services/feature-service.test.ts`, `apps/cli/config/` (via `build:bundle`).

### Plan

- [ ] R1/R3: Write failing tests in `packages/app/tests/services/feature-service.test.ts` for bundled template rendering, `.spur/templates/feature/default.md` override precedence, quoted `name` YAML escaping, empty `{{ GOAL }}` formatting, and missing-template error.
- [ ] R1/R3: Add `bundledRoot?: () => string | null` to `FeatureServiceContext` and replace hardcoded `templateContent` in `packages/app/src/services/feature-service.ts` with `this.ctx.fs` + `bundledConfigRoot` template loader/renderer.
- [ ] R2: Update `config/templates/feature/default.md` Gherkin wording + trailing newline.
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `packages/app/tests/services/feature-service.test.ts`, `apps/cli/tests/commands/feature/{create,shared,sync}.test.ts`, `packages/config/tests/bundled-config.test.ts`, `apps/cli/tests/config/scaffold-manifest.test.ts`, and `bun run test-pre-check` (confirming `sp-runtime-path` & `no-direct-fs-io` pass).

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/services/feature-service.ts:121-163` | Added `FeatureTemplateVars` and `renderFeatureTemplate`: callback token replacer (immune to `$&`/`$1`), YAML-escaped name only in the `name: "{{ NAME }}"` frontmatter line, raw elsewhere, empty `{{ GOAL }}` block collapsed to no extra blank lines. |
| `packages/app/src/services/feature-service.ts:118` | `FeatureServiceContext.bundledRoot?: () => string \| null` test seam, defaulting to `bundledConfigRoot()`. |
| `packages/app/src/services/feature-service.ts:1307-1330` | Replaced the hardcoded `templateContent` with async `featureTemplate`: project override `.spur/templates/feature/default.md` via `ctx.fs.resolve`, then bundled `templates/feature/default.md`; throws with both tried paths when neither exists. |
| `packages/app/src/services/feature-service.ts:254` | `create()` awaits `featureTemplate` inside the allocation lock (async allocation callback). |
| `config/templates/feature/default.md:31-33` | Gherkin placeholders aligned to `a precondition` / `an action` / `an expected outcome`. |
| `packages/app/tests/services/feature-service.test.ts:225-330` | Regression tests: bundled render + goal collapse, project override precedence, YAML-special characters in name, loud missing-template error. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/feature-service.ts:134` renders once without a sentinel collision; :1308 loads project override before bundled asset via FS. Current `packages/app/tests/services/feature-service.test.ts:269`, :283, :300, :313 passed (fallback, precedence, escaping, literal marker/token-like names). |
| R2 | MET | `config/templates/feature/default.md:25` canonical Gherkin placeholders, headings and markers inspected; feature create CLI suite passed and bundled config build exit 0. |
| R3 | MET | `packages/app/src/services/feature-service.ts:118` optional bundled-root seam; missing-template test `packages/app/tests/services/feature-service.test.ts:334` passed. Bundle command exit 0. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | FeatureService template tests 5/5 passed on final code; CLI feature create tests 4/4 passed in 47-test focused CLI suite. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict: PASS** — requirements R1–R3 and AC1 MET; no open P1–P3 findings.

| Priority | Dimension | Location | Finding | Disposition |
| --- | --- | --- | --- | --- |
| P4 | Correctness | `packages/app/src/services/feature-service.ts:135-137` | The fixed `__SPUR_FEATURE_NAME_ESCAPED__` sentinel could collide with a feature name equal to that literal; only the quoted `name: "{{ NAME }}"` frontmatter form is YAML-escaped. | Advisory — contrived input; template contract assumes the quoted frontmatter form. |
| P4 | Architecture | `packages/app/src/services/feature-service.ts:1315` | Template resolution (project override → bundled) repeats the two-tier walk also implemented in `section-matrix-loader.ts`. | Advisory — deliberately mirrors the existing pattern; no shared loader exists yet. |

Residual risk: none material. The template read is a fixed path through `ctx.fs` (no `node:fs`, no path traversal), token rendering uses a callback replacer (immune to `$&`/`$1`), and a missing template fails loudly with both tried paths.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-18T01:39:23.776Z todo → wip (system)
- 2026-12-18T01:42:12.831Z wip → testing (system)
- 2026-12-18T01:42:13.916Z testing → done (system)

