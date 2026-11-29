import type { DbAdapter } from '@gobing-ai/ts-db';
import { BaseDao } from '@gobing-ai/ts-db';

/** Outcomes a trial can record; `promoted`/`pr-opened` are positive, the rest feed SIM. */
export type EvolutionTrialOutcome = 'promoted' | 'pr-opened' | 'rejected' | 'reverted' | 'error';

/** Outcomes that make a trial a negative result worth remembering (SIM). */
export const NEGATIVE_TRIAL_OUTCOMES: readonly EvolutionTrialOutcome[] = ['rejected', 'reverted', 'error'];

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

/** Filter for {@link EvolutionTrialDao.listNegative}. */
export interface EvolutionNegativeTrialQuery {
    /** Proposal dedupe key (narrows to one target). */
    findingKey?: string;
    targetPath?: string;
    /** Max rows (newest first). Default 100. */
    limit?: number;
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

    /** Every trial recorded against one proposal, newest first. */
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
        const clauses = [`t.outcome IN (${NEGATIVE_TRIAL_OUTCOMES.map(() => '?').join(', ')})`];
        const params: unknown[] = [...NEGATIVE_TRIAL_OUTCOMES];
        if (query.findingKey !== undefined) {
            clauses.push('p.finding_key = ?');
            params.push(query.findingKey);
        }
        if (query.targetPath !== undefined) {
            clauses.push('p.target_path = ?');
            params.push(query.targetPath);
        }
        return this.adapter
            .queryAll<EvolutionNegativeTrial>(
                `SELECT t.id, t.proposal_id, p.source, p.finding_key, p.target_surface, p.target_path,
                        p.hypothesis, t.measured_delta_json, t.outcome, t.negative_root_cause, t.created_at
                 FROM evolution_trials t
                 JOIN evolution_proposals p ON p.id = t.proposal_id
                 WHERE ${clauses.join(' AND ')}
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
}
