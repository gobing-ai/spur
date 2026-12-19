import type { DbAdapter } from '@gobing-ai/ts-db';
import { BaseDao } from '@gobing-ai/ts-db';

/** Outcomes a trial can record; `promoted`/`pr-opened` are positive, the rest feed SIM. */
// 1621 R2: `evaluating` is the neutral intake outcome (a filed/linked task is not yet a measured
// success) — it is deliberately in neither the positive nor the negative set.
export type EvolutionTrialOutcome = 'promoted' | 'pr-opened' | 'rejected' | 'reverted' | 'error' | 'evaluating';

/** Outcomes that make a trial a negative result worth remembering (SIM). */
export const NEGATIVE_TRIAL_OUTCOMES: readonly EvolutionTrialOutcome[] = ['rejected', 'reverted', 'error'];

/** Outcomes that make a trial a prior success worth recalling (SIM positive memory, task 1509). */
export const POSITIVE_TRIAL_OUTCOMES: readonly EvolutionTrialOutcome[] = ['promoted', 'pr-opened'];

/** Raw `evolution_trials` row (column names match the 0059 schema). */
export interface EvolutionTrialRow {
    id: string;
    proposal_id: string;
    /** Workflow/eval run that measured the delta; null for an operator-recorded trial. */
    run_id: string | null;
    /** JSON object of measured metric deltas. */
    measured_delta_json: string;
    outcome: string;
    /** Required by the service for `rejected`/`reverted`/`error`; nullable at the DB layer. */
    negative_root_cause: string | null;
    created_at: string;
}

/** Insert payload — ids via `createId('evt')`, RFC3339 stamps. */
export interface NewEvolutionTrial {
    id: string;
    proposal_id: string;
    run_id?: string | null;
    measured_delta_json: string;
    outcome: EvolutionTrialOutcome;
    negative_root_cause?: string | null;
    created_at: string;
}

/** A negative trial joined to the proposal it invalidated — the SIM read shape. */
export interface EvolutionNegativeTrial {
    id: string;
    proposal_id: string;
    source: string;
    finding_key: string;
    target_surface: string;
    target_path: string;
    /** The hypothesis that failed, so a new proposal can be compared against it. */
    hypothesis: string;
    measured_delta_json: string;
    outcome: string;
    negative_root_cause: string | null;
    created_at: string;
}

/** Range query for {@link EvolutionTrialDao.listByOutcomeInRange} (1621 R3 attribution read). */
export interface EvolutionTrialRangeQuery {
    outcome: EvolutionTrialOutcome;
    /** Inclusive lower bound on `created_at` (RFC3339). */
    from: string;
    /** Exclusive upper bound on `created_at` (RFC3339). */
    to: string;
    /** Max rows (oldest first). Default 500, hard cap 5000. */
    limit?: number;
}

/** Filter for {@link EvolutionTrialDao.listNegative}. */
export interface EvolutionNegativeTrialQuery {
    /** Proposal dedupe key (narrows to one target). */
    findingKey?: string;
    targetPath?: string;
    /** Max rows (newest first). Default 100. */
    limit?: number;
}

/** A positive trial joined to the proposal it promoted — the prior-success read shape. */
export interface EvolutionPositiveTrial {
    id: string;
    proposal_id: string;
    source: string;
    finding_key: string;
    target_surface: string;
    target_path: string;
    /** The hypothesis that won, so a new proposal can build on it. */
    hypothesis: string;
    measured_delta_json: string;
    outcome: string;
    created_at: string;
}

/** Filter for {@link EvolutionTrialDao.listPositive}. */
export interface EvolutionPositiveTrialQuery {
    /** Proposal dedupe key (narrows to one target). */
    findingKey?: string;
    targetPath?: string;
    /** Proposal target surface — e.g. `skill` scopes the GEPA optimizer's recall. */
    targetSurface?: string;
    /** Max rows (newest first). Default 100. */
    limit?: number;
}

/** Plan for the atomic trial-record write — see {@link EvolutionTrialDao.recordWithStatus}. */
export interface EvolutionTrialRecord {
    trial: NewEvolutionTrial;
    /** The proposal the trial belongs to; its status/cooldown move in the same batch. */
    proposalId: string;
    status: string;
    cooldown_until: string | null;
    updated_at: string;
}

const COLUMNS = `id, proposal_id, run_id, measured_delta_json, outcome, negative_root_cause, created_at`;

/** Reads tolerate a missing table (foundation-only DBs), like {@link EvolutionProposalDao}. */
function isMissingTable(error: unknown): boolean {
    return error instanceof Error && error.message.includes('no such table: evolution_');
}

/**
 * DAO for the Self-Improvement Memory trial ledger (I622 R6, task 1490).
 *
 * `listNegative` is what stops an RSI loop from re-proposing a dead end: it joins each
 * `rejected`/`reverted`/`error` trial to its proposal so the caller sees the hypothesis and root
 * cause that already failed for a `(finding_key, target_path)`.
 */
export class EvolutionTrialDao extends BaseDao {
    constructor(adapter: DbAdapter) {
        super(adapter);
    }

    async insert(input: NewEvolutionTrial): Promise<EvolutionTrialRow> {
        const [row] = await this.adapter.queryAll<EvolutionTrialRow>(
            `INSERT INTO evolution_trials (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${COLUMNS}`,
            input.id,
            input.proposal_id,
            input.run_id ?? null,
            input.measured_delta_json,
            input.outcome,
            input.negative_root_cause ?? null,
            input.created_at,
        );
        if (row === undefined) throw new Error(`evolution trial insert returned no row for ${input.id}`);
        return row;
    }

    /**
     * Record one trial and move its proposal's status/cooldown in the same all-or-nothing write
     * (I622 R6 of task 1491). Two statements, one batch: a trial row can never land without the
     * proposal update that records what the outcome meant.
     */
    async recordWithStatus(record: EvolutionTrialRecord): Promise<EvolutionTrialRow> {
        const { trial } = record;
        const params = [
            trial.id,
            trial.proposal_id,
            trial.run_id ?? null,
            trial.measured_delta_json,
            trial.outcome,
            trial.negative_root_cause ?? null,
            trial.created_at,
        ];
        await this.adapter.batch([
            { sql: `INSERT INTO evolution_trials (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`, params },
            {
                sql: 'UPDATE evolution_proposals SET status = ?, cooldown_until = ?, updated_at = ? WHERE id = ?',
                params: [record.status, record.cooldown_until, record.updated_at, record.proposalId],
            },
        ]);
        const [row] = await this.adapter.queryAll<EvolutionTrialRow>(
            `SELECT ${COLUMNS} FROM evolution_trials WHERE id = ?`,
            trial.id,
        );
        if (row === undefined) throw new Error(`evolution trial insert returned no row for ${trial.id}`);
        return row;
    }

    /**
     * Guarded variant of {@link recordWithStatus} for I66 measured outcomes (task 1538).
     *
     * `proposal_id` is bound through a scalar subquery on the snapshot the evidence was produced
     * against: if another writer moved the proposal after the caller's read, the subquery yields NULL,
     * the NOT NULL constraint aborts, and the batch rolls back — neither the trial nor the status
     * overwrite lands. A concurrent recorder of the same decision aborts on the primary key the same
     * way. A resolved promise therefore always means THIS call wrote the row; on a throw the caller
     * rereads by id to replay or classify the refusal.
     */
    async recordOnceWithStatus(
        record: EvolutionTrialRecord,
        expected: { status: string; updated_at: string },
    ): Promise<EvolutionTrialRow> {
        const { trial } = record;
        await this.adapter.batch([
            {
                sql: `INSERT INTO evolution_trials (${COLUMNS}) VALUES (?, (SELECT id FROM evolution_proposals WHERE id = ? AND status = ? AND updated_at = ?), ?, ?, ?, ?, ?)`,
                params: [
                    trial.id,
                    record.proposalId,
                    expected.status,
                    expected.updated_at,
                    trial.run_id ?? null,
                    trial.measured_delta_json,
                    trial.outcome,
                    trial.negative_root_cause ?? null,
                    trial.created_at,
                ],
            },
            {
                sql: 'UPDATE evolution_proposals SET status = ?, cooldown_until = ?, updated_at = ? WHERE id = ? AND status = ? AND updated_at = ?',
                params: [
                    record.status,
                    record.cooldown_until,
                    record.updated_at,
                    record.proposalId,
                    expected.status,
                    expected.updated_at,
                ],
            },
        ]);
        const row = await this.findById(trial.id);
        if (row === null) throw new Error(`evolution trial insert returned no row for ${trial.id}`);
        return row;
    }

    /** Bounded rows of one outcome created in `[from, to)` — the attribution window read. */
    async listByOutcomeInRange(query: EvolutionTrialRangeQuery): Promise<EvolutionTrialRow[]> {
        try {
            const limit = Math.max(1, Math.min(query.limit ?? 500, 5000));
            return await this.adapter.queryAll<EvolutionTrialRow>(
                `SELECT ${COLUMNS} FROM evolution_trials WHERE outcome = ? AND created_at >= ? AND created_at < ? ORDER BY created_at ASC LIMIT ?`,
                query.outcome,
                query.from,
                query.to,
                limit,
            );
        } catch (error) {
            if (isMissingTable(error)) return [];
            throw error;
        }
    }

    /** Every trial recorded against one proposal, newest first. */
    /**
     * Deterministic-id lookup (I66 task 1538).
     *
     * The trial primary key is derived from the decision fingerprint, so this read is the idempotency
     * guard: an existing row means the decision was already recorded and must be replayed, not
     * appended. Tolerates a missing table like the other reads.
     */
    async findById(id: string): Promise<EvolutionTrialRow | null> {
        try {
            const [row] = await this.adapter.queryAll<EvolutionTrialRow>(
                `SELECT ${COLUMNS} FROM evolution_trials WHERE id = ?`,
                id,
            );
            return row ?? null;
        } catch (error) {
            if (isMissingTable(error)) return null;
            throw error;
        }
    }

    async listForProposal(proposalId: string): Promise<EvolutionTrialRow[]> {
        return this.adapter
            .queryAll<EvolutionTrialRow>(
                `SELECT ${COLUMNS} FROM evolution_trials WHERE proposal_id = ? ORDER BY created_at DESC, id DESC`,
                proposalId,
            )
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
    }

    /** Negative trials (optionally narrowed by dedupe key), newest first, with their proposal rows. */
    async listNegative(query: EvolutionNegativeTrialQuery = {}): Promise<EvolutionNegativeTrial[]> {
        const { clause, params } = this.outcomeFilter(NEGATIVE_TRIAL_OUTCOMES, query);
        return this.adapter
            .queryAll<EvolutionNegativeTrial>(
                `SELECT t.id, t.proposal_id, p.source, p.finding_key, p.target_surface, p.target_path,
                        p.hypothesis, t.measured_delta_json, t.outcome, t.negative_root_cause, t.created_at
                 FROM evolution_trials t
                 JOIN evolution_proposals p ON p.id = t.proposal_id
                 WHERE ${clause}
                 ORDER BY t.created_at DESC, t.id DESC
                 LIMIT ?`,
                ...params,
                query.limit ?? 100,
            )
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
    }

    /**
     * Promoted / PR-opened trials, newest first, with their proposal rows (task 1509).
     *
     * The prior-success half of SIM: a caller about to propose again reads what already won for a
     * `(finding_key, target_path)` and its measured delta, instead of only what already failed.
     */
    async listPositive(query: EvolutionPositiveTrialQuery = {}): Promise<EvolutionPositiveTrial[]> {
        const { clause, params } = this.outcomeFilter(POSITIVE_TRIAL_OUTCOMES, query);
        const surfaceClause = query.targetSurface === undefined ? '' : ' AND p.target_surface = ?';
        if (query.targetSurface !== undefined) params.push(query.targetSurface);
        return this.adapter
            .queryAll<EvolutionPositiveTrial>(
                `SELECT t.id, t.proposal_id, p.source, p.finding_key, p.target_surface, p.target_path,
                        p.hypothesis, t.measured_delta_json, t.outcome, t.created_at
                 FROM evolution_trials t
                 JOIN evolution_proposals p ON p.id = t.proposal_id
                 WHERE ${clause}${surfaceClause}
                 ORDER BY t.created_at DESC, t.id DESC
                 LIMIT ?`,
                ...params,
                query.limit ?? 100,
            )
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
    }

    /** Shared `outcome IN (…)` predicate plus the optional proposal-key filters. */
    private outcomeFilter(
        outcomes: readonly EvolutionTrialOutcome[],
        query: { findingKey?: string; targetPath?: string },
    ): { clause: string; params: unknown[] } {
        const clauses = [`t.outcome IN (${outcomes.map(() => '?').join(', ')})`];
        const params: unknown[] = [...outcomes];
        if (query.findingKey !== undefined) {
            clauses.push('p.finding_key = ?');
            params.push(query.findingKey);
        }
        if (query.targetPath !== undefined) {
            clauses.push('p.target_path = ?');
            params.push(query.targetPath);
        }
        return { clause: clauses.join(' AND '), params };
    }
}
