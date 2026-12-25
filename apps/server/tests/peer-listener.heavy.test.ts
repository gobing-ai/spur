import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { createPeerService, ensurePeerCertificate, pinnedFetch } from '@gobing-ai/spur-app';
import { startPeerListener } from '../src/peer-listener';

/** Real-time proofs for the TLS peer listener: Bun's default idle timeout is 10 s (G93 1709 R5, 1710 R2, 1707 R8). */

const QUIET_MS = 14_000;

test('a quiet stream and slow work outlive the idle timeout, a connection without a request does not', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spur-peer-idle-'));
    const cert = ensurePeerCertificate({ HOME: home });
    const listener = startPeerListener({
        hosts: ['127.0.0.1'],
        port: 0,
        cert: cert.certPem,
        key: cert.keyPem,
        fetch: async (req) => {
            if (req.url.endsWith('/slow')) {
                await Bun.sleep(QUIET_MS);
                return new Response('late');
            }
            return new Response(
                new ReadableStream({
                    async start(controller) {
                        controller.enqueue('first ');
                        await Bun.sleep(QUIET_MS);
                        controller.enqueue('second');
                        controller.close();
                    },
                }),
            );
        },
    });
    try {
        const read = async (path: string) =>
            (await pinnedFetch(cert.certPem, `https://127.0.0.1:${listener.port}${path}`)).text();
        const silentClosed = new Promise<boolean>((resolve) => {
            const socket = connect({
                host: '127.0.0.1',
                port: listener.port,
                ca: cert.certPem,
                servername: 'spur-peer',
            });
            const timer = setTimeout(() => {
                socket.destroy();
                resolve(false);
            }, QUIET_MS);
            socket.on('error', () => {});
            socket.on('close', () => {
                clearTimeout(timer);
                resolve(true);
            });
        });
        const [slow, stream, closed] = await Promise.all([
            read('/slow').catch((error: Error) => error.message),
            read('/stream').catch((error: Error) => error.message),
            silentClosed,
        ]);
        expect({ slow, stream, closed }).toEqual({ slow: 'late', stream: 'first second', closed: true });
    } finally {
        listener.stop();
        rmSync(home, { recursive: true, force: true });
    }
});

test('a requester that accepts but never answers is reported one-way without a long wait', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spur-peer-oneway-'));
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const silentPort = (silent.address() as { port: number }).port;
    const service = (name: string, port: number) =>
        createPeerService({
            env: { HOME: join(root, name), SPUR_CALLERS_FILE: join(root, name, 'callers.json') },
            inventory: async () => ({ projects: [], members: [] }),
            gatewayPort: port,
            machineName: () => name,
        });
    const b = service('b', 0);
    const certificate = b.localCertificate();
    const listener = startPeerListener({
        hosts: ['127.0.0.1'],
        port: 0,
        cert: certificate.certPem,
        key: certificate.keyPem,
        fetch: (req, remoteAddress) => b.handlePeerRequest(req, { remoteAddress }),
    });
    try {
        const { code } = b.createInvite({ scopes: ['mcp:read'] });
        const started = Date.now();
        const outcome = await service('a', silentPort).pair({ host: '127.0.0.1', port: listener.port, code });
        expect(outcome.peer.status).toBe('one-way');
        expect(Date.now() - started).toBeLessThan(8_000);
    } finally {
        listener.stop();
        silent.close();
        rmSync(root, { recursive: true, force: true });
    }
});
