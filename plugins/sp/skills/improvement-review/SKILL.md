---
name: improvement-review
description: >-
  Coordinate evidence-backed improvement review: freeze exact edit plans and native
  checks, collect explicit operator decisions, and route accepted work once.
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

Consume a validated report and optional typed proposal sidecar, retain evidence and decisions,
and coordinate approved work. Collection never interprets raw history or changes source files.
The history producer remains sp:history-anatomy. Missing, absent or malformed proposal data is an
ingestion gap requiring visible reconciliation; it never proves that the report has no findings.
Reuse the existing proposal ledger/SIM, workflow transport and CLI-gated task writer.

## Dispatch

A new review requires report-path and source; translate optional sidecar and feature arguments into
`spur workflow run improvement-review.yaml --vars <JSON> --json`. This workflow enforces executor=host.
For a supplied audit with typed proposals, start it with:

```bash
spur workflow run improvement-review.yaml --vars '{"reportPath":".spur/reports/audit.md","source":"spur-doctor","sidecarPath":".spur/run/proposals.json"}' --json
```

An existing run-id is inspected and continued, never replaced. Internal `--stage triage|plan|approval`
uses the supplied `--receipt` and `--run-id` to perform only the corresponding
[host work item](references/stages.md).

Public decisions require all of `--run-id`, `--review` and `--decisions`. Inspect that exact run,
verify its paused approval work item belongs to the review, validate the operator-selected decision
JSON, and continue through the existing host receipt transport. Reject unsupported shorthand,
missing identities and ambiguous runs; never choose the newest matching action.
The public review value is the persisted reviewId; internal receipt paths use a separate argument.

## Daily default

With no arguments, review today's report from the `daily-improvement-review` scheduler job.

1. Find the review that today's job dispatched:
   `spur workflow trace --workflow improvement-review --status paused --since <today> --json`,
   keeping runs whose source is history-anatomy. Exactly one run: continue it. Several: list them
   and stop; never choose the newest. None, for example because the job failed before dispatch:
   start the review the job would have started,
   `spur workflow run improvement-review.yaml --vars '{"date":"yesterday"}' --json`, only if that
   report exists; otherwise stop and report the missing report.
2. Perform the triage and plan work items as usual. Route simple code corrections and pure
   documentation edits direct; route everything else to task under the Routing rules below.
3. The operator's bare invocation is a standing decision for this one review: approve every sealed
   direct action and every task-route action, without asking per action. Still show each sealed
   action, fingerprint and diff before writing the approval receipt. The standing decision covers
   only this run; a scheduled job, profile, stage prompt or earlier review never supplies it.
4. Let the native step apply and check the direct edits. A failed check or drift keeps its claim for
   reconciliation; do not retry the write.
5. After the handoff creates the meta task, split it when it bundles independent changes: one child
   per change that is verified on its own, via
   `spur task create --parent <meta-wbs> [--feature <id>] --json`. One cohesive change stays a single
   task. Report the applied edits, check outcomes and task WBS ids; run tasks with `/sp:dev-run`.

## Evidence and identity

Every action retains `(findingKey, actionKey, sourceRevision, evidenceRef, targetPath, targetHash)`.
The action key distinguishes remediation hypotheses. A sealed direct plan additionally binds exact
replacement content, its digest, owner kind/path and native check argv into the approval fingerprint.
An action key by itself never binds approval. A changed source revision or target hash makes a prior
approval stale. Persisted JSON is strictly validated, including its shape, state and derived hashes;
corrupt state needs explicit reconciliation.

## Triage and approval

Show finding, evidence, owner, proposed exact change, impact, verification, reversibility, existing
active task and disposition. Approval is explicit per action and follows plan sealing, except under
the Daily default's standing decision. Present the
sealed content or diff and fingerprint before asking; wait for the operator's actual response.
Workflow profile=auto, DecisionMaker, a previous task approval, report publication or model completion
cannot answer. Rejected, deferred, stale and completed outcomes remain visible on retries.

## Routing

A direct plan requires a bounded low-impact edit, including a simple
code correction or ordinary documentation/skill Markdown edit, plus an exact owner and check argv.
File type does not decide risk; human review must still judge semantic impact. Permissions, policy,
workflow, security, schema, runtime or public API changes remain task-routed; complex code is also
task-routed. Native protected-target checks conservatively route harness/corpus/configuration owners
through tasks. Never claim that a machine proves every code change harmless.

Use the owning documentation or Superskill authoring procedure while preparing proposed content.
Owners are documentation, project-checks, superskill-skill or superskill-command. Skill/command
Markdown requires its actual capability owner; freeform lifecycle strings are invalid. After approval,
the native service writes only the exact approved content and executes the owner validator and
approved check argv through ProcessExecutor. It records actual exit codes and bounded redacted
outputs. A host-authored pass file or arbitrary afterHash cannot certify a change.

The service checks source/target freshness immediately before effects and exact content again after
native checks. These are cooperative checks, not atomic CAS against unrelated external editors.
Observed drift, failed checks or uncertain effects retain application ownership for reconciliation.
Never relaunch to replay an uncertain write or expand the approved edit.

For accepted remaining work, link an existing active task when it owns the finding and target.
Otherwise create exactly one CLI-gated meta task, with stable keys, evidence and verification scope.
Do not create a blank task: an empty accepted complex set writes a no-action receipt. No per-finding
task is needed for a successfully verified approved direct edit.

Do not activate RSI, measured-improvement campaigns, source adoption or external publication as a
side effect. Those require separate explicit operator decisions.

## Completion

Inspect native receipts and actual check outcomes. The existing workflow handles one-task routing
and finalization. Interrupted ownership has no TTL takeover; reconcile native run state, source
bytes, task markers and output records before recovery. Report untested paths and missing tools.
The daily scheduler preserves the literal history import/report chain and asynchronously dispatches
the review; successful dispatch proves neither operator approval nor application.
