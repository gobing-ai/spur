import { oc } from '@orpc/contract';
import { z } from 'zod';

// ─── Workflow run progress projection (task 1069 / feature E72 R5) ───
// Zod mirror of `WorkflowProgressProjection` in spur-app
// (`packages/app/src/workflow/progress-projection.ts`). Field-for-field parity
// is guarded by the bidirectional assignability assertions in
// `apps/server/tests/modules/runs/index.test.ts`.

/** One recorded execution attempt of a workflow action. */
export const workflowActionAttemptSchema = z.object({
    actionRunId: z.string(),
    status: z.string(),
    ok: z.boolean().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    /** Who reported `durationMs` (task 1070 / feature E72 R8): inline host rows are
     * `host-reported`, engine/legacy rows are `unknown`. */
    provenance: z.enum(['host-reported', 'unknown']),
    /** True only for a `host-reported` attempt whose duration the host estimated. */
    estimated: z.boolean(),
});

/** Progress record for one action declared on a workflow state. */
export const workflowActionProgressSchema = z.object({
    actionKey: z.string(),
    kind: z.string(),
    stateEffect: z.enum(['read', 'write', 'may-write']),
    evidenceEffect: z.enum(['none', 'write']),
    status: z.enum(['pending', 'running', 'passed', 'failed', 'skipped', 'ambiguous']),
    attempts: z.array(workflowActionAttemptSchema),
});

/** Progress record for a single workflow state visit. */
export const workflowStateProgressSchema = z.object({
    state: z.string(),
    visit: z.number(),
    status: z.enum(['pending', 'running', 'passed', 'failed', 'skipped']),
    actions: z.array(workflowActionProgressSchema),
});

/** One chronological transition event. */
export const workflowTransitionProgressSchema = z.object({
    from: z.string(),
    to: z.string(),
    trigger: z.string().nullable(),
    at: z.string(),
});

/** One output artifact reference recorded for the run. */
export const workflowArtifactRefSchema = z.object({
    kind: z.string(),
    path: z.string(),
});

/** One outgoing transition path available from the current state. */
export const workflowNextTransitionSchema = z.object({
    from: z.string(),
    to: z.string(),
    trigger: z.string().nullable(),
    eligibility: z.enum(['eligible', 'blocked', 'unknown']),
});

/** One projection diagnostic warning. */
export const workflowProgressDiagnosticSchema = z.object({
    code: z.enum([
        'definition-unavailable',
        'definition-digest-missing',
        'definition-drift',
        'orphan-row',
        'orphan-action-row',
        /** Task 1085 / feature E72 R10: a declared state the run did not visit, while its
         *  action rows exist (a recorded row is never dropped without a diagnostic). */
        'unvisited-state-row',
        'ambiguous-action',
    ]),
    message: z.string(),
});

/** Structured execution progress of a workflow run (schemaVersion 1). */
/**
 * One external job the run is waiting on (D93 R3 / ADR-154) — the read view the progress
 * projection and the Board consume. `elapsedMs` is now − `submittedAt` while non-terminal and
 * `terminalAt` − `submittedAt` once settled, so a client never needs a clock of its own.
 */
export const externalJobViewSchema = z.object({
    /** Record key (`<node>:<id>`). */
    key: z.string(),
    /** Workflow state or node id the `job.await` action ran on. */
    node: z.string(),
    /** Provider label from `submit`, or null when the downstream reported none. */
    provider: z.string().nullable(),
    /** Downstream job id; null while the record is still admitting (D95). */
    jobId: z.string().nullable(),
    /** Last observed job state (`admitting` = waiting for a resource slot, D95). */
    state: z.enum(['admitting', 'pending', 'running', 'succeeded', 'failed']),
    /** Last reported progress (0..1), or null. */
    progress: z.number().nullable(),
    /** Last human-readable downstream message, or null. */
    message: z.string().nullable(),
    /** ISO instant of the accepted submit. */
    submittedAt: z.string(),
    /** Milliseconds the job has been (or was) waited on. */
    elapsedMs: z.number(),
    /**
     * Resource admission for this job (D95 R1): absent when the action declared no `resource`.
     * `waiting` = no slot yet (the run holds no downstream job), `held` = owns one, `released` = gave
     * it back; `lost` marks a renewal that found the slot gone.
     */
    admission: z
        .object({
            resource: z.string(),
            state: z.enum(['waiting', 'held', 'released']),
            held: z.number().int().min(0).optional(),
            max: z.number().int().positive().optional(),
            since: z.string().optional(),
            acquiredAt: z.string().optional(),
            lost: z.boolean().optional(),
        })
        .optional(),
});

/** Wire DTO for one waiting external job. */
export type ExternalJobViewDto = z.infer<typeof externalJobViewSchema>;

/** One persisted host-pressure observation of an opted-in fleet verification stage (1765). */
export const resourcePreflightObservationSchema = z.object({
    n: z.number().int().min(1),
    observedAt: z.string(),
    level: z.union([z.literal(1), z.literal(2), z.literal(4)]).nullable(),
    reason: z.string(),
    nextProbeAt: z.string().nullable(),
    deadlineAt: z.string(),
    nextAction: z.string(),
});

/**
 * Wire view of one resource-preflight wait (1765): the shared stage, reason, measured value or
 * unavailable, limit, probe count, times and the recovery action — identical in trace JSON and Board.
 */
export const resourcePreflightViewSchema = z.object({
    status: z.enum(['waiting', 'admitted', 'stale', 'exhausted', 'cancelled']),
    state: z.string(),
    generation: z.number().int().min(1),
    reason: z.string().nullable(),
    maxLevel: z.union([z.literal(1), z.literal(2), z.literal(4)]),
    probes: z.number().int().min(0),
    maxProbes: z.number().int().min(1),
    startedAt: z.string(),
    deadlineAt: z.string(),
    dueAt: z.string().nullable(),
    nextAction: z.string(),
    observations: z.array(resourcePreflightObservationSchema),
});

/** Wire DTO for one resource-preflight wait. */
export type ResourcePreflightViewDto = z.infer<typeof resourcePreflightViewSchema>;

/** Wire schema for the shared progress projection (`GET /runs/{runId}/progress`). */
export const workflowProgressProjectionSchema = z.object({
    schemaVersion: z.literal(1),
    runId: z.string(),
    workflow: z.string(),
    status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled', 'unknown']),
    definitionDigest: z.string().nullable(),
    version: z.string().nullable().optional(),
    currentState: z.string().nullable(),
    states: z.array(workflowStateProgressSchema),
    transitions: z.array(workflowTransitionProgressSchema),
    artifacts: z.array(workflowArtifactRefSchema),
    nextTransitions: z.array(workflowNextTransitionSchema),
    diagnostics: z.array(workflowProgressDiagnosticSchema),
    /** External jobs this run submitted and has not settled (D93). */
    externalJobs: z.array(externalJobViewSchema).optional(),
    /**
     * `external-job` when a paused run's current node holds a non-terminal daemon-wait job record
     * (D94 R3): the daemon is polling it, so the pause is not an operator pause.
     */
    waitingOn: z.literal('external-job').optional(),
    /**
     * 1765: the durable host-pressure wait of an opted-in fleet verification stage, when the run
     * holds one. Absent on runs that never opted in, so legacy payloads are unchanged.
     */
    resourcePreflight: resourcePreflightViewSchema.optional(),
    projectedAt: z.string(),
});

/** Wire DTO inferred from the progress projection schema. */
export type WorkflowProgressProjectionDto = z.infer<typeof workflowProgressProjectionSchema>;

/** One row of the cross-run external-job list: the job view plus its run identity. */
export const externalJobListRowSchema = externalJobViewSchema.extend({
    /** Run that submitted the job. */
    runId: z.string(),
    /** Workflow name of that run. */
    workflow: z.string(),
    /** Run status at read time, so a client can tell a live wait from a dead run. */
    runStatus: z.string(),
});

/** Wire DTO for one external-job list row. */
export type ExternalJobListRowDto = z.infer<typeof externalJobListRowSchema>;

/** `GET /runs/external-jobs` response: newest `submittedAt` first, capped by the server. */
export const externalJobsResponseSchema = z.object({
    items: z.array(externalJobListRowSchema),
});

/** Wire DTO for the external-job list response. */
export type ExternalJobsResponseDto = z.infer<typeof externalJobsResponseSchema>;

/** One downstream cancel attempted by `POST /runs/{runId}/cancel`. */
export const externalCancelOutcomeSchema = z.object({
    /** Record key (`<node>:<id>`). */
    key: z.string(),
    /** Downstream job id the cancel addressed. */
    jobId: z.string(),
    /** True only when the downstream accepted the cancellation. */
    ok: z.boolean(),
    /** Downstream message, stderr tail, or the reason no cancel ran. */
    message: z.string(),
});

/**
 * Wire mirror of `WorkflowCancelResult` (D93 R2): additive over the CLI's own shape so the HTTP
 * cancel reports the same external-job outcomes the CLI prints.
 */
export const workflowCancelResultSchema = z.object({
    runId: z.string(),
    finalized: z.boolean(),
    status: z.string(),
    killed: z.boolean(),
    memberCancels: z.array(z.object({ runId: z.string(), stopped: z.boolean() })).optional(),
    externalCancels: z.array(externalCancelOutcomeSchema).optional(),
});

/** Wire DTO for a run cancellation. */
export type WorkflowCancelResultDto = z.infer<typeof workflowCancelResultSchema>;

/** Runs contract — CONTRACT ONLY, served by the Hono runs module. */
export const runsContract = {
    /**
     * Cross-run external jobs (D93 R1). Registered before `/runs/{runId}` on the server: both are
     * two-segment paths and a static segment must win over the parameter.
     */
    externalJobs: oc
        .route({
            method: 'GET',
            path: '/runs/external-jobs',
            summary: 'List runs waiting on external jobs (read-only, newest first)',
            tags: ['runs'],
        })
        .input(
            z.object({
                /** `active` = non-terminal records only (default); `all` includes settled jobs. */
                status: z.enum(['active', 'all']).optional(),
            }),
        )
        .output(externalJobsResponseSchema),
    /** Cancel one run, including the remote side of the jobs it waits on (D93 R2). */
    cancel: oc
        .route({
            method: 'POST',
            path: '/runs/{runId}/cancel',
            summary: 'Cancel a run and the external jobs it is waiting on',
            tags: ['runs'],
        })
        .input(z.object({ runId: z.string() }))
        .output(workflowCancelResultSchema),
    progress: oc
        .route({
            method: 'GET',
            path: '/runs/{runId}/progress',
            summary:
                'Read the workflow run progress projection shared with `spur workflow trace <run-id> --view progress`',
            tags: ['runs'],
        })
        .input(z.object({ runId: z.string() }))
        .output(workflowProgressProjectionSchema),
};
