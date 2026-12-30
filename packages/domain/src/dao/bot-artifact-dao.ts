import type { DbAdapter } from '@gobing-ai/ts-db';

/**
 * G95 1753 — metadata ledger for task-bound artifacts exchanged through the scoped bot tools.
 *
 * Bytes live under a server-owned key (the opaque reference); this table carries the binding the
 * authorization and integrity checks read back: creator, project, task, recipient, size, digest,
 * media type, expiry and revocation. No filesystem path is ever persisted or accepted.
 */
export interface BotArtifactRow {
    reference: string;
    projectPath: string;
    taskId: string;
    creator: string;
    recipient: string | null;
    size: number;
    digest: string;
    mediaType: string;
    expiresAt: number;
    revokedAt: number | null;
    createdAt: number;
}

interface RawBotArtifactRow {
    reference: string;
    project_path: string;
    task_id: string;
    creator: string;
    recipient: string | null;
    size: number;
    digest: string;
    media_type: string;
    expires_at: number;
    revoked_at: number | null;
    created_at: number;
}

function toRow(raw: RawBotArtifactRow): BotArtifactRow {
    return {
        reference: raw.reference,
        projectPath: raw.project_path,
        taskId: raw.task_id,
        creator: raw.creator,
        recipient: raw.recipient,
        size: raw.size,
        digest: raw.digest,
        mediaType: raw.media_type,
        expiresAt: raw.expires_at,
        revokedAt: raw.revoked_at,
        createdAt: raw.created_at,
    };
}

/** Durable storage for `bot_artifacts` (migration 0077). */
export class BotArtifactDao {
    constructor(private readonly adapter: DbAdapter) {}

    async get(projectPath: string, reference: string): Promise<BotArtifactRow | undefined> {
        const raw = await this.adapter.queryFirst<RawBotArtifactRow>(
            'SELECT * FROM bot_artifacts WHERE project_path = ? AND reference = ?',
            projectPath,
            reference,
        );
        return raw === undefined ? undefined : toRow(raw);
    }

    async listByTask(projectPath: string, taskId: string): Promise<BotArtifactRow[]> {
        const rows = await this.adapter.queryAll<RawBotArtifactRow>(
            'SELECT * FROM bot_artifacts WHERE project_path = ? AND task_id = ? ORDER BY created_at ASC',
            projectPath,
            taskId,
        );
        return rows.map(toRow);
    }

    async put(row: BotArtifactRow): Promise<void> {
        await this.adapter.run(
            `INSERT INTO bot_artifacts (
                reference, project_path, task_id, creator, recipient, size, digest, media_type,
                expires_at, revoked_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_path, reference) DO NOTHING`,
            row.reference,
            row.projectPath,
            row.taskId,
            row.creator,
            row.recipient,
            row.size,
            row.digest,
            row.mediaType,
            row.expiresAt,
            row.revokedAt,
            row.createdAt,
        );
    }

    /** Revoke one reference (creator-only revocation is enforced by the service). */
    async revoke(projectPath: string, reference: string, at: number): Promise<boolean> {
        const existing = await this.get(projectPath, reference);
        if (existing === undefined) return false;
        await this.adapter.run(
            'UPDATE bot_artifacts SET revoked_at = ? WHERE project_path = ? AND reference = ?',
            at,
            projectPath,
            reference,
        );
        return true;
    }
}
