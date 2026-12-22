/**
 * Task 1667 R2 — CLI-root A2A client telemetry persistence: a CLI-local bus attached through
 * `attachSystemEventLedger` receives the transport's outbound event and `flush()` lands the row
 * in `system_events` before the CLI exits.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A2aMemberTransport } from '@gobing-ai/spur-app';
import { SystemEventDao } from '@gobing-ai/spur-domain';
import { cliA2aEvents } from '../../../src/commands/agent/shared';
import { type CliContext, createMigratedDbAdapter } from '../../../src/context';
import { createCapturedOutput } from '../../helpers';

describe('CLI A2A client telemetry persistence (1667 R2)', () => {
    test('transport events reach the ledger through cliA2aEvents and flush persists the row', async () => {
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch(request) {
                if (new URL(request.url).pathname.endsWith('.well-known/agent-card.json')) {
                    return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }] });
                }
                return new Response('{}', { status: 404 });
            },
        });
        const tempDir = mkdtempSync(join(tmpdir(), 'spur-a2a-cli-ledger-'));
        const db = await createMigratedDbAdapter(undefined, undefined, ':memory:');
        try {
            const context = {
                cwd: tempDir,
                env: {},
                getDb: async () => db,
                output: createCapturedOutput(),
            } as unknown as CliContext;
            const a2aEvents = await cliA2aEvents(context);
            const transport = new A2aMemberTransport({
                cwd: tempDir,
                getDb: async () => db,
                env: { REMOTE_TOKEN: 'secret-value' },
                events: a2aEvents.events,
            });
            const readiness = await transport.doctor({
                instanceId: 'proj-remote',
                localId: 'remote',
                executor: '',
                enabled: true,
                writeCapable: false,
                capabilityState: 'unavailable',
                a2a: `http://127.0.0.1:${server.port}`,
                authEnv: 'REMOTE_TOKEN',
            });
            expect(readiness.cardReachable).toBe(true);
            await a2aEvents.flush();

            const rows = await new SystemEventDao(db as never).query({
                name: 'a2a.request.completed',
                limit: 10,
            });
            expect(rows).toHaveLength(1);
            const raw = rows[0]?.payload_json ?? '';
            const parsed = JSON.parse(raw) as { data?: Record<string, unknown> };
            expect(parsed.data).toMatchObject({
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                statusCode: 200,
                member: 'proj-remote',
            });
            expect(typeof parsed.data?.durationMs).toBe('number');
            expect(raw).not.toContain('secret-value');
            expect(raw).not.toContain(`127.0.0.1:${server.port}`);
        } finally {
            await db.close();
            await server.stop(true);
            rmSync(tempDir, { recursive: true, force: true });
        }
    });
});
