import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    importedProjectAlias,
    importedProjectRoutePrefix,
    PEER_MISSING_RETENTION_MS,
    type PeerInventory,
    type PeerRecord,
    peerRouteScope,
    readImportedProjection,
    resolveImportedAgainstLocal,
    resolveImportedMembersAgainstLocal,
    writePeersFile,
} from '@gobing-ai/spur-app';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';

/** G93 1709 unit coverage: deterministic aliases, ambiguity, retention and local conflict helpers. */

function tempHome(): string {
    return mkdtempSync(join(tmpdir(), 'spur-peer-imports-'));
}

function peer(
    id: string,
    name: string,
    projects: PeerInventory['projects'],
    members: PeerInventory['members'] = [],
): PeerRecord {
    return {
        id,
        name,
        host: '127.0.0.1',
        port: 4000,
        certificate: 'CERT',
        outboundToken: `token-${id}`,
        scopes: ['api'],
        inventory: { projects, members },
        status: 'active',
        pairedAt: '2026-12-24T00:00:00.000Z',
        sync: { consecutiveFailures: 0, available: true },
    };
}

function local(entry: Partial<ProjectEntry> & Pick<ProjectEntry, 'name' | 'path' | 'port'>): ProjectEntry {
    return { host: 'localhost', ...entry };
}

describe('peer imported projection (G93 1709 R1/R3)', () => {
    test('aliases are deterministic `<peer name>-<prefix>` and route-safe', () => {
        expect(importedProjectAlias('beta-peer', '/alpha')).toBe('beta-peer-alpha');
        expect(importedProjectRoutePrefix('beta-peer', '/alpha')).toBe('/beta-peer-alpha');
        expect(importedProjectAlias('MBP-2026.local', '/alpha')).toBe('MBP-2026.local-alpha');
        expect(importedProjectRoutePrefix('MBP-2026.local', '/alpha')).toBe('/mbp-2026-local-alpha');
        expect(importedProjectAlias('Peer', '/beta/')).toBe('Peer-beta');
        expect(peerRouteScope('/api/health')).toBe('api');
        expect(peerRouteScope('/board')).toBe('api');
        expect(peerRouteScope('/a2a/members/x')).toBe('a2a:send');
        expect(peerRouteScope('/mcp/tools')).toBe('mcp:read');
    });

    test('ambiguous imported aliases are unavailable and missing entries keep retention state', () => {
        const env = { HOME: tempHome() };
        const now = Date.parse('2026-12-24T00:00:00.000Z');
        writePeersFile(env, {
            schemaVersion: 1,
            peers: [
                peer('P1', 'dup', [{ name: 'alpha', prefix: '/alpha', state: 'running' }]),
                peer('P2', 'dup', [{ name: 'alpha', prefix: '/alpha', state: 'running' }]),
                peer(
                    'P3',
                    'gamma-peer',
                    [
                        {
                            name: 'kept',
                            prefix: '/kept',
                            state: 'stopped',
                            missingSince: new Date(now - 1000).toISOString(),
                        },
                        {
                            name: 'old',
                            prefix: '/old',
                            state: 'stopped',
                            missingSince: new Date(now - PEER_MISSING_RETENTION_MS).toISOString(),
                        },
                        { name: 'ok', prefix: '/ok', state: 'running' },
                    ],
                    [{ id: 'ok-coder', agent: 'claude', capabilities: [], state: 'declared', project: '/ok' }],
                ),
            ],
            pending: [],
        });
        const projection = readImportedProjection(env, { now });
        const ambiguous = projection.projects.filter((row) => row.prefix === '/dup-alpha');
        expect(ambiguous.length).toBe(2);
        expect(ambiguous.every((row) => row.available === false && row.unavailableReason === 'alias-ambiguous')).toBe(
            true,
        );
        // Older-than-seven-day missing rows drop; recent missing rows stay unavailable.
        expect(projection.projects.some((row) => row.prefix === '/gamma-peer-old')).toBe(false);
        const kept = projection.projects.find((row) => row.prefix === '/gamma-peer-kept');
        expect(kept?.available).toBe(false);
        expect(kept?.unavailableReason).toBe('entry-missing');
        expect(projection.projects.find((row) => row.prefix === '/gamma-peer-ok')?.available).toBe(true);
        const member = projection.members.find((row) => row.instanceId === 'ok-coder');
        expect(member?.available).toBe(true);
        expect(member?.projectPrefix).toBe('/ok');
    });

    test('local declarations win route-prefix and alias conflicts for projects and members', () => {
        const env = { HOME: tempHome() };
        writePeersFile(env, {
            schemaVersion: 1,
            peers: [
                peer(
                    'P1',
                    'beta-peer',
                    [
                        { name: 'alpha', prefix: '/alpha', state: 'running' },
                        { name: 'beta', prefix: '/beta', state: 'running' },
                    ],
                    [
                        { id: 'alpha-coder', agent: 'claude', capabilities: [], state: 'declared', project: '/alpha' },
                        { id: 'beta-coder', agent: 'claude', capabilities: [], state: 'declared', project: '/beta' },
                    ],
                ),
            ],
            pending: [],
        });
        const projection = readImportedProjection(env);
        const entries = [
            local({ name: 'local-alpha', path: '/tmp/a', port: 0, prefix: '/beta-peer-alpha' }),
            local({ name: 'beta-peer-beta', path: '/tmp/b', port: 0, prefix: '/local-beta' }),
        ];
        expect(resolveImportedAgainstLocal(projection.projects, entries)).toEqual([]);
        expect(resolveImportedMembersAgainstLocal(projection.members, entries)).toEqual([]);
        expect(resolveImportedAgainstLocal(projection.projects, [])).toHaveLength(2);
        expect(resolveImportedMembersAgainstLocal(projection.members, [])).toHaveLength(2);
    });
});
