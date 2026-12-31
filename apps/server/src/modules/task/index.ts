import { taskReaderResponseSchema } from '@gobing-ai/spur-contracts';
import { normalizeTaskStatusSafe } from '@gobing-ai/spur-domain/schema';
import type { Hono } from 'hono';
import type { ServerContext } from '../../context';
import type { ServerModule } from '../types';
import { createTaskHandlers } from './handlers';

/** The full task API remains on oRPC. Restricted callers receive only the explicit projection. */
export const taskModule: ServerModule = {
    name: 'task',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        if (!ctx) return;
        app.get('/api/tasks', async (c, next) => {
            if (!c.get('taskReader')) return next();
            const tasks = await ctx.taskService().list({});
            c.header('Cache-Control', 'private, no-store');
            return c.json(
                taskReaderResponseSchema.parse({
                    ok: true,
                    data: tasks.map(({ wbs, name, status }) => ({
                        wbs,
                        name,
                        status: normalizeTaskStatusSafe(status),
                    })),
                }),
            );
        });
    },
};

/** Re-export handler factory for router composition. */
export { createTaskHandlers };
