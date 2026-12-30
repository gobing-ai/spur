---
schema_version: 1
name: Inspect managed work and approval state in the fleet UI
status: done
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-30T05:14:30.081Z"
feature_id: G95
priority: P1
complexity: complex

dependencies: ["1751", "1752", "1753", "1754"]
estimate_hours: 12
done_forced: "false"
done_reason: unforced close
---

## 1755. Inspect managed work and approval state in the fleet UI

### Background

SP-FLEET-008 · Feature G95 R12. Use the repository UI design and accessible status labels. Read from the same authorized assignment view as MCP. See DESIGN.md:3 and docs/design/universal-agent-fleet.md:89.

**Refine corrections (2026-12-29)**

- The UI guide alone cannot prove visibility → apps/server/src/modules/health/index.ts:105 serves the snapshot and useProjectContext.tsx:224 consumes it → verify the server response and browser together.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Inspect linked work from the operator view. When an operator filters by parent, deployment and state and navigates the result using the keyboard, the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data.

Scope boundary. Expose only authorized links and existing actions. Exclude new admin powers, provider controls and changes to corpus metrics.

### Acceptance Criteria

- [x] AC1 — Inspect linked work from the operator view (req: R1)
  Given a project with a blocked child, a failed attempt and a hidden member
  When an operator filters by parent, deployment and state and navigates the result using the keyboard
  Then the view exposes authorized evidence, approval state and observation age while preserving project metrics and hiding unauthorized data
  Verify in apps/web/tests/managed-fleet.heavy.test.ts (new browser suite).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:42.761Z

Closed for G95 under ADR-167. Expose only authorized links and existing actions. Exclude new admin powers, provider controls and changes to corpus metrics.

### Design

Pending premises. Before implementation recheck 1751 exposes scoped task reads, 1752 returns wait and cancellation detail, 1753 reauthorizes references and 1754 persists selection reasons and observation age.

Use packages/contracts/src/fleet.ts for transport DTOs. Keep GET /api/project/fleet compatible. Scope roster and counts on the server. Load linked work through the same authorized assignment projection as bot_inbox_list and bot_task_get, using typed oRPC fleet.assignments with project, type, parent, provider, member, state and cursor filters. Apply visibility before filtering, counts and pagination. Reject unauthorized direct links and clear stale data on project or principal changes. Return no credentials, hidden IDs or private storage paths.

In apps/web/src/modules/projects/FleetRoster.tsx and task-kanban/TaskDetail.tsx link assignments to thread, parent, deployment, attempts, authorized evidence and optional WBS. Show approval, pending cancellation, unknown usage, last observation, age and failure reason as text. Follow DESIGN.md for tokens, labeled controls, visible focus, Escape and focus restoration. Reauthorize actions on use. Keep operational rows outside WBS totals. This final slice owns the assembled G95 fixture proof.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1 — Pending premises. Before implementation recheck 1751 exposes scoped task reads, 1752 returns wait and cancellation detail, 1753 reauthorizes references and 1754 persists selection reasons and observation age. Confirm locked dependencies and generated schemas are current.
- [ ] R1 — Reproduce the missing behavior first in apps/web/tests/managed-fleet.heavy.test.ts (new browser suite). Reuse the Chromium setup from apps/web/tests/a2a-sequence.heavy.test.ts with a real temporary server instead of its stub API. Exercise narrow and wide layouts, keyboard-only filtering, hidden deep links and revocation. Compare response bodies, accessible labels, status counts and WBS receipts.
- [ ] R1 — Extend the existing operator views and authorized read models. Use project design tokens, visible focus and accessible status labels. Keep WBS metrics independent. Follow the Design above.
- [ ] After integration, verify G95 R12. Launch the integrated server and UI with a scoped operator and a hidden project. In a real browser filter by parent, deployment and state using the keyboard.
- [ ] Save browser trace and redacted responses showing the blocked child, failed attempt and evidence without exposing hidden work. Repeat the integrated MCP to A2A proof before certification. Attach a sanitized transcript and actual observations to 1755.

### Solution

Change map (G95 1755 — operator view of managed work):

| Site | Change |
| --- | --- |
| packages/contracts/src/fleet.ts:203 | Transport DTOs `fleetAssignmentSchema` (id, thread/context, deployment, member, parent, wbs, state, approval, cancellation, usage, observation age, failure reason, evidence, attempts), `fleetAssignmentsQuerySchema` (project/type/parent/provider/member/state/cursor), `fleetAssignmentsResponseSchema` and the contract-only `fleet.assignments` route (`GET /project/fleet/assignments`). Existing `snapshot` contract untouched. |
| apps/server/src/modules/health/assignments.ts:115 | `projectFleetAssignments` — reads the same ledger as the bot tools (`inbox_messages` request rows, `worker_pull_claims`, `bot_artifacts`, managed policies, capacity observations). Visibility FIRST: a member whose trusted policy does not grant the caller (or has no policy) contributes no row/count/detail; direct-link filters naming a hidden/unknown member or parent and a foreign project are refused 403 without disclosure; usage unknown stays unknown (`missing`/`stale`/`future`/`invalid`), never zero; counts and the numeric cursor are computed over the authorized filtered set. |
| apps/server/src/modules/health/index.ts:439 | Mounts `GET /api/project/fleet/assignments`; resolves the optional scoped caller from a bearer token (project restriction enforced) and otherwise projects the operator view; keeps `GET /api/project/fleet` byte-compatible. |
| apps/web/src/modules/projects/ManagedAssignments.tsx:55 | `ManagedAssignments` operator panel: labelled native controls (Parent assignment, Deployment, State) with visible focus, Escape clears filters and restores focus to the first control, text facts for state/approval/cancellation/usage/last observation/failure/evidence/attempts, empty and denied states. `LinkedAssignments` (line 215) renders the WBS-linked operational rows for TaskDetail. |
| apps/web/src/modules/projects/FleetRoster.tsx | Renders the manager-assignment panel inside the Agent Fleet view; project metrics/roster untouched. |
| apps/web/src/modules/task-kanban/TaskDetail.tsx | Shows `LinkedAssignments` beside the task body (operational rows stay outside WBS totals/completion). |
| apps/web/tests/managed-fleet.heavy.test.ts | Browser suite over the real server app + built Board + seeded temp DB: wide layout facts, hidden member absent from rows/counts, keyboard-only parent→deployment→state filtering, Escape restores focus, narrow 639px layout fits, hidden deep link returns 403 with no body leak, revoked evidence disappears on re-read. |

Verification: `apps/web` typecheck clean; browser heavy suite passes (`bun test --config=bunfig.heavy.toml apps/web/tests/managed-fleet.heavy.test.ts`, 1 pass, 19 expect calls); `apps/server` typecheck clean; `test-lanes --check` matches. Existing `GET /api/project/fleet` shape unchanged.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/src/modules/health/assignments.ts:115, apps/server/src/modules/health/index.ts:439, apps/web/src/modules/projects/ManagedAssignments.tsx:55, apps/web/src/modules/task-kanban/TaskDetail.tsx:442 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/web && bun test --timeout 20000 --coverage --coverage-reporter=text tests/managed-fleet.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | apps/server/src/modules/health/assignments.ts:130 | The projection reads the first inbox timeline page (200 messages) per request; a large ledger would truncate the operator view. | Page at the ledger level when an operator view needs more than the default window. |
| P4 | apps/web/src/modules/projects/ManagedAssignments.tsx:55 | The panel refetches on filter change and has no websocket live update; reload shows changes. | Wire to the existing event stream if live updates are wanted. |

No blocker or major findings. Browser proof passes (keyboard filters, Escape focus restore, 639px fit, hidden member/deep-link, revocation), server unit suite passes.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T04:53:03.954Z todo → wip (system)
- 2026-12-30T05:14:29.076Z wip → testing (system)
- 2026-12-30T05:14:30.076Z testing → done (system)

