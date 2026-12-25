import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPeerService, type PeerService, PeerUnreachableError, readPeerCertificate } from '@gobing-ai/spur-app';
import { createPeerListenerManager, nonLoopbackIpv4Addresses, startPeerListener } from '../src/peer-listener';

/** G93 1707: peer TLS listener lifecycle (bind errors, address changes, tick reap, failure fallback). */

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

describe('peer listener lifecycle (1707 R5)', () => {
    test('peer listener lifecycle: bind errors, ephemeral fallback, address change restart and tick reap', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-peers-listener-'));
        mkdirSync(join(home, '.config', 'spur'), { recursive: true });
        const base = createPeerService({
            env: { HOME: home, SPUR_CALLERS_FILE: join(home, 'callers.json') },
            gatewayPort: freePort(),
            inventory: async () => ({ projects: [], members: [] }),
        });
        const cert = base.localCertificate();
        expect(Array.isArray(nonLoopbackIpv4Addresses())).toBe(true);
        // A taken port surfaces one actionable configuration message.
        const occupied = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
        try {
            expect(() =>
                startPeerListener({
                    hosts: ['127.0.0.1'],
                    port: occupied.port ?? 0,
                    cert: cert.certPem,
                    key: cert.keyPem,
                    fetch: async (_req, remoteAddress) => new Response(remoteAddress ?? 'none'),
                }),
            ).toThrow(/set server\.gateway\.peerPort/);
        } finally {
            occupied.stop(true);
        }
        // Empty hosts fall back to a bindable address; port 0 binds an ephemeral port.
        const ephemeral = startPeerListener({
            hosts: [],
            port: 0,
            cert: cert.certPem,
            key: cert.keyPem,
            fetch: async (_req, remoteAddress) => new Response(remoteAddress ?? 'none'),
        });
        expect(ephemeral.port).toBeGreaterThan(0);
        ephemeral.stop();

        let needed = true;
        let throwNeeded = false;
        let reapCalls = 0;
        let hosts: string[] = ['127.0.0.1'];
        const port = freePort();
        const service: PeerService = {
            ...base,
            listenerNeeded: () => {
                if (throwNeeded) throw new Error('peer store unreadable');
                return needed;
            },
            localCertificate: () => cert,
            listenerPort: () => port,
            handlePeerRequest: async (_req, context) => new Response(context?.remoteAddress ?? 'none'),
            reap: () => {
                reapCalls += 1;
                return false;
            },
        };
        const manager = createPeerListenerManager({ service, hosts: () => hosts, intervalMs: 5 });
        try {
            manager.sync();
            expect(await readPeerCertificate('127.0.0.1', port)).toBe(cert.certPem);
            manager.sync(); // unchanged address set is a no-op
            // The sync tick reaps expired state and picks up address changes by restarting.
            await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
            expect(reapCalls).toBeGreaterThan(0);
            hosts = ['::1'];
            manager.sync();
            expect(await readPeerCertificate('::1', port)).toBe(cert.certPem);
            // A failing listenerNeeded closes the listener instead of keeping it open.
            throwNeeded = true;
            manager.sync();
            await expect(readPeerCertificate('127.0.0.1', port)).rejects.toBeInstanceOf(PeerUnreachableError);
            needed = false;
            manager.sync();
        } finally {
            manager.stop();
            manager.stop();
        }
    });
});
