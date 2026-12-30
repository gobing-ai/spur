import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseHubProfile, probeHubProfile } from '../../src/services/hub-profile-doctor';

/** Task 1656 R6: opt-in read-only hub profile probe — statuses only, no mutation, no token disclosure. */

const PROFILE = JSON.stringify({
    schemaVersion: 1,
    hubMcpUrl: 'http://localhost:3000/mcp',
    project: '/tmp/hub-project',
    credentialEnv: 'SPUR_TEST_HUB_TOKEN',
});

/** Fake fetch: health returns 200; /mcp answer is chosen per case. */
function fakeFetch(status: number, body: unknown, calls: string[] = []): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
        if (url.pathname === '/api/health') {
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
}

describe('probeHubProfile (1656 R6)', () => {
    test('reports healthy with the caller’s own scopes from sp_hub_status', async () => {
        const calls: string[] = [];
        const fetchImpl = fakeFetch(
            200,
            {
                jsonrpc: '2.0',
                id: 'sp_hub_status',
                result: {
                    callerId: 'ci-bot',
                    scopes: ['mcp:read'],
                    boundMember: { project: '/tmp/hub-project', member: 'm1' },
                },
            },
            calls,
        );
        const result = await probeHubProfile(PROFILE, { env: { SPUR_TEST_HUB_TOKEN: 'secret-token' }, fetchImpl });
        expect(result.status).toBe('healthy');
        expect(result.callerId).toBe('ci-bot');
        expect(result.scopes).toEqual(['mcp:read']);
        expect(JSON.stringify(result)).not.toContain('secret-token');
        // Read-only: health GET + one status call, never a send/claim/complete tool.
        expect(calls).toEqual(['GET /api/health', 'POST /mcp']);
        expect(result.requests).toEqual([
            { method: 'GET', target: '/api/health' },
            { method: 'POST', target: '/mcp' },
        ]);
    });

    test('distinguishes unauthenticated, insufficient scopes and host rejection', async () => {
        const unauth = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(401, { error: { code: 'UNAUTHENTICATED' } }),
        });
        expect(unauth.status).toBe('unauthenticated');

        const scope = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(403, { error: { code: 'FORBIDDEN', message: 'caller has no mcp:read scope' } }),
        });
        expect(scope.status).toBe('insufficient-scopes');

        const host = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(421, { error: 'Misdirected Request' }),
        });
        expect(host.status).toBe('host-rejected');
    });

    test('reports unreachable on network failure and unauthenticated when the credential variable is unset', async () => {
        const unreachable = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: (async () => {
                throw new Error('connect ECONNREFUSED');
            }) as unknown as typeof fetch,
        });
        expect(unreachable.status).toBe('unreachable');

        const missingCred = await probeHubProfile(PROFILE, { env: {}, fetchImpl: fakeFetch(200, {}) });
        expect(missingCred.status).toBe('unauthenticated');
        expect(JSON.stringify(missingCred)).not.toContain('tok');
    });

    test('rejects malformed profiles and profiles with both credentialEnv and credentialHelper', async () => {
        await expect(probeHubProfile('not json', { env: {} })).rejects.toThrow(/not valid JSON/);
        const both = JSON.stringify({
            schemaVersion: 1,
            hubMcpUrl: 'http://localhost:3000/mcp',
            project: '/tmp/p',
            credentialEnv: 'A',
            credentialHelper: ['helper'],
        });
        await expect(probeHubProfile(both, { env: {} })).rejects.toThrow(
            /exactly one of credentialEnv or credentialHelper/,
        );
        const none = JSON.stringify({ schemaVersion: 1, hubMcpUrl: 'http://localhost:3000/mcp', project: '/tmp/p' });
        await expect(probeHubProfile(none, { env: {} })).rejects.toThrow(
            /exactly one of credentialEnv or credentialHelper/,
        );
        const future = JSON.stringify({ schemaVersion: 2, hubMcpUrl: 'x', project: '/p', credentialEnv: 'A' });
        await expect(probeHubProfile(future, { env: {} })).rejects.toThrow(/schemaVersion/);
    });
});

describe('hub profile credential helper and probe edge paths (1656 R6)', () => {
    const helperProfile = (argv: string[]) =>
        JSON.stringify({
            schemaVersion: 1,
            hubMcpUrl: 'http://127.0.0.1:3000/mcp',
            project: '/tmp/p',
            credentialHelper: argv,
            a2aContacts: [{ member: 'm1', cardUrl: 'http://hub/m1' }, { bad: true }, null],
        });

    test('runs a real Bazel-protocol helper (get + URI JSON stdin + JSON headers stdout)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hub-helper-'));
        const helper = join(dir, 'helper.sh');
        writeFileSync(
            helper,
            '#!/bin/sh\ncat >/dev/null\nprintf \'{"headers":{"Authorization":["Bearer helper-token"]}}\'\n',
            { mode: 0o755 },
        );
        let seenAuth: string | null | undefined;
        const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(String(_input));
            if (url.pathname === '/api/health') return new Response('{}', { status: 200 });
            seenAuth = new Headers(init?.headers).get('authorization');
            return new Response(
                JSON.stringify({
                    result: {
                        callerId: 'helper-bot',
                        scopes: ['mcp:read'],
                        boundMember: { project: '/tmp/p', member: 'm9' },
                    },
                }),
                { status: 200 },
            );
        }) as unknown as typeof fetch;
        const result = await probeHubProfile(helperProfile([helper]), { env: {}, fetchImpl });
        expect(result.status).toBe('healthy');
        expect(result.callerId).toBe('helper-bot');
        expect(result.boundMember).toEqual({ project: '/tmp/p', member: 'm9' });
        expect(seenAuth).toBe('Bearer helper-token');
        expect(JSON.stringify(result)).not.toContain('helper-token');

        // An injected runHelper seam covers the same branch without spawning.
        const injected = await probeHubProfile(helperProfile(['x']), {
            env: {},
            fetchImpl: fakeFetch(200, { result: { callerId: 'inj', scopes: [] } }),
            runHelper: async () => 'seam-token',
        });
        expect(injected.status).toBe('healthy');
    });

    test('a failing or credential-less helper reports unauthenticated', async () => {
        const missing = await probeHubProfile(helperProfile(['/nonexistent/credential-helper-xyz']), {
            env: {},
            fetchImpl: fakeFetch(200, {}),
        });
        expect(missing.status).toBe('unauthenticated');
        expect(missing.detail).toContain('helper');
        const empty = await probeHubProfile(helperProfile(['/bin/true']), {
            env: {},
            fetchImpl: fakeFetch(200, {}),
        });
        expect(empty.status).toBe('unauthenticated');
    });

    test('maps error envelopes and non-JSON answers to distinct statuses', async () => {
        const scopeError = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(200, { error: { message: 'caller has no mcp:read scope' } }),
        });
        expect(scopeError.status).toBe('insufficient-scopes');

        const unauthError = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(200, { error: { code: 'UNAUTHENTICATED', message: 'nope' } }),
        });
        expect(unauthError.status).toBe('unauthenticated');

        const genericError = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(200, { error: { message: 'boom' } }),
        });
        expect(genericError.status).toBe('unreachable');

        const forbidden = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(403, {}),
        });
        expect(forbidden.status).toBe('insufficient-scopes');

        const nonJson = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: (async (input: string | URL | Request) => {
                const url = new URL(String(input));
                if (url.pathname === '/api/health') return new Response('{}', { status: 200 });
                return new Response('not json', { status: 200 });
            }) as unknown as typeof fetch,
        });
        expect(nonJson.status).toBe('unreachable');

        const hostRejected = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: fakeFetch(421, {}),
        });
        expect(hostRejected.status).toBe('host-rejected');
    });

    test('parseHubProfile keeps valid a2a contacts and drops malformed entries', () => {
        const parsed = parseHubProfile(helperProfile(['helper', '--flag']));
        expect(parsed.a2aContacts).toEqual([{ member: 'm1', cardUrl: 'http://hub/m1' }]);
        expect(parsed.credentialHelper).toEqual(['helper', '--flag']);
        expect(() =>
            parseHubProfile(
                JSON.stringify({ schemaVersion: 1, hubMcpUrl: 'ftp://x', project: '/p', credentialEnv: 'A' }),
            ),
        ).toThrow(/http/);
        expect(() =>
            parseHubProfile(
                JSON.stringify({ schemaVersion: 1, hubMcpUrl: 'http://x', project: '', credentialEnv: 'A' }),
            ),
        ).toThrow(/project/);
        expect(() => parseHubProfile('[]')).toThrow(/JSON object/);
        expect(() =>
            parseHubProfile(
                JSON.stringify({ schemaVersion: 1, hubMcpUrl: 'http://x', project: '/p', credentialHelper: [123, ''] }),
            ),
        ).toThrow(/exactly one/);
    });

    test('a helper that cannot supply a bearer header reports unauthenticated without calling the hub', async () => {
        const helpers: Record<string, string> = {
            'exits nonzero': 'process.exit(3)',
            'answers no JSON': 'console.log("not json")',
            'answers no Authorization': 'console.log(JSON.stringify({ headers: {} }))',
            'answers another scheme': 'console.log(JSON.stringify({ headers: { Authorization: ["Basic abc"] } }))',
        };
        for (const [name, script] of Object.entries(helpers)) {
            const calls: string[] = [];
            const result = await probeHubProfile(helperProfile([process.execPath, '-e', script]), {
                env: {},
                fetchImpl: fakeFetch(200, { result: {} }, calls),
            });
            expect([name, result.status, result.detail]).toEqual([
                name,
                'unauthenticated',
                'credential helper did not produce a bearer credential',
            ]);
            expect(calls).toEqual(['GET /api/health']);
        }
    });

    test('an already-parsed profile with an empty helper argv is unauthenticated, not a crash', async () => {
        const result = await probeHubProfile(
            { schemaVersion: 1, hubMcpUrl: 'http://127.0.0.1:3000/mcp', project: '/tmp/p', credentialHelper: [] },
            { env: {}, fetchImpl: fakeFetch(200, { result: {} }) },
        );
        expect(result.status).toBe('unauthenticated');
    });

    test('a host refused at the health probe stops before the credential is sent', async () => {
        for (const status of [421, 400, 403]) {
            const result = await probeHubProfile(PROFILE, {
                env: { SPUR_TEST_HUB_TOKEN: 'tok' },
                fetchImpl: (async () => new Response('', { status })) as unknown as typeof fetch,
            });
            expect(result.status).toBe('host-rejected');
            expect(result.detail).toContain(`HTTP ${status}`);
            expect(result.requests).toEqual([{ method: 'GET', target: '/api/health' }]);
        }
    });

    test('a hub that drops the connection after health is unreachable', async () => {
        const result = await probeHubProfile(PROFILE, {
            env: { SPUR_TEST_HUB_TOKEN: 'tok' },
            fetchImpl: (async (input: string | URL | Request) => {
                if (new URL(String(input)).pathname === '/api/health') return new Response('{}', { status: 200 });
                throw new Error('socket closed');
            }) as unknown as typeof fetch,
        });
        expect(result).toMatchObject({
            status: 'unreachable',
            detail: 'hub MCP endpoint did not answer the status probe',
        });
    });
});
