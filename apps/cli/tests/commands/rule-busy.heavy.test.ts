/**
 * Integration proof that the rule-run path's db connection honors
 * `SQLITE_BUSY_TIMEOUT_MS` (task 0801 R1a).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMigratedDb, openExistingDb } from '@gobing-ai/spur-domain';
import { main } from '../../src/index';
import type { CommandOutput } from '../../src/output';
import { createTempProject } from '../helpers';

function nullOutput(): CommandOutput {
    return { write: () => {}, error: () => {} };
}

const observations: Array<Record<string, string | number>> = [];
afterAll(() => {
    const dir = join(import.meta.dir, '../../../../.spur/run/h16-verification');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'sqlite-precheck.json'), `${JSON.stringify(observations, null, 2)}\n`);
});

describe('1504: actual rule-run persistence under contention', () => {
    for (const scenario of [
        {
            name: 'legacy 5s opener reproduces the short-holder failure',
            opener: 'existing',
            holdMs: 6000,
            timeoutMs: 5000,
            exit: 1,
            minMs: 4500,
        },
        {
            name: 'migrated pre-check waits for a 3s writer',
            opener: 'migrated',
            holdMs: 3000,
            timeoutMs: 30000,
            exit: 0,
            minMs: 2000,
        },
        {
            name: 'fixed existing opener waits beyond the former 5s ceiling',
            opener: 'existing',
            holdMs: 10000,
            timeoutMs: 30000,
            exit: 0,
            minMs: 9000,
        },
        {
            name: '40s writer exceeds the documented finite 30s ceiling',
            opener: 'migrated',
            holdMs: 40000,
            timeoutMs: 30000,
            exit: 1,
            minMs: 29000,
        },
    ]) {
        test(scenario.name, async () => {
            const cwd = await createTempProject();
            const dbUrl = join(cwd, '.spur', 'spur.db');
            mkdirSync(join(cwd, '.spur'), { recursive: true });
            const seeded = await createMigratedDb({ url: dbUrl });
            seeded.close();
            const db =
                scenario.opener === 'existing' ? await openExistingDb(dbUrl) : await createMigratedDb({ url: dbUrl });
            // Reproduce the old openExistingDb default without changing the production ceiling.
            if (scenario.timeoutMs === 5000) await db.exec('PRAGMA busy_timeout = 5000');
            const timeout = await db.queryAll<{ timeout: number }>('PRAGMA busy_timeout');
            const journal = await db.queryAll<{ journal_mode: string }>('SELECT journal_mode FROM pragma_journal_mode');
            expect(timeout[0]?.timeout).toBe(scenario.timeoutMs);
            expect(journal[0]?.journal_mode).toBe('wal');
            const execute = db.run.bind(db);
            let ruleInsert = '';
            db.run = (sql, ...params) => {
                if (sql.startsWith('INSERT INTO rule_runs')) ruleInsert = sql.split('\n')[0] ?? sql;
                return execute(sql, ...params);
            };
            const file = join(cwd, 'rules.yaml');
            await Bun.write(
                file,
                'rules:\n  - id: probe\n    description: contention probe\n    evaluator:\n      type: path\n      config:\n        paths: [package.json]\n',
            );
            await Bun.write(join(cwd, 'package.json'), '{"name":"contention-fixture"}\n');
            const holder = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `const { Database } = require('bun:sqlite'); const db = new Database(${JSON.stringify(dbUrl)}); db.exec('BEGIN IMMEDIATE'); process.stdout.write('locked\\n'); setTimeout(() => { db.exec('COMMIT'); db.close(); }, ${scenario.holdMs});`,
                ],
                { stdout: 'pipe', stderr: 'pipe' },
            );
            const messages: string[] = [];
            try {
                const ready = await holder.stdout.getReader().read();
                expect(new TextDecoder().decode(ready.value)).toContain('locked');
                const started = performance.now();
                const exit = await main(['rule', 'run', '--file', file, '--json', '--no-logo'], {
                    cwd,
                    db,
                    dbUrl,
                    output: { write: (m) => messages.push(m), error: (m) => messages.push(m) },
                });
                const elapsedMs = performance.now() - started;
                observations.push({
                    scenario: scenario.name,
                    command: 'main(rule run --file rules.yaml --json)',
                    opener: scenario.opener,
                    timeoutMs: scenario.timeoutMs,
                    journal: 'wal',
                    holdMs: scenario.holdMs,
                    elapsedMs,
                    exit,
                    statement: ruleInsert,
                });
                expect(ruleInsert).toContain('INSERT INTO rule_runs');
                expect(exit).toBe(scenario.exit);
                expect(elapsedMs).toBeGreaterThanOrEqual(scenario.minMs);
                expect(elapsedMs).toBeLessThan(scenario.timeoutMs + 5000);
                if (scenario.exit !== 0) expect(messages.join('\n')).toMatch(/busy|locked/i);
                expect(await holder.exited).toBe(0);
            } finally {
                holder.kill();
                await holder.exited;
            }
        }, 55_000);
    }
});

describe('rule run SQLITE_BUSY busy-wait integration', () => {
    test('rule run waits out a busy window held by another writer (does not throw SQLITE_BUSY)', async () => {
        const cwd = await createTempProject();
        const dbUrl = `${cwd}/busy-wait.db`;
        const file = `${cwd}/rules.yaml`;
        await Bun.write(
            file,
            [
                'rules:',
                '  - id: sample-rule',
                '    description: Sample rule',
                '    evaluator:',
                '      type: path',
                '      config:',
                '        paths:',
                '          - package.json',
            ].join('\n'),
        );
        await Bun.write(`${cwd}/package.json`, '{"name":"fixture","type":"module"}\n');

        // Prime the schema so the child sees the migrated table set on first open.
        await main(['rule', 'trace'], { cwd, output: nullOutput(), dbUrl });

        const holdMs = 4000;
        const child = Bun.spawn(
            [
                'bun',
                '-e',
                `const { Database } = require('bun:sqlite');
const db = new Database(${JSON.stringify(dbUrl)});
db.exec('BEGIN IMMEDIATE');
db.exec(\`INSERT INTO rule_runs (id, preset, source_kind, status, started_at, created_at, updated_at) VALUES ('child-holder', 'recommended-pre-check', 'preset', 'done', '2026-01-01T00:00:00Z', datetime('now'), datetime('now'))\`);
process.stdout.write('locked\\n');
setTimeout(() => {
  db.exec('COMMIT');
  db.close();
  process.exit(0);
}, ${holdMs});`,
            ],
            { stderr: 'inherit' },
        );
        // Wait for the child's readiness signal before timing the parent's run.
        await new Promise<void>((resolve) => {
            (child.stdout as ReadableStream<Uint8Array>)
                .getReader()
                .read()
                .then(() => resolve());
        });

        const t0 = performance.now();
        const exitCode = await main(['rule', 'run', '--file', file, '--json'], {
            cwd,
            output: nullOutput(),
            dbUrl,
        });
        const elapsedMs = performance.now() - t0;
        await child.exited;

        // Rule run must NOT throw SQLITE_BUSY: it must wait and succeed (exit 0).
        expect(exitCode).toBe(0);
        expect(elapsedMs).toBeGreaterThanOrEqual(2000);
        expect(elapsedMs).toBeLessThan(30000);
    }, 20000);
});
