import { type ExternalJobRecord, externalJobRecordSchema } from '@gobing-ai/spur-contracts';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { RunDao } from '@gobing-ai/spur-domain';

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
