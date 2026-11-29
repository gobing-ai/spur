import { z } from 'zod';

/**
 * Downstream external-job contract (`spur.job/v1`, ADR-154 / task 1478).
 *
 * A downstream project exposes three commands per job kind — `submit`, `status`, `cancel` — each
 * printing exactly one JSON object on stdout. A failed *job* is still exit 0 with
 * `state: "failed"`; a non-zero exit means the *command* failed and the caller retries within its
 * poll budget (D93 R1). This file is the single wire definition: the action validates every
 * downstream answer against it, so a contract drift fails loud instead of producing a half-parsed
 * job record.
 */

/** Version literal for the external-job contract; a future `v2` can coexist beside it. */
export const JOB_CONTRACT_SCHEMA = 'spur.job/v1';

/**
 * Job states. `admitting` is Spur-side only (D95): the run holds no slot yet, so no downstream job
 * exists and `jobId` is null.
 */
export const jobStateSchema = z.enum(['admitting', 'pending', 'running', 'succeeded', 'failed']);

/** One downstream status state. */
export type JobState = z.infer<typeof jobStateSchema>;

/** `submit` answer: the provider's job id plus an optional provider label. */
export const jobSubmitResultSchema = z.object({
    schema: z.literal(JOB_CONTRACT_SCHEMA).optional(),
    jobId: z.string().min(1),
    provider: z.string().optional(),
});

/** `submit` answer as the action reads it. */
export type JobSubmitResult = z.infer<typeof jobSubmitResultSchema>;

/** `status` answer: the job state, optional progress/message, and outputs once succeeded. */
export const jobStatusResultSchema = z.object({
    schema: z.literal(JOB_CONTRACT_SCHEMA).optional(),
    state: jobStateSchema,
    progress: z.number().min(0).max(1).optional(),
    message: z.string().optional(),
    outputs: z.record(z.string(), z.string()).optional(),
    error: z.string().optional(),
});

/** `status` answer as the action reads it. */
export type JobStatusResult = z.infer<typeof jobStatusResultSchema>;

/** `cancel` answer: whether the provider accepted the cancellation. */
export const jobCancelResultSchema = z.object({
    schema: z.literal(JOB_CONTRACT_SCHEMA).optional(),
    cancelled: z.boolean(),
    message: z.string().optional(),
});

/** `cancel` answer as the caller reads it. */
export type JobCancelResult = z.infer<typeof jobCancelResultSchema>;

/**
 * Durable per-job record stored on the run under `metadata.externalJobs["<node>:<id>"]`.
 *
 * Outputs are deliberately absent: they are bound to run vars from a fresh `status` call, so a
 * possibly sensitive provider value never lands in persisted run metadata.
 *
 * The nullable fields default to `null` because the record is persisted through SQLite
 * `json_patch`, which implements RFC 7386 and therefore DELETES a key whose patch value is `null`.
 * Reading back an absent key must mean "not observed yet", not "malformed record".
 */
export const externalJobRecordSchema = z.object({
    /** Workflow state or node id the action ran on. */
    node: z.string(),
    /** Author-stable action `id` option (default `job`); never the engine's per-execution actionId. */
    id: z.string(),
    /** 1-based attempt; a terminal `failed` record starts attempt + 1 on re-entry. */
    attempt: z.number().int().min(1),
    /** Provider label from `submit`, or the action's declared `provider` option. */
    provider: z.string().nullable().default(null),
    /**
     * Downstream job id returned by `submit`; null while the record is still `admitting` (D95).
     * Defaulted like the other nullable fields because `json_patch` deletes a `null` member.
     */
    jobId: z.string().nullable().default(null),
    /** Idempotency key handed to `submit` as `SPUR_JOB_KEY`. */
    key: z.string(),
    /** ISO instant of the accepted submit; the deadline is measured from here. */
    submittedAt: z.string(),
    /** Last observed state. */
    state: jobStateSchema,
    /** Last reported progress (0..1) or null. */
    progress: z.number().nullable().default(null),
    /** Last human-readable message from the downstream. */
    message: z.string().nullable().default(null),
    /** ISO instant of the last status poll, or null before the first poll. */
    lastPolledAt: z.string().nullable().default(null),
    /** ISO instant when a terminal state was observed, or null while non-terminal. */
    terminalAt: z.string().nullable().default(null),
    /** Stored cancel argv so a cancel op never re-resolves a drifted definition. */
    cancel: z
        .object({ argv: z.array(z.string()) })
        .nullable()
        .default(null),
    /** Per-call timeout for submit/status/cancel. */
    commandTimeoutMs: z.number().int().positive(),
    /**
     * Who polls the job (D94/ADR-155): `worker` (D93 default — the executing worker holds the wait)
     * or `daemon` (the action records, enqueues a poll and pauses, releasing the worker).
     */
    wait: z.enum(['worker', 'daemon']).optional(),
    /** Daemon mode: the status argv, kept so the poller never re-resolves a drifted definition. */
    status: z.object({ argv: z.array(z.string()) }).optional(),
    /** Daemon mode: the poll policy and output-key mapping the poller re-uses. */
    poll: z
        .object({
            intervalMs: z.number().int().positive(),
            backoff: z.number().min(1),
            maxIntervalMs: z.number().int().positive(),
            deadlineMs: z.number().nullable(),
            commandTimeoutMs: z.number().int().positive(),
            outputKeys: z.record(z.string(), z.string()),
        })
        .optional(),
    /** Daemon mode: consecutive status-command failures, reset on a valid answer. */
    statusFailures: z.number().int().min(0).optional(),
    /**
     * Resource-admission state for this job (D95 R4/R5): absent on a run that declared no
     * `resource`, otherwise the slot this attempt holds, waits for, or released.
     */
    admission: z
        .object({
            /** Resource name the slot is admitted against. */
            resource: z.string(),
            /** `waiting` = polling for a slot, `held` = owns one, `released` = gave it back. */
            state: z.enum(['waiting', 'held', 'released']),
            /** Live slots observed at the last refused acquire. */
            held: z.number().int().min(0).optional(),
            /** Configured maximum for the resource. */
            max: z.number().int().positive().optional(),
            /** ISO instant the first refused acquire happened (the deadline runs from here). */
            since: z.string().optional(),
            /** ISO instant the slot was acquired. */
            acquiredAt: z.string().optional(),
            /** True once a `renew` reported the lease lost. */
            lost: z.boolean().optional(),
        })
        .optional(),
});

/** Durable external-job record as stored and re-read. */
export type ExternalJobRecord = z.infer<typeof externalJobRecordSchema>;
