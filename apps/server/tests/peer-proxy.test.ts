import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loopbackFetch, PEER_UNPAIR_PATH, readPeersFile, revokePeerCaller, writePeersFile } from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { type GatewayHandle, startGateway } from '../src/gateway';

/**
 * G93 task 1709 AC2/R4–R6 gateway proxy proof over two actual listeners and a real HTTP upstream:
 * pre-dial authorization and scope denial, credential/header replacement, response bytes, HTML
 * rebasing and Set-Cookie stripping, event streams, and sanitized peer errors that name the peer.
 */

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

interface ReceivedRequest {
    method: string;
    path: string;
    headers: Record<string, string>;
    body: string;
}

function startStubUpstream() {
    const received: ReceivedRequest[] = [];
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        idleTimeout: 0,
        fetch: async (req) => {
            const url = new URL(req.url);
            const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
            received.push({
                method: req.method,
                path: `${url.pathname}${url.search}`,
                headers: Object.fromEntries(req.headers),
                body,
            });
            if (url.pathname === '/api/echo') {
                return Response.json({ ok: true, method: req.method, path: `${url.pathname}${url.search}`, body });
            }
            if (url.pathname === '/api/events/planning') {
                const stream = new ReadableStream<Uint8Array>({
                    start(controller) {
                        const encoder = new TextEncoder();
                        controller.enqueue(encoder.encode('data: {"eventName":"connected"}\n\n'));
                        controller.enqueue(encoder.encode('data: {"eventName":"task.updated"}\n\n'));
                        controller.close();
                    },
                });
                return new Response(stream, {
                    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
                });
            }
            if (url.pathname === '/board') {
                const html = `<html><head><meta name="spur-base" content="/alpha/"><link rel="stylesheet" href="/alpha/assets/app.css"><script type="importmap">{"imports":{"/alpha/chunk.js":"/alpha/chunk.js"}}</script></head><body>peer board</body></html>`;
                return new Response(html, {
                    headers: {
                        'content-type': 'text/html; charset=utf-8',
                        'set-cookie': 'peer_cookie=should-not-reach; Path=/',
                    },
                });
            }
            return new Response('not found', { status: 404 });
        },
    });
    return {
        port: server.port ?? 0,
        received,
        stop: () => server.stop(true),
    };
}

interface Install {
    name: string;
    home: string;
    env: Record<string, string | undefined>;
    gatewayPort: number;
    peerPort: number;
    handle: GatewayHandle;
    projects: ProjectEntry[];
    localToken(): string;
    callLocal(path: string, body?: Record<string, unknown>): Promise<Response>;
    callersFile(): string;
}

function startInstall(
    root: string,
    options: {
        name: string;
        projects?: ProjectEntry[];
        upstreamPort?: number;
    },
): Install {
    const home = join(root, options.name);
    mkdirSync(home, { recursive: true });
    const gatewayPort = freePort();
    const peerPort = freePort();
    const env: Record<string, string | undefined> = {
        HOME: home,
        SPUR_PROJECTS_FILE: join(home, 'projects.json'),
        SPUR_CALLERS_FILE: join(home, 'callers.json'),
    };
    const projects = options.projects ?? [];
    const config = { agent: { fleet: { members: [] } } } as unknown as SpurConfig;
    const handle = startGateway({
        port: gatewayPort,
        host: 'localhost',
        env,
        localApi: 'require',
        mcp: { enabled: false, env },
        peerPort,
        peerHosts: ['127.0.0.1'],
        peerSync: { enabled: false },
        deps: {
            port: gatewayPort,
            listProjects: async () => projects,
            ensureUpstream: async () => options.upstreamPort ?? 0,
            loadProjectConfig: async () => config,
        },
    });
    return {
        name: options.name,
        home,
        env,
        gatewayPort,
        peerPort,
        handle,
        projects,
        localToken: () => readFileSync(join(home, '.config', 'spur', 'local-token'), 'utf8').trim(),
        callLocal: async (path, body) => {
            const response = await loopbackFetch(fetch, { env })(`http://localhost:${gatewayPort}${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return response;
        },
        callersFile: () => join(home, 'callers.json'),
    };
}

async function pairPeer(initiator: Install, target: Install, name: string, scopes: string[]) {
    const inviteResponse = await target.callLocal('/api/peers/invite', { scopes });
    expect(inviteResponse.status).toBe(200);
    const inviteBody = (await inviteResponse.json()) as { invite: { code: string } };
    const pairResponse = await initiator.callLocal('/api/peers', {
        host: '127.0.0.1',
        port: target.peerPort,
        code: inviteBody.invite.code,
        scopes,
        name,
    });
    expect(pairResponse.status).toBe(200);
    const pairBody = (await pairResponse.json()) as { ok: boolean; peer: { id: string } };
    expect(pairBody.ok).toBe(true);
    return pairBody.peer;
}

async function gatewayRequest(
    port: number,
    path: string,
    options: { method?: string; token?: string; body?: string; headers?: Record<string, string> } = {},
) {
    const headers = new Headers(options.headers ?? {});
    if (options.token !== undefined) headers.set('authorization', `Bearer ${options.token}`);
    return fetch(`http://localhost:${port}${path}`, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body === undefined ? {} : { body: options.body }),
    });
}

describe('gateway peer project proxy (G93 1709 AC2 R4–R6)', () => {
    test('R4/R5/R6: pre-dial auth and scope denial, header replacement, rebased pages, streams and named errors', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-proxy-'));
        const upstream = startStubUpstream();
        const alpha: ProjectEntry = {
            name: 'alpha',
            path: join(root, 'machine-b', 'projects', 'alpha'),
            host: 'localhost',
            port: upstream.port,
            prefix: '/alpha',
        };
        mkdirSync(alpha.path, { recursive: true });
        const b = startInstall(root, { name: 'machine-b', projects: [alpha], upstreamPort: upstream.port });
        const a = startInstall(root, { name: 'machine-a' });
        const cAlpha: ProjectEntry = {
            name: 'alpha',
            path: join(root, 'machine-c', 'projects', 'alpha'),
            host: 'localhost',
            port: 0,
            prefix: '/alpha',
        };
        const c = startInstall(root, { name: 'machine-c', projects: [cAlpha] });
        try {
            const scopes = ['api', 'mcp:read', 'a2a:send'];
            await pairPeer(a, b, 'beta-peer', scopes);
            const aToken = a.localToken();
            const bToken = b.localToken();
            const peerToken = readPeersFile(a.env).peers[0]?.outboundToken ?? '';
            expect(peerToken.length).toBeGreaterThan(16);

            // R4: uncredentialed local API call is refused before any peer dial.
            const unauth = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/echo', {
                method: 'POST',
                body: JSON.stringify({ hello: 'unauth' }),
            });
            expect(unauth.status).toBe(401);
            expect(upstream.received.length).toBe(0);

            // R4/R5: authorized action reaches the peer with the peer token, not the local credential,
            // and without the browser's cookie; the peer side uses its own local credential upstream.
            const echoed = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/echo?x=1', {
                method: 'POST',
                token: aToken,
                headers: { cookie: 'spur_board_session=local-cookie', 'content-type': 'application/json' },
                body: JSON.stringify({ hello: 'peer' }),
            });
            expect(echoed.status).toBe(200);
            const echoedBody = (await echoed.json()) as { ok: boolean; method: string; path: string; body: string };
            expect(echoedBody).toMatchObject({
                ok: true,
                method: 'POST',
                path: '/api/echo?x=1',
                body: '{"hello":"peer"}',
            });
            expect(upstream.received.length).toBe(1);
            const received = upstream.received[0];
            if (received === undefined) throw new Error('expected the upstream request');
            expect(received.path).toBe('/api/echo?x=1');
            expect(received.headers.authorization).toBe(`Bearer ${bToken}`);
            expect(received.headers.authorization).not.toBe(`Bearer ${aToken}`);
            expect(received.headers.authorization).not.toBe(`Bearer ${peerToken}`);
            expect(received.headers.cookie).toBeUndefined();
            expect(received.headers.host).toBe(`127.0.0.1:${upstream.port}`);
            expect(received.headers['x-forwarded-authorization']).toBeUndefined();

            // R5: peer Board HTML is rebased from the peer prefix to the local alias and Set-Cookie is dropped.
            const board = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/board', {
                headers: { cookie: 'spur_board_session=local-cookie' },
            });
            expect(board.status).toBe(200);
            expect(board.headers.get('set-cookie')).toBeNull();
            const boardHtml = await board.text();
            expect(boardHtml).toContain('peer board');
            expect(boardHtml).toContain('href="/beta-peer-alpha/assets/app.css"');
            expect(boardHtml).toContain('content="/beta-peer-alpha/"');
            expect(boardHtml).toContain('"/beta-peer-alpha/chunk.js"');
            expect(boardHtml).not.toContain('"/alpha/');
            expect(upstream.received[1]?.headers.cookie).toBeUndefined();

            // R5: event streams pass through with their stream content type and bytes intact.
            const streamResponse = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/events/planning', {
                token: aToken,
            });
            expect(streamResponse.status).toBe(200);
            expect(streamResponse.headers.get('content-type')).toContain('text/event-stream');
            const streamText = await streamResponse.text();
            expect(streamText).toContain('"eventName":"connected"');
            expect(streamText).toContain('"eventName":"task.updated"');

            // R5: a pair without the api scope is denied before dialing.
            const limited = await pairPeer(a, c, 'limited-peer', ['mcp:read', 'a2a:send']);
            expect(limited.id.length).toBeGreaterThan(0);
            const beforeDenied = upstream.received.length;
            const denied = await gatewayRequest(a.gatewayPort, '/limited-peer-alpha/api/echo', {
                token: aToken,
            });
            expect(denied.status).toBe(403);
            const deniedText = await denied.text();
            expect(deniedText).toContain('limited-peer');
            expect(deniedText).toContain('api');
            expect(upstream.received.length).toBe(beforeDenied);

            // R6: a peer marked unavailable by sync returns a 503 naming the peer, before dialing.
            const unavailableStore = readPeersFile(a.env);
            const betaRecord = unavailableStore.peers.find((entry) => entry.name === 'beta-peer');
            if (betaRecord === undefined) throw new Error('expected the beta-peer record');
            betaRecord.sync = {
                lastAttemptAt: new Date().toISOString(),
                consecutiveFailures: 1,
                available: false,
            };
            writePeersFile(a.env, unavailableStore);
            const beforeUnavailable = upstream.received.length;
            const unavailable = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/echo', { token: aToken });
            expect(unavailable.status).toBe(503);
            const unavailableText = await unavailable.text();
            expect(unavailableText).toContain('beta-peer');
            expect(unavailableText).not.toContain('401');
            expect(upstream.received.length).toBe(beforeUnavailable);
            const restored = readPeersFile(a.env);
            const restoredBeta = restored.peers.find((entry) => entry.name === 'beta-peer');
            if (restoredBeta === undefined) throw new Error('expected the beta-peer record');
            restoredBeta.sync = {
                lastAttemptAt: new Date().toISOString(),
                lastSuccessAt: new Date().toISOString(),
                consecutiveFailures: 0,
                available: true,
            };
            writePeersFile(a.env, restored);

            // R6: an expired/revoked peer credential maps to a sanitized 502 naming the peer, never its raw 401.
            const bPeerId = readPeersFile(b.env).peers[0]?.id ?? '';
            expect(bPeerId.length).toBeGreaterThan(0);
            revokePeerCaller(bPeerId, { registryPath: b.callersFile() });
            const beforeRevoked = upstream.received.length;
            const revoked = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/echo', { token: aToken });
            expect(revoked.status).toBe(502);
            const revokedText = await revoked.text();
            expect(revokedText).toContain('beta-peer');
            expect(revokedText).toContain('PEER_CREDENTIAL_REFUSED');
            expect(revokedText).not.toContain('UNAUTHENTICATED');
            expect(upstream.received.length).toBe(beforeRevoked);

            // R6: an offline peer listener maps to a sanitized 502 naming the peer.
            b.handle.stop();
            const offline = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/api/echo', { token: aToken });
            expect(offline.status).toBe(502);
            const offlineText = await offline.text();
            expect(offlineText).toContain('beta-peer');
            expect(offlineText).toContain('PEER_UNREACHABLE');

            // Unpair removes imports immediately (the record is gone before any sync clock).
            const unpair = await a.callLocal(PEER_UNPAIR_PATH, { host: 'beta-peer' });
            expect(unpair.status).toBe(200);
            const afterUnpair = await gatewayRequest(a.gatewayPort, '/beta-peer-alpha/board');
            expect(afterUnpair.status).toBe(404);
        } finally {
            a.handle.stop();
            try {
                b.handle.stop();
            } catch {
                // already stopped
            }
            c.handle.stop();
            upstream.stop();
        }
    });
});
