import type { DbAdapter } from '@gobing-ai/ts-db';
import { normalizeSourceFilePaths } from '@gobing-ai/ts-llm-jsonl-importer';

/** A validated retained-file move and its copied importer checkpoint metadata. */
export interface RunStorageReferenceMove {
    source: string;
    target: string;
    sourceSize?: number;
    sourceMtimeMs?: number;
}

/** Redirect only classified path values; preserve ids, proof digests and history checkpoints. */
export async function redirectRunStorageReferences(
    db: DbAdapter,
    moves: readonly RunStorageReferenceMove[],
    /** Fresh and replayed worktree owners. Omitted for project-wide storage migration. */
    transferredRunIds?: readonly string[],
): Promise<void> {
    if (moves.length === 0) return;
    // Filter inside the owner subquery so SQLite can seek each run and its indexed children.
    // Live consumers can belong to a different run and must still veto the whole move.
    const scope = (column: 'id' | 'run_id') =>
        transferredRunIds === undefined ? '' : ` AND ${column} IN (SELECT value FROM json_each(?))`;
    const bindings = transferredRunIds === undefined ? [] : [JSON.stringify(transferredRunIds)];
    const paths = new Map(moves.map((move) => [move.source, move.target]));
    const rewrite = (value: unknown): unknown => {
        if (typeof value === 'string') return paths.get(value) ?? value;
        if (Array.isArray(value)) return value.map(rewrite);
        if (value !== null && typeof value === 'object') {
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
        }
        return value;
    };
    await db.exec('SAVEPOINT spur_storage_references');
    try {
        const activeArtifacts = await db.queryAll<{ path: string }>(
            "SELECT a.path FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE r.status NOT IN ('done','failed','cancelled')",
        );
        if (activeArtifacts.some((row) => paths.has(row.path))) throw new Error('live artifact consumer');
        for (const [table, column, owner] of [
            ['runs', 'metadata_json', 'id'],
            ['workflow_states', 'data_json', 'run_id'],
        ] as const) {
            const live = await db.queryAll<{ value: string }>(
                `SELECT t.${column} AS value FROM ${table} t
                 WHERE t.${owner} IN (SELECT id FROM runs WHERE status NOT IN ('done','failed','cancelled'))`,
            );
            for (const row of live) {
                if (!moves.some((move) => row.value.includes(move.source))) continue;
                const original: unknown = JSON.parse(row.value);
                if (JSON.stringify(rewrite(original)) !== JSON.stringify(original)) {
                    throw new Error('live session or checkpoint consumer');
                }
            }
        }
        for (const [source, target] of paths) {
            await db.run(`UPDATE artifacts SET path = ? WHERE path = ?${scope('run_id')}`, target, source, ...bindings);
        }
        for (const [table, column, owner] of [
            ['runs', 'metadata_json', 'id'],
            ['workflow_states', 'data_json', 'run_id'],
            ['action_runs', 'result_json', 'run_id'],
        ] as const) {
            const rows = await db.queryAll<{ id: string; value: string }>(
                `SELECT t.id, t.${column} AS value FROM ${table} t
                 WHERE t.${owner} IN (SELECT id FROM runs WHERE status IN ('done', 'failed', 'cancelled')${scope('id')})
                 AND t.${column} IS NOT NULL`,
                ...bindings,
            );
            for (const row of rows) {
                if (!moves.some((move) => row.value.includes(move.source))) continue;
                const value = JSON.stringify(rewrite(JSON.parse(row.value)));
                if (value !== row.value) await db.run(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, value, row.id);
            }
        }
        const history = await db.queryFirst<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='history_import_checkpoint'",
        );
        if (history !== undefined) {
            // A transfer carries run/session links, not imported messages. The importer normalizer
            // walks every history row and rebuilds its checkpoints, so only invoke it for an
            // already imported source. Full migration still handles legacy uncheckpointed paths.
            if (
                transferredRunIds === undefined ||
                (await db.queryFirst(
                    'SELECT 1 FROM history_import_checkpoint WHERE source_file IN (SELECT value FROM json_each(?)) LIMIT 1',
                    JSON.stringify([...paths.keys()]),
                ))
            ) {
                await normalizeSourceFilePaths(db, (path) => paths.get(path) ?? path);
            }
            for (const move of moves) {
                if (move.sourceSize === undefined || move.sourceMtimeMs === undefined) continue;
                await db.run(
                    'UPDATE history_import_checkpoint SET source_size = ?, source_mtime_ms = ? WHERE source_file = ?',
                    move.sourceSize,
                    move.sourceMtimeMs,
                    move.target,
                );
            }
        }
        await db.exec('RELEASE spur_storage_references');
    } catch (error) {
        await db.exec('ROLLBACK TO spur_storage_references');
        await db.exec('RELEASE spur_storage_references');
        throw error;
    }
}
