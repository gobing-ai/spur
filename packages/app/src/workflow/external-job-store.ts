import { type ExternalJobRecord, externalJobRecordSchema, jobCancelResultSchema } from '@gobing-ai/spur-contracts';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { RunDao } from '@gobing-ai/spur-domain';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import { redactAndBound } from '../observability/agent-execution';
import { childProcessEnv } from './actions/child-env';

/** Run-metadata key holding the `"<node>:<id>"` → record map (ADR-154). */
export const EXTERNAL_JOBS_KEY = 'externalJobs';

/** Record map key for one action: the state/node id plus the author-stable action `id`. */
export function externalJobKey(record: Pick<ExternalJobRecord, 'node' | 'id'>): string {
    return `${record.node}:${record.id}`;
}

/**
 * Tolerant reader for the run's external-job map.
 *
 * Run metadata is written by several producers, so anything malformed is skipped rather than
 * thrown: a half-written record must not fail a run that is merely inspecting its own pauses.
 * Mirrors `readHostPauses` (`host-pause.ts`).
 */
export function readExternalJobs(metadata: unknown): Record<string, ExternalJobRecord> {
    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
    const raw = (metadata as Record<string, unknown>)[EXTERNAL_JOBS_KEY];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, ExternalJobRecord> = {};
    for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
        const parsed = externalJobRecordSchema.safeParse(entry);
        if (parsed.success) out[key] = parsed.data;
    }
    return out;
}

/** Read one record from a raw run-metadata value. */
export function readExternalJob(metadata: unknown, key: string): ExternalJobRecord | null {
    return readExternalJobs(metadata)[key] ?? null;
}

/**
 * Durable external-job records on the run row.
 *
 * `put` patches ONE map member through `RunDao.mergeMetadata` (`json_patch`), which merges object
 * members instead of replacing the map — so a concurrent cancel write for another job survives.
 * Writing the whole map would clobber it.
 */
export class ExternalJobStore {
    constructor(private readonly getDb: () => Promise<DbAdapter>) {}

    /** The database this store reads and writes through (the daemon enqueue needs it too). */
    async database(): Promise<DbAdapter> {
        return await this.getDb();
    }

    /** Read the record for `(runId, key)`, or null when none was recorded yet. */
    async get(runId: string, key: string): Promise<ExternalJobRecord | null> {
        const row = await new RunDao(await this.getDb()).findById(runId);
        if (row === null || row === undefined) return null;
        return readExternalJob(parseMetadata(row.metadataJson), key);
    }

    /** Persist one record as a single atomic metadata patch. */
    async put(runId: string, record: ExternalJobRecord): Promise<void> {
        await new RunDao(await this.getDb()).mergeMetadata(runId, {
            [EXTERNAL_JOBS_KEY]: { [externalJobKey(record)]: record },
        });
    }
}

/** Parse a persisted `metadata_json` string; an empty or malformed value reads as `{}`. */
function parseMetadata(raw: string | null | undefined): Record<string, unknown> {
    if (raw === null || raw === undefined || raw === '') return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

/** One downstream cancel attempted for a cancelled run. */
export interface ExternalCancelOutcome {
    /** Record key (`<node>:<id>`). */
    key: string;
    /** Downstream job id the cancel addressed. */
    jobId: string;
    /** True only when the downstream answered a valid `{ cancelled: true }`. */
    ok: boolean;
    /** Downstream message, stderr tail, or the reason no cancel ran. */
    message: string;
}

/** Bound on a cancel message kept in the result (redacted first). */
const CANCEL_MESSAGE_BOUND = 2_000;

/**
 * Cancel the remote side of every non-terminal external job a run is waiting on (D93 R1/R2).
 *
 * The run's own cancellation already happened before this is called, so nothing here can change
 * `finalized`/`status`: a provider outage must never leave a run un-cancellable. The stored
 * `cancel.argv` is used rather than the current definition, because the YAML may have drifted or the
 * worker may be gone. Records already terminal are skipped; a record with no cancel verb is
 * reported, not mutated.
 */
export async function cancelExternalJobs(
    db: DbAdapter,
    runId: string,
    processExecutor: ProcessExecutor,
    secretValues: readonly string[] = [],
): Promise<ExternalCancelOutcome[]> {
    const row = await new RunDao(db).findById(runId);
    if (row === null || row === undefined) return [];
    const jobs = readExternalJobs(parseMetadata(row.metadataJson));
    const store = new ExternalJobStore(async () => db);
    const outcomes: ExternalCancelOutcome[] = [];

    for (const [key, record] of Object.entries(jobs)) {
        if (record.state === 'succeeded' || record.state === 'failed') continue;
        // D95: an `admitting` record has no downstream job yet, so there is nothing to cancel.
        if (record.jobId === null) continue;
        const jobId = record.jobId;
        const cancel = record.cancel;
        if (cancel === null) {
            outcomes.push({ key, jobId, ok: false, message: 'no cancel verb' });
            continue;
        }
        const argv = cancel.argv.map((part) => part.replaceAll('{jobId}', jobId));
        const command = argv[0] ?? '';
        let ok = false;
        let message = '';
        try {
            const result = await processExecutor.run({
                command,
                args: argv.slice(1),
                env: childProcessEnv(),
                timeout: record.commandTimeoutMs,
            });
            const answer = parseCancelAnswer(result.stdout);
            ok = result.exitCode === 0 && answer !== null && answer.cancelled;
            message =
                answer?.message ??
                (result.exitCode === 0
                    ? ok
                        ? 'cancelled'
                        : 'downstream refused the cancel'
                    : `\`${command}\` exited ${String(result.exitCode)}${stderrTail(result.stderr)}`);
        } catch (error) {
            message = `cancel command failed: ${(error as Error).message}`;
        }
        // The record must read terminal so a later resume does not re-poll a job we cancelled.
        await store.put(runId, {
            ...record,
            state: 'failed',
            message: 'cancelled',
            terminalAt: new Date().toISOString(),
        });
        outcomes.push({
            key,
            jobId: record.jobId,
            ok,
            message: redactAndBound(message, secretValues, CANCEL_MESSAGE_BOUND),
        });
    }
    return outcomes;
}

/** Parse a `spur.job/v1` cancel answer; malformed JSON reads as `null`. */
function parseCancelAnswer(stdout: string): { cancelled: boolean; message?: string } | null {
    try {
        const parsed = jobCancelResultSchema.safeParse(JSON.parse(stdout) as unknown);
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

/** Redacted-and-bounded stderr tail for a failed cancel command. */
function stderrTail(stderr: string): string {
    const trimmed = stderr.trim();
    return trimmed === '' ? '' : `: ${trimmed.slice(0, CANCEL_MESSAGE_BOUND)}`;
}

/** One row of the cross-run external-job list (D93 R1). */
export interface ExternalJobListRow {
    /** Record key (`<node>:<id>`). */
    key: string;
    /** Run that submitted the job. */
    runId: string;
    /** Workflow name of that run. */
    workflow: string;
    /** Run status at read time. */
    runStatus: string;
    /** Job view fields, identical to the progress projection's `externalJobs` entries. */
    node: string;
    provider: string | null;
    /** Downstream job id; null while the record is still admitting (D95). */
    jobId: string | null;
    /** Resource slot state, when the action declared a `resource` (D95). */
    admission?: ExternalJobRecord['admission'];
    state: ExternalJobRecord['state'];
    progress: number | null;
    message: string | null;
    submittedAt: string;
    elapsedMs: number;
}

/** Server-side cap on the cross-run list. */
export const EXTERNAL_JOB_LIST_LIMIT = 200;

/**
 * List every recorded external job across runs, newest `submittedAt` first (D93 R1).
 *
 * `status: 'active'` keeps only non-terminal records — what an operator is actually waiting on; `all`
 * includes settled jobs for an audit view. Deliberately a bounded full scan of runs carrying an
 * `externalJobs` key: a cross-run table with an index is D94's problem, and the cap keeps the scan
 * cheap (ADR-154 deferred the table).
 */
export async function listExternalJobs(
    db: DbAdapter,
    options: { status?: 'active' | 'all'; limit?: number; now?: number } = {},
): Promise<ExternalJobListRow[]> {
    const status = options.status ?? 'active';
    const limit = Math.min(options.limit ?? EXTERNAL_JOB_LIST_LIMIT, EXTERNAL_JOB_LIST_LIMIT);
    const now = options.now ?? Date.now();
    const rows = await new RunDao(db).runsWithExternalJobs();
    const items: ExternalJobListRow[] = [];
    for (const row of rows) {
        for (const [key, record] of Object.entries(readExternalJobs(parseMetadata(row.metadata_json)))) {
            if (status === 'active' && (record.state === 'succeeded' || record.state === 'failed')) continue;
            const submittedAt = Date.parse(record.submittedAt);
            const settleAt = record.terminalAt === null ? now : Date.parse(record.terminalAt);
            items.push({
                key,
                runId: row.id,
                workflow: row.workflow_name ?? 'unknown',
                runStatus: row.status,
                node: record.node,
                provider: record.provider,
                jobId: record.jobId,
                ...(record.admission === undefined ? {} : { admission: record.admission }),
                state: record.state,
                progress: record.progress,
                message: record.message,
                submittedAt: record.submittedAt,
                elapsedMs:
                    Number.isFinite(submittedAt) && Number.isFinite(settleAt) ? Math.max(0, settleAt - submittedAt) : 0,
            });
        }
    }
    items.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt) || a.key.localeCompare(b.key));
    return items.slice(0, limit);
}
