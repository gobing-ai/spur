import type { DbAdapter } from '@gobing-ai/ts-db';
import { BaseDao } from '@gobing-ai/ts-db';

/**
 * One validated daily history-anatomy observation (1621 R3).
 *
 * `day` is the local calendar date (`YYYY-MM-DD` in `time_zone`); `finding_keys_json` is the sorted
 * unique exact section-4 finding keys observed that day, where `[]` is a real observed day and a
 * missing row is unknown. The first validated observation for a day is immutable.
 */
export interface EvolutionDailyObservationRow {
    day: string;
    time_zone: string;
    since: string;
    until: string;
    report_digest: string;
    run_id: string;
    finding_keys_json: string;
    recorded_at: string;
}

/** Insert payload — same columns as the row (the day is the primary key). */
export type NewEvolutionDailyObservation = EvolutionDailyObservationRow;

function isMissingTable(error: unknown): boolean {
    return error instanceof Error && error.message.includes('no such table: evolution_daily_observations');
}

/** DAO for the prospective daily observation ledger (1621 R3, table 0067). */
export class EvolutionDailyObservationDao extends BaseDao {
    constructor(adapter: DbAdapter) {
        super(adapter);
    }

    /** The recorded observation for one local day, or `null` (unknown / missing table). */
    async findByDay(day: string): Promise<EvolutionDailyObservationRow | null> {
        try {
            const row = await this.adapter.queryFirst<EvolutionDailyObservationRow>(
                'SELECT day, time_zone, since, until, report_digest, run_id, finding_keys_json, recorded_at FROM evolution_daily_observations WHERE day = ?',
                day,
            );
            return row ?? null;
        } catch (error) {
            if (isMissingTable(error)) return null;
            throw error;
        }
    }

    /**
     * Record the first observation for a local day. A replay (existing row for the day) never
     * rewrites it; the caller compares `report_digest` to report a differing-later-report
     * diagnostic. A missing table degrades to `{ row, inserted: false, missing: true }` with the
     * input row so the caller can surface a typed skip.
     */
    async insertOnce(
        input: NewEvolutionDailyObservation,
    ): Promise<{ row: EvolutionDailyObservationRow; inserted: boolean; missing?: boolean }> {
        const existing = await this.findByDay(input.day);
        if (existing !== null) return { row: existing, inserted: false };
        try {
            await this.adapter.run(
                'INSERT INTO evolution_daily_observations (day, time_zone, since, until, report_digest, run_id, finding_keys_json, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(day) DO NOTHING',
                input.day,
                input.time_zone,
                input.since,
                input.until,
                input.report_digest,
                input.run_id,
                input.finding_keys_json,
                input.recorded_at,
            );
        } catch (error) {
            if (!isMissingTable(error)) throw error;
            return { row: input, inserted: false, missing: true };
        }
        const row = await this.findByDay(input.day);
        return { row: row ?? input, inserted: row !== null && row.run_id === input.run_id };
    }

    /** Local days in `[fromDay, toDay]` inclusive, ascending — bounded (default 60, cap 365). */
    async listRange(fromDay: string, toDay: string, limit = 60): Promise<EvolutionDailyObservationRow[]> {
        try {
            return await this.adapter.queryAll<EvolutionDailyObservationRow>(
                'SELECT day, time_zone, since, until, report_digest, run_id, finding_keys_json, recorded_at FROM evolution_daily_observations WHERE day >= ? AND day <= ? ORDER BY day ASC LIMIT ?',
                fromDay,
                toDay,
                Math.max(1, Math.min(limit, 365)),
            );
        } catch (error) {
            if (isMissingTable(error)) return [];
            throw error;
        }
    }
}
