import type { DbAdapter } from '@gobing-ai/ts-db';
import { BaseDao } from '@gobing-ai/ts-db';

/**
 * Durable improvement-campaign lifetime and aggregate admission (I67 R2/R3, task 1539; ADR-158).
 *
 * This DAO owns SQL and transactional arbitration only. Policy — path safety, I64 binding
 * qualification, freeze/refusal decisions — lives in `packages/app/src/improvement-campaign/
 * service.ts`. Vocabularies stay in TypeScript (the `0060` migration constrains only counters and
 * ordinals) because SQLite cannot alter a CHECK when a later phase adds a value.
 *
 * Two invariants make the admission safe against concurrent controllers:
 *  - one activation lifetime per `campaignKey` (partial unique index on non-`closed` rows), and
 *  - credits move only in the same atomic batch as the admission insert, guarded on the campaign
 *    revision, so a zero-row insert can never consume credits and a replayed admission never
 *    spends them twice.
 */

/** Campaign lifetime status. `closed` is the only status the duplicate-activation index ignores. */
export type ImprovementCampaignStatus = 'active' | 'paused' | 'stopping' | 'exhausted' | 'closed';

/** Admission state; every non-`closed` state still owns the proposal claim. */
export type ImprovementCampaignExperimentState =
    | 'reserved'
    | 'launching'
    | 'running'
    | 'paused'
    | 'interrupted'
    | 'awaiting-decision'
    | 'blocked'
    | 'closed';

/** Raw `improvement_campaigns` row (column names match the `0060` schema). */
export interface ImprovementCampaignRow {
    id: string;
    campaign_key: string;
    definition_json: string;
    definition_hash: string;
    asset_hashes_json: string;
    status: string;
    /** Monotonic guard: every admission increments it, so a stale controller cannot win. */
    revision: number;
    activated_at: number;
    /** Absolute epoch-ms expiry, frozen at activation; never extended. */
    expires_at: number;
    updated_at: number;
    max_experiments: number;
    max_candidate_attempts: number;
    max_reserved_wall_ms: number;
    reserved_experiments: number;
    reserved_attempts: number;
    reserved_wall_ms: number;
}

/** Insert payload for one activation — every column caller-supplied (ids via `createId('imc')`). */
export interface NewImprovementCampaign {
    id: string;
    campaign_key: string;
    definition_json: string;
    definition_hash: string;
    asset_hashes_json: string;
    status: ImprovementCampaignStatus;
    revision: number;
    activated_at: number;
    expires_at: number;
    updated_at: number;
    max_experiments: number;
    max_candidate_attempts: number;
    max_reserved_wall_ms: number;
}

/** Raw `improvement_campaign_experiments` row (column names match the `0060` schema). */
export interface ImprovementCampaignExperimentRow {
    id: string;
    activation_id: string;
    proposal_id: string;
    /** Reserved before dispatch so a crash-before-launch can only ever re-launch the same id. */
    child_run_id: string;
    ordinal: number;
    /** The campaign revision this admission produced — the join key back to the counter update. */
    admission_revision: number;
    state: string;
    reserved_attempts: number;
    reserved_wall_ms: number;
    launch_spec_json: string;
    launch_spec_hash: string;
    reconciliation_json: string | null;
    created_at: number;
    updated_at: number;
}

/** One admission request: deterministic identity plus the whole-child reservation. */
export interface ImprovementCampaignAdmissionRequest {
    activationId: string;
    /** Deterministic from activation + ordinal, so a replay resolves to the same row. */
    admissionId: string;
    childRunId: string;
    proposalId: string;
    ordinal: number;
    /** The revision the caller read; a newer revision means another controller already spent. */
    expectedRevision: number;
    reservedAttempts: number;
    reservedWallMs: number;
    launchSpecJson: string;
    launchSpecHash: string;
    /** Injected epoch-ms clock (admission guard + audit columns). */
    now: number;
}

/** Why an admission did not happen. Never a refund: a refused or failed launch keeps nothing. */
export type ImprovementCampaignAdmissionRefusal =
    | 'unknown-activation'
    | 'not-active'
    | 'expired'
    | 'stale-revision'
    | 'credits-exhausted'
    | 'claim-conflict';

/** Result of {@link ImprovementCampaignDao.admitExperiment}. */
export type ImprovementCampaignAdmissionOutcome =
    | { admitted: true; admissionId: string; revision: number; replayed: boolean }
    | { admitted: false; reason: ImprovementCampaignAdmissionRefusal; revision: number | null };

const INSERT_ADMISSION_SQL = `
INSERT INTO improvement_campaign_experiments (
    id, activation_id, proposal_id, child_run_id, ordinal, admission_revision, state,
    reserved_attempts, reserved_wall_ms, launch_spec_json, launch_spec_hash, created_at, updated_at
)
SELECT ?, c.id, ?, ?, ?, c.revision + 1, 'reserved', ?, ?, ?, ?, ?, ?
FROM improvement_campaigns c
WHERE c.id = ?
  AND c.status = 'active'
  AND c.expires_at > ?
  AND c.revision = ?
  AND c.reserved_experiments + 1 <= c.max_experiments
  AND c.reserved_attempts + ? <= c.max_candidate_attempts
  AND c.reserved_wall_ms + ? <= c.max_reserved_wall_ms
`;

/**
 * The counter update re-requires the inserted admission id at the revision it produced, so a
 * zero-row insert (guard failed) leaves the counters untouched instead of minting credits.
 */
const CHARGE_ADMISSION_SQL = `
UPDATE improvement_campaigns
SET reserved_experiments = reserved_experiments + 1,
    reserved_attempts = reserved_attempts + ?,
    reserved_wall_ms = reserved_wall_ms + ?,
    revision = revision + 1,
    updated_at = ?
WHERE id = ?
  AND status = 'active'
  AND revision = ?
  AND EXISTS (
      SELECT 1 FROM improvement_campaign_experiments e
      WHERE e.id = ?
        AND e.activation_id = improvement_campaigns.id
        AND e.admission_revision = improvement_campaigns.revision + 1
  )
`;

/** The synchronous bun:sqlite surface this DAO needs (mirrors `InboxDao`'s documented pattern). */
interface SyncClient {
    transaction: <T>(fn: () => T) => () => T;
    prepare: (sql: string) => {
        all: (...params: unknown[]) => unknown[];
        run: (...params: unknown[]) => unknown;
    };
}

/** The transaction-scoped handle one admission bracket writes through. */
interface SyncTx {
    one: <T>(sql: string, ...params: unknown[]) => T | undefined;
    run: (sql: string, params: readonly unknown[]) => void;
}

/** Build the handle for one open bracket; statements are prepared per call (a tick is rare). */
function syncHandle(client: SyncClient): SyncTx {
    return {
        one: <T>(sql: string, ...params: unknown[]): T | undefined => (client.prepare(sql).all(...params) as T[])[0],
        run: (sql: string, params: readonly unknown[]): void => {
            client.prepare(sql).run(...params);
        },
    };
}

/** Campaign lifetime + aggregate admission persistence. */
export class ImprovementCampaignDao extends BaseDao {
    constructor(adapter: DbAdapter) {
        super(adapter);
    }

    /** Insert one activation. A duplicate open `campaignKey` throws (partial unique index). */
    async insertActivation(row: NewImprovementCampaign): Promise<void> {
        await this.adapter.run(
            `INSERT INTO improvement_campaigns (
                id, campaign_key, definition_json, definition_hash, asset_hashes_json, status, revision,
                activated_at, expires_at, updated_at,
                max_experiments, max_candidate_attempts, max_reserved_wall_ms,
                reserved_experiments, reserved_attempts, reserved_wall_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0)`,
            row.id,
            row.campaign_key,
            row.definition_json,
            row.definition_hash,
            row.asset_hashes_json,
            row.status,
            row.revision,
            row.activated_at,
            row.expires_at,
            row.updated_at,
            row.max_experiments,
            row.max_candidate_attempts,
            row.max_reserved_wall_ms,
        );
    }

    /** One activation by id, or undefined. */
    async findActivation(id: string): Promise<ImprovementCampaignRow | undefined> {
        return this.adapter.queryFirst<ImprovementCampaignRow>('SELECT * FROM improvement_campaigns WHERE id = ?', id);
    }

    /** The non-closed activation for a campaign key, or undefined. */
    async findOpenActivationByKey(campaignKey: string): Promise<ImprovementCampaignRow | undefined> {
        return this.adapter.queryFirst<ImprovementCampaignRow>(
            "SELECT * FROM improvement_campaigns WHERE campaign_key = ? AND status <> 'closed'",
            campaignKey,
        );
    }

    /** Activations, newest first. */
    async listActivations(limit = 50): Promise<ImprovementCampaignRow[]> {
        return this.adapter.queryAll<ImprovementCampaignRow>(
            'SELECT * FROM improvement_campaigns ORDER BY activated_at DESC, id LIMIT ?',
            limit,
        );
    }

    /**
     * Transition a lifetime status under a revision guard.
     *
     * Returns false when another controller moved the revision first — the caller re-reads rather
     * than retrying blindly.
     */
    async transitionStatus(input: {
        id: string;
        expectedRevision: number;
        status: ImprovementCampaignStatus;
        now: number;
    }): Promise<boolean> {
        await this.adapter.run(
            'UPDATE improvement_campaigns SET status = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?',
            input.status,
            input.now,
            input.id,
            input.expectedRevision,
        );
        const row = await this.findActivation(input.id);
        return row !== undefined && row.status === input.status && row.revision === input.expectedRevision + 1;
    }

    /** One admission by its deterministic id, or undefined. */
    async findExperiment(id: string): Promise<ImprovementCampaignExperimentRow | undefined> {
        return this.adapter.queryFirst<ImprovementCampaignExperimentRow>(
            'SELECT * FROM improvement_campaign_experiments WHERE id = ?',
            id,
        );
    }

    /** The non-closed admission owning a proposal, if any (the cross-campaign claim read). */
    async findOpenExperimentByProposal(proposalId: string): Promise<ImprovementCampaignExperimentRow | undefined> {
        return this.adapter.queryFirst<ImprovementCampaignExperimentRow>(
            "SELECT * FROM improvement_campaign_experiments WHERE proposal_id = ? AND state <> 'closed'",
            proposalId,
        );
    }

    /** The non-closed admissions of one activation, oldest first. */
    async listOpenExperiments(activationId: string): Promise<ImprovementCampaignExperimentRow[]> {
        return this.adapter.queryAll<ImprovementCampaignExperimentRow>(
            "SELECT * FROM improvement_campaign_experiments WHERE activation_id = ? AND state <> 'closed' ORDER BY ordinal",
            activationId,
        );
    }

    /** The admission an activation already owns for one proposal, whatever its state. */
    async findExperimentByProposal(
        activationId: string,
        proposalId: string,
    ): Promise<ImprovementCampaignExperimentRow | undefined> {
        return this.adapter.queryFirst<ImprovementCampaignExperimentRow>(
            'SELECT * FROM improvement_campaign_experiments WHERE activation_id = ? AND proposal_id = ?',
            activationId,
            proposalId,
        );
    }

    /**
     * Move one admission's state, optionally guarded on the states the caller believed it was in.
     *
     * A guard miss returns false: the caller re-reads and reconciles instead of overwriting a newer
     * observation (a late result never rewrites a newer admission revision).
     */
    async setExperimentState(input: {
        id: string;
        state: ImprovementCampaignExperimentState;
        /** States the transition is allowed from; omitted means no guard. */
        from?: readonly ImprovementCampaignExperimentState[];
        reconciliationJson?: string;
        launchSpecJson?: string;
        launchSpecHash?: string;
        now: number;
    }): Promise<boolean> {
        const guard = input.from !== undefined && input.from.length > 0;
        const states = input.from ?? [];
        const placeholders = states.map(() => '?').join(', ');
        await this.adapter.run(
            `UPDATE improvement_campaign_experiments
             SET state = ?,
                 reconciliation_json = COALESCE(?, reconciliation_json),
                 launch_spec_json = COALESCE(?, launch_spec_json),
                 launch_spec_hash = COALESCE(?, launch_spec_hash),
                 updated_at = ?
             WHERE id = ?${guard ? ` AND state IN (${placeholders})` : ''}`,
            input.state,
            input.reconciliationJson ?? null,
            input.launchSpecJson ?? null,
            input.launchSpecHash ?? null,
            input.now,
            input.id,
            ...states,
        );
        const row = await this.findExperiment(input.id);
        return row !== undefined && row.state === input.state;
    }

    /** Admissions of one activation, oldest first. */
    async listExperiments(activationId: string): Promise<ImprovementCampaignExperimentRow[]> {
        return this.adapter.queryAll<ImprovementCampaignExperimentRow>(
            'SELECT * FROM improvement_campaign_experiments WHERE activation_id = ? ORDER BY ordinal',
            activationId,
        );
    }

    /**
     * Admit one experiment: reserve a proposal claim, one experiment and the child's whole declared
     * attempts/wall, in one atomic batch.
     *
     * Replaying a deterministic `admissionId` returns the existing reservation and spends nothing.
     * Every other refusal leaves the campaign row byte-identical — credits are never refunded and
     * never double-charged.
     */
    async admitExperiment(request: ImprovementCampaignAdmissionRequest): Promise<ImprovementCampaignAdmissionOutcome> {
        return this.withAdmissionBracket((tx) => {
            const replay = tx.one<ImprovementCampaignExperimentRow>(
                'SELECT * FROM improvement_campaign_experiments WHERE id = ?',
                request.admissionId,
            );
            if (replay !== undefined) {
                return {
                    admitted: true,
                    admissionId: replay.id,
                    revision: replay.admission_revision,
                    replayed: true,
                };
            }
            const before = tx.one<ImprovementCampaignRow>(
                'SELECT * FROM improvement_campaigns WHERE id = ?',
                request.activationId,
            );
            if (before === undefined) return { admitted: false, reason: 'unknown-activation', revision: null };

            const refused = classifyRefusal(before, request);
            if (refused !== undefined) {
                return { admitted: false, reason: refused, revision: before.revision };
            }
            try {
                tx.run(INSERT_ADMISSION_SQL, [
                    request.admissionId,
                    request.proposalId,
                    request.childRunId,
                    request.ordinal,
                    request.reservedAttempts,
                    request.reservedWallMs,
                    request.launchSpecJson,
                    request.launchSpecHash,
                    request.now,
                    request.now,
                    request.activationId,
                    request.now,
                    request.expectedRevision,
                    request.reservedAttempts,
                    request.reservedWallMs,
                ]);
                tx.run(CHARGE_ADMISSION_SQL, [
                    request.reservedAttempts,
                    request.reservedWallMs,
                    request.now,
                    request.activationId,
                    request.expectedRevision,
                    request.admissionId,
                ]);
            } catch {
                // A unique claim collision (same proposal/ordinal/child id, or a second non-closed
                // admission) rolls the bracket back — no counter moved and no claim retained.
                return { admitted: false, reason: 'claim-conflict', revision: before.revision };
            }

            const after = tx.one<ImprovementCampaignRow>(
                'SELECT * FROM improvement_campaigns WHERE id = ?',
                request.activationId,
            );
            const inserted = tx.one<ImprovementCampaignExperimentRow>(
                'SELECT * FROM improvement_campaign_experiments WHERE id = ?',
                request.admissionId,
            );
            if (after === undefined || inserted === undefined || after.revision !== request.expectedRevision + 1) {
                return {
                    admitted: false,
                    reason: classifyRefusal(before, request) ?? 'claim-conflict',
                    revision: after?.revision ?? null,
                };
            }
            return { admitted: true, admissionId: request.admissionId, revision: after.revision, replayed: false };
        });
    }

    /**
     * Run one admission inside a SYNCHRONOUS bun:sqlite bracket.
     *
     * The bracket is what makes the read-then-write ladder trustworthy: no other caller on this
     * connection can interleave a write between the replay read, the guard, the insert and the
     * charge, so "the insert matched no row" can never be mistaken for "a peer already inserted"
     * (the bug an `adapter.batch` of two guarded statements cannot detect — both peers observe the
     * revision the winner produced and both report a fresh admission).
     */
    private withAdmissionBracket<T>(fn: (tx: SyncTx) => T): Promise<T> {
        const client = (this.adapter.db as unknown as { $client?: SyncClient }).$client;
        if (client?.transaction === undefined || client.prepare === undefined) {
            throw new Error('campaign admission requires the atomic synchronous transaction capability');
        }
        const bracket = client.transaction(() => fn(syncHandle(client)));
        return Promise.resolve(bracket());
    }
}

/**
 * Why this admission cannot proceed, or `undefined` when every guard fits.
 *
 * The same checks the guarded SQL repeats: the SQL is defense in depth, this is the reason the
 * caller receives.
 */
function classifyRefusal(
    before: ImprovementCampaignRow,
    request: ImprovementCampaignAdmissionRequest,
): ImprovementCampaignAdmissionRefusal | undefined {
    if (before.status !== 'active') return 'not-active';
    if (before.expires_at <= request.now) return 'expired';
    if (before.revision !== request.expectedRevision) return 'stale-revision';
    if (before.reserved_experiments + 1 > before.max_experiments) return 'credits-exhausted';
    if (before.reserved_attempts + request.reservedAttempts > before.max_candidate_attempts) {
        return 'credits-exhausted';
    }
    if (before.reserved_wall_ms + request.reservedWallMs > before.max_reserved_wall_ms) return 'credits-exhausted';
    return undefined;
}
