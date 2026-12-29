---
description: Repair failing GitHub Actions runs with verified CI evidence.
requires: [cli:gh, cli:spur, local-fs]
role: coder
argument-hint: "[<context>] [--max-retry <n>] [--no-push]"
allowed-tools: ["Bash", "Read", "Write", "Grep", "Glob"]
---

# Dev Fixgha

Wraps the **sp:ci-repair** skill. Invoking this command authorizes scoped CI repairs, including necessary workflow edits and ordinary push/rerun in remote mode.

## Argument Flags

| Flag | Description | Default |
| --- | --- | --- |
| `<context>` | Free-text context and/or search filter: a workflow name or file, run ID/URL, PR number, branch, job/step name, or a hint about the failure. Narrows which runs are in scope and seeds the diagnosis. | latest failing run per workflow on the current branch |
| `--max-retry <n>` | Max fix → push → verify iterations before stopping with the remaining failures. | 3 |
| `--no-push` | Fix and commit locally with zero remote mutation, including transient reruns. | off |

For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).

## Usage

/sp:dev-fixgha [<context>] [--max-retry <n>] [--no-push]

## Implementation

- Run `fixgha-pipeline.yaml` with the host executor by default. Preserve the positional context, `--max-retry` (default 3), and `--no-push`. No additional public flags.
  - Pass JSON variables using a structured argv encoder: `context`, `maxRetry`, `noPush`, `executor:"host"`, `remoteAuthorized:"false"`, `workflowEditsAuthorized:"false"`, and the trusted configured `validationCommand` (project quality gate, or `spur self exec check`). Never interpolate context into a shell command.
  - Resolve permissions before starting the graph. Set each authorization to `"true"` only with
    explicit permission for that effect in the selected repository. Remote permission covers
    push/rerun and workflow permission covers edits under `.github/workflows/`. Treat them
    independently. `--no-push always wins` over remote permission. If remote permission is
    missing and local-only mode was not requested, pause before launch. Pass `noPush` as
    `"true"` for local-only runs and `"false"` otherwise.
  - `spur workflow run fixgha-pipeline.yaml --vars '<encoded JSON>' --json` → perform each returned work item using the [CI repair skill](../skills/ci-repair/SKILL.md) → write the declared output (e.g. `.spur/run/<runId>-fixgha-candidate.json`) and the host work-item receipt `.spur/run/<runId>/receipts/<state>.json` (`runId`, `state`, `executor: "host"`, `outcome`, `startedAt`, `finishedAt`, `files`) → `spur workflow continue <run-id> --answer-text <receipt-path> --json` (the receipt, not the candidate — the candidate path is refused as malformed). When a configured subprocess owns the execution, omit `executor`, use its configured agent and the same graph.
  - The graph performs `gh auth status`, freezes repo, ref, current SHA, expected workflows and selected failed run identities. Ambiguous context (including a job name shared by a failing push and pull_request run — pass the run ID instead), missing results, outdated or foreign identities block. The host runs the gate, records the exact verified commit, verifies ordinary push readback, and observes every expected workflow at the exact pushed SHA. It never blindly rebases or repeats an uncertain mutation.
  - `--no-push` suppresses push, rerun and post-push verification. Report `local-only` as such. Remote success requires all expected checks at the verified SHA. Distinguish `blocked`, `failed` and unknown effects. Read `.spur/run/<runId>-fixgha-{scope,summary}.json` and `-fixgha-report.md` for the run report; interruption retains the mutation intent and readback evidence.
- The skill owns semantic diagnosis and scratch proposals only. The graph owns bounded retries, validation, commit, push/rerun and final evidence. Preserve caller permissions and never weaken checks or expose secrets.
