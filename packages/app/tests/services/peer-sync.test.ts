import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    createPeerSyncService,
    PEER_MISSING_RETENTION_MS,
    PEER_SYNC_INTERVAL_MS,
    PEER_SYNC_MAX_BACKOFF_MS,
    type PeerRecord,
    peerBackoffMs,
    peerNextDueAt,
    readPeersFile,
    writePeersFile,
} from '@gobing-ai/spur-app';

/** G93 1709 unit coverage: refresh backoff, authoritative omission, retention drop and stale completions. */

function tempHome(): string {
    return mkdtempSync(join(tmpdir(), 'spur-peer-sync-'));
}

function seedPeer(home: string, overrides: Partial<PeerRecord> = {}): void {
    const env = { HOME: home };
    writePeersFile(env, {
        schemaVersion: 1,
        peers: [
            {
                id: 'PEER',
                name: 'beta-peer',
                host: '127.0.0.1',
                port: 4000,
                certificate: 'CERT',
                outboundToken: 'token-one',
                scopes: ['api', 'mcp:read'],
                status: 'active',
                pairedAt: '2026-12-24T00:00:00.000Z',
                inventory: { projects: [], members: [] },
                sync: { consecutiveFailures: 0, available: true },
                ...overrides,
            },
        ],
        pending: [],
    });
}

function fakeFetch(responder: () => Response | Promise<Response>): typeof fetch {
    return (async () => responder()) as unknown as typeof fetch;
}

describe('peer sync service (G93 1709 R2)', () => {
    test('backoff doubles from 60 s to the ten-minute ceiling', () => {
        expect(peerBackoffMs(0)).toBe(PEER_SYNC_INTERVAL_MS);
        expect(peerBackoffMs(1)).toBe(120_000);
        expect(peerBackoffMs(2)).toBe(240_000);
        expect(peerBackoffMs(3)).toBe(480_000);
        expect(peerBackoffMs(4)).toBe(PEER_SYNC_MAX_BACKOFF_MS);
        expect(peerBackoffMs(99)).toBe(PEER_SYNC_MAX_BACKOFF_MS);
        const base = Date.parse('2026-12-24T00:00:00.000Z');
        const record = {
            id: 'P',
            name: 'p',
            host: '127.0.0.1',
            port: 1,
            certificate: 'CERT',
            outboundToken: 't',
            scopes: ['api' as const],
            status: 'active' as const,
            pairedAt: new Date(base).toISOString(),
            sync: {
                lastAttemptAt: new Date(base).toISOString(),
                consecutiveFailures: 2,
                available: false,
            },
        } satisfies PeerRecord;
        expect(peerNextDueAt(record, base)).toBe(base + 240_000);
        expect(peerNextDueAt({ ...record, sync: undefined }, base)).toBe(base);
    });

    test('successful snapshots retain missing entries to seven days, failures never start removal clocks', async () => {
        const home = tempHome();
        const env = { HOME: home };
        let now = Date.parse('2026-12-24T00:00:00.000Z');
        seedPeer(home);
        let response: () => Response = () =>
            Response.json({
                projects: [
                    { name: 'alpha', prefix: '/alpha', state: 'running' },
                    { name: 'beta', prefix: '/beta', state: 'stopped' },
                ],
                members: [
                    { id: 'alpha-coder', agent: 'claude', capabilities: [], state: 'declared', project: '/alpha' },
                ],
            });
        const sync = createPeerSyncService({
            env,
            now: () => now,
            fetchImpl: fakeFetch(() => response()),
        });

        await sync.refreshPeer('PEER');
        const first = readPeersFile(env).peers[0];
        expect(first?.sync?.available).toBe(true);
        expect(first?.inventory?.projects.map((row) => row.prefix)).toEqual(['/alpha', '/beta']);
        expect(first?.inventory?.members[0]?.project).toBe('/alpha');

        // A successful snapshot omits beta: it becomes missing with a started clock.
        response = () =>
            Response.json({ projects: [{ name: 'alpha', prefix: '/alpha', state: 'running' }], members: [] });
        now += PEER_SYNC_INTERVAL_MS;
        await sync.refreshPeer('PEER');
        const omitted = readPeersFile(env).peers[0]?.inventory;
        const beta = omitted?.projects.find((row) => row.prefix === '/beta');
        expect(beta?.missingSince).toBe(new Date(now).toISOString());
        expect(omitted?.members[0]?.missingSince).toBe(new Date(now).toISOString());

        // A transport failure marks the peer unavailable without advancing or changing the missing clock.
        response = () => {
            throw new Error('unreachable');
        };
        now += PEER_SYNC_INTERVAL_MS;
        await sync.refreshPeer('PEER');
        const failed = readPeersFile(env).peers[0];
        expect(failed?.sync).toMatchObject({ available: false, consecutiveFailures: 1 });
        expect(failed?.inventory?.projects.find((row) => row.prefix === '/beta')?.missingSince).toBe(
            new Date(now - PEER_SYNC_INTERVAL_MS).toISOString(),
        );

        // Still absent after seven days on a successful snapshot: dropped.
        response = () =>
            Response.json({ projects: [{ name: 'alpha', prefix: '/alpha', state: 'running' }], members: [] });
        now += PEER_MISSING_RETENTION_MS;
        await sync.refreshPeer('PEER');
        const recovered = readPeersFile(env).peers[0];
        expect(recovered?.sync?.available).toBe(true);
        expect(recovered?.sync?.consecutiveFailures).toBe(0);
        expect(recovered?.inventory?.projects.some((row) => row.prefix === '/beta')).toBe(false);
        expect(recovered?.inventory?.members.some((row) => row.id === 'alpha-coder')).toBe(false);
    });

    test('a stale completion after unpair or token rotation is ignored', async () => {
        const home = tempHome();
        const env = { HOME: home };
        const now = Date.parse('2026-12-24T00:00:00.000Z');
        seedPeer(home);
        let release: (() => void) | undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const sync = createPeerSyncService({
            env,
            now: () => now,
            fetchImpl: fakeFetch(async () => {
                await gate;
                return Response.json({
                    projects: [{ name: 'stale', prefix: '/stale', state: 'running' }],
                    members: [],
                });
            }),
        });
        const inflight = sync.refreshPeer('PEER');
        // Rotation replaces the outbound token while the refresh is still in flight.
        const store = readPeersFile(env);
        const peer = store.peers[0];
        if (peer === undefined) throw new Error('expected seeded peer');
        peer.outboundToken = 'token-two';
        writePeersFile(env, store);
        release?.();
        await inflight;
        const afterRotation = readPeersFile(env).peers[0];
        expect(afterRotation?.inventory?.projects).toEqual([]);
        expect(afterRotation?.outboundToken).toBe('token-two');

        // Unpair removes the record; the next stale completion must not recreate state.
        let releaseUnpair: (() => void) | undefined;
        const unpairGate = new Promise<void>((resolve) => {
            releaseUnpair = resolve;
        });
        const second = createPeerSyncService({
            env,
            now: () => now,
            fetchImpl: fakeFetch(async () => {
                await unpairGate;
                return Response.json({
                    projects: [{ name: 'ghost', prefix: '/ghost', state: 'running' }],
                    members: [],
                });
            }),
        });
        const pending = second.refreshPeer('PEER');
        writePeersFile(env, { schemaVersion: 1, peers: [], pending: [] });
        releaseUnpair?.();
        await pending;
        expect(readPeersFile(env).peers).toEqual([]);
    });
});
