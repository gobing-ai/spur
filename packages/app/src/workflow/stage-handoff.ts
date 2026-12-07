import type { FileSystem } from '@gobing-ai/ts-runtime';
import { z } from 'zod';

/**
 * The typed stage handoff (G82 1549 R1).
 *
 * Every `agent.run` stage of the task pipeline writes one of these when it settles, so the next
 * stage reads a structured record (outcome, changed files, verdict, open questions) instead of
 * re-deriving state from `.spur/run/*.txt` sidecars. It is deliberately small: each field is
 * something a downstream stage or an operator acts on.
 */
export const SPUR_STAGE_HANDOFF_SCHEMA_ID = 'spur.stage-handoff/v1';

/** How a stage settled. `input-required` is a pause, never a failure (1547 R4). */
export const StageHandoffOutcomeSchema = z.enum(['done', 'failed', 'outcome-unknown', 'input-required', 'paused']);

/** One settled stage. */
export const StageHandoffSchema = z.object({
    schema: z.literal(SPUR_STAGE_HANDOFF_SCHEMA_ID),
    runId: z.string().min(1),
    /** The task this stage serves; absent for a run outside the task pipeline. */
    wbs: z.string().min(1).optional(),
    state: z.string().min(1),
    outcome: StageHandoffOutcomeSchema,
    /** Repo-relative paths the stage changed (empty when it changed nothing). */
    filesChanged: z.array(z.string().min(1)),
    summary: z.string(),
    /** The stage's own verdict line when it produced one (review stages). */
    verdict: z.string().min(1).optional(),
    /** Questions a downstream stage or the operator must answer. */
    openQuestions: z.array(z.string().min(1)),
    /** When the stage settled (ISO-8601, UTC). */
    at: z.string().min(1),
});

/** One validated stage handoff. */
export type StageHandoff = z.infer<typeof StageHandoffSchema>;

/** Where one run's handoffs live. */
export function stageHandoffPath(runDir: string, runId: string, state: string): string {
    return `${runDir.replace(/\/$/, '')}/${runId}/handoffs/${state}.json`;
}

/**
 * Write one stage handoff. Never throws: the artifact is evidence, and a read-only or missing run
 * directory must not fail a stage that otherwise succeeded. It returns the path when it landed.
 */
export async function writeStageHandoff(
    fs: FileSystem,
    runDir: string,
    handoff: Omit<StageHandoff, 'schema' | 'at'> & { at?: string },
): Promise<string | null> {
    const path = stageHandoffPath(runDir, handoff.runId, handoff.state);
    const artifact: StageHandoff = {
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        at: handoff.at ?? new Date().toISOString(),
        ...handoff,
    };
    try {
        const parsed = StageHandoffSchema.safeParse(artifact);
        if (!parsed.success) return null;
        await fs.writeFile(path, `${JSON.stringify(parsed.data, null, 2)}\n`);
        return path;
    } catch {
        return null;
    }
}

/** Read one stage handoff, or null when the stage wrote none (or it no longer conforms). */
export async function readStageHandoff(
    fs: FileSystem,
    runDir: string,
    runId: string,
    state: string,
): Promise<StageHandoff | null> {
    try {
        const path = stageHandoffPath(runDir, runId, state);
        if (!(await fs.exists(path))) return null;
        const parsed = StageHandoffSchema.safeParse(JSON.parse(await fs.readFile(path)));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}
