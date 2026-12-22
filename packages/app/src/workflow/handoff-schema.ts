import { z } from 'zod';
import { InvestigationResumeSchema } from './investigation-resume';

/**
 * The typed idea → task → feature handoff artifact (G82 1548 R1).
 *
 * `spur.handoff/v1` is the machine-readable twin of the human handoff report: one run's created
 * tasks, which of them are ready, and the single recommended next step. Workflows and the strategy
 * dispatch from this artifact instead of parsing Markdown, and the schema stays deliberately small —
 * every field is something a consumer acts on.
 */
export const SPUR_HANDOFF_SCHEMA_ID = 'spur.handoff/v1';

/** One created task's readiness, as the handoff stage measured it. */
export const SpurHandoffTaskSchema = z.object({
    /** Four-digit task id. */
    wbs: z.string().regex(/^[0-9]{4}$/, 'wbs must be a four-digit task id'),
    /** True when the task passed the readiness check (digest + `task check`). */
    ready: z.boolean(),
    /** Why it is not ready; absent when `ready` is true. */
    reason: z.string().min(1).optional(),
});

/** The recommended next step: a workflow to launch with its vars, and the command that does it. */
export const SpurHandoffNextSchema = z.object({
    workflow: z.string().min(1),
    vars: z.record(z.string(), z.string()),
    command: z.string().min(1),
});

/** One typed handoff. */
export const SpurHandoffV1Schema = z.object({
    schema: z.literal(SPUR_HANDOFF_SCHEMA_ID),
    runId: z.string().min(1),
    featureId: z.string().min(1),
    ready: z.array(SpurHandoffTaskSchema),
    recommendedNext: SpurHandoffNextSchema,
    summary: z.string(),
    /** True when every task is ready, so `handoffMode: auto` may dispatch without a prompt. */
    autoEligible: z.boolean(),
    /** Optional continuation identity for long-running investigations. */
    investigation: InvestigationResumeSchema.optional(),
});

/** One validated `spur.handoff/v1` artifact. */
export type SpurHandoffV1 = z.infer<typeof SpurHandoffV1Schema>;

/** Parse an artifact, throwing with the field path when it does not conform. */
export function parseSpurHandoff(raw: unknown): SpurHandoffV1 {
    const parsed = SpurHandoffV1Schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
    throw new Error(`spur.handoff/v1 artifact is invalid — ${issues}`);
}
