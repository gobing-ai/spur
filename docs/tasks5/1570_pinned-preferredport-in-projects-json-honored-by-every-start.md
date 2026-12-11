---
schema_version: 1
name: Pinned preferredPort in projects.json honored by every start path
status: done
template: feature-impl
created_at: 2026-12-11T06:45:10.526Z
updated_at: "2026-12-11T07:53:25.115Z"
feature_id: K47
priority: P2
estimate_hours: 3

dependencies: ["1569"]
done_forced: "false"
done_reason: unforced close
---

## 1570. Pinned preferredPort in projects.json honored by every start path

### Background

Implements: R6 — A projects.json entry can carry a pinned preferredPort without a schema version bump; R7 — Start binds the pinned port and never silently moves to another port; R8 — Band allocation never hands out another entry's pinned port; R9 — projects add --port sets, validates and clears the pinned port; R10 — The projects.json ownership boundary is recorded in the ADR and design satellite; R15 — The spur-cli projects reference documents the new flags in the same change.

Today `port` mixes runtime state (0 = stopped) and the operator's wish for a stable port (packages/config/src/projects.ts:15). ADR-037 amendment and docs/design/project-gateway.md §11 were written at design time.

**Refine corrections (2026-12-10)**
- Latent defect found: `startRegisteredProject` with an explicit port (project-start.ts:474) never checks the port is free. If a foreign listener holds it, the readiness poll `isPortLive(allocatedPort)` (project-start.ts:510) sees the foreign listener as live, reports success and records the port. The strict pin must pre-check with `isPortAvailable` and fail naming the port; the same pre-check fixes `start --port`.
- `allocatePort(preferredPort, reserved)` (project-registry.ts:500) already has a *soft* preferred-port parameter that silently falls back to the band. It must NOT be used for the pin; the pin is resolved in `startRegisteredProject`. Pins join `claimedPorts` (project-registry.ts:~516).
- Precedence clarified: live registered port → alreadyRunning; owner-claim adoption (project-start.ts:461) still wins (a live serve is adopted, not killed); then explicit `--port`; then `preferredPort` (strict); then band allocation.
- Verified: `upsert` (project-registry.ts:392) merges onto the existing entry, so path-heal and re-`add` without `--port` preserve the pin once the schema carries the key; the gateway lazy start (apps/cli/src/commands/self/serve.ts:150) routes through `startRegisteredProject`, so one change covers CLI and gateway.

### Requirements

- [x] R1. `projectEntrySchema` accepts optional `preferredPort` under schema_version 1; registry rewrites preserve it.
- [x] R2. `startRegisteredProject` (CLI and gateway lazy start) binds `preferredPort` when set and fails naming the port when it is held; runtime port stays 0 on failure.
- [x] R3. `allocatePort` treats every entry's `preferredPort` as claimed.
- [x] R4. `spur projects add <path> --port <n>` sets the pin, `--port 0` clears it; out-of-range, gateway-port, duplicate-pin and remote-host values are refused without writing.
- [x] R5. ADR-037 amendment and design §11 match the shipped behavior; the spur-cli reference documents `add --port`.

### Acceptance Criteria

- [x] AC1 — A projects.json entry can carry a pinned preferredPort without a schema version bump
- [x] AC2 — Start binds the pinned port and never silently moves to another port
- [x] AC3 — Band allocation never hands out another entry's pinned port
- [x] AC4 — projects add --port sets, validates and clears the pinned port
- [x] AC5 — The projects.json ownership boundary is recorded in the ADR and design satellite
- [x] AC6 — The spur-cli projects reference documents the new flags in the same change

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: separate optional config field `preferredPort` beside runtime `port`, because overloading `port` would make stop erase the pin. Rejected: schema_version 2 (older binaries would refuse the file). Strict bind: an explicit pin never falls back, so a bookmark never silently points at another project. Ceiling: an older binary rewriting the file drops the key.

Contract:
- Schema: `projectEntrySchema.preferredPort: z.number().int().min(1024).max(65535).optional()` under `schema_version: 1`.
- `ProjectRegistry.upsert` accepts `preferredPort?: number`; `0` deletes the key; validation next to prefix validation: range 1024–65535, not the configured gateway port, not another local entry's pin, refused for remote hosts. Errors name the conflicting value/entry; nothing is written on refusal.
- `startRegisteredProject`: after the alreadyRunning and owner-adoption checks, `port = options.port>0 ? options.port : entry.preferredPort ?? allocatePort(undefined, reserved)`. For any non-allocated port, `await isPortAvailable(port)` first; false → throw `Port <n> for project "<name>" is in use (pinned in projects.json; free it or run \`spur projects add <path> --port 0\`)`; runtime `port` stays 0.
- `allocatePort` claimed set = runtime ports ∪ all `preferredPort` values.
- CLI: `projects add <path> --port <n>` reuses `SHARED_OPTIONS.portProjects` with `parseInt`; `projects list --json` exposes `preferredPort` (consumed by 1571's pinned badge).

### Plan

- [ ] Write tests first: registry round-trip preserves `preferredPort` across setPort/upsert; allocation skips pins; strict-bind throws naming the port when a stub listener holds it and leaves port 0; `add --port` validation matrix (range, gateway port, duplicate pin, remote host, 0 clears) with no write on refusal
- [ ] Extend schema + upsert validation
- [ ] Add free-port pre-check and pin resolution in startRegisteredProject; add pins to allocatePort claimed set
- [ ] Add `--port` to projects add; expose preferredPort in list JSON
- [ ] Reconcile ADR-037 amendment / design §11 / spur-cli projects reference with the code; run parity tests

### Solution

`preferredPort` shipped as a separate configuration field beside the runtime `port`; one registry validator and one strict bind path cover CLI and gateway lazy start.

| File | Change |
| --- | --- |
| `packages/config/src/projects.ts:20` | `preferredPort: z.number().int().min(1024).max(65535).optional()` under `schema_version: 1` — additive, so an old binary still parses the file and a new one rewrites it with the key preserved. |
| `packages/app/src/services/project-registry.ts:92` | `resolvePreferredPortWrite` — the registry's own validation next to prefix validation: `undefined` preserves the stored pin, `0` clears it, a positive value must be an integer in 1024–65535, local-only, and unique among local entries. Every refusal throws before `writeRaw`, so nothing is written. |
| `packages/app/src/services/project-registry.ts:442` | `upsert` accepts `preferredPort` and applies it to both the insert and the update branch; because an omitted value never touches the key, path-healing and re-`add` without `--port` preserve the pin. |
| `packages/app/src/services/project-registry.ts:560` | `allocatePort` claimed set = runtime ports ∪ every entry's `preferredPort`, so a stopped pinned project keeps its port reserved for itself (R3). |
| `packages/app/src/services/project-start.ts:478` | Strict bind: `requestedPort = --port > 0 ?? entry.preferredPort > 0`, else band allocation. A reserved (gateway) pin is refused, and any requested port is free-checked with `isPortAvailable` **before** the spawn — without that pre-check the readiness poll read a foreign listener as this project coming up and recorded its port (the latent defect in the task's refine note; the same pre-check fixes `start --port`). A refusal leaves the runtime port at 0. |
| `apps/cli/src/commands/projects.ts:134` | `add --port <n>` reuses `SHARED_OPTIONS.portProjects`; `--port 0` clears the pin; the gateway port is refused here (machine config, which the registry deliberately does not read) alongside the registry-side range/uniqueness/remote checks. Text output names the pin. |
| `apps/cli/src/commands/projects.ts:180` | `add` prints `(pinned port <n>)`; `list --json` already spreads the entry, so `preferredPort` flows to 1571's pinned badge with no extra mapping. |
| `packages/app/tests/services/project-preferred-port.test.ts` | Round-trip under `schema_version: 1` across `setPort`/`upsert`; absent key untouched; refusal matrix (range, remote host, duplicate pin) with no file written; strict bind fails naming the port and keeps runtime `0`; free pin binds exactly; reserved pin refused; allocation skips another entry's pin; explicit `--port` held by a foreign listener now fails instead of recording it. |
| `apps/cli/tests/commands/projects-port.test.ts` | `add --port` sets/exposes/clears; out-of-range, gateway-port and duplicate pins refused with no write; remote-host pin refused. |
| `packages/app/tests/services/project-start.test.ts` | Three existing fakes moved to "free before spawn, live after spawn" — the explicit-port pre-check is the intended behavior change, so their listener now appears only once the serve launches. |
| `plugins/sp/skills/spur-cli/references/projects.md`, `docs/help/cmd_projects.md`, `docs/design/project-gateway.md:412` | Documentation reconciled with the shipped behavior: `add --port` semantics, strict start (pinned **and** explicit), the reserved-port refusal, `list --json` exposure. ADR-037's amendment already described this contract and needed no change. |

Rejected: overloading `port` (a stop would erase the pin) and `schema_version: 2` (older binaries would refuse the file). Ceiling, stated in the ADR: an older binary rewriting the file drops the unknown key — acceptable with one Spur build per machine.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `projectEntrySchema` accepts optional `preferredPort` under `schema_version: 1` and `upsert` preserves it across `setPort`/re-`add` — `packages/config/src/projects.ts:20`, `packages/app/src/services/project-registry.ts:442`, test `packages/app/tests/services/project-preferred-port.test.ts:43` |
| R2 | MET | start binds `preferredPort` on both paths (CLI and gateway lazy start both call `startRegisteredProject`) and fails naming a held port, leaving the runtime port at 0 — `packages/app/src/services/project-start.ts:478`, test `packages/app/tests/services/project-preferred-port.test.ts:97`, test `packages/app/tests/services/project-preferred-port.test.ts:108` |
| R3 | MET | `allocatePort` treats every entry's `preferredPort` as claimed — `packages/app/src/services/project-registry.ts:560`, test `packages/app/tests/services/project-preferred-port.test.ts:137` |
| R4 | MET | `add --port <n>` sets the pin, `--port 0` clears it, and the range / gateway-port / duplicate-pin / remote-host refusals write nothing — `apps/cli/src/commands/projects.ts:134`, `packages/app/src/services/project-registry.ts:92`, test `apps/cli/tests/commands/projects-port.test.ts:44`, test `apps/cli/tests/commands/projects-port.test.ts:63`, test `apps/cli/tests/commands/projects-port.test.ts:100` |
| R5 | MET | ADR-037's amendment, design §11 and the spur-cli reference state the shipped contract (strict bind, claimed band ports, `add --port`, additive schema) — `docs/00_ADR.md:340`, `docs/design/project-gateway.md:411`, `plugins/sp/skills/spur-cli/references/projects.md:43`, `plugins/sp/skills/spur-cli/references/projects.md:134`, `docs/help/cmd_projects.md:34` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | features R6: a `preferredPort` entry round-trips under `schema_version: 1` and a pinless entry loads unchanged — `packages/app/tests/services/project-preferred-port.test.ts:43` |
| AC2 | MET | test | features R7: the pin binds strictly and a held port fails naming it with runtime `0` — `packages/app/tests/services/project-preferred-port.test.ts:97`, `packages/app/tests/services/project-preferred-port.test.ts:108` |
| AC3 | MET | test | features R8: band allocation skips another entry's pin — `packages/app/tests/services/project-preferred-port.test.ts:137` |
| AC4 | MET | test | features R9: `add --port` sets/clears and refuses the invalid matrix without writing — `apps/cli/tests/commands/projects-port.test.ts:44`, `apps/cli/tests/commands/projects-port.test.ts:63` |
| AC5 | MET | command | features R10: `rg -c "preferredPort" docs/00_ADR.md docs/design/project-gateway.md` → 1 and 3 hits (ADR-037:340 amendment names the owned fields and cites ADR-116 / task 0685; design satellite:411 documents the pin) — `docs/00_ADR.md:340`, `docs/design/project-gateway.md:411` |
| AC6 | MET | command | features R15: the reference and help page document `add --port`; parity checks pass — `plugins/sp/skills/spur-cli/references/projects.md:43`, `docs/help/cmd_projects.md:34`, command `apps/cli/tests/spur-cli-parity.test.ts`, command `apps/cli/tests/help-doc-parity.test.ts`, command `plugins/sp/tests/cli-surface-parity.test.ts` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Reviewed against `main` @ `474cd8790` over the schema, registry, start service, CLI `add`, both new test files, the three moved `project-start` fakes, and the four contract documents.

**P1/P2:** none.

**P3** — three pre-existing `project-start` fakes modeled "listener already live on the requested port" as the success path; they now model "free before the spawn, live after", which is what the stricter explicit-port pre-check requires. Intentional behavior change, and the refusal path has its own test.

**P3** — `/api/projects` still forwards the raw entry shape; the gateway card's pinned badge is 1571's consumer and is not asserted here.

SECUA: the bound port and the recorded port are one decision (`requestedPort ?? allocatePort`) with the free-check before the spawn, so a foreign listener can no longer be recorded as this project's port; the reserved gateway port is refused at start as well as at registration, so a hand-edited pin cannot take it; every refusal names the port and the remedy and precedes the registry write; the field is additive under `schema_version: 1` and an omitted value never clears a stored pin.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-11T07:50:23.498Z todo → wip (system)
- 2026-12-11T07:53:23.004Z wip → testing (system)
- 2026-12-11T07:53:25.111Z testing → done (system)

