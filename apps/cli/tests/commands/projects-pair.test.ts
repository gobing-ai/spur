import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfigFromEnv, getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

// G93 1708/A861: `spur projects pair` and `spur projects unpair` speak only to the local gateway
// over HTTP. A stubbed global fetch stands in for that loopback gateway so every CLI branch —
// validation, invite, dry-run, success, refusal and both human/JSON renderings — is exercised
// without sockets or a running server.

interface StubReply {
    status?: number;
    body?: unknown;
    raw?: string;
}

describe('spur projects pair / unpair CLI', () => {
    let tempDir: string;
    let home: string;
    let prevHome: string | undefined;
    let prevGatewayPort: string | undefined;
    let server: ReturnType<typeof Bun.serve>;
    let out: string[];
    let posts: Array<{ url: string; body: unknown }>;
    let gatewayAnswering: boolean;
    let reply: (url: string, body: unknown) => StubReply;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-pair-'));
        home = mkdtempSync(join(tmpdir(), 'spur-projects-pair-home-'));
        prevHome = getEnvVar('HOME');
        prevGatewayPort = getEnvVar('SPUR_GATEWAY_PORT');
        setEnvVar('HOME', home);
        out = [];
        posts = [];
        gatewayAnswering = true;
        reply = () => ({ status: 500, body: { error: { message: 'unexpected request' } } });
        server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async (request) => {
                const path = new URL(request.url).pathname;
                if (path === '/api/health') {
                    return Response.json({ gateway: gatewayAnswering });
                }
                const rawBody = await request.text();
                let body: unknown;
                try {
                    body = JSON.parse(rawBody);
                } catch {
                    body = rawBody;
                }
                posts.push({ url: request.url, body });
                const stub = reply(request.url, body);
                return new Response(stub.raw ?? JSON.stringify(stub.body ?? {}), {
                    status: stub.status ?? 200,
                    headers: { 'content-type': 'application/json' },
                });
            },
        });
        setEnvVar('SPUR_GATEWAY_PORT', String(server.port));
    });

    afterEach(async () => {
        await server.stop(true);
        if (prevHome === undefined) removeEnvVar('HOME');
        else setEnvVar('HOME', prevHome);
        if (prevGatewayPort === undefined) removeEnvVar('SPUR_GATEWAY_PORT');
        else setEnvVar('SPUR_GATEWAY_PORT', prevGatewayPort);
        if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
        if (existsSync(home)) rmSync(home, { recursive: true, force: true });
    });

    async function run(args: string[]): Promise<{ exit: number; text: string }> {
        const exit = await main(args, {
            cwd: tempDir,
            output: {
                write: (chunk: string) => {
                    out.push(chunk);
                },
                error: (chunk: string) => {
                    out.push(chunk);
                },
            },
        });
        return { exit, text: out.join('') };
    }

    function gatewayPort(): number {
        return buildConfigFromEnv(getEnvVars()).server.gateway.port;
    }

    function peerPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
        return {
            ok: true,
            dryRun: false,
            consumed: true,
            stored: true,
            reverseReachable: true,
            peer: {
                id: 'PEER1',
                name: 'alpha-peer',
                host: 'peer.example',
                port: 4444,
                scopes: ['mcp:read', 'a2a:send'],
                status: 'active',
                inventory: {
                    projects: [{ name: 'proj', prefix: '/proj', state: 'running' }],
                    members: [{ id: 'coder', agent: 'claude', capabilities: ['task.*'], state: 'declared' }],
                },
            },
            ...overrides,
        };
    }

    describe('pair', () => {
        it('rejects invalid option combinations and a gateway that is not running', async () => {
            const cases: Array<{ args: string[]; mention: string }> = [
                {
                    args: ['projects', 'pair', '--invite', '--host', 'peer.example'],
                    mention: '--invite cannot be combined with --host',
                },
                { args: ['projects', 'pair'], mention: 'specify --invite to create a code' },
                { args: ['projects', 'pair', '--invite', '--code', 'abc'], mention: '--invite accepts only' },
                { args: ['projects', 'pair', '--invite', '--port', '4000'], mention: '--invite accepts only' },
                { args: ['projects', 'pair', '--host', 'peer.example', '--code', ''], mention: 'must not be empty' },
                { args: ['projects', 'pair', '--host', 'bad host', '--code', 'abc'], mention: 'invalid peer host' },
                {
                    args: ['projects', 'pair', '--host', 'peer.example', '--code', 'abc', '--scope', 'bogus'],
                    mention: 'unknown peer scope',
                },
                {
                    args: ['projects', 'pair', '--host', 'peer.example', '--code', 'abc', '--port', '70000'],
                    mention: 'Invalid --port',
                },
            ];
            for (const { args, mention } of cases) {
                out = [];
                const { exit, text } = await run(args);
                expect(exit).toBe(1);
                expect(text).toContain(mention);
            }

            gatewayAnswering = false;
            const down = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'abc']);
            expect(down.exit).toBe(1);
            expect(down.text).toContain('Local gateway is not running');

            gatewayAnswering = true;
            out = [];
            const failedJson = await run([
                'projects',
                'pair',
                '--host',
                'peer.example',
                '--code',
                'abc',
                '--scope',
                'bogus',
                '--json',
            ]);
            expect(failedJson.exit).toBe(1);
            expect(JSON.parse(failedJson.text)).toEqual({
                ok: false,
                error: expect.stringContaining('unknown peer scope'),
            });
            expect(posts).toHaveLength(0);
        });

        it('creates an invite in human and JSON output, with and without explicit scopes', async () => {
            reply = (url) => {
                expect(new URL(url).pathname).toBe('/api/peers/invite');
                return {
                    body: {
                        ok: true,
                        invite: {
                            code: 'INV-123',
                            scopes: ['a2a:send', 'mcp:read'],
                            expiresAt: '2026-12-24T00:10:00.000Z',
                        },
                    },
                };
            };
            const text = await run(['projects', 'pair', '--invite']);
            expect(text.exit).toBe(0);
            expect(posts[0]?.url).toBe(`http://localhost:${gatewayPort()}/api/peers/invite`);
            expect(posts[0]?.body).toEqual({});
            expect(text.text).toContain('Invite code: INV-123');
            expect(text.text).toContain('Scopes: a2a:send, mcp:read');
            expect(text.text).toContain('Expires: 2026-12-24T00:10:00.000Z');
            expect(text.text).toContain('spur projects pair --host <this-machine> --code <code>');

            out = [];
            const json = await run(['projects', 'pair', '--invite', '--scope', 'mcp:read', '--json']);
            expect(json.exit).toBe(0);
            expect(posts[1]?.url).toBe(`http://localhost:${gatewayPort()}/api/peers/invite`);
            expect(posts[1]?.body).toEqual({ scopes: ['mcp:read'] });
            expect(JSON.parse(json.text)).toEqual({
                ok: true,
                invite: {
                    code: 'INV-123',
                    scopes: ['a2a:send', 'mcp:read'],
                    expiresAt: '2026-12-24T00:10:00.000Z',
                },
            });
        });

        it('pairs with a code in dry-run text, JSON, and non-dry-run one-way/active text', async () => {
            reply = (url, body) => {
                expect(new URL(url).pathname).toBe('/api/peers');
                expect(body).toEqual({
                    host: 'peer.example',
                    port: 4444,
                    code: 'INV-123',
                    scopes: ['mcp:read'],
                    name: 'MyPeer',
                    dryRun: true,
                });
                return { body: peerPayload({ dryRun: true, consumed: false, stored: false }) };
            };
            const dry = await run([
                'projects',
                'pair',
                '--host',
                'peer.example',
                '--port',
                '4444',
                '--code',
                'INV-123',
                '--name',
                'MyPeer',
                '--scope',
                'mcp:read',
                '--dry-run',
            ]);
            expect(dry.exit).toBe(0);
            expect(dry.text).toContain('Dry run');
            expect(dry.text).toContain('Peer: alpha-peer (PEER1) at peer.example:4444');
            expect(dry.text).toContain('Scopes: mcp:read, a2a:send');
            expect(dry.text).toContain('Projects: 1');
            expect(dry.text).toContain('- proj /proj (running)');
            expect(dry.text).toContain('Members: 1');
            expect(dry.text).toContain('- coder claude (declared)');
            expect(dry.text).toContain('Consumed: no; stored: no.');

            out = [];
            reply = (url, body) => {
                expect(new URL(url).pathname).toBe('/api/peers');
                expect(body).toEqual({ host: 'peer.example', port: gatewayPort(), code: 'INV-123' });
                return { body: peerPayload() };
            };
            const json = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'INV-123', '--json']);
            expect(json.exit).toBe(0);
            expect(JSON.parse(json.text)).toEqual(peerPayload());

            out = [];
            reply = () => ({
                body: peerPayload({
                    peer: {
                        ...(peerPayload().peer as Record<string, unknown>),
                        status: 'one-way',
                    },
                }),
            });
            const oneWay = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'INV-123']);
            expect(oneWay.exit).toBe(0);
            expect(oneWay.text).toContain('Paired with alpha-peer (PEER1) at peer.example:4444 — one-way');
            expect(oneWay.text).toContain('One-way: alpha-peer cannot connect back to this machine');

            out = [];
            reply = () => ({ body: peerPayload() });
            const active = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'INV-123']);
            expect(active.exit).toBe(0);
            expect(active.text).toContain('Both machines can connect to each other.');
        });

        it('surfaces an error payload and a non-JSON failure from the gateway', async () => {
            reply = () => ({
                status: 409,
                body: { ok: false, error: { code: 'INVITE_REFUSED', message: 'invite code refused' } },
            });
            const refused = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'INV-123']);
            expect(refused.exit).toBe(1);
            expect(refused.text).toContain('invite code refused');

            out = [];
            reply = () => ({ status: 502, raw: 'bad gateway' });
            const raw = await run(['projects', 'pair', '--host', 'peer.example', '--code', 'INV-123']);
            expect(raw.exit).toBe(1);
            expect(raw.text).toContain('pairing request failed (HTTP 502)');
        });
    });

    describe('unpair', () => {
        it('rejects a missing or invalid host, a down gateway, and emits JSON errors', async () => {
            const missing = await run(['projects', 'unpair']);
            expect(missing.exit).toBe(1);
            expect(missing.text).toContain('--host <h> is required');

            out = [];
            const invalid = await run(['projects', 'unpair', '--host', 'bad host']);
            expect(invalid.exit).toBe(1);
            expect(invalid.text).toContain('invalid peer host');

            out = [];
            gatewayAnswering = false;
            const down = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(down.exit).toBe(1);
            expect(down.text).toContain('Local gateway is not running');

            out = [];
            gatewayAnswering = true;
            const json = await run(['projects', 'unpair', '--json']);
            expect(json.exit).toBe(1);
            expect(JSON.parse(json.text)).toEqual({
                ok: false,
                error: expect.stringContaining('--host <h> is required'),
            });
        });

        it('returns the unpair result as JSON and prints each human outcome', async () => {
            reply = (url, body) => {
                expect(new URL(url).pathname).toBe('/api/peers/unpair');
                expect(body).toEqual({ host: 'peer.example' });
                return {
                    body: {
                        ok: true,
                        status: 'unpaired',
                        host: 'peer.example',
                        localRevoked: true,
                        removed: true,
                        remoteNotified: true,
                        peer: { id: 'PEER1', name: 'alpha-peer', host: 'peer.example', port: 3000 },
                    },
                };
            };
            const json = await run(['projects', 'unpair', '--host', 'peer.example', '--json']);
            expect(json.exit).toBe(0);
            expect(JSON.parse(json.text)).toEqual({
                ok: true,
                status: 'unpaired',
                host: 'peer.example',
                localRevoked: true,
                removed: true,
                remoteNotified: true,
                peer: { id: 'PEER1', name: 'alpha-peer', host: 'peer.example', port: 3000 },
            });
            expect(posts).toHaveLength(1);
            expect(posts[0]?.url).toBe(`http://localhost:${gatewayPort()}/api/peers/unpair`);

            out = [];
            const notified = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(notified.exit).toBe(0);
            expect(notified.text).toContain(
                'Unpaired from alpha-peer (PEER1) at peer.example:3000. Local credentials revoked and peer record removed.',
            );
            expect(notified.text).toContain('The peer removed its side of the pairing.');

            out = [];
            reply = () => ({
                body: {
                    ok: true,
                    status: 'unpaired',
                    host: 'peer.example',
                    localRevoked: true,
                    removed: true,
                    remoteNotified: false,
                    remoteError: 'peer unreachable',
                    remoteCleanupCommand: 'spur projects unpair --host peer.example',
                },
            });
            const unreachable = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(unreachable.exit).toBe(0);
            expect(unreachable.text).toContain(
                'Unpaired from peer.example. Local credentials revoked and peer record removed.',
            );
            expect(unreachable.text).toContain('Could not notify the peer: peer unreachable');
            expect(unreachable.text).toContain('On the peer machine run: spur projects unpair --host peer.example');

            out = [];
            reply = () => ({
                body: {
                    ok: true,
                    status: 'not-paired',
                    host: 'peer.example',
                    localRevoked: false,
                    removed: false,
                    remoteNotified: false,
                },
            });
            const notPaired = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(notPaired.exit).toBe(0);
            expect(notPaired.text).toContain('No paired peer matches peer.example; nothing to unpair.');
        });

        it('surfaces an error payload and a non-JSON failure from the gateway', async () => {
            reply = () => ({
                status: 404,
                body: { ok: false, error: { code: 'NOT_PAIRED', message: 'not paired here' } },
            });
            const refused = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(refused.exit).toBe(1);
            expect(refused.text).toContain('not paired here');

            out = [];
            reply = () => ({ status: 500, raw: 'gateway down' });
            const raw = await run(['projects', 'unpair', '--host', 'peer.example']);
            expect(raw.exit).toBe(1);
            expect(raw.text).toContain('unpair request failed (HTTP 500)');
        });
    });
});
