# Signal derivation — sync precondition, actionability gate, measured signals

Every signal derives from the corpus as it stands: existing `spur … --json` verbs, `git`, `rg`, and
authority docs. No frontmatter field, schema, or verb is added to support a signal. A signal that
cannot be derived is reported as **unavailable**, never fabricated.

## §0 — Sync-first precondition (step zero)

```bash
# Monorepo-safe spur resolution (0568 R6): SPUR_BIN env > monorepo-local CLI > PATH.
# Defined once here; §1+ reuse $SPUR_BIN — §0 runs first by construction.
SPUR_BIN="${SPUR_BIN:-$([ -f apps/cli/src/index.ts ] && echo 'bun apps/cli/src/index.ts' || echo spur)}"
$SPUR_BIN feature sync --all --dry-run --json
```

Feature `status` is manual bookkeeping and drifts (0493: 24 of 25 rankable features would change
status on sync). Rules:

- If the dry run proposes status changes for any candidate-set feature: the report leads with a
  **"sync first"** block listing the proposals, and all downstream ranking uses the **post-sync**
  status view (apply the proposals in memory; do not run the mutating sync).
- Urgency signals premised on raw `status` (sunk-work decay, WIP pressure, staleness) are computed
  only against the post-sync view — 0493 rejected all three as standalone signals; post-sync they
  survive only as tie-break texture (see ranking-rubric.md).
- The dry run is captured **exactly once per run**; the captured result is the sole source of the
  post-sync status view for protocol steps 1–4 (gating, roster completion, and signal derivation
  all read the same in-memory capture). This is a prompt-run capture, not a cache/state file: the
  run never issues a second `spur feature sync --all --dry-run --json` call, and no other verb
  reproduces it in this run.

## §1 — Actionability gate (runtime citation, never restated)

**The predicate is owned by [the sibling routing table](../../next-router/references/routing-table.md) row B3.**
Read that row at execution time; this file intentionally does not copy it. (If the row is ever
renamed, the fallback key is its content: "frontier = open ∧ unblocked".)

Inputs per candidate feature:

```bash
$SPUR_BIN task preflight <id> --next --json
```

The read-only planner resolves all configured task folders, including archived linked tasks, and
returns the ordered `frontier`, `gated` unmet-dependency evidence, primary row and `selectionDigest`.
Use that single frozen response as the B3 evidence. Exit 1 means the roster could not be resolved;
report unavailable data, not an empty roster. Exit 2 reports why no dispatch is available. A feature
with an empty frontier or only an external blocker (route A7) is gated, not ranked. Record the
planner reason and unmet task IDs; retrieve a blocked task's Notes/History only when its blocker
needs explanation. Apply the projected feature status from §0 to the returned frontier list.

## §2 — The four surviving signals

0493 measured eight candidate signals over this corpus; exactly four discriminate. Derivation
commands (per candidate feature `<id>`):

| Signal | Derivation | Notes |
| --- | --- | --- |
| **AC coverage** (readiness proxy) | `spur feature show <id> --json` → count `Scenario:` in the frozen response's `.content` (the JSON carries the full body as `.content`); `spur feature check <id> --json` for validity findings | 0 scenarios ⇒ "specify next", not "work next" (routes toward B4/B5 territory; see handoff-routing.md) |
| **Churn exposure** (urgency proxy — WSJF cost-of-delay, numerator only) | `git rev-list --count --since="<40 days ago>" HEAD -- <dirs the feature's scope touches>` | 40d window is 0493's measured default; tune on dogfood. Scope = the paths named in the feature's Goal/Scope |
| **Dogfood proximity** (compound leverage) | Feature scope and linked task evidence identifying a project-local dogfood, integration, real-user or end-to-end execution path | Report positive observed leverage; when the project has no relevant evidence, mark the signal unavailable without penalizing the feature. Reject a degenerate spread. |
| **Authority pull** (declared intent) | `rg -n '\b<id>\b' docs/02_ROADMAP.md docs/00_ADR.md` | Presence is positive evidence; absence is not negative |

**Freeze each candidate input once.** Per candidate `<id>`, capture at most one
`spur feature show <id> --json` and at most one `spur feature check <id> --json`; reuse those
captures wherever the four-signal pass needs feature metadata, body, or AC validity. Count
`Scenario:` in the frozen show response's `.content` — the body is carried as `.content`, so no
`.filePath` re-read is required (read the file only when the response does not carry the corpus text
needed). No signal re-invokes a frozen capture. Churn, dogfood, and authority pull continue using
their own prescribed `git`/`rg` derivations above — they do not derive from the feature show/check
captures.

**Degenerate-spread rule.** After deriving a signal across the candidate set, check its spread. One
dominant value (as `priority` was at 76% P2) ⇒ the signal does not discriminate on this frontier:
report it as **rejected with its measured spread** for this run, and proceed without it. A rejected
signal with its spread is a result, not an omission — it stops the next run re-testing it.

**Rejected signals (0493, do not revive without new corpus evidence):** unblocking fan-out (1 genuine
cross-root dependency edge in 495 tasks — graph too sparse), sunk-work decay / WIP pressure /
staleness as standalone urgency (all artifacts of status drift; post-sync texture only).

## §3 — What each signal reads (for the defect pass)

The proposal contract keys defects to the tree property a signal reads: AC coverage → feature body;
churn → git scope; dogfood → body text; authority → roadmap/ADR mentions; the gate → child-task set.
A malformation of one of those properties that moves a rank is a candidate defect (D1–D4,
proposal-contract.md). A malformation with no corrupting path to a surviving signal is noise — do
not emit it.
