import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { operationalMcpSummary } from '@gobing-ai/spur-domain';
import { createMigratedDbAdapter } from '../src/context';
import { recordGatewayMcpFailure } from '../src/system-event-ledger';

/** Task 1681: a call the gateway refused must reach the addressed project's own MCP summary. */
describe('recordGatewayMcpFailure', () => {
    const failure = (path: string, reason: string) => ({
        entry: { name: 'alpha', path } as never,
        tool: 'sp_task_show',
        argKeys: ['wbs'],
        reason,
        message: 'boom hunter2-secret',
        durationMs: 12,
        actor: 'codex',
    });

    test('is counted by the project summary, redacted, and split into refused and failed', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-gw-ledger-'));
        const env = { SPUR_AUTH_TOKEN_ENV: 'T_TOKEN', T_TOKEN: 'hunter2-secret' };
        const errors: string[] = [];
        try {
            await (await createMigratedDbAdapter(dir, env)).close();
            await recordGatewayMcpFailure(failure(dir, 'upstream-start-failed'), env, (m) => errors.push(m));
            await recordGatewayMcpFailure(failure(dir, 'missing-token'), env, (m) => errors.push(m));
            await recordGatewayMcpFailure(failure(dir, 'forbidden_scope'), env, (m) => errors.push(m));
            const db = await createMigratedDbAdapter(dir, env);
            const summary = await operationalMcpSummary(db, { until: '2999-01-01T00:00:00.000Z' });
            const rows = await db.queryAll<{ actor: string; payload_json: string }>(
                'SELECT actor, payload_json FROM system_events',
            );
            await db.close();
            expect(errors).toEqual([]);
            expect(summary.totals).toMatchObject({ failed: 1, refused: 2, total: 3 });
            expect(rows.map((row) => row.actor)).toEqual(['codex', 'codex', 'codex']);
            expect(rows[0]?.payload_json).toContain('upstream-start-failed');
            expect(rows[0]?.payload_json).not.toContain('hunter2-secret');
            expect(rows[2]?.payload_json).toContain('"errorCode":"forbidden_scope"');
            expect(rows[2]?.payload_json).toContain('"outcome":"refused"');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a ledger that refuses the row warns, redacted, instead of failing the gateway call', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-gw-ledger-'));
        const env = { SPUR_AUTH_TOKEN_ENV: 'T_TOKEN', T_TOKEN: 'hunter2-secret' };
        const errors: string[] = [];
        try {
            const db = await createMigratedDbAdapter(dir, env);
            await db.exec(
                "CREATE TRIGGER refuse_events BEFORE INSERT ON system_events BEGIN SELECT RAISE(ABORT, 'ledger refused'); END",
            );
            await db.close();
            await recordGatewayMcpFailure(failure(dir, 'missing-token'), env, (m) => errors.push(m));
            expect(errors.join('\n')).toContain('ledger refused');
            expect(errors.join('\n')).not.toContain('hunter2-secret');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('never creates a database for a project that has none', async () => {
        const dir = join(tmpdir(), `spur-gone-${crypto.randomUUID()}`);
        const errors: string[] = [];
        await recordGatewayMcpFailure(failure(dir, 'upstream-start-failed'), {}, (m) => errors.push(m));
        expect(existsSync(dir)).toBe(false);
        expect(errors).toEqual([]);
    });
});
