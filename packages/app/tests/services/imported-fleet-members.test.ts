import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SpurConfig } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { FleetService } from '../../src/services/fleet-service';
import { memberDelivery, resolveMemberAddress } from '../../src/services/member-dispatch';
import { importedMemberUnavailableReason } from '../../src/services/peer-imports';
import { type PeerInventory, type PeerRecord, writePeersFile } from '../../src/services/peer-store';

/**
 * G93 1710 R1/R3/R4: imported peer members merge into the fleet roster and the fleet listing with
 * their origin and availability; declared ids win a conflict, ambiguity refuses dispatch, and an
 * unavailable peer refuses delivery with its reason before any send.
 */

function workspace(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-imported-fleet-'));
    return join(dir, 'local');
}

function peerRecord(
    id: string,
    name: string,
    projects: PeerInventory['projects'],
    members: PeerInventory['members'],
    available = true,
): PeerRecord {
    return {
        id,
        name,
        host: '127.0.0.1',
        port: 4443,
        certificate: 'CERT',
        outboundToken: `token-${id}`,
        scopes: ['a2a:send'],
        inventory: { projects, members },
        status: 'active',
        pairedAt: '2026-12-24T00:00:00.000Z',
        sync: { consecutiveFailures: 0, available },
    };
}

const alphaProject = { name: 'alpha', prefix: '/alpha', state: 'running' };
const alphaMember = {
    id: 'alpha-coder',
    agent: 'claude',
    capabilities: [],
    state: 'declared',
    project: '/alpha',
};

function fleet(
    cwd: string,
    env: Record<string, string | undefined>,
    members: Array<Record<string, unknown>> = [],
): FleetService {
    return new FleetService({
        cwd,
        fs: createNodeFileSystem(cwd),
        env,
        spurConfig: { agent: { fleet: { enabled: true, members } } } as unknown as SpurConfig,
    });
}

function seed(env: Record<string, string | undefined>, peers: PeerRecord[]): void {
    writePeersFile(env, { schemaVersion: 1, peers, pending: [] });
}

describe('1710: imported peer members in the fleet roster and listing', () => {
    test('members in a peer inventory appear in the roster and listing with origin and availability', async () => {
        const cwd = workspace();
        const home = `${cwd}-home`;
        const env = { HOME: home };
        seed(env, [peerRecord('P1', 'beta-peer', [alphaProject], [alphaMember])]);
        try {
            const roster = await fleet(cwd, env).listFleetMembers();
            expect(roster).toEqual([
                {
                    instanceId: 'alpha-coder',
                    executor: '',
                    remote: true,
                    enabled: true,
                    writeCapable: false,
                    capabilityState: 'unavailable',
                    imported: expect.objectContaining({
                        peerName: 'beta-peer',
                        projectPrefix: '/alpha',
                        instanceId: 'alpha-coder',
                        available: true,
                    }),
                },
            ]);
            const specs = await fleet(cwd, env).listAgentSpecs();
            expect(specs).toEqual([
                expect.objectContaining({
                    id: 'alpha-coder',
                    type: 'a2a',
                    tags: expect.arrayContaining(['fleet:imported']),
                    config: { origin: 'beta-peer', available: true },
                }),
            ]);
            // The address resolves the imported row (remote), never a local spec.
            const resolved = resolveMemberAddress(roster, 'alpha-coder');
            expect('member' in resolved && resolved.member.instanceId).toBe('alpha-coder');
            expect(memberDelivery(roster[0] as (typeof roster)[number], false).route).toBe('remote');
        } finally {
            for (const dir of [cwd, home]) rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a declared member wins a name conflict and behaves as before', async () => {
        const cwd = workspace();
        const home = `${cwd}-home`;
        const env = { HOME: home };
        // The peer's member id collides with the declared instance id `local-local-coder`.
        seed(env, [
            peerRecord('P1', 'beta-peer', [alphaProject], [{ ...alphaMember, id: 'local-local-coder' }, alphaMember]),
        ]);
        try {
            const service = fleet(cwd, env, [{ id: 'local-coder', a2a: 'http://declared.example' }]);
            const roster = await service.listFleetMembers();
            const ids = roster.map((member) => member.instanceId);
            expect(ids).toContain('local-local-coder');
            expect(ids).toContain('alpha-coder');
            // The declared member keeps its own declaration: an A2A card, not an imported row.
            const declared = roster.find((member) => member.instanceId === 'local-local-coder');
            expect(declared?.imported).toBeUndefined();
            expect(declared?.a2a).toBe('http://declared.example');
            // Only one row carries the collided id, and it is the declared one.
            expect(roster.filter((member) => member.instanceId === 'local-local-coder')).toHaveLength(1);
        } finally {
            for (const dir of [cwd, home]) rmSync(dir, { recursive: true, force: true });
        }
    });

    test('two peers claiming one member id are ambiguous and refuse delivery with a peer-named reason', async () => {
        const cwd = workspace();
        const home = `${cwd}-home`;
        const env = { HOME: home };
        seed(env, [
            peerRecord('P1', 'beta-peer', [alphaProject], [alphaMember]),
            peerRecord('P2', 'gamma-peer', [alphaProject], [alphaMember]),
        ]);
        try {
            const roster = await fleet(cwd, env).listFleetMembers();
            const ambiguous = roster.filter((member) => member.imported?.unavailableReason === 'alias-ambiguous');
            expect(ambiguous.length).toBeGreaterThan(0);
            const delivery = memberDelivery(ambiguous[0] as (typeof roster)[number], false);
            expect(delivery.route).toBe('unavailable');
            expect('reason' in delivery && delivery.reason).toContain('ambiguous');
            const row = ambiguous[0]?.imported;
            expect(row === undefined ? '' : importedMemberUnavailableReason(row)).toContain('ambiguous');
        } finally {
            for (const dir of [cwd, home]) rmSync(dir, { recursive: true, force: true });
        }
    });

    test('an unavailable peer member lists as unavailable and refuses delivery naming the peer', async () => {
        const cwd = workspace();
        const home = `${cwd}-home`;
        const env = { HOME: home };
        seed(env, [peerRecord('P1', 'beta-peer', [alphaProject], [alphaMember], false)]);
        try {
            const service = fleet(cwd, env);
            const specs = await service.listAgentSpecs();
            const spec = specs.find((entry) => entry.id === 'alpha-coder');
            expect(spec?.config).toMatchObject({ origin: 'beta-peer', available: false });
            const roster = await service.listFleetMembers();
            const delivery = memberDelivery(roster[0] as (typeof roster)[number], false);
            expect(delivery).toEqual({ route: 'unavailable', reason: expect.stringContaining('beta-peer') });
        } finally {
            for (const dir of [cwd, home]) rmSync(dir, { recursive: true, force: true });
        }
    });
});
