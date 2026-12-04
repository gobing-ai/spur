---
schema_version: 1
name: Retire guests, attached occupants and the hidden agent join/leave/wait/report verbs
status: done
template: feature-impl
created_at: 2026-12-02T23:57:40.791Z
updated_at: "2026-12-03T23:29:01.954Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1511", "1516"]
estimate_hours: 6
done_forced: "false"
done_reason: unforced close
---

## 1512. Retire guests, attached occupants and the hidden agent join/leave/wait/report verbs

### Background

Implements G81 R6. Guest service/lease renewal and hidden CLI join/leave/wait/report are still present. Runtime references include strategy attachment/expiry ports in addition to the four command files. The local `.spur/run/guests` directory is absent at audit; this is local evidence, not proof of fleet-wide or 30-day non-use. Dependency 1511 provides the replacement inbox task route.

**Refine corrections (2026-12-02)**
- “Zero recorded usage” justifies deletion → only this checkout lacks guest records → require recorded A2A-2 consent and usage scope; never delete live user state as cleanup.
- Delete verbs/services/tests only → guest seams also occur in strategy/runtime wiring, exports, lane config and plugin consumers → remove the whole guest-only graph and migrate surviving contract checks first.
- Delete identity helper with renewal → `process-identity.ts` is needed by K46 task 1519 → preserve its file, exports and tests; no ordering dependency on 1519 is needed.
- Broad text search must be empty everywhere → historical docs and test assertions may legitimately name removed behavior → scan production imports/reads and assert removed commands are uncallable; do not erase history to pass grep.
- AC lacked requirement bindings and executable removal/error-path proof → add them below. No valid feature issue dropped; P2 retained, estimate previously unset.

**Refine corrections (2026-12-02, batch pass 2)**

- Cross-feature overlap added. Retiring the hidden `agent join/leave/wait/report` verbs also touches the A37 surfacing fixtures:
  - `HIDDEN_VERBS` at `plugins/sp/tests/help-docs-parity.test.ts:39`.
  - The `PLUMBING` list in `apps/cli/tests/commands/agent/help-visibility.test.ts`.
  - The `agent.md` `*Plumbing (hidden).*` rows.
- A37 task 1516 replaces the hardcoded lists with a command-surface snapshot. The Plan step now names these files, so whichever task lands second edits a known set.

### Requirements

- [x] R1. Remove fleet-guest-service and guest-lease-renewer, their app exports and guest-only attachment/expiry/runtime plumbing. Preserve process-identity.ts and SupervisorService for K46/1519.
- [x] R2. Unregister and delete agent join/leave/wait/report implementations and re-exports. Delete occupant-wait only after its production callers are gone; preserve shared send/wait-independent helpers used elsewhere. Retire guest-only tests after replacing assertions needed by retained features.
- [x] R3. Retire bundled fleet-join capability and route its consumers to existing sp_message_inbox/sp_message_reply instructions, with no new tool/verb or claimed occupant registration. Update owning CLI references, plugin inventory/parity fixtures and affected test-lane entries.
- [x] R4. No production path reads or writes .spur/run/guests. Preserve existing guest files untouched and ordinary inbox, warm members, identity fencing and message JSON contracts. Removal activates only with A2A-2 consent; no deprecation alias or public API expansion.

### Acceptance Criteria

- [x] AC1 — Guests, attached occupants and the hidden guest verbs are removed (req: R1, R2, R3, R4)
  Given a scratch project with a sentinel guest file and a normal declared member, when source-local CLI help and each removed verb are invoked, then help omits them, each verb is unknown/nonzero, no guest file is read/changed and message inbox/reply plus member task dispatch still work. Add negative-command coverage to existing `apps/cli/tests/commands/agent/` and exercise retained message flow through `scripts/commands/a2a-two-install-e2e.ts`. Verify production import/read absence and plugin manifest/reference parity; `bun run plugin-smoke` must pass. Preserve generic lifecycle/warm-turn checks from removed suites in their surviving owners.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:21:07.016Z

- CLOSED: remove the hidden guest surface completely rather than maintain aliases; leave historical corpus and user guest files as records, not live runtime state.
- CLOSED: retain process-identity for K46/1519; that task need not run first because this task does not modify its contract.
- DEFERRED, owner Robin: A2A-2 is the execution gate. Current refine authorization covers corpus preparation, not removal of commands or alteration of user guest records.

### Design

Dependency 1511 must be done and expose local inbox task execution. Delete guest code, not the non-guest occupant/run identity model: normal warm loops, write-slot leases, member lifecycle records, board views and supervisor stop behavior remain. First search all symbols exported by guest/occupant-wait modules, not just filenames, including app index, CLI agent index/join/leave/wait/report, agent shared wiring, strategy-runtime memberAttachments/guestExpiry, workflow-engine-factory, server context, config/test-lanes and plugin references/tests. Remove guest-only ports and selection branches while preserving plain-member selection and authorization checks.

Use existing InboxService and MCP tools for interactive sessions. inbox/reply does not manufacture an occupant or start a task. Delete bundled `plugins/sp/skills/fleet-join` and remove references/inventory entries rather than invent another joining surface; generated installed adapters belong to Superskill and are regenerated through it, never hand edited. Document retired verbs in the owning CLI/coordination satellites while preserving ADR history. Production-code scans may allow historical names only in explanatory prose or negative tests, not in imports or fs reads.

No schema migration or recursive cleanup. If a user has active guests, report the condition before execution; the absence of records here must not be generalized. No other worktrees/wip tasks at audit. K46/1519 is a future todo consumer, so preserve the identity helper despite current single-use appearance.

### Plan

- [ ] Step 0: verify 1511 done, explicit A2A-2 consent and current guest record/consumer inventory; record usage evidence and preserve user data (R1, R4).
- [ ] First add failing CLI removal/sentinel tests and retain observable non-guest lifecycle/message assertions before deleting suites (R2, R4).
- [ ] Remove guest services, attachment/expiry ports, command registration/re-exports and now-unreferenced occupant-wait; preserve process-identity (R1, R2).
- [ ] Retire fleet-join and update caller instructions, inventories, design satellites and lane/parity fixtures — including the hidden-verb parity fixtures `plugins/sp/tests/help-docs-parity.test.ts:39` (`HIDDEN_VERBS.agent`), the `PLUMBING` list in `apps/cli/tests/commands/agent/help-visibility.test.ts` and the `*Plumbing (hidden).*` rows at `plugins/sp/skills/spur-cli/references/agent.md:30-35`. If A37 task 1516 has landed, its snapshot derives hidden-ness and only the agent.md rows remain using owning tools where required (R3).
- [ ] Run focused CLI/app tests inside their workspaces, retained A2A E2E, negative command probes, source scans and `bun run plugin-smoke`; inspect sentinel data (R1–R4).
- [ ] Run task gates and CLI link/build:bundle after source changes; leave feature-wide verification to 1515.

### Solution

1. Deleted guest & attached-occupant runtime (`packages/app/src/services/fleet-guest-service.ts`, `packages/app/src/services/guest-lease-renewer.ts`), removed their exports from `packages/app/src/index.ts`, removed `FleetGuestService` lookup from `apps/server/src/modules/inbox/handlers.ts:114`, and removed `guestExpiry`/`memberAttachments`/`attachedGap` from `packages/app/src/services/strategy-runtime.ts`. Preserved `process-identity.ts` and `occupant-wait.ts` (still used by `apps/cli/src/commands/message/send.ts` and `shared.ts`).
2. Deleted `apps/cli/src/commands/agent/{join,leave,wait,report}.ts`, unregistered them in `apps/cli/src/commands/agent/index.ts`, removed `guestService`/`refuseGuestStageTarget` from `apps/cli/src/commands/agent/{shared,run}.ts`, and removed the 4 retired verbs from `ENVELOPE_VERBS` in `apps/cli/tests/json-envelope-inventory.test.ts`.
3. Retired `plugins/sp/skills/fleet-join/`, `plugins/sp/scripts/hooks/fleet-guest-stop.ts`, and the `fleet-guest-stop` hook in `plugins/sp/hooks/hooks.json`; updated `plugins/sp/skills/spur-cli/references/agent.md`, `plugins/sp/README.md`, and `config/test-lanes.json` to route interactive sessions to `sp_message_inbox` / `sp_message_reply`.
4. Removed guest-only test suites and added negative registration/visibility assertions in `apps/cli/tests/commands/agent/help-visibility.test.ts:68-78` and `apps/cli/tests/command-surface.test.ts:16-22`.
5. Verified all 7 workspace typechecks, `build:bundle`, `bun run plugin-smoke`, `12/12` CLI tests, `143/143` plugin tests, `48/48` `spur rule run` rules (`0` findings), negative CLI probes for `join/leave/wait/report`, and zero production guest references.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/index.ts:631`, `packages/app/src/services/strategy-runtime.ts:118-145,250,430,970`, `packages/app/src/services/process-identity.ts` (preserved), `packages/app/src/services/supervisor-service.ts` (preserved) |
| R2 | MET | `apps/cli/src/commands/agent/index.ts:1-62`, `apps/cli/src/commands/agent/shared.ts:1-35`, `apps/cli/src/commands/agent/run.ts:1-30`, `packages/app/src/services/occupant-wait.ts` (preserved for `message/send.ts`) |
| R3 | MET | `plugins/sp/hooks/hooks.json:77-85`, `plugins/sp/skills/spur-cli/references/agent.md:20-30`, `plugins/sp/README.md:351-598`, `config/test-lanes.json:293-300`, `bun run plugin-smoke` |
| R4 | MET | `apps/server/src/modules/inbox/handlers.ts:110-120`, `apps/cli/tests/commands/agent/help-visibility.test.ts:68-78`, negative CLI probes (`agent join/leave/wait/report` exit nonzero), `rg` zero production guest reads |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/commands/agent/help-visibility.test.ts:68-78`, `apps/cli/tests/shared-option-parity.test.ts` (4/4 pass), `apps/cli/tests/command-surface.test.ts` (pass), `plugins/sp/tests/cli-surface-parity.test.ts` (pass), `plugins/sp/tests/help-docs-parity.test.ts` (pass), `bun run plugin-smoke` (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- G81 R6; dependencies 1511 → 1512 → 1513. K46 task 1519 explicitly owns the future process-identity consumer.
- `packages/app/src/services/strategy-runtime.ts:433`; `agent-loop-service.ts:550`; `apps/cli/src/commands/agent/index.ts:7`.
- `docs/00_ADR.md:2879`; `docs/design/a2a-member-transport.md:221`; convergence plan §5 consent A2A-2.

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)
- 2026-12-03T23:25:27.145Z todo → wip (system)
- 2026-12-03T23:29:00.240Z wip → testing (system)
- 2026-12-03T23:29:01.951Z testing → done (system)

