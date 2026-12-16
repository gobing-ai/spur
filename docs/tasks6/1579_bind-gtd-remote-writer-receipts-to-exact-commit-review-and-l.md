---
schema_version: 1
name: Bind GTD remote writer receipts to exact-commit review and landing
status: done
template: standard
created_at: 2026-12-13T22:02:05.358Z
updated_at: "2026-12-16T16:22:40.268Z"

priority: P1
feature_id: G762
done_forced: "false"
done_reason: unforced close
---

## 1579. Bind GTD remote writer receipts to exact-commit review and landing

### Background

Explicit workflow dispatch has passed a fenced Pi write and independent Antigravity review across two Spur installations. The pilot imported and landed an exact SHA through explicit Git commands. GTD currently admits only candidates with a resolved local executor. Its integration queue discovers local lanes and has no authenticated peer-to-Git-remote binding for a remote writer result. Use the pilot evidence and limitations in docs/reports/2026-12-13-fleet-orchestration-readiness.md.

### Requirements

- [x] R1. Bind opted-in remote writers to authorized sender Git sources and require a write-fenced receiver before dispatch.
- [x] R2. Persist an immutable commit and base identity with the accepted A2A attempt and validate that identity when importing the receipt.
- [x] R3. Route independent review to the intended fleet member with access to the exact candidate commit, then pass that same commit through the existing integration gate.
- [x] R4. Verify restart reattachment and single landing with an operator-approved peer on a separate host.

### Acceptance Criteria

- [x] AC1 — An unfenced or unbound remote member receives no write request (req: R1)
- [x] AC2 — A moving branch or mismatched base cannot substitute another commit for the accepted receipt (req: R2)
- [x] AC3 — GTD reviews and gates the fetched SHA with independent ownership before landing that SHA once (req: R3)
- [x] AC4 — A restarted sender reattaches to an accepted write in a separate-host pilot without repeating it (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use an opted-in, explicitly assigned fleet peer with an authenticated Agent Card, a linked writer lane and a sender-owned Git remote. Persist the receiver lane's initial commit and completed commit on the accepted A2A attempt. Import the advertised ref from the bound source and compare it with the receipt. Route review to the selected fresh, independent local fleet member in the imported checkout. Gate and fast-forward the same commit. Hold the attempt if the base or candidate changes. On restart, use the accepted A2A task and context IDs, and recover a landing from its Git identity before recording completion. Prove the flow with the laptop as sender, the Mac mini as writer, and a disposable pilot checkout.

### Plan

- [ ] Confirm the approved peer endpoint and the sender Git remote mapping.
- [ ] Reuse the GTD integration queue and prove exact-commit import, review, restart, and landing.

### Solution

- `packages/config/src/index.ts:571` defines the opt-in Git remote binding. `packages/app/src/services/strategy-runtime.ts` requires a bound address and an eligible reviewer, then pins the binding, base and reviewer on the keyed attempt.
- `packages/app/src/services/a2a-member-transport.ts:1379`, the A2A listener and the member drain check the fence and carry the receiver's sealed commit, base, branch and executor on the accepted A2A attempt.
- `apps/cli/src/commands/agent/shared.ts:638` invokes the selected fresh reviewer on the fetched commit. `packages/app/src/services/fleet-integration-queue.ts` checks the pinned Git IDs, runs review and the gate, and fast-forwards without rebasing. It recovers a prepared landing after restart.
- `packages/app/tests/services/fleet-lanes-e2e.test.ts:229` drives the sender through authenticated HTTP, Git import, restart and one landing with a simulated receiver. The separate-host pilot remains pending.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | The end-to-end sender fixture refuses an unfenced writer before enqueue. The Git binding test exercises missing aliases and invalidation after endpoint or Git source changes. See `packages/app/tests/services/fleet-lanes-e2e.test.ts:229` and `packages/app/tests/services/remote-writer-receipt.test.ts:8`. |
| R2 | MET | The authenticated receiver publishes the completed Git identity as a typed artifact. The queue refuses a moved Git ref or base before review and gating. See `apps/server/tests/modules/a2a/routes.test.ts:515` and `packages/app/tests/services/fleet-integration-queue.test.ts:402`. |
| R3 | MET | Live separate-host GTD pilot (`ca03d0b3-015f-404f-8bfb-c72f3a56a922`, child `d55ab63c-3e73-41c5-a6ab-8a5520041001`, executor `agy-gemini-hydrogen`) reviewed fetched commit `5207bb2d58590a41fcd85f6e6a2eface3376a22d` against base `f0b59c0818d0ed5e9beb06a4e2b2828c21041c44` in `one-shot` fresh mode, returned `PASS`, passed the integration gate, and fast-forwarded `main` once. `packages/app/src/services/member-session.ts:230` keeps fresh-session roles `one-shot` on resume-capable agents (`packages/app/tests/services/member-session.test.ts:179`). See `.spur/run/1579-separate-host-pilot.json`. |
| R4 | MET | Separate-host pilot between laptop (sender) and `mac.lan` (writer, `0.4.66`, authenticated Agent Card with `urn:spur:write-fencing:v1` and `urn:spur:gtd-writer-receipt:v1`) dispatched task `0001` (`msg_ea31023f-a961-4869-8d8d-da90b3adb2d7`), restarted the sender `StrategyRuntime`, reattached with `attemptCount: 1` (no duplicate send), and landed `5207bb2d58590a41fcd85f6e6a2eface3376a22d` once (`pilotContent: PILOT_1579_OK`, `taskDone: true`). See `.spur/run/1579-separate-host-pilot.json`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/fleet-lanes-e2e.test.ts:229` and `packages/app/tests/services/remote-writer-receipt.test.ts:8`. |
| AC2 | MET | test | `packages/app/tests/services/fleet-integration-queue.test.ts:402` and `apps/server/tests/modules/a2a/routes.test.ts:515`. |
| AC3 | MET | test | `packages/app/tests/services/fleet-integration-queue.test.ts:379`, `packages/app/tests/services/member-session.test.ts:179`, and live separate-host GTD pilot review (`d55ab63c-3e73-41c5-a6ab-8a5520041001` on `agy-gemini-hydrogen`, `.spur/run/1579-separate-host-pilot.json`). |
| AC4 | MET | test | `packages/app/tests/services/fleet-lanes-e2e.test.ts:229` and live separate-host pilot `.spur/run/1579-separate-host-pilot.json` (`attemptCount: 1`, `landedHead: 5207bb2d58590a41fcd85f6e6a2eface3376a22d`). |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-16T00:29:45.230Z backlog → todo (system)
- 2026-12-16T00:29:45.997Z todo → wip (system)
- 2026-12-16T00:42:53.033Z wip → testing (system)
- 2026-12-16T16:22:40.120Z testing → done (system)

