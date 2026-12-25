import type { Hono } from 'hono';
import type { ServerContext } from '../context';
import { a2aModule } from './a2a';
import { boardModule } from './board';
import { commandsModule } from './commands';
import { databaseModule } from './database';
import { eventsModule } from './events';
import { featureModule } from './feature';
import { healthModule } from './health';
import { historyModule } from './history';
import { integrationsModule } from './integrations';
import { jobsModule } from './jobs';
import { mcpModule } from './mcp';
import { observabilityModule } from './observability';
import { processesModule } from './processes';
import { runsModule } from './runs';
import { sessionModule } from './session';
import { taskModule } from './task';
import type { ServerModule } from './types';

/**
 * Built-in modules registered in deterministic order.
 *
 * Health comes first (reference module). Task and feature modules are
 * registered for discovery + testability; their actual oRPC procedure
 * wiring lives in the global router (router.ts).
 *
 * Order is load-bearing for the route-resolution timeline
 * (explicit routes before wildcard mounts), but modules are
 * self-contained — no module depends on another being mounted first.
 */
/** Every built-in module, in mount order — exported below for registry assertions. */
const builtins: ServerModule[] = [
    healthModule,
    sessionModule,
    boardModule,
    taskModule,
    featureModule,
    eventsModule,
    jobsModule,
    processesModule,
    observabilityModule,
    runsModule,
    historyModule,
    commandsModule,
    databaseModule,
    // Integrations status/usage (feature A82): registered unconditionally, because "off" is an answer.
    integrationsModule,
    // A2A listener (feature G9): mounts nothing unless `server.a2a.enabled` is on (R1).
    a2aModule,
    // Embedded MCP endpoint (feature B9): mounts nothing unless `server.mcp.enabled` is on.
    mcpModule,
];

/**
 * Mount every built-in module on the Hono app.
 *
 * Each `mount()` is wrapped in a try/catch so a broken built-in
 * aborts startup with a clear `Failed to mount server module '<name>'`
 * message — the server never serves a half-mounted API.
 */
export function registerModules(app: Hono, ctx: ServerContext | undefined, modules: ServerModule[] = builtins): void {
    for (const mod of modules) {
        try {
            mod.mount(app, ctx);
        } catch (err) {
            throw new Error(`Failed to mount server module '${mod.name}': ${String(err)}`);
        }
    }
}

export { builtins };
