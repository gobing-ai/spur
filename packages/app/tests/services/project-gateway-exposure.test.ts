import { describe, expect, test } from 'bun:test';
import { getEnvVar, removeEnvVar, type SpurConfig, setEnvVar } from '@gobing-ai/spur-config';
import { createGatewayHandler } from '../../src/services/project-gateway';

/**
 * Task 1656 R1: the gateway must validate the effective target project config before warming or
 * forwarding an MCP/A2A protocol route — a loopback gateway behind a tunnel is still an ingress.
 * Public A2A card discovery stays open.
 */

const entry = { name: 'alpha', path: '/tmp/alpha', host: 'localhost', port: 3000, prefix: '/alpha' };

/** Hermetic env for one case: these tests read the process env through the config builder. */
function withEnv(overrides: Record<string, string | undefined>, fn: () => Promise<void> | void): Promise<void> | void {
    const keys = new Set([
        'SPUR_MCP_ENABLED',
        'SPUR_MCP_AUTH_ENV',
        'SPUR_A2A_ENABLED',
        'SPUR_A2A_AUTH_ENV',
        'UNSET_CARD_TOKEN_1656',
        ...Object.keys(overrides),
    ]);
    const saved = new Map<string, string | undefined>();
    for (const key of keys) saved.set(key, getEnvVar(key));
    for (const key of keys) removeEnvVar(key);
    for (const [key, value] of Object.entries(overrides)) {
        if (value !== undefined) setEnvVar(key, value);
    }
    const restore = () => {
        for (const [key, value] of saved) {
            if (value === undefined) removeEnvVar(key);
            else setEnvVar(key, value);
        }
    };
    try {
        const result = fn();
        if (result instanceof Promise) return result.finally(restore);
        restore();
        return result;
    } catch (err) {
        restore();
        throw err;
    }
}

function harness(config: Partial<SpurConfig> | null) {
    let ensured = 0;
    let forwarded = 0;
    const handler = createGatewayHandler({
        listProjects: async () => [entry],
        ensureUpstream: async () => {
            ensured++;
            return entry.port;
        },
        loadProjectConfig: async () => config as SpurConfig | null,
        fetchUpstream: (async () => {
            forwarded++;
            return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
        }) as unknown as typeof fetch,
        port: 3000,
    });
    return { handler, counts: () => ({ ensured, forwarded }) };
}

describe('gateway forwarding exposure guard (1656 R1, G94)', () => {
    test('refuses an unsafe target project MCP route before any warm or forward', async () => {
        await withEnv({ SPUR_MCP_ENABLED: 'true' }, async () => {
            const { handler, counts } = harness({
                server: { auth: { tokenEnv: 'UNSET_TOKEN_1656', localApi: 'warn' }, mcp: { enabled: true } },
            });
            const res = await handler(new Request('http://localhost:3000/alpha/mcp', { method: 'POST', body: '{}' }));
            expect(res.status).toBe(403);
            expect(await res.text()).toContain('server.auth.tokenEnv');
            expect(counts()).toEqual({ ensured: 0, forwarded: 0 });
        });
    });

    test('refuses an A2A protocol route whose token variable is unset, but keeps card discovery public', async () => {
        await withEnv({ SPUR_A2A_ENABLED: 'true' }, async () => {
            const unsafe = harness({
                server: { auth: { tokenEnv: 'UNSET_CARD_TOKEN_1656', localApi: 'warn' }, a2a: { enabled: true } },
            });
            const send = await unsafe.handler(
                new Request('http://localhost:3000/alpha/a2a/message:send', { method: 'POST', body: '{}' }),
            );
            expect(send.status).toBe(403);
            expect(await send.text()).toContain('server.auth.tokenEnv');
            expect(unsafe.counts()).toEqual({ ensured: 0, forwarded: 0 });

            const card = await unsafe.handler(
                new Request('http://localhost:3000/alpha/a2a/members/m/.well-known/agent-card.json'),
            );
            expect(card.status).toBe(200);
            expect(unsafe.counts().forwarded).toBe(1);
        });
    });

    test('forwards a protocol route when the target config carries a present token', async () => {
        await withEnv({ SPUR_MCP_ENABLED: 'true' }, async () => {
            const ok = harness({ server: { auth: { tokenEnv: 'PATH', localApi: 'warn' }, mcp: { enabled: true } } });
            const res = await ok.handler(
                new Request('http://localhost:3000/alpha/mcp', { method: 'POST', body: '{}' }),
            );
            expect(res.status).toBe(200);
            expect(ok.counts()).toEqual({ ensured: 1, forwarded: 1 });
        });
    });

    test('forwards when the target project disables the surface (nothing is exposed)', async () => {
        await withEnv({ SPUR_MCP_ENABLED: 'false' }, async () => {
            const off = harness({ server: { mcp: { enabled: false } } });
            const res = await off.handler(
                new Request('http://localhost:3000/alpha/mcp', { method: 'POST', body: '{}' }),
            );
            expect(res.status).toBe(200);
            expect(off.counts()).toEqual({ ensured: 1, forwarded: 1 });
        });
    });
});
