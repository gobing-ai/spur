import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    activePeerSummaries,
    emptyPeersFile,
    issueCaller,
    PeerStoreError,
    parsePeerInventoryPayload,
    parsePeersFile,
    peersFilePath,
    readPeersFile,
    resolveCallerToken,
    revokePeerCaller,
    upsertPeerCaller,
    writePeersFile,
} from '@gobing-ai/spur-app';

/** G93 1707 unit coverage for the private peers.json store. */

function tempHome(): string {
    return mkdtempSync(join(tmpdir(), 'spur-peer-store-'));
}

describe('peer store peers.json (1707 R6/R7)', () => {
    const inventory = {
        projects: [{ name: 'alpha', prefix: '/alpha', description: 'demo', state: 'stopped' }],
        members: [{ id: 'alpha-coder', agent: 'claude', capabilities: ['task.*'], state: 'declared' }],
    };
    const peer = {
        id: 'PEERID',
        name: 'peer',
        host: '127.0.0.1',
        port: 4000,
        certificate: '-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n',
        outboundToken: 'secret-outbound-token',
        scopes: ['mcp:read' as const],
        inventory,
        status: 'one-way' as const,
        pairedAt: '2026-12-24T00:00:00.000Z',
    };
    const pending = {
        id: 'pending-1',
        role: 'outbound' as const,
        peerId: 'PEERID',
        name: 'peer',
        host: '127.0.0.1',
        port: 4000,
        certificate: peer.certificate,
        inboundToken: 'secret-inbound-token',
        outboundToken: 'secret-outbound-token',
        scopes: ['mcp:read' as const],
        inventory,
        expiresAt: '2026-12-24T00:10:00.000Z',
        state: 'pending' as const,
        inviteId: 'invite-1',
    };

    test('read/write roundtrip is atomic and 0600; absent file is empty', () => {
        const env = { HOME: tempHome() };
        expect(peersFilePath(env)).toBe(join(env.HOME, '.config', 'spur', 'peers.json'));
        expect(readPeersFile(env)).toEqual(emptyPeersFile());
        writePeersFile(env, { schemaVersion: 1, peers: [peer], pending: [pending] });
        expect(statSync(peersFilePath(env)).mode & 0o777).toBe(0o600);
        const store = readPeersFile(env);
        expect(store.peers[0]).toEqual(peer);
        expect(store.pending[0]).toEqual(pending);
        expect(activePeerSummaries(store)[0]).toMatchObject({ id: 'PEERID', status: 'one-way', inventory });
        expect(activePeerSummaries()[0]).toBeUndefined();
    });

    test('malformed or insecure stores fail closed', () => {
        const env = { HOME: tempHome() };
        mkdirSync(join(env.HOME, '.config', 'spur'), { recursive: true });
        writeFileSync(peersFilePath(env), '{not json', { mode: 0o600 });
        expect(() => readPeersFile(env)).toThrow(PeerStoreError);
        expect(() => parsePeersFile('[]')).toThrow(/must be an object/);
        expect(() => parsePeersFile('{"schemaVersion":2,"peers":[],"pending":[]}')).toThrow(
            /unsupported schemaVersion/,
        );
        expect(() => parsePeersFile('{"schemaVersion":1,"peers":[]}')).toThrow(/missing its peers or pending/);
        expect(() => parsePeersFile('{"schemaVersion":1,"peers":[1],"pending":[]}')).toThrow(/must be an object/);
        const base = {
            schemaVersion: 1,
            peers: [{ ...peer, port: 'nope' }],
            pending: [],
        };
        expect(() => parsePeersFile(JSON.stringify(base))).toThrow(/invalid port/);
        const badScopes = { schemaVersion: 1, peers: [], pending: [{ ...pending, scopes: 'mcp:read' }] };
        expect(() => parsePeersFile(JSON.stringify(badScopes))).toThrow(/invalid scopes/);
        const badInventory = { schemaVersion: 1, peers: [{ ...peer, inventory: { projects: [] } }], pending: [] };
        expect(() => parsePeersFile(JSON.stringify(badInventory))).toThrow(/malformed inventory/);
        // Group-readable peer store is refused on read (0600 requirement).
        writePeersFile(env, emptyPeersFile());
        chmodSync(peersFilePath(env), 0o644);
        expect(() => readPeersFile(env)).toThrow(/insecure or unreadable/);
    });

    test('sync state timestamps round-trip and malformed sync state fails closed', () => {
        const sync = {
            lastAttemptAt: '2026-12-24T00:00:00.000Z',
            lastSuccessAt: '2026-12-24T00:01:00.000Z',
            consecutiveFailures: 2,
            available: false,
        };
        const parsed = parsePeersFile(JSON.stringify({ schemaVersion: 1, peers: [{ ...peer, sync }], pending: [] }));
        expect(parsed.peers[0]?.sync).toEqual(sync);
        // Absent timestamps stay absent (only `available` + `consecutiveFailures` are required).
        expect(
            parsePeersFile(
                JSON.stringify({
                    schemaVersion: 1,
                    peers: [{ ...peer, sync: { consecutiveFailures: 0, available: true } }],
                    pending: [],
                }),
            ).peers[0]?.sync,
        ).toEqual({ consecutiveFailures: 0, available: true });
        const badSyncs: unknown[] = [
            null,
            [],
            { consecutiveFailures: 0 },
            { available: true, consecutiveFailures: -1 },
            { available: true, consecutiveFailures: 1.5 },
            { available: true, consecutiveFailures: 0, lastAttemptAt: 42 },
            { available: true, consecutiveFailures: 0, lastSuccessAt: 'not-a-date' },
        ];
        for (const bad of badSyncs) {
            expect(() =>
                parsePeersFile(JSON.stringify({ schemaVersion: 1, peers: [{ ...peer, sync: bad }], pending: [] })),
            ).toThrow(/malformed sync state/);
        }
    });

    test('peer inventory payload validates shape and rejects malformed payloads', () => {
        expect(parsePeerInventoryPayload(inventory)).toEqual({
            projects: inventory.projects,
            members: inventory.members,
        });
        expect(parsePeerInventoryPayload({ projects: [], members: [] })).toEqual({ projects: [], members: [] });
        for (const bad of [
            null,
            undefined,
            'inventory',
            [],
            { projects: [] },
            { members: [] },
            { projects: 'nope', members: [] },
            { projects: [], members: 'nope' },
        ]) {
            expect(() => parsePeerInventoryPayload(bad)).toThrow(PeerStoreError);
            expect(() => parsePeerInventoryPayload(bad)).toThrow(/malformed inventory/);
        }
    });
});

describe('internal peer caller boundary (1707, 1704 handoff contract)', () => {
    test('peer records are internal-only, upsert is stable, and the public issuer refuses the namespace', () => {
        const registryPath = join(tempHome(), 'callers.json');
        expect(() => issueCaller({ callerId: 'peer:ABC', scopes: ['mcp:read'], registryPath })).toThrow(/peer:/);
        expect(() => upsertPeerCaller({ peerId: 'bad id', token: 'tok', scopes: ['mcp:read'], registryPath })).toThrow(
            /invalid peer id/,
        );
        expect(() => upsertPeerCaller({ peerId: 'PEER1', token: '', scopes: ['mcp:read'], registryPath })).toThrow(
            /must not be empty/,
        );
        const record = upsertPeerCaller({ peerId: 'PEER1', token: 'secret-1', scopes: ['mcp:read'], registryPath });
        expect(record.callerId).toBe('peer:PEER1');
        expect(record.scopes).toEqual(['mcp:read']);
        // Peer credentials authorize only where the caller passes allowPeer (the peer listener).
        expect(resolveCallerToken('secret-1', { registryPath })).toBeNull();
        const resolved = resolveCallerToken('secret-1', { registryPath, allowPeer: true });
        expect(resolved?.callerId).toBe('peer:PEER1');
        expect(resolved?.scopes).toEqual(['mcp:read']);
        // Upsert replaces in place instead of duplicating the peer caller.
        const replaced = upsertPeerCaller({ peerId: 'PEER1', token: 'secret-2', scopes: ['api'], registryPath });
        expect(replaced.callerId).toBe('peer:PEER1');
        expect(resolveCallerToken('secret-1', { registryPath, allowPeer: true })).toBeNull();
        expect(resolveCallerToken('secret-2', { registryPath, allowPeer: true })?.scopes).toEqual(['api']);
        expect(revokePeerCaller('PEER1', { registryPath })).toBe(true);
        expect(revokePeerCaller('PEER1', { registryPath })).toBe(false);
        expect(resolveCallerToken('secret-2', { registryPath, allowPeer: true })).toBeNull();
    });
});
