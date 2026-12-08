---
name: improvement-review
description: >-
  Coordinate an evidence-backed improvement review with stable finding identities,
  explicit operator approvals, bounded direct fixes, and one task handoff.
requires: [cli:spur, local-fs]
license: Apache-2.0
version: 1.0.0
metadata:
  author: spur
  platforms: "claude-code,codex,openclaw,opencode,antigravity,pi"
  category: analysis-core
see_also:
  - sp:history-anatomy
  - sp:spur-doctor
  - sp:measured-improvement
  - sp:spur-composer
  - sp:spur-cli
---

# sp:improvement-review — evidence-backed improvement triage

Turn a validated report into an operator-reviewable set of stable actions. The skill is a
coordinator: it consumes a supplied report and optional typed proposal sidecar, preserves evidence
and decisions, and routes approved actions through their existing owner. During collection and
review it never interprets raw history or mutates a source; after explicit approval it delegates
an eligible direct edit through the owning lifecycle. It never starts RSI, activates a
measured-improvement campaign, or treats a model completion as approval.

## Inputs and identity

Require an explicit report path (or a workflow receipt naming one), its source producer and source
revision. For history, the producer is `sp:history-anatomy`; raw session/history files are outside
this skill. Read the report's stable finding key, evidence anchor and remediation fields. If a typed
sidecar exists, validate every item against `evolutionProposalInputSchema`; absent or malformed
sidecars are an ingestion gap, never an empty finding set. Reuse SIM/proposal-ingest results rather
than creating a second memory or proposal store.

Every action gets an identity tuple:

```text
(findingKey, actionKey, sourceRevision, evidenceRef, targetPath, targetHash)
```

`actionKey` is stable for the remediation, not its prose title. Persist this tuple in the review
receipt and use it to reconcile retries. A changed source revision or target hash makes a prior
approval stale; preserve the approval and require a new review.

## Triage and approval

Produce one table with finding, evidence, owner, impact, verification, reversibility, existing task
or proposal link, recommended route and current disposition. Allowed dispositions are
`proposed`, `approved`, `rejected`, `deferred`, `applied`, `tasked`, `linked`, `stale` and
`blocked`.

Approval is explicit per action. It must be an operator response bound to the full identity tuple;
workflow `profile=auto`, DecisionMaker approval, report publication, a prior task-pipeline approval,
or a successful child run cannot answer it. Rejected and deferred actions remain visible on retries.
Before applying or filing, re-read the source revision, target bytes and active task set. Any drift
becomes `stale` and performs no write.

## Routing after approval

Apply directly only when all of these are true:

- the operator approved this exact action;
- the target is a bounded low-impact edit (including pure documentation/skill Markdown or a simple
  code correction such as displayed-text/typo cleanup) with no consequential behavior, permission,
  workflow, policy, schema, security, runtime or API change;
- the owning authoring/capability lifecycle and focused checks are known; and
- the target hash still matches the approval.

File type does not decide risk. Agent instructions, workflow text, rules, contracts and
architecture docs are task-routed when they can change behavior or authority; complex code is also
task-routed. Use the owning
`sp:doc-evolve`, Superskill, or other native process for direct edits and record its evidence.

For approved work that needs implementation, investigation or coordination, first link an existing
active task when its finding key and target are covered. Otherwise create exactly one CLI-gated
`spur task create --template meta` task (add `--feature <feature>` when a feature owner exists)
containing the accepted action rows, stable finding keys, evidence, acceptance criteria and
verification plan. Do not create a blank task; if the accepted complex set is empty, write only a
no-action receipt.

An approval is addressable only through the persisted review receipt: callers must supply its
`reviewId` and the complete identity tuple (or its persisted fingerprint) together with the
`actionKey`. An `--approve <action-key>` value by itself never binds to the latest or an arbitrary
matching action.

Do not invoke `/sp:dev-improve`, `rsi-loop`, `improvement-campaign activate`, source adoption or
external publication automatically. Those are separate explicit operator decisions.

## Durable workflow handoff

The `improvement-review` workflow owns sequencing and run-scoped receipts:

```bash
spur workflow run improvement-review.yaml \
  --vars '{"reportPath":".spur/reports/<report>.md","source":"history-anatomy"}' --json
```

The workflow may pause for an approval work item. Continue the same run with the receipt or explicit
answer; never relaunch to bypass a pause. A completed report with no actionable findings still emits
a receipt. The daily schedule is a source adapter and must retain the literal `history import`
chain so the existing history-refresh exclusion remains effective.

## Verification

Before reporting completion, verify the report path and source revision, inspect the receipt, run the
owning checks for any direct edit, and run `spur task check` for any created task. Record malformed
sidecar gaps, stale targets, skipped actions and untested paths explicitly. Use JSON CLI output for
machine decisions; never raw-write task/feature corpus files.
