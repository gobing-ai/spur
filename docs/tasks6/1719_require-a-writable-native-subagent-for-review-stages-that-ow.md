---
schema_version: 1
name: Require a writable native subagent for review stages that own verdict artifacts
status: todo
template: feature-impl
created_at: 2026-12-25T02:05:36.360Z
updated_at: "2026-12-25T03:57:57.645Z"
feature_id: H1

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 2
---

## 1719. Require a writable native subagent for review stages that own verdict artifacts

### Background

Task 0508, generalized to explicit inline by 0687, lets the host driver dispatch an eligible `agent.run` stage once to a native subagent. Eligibility already asks for a "native subagent with shared-worktree read/write/shell capability" (`plugins/sp/skills/spur-dev/references/cross-cutting.md`, "Interactive task pipelines invert control", ~:155). It does not say that the capability must be checked on **the agent actually picked**, how to check it, or what to log when it fails. A shorter copy of the rule is in `plugins/sp/skills/parallel-execution/references/dispatch-surface.md` (~:108).

**Observed (2026-12-24, task 1704 review stage, run 1fe3411b).** On pi the built-in reviewer agent declares `tools: read, grep, find, ls, watchdog_diff, contact_supervisor` and `acceptanceRole: read-only`: no shell, no write. The review stage has to write its answer file and typed cert and run the Spur CLI. The session record for the batch says the reviewer returned a complete verdict but could persist nothing, and that the host re-typed the artifacts. The batch-report row for 1704 says "worker subagent", so which agent was dispatched is **not settled by the report**; the tool declaration itself was confirmed in the installed pi-subagents package.

**Capability facts (checked 2026-12-24).**
- pi: worker declares bash, edit and write; reviewer declares none of them.
- Spur's own agents (super-coder, super-planner, super-reviewer, expert-spur) declare `tools: [Read, Grep, Glob, Bash, Skill]`: a shell but no Write or Edit. A shell is enough to write run artifacts and run the CLI, so a rule that required Write or Edit would wrongly reject them.
- Claude Code: an agent definition without a `tools:` line inherits every tool.

**Out of scope.** The built-in reviewer definition (read-only is its contract elsewhere) and the review stage's prompt and output contract.

### Requirements

- [ ] R1. Before dispatching an `agent.run` stage to a native subagent, the driver checks the declared tools of the specific agent it is about to dispatch. The agent is capable when it has a **shell tool**. Write and Edit tools are not required, because a shell can write files and run the Spur CLI.
- [ ] R2. No shell tool, or a tool set the driver cannot determine, is a pre-dispatch eligibility failure: nothing is dispatched and the stage runs once in the host session. The driver may instead pick another available agent that passes R1.
- [ ] R3. On that failure the run log line is `stage <id> executed inline in session <session-id> (subagent <name> not eligible: <no shell tool|tools unknown>)`. The two existing log lines are otherwise unchanged.
- [ ] R4. The reference states how to read the capability: pi — the agent file's `tools:` line; Claude Code — the agent definition's `tools:` line, where a missing line means all tools; any other host — unknown unless the host exposes the agent's tool list, therefore inline. The rule never depends on the agent's name.
- [ ] R5. All other eligibility rules stay: pure-slash input, non-interactive state, the `estimate_hours` floor, the triage-diffstat exception, one dispatch, no host replay after dispatch. No workflow YAML or engine change.

### Acceptance Criteria

```gherkin
Scenario: AC1 — An agent without a shell is not dispatched (req: R1; R2; R3)
  Given the dispatch eligibility text in the cross-cutting reference after the change
  When the agent the driver would pick declares no shell tool
  Then the text makes the stage ineligible before dispatch and runs it once in the host session
  And it gives the exact log line naming the agent and "no shell tool"

Scenario: AC2 — A shell-capable agent stays eligible (req: R1; R5)
  Given an agent that declares a shell but no Write or Edit tool, such as sp:super-reviewer
  When the same text is applied
  Then the agent is eligible and the other 0508 rules are unchanged

Scenario: AC3 — Every host has a defined answer (req: R2; R4)
  Given pi, Claude Code and any other host
  When the driver looks up the agent's tools
  Then the text says where to read them on pi and Claude Code
  And it treats an unknown tool set as ineligible, so the stage runs inline

Scenario: AC4 — The contract is pinned by a test (req: R1; R3; R4)
  Given the dispatch contract test in the plugin suite
  When the shell rule, the unknown-tools rule or the log line is removed from the reference
  Then the test fails
  And every agent shipped in the plugin satisfies the shell rule
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Approach.** Make the existing capability clause checkable. The driver is the host model reading `plugins/sp/skills/spur-dev/references/cross-cutting.md`, so the text is the behaviour and a text test pins it.

**Edits.**

| File | Edit |
| --- | --- |
| `plugins/sp/skills/spur-dev/references/cross-cutting.md` | In "Interactive task pipelines invert control" (~:145-172): replace "native subagent with shared-worktree read/write/shell capability" with "a native subagent that shares the worktree and whose own declared tools include a shell". Directly after the paragraph add a short **Dispatch capability check** block: the rule (R1), the per-host lookup (R4), the unknown case (R2) and the log line (R3). |
| `plugins/sp/skills/parallel-execution/references/dispatch-surface.md` | ~:108: keep the summary and link to that block instead of restating the capability. |
| `plugins/sp/tests/dispatch-handoff-contract.test.ts` | New cases: the reference contains the shell rule, the unknown-tools rule and the log line; every agent file shipped in the plugin's agents folder either has no `tools:` line or lists `Bash`. |

**Why a shell and not write+edit.** Every artifact these stages own is written through the shell or the CLI, and Spur's own agents declare Bash without Write or Edit. Requiring both would remove the subagent path for the agents the pipeline is built around.

**Constraints.**
- cross-cutting.md is part of the bootstrap budget test. On 2026-12-24 the measured sizes were well below the caps, so a block of about 12 lines fits; confirm by running the test.
- cross-cutting.md has an unrelated uncommitted edit (~:612, "hang is not load"). It must be committed or parked before this task starts.

**Rejected.** Giving the built-in reviewer a shell (breaks its read-only role); banning subagents for review stages (loses 0508 for capable agents); letting a read-only agent return artifacts for the host to re-type (the failure this task removes).

### Plan

- [ ] 1. Add the contract cases to `dispatch-handoff-contract.test.ts`; run `(cd plugins/sp && bun test tests/dispatch-handoff-contract.test.ts)` and confirm the new text cases fail.
- [ ] 2. Edit cross-cutting.md: the eligibility clause and the capability-check block.
- [ ] 3. Point dispatch-surface.md at the block.
- [ ] 4. Run the plugin suite (includes the bootstrap budget and flag parity tests); green.
- [ ] 5. Run the task gate once and record the output in Testing.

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

