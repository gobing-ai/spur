import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activePeerSummaries, createPeerService, validatePeerScopes } from '@gobing-ai/spur-app';

/** G93 1707 unit coverage for peer scope validation and service metadata helpers. */

function tempHome(): string {
    return mkdtempSync(join(tmpdir(), 'spur-peer-pairing-'));
}

describe('peer scope and service helpers (1707 R3)', () => {
    test('validatePeerScopes defaults, dedupes and refuses unknown or worker scopes', () => {
        expect(validatePeerScopes(undefined)).toEqual(['a2a:send', 'mcp:read']);
        expect(validatePeerScopes([])).toEqual(['a2a:send', 'mcp:read']);
        expect(validatePeerScopes(['mcp:read', 'mcp:read', 'api'])).toEqual(['mcp:read', 'api']);
        expect(() => validatePeerScopes(['worker'])).toThrow(/unknown peer scope/);
    });

    test('activePeerSummaries strips private tokens and fills a missing inventory', () => {
        const summaries = activePeerSummaries({
            schemaVersion: 1,
            peers: [
                {
                    id: 'PEER1',
                    name: 'peer',
                    host: '127.0.0.1',
                    port: 3000,
                    certificate: 'cert',
                    outboundToken: 'secret-token-value',
                    scopes: ['mcp:read'],
                    status: 'active',
                    pairedAt: '2026-12-24T00:00:00Z',
                },
            ],
            pending: [],
        });
        expect(JSON.stringify(summaries)).not.toContain('secret-token-value');
        expect(summaries[0]).toEqual({
            id: 'PEER1',
            name: 'peer',
            host: '127.0.0.1',
            port: 3000,
            scopes: ['mcp:read'],
            status: 'active',
            inventory: { projects: [], members: [] },
        });
    });

    test('a service without a listener port uses the gateway port and reports no listener need', () => {
        const env = { HOME: tempHome() };
        const service = createPeerService({
            env,
            gatewayPort: 3456,
            inventory: async () => ({ projects: [], members: [] }),
        });
        expect(service.listenerPort()).toBe(3456);
        expect(service.listenerNeeded()).toBe(false);
        expect(service.activePeers()).toEqual([]);
        expect(service.localCertificate().fingerprint).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    });
});
