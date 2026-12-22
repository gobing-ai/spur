import { z } from 'zod';

/** The additive machine-readable payload carried by handoffs/checkpoints for long investigations. */
export const INVESTIGATION_RESUME_SCHEMA_ID = 'spur.investigation-resume/v1';

const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/, 'digest must be sha256:<64 lowercase hex>');
const textSchema = z.string().trim().min(1);

const InvestigationScopeSchema = z
    .object({
        /** The original selector or invocation, retained for operator-readable provenance. */
        selector: textSchema,
        /** Digest of the normalized, frozen scope members. */
        digest: digestSchema,
        /** Stable paths/IDs admitted to the investigation; never rediscovered on resume. */
        items: z.array(textSchema).min(1),
    })
    .strict();

const InvestigationEvidenceSchema = z
    .object({
        /** A repo-relative or run-relative artifact path. */
        path: textSchema,
        /** Optional content identity captured when the artifact was read. */
        digest: digestSchema.optional(),
        /** `unverified` is durable state, not a reason to silently reclassify the item. */
        status: z.enum(['verified', 'unverified']),
    })
    .strict();

/**
 * Shared resume payload for reverse-engineering, conflict, Wayfinder and architecture work.
 *
 * This is an envelope, not a lifecycle: workflow/checkpoint state remains authoritative. Keeping
 * it additive lets existing `spur.handoff/v1` consumers ignore the payload while investigation
 * consumers can verify identity before continuing.
 */
export const InvestigationResumeSchema = z
    .object({
        schema: z.literal(INVESTIGATION_RESUME_SCHEMA_ID),
        id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/, 'invalid investigation id'),
        kind: z.enum(['reverse-engineering', 'conflict-audit', 'wayfinder', 'architecture']),
        scope: InvestigationScopeSchema,
        /** Git revision (or equivalent immutable source revision) at the time of capture. */
        sourceRevision: textSchema,
        evidence: z.array(InvestigationEvidenceSchema),
        openQuestions: z.array(textSchema),
        nextActions: z.array(textSchema).min(1),
    })
    .strict();

/** Validated continuation identity carried by an investigation handoff or checkpoint. */
export type InvestigationResume = z.infer<typeof InvestigationResumeSchema>;

const INVESTIGATION_MARKER = /^## Investigation Resume\s*\n\s*```json\s*\n([\s\S]*?)\n```(?:\s*\n|$)/m;

/** Parse the bounded JSON block used by Markdown handoffs without a typed JSON twin. */
export function parseInvestigationResumeMarkdown(raw: string): InvestigationResume | null {
    if (!raw.includes('## Investigation Resume')) return null;
    const match = INVESTIGATION_MARKER.exec(raw);
    if (match === null) throw new Error('investigation resume payload is missing a valid JSON block');
    let parsed: unknown;
    try {
        parsed = JSON.parse(match[1] as string);
    } catch {
        throw new Error('investigation resume payload is not valid JSON');
    }
    return InvestigationResumeSchema.parse(parsed);
}

/** Current execution-tree facts used to reconcile a persisted investigation before resuming. */
export interface InvestigationResumeInput {
    /** Current immutable source revision in the recorded execution worktree. */
    sourceRevision: string;
    /** Current digest of the normalized scope selector/members. */
    scopeDigest: string;
    /** Existence probe rooted in the recorded execution worktree. */
    artifactExists: (path: string) => boolean;
    /** Optional content-identity probe; supplied when an evidence row has a digest. */
    artifactDigest?: (path: string) => string | undefined;
}

/** Machine-readable result of reconciling a persisted investigation with its current execution tree. */
export type InvestigationResumeCheck =
    | { stale: false; unverified: string[] }
    | { stale: true; reason: string; unverified?: string[] };

/**
 * Validate the identity axes before an investigation resumes.
 *
 * The first scope/source/artifact mismatch is reported as stale. Existing `unverified` evidence is
 * returned even when all artifacts exist, so callers cannot turn incomplete work into a completed
 * result merely because a handoff was found.
 */
export function checkInvestigationResume(
    resume: InvestigationResume,
    input: InvestigationResumeInput,
): InvestigationResumeCheck {
    if (resume.scope.digest !== input.scopeDigest) {
        return {
            stale: true,
            reason: `scope-drift: checkpoint@${resume.scope.digest} != current`,
        };
    }
    if (resume.sourceRevision !== input.sourceRevision) {
        return {
            stale: true,
            reason: `source-revision-drift: checkpoint@${resume.sourceRevision.slice(0, 12)} != current`,
        };
    }

    const unverified = resume.evidence.filter((entry) => entry.status === 'unverified').map((entry) => entry.path);
    for (const entry of resume.evidence) {
        if (!input.artifactExists(entry.path)) {
            return {
                stale: true,
                reason: `missing-artifact: ${entry.path}`,
                unverified: [...new Set([...unverified, entry.path])],
            };
        }
        if (entry.digest !== undefined && input.artifactDigest === undefined) {
            return {
                stale: true,
                reason: `artifact-drift: ${entry.path} (digest unavailable)`,
                unverified: [...new Set([...unverified, entry.path])],
            };
        }
        if (entry.digest !== undefined && input.artifactDigest !== undefined) {
            const current = input.artifactDigest(entry.path);
            if (current !== entry.digest) {
                return {
                    stale: true,
                    reason: `artifact-drift: ${entry.path}`,
                    unverified: [...new Set([...unverified, entry.path])],
                };
            }
        }
    }
    return { stale: false, unverified };
}
