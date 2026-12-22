---
kind: plan
title: Board wrapper no-op variants — brainstorm
status: proposed
created_at: 2026-12-21
updated_at: 2026-12-21
related:
  - docs/design/board-module-ui-kit.md
  - docs/plans/2026-12-21-daisyui-5-8-3-upgrade-brainstorm.md
tags: [plan, brainstorm, web, daisyui]
needs_design: false
run_id: 5efc2e9f-1cec-4c38-a0ff-d500b9103598
---

# Board wrapper no-op variants — brainstorm

## Overview

Every class in the wrapper class maps under `apps/web/src/components/ui/` was checked against the
`daisyui.css` of 5.0.29 (installed) and 5.8.3 (npm tarball). The same 27 names are missing from both:

| Wrapper | Missing | What remains |
|---|---|---|
| Card | `bordered primary secondary accent neutral imagefull compact normal` | `side` |
| Join | all 8 colours | `orientation` |
| Modal | all 8 colours | no `variant` prop |
| Input, Select, Textarea | `bordered` | the real variants |

Twelve call sites pass one of them. None passes a `variant` to Join or Modal.
`Card` is also published through `@gobing-ai/spur/board/ui`; the other five are not.

## Approaches

1. **Remove, with a major kit version for Card (chosen).** Complete, and it uses the path the kit
   contract already defines. A downstream module that passes a removed name fails typecheck; at
   runtime it renders exactly as before.
2. **Deprecate the Card names.** Nothing breaks, but TypeScript cannot mark single members of a string
   union as deprecated, so editors keep offering names that do nothing.
3. **Map old names to real classes** (`bordered` to `card-border`, `compact` to `card-sm`). This
   changes how existing cards look, which A88 excludes.

## Recommendation

Approach 1 as one task. Splitting out the Card change would need a temporary exception in the new
check. The Card change is a breaking type change, so the operator is told before the task runs.

## Design Summary

- Delete the names, and delete the `variant` prop from Join and Modal. Drop the prop at call sites.
- One test checks every wrapper class against the installed daisyUI stylesheet. It fails today on
  exactly these 27 names and catches the next upgrade that drops a class.
- `BOARD_UI_KIT_VERSION` 1.1.0 to 2.0.0, regenerated declarations, updated kit contract doc.

## Next Steps

Run after A87 task 1669, or before it, never at the same time: both edit `TaskCard.tsx` and
`TasksShell.tsx`.
