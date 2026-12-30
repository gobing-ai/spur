import { oc } from '@orpc/contract';
import { z } from 'zod';

// ─── Fleet snapshot (GET /project/fleet) + supervised process list (GET /processes) ───
// CONTRACT ONLY — both routes are served by raw Hono modules (server modules
// `health` and `processes`); these entries document their wire shapes so the
// generated OpenAPI covers them. Same pattern as the planning-event SSE stream.

/**
 * A fleet member's agent session (G66 / task 0897). `id` is the resume id and
 * is only present in `resume` mode — a `persistent` member's session IS its
 * live process, and `one-shot` has no continuity at all.
 */
export const memberSessionSchema = z.object({
    mode: z.enum(['persistent', 'resume', 'one-shot']),
    id: z.string().optional(),
});

/** Member session DTO inferred from the public schema. */
export type MemberSession = z.infer<typeof memberSessionSchema>;

/**
 * A fleet member's reported lifecycle state (G73 / task 1080): `blocked` means the
 * member is waiting on a human (a permission prompt), which makes it unavailable to
 * the dispatch strategy. `seq` is the hook's monotonic report sequence.
 */
export const memberLifecycleSchema = z.object({
    state: z.enum(['working', 'idle', 'blocked']),
    seq: z.number(),
    at: z.string(),
});

/** Member lifecycle DTO inferred from the public schema. */
export type MemberLifecycle = z.infer<typeof memberLifecycleSchema>;

/** One fleet member row in the project fleet snapshot. */
export const fleetMemberSchema = z.object({
    instanceId: z.string(),
    localId: z.string().optional(),
    role: z.string().optional(),
    executor: z.string(),
    model: z.string().optional(),
    a2a: z.string().optional(),
    a2aEnv: z.string().optional(),
    project: z.string().optional(),
    member: z.string().optional(),
    enabled: z.boolean(),
    writeCapable: z.boolean(),
    capabilityState: z.string(),
    session: memberSessionSchema.optional(),
    lifecycle: memberLifecycleSchema.optional(),
});

/** Project fleet snapshot (the wire shape of GET /project/fleet, 0840 + 0897). */
export const fleetSnapshotSchema = z.object({
    path: z.string().nullable(),
    enabled: z.boolean(),
    strategy: z
        .object({
            name: z.string(),
            version: z.number(),
        })
        .nullable(),
    orchestrator: z.object({
        state: z.enum(['bound-online', 'bound-offline', 'missing', 'unresolvable']),
        instanceId: z.string().optional(),
        holderId: z.string().optional(),
        reason: z.string().optional(),
    }),
    members: z.array(fleetMemberSchema),
    capacity: z.object({
        total: z.number(),
        enabled: z.number(),
        writeCapable: z.number(),
        missing: z.array(z.string()),
    }),
});

/** Fleet snapshot response DTO. */
export type FleetSnapshot = z.infer<typeof fleetSnapshotSchema>;

/** One supervised process row of GET /processes. */
export const processEntrySchema = z.object({
    agentId: z.string(),
    pid: z.number().nullable(),
    status: z.enum(['running', 'stopped', 'exited', 'errored']),
    startedAt: z.string(),
    exitCode: z.number().nullable(),
    session: memberSessionSchema.optional(),
});

/** One ProcessRegistry execution row of GET /processes. */
export const processExecutionSchema = z.object({
    id: z.string(),
    label: z.string(),
    command: z.string(),
    args: z.array(z.string()),
    pid: z.number().nullable(),
    status: z.string(),
    startedAt: z.string(),
    exitedAt: z.string().nullable(),
    exitCode: z.number().nullable(),
    source: z.string(),
    agentId: z.string().nullable(),
});

/** Supervised process list (the wire shape of GET /processes). */
export const processListResponseSchema = z.object({
    processes: z.array(processEntrySchema),
    count: z.number(),
    executions: z.array(processExecutionSchema),
    executionsCount: z.number(),
});

/** Process list response DTO. */
export type ProcessListResponse = z.infer<typeof processListResponseSchema>;

/** One configured executor row in the fleet snapshot. */
export const configuredAgentExecutorSchema = z.object({
    name: z.string(),
    agent: z.string(),
    model: z.string().optional(),
    tier: z.string(),
    disabled: z.boolean(),
    disabledOwner: z.string().optional(),
    disabledReason: z.string().optional(),
    disabledSince: z.string().optional(),
    installed: z.boolean().optional(),
    usable: z.boolean().optional(),
    version: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
    elected: z.array(z.string()).optional(),
    executionCapabilities: z.record(z.string(), z.unknown()).optional(),
    sourceLayer: z.enum(['project', 'global']).optional(),
    sourcePath: z.string().optional(),
});

/** A single executor as reported in the project fleet snapshot. */
export type ConfiguredAgentExecutorDto = z.infer<typeof configuredAgentExecutorSchema>;

/** One pipeline stage row from the perspective of agent executors. */
export const configuredStageInfoSchema = z.object({
    id: z.string(),
    alias: z.string().optional(),
    description: z.string(),
    role: z.string(),
    tier: z.string(),
    skill: z.string().optional(),
    electedExecutor: z.string().nullable().optional(),
    candidateExecutors: z.array(z.string()).optional(),
});

/** Pipeline stage DTO from the perspective of agent executors. */
export type ConfiguredStageInfoDto = z.infer<typeof configuredStageInfoSchema>;

/** Request shape for toggling an executor's availability (ready / disabled). */
export const executorAvailabilityInputSchema = z.object({
    name: z.string(),
    disabled: z.boolean(),
    layer: z.enum(['project', 'global']).optional(),
});

/** Input for toggling an executor's availability; layer falls back to where the executor is declared (project when the request targets a project, else global). */
export type ExecutorAvailabilityInput = z.infer<typeof executorAvailabilityInputSchema>;

/** Response shape for updating an executor's availability. */
export const executorAvailabilityResponseSchema = z.object({
    ok: z.boolean(),
    status: z.enum(['updated', 'unchanged']),
    reason: z.string().optional(),
    targetLayer: z.enum(['project', 'global']).optional(),
    targetPath: z.string().optional(),
});

/** Result of toggling an executor's availability (ready/disabled) for a project. */
export type ExecutorAvailabilityResponse = z.infer<typeof executorAvailabilityResponseSchema>;

/** G95 1754: usage observation exposed on an assignment row (unknown is never zero). */
export const fleetAssignmentUsageSchema = z.object({
    status: z.enum(['fresh', 'unknown']),
    availableSlots: z.number().nullable(),
    unknownReason: z.string().nullable(),
    observedAt: z.number().nullable(),
    ageMs: z.number().nullable(),
});

/** G95 1753: one authorized artifact reference on an assignment (opaque, no storage path). */
export const fleetAssignmentEvidenceSchema = z.object({
    reference: z.string(),
    mediaType: z.string(),
    size: z.number(),
    digest: z.string(),
});

/** G95 1751/1752: one bounded attempt row for an assignment. */
export const fleetAssignmentAttemptSchema = z.object({
    attempt: z.number(),
    state: z.string(),
    outcome: z.string().nullable(),
});

/** One managed assignment row in the operator view (G95 1755). */
export const fleetAssignmentSchema = z.object({
    id: z.string(),
    threadId: z.string(),
    contextId: z.string(),
    deployment: z.string().nullable(),
    member: z.string(),
    parentAssignmentId: z.string().nullable(),
    wbs: z.string().nullable(),
    state: z.enum([
        'queued',
        'working',
        'waiting-input',
        'waiting-approval',
        'completed',
        'failed',
        'cancelled',
        'outcome-unknown',
    ]),
    approval: z.enum(['required', 'granted']).nullable(),
    cancellation: z.enum(['pending', 'confirmed']).nullable(),
    usage: fleetAssignmentUsageSchema,
    observationAgeMs: z.number().nullable(),
    failureReason: z.string().nullable(),
    evidence: z.array(fleetAssignmentEvidenceSchema),
    attempts: z.array(fleetAssignmentAttemptSchema),
    createdAt: z.number(),
});

/** G95 1755: assignment view query filters (visibility is applied before filtering/counts/pages). */
export const fleetAssignmentsQuerySchema = z.object({
    project: z.string().optional(),
    type: z.string().optional(),
    parent: z.string().optional(),
    provider: z.string().optional(),
    member: z.string().optional(),
    state: z.string().optional(),
    cursor: z.string().optional(),
});

/** G95 1755: assignment view response — authorized rows, per-state counts and a page cursor. */
export const fleetAssignmentsResponseSchema = z.object({
    project: z.string(),
    items: z.array(fleetAssignmentSchema),
    nextCursor: z.string().nullable(),
    counts: z.record(z.string(), z.number()),
});

/** Input for the operator assignment view; filters narrow the already-authorized set. */
export type FleetAssignmentsQuery = z.infer<typeof fleetAssignmentsQuerySchema>;

/** Operator assignment view response DTO. */
export type FleetAssignmentsResponse = z.infer<typeof fleetAssignmentsResponseSchema>;

/** One operator assignment row DTO. */
export type FleetAssignmentDto = z.infer<typeof fleetAssignmentSchema>;

/** Fleet snapshot contract — CONTRACT ONLY, served by the Hono health module. */

export const fleetContract = {
    snapshot: oc
        .route({
            method: 'GET',
            path: '/project/fleet',
            summary: 'Read the project fleet snapshot (declared roster + runtime session state)',
            tags: ['fleet'],
        })
        .output(fleetSnapshotSchema),
    setExecutorAvailability: oc
        .route({
            method: 'POST',
            path: '/project/executors/availability',
            summary: 'Toggle an executor availability state (Ready / Disabled) in project or global config',
            tags: ['fleet'],
        })
        .input(executorAvailabilityInputSchema)
        .output(executorAvailabilityResponseSchema),
    assignments: oc
        .route({
            method: 'GET',
            path: '/project/fleet/assignments',
            summary: 'Read authorized managed assignments for the operator view (G95 1755)',
            tags: ['fleet'],
        })
        .input(fleetAssignmentsQuerySchema)
        .output(fleetAssignmentsResponseSchema),
};

/** Supervised process list contract — CONTRACT ONLY, served by the Hono processes module. */
export const processesContract = {
    list: oc
        .route({
            method: 'GET',
            path: '/processes',
            summary: 'List supervised agent processes and registry executions',
            tags: ['processes'],
        })
        .output(processListResponseSchema),
};

/** Single configuration file metadata and raw contents. */
export const configFileSchema = z.object({
    path: z.string(),
    displayPath: z.string(),
    exists: z.boolean(),
    content: z.string(),
    sizeBytes: z.number(),
    updatedAt: z.string().nullable(),
});

/** Single configuration file DTO inferred from the public schema. */
export type ConfigFile = z.infer<typeof configFileSchema>;

/** Project and global configuration files response DTO. */
export const configFilesResponseSchema = z.object({
    global: configFileSchema,
    project: configFileSchema,
});

/** Configuration files response DTO inferred from the public schema. */
export type ConfigFilesResponse = z.infer<typeof configFilesResponseSchema>;

/** Configuration files read contract — served by Settings. */
export const configsContract = {
    get: oc
        .route({
            method: 'GET',
            path: '/project/configs',
            summary: 'Read Spur project and global configuration files with raw YAML content',
            tags: ['fleet'],
        })
        .output(configFilesResponseSchema),
};

/** Workflow definition item in the workflows listing. */
export const workflowDefinitionDtoSchema = z.object({
    name: z.string(),
    kind: z.string(),
    version: z.string().nullable(),
    description: z.string().nullable(),
    path: z.string(),
    source: z.enum(['project', 'registered', 'shared']),
    valid: z.boolean(),
    error: z.string().optional(),
    rawYaml: z.string(),
    mermaidDiagram: z.string(),
    /**
     * True only when the definition is valid AND its parsed `metadata.mcp.expose` is the boolean
     * `true` (1441 R2). Omitted means "declares no exposure" — a string `'true'` is not a declaration.
     */
    mcpExposureDeclared: z.boolean().optional(),
});

/** Workflow definition DTO inferred from the public schema. */
export type WorkflowDefinitionDto = z.infer<typeof workflowDefinitionDtoSchema>;

/** Workflows list response DTO. */
export const projectWorkflowsResponseSchema = z.object({
    workflows: z.array(workflowDefinitionDtoSchema),
    total: z.number(),
});

/** Workflows list response DTO inferred from the public schema. */
export type ProjectWorkflowsResponse = z.infer<typeof projectWorkflowsResponseSchema>;

/** Workflows read contract — served by Settings. */
export const workflowsContract = {
    list: oc
        .route({
            method: 'GET',
            path: '/project/workflows',
            summary: 'List registered and available Spur workflows with raw YAML and Mermaid diagram definitions',
            tags: ['fleet'],
        })
        .output(projectWorkflowsResponseSchema),
};
