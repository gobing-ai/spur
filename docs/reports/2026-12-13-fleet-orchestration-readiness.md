---
kind: report
title: Fleet orchestration readiness from the Integrations pilot
created_at: 2026-12-13
related:
  - ../design/inter-agent-control-plane.md
  - ../design/fleet-orchestration-lanes.md
  - ../design/integrations-module.md
---

# Fleet orchestration readiness from the Integrations pilot

The local control plane can start a task pipeline from MCP and deliver its stages to fleet members. The configured project did not complete the real Integrations pipeline. The writing executor, `pi-dsv4.1-flash-opencode`, lacked the pipeline's required `processSpawn` attestation. A subsequent read-only workflow completed the handoff from `pi-dsv4.1-flash-opencode` to `agy-gemini-hydrogen`. Both were fresh sessions and the P1 reviewer consumed the coder’s evidence. The UI was implemented in the coordinating session after the writer was refused.

## How the pieces compose

| Layer | Responsibility | Evidence to retain |
| --- | --- | --- |
| MCP | Read task scope, start an explicit workflow and inspect its state | MCP actor and parent workflow run ID |
| Task pipeline | Own stage order, deterministic gates, the requirement verdict and lifecycle close | Stage receipts, tree-bound gate evidence and task verdict |
| Fleet | Resolve stage roles to executors. Admit independent tasks to write lanes when batch scheduling is enabled | Member, actual executor profile, workspace and session policy |
| A2A task service | Deliver a durable inbox request and correlate it with the receiver's outcome. The local path uses the inbox. Remote members use Agent Cards and HTTP | Request key, message ID, member, child run ID and terminal receipt |

For a single UI task, keep one coder writing one tree. Then hand its diff and browser evidence to an independent reviewer in a fresh session. Use worktree lanes when independent tasks can write concurrently and land through the integration queue. A transport acknowledgement does not prove that the work started, passed the gate or landed.

## Findings

| Priority | Finding | Disposition |
| --- | --- | --- |
| High | The live pipeline accepted a coder request before discovering the executor could not satisfy `processSpawn`. | A fresh local delivery now screens the declared axes before enqueue. The receiving runtime still verifies the active executor. Existing accepted deliveries retain their route. |
| High | The reproducible coder-to-reviewer run recorded the coder profile under the nested member node `execute`. The P1 reviewer looked for the parent node `implement` and refused to dispatch. | The parent now maps the member receipt to the caller's stage name so the reviewer has the correct comparison evidence. The browser harness also runs this handoff with two executor profiles and deterministic model stubs. |
| High | Workflow dispatch treated unavailable project-addressed A2A peers as local because they carry a project reference instead of a literal card URL. | Both remote address forms now skip the implicit subprocess fallback. A driver can only opt into a different fallback policy explicitly. |
| Medium | The detached CLI accepted numeric overrides through the launcher, then discarded the worker's validation error and reported an unconfirmed registration. | Both launch modes now validate the string-valued variable map before spawning or writing the run plan. |
| High | An observed detached worker died during the first precheck. The trace reported it as interrupted. The engine refused to rerun the precheck because the state lacks a safe rerun declaration. | Reproduce process ownership outside the command harness. Inventory precheck side effects and prove idempotent checkpoints before enabling rerun. |
| High | GTD schedules whole tasks. For a lane it sends `/sp:dev-run <wbs> --auto` and asks the receiving agent to carry lane options. The interactive command defaults to the host executor. | A fleet-assigned task does not itself ensure fleet adjudication of the review stage. Make the lane and stage policy explicit in a typed dispatch envelope and test that the outer task driver never waits on its own occupied coder seat. |
| Medium | The role resolver rejects reviewers whose observed member session is reusable. The project status showed a reviewer in `resume` mode. | Confirm a fresh-capable reviewer is eligible before admitting a write run. Keep the actual P1 executor independence check. |
| Medium | MCP `sp_workflow_run` awaits the workflow. A client disconnect or request deadline can obscure the run ID during a long turn. | Return a durable run handle at acceptance for long jobs, then use workflow status and trace to observe the run. Treat accepted work with an unknown outcome as unsafe to replay. |
| Medium | A remote A2A peer was disabled in this project. Remote stage delivery rejects shared-workspace contracts it cannot satisfy. | Validate the remote branch/prerequisite/landing flow independently before claiming cross-project write readiness. |

For the next live writing pilot, use an approved coder profile with demonstrated `fsWrite` and `processSpawn` attestations and a fresh reviewer with a distinct profile. Launch the pipeline with explicit fleet execution and record the parent, coder and reviewer receipts. Require a real gate and verified task transition. Keep the fixture runnable as `(cd apps/web && bun test tests/modules/integrations-browser.heavy.test.ts)`.

## Live run references

- Task 1574, MCP-started parent run `4cb8e808-401c-40ae-8bb7-81666a7ef1d9`. Coder child `d10da355-b30d-42a1-adac-d0d1b4cc03bc` failed capability attestation before invoking the model.
- Reviewer probe parent `71b7ff56-cfc1-43a2-b226-a1729a25515a`. Child `e53c3229-4428-41fc-a4b1-685143c7fc08` completed on `agy-gemini-hydrogen` with `session=fresh`. This run proves delivery and execution. Its captured answer contained a link without the review text, so it supplies no certification.
- Detached CLI attempt `integrations-fleet-1574-live` registered, then became interrupted during precheck. The earlier malformed-var attempt never registered.
- Source-local preflight replay `integrations-fleet-1574-preflight`. The parent reported the missing capability before enqueue, with no member-run diagnostic required.
- Two real executors: parent `integrations-cooperation-1574-verified` completed. The coder child was `f6e13c84-977e-416f-a329-4378fe20ab1e` and the reviewer child was `cabbef80-2b8e-48f2-9d08-97194bedc6f0`. The saved review reported PASS and identified minor drawer accessibility improvements.
- The browser harness wrote `.spur/run/integrations-proof/integrations-e2e-receipt.json` and screenshots. Its MCP-started handoff covers two supervised members, a required capability, an independent fresh reviewer and a verified artifact with stub model responses. The real read-only run tested the configured models without acquiring a writing lane.

## Follow-up pilots and shipped safeguards

A disposable probe of `pi-dsv4.1-flash-opencode` copied a unique challenge through the shell and wrote a separate editor receipt. The project records that profile's `processSpawn` availability alongside `fsWrite`.

The live remote-writer pilot used two isolated Spur installations on one machine. The sender launched via MCP. Pi committed in the receiver's `lane/writer` worktree and the receiver's base stayed at its original SHA. After the sender restarted, the pilot recovered the completed task and fetched the existing branch with no second send. An independent Antigravity reviewer checked commit `5085af96e982d418496f1d3a41a1180ff2e12dfd`. The sender checked the diff and expected file content, then fast-forwarded that exact SHA. A second full run repeated the write, independent review, and explicit Git landing at `6ef189c148fd6774ffa8c7f2934466d7868c3c22`. Its write and review run IDs are in `.spur/run/remote-writer-live-pilot.json`.

The background MCP pilot received run `938f28b6-c357-4f18-a5fd-dfe36e0cb99e` while its worker was active. The pilot killed that worker during precheck, observed `interrupted`, resumed the same ID, and verified exactly one route-log entry. Its disposable workflow uses the shipped route actions. The receipt is `.spur/run/mcp-background-recovery-pilot.json`.

An Agent Card only advertises write fencing when it can find the local member's linked writer lane. A lane-mode receiver also refuses the request if that lane disappears before the drain. The repeatable A2A fixture checks the Card, mutates the linked lane without touching either base, and verifies remote restart and reattachment without a duplicate send.

Task 1579 tracks automatic GTD reviewer routing, pinned integration, and verification against an approved peer on a separate host. GTD currently requires a resolved local executor, and its integration queue discovers local lanes. Automatic remote integration needs a trusted peer-to-Git-remote binding and an immutable commit receipt before it can hand work to the integration queue.
