---
schema_version: 1
name: Require a writable native subagent for review stages that own verdict artifacts
status: todo
template: feature-impl
created_at: 2026-12-25T02:05:36.360Z
updated_at: "2026-12-25T02:09:32.749Z"
feature_id: H1

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 2
---

## 1719. Require a writable native subagent for review stages that own verdict artifacts

### Background

Task 0508 (feature E) and task 0687 generalized the inline native-subagent dispatch for interactive full-pipeline runs: an eligible `agent.run` stage — pure-slash input, non-interactive state, "a native subagent that shares the working tree and has read, write, shell, and Spur task/run-artifact access" (condition 4), and above the `estimate_hours` floor — dispatches once to that subagent. Contract: `plugins/sp/skills/sp-spur-dev/references/inline-pipeline-driver.md` §"Native-subagent dispatch (R2 eligibility)".

**Observed defect (2026-12-24 batch, task 1704 review stage, run `1fe3411b-c02c-4829-adb6-906a3b6bac06`).** On pi the built-in `reviewer` agent is read-only by construction: `~/.pi/agent/npm/node_modules/pi-subagents/agents/reviewer.md` declares `tools: read, grep, find, ls, watchdog_diff, contact_supervisor` (no bash/edit/write); the `worker` agent declares `read, grep, find, ls, bash, edit, write`. The pipeline's review stage prompt `/sp:dev-review --tasks 1704 --auto --focus all` requires the stage to write `.spur/run/<runId>-review-answer.txt` (expectFile), the typed `.spur/run/<runId>-review-cert.json`, the markdown cert, the task's `## Review` section (CLI-gated) and to run `spur task verdict --from-answer`. The read-only reviewer did 18 minutes of correct analysis and returned `Verdict: PARTIAL` with all tables, but could not persist anything; the host session re-typed every artifact (~15 min) before the pipeline could continue. The eligibility check verified that *a* native subagent exists, not that the dispatched agent's tool set satisfies the stage's write contract. Batch record: `.spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md` row 1704; artifacts `.spur/run/1fe3411b-c02c-4829-adb6-906a3b6bac06-review-{answer.txt,cert.json,cert.md}`.

**Out of scope for the fix:** changing the built-in read-only `reviewer` agent definition (read-only is its contract for advisory reviews across every project) and any change to the review-stage prompt/output contract.

### Requirements

- [ ] R1. Before dispatching any `agent.run` stage to a native subagent, the inline driver checks that the agent it would dispatch declares the capabilities the stage writes with: file write/edit and shell (Spur CLI) access — for stages whose YAML action declares writable outputs (`expectFiles`, `ownedSections`, verdict/cert paths, `requireDiff`). A read-only agent fails condition 4.
- [ ] R2. On that pre-dispatch failure the stage executes once in the host session (or on a declared writable agent such as `worker`) and the run log carries the fallback line with the missing capability, e.g. `stage review executed inline in session <id> (subagent agent lacks write/shell: reviewer)`.
- [ ] R3. The driver reference names how to read the capability per platform: pi (`<agent file>.md` frontmatter `tools:` line — reviewer lacks bash/edit/write; worker has them), Claude Code subagent `tools:` frontmatter, Codex/Gemini CLI equivalents. The rule is unconditional on the tool list, not the agent's name.
- [ ] R4. The dispatch payload and existing 0508 rules stay unchanged when the agent is writable (pure-slash stage, estimate floor, no post-dispatch host replay); no workflow YAML edit and no change to the review stage's output contract.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A read-only subagent is not dispatched for an artifact-writing review stage (req: R1; R2)
  Given a task-pipeline review stage whose expectFiles include the review answer and the typed cert
  And the platform subagent the driver would pick declares only read/grep/find/ls tools
  When the inline driver evaluates native-subagent eligibility before the stage
  Then eligibility fails and the stage executes once in the host session
  And the run log records the fallback and the missing capability

Scenario: AC2 — A writable subagent is still dispatched when eligible (req: R1; R4)
  Given the same review stage and a subagent declaring read plus write/edit and bash
  When the driver evaluates eligibility
  Then the stage dispatches once to that subagent under the unchanged 0508 rules

Scenario: AC3 — The capability rule is documented per platform (req: R3; R4)
  Given the inline driver reference after the change
  When the driver selects a subagent for a stage that writes artifacts
  Then the reference states where each platform declares agent tools and that a read-only agent is rejected without dispatching
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen approach.** Extend condition 4 of the native-subagent eligibility in `plugins/sp/skills/sp-spur-dev/references/inline-pipeline-driver.md` from "the platform exposes a native subagent" to "the agent that would actually be dispatched declares write + shell capability", evaluated per dispatch by reading that agent's declared tool list (pi: the subagent agent file `tools:` line; Claude Code: the subagent definition; Codex/Gemini: their documented tool declaration). When the stage writes (`expectFiles`, `ownedSections`, `requireDiff`, verdict paths) and the chosen agent lacks `edit`/`write`/`bash` (or the platform's equivalents), eligibility fails and the stage runs inline in the host session, logging `(subagent agent lacks write/shell: <name>)`. Reason: the host session always has write tools, so the fallback is safe and total, and the read-only reviewer stays intact for advisory review uses.

**Rejected alternatives.**
- Add write/bash to the built-in `reviewer` agent: breaks its read-only acceptance role (`acceptanceRole: read-only` in the pi agent definition) for every other use; rejected.
- Drop native-subagent dispatch for review stages entirely: loses the 0508 speed benefit where writable agents exist (e.g. `worker`); rejected.
- Let the read-only reviewer return artifacts through the host (the 2026-12-24 workaround): 15 min hand-retype per review and error-prone; rejected.

**Targets (verified at implementation).**
- `plugins/sp/skills/sp-spur-dev/references/inline-pipeline-driver.md`: §"Native-subagent dispatch (R2 eligibility)" bullet 4 and the dispatch/fallback log lines (the `stage <id> executed inline in session <session-id>` fallback line format).
- pi agent files to cite as evidence: `~/.pi/agent/npm/node_modules/pi-subagents/agents/reviewer.md` (`tools:` line) and `agents/worker.md` (`tools: read, grep, find, ls, bash, edit, write, contact_supervisor`).
- Optional machine check: the plugins/sp test suite already pins the driver-reference bootstrap budget and dispatch-contract text; extend an existing contract test (no new framework) to assert the capability clause exists.

**Invariants.** The pure-slash condition, the `estimate_hours` dispatch floor, the 0508 post-dispatch no-replay rule, and the review stage's expectFiles stay unchanged.

### Plan

- [ ] 1. Read `inline-pipeline-driver.md` (§Native-subagent dispatch, the fallback/log lines) and confirm the pi agent tool declarations for `reviewer` vs `worker`; record the 1704 evidence path.
- [ ] 2. Edit condition 4 and the pre-dispatch check wording (capability lookup per platform, writable requirement for stages with writable outputs) and the fallback log line naming the missing capability.
- [ ] 3. Extend the existing plugins/sp contract test (bootstrap/dispatch text) with an assertion for the capability clause; run `bun test plugins/sp/tests` and then the repo gate once.
- [ ] 4. Fill `## Solution` with the changed-file map (file:line) and record the 1704 hand-retype evidence in Testing.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H1

### History

- 2026-12-25T02:09:32.749Z backlog → todo (system)

