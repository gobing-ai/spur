---
version: alpha
name: Spur UI Design
description: "Spur visual and interaction design: dark surfaces, a restrained lavender accent, shared tokens, components and accessibility."

colors:
  primary: "#5e6ad2"
  on-primary: "#ffffff"
  primary-hover: "#828fff"
  primary-focus: "#5e69d1"
  ink: "#f7f8f8"
  ink-muted: "#d0d6e0"
  ink-subtle: "#8a8f98"
  ink-tertiary: "#62666d"
  canvas: "#010102"
  surface-1: "#0f1011"
  surface-2: "#141516"
  surface-3: "#18191a"
  surface-4: "#191a1b"
  hairline: "#23252a"
  hairline-strong: "#34343a"
  hairline-tertiary: "#3e3e44"
  inverse-canvas: "#ffffff"
  inverse-surface-1: "#f5f6f6"
  inverse-surface-2: "#f6f7f7"
  inverse-ink: "#000000"
  brand-secure: "#7a7fad"
  semantic-success: "#27a644"
  semantic-overlay: "#000000"

typography:
  display-xl:
    fontFamily: Linear Display
    fontSize: 80px
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -3.0px
  display-lg:
    fontFamily: Linear Display
    fontSize: 56px
    fontWeight: 600
    lineHeight: 1.10
    letterSpacing: -1.8px
  display-md:
    fontFamily: Linear Display
    fontSize: 40px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -1.0px
  headline:
    fontFamily: Linear Display
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.20
    letterSpacing: -0.6px
  card-title:
    fontFamily: Linear Display
    fontSize: 22px
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: -0.4px
  subhead:
    fontFamily: Linear Display
    fontSize: 20px
    fontWeight: 400
    lineHeight: 1.40
    letterSpacing: -0.2px
  body-lg:
    fontFamily: Linear Text
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1.50
    letterSpacing: -0.1px
  body:
    fontFamily: Linear Text
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.50
    letterSpacing: -0.05px
  body-sm:
    fontFamily: Linear Text
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.50
    letterSpacing: 0
  caption:
    fontFamily: Linear Text
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.40
    letterSpacing: 0
  button:
    fontFamily: Linear Text
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.20
    letterSpacing: 0
  eyebrow:
    fontFamily: Linear Text
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.30
    letterSpacing: 0.4px
  mono:
    fontFamily: Linear Mono
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.50
    letterSpacing: 0

rounded:
  xs: 4px
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  xxl: 24px
  pill: 9999px
  full: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
  section: 96px

components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 14px
  button-primary-pressed:
    backgroundColor: "{colors.primary-focus}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 14px
  button-tertiary:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 14px
  button-inverse:
    backgroundColor: "{colors.inverse-canvas}"
    textColor: "{colors.inverse-ink}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 14px
  pricing-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: 24px
  pricing-card-featured:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: 24px
  feature-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: 24px
  product-screenshot-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: 24px
  testimonial-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.lg}"
    padding: 32px
  customer-logo-tile:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-subtle}"
    typography: "{typography.caption}"
    rounded: "{rounded.xs}"
    padding: 16px
  text-input:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 8px 12px
  text-input-focused:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 8px 12px
  pricing-tab-default:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-subtle}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    padding: 6px 14px
  pricing-tab-selected:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    padding: 6px 14px
  cta-banner:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    typography: "{typography.headline}"
    rounded: "{rounded.lg}"
    padding: 48px
  changelog-row:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xs}"
    padding: 24px 0
  status-badge:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: 2px 8px
  top-nav:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.xs}"
    height: 56px
  footer:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-subtle}"
    typography: "{typography.caption}"
    rounded: "{rounded.xs}"
    padding: 64px 32px
---

## Overview

Spur uses a near-black canvas, a four-step charcoal surface ladder, hairline borders and a
restrained lavender accent. The frontmatter is the token and component-value reference;
the sections below define usage and interaction. Non-UI contracts belong in
[04 Design](docs/04_DESIGN.md), document maintenance in the constitution.
The inherited marketing variants are a visual vocabulary, not a requirement to build marketing pages.

## Colors

> Source pages: linear.app (home), /intake, /pricing, /contact/sales, /build.

### Brand & Accent

Use primary for brand marks, primary actions, links and focus; primary-hover and primary-focus
provide interaction states. Reserve brand-secure for muted security branding.

### Surface

Canvas is the base; surface-1 through surface-4 express increasing lift. Hairline variants
separate nested regions. Inverse tokens are for isolated inverse controls, not an implied light theme.

### Text

Use ink for primary content, ink-muted for secondary information, ink-subtle for metadata,
and ink-tertiary for disabled content. Validate readable contrast in the actual component.

### Semantic

Use semantic-success for success state and semantic-overlay for scrims. Pair state colors with
text or icons; do not introduce competing decorative accents.

## Typography

### Font Family

- **Linear Display** — Linear's custom display sans; fallback `SF Pro Display, -apple-system, system-ui, Segoe UI, Roboto`. Carries display-xl through subhead.
- **Linear Text** — Linear's custom text sans (a slightly different cut tuned for body sizes); same fallback stack. Carries body sizes, button labels, captions.
- **Linear Mono** — Linear's custom mono; fallback `ui-monospace, SF Mono, Menlo`. Used for code snippets in product screenshots and for status / ID tokens.

The marketing surface treats Display and Text as one continuous voice; the family change is silent.

### Hierarchy

Use the typography frontmatter: display tokens for headings, body tokens for prose,
caption for metadata, eyebrow for taxonomy and mono for code or identifiers.

### Principles

- **Aggressive negative tracking on display** (-3.0px at 80px ≈ 4% of size).
- **Single voice from display to body.** Display-xl at 600 → body at 400 — same family, narrower weights.
- **Eyebrow uses positive tracking** (+0.4px) — contrast against the negative-tracked display marks the eyebrow as taxonomy.
- **Mono only in code contexts.** Linear Mono lives inside product screenshots — not on marketing chrome.

### Note on Font Substitutes

Use the declared system fallback stacks when the named fonts are unavailable.
A different font requires visual verification; the design does not require a new dependency.

## Iconography

### Vector Icon Precedence (ADR-133)

Board UI surfaces prioritize **Lucide Icons** (`lucide-react`) over Unicode emojis, HTML entities, and ad-hoc inline SVGs:

- **Library**: `lucide-react` is the canonical icon library for all Board UI surfaces.
- **Module Identity**: Module icons MUST be rendered via the shared `<ModuleIcon id={moduleId} size="sm"|"lg" />` component to ensure strict parity between sidebar navigation and module headers (ADR-081).
- **Styling**: Icons inherit color via `currentColor` or semantic utility classes (e.g. `text-spur-accent`). Multi-color or arbitrary decorative stroke colors are prohibited.
- **Stroke & Weight**: Standard 2px stroke weight (Lucide default) across all scales.
- **Accessibility**: Purely decorative or redundant icons must use `aria-hidden="true"`. Icon-only interactive affordances must provide accessible text via `<span className="sr-only">` or `aria-label` (ADR-034).

## Layout

### Spacing System

- **Base unit**: 4px.
- **Tokens (front matter)**: `{spacing.xxs}` 4px · `{spacing.xs}` 8px · `{spacing.sm}` 12px · `{spacing.md}` 16px · `{spacing.lg}` 24px · `{spacing.xl}` 32px · `{spacing.xxl}` 48px · `{spacing.section}` 96px.
- Card interior padding: `{spacing.lg}` 24px on feature/pricing cards; `{spacing.xl}` 32px on testimonial cards; `{spacing.xxl}` 48px on CTA banners.
- Pill button padding: 8px vertical · 14px horizontal — Linear's compact button spec.
- Form input padding: 8px vertical · 12px horizontal.

### Grid & Container

- Max content width sits around 1280px.
- Card grids are 3-up at desktop, 2-up at tablet, 1-up at mobile.
- Pricing tier grid is 3-up; comparison strip below shows checkmarks per tier.
- Product screenshot panels span full content width — they're the protagonist.

### Whitespace Philosophy

The dark canvas IS the whitespace. Sections separate by lift onto surface-1 panels, not by gaps in white. Within a panel, generous `{spacing.lg}` 24px gaps between content blocks; `{spacing.section}` 96px between sections.

## Elevation & Depth

| Level | Treatment | Use |
|---|---|---|
| 0 (flat) | No shadow, no border | Default for body type, hero text, footer |
| 1 (charcoal lift) | `{colors.surface-1}` background on canvas, 1px `{colors.hairline}` | Default cards, product panels |
| 2 (surface-2 lift) | `{colors.surface-2}` background, 1px `{colors.hairline-strong}` | Featured pricing card, hovered cards |
| 3 (surface-3 lift) | `{colors.surface-3}` background | Sub-nav, dropdown menus |
| 4 (focus ring) | 2px `{colors.primary-focus}` outline at 50% opacity | Focused input, focused button |

Linear's depth is carried by surface ladder + hairline borders. The brand resists drop shadows on dark almost entirely.

### Decorative Depth

- **Product UI screenshots** dominate as decorative depth.
- **No atmospheric gradients, no spotlight cards.**
- **Subtle white edge highlight** on the top edge of lifted panels — gives the dark surface a faint "pixel rendered" feel.

## Shapes

### Border Radius Scale

Use the rounded frontmatter: xs/sm for chips and tags, md for controls, lg for cards,
xl for screenshot panels, xxl for occasional banners, pill for toggles/status, full for avatars.

### Photography & Illustration Geometry

- Product UI screenshots dominate; they sit in `{rounded.xl}` 16px tiles with `{spacing.lg}` 24px outer padding.
- Customer logo tiles render at small sizes (~24px logo height) on `{colors.canvas}` with no border.
- Avatar circles in testimonial cards use `{rounded.full}` at 32–40px sizes.

## Components

### Buttons

Use the frontmatter variants: primary for the main action, secondary for supporting actions,
tertiary for plain text controls and inverse for isolated emphasis. Keep hover, pressed and
keyboard-focus states distinct; use md corners rather than pills.

### Pricing Tabs

The optional pricing variants are pill toggles; selection uses a surface lift.
They do not imply a pricing-page commitment.

### Cards & Containers

Use feature-card for general panels, product-screenshot-card for captures, testimonial-card
for quotes and customer-logo-tile for logos. Optional pricing-card/featured and cta-banner
variants use the same surface ladder. Values live in the component frontmatter.

### Inputs & Forms

Use text-input and text-input-focused values from the frontmatter. Focus retains the input
surface and adds the focus outline. Provide labels and accessible error messages.

### Status & Build Page

Use changelog-row for version/change lists and status-badge for concise state labels.
These are component variants, not required product pages.

### Navigation

Use the top-nav tokens for a compact navigation bar. Keep branding, navigation and actions
visually distinct; responsive collapse follows the rules below.

### Footer

Use footer tokens for a secondary link grid when a footer is needed.

## Product UI — System Events

The System Events surface is a dense diagnostic table, not a marketing screenshot. It still uses
the shared canvas/surface/hairline/type tokens above.

- Desktop defaults are Time, Severity, Event, Summary, Correlation, and
  Outcome. Agent, Producer, Action, and Actor are optional through the Columns disclosure; the
  ordered selection persists under `spur:observability:columns:v1`, invalid storage falls back to
  defaults, and at least one column stays visible. Producer shows only package / subsystem.
  Project name/root remain in expanded detail as forensic context.
- Time, Severity, Event, Summary, Correlation, Outcome, and Agent are sortable over the loaded page.
  Producer, Action, and Actor are visibility-only. Expanded detail spans the active desktop column
  count; compact rendering remains fixed at two columns.
- Missing or unusable projected fields render as `-`, not the word `unavailable`.
- Severity uses icon + text; color is supplemental and limited to semantic state.
- Event names use mono type. Summary is the primary prose cell and truncates to one line with the
  complete value in the semantic tooltip.
- Event-name tooltip uses `surface-3`, a strong hairline, mono value rows, a 400 px minimum when
  space permits, and a viewport-bounded maximum. Hover and keyboard focus open the same content;
  pinning makes it selectable for copy; Escape and outside activation close it. That interaction
  contract - not the panel's content - is owned by
  `apps/web/src/components/ui/PinnableTooltip.tsx`, which every in-place detail surface
  (`dialog` while pinned, `tooltip` while previewing, one pinned per document) consumes instead of
  re-implementing hover, pin, Escape and outside-click state.
- Data coverage uses one control on every Observability tab: `CoverageInfo`, a neutral ⓘ beside the
  title or at the start of the controls row, opening a `PinnableTooltip`. It turns `warning` with a
  visible "Partial data" label only when rows inside the selected range were removed. Never print
  retention notes inline.
- The tooltip title is `eventName · correlator`, using the best available
  entity/run/execution/action/job identity and falling back to the persisted history-row id.
  Copy/pin instructions live in a muted footer; hover and pinned modes use their own guidance.
- Agent remains a single truncated identity string; a missing executor is a blank
  cell (not `-`). It is optional after Outcome in the canonical customizable column order.
  Correlation, Action, and Agent truncate like Summary; complete values stay in the tooltip.
  Compact (≤639 px) stacks Summary, Correlation, Action, and Agent under the event name and still
  omits opaque ids from those stacked cells. Shapes: `docs/design/system-events-human-table.md`.
- Expanded detail owns raw redacted JSON and lower-value catalog metadata. The tooltip owns what
  happened, why it matters, and the next safe action.
- Below 640 px, collapse to Time + Event and stack summary, producer/correlation, outcome, and action
  under the event name and Agent. No horizontal information loss may require
  color interpretation.

## Product UI — Decisions

The Observability **Decisions** tab is a dense diagnostic table over `decision_logs`, built in the
same idiom as Jobs and System Events. It uses the shared tokens and `@/ui` primitives, and adds no
new component library.

- **Header strip.** Four KPI cards, reusing Summary's `KpiCard`: Invocations, Accepted rate,
  Fallback rate, and p95 duration. They are computed for the active filters and the shell time
  range. Decisions defaults to All retained invocations until the operator explicitly selects a
  time range. No separate top-of-page filter bar is rendered.
- **Breakdowns.** A 2×2 grid of outcome-ratio cards: **By Maker**, **By Decision**, **By Caller**,
  and **By Reason**. Each supports sorting by Volume or Problem % and one-click cross-filtering
  into the table.
- **Data table & inline filters.** The `Decision Invocations` card header holds the shared
  `CoverageInfo` icon, active-filter count with `Clear filters`, row count, and `Refresh`. The
  table keeps its header row always mounted with clickable column sorting (`aria-sort`) and a
  second header row containing inline column filters (`Decision`, `Outcome`, `Maker`, `Caller`,
  debounced `Run ID`, `Reason`).
- **Columns:** Decision (type tag + mono id), Outcome (semantic badge), Value (mono snippet),
  Maker, Caller (badge), Run ID (shortened mono + copy button, or `—`), Reason, Duration(ms)
  (right-aligned tabular-nums), and Started (local timestamp).
- **Order and paging.** Default sort is `Started` descending; sorting applies deterministically
  over the loaded rows with missing values last. Cursor paging uses `before` ("Load older").
- **Detail drawer.** Row activation (click or Enter) opens a right-docked drawer (`max-w-2xl`):
  - Header: decision type tag, mono decision id, outcome badge, and optional "View run events"
    action when `runId` is present.
  - Summary hero card: answer/value (with copy), confidence badge (`HIGH`/`MEDIUM`/`LOW` plus raw
    confidence and min threshold), Duration, Source, Reason, and optional Fallback row.
  - Execution & Attribution card: Invocation ID, Started At, Caller, Maker, Catalog layer,
    Catalog source, and Served model (only when reported).
  - Correlation card (only when populated): Run ID, Workflow, Node, WBS, and Evidence digest.
  - Description (immediately before Input): catalog description, falling back to inline question,
    plus a distinct Question block when both exist.
  - Input: redacted pretty-printed JSON with semantic syntax highlighting (`JsonCodeBlock`), input
    key badges, Copy action, metadata-mode copy, and truncation warning when cut.
  - Output (immediately after Input): structured JSON object rendered with the same semantic syntax
    highlighting and Copy action.
  - Phases timeline: horizontal duration bars scaled to total invocation duration with ms and %
    labels.
- **States and accessibility.** Empty, loading, and error states (with Retry) render inside the
  table body so inline filters remain accessible. Rows are focusable, Enter/Space opens the
  drawer, Escape closes it, and focus returns to the row.

## Product UI — Operational execution trends

Observabilities Summary shows MCP, A2A and Workflow volume over the same shell-owned time range.
Workflow owns a full-width lane; MCP and A2A share the lane below it at `xl` and stack when narrower.
Every volume card (Event, Decision, Workflow, MCP, A2A) has the same height in every state, with its
own loading, empty and error state. Bars are stacked by name: workflow, MCP tool, or A2A
`direction/operation`; beyond 12 names the rest fold into `Other`. The left axis counts, with
integer ticks at low volume; Decision, Workflow, MCP and A2A add a right axis with a success-rate
line, which skips buckets with nothing measured. The dedicated tabs show the same chart. Tabs follow
the Summary section order, then Jobs, Trace and Routing.

Timestamps in Observability read as local `YYYY-MM-DD HH:mm:ss`. Chart ticks shorten to `HH:mm`, or
`MM-DD HH:mm` once the window is longer than a day; the tooltip carries the full date.

**Trace operation tree (E722).** The exact-run lineage is a nested semantic list — workflow run →
stage step → member run — always expanded (no tree widget or ARIA tree role). Each status reads
icon plus text (`✓` done/exited/completed in `text-success`, `✗` failed/errored/interrupted in
`text-error`, `…` running/pending/paused in `text-warning`, else `•` muted) with no color-only
meaning. A step shows stage, operation and target, executor or member and duration, then a `<dl>`
with `Turn`, `Work (now)`, `Cause` and `Evidence`; missing values read "not recorded". IDs are
shortened while the copy button keeps the full value. At 639 px and below the indent shrinks and
values wrap; nothing is hidden.

MCP groups by tool identity; A2A groups by direction, operation and outcome; Workflow groups by
workflow name and current run outcome. Each detail view displays retention or coverage and
unmeasured durations explicitly. Workflow's recent runs lead with the workflow name and show the
related task or feature. An icon button beside the run identity opens the run in a right-docked
`DetailDrawer`, away from the fixed global agent prompt; the drawer links on to Trace. Jobs puts an
enabled switch on each configured schedule card ("always on" for built-ins) and lists External Jobs
as its own section. Histories Tool Using links to MCP operations
while preserving the imported-agent and operational count populations.

<a id="product-ui--downstream-board-modules-proposed"></a>

## Product UI — Board search

The sidebar Search button, the Files magnifier and ⌘K / Ctrl+K open one project search dialog.
Show the shortcut beside Search in the expanded sidebar and in the collapsed button’s tooltip.
Keep the underlying module mounted. Focus the query on open and restore focus to the trigger on
dismissal. Escape dismisses search alone. A file hit opens the Files preview. Task and feature
links open the corresponding detail view. Selecting a feature updates `/board/features/<id>`
so a reload restores the selection. Closing the detail returns to `/board/features`.

Leave keyboard events to editors, input controls, IME composition, active modals and framed
workspaces. Respect shortcuts already handled by the current module.

## Product UI — Module Shell (built-in and downstream modules)

One shell serves every multi-view Board module: the modules Spur ships (History, Observability,
Tasks, Features, Plans, Designs, Files) and project-owned native modules declared under
`bootstrap.modules` ([downstream Board modules](docs/design/downstream-board-modules.md)). These
rules bind both kinds alike — a contribution that follows them is visually indistinguishable from
a built-in module, and a built-in module that diverges from them is the drift to fix. ADR-081 owns
the convention; this section is its normative UI expression, and it reconciles the former
"Downstream Board Modules (proposed)" rules under *Downstream frame and panel rules*.

### Module header anatomy

The shell owns exactly one header row: `flex flex-wrap items-center justify-between gap-4
border-b border-base-content/10 pb-3`. It never grows a second toolbar row — the first pixel below
the header is content. Left to right:

1. **Identity block** — the module icon via `<ModuleIcon id={moduleId} size="lg" />` (ADR-133; never
   an emoji or ad-hoc SVG), the module title as the route's `h1` (`text-xl font-bold tracking-tight`),
   an optional subtitle (`text-xs text-base-content/60`), and an optional status chip
   (`role="status"`, `aria-live="polite"`, mono, hairline border, dot plus words — state is never
   carried by color alone).
2. **Inline filters** — the module's own controls in the middle of the same row: selects,
   checkboxes, one combined text input, and shell-owned time-range presets. Controls are compact
   (`size="sm"`), labelled or `aria-label`led, and this row is the only level-1 filtering surface:
   no separate filter card and no filter page.
3. **Primary action** — at most one compact primary button (for example `+ New Task`), before the
   tabs.
4. **Tab strip** — right-aligned `role="tablist"`, `bg-base-300 p-1 rounded-xl`, active tab
   `bg-primary text-primary-content`.

Where each value lives is the module's choice: URL state (`?tab=`, `?status=`), shell state, or
controlled props when the module is also embedded elsewhere (ADR-081 embed rule).

The Files module opens at the serving project's root and lists its immediate children under
**Project root**. Select a file in the tree to open its read-only source preview. At narrow widths
the tree stacks above the preview. The selected file stays marked in the tree and its
project-relative path labels the preview.

### Append-only tabs

A multi-view module declares its views as a `tabs.ts` contract — `{ id, label, component }` — never
an inline array in the shell. Entries are **append-only**: never reorder and never rename, because
strip order and persisted UI state key on `id`. Removing or renaming a tab is a change to saved
state and needs a migration, not an edit. A single-view module omits the tab strip until a second
view is added (keeping `tabs.ts` append-only when future views are planned, matching Features,
Plans, Designs, and Search).

Exception (A86, first-round feedback): the Settings strip now reads General · Config · Status · Decisions · Agents ·
Workflows and `general` opens the new General tab (the former config view moved to `config`); no
persisted state keys on Settings tab ids, so the URL is the only migration surface.

### Density and width

- Default module width is the centered `max-w-[1600px] mx-auto` rail with `px-4`; header and body
  share one horizontal padding so content aligns under the header.
- The **full-bleed exception** belongs to a density-first module whose primary canvas is a multi-lane
  board (ADR-081; Tasks is the instance): the header stays on the centered rail and only the body
  escapes it.
- Body rhythm is dense product spacing: `{spacing.md}` 16px gutters inside a module,
  `{spacing.xs}`–`{spacing.sm}` control gaps, `{spacing.lg}` 24px only between major regions. No hero
  blocks, no card-per-field layouts, no decorative whitespace.
- A module embedded inside another module exports a **headerless** content component; the shell is
  the route component, and header affordances belong to the route (ADR-081).

### Empty, loading and diagnostic states

Every view answers the same three questions in the same shape, in the content region, with the
header and tabs still rendered:

- **Empty** — one block naming what is absent and the next action that would produce rows (for
  example "No decisions recorded in this range" plus the command that records them). No
  illustration, no promotional copy, no placeholder rows.
- **Loading** — a skeleton or the `Loading` primitive in the content region, announced with
  `aria-busy`; never a blank canvas and never a spinner that replaces the header. A known-empty
  result renders empty, not loading.
- **Diagnostic** — an actionable failure inside the module region: what failed and a Retry or the
  next safe action. The module's own route fails; the Board, its sidebar and the other modules stay
  navigable (module error boundary, downstream §6.6).

Missing or unusable values render `-` (never "unavailable", never a silent blank), a truncated cell
keeps its complete value in the semantic tooltip, and status color is always paired with text or an
icon.

### Right panel and theme tokens

- A module shows a right panel only when it supplies a panel component; when it does, the panel
  follows built-in panel behavior, the resize handle and saved layout preferences. A module without
  a panel renders no empty panel and no resize handle.
- Light and dark themes resolve from the same semantic tokens (`bg-base-*`, `border-base-content/10`,
  `text-base-content/60`, `text-primary`, `text-error`, `text-spur-accent`, …). Module code carries no
  hex literals, no theme-conditional styles and no new palette literals: a value that is wrong in one
  theme is a token bug, not a module override. Supplementary color stays limited to semantic state.
- Styles stay scoped: a module may style its own content, never the shell, the frame or another
  module (downstream §6.3).

### Downstream frame and panel rules

These accompany the [contribution contract](docs/design/downstream-board-modules.md). Both
contribution types use the existing sidebar and project identity; one selected module occupies the
workspace at a time.

- Native contributions follow the shell, state and theme rules above and use scoped styles.
  External native modules show a right panel only when supplied; preserve built-in panel behavior and
  saved layout preferences.
- Iframe routes fill the available region beside the sidebar, without an empty right panel,
  right-panel resize handle, or global agent overlay. The child owns content scrolling. Keep
  a compact host action to open the configured resource externally; do not promise child readiness
  solely from a frame load event or attempt to style a cross-origin child's document.
- Preserve mobile navigation, an accessible frame title, visible keyboard focus, and normal focus
  traversal. Error routes use an actionable diagnostic and leave Board navigation available.
- Changing rendering types must not overwrite saved built-in sidebar/panel preferences. Frame
  unmounting can reset child state; keeping hidden frames or split views is outside this design.

## Do's and Don'ts

### Do

Use the canvas and surface ladder, restrained accents, readable typography and visible
keyboard focus. Product UI should prioritize diagnostic content.

### Don't

Do not use lavender as decorative panel fill, atmospheric gradients, competing bright accents,
pill-shaped primary CTAs or pure black in place of the canvas token.

## Responsive Behavior

### Breakpoints

| Name | Width | Key Changes |
|---|---|---|
| Desktop-XL | 1440px | Default desktop layout |
| Desktop | 1280px | Card grid 3-up maintained |
| Tablet | 1024px | Card grid 3-up → 2-up |
| Mobile-Lg | 768px | Pricing comparison becomes accordion; nav hamburger |
| Mobile | 480px | Single-column; display-xl scales 80px → ~36px |

### Touch Targets

- CTAs hold ≥40px tap height across viewports.
- Pricing tab pills hold ≥36px tap height; touch viewports grow to ≥44px.
- Form inputs hold ≥44px tap target on touch.

### Collapsing Strategy

- **Top nav**: links collapse to hamburger below 768px.
- **Card grids**: 3-up → 2-up at 1024px → 1-up below 768px.
- **Pricing comparison**: per-tier accordion below 768px.
- **Display type**: `{typography.display-xl}` 80px scales toward `{typography.display-md}` 40px on mobile.

### Image Behavior

- Product UI screenshots maintain aspect ratio and never crop.
- Customer logos in the marquee may collapse from 6-up to 3-up below 768px.

## Iteration Guide

Use an existing component/token before adding a variant. Verify affected viewports, keyboard
interaction, focus, contrast and reduced-motion behavior with the project’s available UI checks.
Update this file when the shared design contract changes; keep delivery receipts in task records.

## Known Gaps

The inherited token set does not fully specify form validation/error states or a complete
light theme. Resolve those contracts when implementing the affected UI; do not infer them from
inverse-control tokens. Use documented system font fallbacks when named fonts are unavailable.
