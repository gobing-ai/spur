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
    /** Downstream job id. */
    jobId: z.string(),
    /** Last observed job state. */
    state: z.enum(['pending', 'running', 'succeeded', 'failed']),
    /** Last reported progress (0..1), or null. */
    progress: z.number().nullable(),
    /** Last human-readable downstream message, or null. */
    message: z.string().nullable(),
    /** ISO instant of the accepted submit. */
    submittedAt: z.string(),
    /** Milliseconds the job has been (or was) waited on. */
    elapsedMs: z.number(),
});

/** Wire DTO for one waiting external job. */
export type ExternalJobViewDto = z.infer<typeof externalJobViewSchema>;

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
    projectedAt: z.string(),
});

/** Wire DTO inferred from the progress projection schema. */
export type WorkflowProgressProjectionDto = z.infer<typeof workflowProgressProjectionSchema>;

/** Runs contract — CONTRACT ONLY, served by the Hono runs module. */
export const runsContract = {
    progress: oc
        .route({
            method: 'GET',
            path: '/runs/{runId}/progress',
            summary: 'Read the workflow run progress projection shared with `spur workflow progress`',
            tags: ['runs'],
        })
        .input(z.object({ runId: z.string() }))
        .output(workflowProgressProjectionSchema),
};
