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
    /**
     * Which attempt of this state settled (1555 R14). Defaulted so a handoff written before the field
     * existed still reads; a retry of the same state is a later attempt of the same stage.
     */
    attempt: z.number().int().min(1).default(1),
    /** When the stage settled (ISO-8601, UTC). */
    at: z.string().min(1),
});

/** Selection knobs for {@link selectPredecessors}. */
export interface PredecessorOptions {
    /** The stage about to start: its own (older) handoff is not a predecessor. */
    currentState?: string;
    /** How many predecessors to offer (default 3). */
    limit?: number;
}

/**
 * The settled predecessors one stage receives, newest settlement first (1555 R14, F15).
 *
 * The old selection sorted file names, so `review.json` outranked `implement.json` whatever the
 * execution order — a review stage received the wrong "latest" predecessor. Settlement is what the
 * artifact records (`at`), with the attempt number breaking an equal timestamp and the state name
 * breaking the two identical ones, so the order is total and deterministic.
 *
 * A `paused` handoff is never a predecessor: a pause means the stage did not finish, and offering it
 * as settled evidence invites a downstream stage to read an unfinished result as a result. The stage
 * that is starting is excluded too — its own earlier attempt is history, not context.
 */
export function selectPredecessors(
    handoffs: readonly StageHandoff[],
    options: PredecessorOptions = {},
): StageHandoff[] {
    const limit = options.limit ?? 3;
    return [...handoffs]
        .filter((handoff) => handoff.outcome !== 'paused')
        .filter((handoff) => options.currentState === undefined || handoff.state !== options.currentState)
        .sort((a, b) => {
            const settled = Date.parse(b.at) - Date.parse(a.at);
            if (settled !== 0) return settled;
            if (a.attempt !== b.attempt) return b.attempt - a.attempt;
            return a.state.localeCompare(b.state);
        })
        .slice(0, Math.max(0, limit));
}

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
    handoff: Omit<StageHandoff, 'schema' | 'at' | 'attempt'> & { at?: string; attempt?: number },
): Promise<string | null> {
    const path = stageHandoffPath(runDir, handoff.runId, handoff.state);
    const artifact: StageHandoff = {
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        at: handoff.at ?? new Date().toISOString(),
        attempt: handoff.attempt ?? 1,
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

/** How many characters of a predecessor's own prose the prompt carries. */
const PREDECESSOR_DETAIL_LIMIT = 400;

/**
 * A bounded prompt section describing settled predecessors (1555 R5).
 *
 * Host pauses receive the artifacts as work-item inputs; the fleet and subprocess surfaces receive a
 * prompt instead, so they must be told what the prior stages settled — otherwise a subprocess reviewer
 * re-derives state the run already proved, and a missing artifact looks identical to a clean stage.
 * The full record stays on disk: this is a signpost (outcome, verdict, files, open questions, attempt),
 * never a copy that could drift.
 */
export function describePredecessors(handoffs: readonly StageHandoff[], runDir = '.spur/run'): string {
    if (handoffs.length === 0) return '';
    const lines: string[] = ['', '## Settled predecessor stages (newest settlement first)', ''];
    for (const handoff of handoffs) {
        lines.push(
            `- **${handoff.state}** — ${handoff.outcome}, attempt ${handoff.attempt}, settled ${handoff.at}: ${bound(handoff.summary)}`,
        );
        if (handoff.verdict !== undefined) lines.push(`  verdict: ${bound(handoff.verdict)}`);
        if (handoff.filesChanged.length > 0) lines.push(`  files changed: ${handoff.filesChanged.join(', ')}`);
        if (handoff.openQuestions.length > 0) {
            lines.push(`  open questions: ${handoff.openQuestions.map(bound).join('; ')}`);
        }
        lines.push(`  contract: ${stageHandoffPath(runDir, handoff.runId, handoff.state)}`);
    }
    return `${lines.join('\n')}\n`;
}

function bound(value: string): string {
    return value.length <= PREDECESSOR_DETAIL_LIMIT ? value : `${value.slice(0, PREDECESSOR_DETAIL_LIMIT)}…`;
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
