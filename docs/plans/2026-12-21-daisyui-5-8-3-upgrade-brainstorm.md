---
kind: plan
title: daisyUI 5.8.3 upgrade — brainstorm
status: proposed
created_at: 2026-12-21
updated_at: 2026-12-21
related:
  - docs/design/board-module-ui-kit.md
  - docs/design/feature-tree-status-affordance.md
tags: [plan, brainstorm, web, daisyui]
needs_design: false
run_id: 68d0e9c6-2262-4023-a6d6-365e2754e2e2
---

# daisyUI 5.8.3 upgrade — brainstorm

## Overview

Move `apps/web` from daisyUI 5.0.29 to 5.8.3 and adapt what depends on it. Evidence gathered
2026-12-21 from the two npm tarballs (https://registry.npmjs.org/daisyui), a scratch Tailwind 4.3.2
compile, and computed styles in HeadlessChrome 160 for 118 static class combinations:

- No class was removed. The light and dark theme files are identical.
- Component styles moved into nested `daisyui.l1.l2.l3` layers, so Tailwind utilities now win.
- Unminified CSS went from 243,059 to 275,469 characters.
- Not covered: dynamic class names, hover and focus states, transitions, pixel comparison,
  `astro build`. The upstream release notes were not read.

| Difference | Where |
|---|---|
| Tooltip utilities take effect: 14px to 11px text, centre to left | `history/SummaryTab.tsx:84,639,1058`, `projects/ProcessesView.tsx:497`; same classes at `settings/AgentsView.tsx:739` |
| Badge border follows its utility colour | `task-kanban/TaskCard.tsx:145,154` |
| Select left padding 16px to 12px | all 5 select combinations |
| Select font 11px to 12px (`text-xs` applies) | `task-kanban/TasksShell.tsx:123` |
| Select width 90px to 85.4px | `SearchDialog.tsx:288` |

## Approaches

| | A. Bump and reconcile (recommended) | B. Bump only | C. Bump and clean up variants |
|---|---|---|---|
| Scope | Pin, lockfile, measured differences, class rule, docs, browser proof | Pin and lockfile | A plus removing no-op wrapper variants |
| Pros | Every visible change is reviewed | Smallest diff | Removes daisyUI v4 leftovers |
| Cons | Needs a visual pass | Ships unreviewed shifts; dialog focus unproven | May change types published in the Board UI kit |

## Recommendation

Approach A. The variant cleanup predates this upgrade and may touch published types, so it becomes
its own feature.

## Design Summary

- Pin `daisyui` exactly at 5.8.3. Leave Tailwind at 4.3.2 unless the real build fails.
- Accept a difference when the code already asked for it (tooltip, badge, select font). Fix it at
  the wrapper or call site only when it hurts layout or legibility.
- Extend `no-daisyui-class-leak` with the component classes new in 5.8.3.
- Prove modal focus, tooltip, select and badge on the built Board through the existing CDP helper,
  in light and dark, and keep screenshots and a JSON result as the artifact.
- **needs_design: false** — no new module boundary, contract or public surface.

## Next Steps

feature-create → acceptance criteria → decompose.
