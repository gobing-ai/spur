import { describe, expect, test } from 'bun:test';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { applyCliMigrations, redirectRunStorageReferences } from '../../src';

describe('run-storage reference ownership', () => {
    const source = '/repo/.spur/run/r/agent-sessions/omp';
    const target = '/repo/.spur/memory/runs/r/agent-sessions/omp';
    const moves = [{ source, target }];

    test('1769 one transferred run never loads unrelated action payloads or rewrites unrelated checkpoints', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.run("INSERT INTO runs (id,status,started_at) VALUES ('r','done','now'),('old','done','now')");
            await db.run(
                `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100)
                 INSERT INTO action_runs (id,run_id,node,kind,status,result_json)
                 SELECT 'a'||i,'old','n','test','done',json_quote(printf('%08192d',i)) FROM n`,
            );
            await db.run(
                "INSERT INTO action_runs (id,run_id,node,kind,status,result_json) VALUES ('a','r','n','test','done',?)",
                JSON.stringify({ path: source }),
            );
            await db.run(
                "INSERT INTO history_import_checkpoint (source,source_file,updated_at) VALUES ('pi','other','now')",
            );
            const changes = async () => (await db.queryFirst<{ n: number }>('SELECT total_changes() AS n'))?.n;
            const before = await changes();
            const queryAll = db.queryAll.bind(db);
            let returned = 0;
            db.queryAll = async <T>(sql: string, ...args: unknown[]) => {
                const rows = await queryAll<T>(sql, ...args);
                returned += rows.length;
                return rows;
            };
            await redirectRunStorageReferences(db, []);
            expect(returned).toBe(0);
            expect(await changes()).toBe(before);
            await redirectRunStorageReferences(db, moves, ['r']);
            await redirectRunStorageReferences(db, moves, ['r']);
            expect(returned).toBeLessThan(10);
            expect(await changes()).toBe(Number(before) + 1);
            expect(
                (await db.queryFirst<{ result_json: string }>("SELECT result_json FROM action_runs WHERE id='a'"))
                    ?.result_json,
            ).toBe(JSON.stringify({ path: target }));
        } finally {
            db.close();
        }
    });

    test('1769 imported session moves keep the highest checkpoint and stable record hashes', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.run(
                "INSERT INTO history_import_checkpoint (source,source_file,last_imported_line,updated_at) VALUES ('pi',?,8,'now'),('pi',?,3,'then')",
                source,
                target,
            );
            await db.run(
                "INSERT INTO history_import_ledger (record_hash,source,source_file,source_line,split_index,target_table,imported_at) VALUES ('proof','pi',?,1,0,'history_message','now')",
                source,
            );
            await db.run(
                "INSERT INTO history_import_checkpoint (source,source_file,updated_at) VALUES ('pi','other','now')",
            );
            await db.exec(`CREATE TRIGGER preserve_unrelated BEFORE DELETE ON history_import_checkpoint
                WHEN OLD.source_file = 'other' BEGIN SELECT RAISE(ABORT, 'unrelated checkpoint deleted'); END`);
            await redirectRunStorageReferences(db, moves, ['r']);
            await redirectRunStorageReferences(db, moves, ['r']);
            expect(
                await db.queryAll(
                    'SELECT source_file,last_imported_line FROM history_import_checkpoint ORDER BY source_file',
                ),
            ).toEqual([
                { source_file: target, last_imported_line: 8 },
                { source_file: 'other', last_imported_line: 0 },
            ]);
            expect(await db.queryAll('SELECT source_file,record_hash FROM history_import_ledger')).toEqual([
                { source_file: target, record_hash: 'proof' },
            ]);
        } finally {
            db.close();
        }
    });

    test('closed references redirect atomically while identities and unrelated values remain stable', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.run(
                "INSERT INTO runs (id,status,started_at,metadata_json) VALUES ('r','done','now',?)",
                JSON.stringify({ dirs: [source, '/unrelated'], digest: 'sha256:unchanged', value: null }),
            );
            await db.run("INSERT INTO artifacts (id,path,kind,run_id) VALUES ('a',?,'test','r')", source);
            await db.run(
                "INSERT INTO workflow_states (id,run_id,state,data_json) VALUES ('s','r','done',?)",
                JSON.stringify({ vars: { '__session.coder.dir': source } }),
            );
            await db.run(
                "INSERT INTO action_runs (id,run_id,node,kind,status,result_json) VALUES ('a','r','n','test','done',?)",
                JSON.stringify({ path: source }),
            );
            await redirectRunStorageReferences(db, moves);
            await redirectRunStorageReferences(db, moves);
            expect((await db.queryFirst<{ path: string }>("SELECT path FROM artifacts WHERE id='a'"))?.path).toBe(
                target,
            );
            const row = await db.queryFirst<{ metadata_json: string }>("SELECT metadata_json FROM runs WHERE id='r'");
            expect(JSON.parse(row?.metadata_json ?? '{}')).toEqual({
                dirs: [target, '/unrelated'],
                digest: 'sha256:unchanged',
                value: null,
            });
            expect(
                (await db.queryFirst<{ data_json: string }>("SELECT data_json FROM workflow_states WHERE id='s'"))
                    ?.data_json,
            ).toContain(target);
            expect(
                (await db.queryFirst<{ result_json: string }>("SELECT result_json FROM action_runs WHERE id='a'"))
                    ?.result_json,
            ).toContain(target);
            await db.run("UPDATE runs SET metadata_json=? WHERE id='r'", `{"dir":"${source}", broken`);
            await db.run("UPDATE artifacts SET path=? WHERE id='a'", source);
            await expect(redirectRunStorageReferences(db, moves)).rejects.toThrow();
            expect((await db.queryFirst<{ path: string }>("SELECT path FROM artifacts WHERE id='a'"))?.path).toBe(
                source,
            );
        } finally {
            db.close();
        }
    });

    test('live artifact, session and checkpoint consumers block migration without partial reference writes', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.run("INSERT INTO runs (id,status,started_at) VALUES ('live','paused','now')");
            await db.run("INSERT INTO artifacts (id,path,kind,run_id) VALUES ('a',?,'test','live')", source);
            await expect(redirectRunStorageReferences(db, moves)).rejects.toThrow('live artifact');
            await db.run('DELETE FROM artifacts');
            await db.run("UPDATE runs SET metadata_json=? WHERE id='live'", JSON.stringify({ dir: source }));
            await expect(redirectRunStorageReferences(db, moves, ['r'])).rejects.toThrow('live session');
            await db.run("UPDATE runs SET metadata_json='{}' WHERE id='live'");
            await db.run(
                "INSERT INTO workflow_states (id,run_id,state,data_json) VALUES ('s','live','paused',?)",
                JSON.stringify({ dir: source }),
            );
            await expect(redirectRunStorageReferences(db, moves)).rejects.toThrow('live session');
            expect(
                (await db.queryFirst<{ data_json: string }>("SELECT data_json FROM workflow_states WHERE id='s'"))
                    ?.data_json,
            ).toContain(source);
        } finally {
            db.close();
        }
    });
});
