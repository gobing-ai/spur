import { featureReaderResponseSchema } from '@gobing-ai/spur-contracts';
import { normalizeFeatureStatus } from '@gobing-ai/spur-domain/schema';
import type { Hono } from 'hono';
import type { ServerContext } from '../../context';
import type { ServerModule } from '../types';
import { createFeatureHandlers } from './handlers';

/**
 * Feature domain module — mounts the feature oRPC handler sub-tree.
 *
 * Same pattern as taskModule: handler creation lives in `handlers.ts`,
 * oRPC wiring in `router.ts`, and this module exists for registry
 * discovery and testability.
 */
export const featureModule: ServerModule = {
    name: 'feature',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        if (!ctx) return;
        app.get('/api/features/summary', async (c) => {
            if (!c.get('summaryReader')) return c.body(null, 403);
            const rows = await ctx.featureService().list();
            if (rows.length > 500) return c.body(null, 413);
            const result = featureReaderResponseSchema.parse({
                ok: true,
                data: rows.map(({ id, name, status }) => ({ id, name, status: normalizeFeatureStatus(status) })),
            });
            const json = JSON.stringify(result);
            if (new TextEncoder().encode(json).length > 128 * 1024) return c.body(null, 413);
            return c.body(json, 200, { 'Content-Type': 'application/json' });
        });
    },
};

/** Re-export handler factory for router composition. */
export { createFeatureHandlers };
