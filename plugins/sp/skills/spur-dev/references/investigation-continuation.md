# Investigation continuation contract

This is the shared continuation envelope for long-running reverse-engineering, conflict-audit,
Wayfinder, and architecture investigations. It reuses the existing job handoff, session checkpoint,
and workflow-run artifacts; it is not a second lifecycle or status machine.

## Durable identity

When an investigation starts, freeze the normalized selector and admitted members once. Persist the
following additive payload as `investigation` in a `spur.handoff/v1` JSON twin when a typed twin is
available, and in the investigation section of the canonical session checkpoint/job handoff when
the work has no feature/task context. The payload shape is executable and owned by
`packages/app/src/workflow/investigation-resume.ts` (`spur.investigation-resume/v1`):

| Field | Required value | Resume meaning |
| --- | --- | --- |
| `id` / `kind` | Stable investigation identity and one of `reverse-engineering`, `conflict-audit`, `wayfinder`, `architecture` | Binds the handoff to the investigation owner. |
| `scope.selector` | Original command/selector, preserved for provenance | Display only; never re-run as a fresh selector. |
| `scope.items` / `scope.digest` | Non-empty normalized members plus `sha256:<64 hex>` digest | Frozen work set; a digest mismatch is scope drift. |
| `sourceRevision` | Immutable source revision captured in the execution worktree | Current `git rev-parse HEAD` must match before resume. |
| `evidence[]` | Artifact `path`, optional content `digest`, and `status: verified|unverified` | Missing or changed artifacts are stale; `unverified` never becomes verified by replay. |
| `openQuestions` | Questions still requiring evidence or operator input | Carry forward unchanged until resolved. |
| `nextActions` | Ordered, executable next actions | The first action is the resume point, not a new discovery pass. |

The session checkpoint keeps the existing canonical frontmatter and adds only these optional
investigation keys:

```yaml
investigation_id: "conflict-audit:docs"
scope_digest: "sha256:<64 hex>"
source_commit: "<full git revision>"
artifacts:
  - .spur/run/<run-id>-conflict-report.json
```

Its body and the Markdown job handoff may carry the same payload under an `## Investigation Resume`
heading as a bounded JSON block (parsed by `parseInvestigationResumeMarkdown`). The
workflow run row remains authoritative for engine state; the checkpoint is an advisory projection.

## Resume protocol

1. Read the existing handoff/checkpoint and run record in the recorded execution worktree. Do not
   select the newest checkpoint by timestamp or replay the original selector.
2. Validate `scope.digest`, `sourceRevision`, and every `evidence[].path` (and content digest when
   recorded) with `checkInvestigationResume`. Use `checkpointStaleness` for the corresponding
   checkpoint frontmatter. Report the first named mismatch as `scope-drift`,
   `source-revision-drift`/`commit-drift`, or `missing-artifact`/`artifact-drift`.
3. On stale identity, stop the affected continuation and retain the finding as stale. Do not
   silently scan a broadened scope, substitute a newer artifact, or claim the old evidence still
   proves the current source.
4. Keep evidence rows marked `unverified` in the resumed payload and list their recovery action in
   `nextActions`. A missing optional context note can trigger focused rediscovery; a missing or
   stale required evidence artifact cannot be promoted to completed work.
5. Continue only the first unfinished action in the frozen order. Update the same handoff/checkpoint
   identity and link any new run artifact; do not create a parallel investigation state machine.

## Surface obligations

| Surface | Start/resume obligation |
| --- | --- |
| `sp:conflict-finding` (`dev-find --lens conflict`) | Freeze the conflict seed set and authority inputs; reuse the prior inventory/coverage artifact before any new scan. |
| `sp:reverse-engineering` (`dev-reverse`) | Freeze target path, mode, focus, and output; reuse verified evidence and keep missing sections unverified. |
| `sp:wayfinder` (`dev-find --lens way`) | Treat the feature map and one-ticket frontier as the authoritative scope; persist open questions and the next ticket/action. |
| `sp:sys-architecture` (`dev-arch`) | Freeze the survey scope and candidate evidence; resume the report from the next candidate rather than rescanning all modules. |
| `sp:indexed-context` | Record the handoff/checkpoint path and identity in `memory.md`; `.spur/context` remains supporting context, never a replacement authority. |
| `dev-job-dump`, `dev-job-continue`, `dev-job-resume`, `dev-handover` | Preserve the payload in the Markdown snapshot and validated typed twin when available; unverified completion stays remaining work. |

## No-new-state-machine rule

Investigation identity is an additive evidence envelope only. Task/feature lifecycle, workflow run
state, Wayfinder frontier status, and checkpoint terminal-state rules remain owned by their existing
CLI/workflow contracts. A consumer that cannot validate this envelope must report the investigation
as unverified and fall back to the owning operation's explicit recovery path.
