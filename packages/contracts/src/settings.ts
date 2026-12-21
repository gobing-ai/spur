import { oc } from '@orpc/contract';
import { z } from 'zod';
import { configsContract, workflowsContract } from './fleet';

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

/**
 * The ten public CLI nouns that own a `status` leaf, in `spur --help` order (feature A861).
 * The Settings Status tab renders exactly one dedicated card per entry, in this order.
 */
export const PUBLIC_STATUS_NOUNS = [
    'agent',
    'builder',
    'decision',
    'feature',
    'history',
    'projects',
    'rule',
    'self',
    'task',
    'workflow',
] as const;

/** One public status noun id (feature A861). */
export type StatusNoun = (typeof PUBLIC_STATUS_NOUNS)[number];

/** Zod enum for a public status noun. */
export const statusNounSchema = z.enum(PUBLIC_STATUS_NOUNS);

/** Whether a ledger-backed detail section could actually be read. */
export const nounEvidenceStateSchema = z.enum(['available', 'empty', 'unavailable']);

/** Evidence availability DTO. */
export type NounEvidenceState = z.infer<typeof nounEvidenceStateSchema>;

/** Release readiness verdict for the builder noun. */
export const builderReadinessSchema = z.enum(['ready', 'degraded', 'missing', 'not-applicable']);

/** One observed agent row inside the agent card details. */
export const agentStatusRowSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    type: z.string().nullable(),
    status: z.enum(['running', 'stopped', 'errored', 'unknown']),
    pid: z.number().int().nullable(),
    session: z.object({ mode: z.string(), id: z.string().optional() }).nullable(),
});

/** Typed agent details. */
export const agentStatusDetailsSchema = z.object({
    kind: z.literal('agent'),
    declared: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    stopped: z.number().int().nonnegative(),
    observed: z.enum(['available', 'unavailable']),
    agents: z.array(agentStatusRowSchema),
});

/** Typed builder details. */
export const builderStatusDetailsSchema = z.object({
    kind: z.literal('builder'),
    branch: z.string().nullable(),
    dirty: z.boolean().nullable(),
    packageName: z.string().nullable(),
    version: z.string().nullable(),
    taggedAtHead: z.boolean().nullable(),
    ahead: z.number().int().nonnegative().nullable(),
    behind: z.number().int().nonnegative().nullable(),
    releaseReadiness: builderReadinessSchema,
});

/** Retained ledger evidence as exposed for one decision or maker (null when unavailable). */
export const decisionEvidenceSchema = z.object({
    recorded: z.number().int().nonnegative(),
    accepted: z.number().int().nonnegative(),
    lastSeen: z.string().nullable(),
});

/** One maker row inside the decision card details. */
export const decisionMakerRowSchema = z.object({
    name: z.string(),
    registered: z.boolean(),
    /** Static prerequisites satisfied (`staticConfigured` from `DecisionMakerRegistry.configured()`), matching `spur decision status`. */
    configured: z.boolean(),
    /** Config keys naming this maker (`decisions.maker`, `decisions.makers.<id>`). */
    configuredBy: z.array(z.string()).optional(),
    /** Prerequisite guidance names/notes from `DecisionService.status().makerCapabilities`. */
    requirements: z.array(z.string()).optional(),
    serves: z.array(z.string()),
    samples: z.number().int().nonnegative().nullable(),
    acceptedRate: z.number().nullable(),
    fallbackRate: z.number().nullable(),
    lastSeen: z.string().nullable(),
});

/** One decision row inside the decision card details (legacy CLI overlay projection). */
export const decisionRowSchema = z.object({
    id: z.string(),
    type: z.string(),
    registered: z.boolean(),
    ok: z.boolean(),
    maker: z.string(),
    makers: z.array(z.string()).optional(),
    source: z.string(),
    minConfidence: z.number(),
    layer: z.string(),
    evidence: decisionEvidenceSchema.nullable(),
});

/** Typed decision details. */
export const decisionStatusDetailsSchema = z.object({
    kind: z.literal('decision'),
    decisions: z.number().int().nonnegative().nullable(),
    makers: z.number().int().nonnegative().nullable(),
    configuredMakers: z.number().int().nonnegative().nullable(),
    /** Count of makers actively serving at least one decision (`serves.length > 0`). */
    assignedMakers: z.number().int().nonnegative().nullable().optional(),
    evidenceState: nounEvidenceStateSchema,
    evidenceWindow: z.object({ since: z.string().nullable(), basis: z.literal('retained-ledger') }).nullable(),
    makerRows: z.array(decisionMakerRowSchema),
    decisionRows: z.array(decisionRowSchema),
    catalogLayers: z.object({
        project: z.number().int().nonnegative(),
        registered: z.number().int().nonnegative(),
        shared: z.number().int().nonnegative(),
    }),
});

/** Typed feature details. */
export const featureStatusDetailsSchema = z.object({
    kind: z.literal('feature'),
    total: z.number().int().nonnegative(),
    byStatus: z.record(z.string(), z.number().int().nonnegative()),
    active: z.number().int().nonnegative(),
    verifying: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    evidenceState: nounEvidenceStateSchema,
});

/** One history source row. */
export const historySourceRowSchema = z.object({
    id: z.string(),
    importedFiles: z.number().int().nonnegative().nullable(),
});

/** Typed history details. */
export const historyStatusDetailsSchema = z.object({
    kind: z.literal('history'),
    evidenceState: nounEvidenceStateSchema,
    sources: z.array(historySourceRowSchema),
    lastImportedAt: z.string().nullable(),
});

/** Typed projects details (machine registry + selected project). */
export const projectsStatusDetailsSchema = z.object({
    kind: z.literal('projects'),
    registered: z.number().int().nonnegative().nullable(),
    local: z.number().int().nonnegative().nullable(),
    remote: z.number().int().nonnegative().nullable(),
    running: z.number().int().nonnegative().nullable(),
    gateway: z.enum(['ready', 'degraded', 'not-applicable', 'unavailable']),
    selected: z
        .object({
            name: z.string(),
            prefix: z.string().nullable(),
            port: z.number().int().nullable(),
            state: z.enum(['running', 'stopped', 'unreachable', 'unknown']),
        })
        .nullable(),
});

/** Typed rule details. */
export const ruleStatusDetailsSchema = z.object({
    kind: z.literal('rule'),
    ruleFiles: z.number().int().nonnegative(),
    presets: z.number().int().nonnegative(),
    enabledRules: z.number().int().nonnegative(),
    evidenceState: nounEvidenceStateSchema,
    latestRun: z
        .object({
            status: z.string(),
            findingCount: z.number().int().nonnegative(),
            timestamp: z.string().nullable(),
        })
        .nullable(),
});

/** One self section summary inside the single self card. */
export const selfSectionStatusSchema = z.object({
    key: z.string(),
    state: z.enum(['ready', 'degraded', 'missing', 'unavailable', 'not-applicable', 'error']),
    scope: z.enum(['machine', 'project']),
    message: z.string(),
});

/** Typed self details. */
export const selfStatusDetailsSchema = z.object({
    kind: z.literal('self'),
    overallState: z.enum(['ready', 'degraded', 'missing']),
    sections: z.array(selfSectionStatusSchema),
    git: z.object({
        root: z.string().nullable(),
        branch: z.string().nullable(),
        dirty: z.boolean(),
    }),
    daemon: z
        .object({
            installed: z.boolean(),
            loaded: z.boolean(),
            pid: z.number().int().nullable(),
            gateway: z.enum(['on', 'off', 'unknown']),
        })
        .nullable(),
});

/** Typed task details. */
export const taskStatusDetailsSchema = z.object({
    kind: z.literal('task'),
    total: z.number().int().nonnegative(),
    byStatus: z.record(z.string(), z.number().int().nonnegative()),
    ready: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    folders: z.array(z.object({ label: z.string(), count: z.number().int().nonnegative() })),
});

/** Typed workflow details. */
export const workflowStatusDetailsSchema = z.object({
    kind: z.literal('workflow'),
    total: z.number().int().nonnegative(),
    valid: z.number().int().nonnegative(),
    invalid: z.number().int().nonnegative(),
    byLayer: z.record(z.string(), z.number().int().nonnegative()),
    evidenceState: nounEvidenceStateSchema,
    latestRun: z.object({ name: z.string(), state: z.string(), time: z.string().nullable() }).nullable(),
});

/** Discriminated union of every noun-specific details payload. */
export const nounStatusDetailsSchema = z.discriminatedUnion('kind', [
    agentStatusDetailsSchema,
    builderStatusDetailsSchema,
    decisionStatusDetailsSchema,
    featureStatusDetailsSchema,
    historyStatusDetailsSchema,
    projectsStatusDetailsSchema,
    ruleStatusDetailsSchema,
    selfStatusDetailsSchema,
    taskStatusDetailsSchema,
    workflowStatusDetailsSchema,
]);

/** Noun details DTO. */
export type NounStatusDetails = z.infer<typeof nounStatusDetailsSchema>;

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
    /** Typed noun-specific detail payload (additive, feature A861). */
    details: nounStatusDetailsSchema.optional(),
});

/** Readiness card DTO. */
export type NounStatus = z.infer<typeof nounStatusSchema>;

/** Response of `settings.status` — one card per readiness source. */
export const statusResponseSchema = z.object({
    cards: z.array(nounStatusSchema),
    generatedAt: z.string(),
    partial: z.boolean(),
    /** Short digest of the served project root so a CLI can confirm identity before trusting the cards. */
    projectId: z.string().optional(),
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
    configs: configsContract.get,
    workflows: workflowsContract.list,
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
