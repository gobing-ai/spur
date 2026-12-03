---
name: worktree-patterns
description: "Git worktree patterns — when to use worktrees, creation/cleanup, parallel-branch strategies, and disk-space awareness."
see_also:
  - branch-workflow
  - branch-lifecycle
---

# Isolation & Lane Patterns

Isolated working directories are owned by the Spur runtime (`WorktreeLaneService` and `/sp:dev-run --worktree` / `--schedule parallel`), not manual git commands in skill prose. Each isolated lane has its own checked-out branch — no stashing, no `git switch` churn.

## When to use isolation

| Scenario | Isolate? | Why |
|----------|-----------|-----|
| Two parallel features | ✅ Yes | Switch instantly between isolated directories |
| Hotfix while feature in progress | ✅ Yes | Fix on main tree, feature stays untouched |
| Review in progress | ✅ Yes | Keep review branch available while starting new work |
| Single-branch workflow | ❌ No | Overhead of managing extra directory isn't worth it |
| CI/CD | ❌ No | Ephemeral checkouts already handle isolation |
| Disk-constrained (<2GB free) | ❌ No | Each checkout costs ~500MB–2GB |

## Runtime owners

- Per-run / batch isolation: `/sp:dev-run --worktree` or `/sp:dev-run --all --schedule parallel`
- Lane lifecycle & integration: `packages/app/src/services/worktree-lane-service.ts` and `packages/app/src/services/fleet-integration-queue.ts`
- Disk-space awareness: check `df -h .` before starting large parallel runs (each checkout is ~500MB–2GB).

## `spur` on PATH is not this checkout

`spur` (`~/.bun/bin/spur`) resolves to a *published* bundle in `~/node_modules/`, not to the repo you are standing in and not to the isolated lane. `resolveSpurBin()` propagates whichever binary you entered through into `vars.spurBin`, which the `task-lifecycle.yaml` guards run as `$spurBin task check` — so one wrong entry point silently gate-checks against the published bundle.

Inside a worktree, and in the monorepo whenever CLI behavior is under test, invoke the tree's own source:

```bash
cd "<worktree>" && bun apps/cli/src/index.ts task check <wbs> --json
```

Confirm isolation by making a distinctive change in the worktree and checking that the command reflects it.
