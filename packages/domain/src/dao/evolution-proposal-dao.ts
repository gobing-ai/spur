import type { DbAdapter } from '@gobing-ai/ts-db';
import { BaseDao } from '@gobing-ai/ts-db';

/**
 * Vocabularies live here, not in the table (I622 R5): SQLite cannot alter a CHECK, so the
 * `0059` migration constrains only `autonomy_tier`, the FK and the active-key dedupe index.
 */
export type EvolutionProposalSource =
    | 'history-anatomy'
    | 'workflow-profile'
    | 'rule-trace'
    | 'decision-reliability'
    | 'spur-doctor'
    | 'canary-rollback'
    /** I624's cross-project aggregator (1490 R8). */
    | 'cross-project-aggregator';

/** The surface a proposal targets — closed now, extended only with a deliberate schema review. */
export type EvolutionTargetSurface = 'rule' | 'workflow' | 'decision' | 'skill' | 'budget' | 'code';

/** `queued`/`evaluating` are the *active* statuses the partial unique index dedupes on. */
export type EvolutionProposalStatus =
    | 'queued'
    | 'evaluating'
    | 'promoted'
    | 'pr-opened'
    | 'rejected'
    | 'reverted'
    | 'suppressed';

/** Autonomous execution tier this proposal is allowed to reach (0 = propose only … 3 = auto-apply). */
export type EvolutionAutonomyTier = 0 | 1 | 2 | 3;

/** Raw `evolution_proposals` row (column names match the 0059 schema). */
export interface EvolutionProposalRow {
    id: string;
    source: string;
    finding_key: string;
    target_surface: string;
    target_path: string;
    autonomy_tier: number;
    hypothesis: string;
    /** JSON object of expected metric deltas, as written by the caller. */
    expected_delta_json: string;
    status: string;
    /** RFC3339 UTC; null when no cooldown applies. */
    cooldown_until: string | null;
    /** Report path, run id or trace ref that produced the proposal. */
    evidence_ref: string | null;
    created_at: string;
    updated_at: string;
}

/** Insert payload — every column is caller-supplied (ids via `createId('evp')`, RFC3339 stamps). */
export interface NewEvolutionProposal {
    id: string;
    source: EvolutionProposalSource;
    finding_key: string;
    target_surface: EvolutionTargetSurface;
    target_path: string;
    autonomy_tier: EvolutionAutonomyTier;
    hypothesis: string;
    expected_delta_json: string;
    status: EvolutionProposalStatus;
    cooldown_until?: string | null;
    evidence_ref?: string | null;
    created_at: string;
    updated_at: string;
}

/** Filter for {@link EvolutionProposalDao.list}. */
export interface EvolutionProposalQuery {
    /** Only rows whose `status` is in this set. */
    statuses?: readonly EvolutionProposalStatus[];
    /** Only rows targeting this surface path. */
    targetPath?: string;
    /** Max rows. Default 100. */
    limit?: number;
    /** Row ordering: newest `updated_at` first (default) or FIFO `created_at` ascending. */
    order?: 'updated_desc' | 'created_asc';
}

/** A write the ingest bracket applies atomically — see {@link EvolutionProposalDao.applyIngest}. */
export interface EvolutionProposalTouch {
    id: string;
    evidence_ref: string | null;
    updated_at: string;
}

/** Plan of proposal writes applied as one all-or-nothing batch. */
export interface EvolutionIngestPlan {
    inserts?: readonly NewEvolutionProposal[];
    touches?: readonly EvolutionProposalTouch[];
}

const COLUMNS = `id, source, finding_key, target_surface, target_path, autonomy_tier, hypothesis,
    expected_delta_json, status, cooldown_until, evidence_ref, created_at, updated_at`;

const INSERT_SQL = `INSERT INTO evolution_proposals (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const ACTIVE_STATUSES: readonly EvolutionProposalStatus[] = ['queued', 'evaluating'];

/** Reads tolerate a missing table (foundation-only DBs), like the other CLI-owned DAOs. */
function isMissingTable(error: unknown): boolean {
    return error instanceof Error && error.message.includes('no such table: evolution_');
}

/** Bind order for {@link EvolutionProposalDao.insert} / the ingest batch. */
function insertParams(input: NewEvolutionProposal): unknown[] {
    return [
        input.id,
        input.source,
        input.finding_key,
        input.target_surface,
        input.target_path,
        input.autonomy_tier,
        input.hypothesis,
        input.expected_delta_json,
        input.status,
        input.cooldown_until ?? null,
        input.evidence_ref ?? null,
        input.created_at,
        input.updated_at,
    ];
}

/**
 * DAO for the RSI proposal queue (I622 R6, task 1490).
 *
 * The partial unique index `evolution_proposals_active_key_idx` is the arbiter of "one active
 * proposal per `(finding_key, target_path)`": a concurrent second insert throws instead of
 * duplicating, and the service updates in place on the ordinary path.
 */
export class EvolutionProposalDao extends BaseDao {
    constructor(adapter: DbAdapter) {
        super(adapter);
    }

    async insert(input: NewEvolutionProposal): Promise<EvolutionProposalRow> {
        const [row] = await this.adapter.queryAll<EvolutionProposalRow>(
            `${INSERT_SQL} RETURNING ${COLUMNS}`,
            ...insertParams(input),
        );
        if (row === undefined) throw new Error(`evolution proposal insert returned no row for ${input.id}`);
        return row;
    }

    /**
     * Apply an ingest plan as one all-or-nothing write (I622 R5).
     *
     * The service decides each item from reads first; this brackets the writes so a failure —
     * notably the partial unique index rejecting a concurrent duplicate — leaves no partial
     * ingest behind. `adapter.batch` is the adapter's atomic primitive; a drizzle `tx` bracket
     * is NOT usable here because its synchronous bun:sqlite driver does not roll back an awaited
     * callback.
     */
    async applyIngest(plan: EvolutionIngestPlan): Promise<void> {
        const operations = [
            ...(plan.inserts ?? []).map((input) => ({ sql: INSERT_SQL, params: insertParams(input) })),
            ...(plan.touches ?? []).map((touch) => ({
                sql: 'UPDATE evolution_proposals SET evidence_ref = ?, updated_at = ? WHERE id = ?',
                params: [touch.evidence_ref, touch.updated_at, touch.id],
            })),
        ];
        if (operations.length === 0) return;
        await this.adapter.batch(operations);
    }

    /** One proposal by id, or null. */
    async findById(id: string): Promise<EvolutionProposalRow | null> {
        const rows = await this.adapter
            .queryAll<EvolutionProposalRow>(`SELECT ${COLUMNS} FROM evolution_proposals WHERE id = ?`, id)
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
        return rows[0] ?? null;
    }

    /** The active (`queued`/`evaluating`) proposal for a dedupe key, or null. */
    async findActive(findingKey: string, targetPath: string): Promise<EvolutionProposalRow | null> {
        const rows = await this.adapter
            .queryAll<EvolutionProposalRow>(
                `SELECT ${COLUMNS} FROM evolution_proposals
                 WHERE finding_key = ? AND target_path = ? AND status IN (?, ?)`,
                findingKey,
                targetPath,
                ...ACTIVE_STATUSES,
            )
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
        return rows[0] ?? null;
    }

    /** Refresh the evidence pointer of a re-observed proposal (dedupe path). */
    async touch(id: string, evidenceRef: string | null, updatedAt: string): Promise<void> {
        await this.adapter.run(
            'UPDATE evolution_proposals SET evidence_ref = ?, updated_at = ? WHERE id = ?',
            evidenceRef,
            updatedAt,
            id,
        );
    }

    /** Move a proposal to a terminal/evaluating status, optionally arming a cooldown. */
    async updateStatus(
        id: string,
        status: EvolutionProposalStatus,
        cooldownUntil: string | null,
        updatedAt: string,
    ): Promise<void> {
        await this.adapter.run(
            'UPDATE evolution_proposals SET status = ?, cooldown_until = ?, updated_at = ? WHERE id = ?',
            status,
            cooldownUntil,
            updatedAt,
            id,
        );
    }

    /** Newest `updated_at` first. */
    async list(query: EvolutionProposalQuery = {}): Promise<EvolutionProposalRow[]> {
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (query.statuses !== undefined && query.statuses.length > 0) {
            clauses.push(`status IN (${query.statuses.map(() => '?').join(', ')})`);
            params.push(...query.statuses);
        }
        if (query.targetPath !== undefined) {
            clauses.push('target_path = ?');
            params.push(query.targetPath);
        }
        const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
        const orderBy = query.order === 'created_asc' ? 'created_at ASC, id ASC' : 'updated_at DESC, id DESC';
        return this.adapter
            .queryAll<EvolutionProposalRow>(
                `SELECT ${COLUMNS} FROM evolution_proposals ${where} ORDER BY ${orderBy} LIMIT ?`,
                ...params,
                query.limit ?? 100,
            )
            .catch((error: unknown) => {
                if (isMissingTable(error)) return [];
                throw error;
            });
    }
}
