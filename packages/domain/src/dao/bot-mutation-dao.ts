import type { DbAdapter } from '@gobing-ai/ts-db';

/**
 * G95 1751 — project-scoped mutation ledger for the scoped `bot_*` MCP writes.
 *
 * One row per `(project_path, mutation_id)`: the authenticated actor, the operation, the
 * normalized payload digest and the stored receipt. A replay with the same actor, operation and
 * digest returns the stored receipt; an altered payload or a different actor is refused without
 * disclosing the earlier receipt (ADR-167 §4).
 */
export interface BotMutationRow {
    projectPath: string;
    mutationId: string;
    actor: string;
    operation: string;
    digest: string;
    receiptJson: string;
    createdAt: number;
}

interface RawBotMutationRow {
    project_path: string;
    mutation_id: string;
    actor: string;
    operation: string;
    digest: string;
    receipt_json: string;
    created_at: number;
}

function toRow(raw: RawBotMutationRow): BotMutationRow {
    return {
        projectPath: raw.project_path,
        mutationId: raw.mutation_id,
        actor: raw.actor,
        operation: raw.operation,
        digest: raw.digest,
        receiptJson: raw.receipt_json,
        createdAt: raw.created_at,
    };
}

/** Durable storage for `bot_mutations` (migration 0075). */
export class BotMutationDao {
    constructor(private readonly adapter: DbAdapter) {}

    /** The unique project/reference row elects the sole delivery, including concurrent contenders. */
    async consumeArtifact(input: {
        projectPath: string;
        reference: string;
        recipient: string;
        actor: string;
        digest: string;
        mutationId: string;
        now: number;
    }): Promise<boolean> {
        const key = `consume:${input.reference}`;
        const receipt = JSON.stringify({ mutationId: input.mutationId, recipient: input.recipient });
        await this.adapter.run(
            `INSERT INTO bot_mutations (project_path, mutation_id, actor, operation, digest, receipt_json, created_at)
             SELECT project_path, ?, ?, 'bot_artifact_consume', digest, ?, ?
             FROM bot_artifacts WHERE project_path = ? AND reference = ? AND recipient = ?
                 AND digest = ? AND revoked_at IS NULL AND expires_at > ?
             ON CONFLICT(project_path, mutation_id) DO NOTHING`,
            key,
            input.actor,
            receipt,
            input.now,
            input.projectPath,
            input.reference,
            input.recipient,
            input.digest,
            input.now,
        );
        const row = await this.get(input.projectPath, key);
        return (
            row?.operation === 'bot_artifact_consume' &&
            row.actor === input.actor &&
            row.digest === input.digest &&
            row.receiptJson === receipt
        );
    }

    async get(projectPath: string, mutationId: string): Promise<BotMutationRow | undefined> {
        const raw = await this.adapter.queryFirst<RawBotMutationRow>(
            'SELECT * FROM bot_mutations WHERE project_path = ? AND mutation_id = ?',
            projectPath,
            mutationId,
        );
        return raw === undefined ? undefined : toRow(raw);
    }

    async put(row: BotMutationRow): Promise<void> {
        await this.adapter.run(
            `INSERT INTO bot_mutations (
                project_path, mutation_id, actor, operation, digest, receipt_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_path, mutation_id) DO NOTHING`,
            row.projectPath,
            row.mutationId,
            row.actor,
            row.operation,
            row.digest,
            row.receiptJson,
            row.createdAt,
        );
    }
}
