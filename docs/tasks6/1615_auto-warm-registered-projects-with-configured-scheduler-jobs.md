---
schema_version: 1
name: Auto-warm registered projects with configured scheduler jobs on gateway startup
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.676Z
updated_at: "2026-12-17T23:29:43.607Z"
feature_id: A22
priority: P1
tags:
  - scheduler
  - gateway
  - reliability
estimate_hours: 3

---

## 1615. Auto-warm registered projects with configured scheduler jobs on gateway startup

### Background

Because the project gateway spawns per-project `spur self serve` processes lazily on first HTTP request, any registered project whose server stopped overnight (e.g. `spur-new` shutting down at 23:01 and not restarting until 08:30) misses all overnight cron ticks such as `daily-improvement-review` (05:00) and `database-daily-maintenance` (04:30).

**Refine corrections (2026-12-17)**
- **CRITICAL schema premise fix:** Verified `packages/config/src/index.ts:1390-1392` (`bootstrapSectionSchema`) ONLY declares `options` and `modules` — Zod strip-mode **silently strips `bootstrap.scheduler`** during `loadSpurConfig()`, so `GatewayDeps.loadProjectConfig(entry.path)` CANNOT observe `bootstrap.scheduler.jobs` today! → Task `1615` MUST extend `bootstrapSectionSchema` with a lightweight `scheduler` sub-schema (`enabled`, `jobs[]` — WITHOUT adding `@gobing-ai/ts-infra` to `packages/config/package.json`, enforced by `scheduler-jobs-schema.test.ts:79-94`), keep strict parity with hand-written `apps/cli/schemas/spur-config.schema.json:108-166` (NOTE: do NOT add `bootstrap.scheduler.timeoutMs` unless also added to `spur-config.schema.json` — parity gate `spur-config-schema-parity.test.ts:44-50`), and update `docs/design/server-contracts.md` §5.2.
- **Scheduler enabled gate:** Verified `config/config.example.yaml:35-49` ships `enabled: false` with non-empty `jobs` → MUST warm ONLY when `config?.bootstrap?.scheduler?.enabled === true && (config.bootstrap.scheduler.jobs?.length ?? 0) > 0` AND `isLocalHost(entry.host)`.
- **Pure handler seam (`createGatewayHandler`):** Verified 10+ unit tests call `createGatewayHandler(deps)` directly; firing background async work inside `createGatewayHandler` would leak promises and break tests (including `mcp-e2e.test.ts:452-487`) → export `createGatewayRuntime(deps)` returning `{ fetch, warmScheduledProjects }` sharing the internal `inFlight` Map (`project-gateway.ts:544,617-633`), keep `createGatewayHandler(deps)` pure (`return createGatewayRuntime(deps).fetch`), and call `void runtime.warmScheduledProjects()` ONLY in `startGateway` (`apps/server/src/gateway.ts:45-65`) AFTER `Bun.serve(...)` succeeds.
- **Event kind & T3 doc:** Add `'upstream.warm'` to `GatewayEventKind` (`project-gateway.ts:113-120`) instead of overloading request-level `'upstream.ensure'`, and update `docs/design/project-gateway.md` §4.3 (`:222-231`).

### Requirements

- [ ] R1. Extend `bootstrapSectionSchema` in `packages/config/src/index.ts:1390-1392` to preserve `bootstrap.scheduler` (`enabled?: boolean`, `jobs?: Array<{ name, command, cron?, intervalMinutes?, timeoutMs? }>`, zero `@gobing-ai/ts-infra` dependency in `packages/config/package.json`), keeping 100% parity with `apps/cli/schemas/spur-config.schema.json:108-166` and `shipped-config-alignment.test.ts`, and update `docs/design/server-contracts.md` §5.2.
- [ ] R2. Export `createGatewayRuntime(deps: GatewayDeps): { fetch, warmScheduledProjects }` from `packages/app/src/services/project-gateway.ts` (re-exported via `packages/app/src/index.ts`, with `createGatewayHandler(deps)` delegating cleanly to `.fetch`), where `warmScheduledProjects()` inspects local registered projects (`isLocalHost(entry.host)`), loads config via `deps.loadProjectConfig`, and warms (`ensureUpstream`, coalescing via the shared `inFlight` Map) ONLY projects where `bootstrap.scheduler.enabled === true` and `jobs.length > 0`; invoke `void runtime.warmScheduledProjects()` in `startGateway` (`apps/server/src/gateway.ts:45-65`) ONLY after `Bun.serve` binds.
- [ ] R3. Make startup auto-warming non-blocking, bounded-concurrency, and failure-isolated per project (catching `listProjects`, `loadProjectConfig`, and `ensureUpstream` failures independently), add `'upstream.warm'` to `GatewayEventKind` (`project-gateway.ts:113-120`) + `docs/design/project-gateway.md` §4.3, add regression tests in `packages/app/tests/services/project-gateway.test.ts`, `apps/server/tests/gateway.test.ts`, and `apps/cli/tests/config/`, and rebuild `apps/cli` bundle (`build:bundle` for embedded schemas).

**Out of scope / Non-goals:** Warming remote/non-local registry entries; warming projects with `bootstrap.scheduler.enabled !== true`; boot-time misfire catch-up inside `spur self serve` (owned by `1616`, which depends on `1615`).

### Acceptance Criteria

- [ ] AC1 — Gateway auto-warms registered projects with configured scheduler jobs on startup (req: R1, R2, R3)

### Q&A

- **Closed decision (1615-Q1):** Extend `bootstrapSectionSchema` in `packages/config/src/index.ts` (pure Zod, no `ts-infra` dependency) so `loadProjectConfig` preserves `bootstrap.scheduler` for both `1615` and `1616`.
- **Closed decision (1615-Q2):** Export `createGatewayRuntime` and trigger `warmScheduledProjects()` only from `startGateway` after `Bun.serve` binds, keeping `createGatewayHandler` side-effect-free for existing tests.

### Design

- **WHAT / WHY / WHERE:** Ensure gateway boot proactively starts project servers that host active cron schedules while keeping unscheduled projects lazy and `createGatewayHandler` pure.
- **Frozen names & types:**
  - `packages/config/src/index.ts`: `bootstrapSchedulerJobSchema` (`name: string`, `command: string`, `cron?: string`, `intervalMinutes?: number`, `timeoutMs?: number | null`), `bootstrapSchedulerSchema` (`enabled?: boolean`, `jobs?: bootstrapSchedulerJobSchema[]`), attached as `scheduler: bootstrapSchedulerSchema.optional()` on `bootstrapSectionSchema`.
  - `packages/app/src/services/project-gateway.ts`: `export interface GatewayRuntime { fetch: (req: Request) => Promise<Response>; warmScheduledProjects(): Promise<void>; }`, `export function createGatewayRuntime(deps: GatewayDeps): GatewayRuntime`.
  - `GatewayEventKind`: add `'upstream.warm'` (fields: `outcome: 'ok' | 'failed'`, `ms`, `name`, `prefix`, `reason?`).
- **Algorithm / Precedence:**
  1. `startGateway` calls `const runtime = createGatewayRuntime(withGatewayMcp(options.deps, options.mcp))`, binds `Bun.serve` (failing fast on `EADDRINUSE` before warming anything), then fires `void runtime.warmScheduledProjects()`.
  2. `warmScheduledProjects()`: if `!deps.loadProjectConfig`, return immediately. Call `deps.listProjects()` (caught; log/return on error), filter to `isLocalHost(entry.host)`. For each local entry (bounded concurrency, e.g. 4), load config (`try/catch`), check `cfg?.bootstrap?.scheduler?.enabled === true && (cfg.bootstrap.scheduler.jobs?.length ?? 0) > 0`, then call the runtime's shared `ensureUpstream(entry)` (reusing `inFlight` Map so concurrent HTTP requests coalesce) and emit `upstream.warm` (`ok` or `failed`).
- **Anti-patterns (do NOT implement):** Do NOT add `@gobing-ai/ts-infra` to `packages/config/package.json` (`scheduler-jobs-schema.test.ts:79-94` fails); do NOT add `bootstrap.scheduler.timeoutMs` to Zod without matching `spur-config.schema.json` (`spur-config-schema-parity.test.ts`); do NOT call `warmScheduledProjects()` inside `createGatewayHandler(deps)`; do NOT warm projects with `enabled: false`.
- **Primary file targets:** `packages/config/src/index.ts`, `apps/cli/schemas/spur-config.schema.json`, `packages/app/src/services/project-gateway.ts`, `packages/app/src/index.ts`, `apps/server/src/gateway.ts`, `docs/design/project-gateway.md`, `docs/design/server-contracts.md`, `packages/app/tests/services/project-gateway.test.ts`, `apps/server/tests/gateway.test.ts`, `apps/cli/tests/config/{scheduler-jobs-schema,spur-config-schema-parity,shipped-config-alignment}.test.ts`.
- **Handoff to dependents:** `1616` depends on `1615`'s `bootstrapSchedulerJobSchema` to add `misfireWindowMs`.

### Plan

- [ ] R1: Add lightweight `bootstrap.scheduler` schema to `bootstrapSectionSchema` in `packages/config/src/index.ts` (matching `apps/cli/schemas/spur-config.schema.json:108-166`, zero `ts-infra` dep) and update `docs/design/server-contracts.md` §5.2; verify all 3 config-schema parity tests.
- [ ] R2/R3: Write failing tests in `packages/app/tests/services/project-gateway.test.ts` and `apps/server/tests/gateway.test.ts` covering: scheduled (`enabled: true`) local project auto-warms, `enabled: false` / empty-jobs / remote projects stay lazy, mid-warm HTTP request coalesces on `inFlight`, per-project failure isolates cleanly with `upstream.warm` event, and `EADDRINUSE` binds before warming.
- [ ] R2/R3: Implement `createGatewayRuntime` + `'upstream.warm'` in `packages/app/src/services/project-gateway.ts`, export in `packages/app/src/index.ts`, wire in `apps/server/src/gateway.ts`, and update `docs/design/project-gateway.md` §4.3.
- [ ] Rebuild `apps/cli` bundle (`build:bundle`) and run `packages/app/tests/services/project-gateway*.test.ts`, `apps/server/tests/{gateway,mcp-e2e}.test.ts`, and `apps/cli/tests/config/`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
