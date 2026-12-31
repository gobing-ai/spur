import { TASK_STATUSES, TASK_TYPES, TASK_VARIANTS } from '@gobing-ai/spur-domain/schema';
import { oc } from '@orpc/contract';
import { z } from 'zod';
import { apiSuccessSchema } from './shared';

// ─── DTOs ───────────────────────────────────────────────────────────────────

/** Summary row returned in task lists. */
export const taskSummarySchema = z.object({
    wbs: z.string().regex(/^\d{4}$/),
    name: z.string().min(1),
    status: z.enum(TASK_STATUSES),
    // Free-form: the corpus mixes P0–P3 with high/medium/low; pass the raw value through.
    priority: z.string().optional(),
    featureId: z.string().nullable().optional(),
    parentWbs: z
        .string()
        .regex(/^\d{4}$/)
        .nullable()
        .optional(),
    type: z.enum(TASK_TYPES).optional(),
    template: z.string().optional(),
    estimateHours: z.number().optional(),
    dependencyCount: z.number().optional(),
    filePath: z.string(),
    updatedAt: z.string().optional(),
});

/** Task list response: `{ ok: true, data: TaskSummary[] }`. */
export const taskListResponseSchema = apiSuccessSchema(z.array(taskSummarySchema));

/** Task list query input. */
export const taskListInputSchema = z.object({
    folder: z.string().optional(),
    status: z.string().optional(),
    parent: z.string().optional(),
});

/** Task detail response. */
export const taskShowResponseSchema = apiSuccessSchema(
    z.object({
        wbs: z.string(),
        name: z.string(),
        status: z.enum(TASK_STATUSES),
        frontmatter: z.record(z.string(), z.unknown()),
        content: z.string(),
        filePath: z.string(),
    }),
);

/** Show-task path-param input (required for oRPC OpenAPI compact mode). */
export const taskShowInputSchema = z.object({
    wbs: z.string().regex(/^\d{4}$/),
});

/** Create-task input. */
export const taskCreateInputSchema = z.object({
    title: z.string().min(1),
    featureId: z.string().optional(),
    parentWbs: z
        .string()
        .regex(/^\d{4}$/)
        .optional(),
    folder: z.string().optional(),
    template: z.enum(TASK_VARIANTS).optional(),
});

/** Create-task response: `{ ok: true, data: { wbs, filePath } }`. */
export const taskCreateResponseSchema = apiSuccessSchema(
    z.object({
        wbs: z.string(),
        filePath: z.string(),
    }),
);

/** Transition-task input. */
export const taskTransitionInputSchema = z.object({
    wbs: z.string().regex(/^\d{4}$/),
    toStatus: z.enum(TASK_STATUSES),
    actor: z.string().optional(),
});

/** Transition-task response. */
export const taskTransitionResponseSchema = apiSuccessSchema(
    z.object({
        wbs: z.string(),
        status: z.enum(TASK_STATUSES),
    }),
);

/** Body-update input (PATCH /tasks/{wbs}/body). */
export const taskBodyUpdateInputSchema = z.object({
    wbs: z.string().regex(/^\d{4}$/),
    body: z.string(),
    actor: z.string().optional(),
});

/** Body-update response: `{ ok: true, data: { wbs, filePath } }`. */
export const taskBodyUpdateResponseSchema = apiSuccessSchema(
    z.object({
        wbs: z.string(),
        filePath: z.string(),
    }),
);

/** Agent channels accepted by task workflow actions. */
export const taskActionChannelSchema = z.enum([
    'claude',
    'codex',
    'gemini',
    'pi',
    'opencode',
    'antigravity',
    'openclaw',
]);

/** Supported task workflow action names. */
export const taskActionNameSchema = z.enum(['refine', 'plan', 'run', 'verify', 'decompose', 'evaluate']);

/** Action input (POST /tasks/{wbs}/actions). */
export const taskActionInputSchema = z.object({
    wbs: z.string().regex(/^\d{4}$/),
    action: taskActionNameSchema,
    channel: taskActionChannelSchema.optional(),
    skipDeps: z.boolean().optional(),
});

/** Action response: `{ ok: true, data: { runId, action, status } }`. */
export const taskActionResponseSchema = apiSuccessSchema(
    z.object({
        runId: z.string(),
        action: z.string(),
        status: z.literal('queued'),
    }),
);

/** Task folder entry — a configured task folder from .spur/config.yaml (tasks.folders). */
export const taskFolderSchema = z.object({
    path: z.string(),
    label: z.string().optional(),
});

/**
 * Folders response: `{ ok: true, data: TaskFolder[], activeFolder }`.
 *
 * `data` carries every configured folder in declaration order; `activeFolder` is the
 * one `.spur/config.yaml` marks active (`tasks.active`). The client selects by
 * `activeFolder` rather than guessing position — declaration order ≠ active order.
 */
export const taskFoldersResponseSchema = apiSuccessSchema(z.array(taskFolderSchema)).extend({
    activeFolder: z.string().optional(),
});

/** Additive readiness projection; task.list keeps its existing successful payload. */
export const taskReadinessResponseSchema = apiSuccessSchema(
    z.object({
        tasks: z.array(
            z.object({
                wbs: z.string(),
                state: z.enum(['ready', 'blocked', 'not-startable']),
                reasons: z.array(
                    z.object({ code: z.string(), message: z.string(), relatedWbs: z.string().optional() }),
                ),
                nextAction: z.object({ kind: z.literal('run-task'), wbs: z.string(), command: z.string() }).nullable(),
            }),
        ),
        pausedRuns: z.array(z.object({ runId: z.string(), wbs: z.string() })),
        diagnostics: z.array(z.object({ path: z.string(), message: z.string() })),
    }),
);
/** Wire payload for the task readiness read. */
export type TaskReadinessResponse = z.infer<typeof taskReadinessResponseSchema>;

const taskListRoute = oc
    .route({
        method: 'GET',
        path: '/tasks',
        summary: 'List tasks',
        description:
            'A tasks:read bearer accepts no query parameters and returns only wbs, name and status per row. General API credentials receive the full task list.',
        tags: ['task'],
    })
    .input(taskListInputSchema);

/** The raw bearer projection shares the path with the typed Board procedure. */
export const taskReaderResponseSchema = apiSuccessSchema(
    z.array(taskSummarySchema.pick({ wbs: true, name: true, status: true }).strict()),
);
/** OpenAPI describes both wire shapes while typed Board clients retain the full list response. */
export const taskListHttpContract = taskListRoute.output(taskListResponseSchema.or(taskReaderResponseSchema));

/** oRPC contract for the task domain — list, show, create, transition, body. */
export const taskContract = {
    readiness: oc
        .route({ method: 'GET', path: '/tasks/readiness', summary: 'Explain planning readiness', tags: ['task'] })
        .input(z.object({ folder: z.string().optional() }))
        .output(taskReadinessResponseSchema),
    list: taskListRoute.output(taskListResponseSchema),

    folders: oc
        .route({
            method: 'GET',
            path: '/tasks/folders',
            summary: 'List configured task folders',
            tags: ['task'],
        })
        .output(taskFoldersResponseSchema),
    show: oc
        .route({
            method: 'GET',
            path: '/tasks/{wbs}',
            summary: 'Show task detail',
            tags: ['task'],
        })
        .input(taskShowInputSchema)
        .output(taskShowResponseSchema),

    create: oc
        .route({
            method: 'POST',
            path: '/tasks',
            summary: 'Create a task',
            tags: ['task'],
        })
        .input(taskCreateInputSchema)
        .output(taskCreateResponseSchema),

    transition: oc
        .route({
            method: 'PATCH',
            path: '/tasks/{wbs}/status',
            summary: 'Transition task status',
            tags: ['task'],
        })
        .input(taskTransitionInputSchema)
        .output(taskTransitionResponseSchema),

    body: oc
        .route({
            method: 'PATCH',
            path: '/tasks/{wbs}/body',
            summary: 'Update task body',
            tags: ['task'],
        })
        .input(taskBodyUpdateInputSchema)
        .output(taskBodyUpdateResponseSchema),

    action: oc
        .route({
            method: 'POST',
            path: '/tasks/{wbs}/actions',
            summary: 'Run a task action',
            tags: ['task'],
        })
        .input(taskActionInputSchema)
        .output(taskActionResponseSchema),
};
