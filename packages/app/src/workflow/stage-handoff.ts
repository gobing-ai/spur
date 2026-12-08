import type { FileSystem } from '@gobing-ai/ts-runtime';
import { z } from 'zod';
import { resolveConfinedPath } from './physical-path';
import type { WorkItemReceipt } from './receipt';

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
    actionId: z.string().min(1).optional(),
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
    at: z.iso.datetime({ offset: true }),
});

/** Persisted action identity and settlement order used to reject stale predecessor evidence. */
export interface HandoffAction {
    id: string;
    node: string;
    kind: string;
    status: string;
    started_at: string | null;
    completed_at: string | null;
}

/** Selection knobs for {@link selectPredecessors}. */
export interface PredecessorOptions {
    /** Current state for legacy fallback when no native action identity is available. */
    currentState?: string;
    /** How many predecessors to offer (default 3). */
    limit?: number;
    currentActionId?: string;
    actions?: readonly HandoffAction[];
}

/**
 * Native action order selects settled predecessors, including an earlier attempt of the same state.
 * Current/future actions and progress records are excluded. Legacy records require an unambiguous
 * valid instant, correlated to the native action interval when persisted actions are available.
 */
export function selectPredecessors(
    handoffs: readonly StageHandoff[],
    options: PredecessorOptions = {},
): StageHandoff[] {
    const limit = options.limit ?? 3;
    const actions = options.actions;
    const current =
        options.currentActionId === undefined
            ? (actions?.length ?? 0)
            : actions?.findIndex((action) => action.id === options.currentActionId);
    if (options.currentActionId !== undefined && (current === undefined || current < 0)) {
        throw new Error('stage handoff: current action cannot be correlated');
    }
    const seenTimes = new Set<number>();
    const ranked = handoffs
        .filter((entry) => !['paused', 'input-required'].includes(entry.outcome))
        .flatMap((entry) => {
            const instant = Date.parse(StageHandoffSchema.parse(entry).at);
            if (entry.actionId !== undefined) {
                const index = actions?.findIndex((action) => action.id === entry.actionId) ?? -1;
                const action = actions?.[index];
                if (index < 0 || action?.node !== entry.state || action.kind !== 'agent.run') {
                    throw new Error(`stage handoff: action '${entry.actionId}' cannot be correlated`);
                }
                return index < (current ?? 0) ? [{ entry, rank: index }] : [];
            }
            if (seenTimes.has(instant)) throw new Error('stage handoff: ambiguous legacy settlement timestamps');
            seenTimes.add(instant);
            if (actions !== undefined && actions.length > 0) {
                const matching = actions.flatMap((action, index) =>
                    action.kind === 'agent.run' &&
                    action.node === entry.state &&
                    action.started_at !== null &&
                    action.completed_at !== null &&
                    Date.parse(action.started_at) <= instant &&
                    instant <= Date.parse(action.completed_at)
                        ? [index]
                        : [],
                );
                if (matching.length !== 1)
                    throw new Error(`stage handoff: legacy '${entry.state}' cannot be correlated unambiguously`);
                const index = matching[0] as number;
                return index < (current ?? 0) ? [{ entry, rank: index }] : [];
            }
            return entry.state === options.currentState ? [] : [{ entry, rank: instant }];
        });
    return ranked
        .sort((a, b) => b.rank - a.rank)
        .slice(0, Math.max(0, limit))
        .map(({ entry }) => entry);
}

/** One validated stage handoff. */
export type StageHandoff = z.infer<typeof StageHandoffSchema>;

/** Where one run's handoffs live. */
export function stageHandoffPath(runDir: string, runId: string, state: string): string {
    for (const segment of [runId, state]) {
        if (segment === '' || /[/\\]/.test(segment) || segment.includes('..'))
            throw new Error('invalid stage handoff identity');
    }
    return `${runDir.replace(/\/$/, '')}/${runId}/handoffs/${state}.json`;
}

/** Pins settled evidence to its native action; legacy handoffs retain the state alias. */
export function settledStageHandoffPath(runDir: string, handoff: StageHandoff): string {
    const alias = stageHandoffPath(runDir, handoff.runId, handoff.state);
    return handoff.actionId === undefined
        ? alias
        : alias.replace(/\.json$/, `.${encodeURIComponent(handoff.actionId)}.settled.json`);
}

/**
 * Low-level writer returning null on failure. Required settlement uses settleStageHandoff so a
 * missing contract is visible. Progress has a separate path and preserves the last settled alias.
 */
export async function writeStageHandoff(
    fs: FileSystem,
    runDir: string,
    handoff: Omit<StageHandoff, 'schema' | 'at' | 'attempt'> & { at?: string; attempt?: number },
): Promise<string | null> {
    const artifact: StageHandoff = {
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        at: handoff.at ?? new Date().toISOString(),
        attempt: handoff.attempt ?? 1,
        ...handoff,
    };
    try {
        const parsed = StageHandoffSchema.safeParse(artifact);
        if (!parsed.success) return null;
        const alias = stageHandoffPath(runDir, parsed.data.runId, parsed.data.state);
        const pending = parsed.data.outcome === 'paused' || parsed.data.outcome === 'input-required';
        const path = pending ? alias.replace(/\.json$/, '.pending.json') : alias;
        const content = `${JSON.stringify(parsed.data, null, 2)}\n`;
        const root = fs.getProjectRoot();
        if (!pending && parsed.data.actionId !== undefined) {
            const settled = await resolveConfinedPath(fs, root, settledStageHandoffPath(runDir, parsed.data));
            await fs.writeFile(settled, content);
        }
        const confined = await resolveConfinedPath(fs, root, path);
        await fs.writeFile(confined, content);
        return path;
    } catch {
        return null;
    }
}

/** Required settlement: callers cannot continue on evidence that failed to persist. */
export async function settleStageHandoff(
    fs: FileSystem,
    runDir: string,
    receipt: WorkItemReceipt,
    details: {
        actionId?: string;
        attempt?: number;
        wbs?: string;
        verdict?: string;
        openQuestions?: string[];
        summary?: string;
    } = {},
): Promise<string> {
    let verdict = details.verdict;
    const root = fs.getProjectRoot();
    for (const file of receipt.files.slice(0, 16)) {
        const path = await resolveConfinedPath(fs, root, file).catch(() => {
            throw new Error(`stage handoff artifact escapes its workspace: ${file}`);
        });
        if (!(await fs.exists(path))) continue;
        const stat = await fs.stat(path);
        if (verdict === undefined && stat?.isFile() && stat.size <= 64 * 1024) {
            const match = /^Verdict:\s*(PASS|PARTIAL|FAIL)\s*$/im.exec(await fs.readFile(path));
            if (match !== null) verdict = match[1];
        }
    }
    const path = await writeStageHandoff(fs, runDir, {
        runId: receipt.runId,
        state: receipt.state,
        outcome:
            receipt.outcome === 'done' ? 'done' : receipt.outcome === 'outcome-unknown' ? 'outcome-unknown' : 'failed',
        filesChanged: receipt.files,
        openQuestions: [],
        summary: receipt.reason ?? `stage ${receipt.state}: ${receipt.outcome}`,
        ...(receipt.finishedAt === null ? {} : { at: receipt.finishedAt }),
        ...details,
        ...(verdict === undefined ? {} : { verdict }),
    });
    if (path === null) throw new Error(`stage handoff for '${receipt.state}' could not be persisted`);
    return path;
}

/** Loads confined handoffs and selects validated predecessors in persisted action order. */
export async function loadStagePredecessors(
    fs: FileSystem,
    runDir: string,
    runId: string,
    options: PredecessorOptions = {},
): Promise<StageHandoff[]> {
    const dir = stageHandoffPath(runDir, runId, 'placeholder').replace(/\/placeholder\.json$/, '');
    const entries = new Map<string, StageHandoff>();
    const pending: StageHandoff[] = [];
    const root = fs.getProjectRoot();
    const confinedDir = await resolveConfinedPath(fs, root, dir);
    const names = (await fs.exists(confinedDir)) ? await fs.readDir(confinedDir) : [];
    for (const name of names.filter((name) => name.endsWith('.json'))) {
        const path = await resolveConfinedPath(fs, root, `${dir}/${name}`);
        const parsed = StageHandoffSchema.parse(JSON.parse(await fs.readFile(path)));
        if (parsed.runId !== runId) throw new Error('stage handoff belongs to another run');
        if (name.endsWith('.pending.json')) {
            pending.push(parsed);
            continue;
        }
        const key = parsed.actionId ?? `${parsed.state}:${parsed.at}:${parsed.attempt}`;
        const prior = entries.get(key);
        if (prior !== undefined && JSON.stringify(prior) !== JSON.stringify(parsed))
            throw new Error('conflicting stage handoff identity');
        entries.set(key, parsed);
    }
    const actions = options.actions ?? [];
    const current =
        options.currentActionId === undefined
            ? actions.length
            : actions.findIndex((action) => action.id === options.currentActionId);
    const records = [...entries.values(), ...pending];
    for (const action of actions.slice(0, Math.max(0, current))) {
        const completedAt = action.completed_at;
        if (action.kind !== 'agent.run' || completedAt === null) continue;
        const recorded = records.some(
            (entry) =>
                (entry.actionId === action.id && entry.state === action.node) ||
                (entry.actionId === undefined &&
                    entry.state === action.node &&
                    action.started_at !== null &&
                    Date.parse(action.started_at) <= Date.parse(entry.at) &&
                    Date.parse(entry.at) <= Date.parse(completedAt)),
        );
        if (!recorded) throw new Error(`missing stage handoff for native action '${action.id}' (${action.node})`);
    }
    return selectPredecessors([...entries.values()], options);
}

/** How many characters of a predecessor's own prose the prompt carries. */
const PREDECESSOR_DETAIL_LIMIT = 240;

/**
 * A bounded prompt section describing settled predecessors (1555 R5).
 *
 * Host pauses receive the artifacts as work-item inputs; the fleet and subprocess surfaces receive a
 * prompt instead, so they must be told what the prior stages settled — otherwise a subprocess reviewer
 * re-derives state the run already proved, and a missing artifact looks identical to a clean stage.
 * The brief includes bounded validated payloads for remote recipients and immutable contract paths
 * for local recipients, preserving the run/action/attempt identity of the recorded settlement.
 */
export function describePredecessors(handoffs: readonly StageHandoff[], runDir = '.spur/run'): string {
    if (handoffs.length === 0) return '';
    const lines: string[] = ['', '## Settled predecessor stages (newest settlement first)', ''];
    for (const handoff of handoffs) {
        const files = handoff.filesChanged.filter((path) => path.length <= 512).slice(0, 16);
        const questions = handoff.openQuestions.slice(0, 4).map(bound);
        lines.push(
            `- **${handoff.state}** — ${handoff.outcome}, attempt ${handoff.attempt}, settled ${handoff.at}: ${bound(handoff.summary)}`,
        );
        if (handoff.verdict !== undefined) lines.push(`  verdict: ${bound(handoff.verdict)}`);
        if (files.length > 0) lines.push(`  files changed: ${files.join(', ')}`);
        if (questions.length > 0) {
            lines.push(`  open questions: ${questions.join('; ')}`);
        }
        lines.push(`  contract: ${settledStageHandoffPath(runDir, handoff)}`);
        // A remote recipient cannot dereference the sender's filesystem paths.
        lines.push(
            `  payload: ${JSON.stringify({
                handoff: {
                    ...handoff,
                    summary: handoff.summary.length > 80 ? `${handoff.summary.slice(0, 80)}…` : handoff.summary,
                    filesChanged: files,
                    openQuestions: questions,
                    ...(handoff.verdict === undefined ? {} : { verdict: bound(handoff.verdict) }),
                },
                omitted: {
                    filesChanged: handoff.filesChanged.length - files.length,
                    openQuestions: handoff.openQuestions.length - questions.length,
                },
            })}`,
        );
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
        const confined = await resolveConfinedPath(fs, fs.getProjectRoot(), path);
        if (!(await fs.exists(confined))) return null;
        const parsed = StageHandoffSchema.safeParse(JSON.parse(await fs.readFile(confined)));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}
