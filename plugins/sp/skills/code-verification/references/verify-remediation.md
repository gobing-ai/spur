---
name: verify-remediation
description: "Verify fix-policy execution, gate ownership, bounded recovery and evidence write-back"
see-also:
  - sp-code-verification
---

# Verify remediation

Execute from code-verification Step 10.

In a Spur checkout, serialize canonical test runs. If a gate reports `already running in this
workspace`, wait for the recorded owner to exit before retrying. Preserve its lock and results.
For `stale-tree`, inspect the changed paths, preserve concurrent work and rerun on a stable tree.
Check task preflight again before starting a second full gate. Reuse only current verified proof
when the caller permits reuse. A forced audit still needs fresh review.

Execute this step before emitting the final verdict. Start with the actual task and gate evidence,
including any known failing check on the current tree. An existing non-PASS result is work to
diagnose under a fix policy, even when every requirement/AC row already has implementation evidence.

- `none` — collect required gate evidence and report the result without source remediation.
- `blockers-first` — repair blocking requirement/AC, review, and required gate failures.
- `all` — repair every actionable in-scope finding, including UNMET/PARTIAL rows, review findings,
  and failed lint, typecheck, tests, coverage, rules, build or other required gates. Ordinary
  corrective work necessary to clear the project's declared gate is included. Act in this
  invocation rather than deferring an authorized repair to a proposed follow-up task.
- `--auto` skips objective confirmations. Preserve unrelated edits and honor genuine permission,
  scope, and irreversible-action boundaries.

**Gate ownership.** For standalone verification, read `spur task gate <wbs> status` and reuse a PASS
receipt only when it reports `reuse: true` for the current tree and no required check is known red.
Otherwise, repair known red findings first when requested, then run the declared project gate via
`spur task gate <wbs> run --cmd 'spur self exec check'` (use the source-local CLI and the applicable
project gate command where configured). Read its exit status, `.spur/run/<wbs>-test-gate.log` and
findings; a DEFERRED or light-only receipt is insufficient for a standalone full-gate claim.
In a host-controlled pipeline, consume its gate evidence and return targeted remediation evidence
to the owning gate/recheck hop; do not launch a duplicate full gate or overrule a pipeline stop.

**Diagnose, repair, recheck.** Apply the [fixall procedure](../../spur-dev/references/dev-operations.md#10-fixall)
and the [targeted-test-first loop](../../spur-dev/references/cross-cutting.md#targeted-test-first-verification-loop).
If the canonical test runner refuses admission because another run is active, wait for the named
process to finish before returning the repair receipt. The unchanged tree is eligible for one
contention recheck. Preserve the active run and avoid source edits made solely to invalidate receipts.
Read the complete failure log, exit code, coverage table/certification and all failing checks before
retrying, including the case where every test passes but coverage fails. Batch discovered fixes,
run their narrow checks, then run the required gate against the repaired tree. If it discovers a
different actionable failure, continue the same fix pass. Use bounded targeted retries and change
the hypothesis after repeated identical failures; stop only on a documented residual after the
bounded repair, a genuine blocker, or a required operator decision. Never force a PASS or weaken
checks. Reuse current green evidence and avoid repeated unchanged full-gate runs.

Re-evaluate Steps 4–9 on the resulting tree. The final verdict must account for required gate
failures as blocking checks even when R/AC rows are MET. A failed required gate or a non-PASS
authoritative artifact/transition guard prevents advancement. For standalone verification, write
the final artifact with the non-PASS aggregate and the blocking check when the gate remains red.
The Markdown row derivation may return PASS when all R/AC rows are MET; this alone cannot clear
an independent failed gate. Keep the R/AC statuses truthful and follow the [canonical aggregate
contract](verdict-schema.md#aggregation-rule).

**Follow-up task create — record-then-reuse discipline (0341 R4).** The CLI dedup guard is **on by
default** when `--feature <id>` is set: a second `spur task create` with an identical (case-insensitive)
title under the same feature within 300 seconds exits `3` with `duplicate-follow-up` and names the
existing WBS. This closes the dogfood double-create where an orphan skeleton + re-create produced
two task files seconds apart.

**On `duplicate-follow-up` (exit 3):** parse the existing WBS from the error and **reuse** it —
populate its sections with `spur task update <wbs> --section …`. Do not call `--allow-duplicate-name`
unless the operator explicitly authorizes a true second task.

**Per-run ledger (belt-and-suspenders).** Maintain `.spur/run/<wbs>-fix-created.json` (empty `[]` if
missing) as the fix pass's record of follow-ups minted. Before creating, check it for an identical
name under the same `feature_id`; if found, reuse that WBS. After a successful create (or the CLI
`duplicate-follow-up` reuse), append `{ wbs, name, feature_id, created_at }` to the ledger.

**Gitignored fix-pass writes (disclosure rule).** Artifacts written under `.spur/run/**` during a
fix pass are gitignored, so a `--fix all` pass can mutate deliverables invisibly to `git status` and
to drift guards. The Testing write-back MUST name the exact artifact path and line range the fix
pass touched (e.g. `.spur/run/0299-verdict.json:12-18 (re-evaluated R2 evidence after fix)`) so the
mutation is discoverable from the tracked task file alone, without diffing untracked directories.

## Policy routing under `verify-pipeline.yaml` (D67)

The standalone workflow owns the policy decision and the loop bounds; the review/repair work items
do not re-derive them.

| `fixPolicy` (`--fix`) | Routes to the repair hop | Leaves to final record |
| --- | --- | --- |
| `none` (default) | never — the red gate or non-PASS certification is recorded truthfully | every outcome |
| `blockers-first` | red gate, blocker rejection / FAIL certification, strict ship failure | PARTIAL (major finding only) |
| `all` | every actionable FAIL/PARTIAL outcome, non-PASS minor finding, and in-scope strict ship failure | none while progress remains |

Per-lane caps are `gateRepairCap`, `reviewRepairCap` and `featureRepairCap` (default 2 each,
incremented on an actual repair entry, never on a receipt replay). A tree + finding/evidence
fingerprint stops a repeated identical red gate or certification as no-progress instead of spending
another dispatch; cap exhaustion and no-progress leave the residual in the recorded verdict. A
canonical PASS with an unresolved minor finding under all retains the canonical verdict but
blocks lifecycle and reports PARTIAL certification. A certified PASS requires a full-tier PASS receipt for the current tree plus a PASS verdict — a
light/DEFERRED receipt is evidence only and cannot clear the standalone gate.
