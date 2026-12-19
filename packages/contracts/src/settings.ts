import { oc } from '@orpc/contract';
import { z } from 'zod';

/** One effective config value with the layer that wins for it (default < global < project < env). */
export const effectiveRowSchema = z.object({
    key: z.string(),
    value: z.string(),
    layer: z.enum(['default', 'global', 'project', 'env']),
    envVar: z.string().optional(),
});

/** Effective config row DTO. */
export type EffectiveRow = z.infer<typeof effectiveRowSchema>;

/** Response of `settings.effectiveConfig` — rows sorted by key. */
export const effectiveConfigResponseSchema = z.object({ rows: z.array(effectiveRowSchema) });

/** Effective config response DTO. */
export type EffectiveConfigResponse = z.infer<typeof effectiveConfigResponseSchema>;

/** One runtime fact shown in the General tab grid. */
export const generalFieldSchema = z.object({ label: z.string(), value: z.string() });

/** Runtime field DTO. */
export type GeneralField = z.infer<typeof generalFieldSchema>;

/** One external dependency probe row. */
export const dependencySchema = z.object({
    name: z.string(),
    role: z.enum(['required', 'optional']),
    state: z.enum(['ready', 'outdated', 'missing', 'unavailable']),
    version: z.string().nullable(),
    minimum: z.string().nullable(),
    path: z.string().nullable(),
    fix: z.string().nullable(),
});

/** Dependency DTO. */
export type Dependency = z.infer<typeof dependencySchema>;

/** Env var categories shown in the General tab (internal entries are collapsed). */
export const envVarCategorySchema = z.enum([
    'server',
    'gateway',
    'a2a',
    'mcp',
    'config',
    'quality',
    'telemetry',
    'internal',
]);

/** One registered Spur environment variable; `value` is always null for secrets. */
export const envVarSchema = z.object({
    name: z.string(),
    category: envVarCategorySchema,
    purpose: z.string(),
    set: z.boolean(),
    secret: z.boolean(),
    value: z.string().nullable(),
    length: z.number().nullable(),
    origin: z.string().nullable(),
    default: z.string().nullable(),
});

/** Env var DTO. */
export type EnvVar = z.infer<typeof envVarSchema>;

/** Response of `settings.general` — runtime grid, dependency rows, env var rows. */
export const generalResponseSchema = z.object({
    runtime: z.array(generalFieldSchema),
    paths: z
        .array(
            z.object({
                label: z.string(),
                path: z.string(),
                scope: z.enum(['global', 'project', 'shared', 'registered']),
                exists: z.boolean(),
            }),
        )
        .optional(),
    dependencies: z.array(dependencySchema),
    envVars: z.array(envVarSchema),
});

/** General tab response DTO. */
export type GeneralResponse = z.infer<typeof generalResponseSchema>;

/** Shared readiness card envelope (CLI --json and Board Settings Status tab). */
export const nounStatusSchema = z.object({
    schemaVersion: z.literal(1),
    noun: z.string(),
    title: z.string(),
    command: z.string(),
    scope: z.enum(['machine', 'project', 'both']),
    state: z.enum(['ready', 'degraded', 'missing', 'unavailable', 'not-applicable', 'error']),
    summary: z.string(),
    metrics: z.array(
        z.object({
            label: z.string(),
            value: z.string(),
            tone: z.enum(['neutral', 'success', 'warning', 'error', 'info']).default('neutral'),
        }),
    ),
    remedy: z.object({ command: z.string(), note: z.string().optional() }).nullable(),
    link: z.string().nullable(),
    source: z.string(),
    durationMs: z.number().nullable(),
});

/** Readiness card DTO. */
export type NounStatus = z.infer<typeof nounStatusSchema>;

/** Response of `settings.status` — one card per readiness source. */
export const statusResponseSchema = z.object({
    cards: z.array(nounStatusSchema),
    generatedAt: z.string(),
    partial: z.boolean(),
});

/** Status tab response DTO. */
export type StatusResponse = z.infer<typeof statusResponseSchema>;

/** One answer option of a decision catalog entry. */
export const catalogAnswerSchema = z.object({
    value: z.string(),
    criteria: z.string().nullable(),
    fallback: z.boolean(),
});

/** One decision declared by a catalog file. */
export const catalogDecisionSchema = z.object({
    id: z.string(),
    type: z.string(),
    question: z.string(),
    answers: z.array(catalogAnswerSchema),
    parameters: z.record(z.string(), z.unknown()),
    makerInstructions: z.string().nullable(),
    minConfidence: z.number().nullable(),
});

/** One winning decision catalog file with its raw YAML. */
export const catalogFileSchema = z.object({
    file: z.string(),
    path: z.string(),
    layer: z.enum(['project', 'registered', 'shared']),
    defaults: z.record(z.string(), z.unknown()),
    rawYaml: z.string(),
    decisions: z.array(catalogDecisionSchema),
});

/** Catalog file DTO. */
export type CatalogFile = z.infer<typeof catalogFileSchema>;

/** Decisions tab response DTO. */
export const decisionsResponseSchema = z.object({
    files: z.array(catalogFileSchema),
    loadErrors: z.array(z.object({ layer: z.string(), path: z.string(), message: z.string() })),
    duplicateIds: z.array(z.object({ id: z.string(), sources: z.array(z.string()) })),
});

/** Decisions tab response type. */
export type DecisionsResponse = z.infer<typeof decisionsResponseSchema>;

/** Reliability summary for one decision (`{ samples: 0 }` when the ledger has no rows). */
export const decisionReliabilityResponseSchema = z.object({
    samples: z.number().int().nonnegative(),
    acceptedRate: z.number().optional(),
    fallbackRate: z.number().optional(),
    p50Ms: z.number().nullable().optional(),
});

/** Decision reliability DTO. */
export type DecisionReliabilityResponse = z.infer<typeof decisionReliabilityResponseSchema>;

/** Read-only Board Settings procedures (A86). */
export const settingsContract = {
    general: oc
        .route({
            method: 'GET',
            path: '/project/settings/general',
            summary: 'Read General tab runtime, dependency and env var data',
            tags: ['board'],
        })
        .output(generalResponseSchema),
    status: oc
        .route({
            method: 'GET',
            path: '/project/settings/status',
            summary: 'Read Status tab readiness cards',
            tags: ['board'],
        })
        .output(statusResponseSchema),
    decisions: oc
        .route({
            method: 'GET',
            path: '/project/settings/decisions',
            summary: 'Browse the resolved decision catalog read-only',
            tags: ['board'],
        })
        .output(decisionsResponseSchema),
    decisionReliability: oc
        .route({
            method: 'GET',
            path: '/project/settings/decisions/{id}/reliability',
            summary: 'Read recorded maker reliability for one decision',
            tags: ['board'],
        })
        .input(z.object({ id: z.string().min(1) }))
        .output(decisionReliabilityResponseSchema),
    effectiveConfig: oc
        .route({
            method: 'GET',
            path: '/project/settings/config/effective',
            summary: 'List effective config values with their winning layer',
            tags: ['board'],
        })
        .output(effectiveConfigResponseSchema),
};
