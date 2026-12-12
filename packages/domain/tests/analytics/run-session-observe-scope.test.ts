import { describe, expect, test } from 'bun:test';
import { applyCliMigrations, RunSessionDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';

// ---------------------------------------------------------------------------
// observeImportedSessions — delta scoping (Dec 2026 history-refresh timeout)
//
// The promotion predicate is a `substr(source_file, 1, length(prefix))` match, which no
// index can answer: each call visited every row of the source. The importer called it once
// per discovered run root (229 of them on the dogfood project) and each visit scanned
// 1.39 M pi rows (~100 s of a ~140 s tick). `since` keeps the periodic cost on the rows the
// import just wrote; the unscoped form remains the repair sweep.
// ---------------------------------------------------------------------------

type Db = Awaited<ReturnType<typeof createDbAdapter>>;

const PREFIX = '/tmp/runs/run-1/agent-sessions/omp/';

async function makeDb(): Promise<Db> {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    return db;
}

/** Seed one imported history row under the run root at a given import stamp. */
async function seedMessage(
    db: Db,
    input: { hash: string; sessionId: string; importedAt: string; sourceFile?: string },
): Promise<void> {
    await db.run(
        `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq,
             role, record_type, disposition, ts, provenance, imported_at)
         VALUES (?, 'omp', ?, 1, ?, 1, 'user', 'message', 'conversation', ?, 'ambient', ?)`,
        input.hash,
        input.sourceFile ?? `${PREFIX}${input.sessionId}.jsonl`,
        input.sessionId,
        input.importedAt,
        input.importedAt,
    );
}

describe('observeImportedSessions delta scoping', () => {
    test('a since stamp promotes only the rows imported at or after it', async () => {
        const db = await makeDb();
        try {
            await seedMessage(db, { hash: 'h-old', sessionId: 'session-old', importedAt: '2026-12-11T10:00:00.000Z' });
            await seedMessage(db, { hash: 'h-new', sessionId: 'session-new', importedAt: '2026-12-11T23:00:05.000Z' });
            const dao = new RunSessionDao(db);

            await dao.observeImportedSessions({
                runId: 'run-1',
                source: 'omp',
                sourceFilePrefix: PREFIX,
                resolvedAt: '2026-12-11T23:00:10.000Z',
                since: '2026-12-11T23:00:00.000Z',
            });

            const rows = await dao.getByRunId('run-1');
            expect(rows.map((row) => row.session_id)).toEqual(['session-new']);
            expect(rows[0]?.exactness).toBe('exact');
        } finally {
            db.close();
        }
    });

    test('omitting since keeps the corpus-wide repair sweep', async () => {
        const db = await makeDb();
        try {
            await seedMessage(db, { hash: 'h-old', sessionId: 'session-old', importedAt: '2026-12-11T10:00:00.000Z' });
            await seedMessage(db, { hash: 'h-new', sessionId: 'session-new', importedAt: '2026-12-11T23:00:05.000Z' });
            const dao = new RunSessionDao(db);

            await dao.observeImportedSessions({
                runId: 'run-1',
                source: 'omp',
                sourceFilePrefix: PREFIX,
                resolvedAt: '2026-12-11T23:00:10.000Z',
            });

            const rows = await dao.getByRunId('run-1');
            expect(rows.map((row) => row.session_id).sort()).toEqual(['session-new', 'session-old']);
        } finally {
            db.close();
        }
    });

    test('the prefix filter still excludes a session imported outside the run root in the same window', async () => {
        const db = await makeDb();
        try {
            await seedMessage(db, {
                hash: 'h-outside',
                sessionId: 'session-outside',
                importedAt: '2026-12-11T23:00:05.000Z',
                sourceFile: '/tmp/elsewhere/omp/session-outside.jsonl',
            });
            const dao = new RunSessionDao(db);

            await dao.observeImportedSessions({
                runId: 'run-1',
                source: 'omp',
                sourceFilePrefix: PREFIX,
                resolvedAt: '2026-12-11T23:00:10.000Z',
                since: '2026-12-11T23:00:00.000Z',
            });

            expect(await dao.getByRunId('run-1')).toEqual([]);
        } finally {
            db.close();
        }
    });
});
