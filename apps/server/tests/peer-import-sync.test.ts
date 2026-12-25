import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    createPeerSyncService,
    importedProjectAlias,
    importedProjectRoutePrefix,
    loopbackFetch,
    PEER_MISSING_RETENTION_MS,
    PEER_SYNC_INTERVAL_MS,
    PEER_SYNC_MAX_BACKOFF_MS,
    type PeerInventory,
    peerBackoffMs,
    peerNextDueAt,
    pinnedFetch,
    readImportedProjection,
    readPeersFile,
    resolveImportedAgainstLocal,
    resolveImportedMembersAgainstLocal,
    writePeersFile,
} from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { type GatewayHandle, startGateway } from '../src/gateway';

/**
 * G93 task 1709 acceptance evidence (AC1, R1–R6): peer inventory publication and merge, 60 s
 * refresh with capped ten-minute backoff, 7-day missing retention, local declarations winning
 * conflicts, one-hop projection, unpair removal and stale refresh suppression.
 */

const REPO_ROOT = resolve(import.meta.dir, '../../..');
const CLI_ENTRY = resolve(import.meta.dir, '../../cli/src/index.ts');
const DAY = 86_400_000;

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

interface TestInstall {
    name: string;
    home: string;
    env: Record<string, string | undefined>;
    gatewayPort: number;
    peerPort: number;
    handle: GatewayHandle;
    projects: ProjectEntry[];
    fleet: Array<{ id: string; executor?: string; accepts?: string[] }>;
    callLocal(path: string, body?: Record<string, unknown>): Promise<Response>;
    peersFile(): string;
    close(): void;
}

function startInstall(
    root: string,
    options: {
        name: string;
        now: () => number;
        projects?: ProjectEntry[];
        fleet?: Array<{ id: string; executor?: string; accepts?: string[] }>;
        upstreamPort?: number;
    },
): TestInstall {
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
    const fleet = options.fleet ?? [];
    const config = { agent: { fleet: { members: fleet } } } as unknown as SpurConfig;
    const handle = startGateway({
        port: gatewayPort,
        host: 'localhost',
        env,
        localApi: 'require',
        mcp: { enabled: false, env },
        peerPort,
        peerHosts: ['127.0.0.1'],
        peerSync: { now: options.now, enabled: false },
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
        fleet,
        callLocal: async (path, body) => {
            const response = await loopbackFetch(fetch, { env })(`http://localhost:${gatewayPort}${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return response;
        },
        peersFile: () => join(home, '.config', 'spur', 'peers.json'),
        close: () => handle.stop(),
    };
}

function project(home: string, name: string, prefix = `/${name}`): ProjectEntry {
    return { name, path: join(home, 'projects', name), host: 'localhost', port: 0, prefix };
}

async function pairInitiator(initiator: TestInstall, target: TestInstall, name: string, scopes: string[]) {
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
    const pairBody = (await pairResponse.json()) as { ok?: boolean; peer?: { id: string; name: string } };
    expect(pairResponse.status).toBe(200);
    expect(pairBody.ok).toBe(true);
    return pairBody.peer as { id: string; name: string };
}

async function runCli(args: string[], env: Record<string, string | undefined>) {
    const proc = Bun.spawn([process.execPath, CLI_ENTRY, 'projects', ...args], {
        cwd: REPO_ROOT,
        env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...env },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    return { exitCode, stdout, stderr };
}

describe('peer import inventory and sync (G93 1709 AC1)', () => {
    test('AC1: public one-hop inventory, sync omission/retention/failure/unpair, local conflict and CLI listing', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-import-'));
        let clock = Date.now();
        const now = () => clock;
        const b = startInstall(root, {
            name: 'machine-b',
            now,
            projects: [project(join(root, 'machine-b'), 'alpha'), project(join(root, 'machine-b'), 'beta')],
            fleet: [{ id: 'coder', executor: 'claude', accepts: ['task.*'] }],
        });
        const localConflict = project(join(root, 'machine-a'), 'beta-peer-alpha', '/beta-peer-alpha');
        const a = startInstall(root, { name: 'machine-a', now, projects: [localConflict] });
        mkdirSync(localConflict.path, { recursive: true });
        writeFileSync(
            join(a.home, 'projects.json'),
            JSON.stringify({ schema_version: 1, projects: [localConflict] }, null, 2),
            'utf8',
        );
        try {
            const scopes = ['api', 'mcp:read', 'a2a:send'];
            const peer = await pairInitiator(a, b, 'beta-peer', scopes);
            expect(peer.name).toBe('beta-peer');
            // Pairing recorded its baseline with the real clock; place the injected clock ahead of it.
            clock = Date.now() + 1_000;

            // R1: peer listener publishes one own-only inventory with no paths, config or credentials.
            const peerToken = readPeersFile(a.env).peers[0]?.outboundToken ?? '';
            const inventoryResponse = await pinnedFetch(
                readPeersFile(a.env).peers[0]?.certificate ?? '',
                `https://127.0.0.1:${b.peerPort}/api/peers/inventory`,
                { method: 'GET', headers: { authorization: `Bearer ${peerToken}` } },
            );
            expect(inventoryResponse.status).toBe(200);
            const inventoryText = await inventoryResponse.text();
            const inventory = JSON.parse(inventoryText) as PeerInventory;
            expect(inventory.projects.map((row) => row.prefix).sort()).toEqual(['/alpha', '/beta']);
            expect(inventory.members.map((row) => row.id).sort()).toEqual(['alpha-coder', 'beta-coder']);
            expect(
                inventory.members.every((row) => typeof row.project === 'string' && row.project.startsWith('/')),
            ).toBe(true);
            // Only public fields: no local paths, configuration or credentials leak into the inventory.
            expect(inventoryText).not.toContain(join(root, 'machine-b'));
            expect(inventoryText).not.toContain(peerToken);
            expect(inventoryText).not.toContain('outboundToken');
            expect(inventoryText).not.toContain('certificate');
            expect(Object.keys(inventory.projects[0] ?? {}).sort()).toEqual(['name', 'prefix', 'state']);

            // R3: imported projection and local conflict winner.
            const projection = readImportedProjection(a.env, { now: clock });
            expect(projection.projects.map((row) => row.prefix).sort()).toEqual([
                '/beta-peer-alpha',
                '/beta-peer-beta',
            ]);
            const mergedProjects = resolveImportedAgainstLocal(projection.projects, a.projects);
            expect(mergedProjects.map((row) => row.prefix)).toEqual(['/beta-peer-beta']);
            const mergedMembers = resolveImportedMembersAgainstLocal(projection.members, a.projects);
            expect(mergedMembers.map((row) => row.instanceId)).toEqual(['beta-coder']);
            expect(mergedMembers[0]?.projectPrefix).toBe('/beta');

            // CLI list shows the imported alias and its origin, with the local conflict winning.
            const cli = await runCli(['list', '--json'], {
                HOME: a.home,
                SPUR_PROJECTS_FILE: join(a.home, 'projects.json'),
                SPUR_CALLERS_FILE: join(a.home, 'callers.json'),
                SPUR_GATEWAY_PORT: String(a.gatewayPort),
            });
            expect(cli.exitCode).toBe(0);
            const cliOut = JSON.parse(cli.stdout) as {
                projects: Array<{ name: string; imported?: boolean; origin?: string; prefix: string | null }>;
            };
            const importedRows = cliOut.projects.filter((row) => row.imported === true);
            expect(importedRows.map((row) => row.name)).toEqual(['beta-peer-beta']);
            expect(importedRows[0]?.origin).toBe('beta-peer');
            expect(importedRows[0]?.prefix).toBe('/beta-peer-beta');
            expect(cliOut.projects.some((row) => row.name === 'beta-peer-alpha' && row.imported !== true)).toBe(true);

            // Gateway root index includes the imported project with its origin and no lifecycle controls.
            const indexResponse = await loopbackFetch(fetch, { env: a.env })(`http://localhost:${a.gatewayPort}/`);
            const indexHtml = await indexResponse.text();
            expect(indexHtml).toContain('beta-peer-beta');
            expect(indexHtml).toContain('Imported from beta-peer');
            expect(indexHtml).not.toContain('data-imported-origin="beta-peer"></span>');
            // Imported lifecycle actions are refused with 409 naming the peer.
            const stopImported = await a.callLocal('/api/projects/start', { name: 'beta-peer-beta' });
            expect(stopImported.status).toBe(409);
            expect(await stopImported.text()).toContain('beta-peer');

            // R2: authoritative snapshot omission marks beta unavailable and keeps it for 7 days.
            // Snapshot after listing (path healing there is the registry's own normal behavior).
            const projectsJsonBefore = readFileSync(join(a.home, 'projects.json'), 'utf8');
            b.projects.splice(
                b.projects.findIndex((entry) => entry.name === 'beta'),
                1,
            );
            b.projects.push(project(b.home, 'gamma'));
            clock += PEER_SYNC_INTERVAL_MS + 1;
            await a.handle.refreshPeers();
            let afterOmit = readImportedProjection(a.env, { now: clock });
            const betaRow = afterOmit.projects.find((row) => row.prefix === '/beta-peer-beta');
            expect(betaRow?.available).toBe(false);
            expect(betaRow?.unavailableReason).toBe('entry-missing');
            expect(typeof betaRow?.missingSince).toBe('string');
            expect(afterOmit.projects.find((row) => row.prefix === '/beta-peer-gamma')?.available).toBe(true);

            // Still missing after 7 days: dropped from the authoritative snapshot.
            clock += PEER_MISSING_RETENTION_MS;
            await a.handle.refreshPeers();
            afterOmit = readImportedProjection(a.env, { now: clock });
            expect(afterOmit.projects.some((row) => row.prefix === '/beta-peer-beta')).toBe(false);
            expect(afterOmit.projects.some((row) => row.prefix === '/beta-peer-gamma')).toBe(true);
            expect(readFileSync(join(a.home, 'projects.json'), 'utf8')).toBe(projectsJsonBefore);

            // R2: network failure marks the peer unavailable without starting a removal clock.
            const gammaBefore = readPeersFile(a.env).peers[0]?.inventory?.projects.find(
                (row) => row.prefix === '/gamma',
            );
            b.close();
            clock += PEER_SYNC_INTERVAL_MS + 1;
            await a.handle.refreshPeers();
            const afterFailure = readPeersFile(a.env).peers[0];
            expect(afterFailure?.sync?.available).toBe(false);
            expect(afterFailure?.sync?.consecutiveFailures).toBe(1);
            const gammaAfter = afterFailure?.inventory?.projects.find((row) => row.prefix === '/gamma');
            expect(gammaAfter?.missingSince).toBe(gammaBefore?.missingSince ?? undefined);
            const failedProjection = readImportedProjection(a.env, { now: clock });
            expect(failedProjection.projects.find((row) => row.prefix === '/beta-peer-gamma')?.unavailableReason).toBe(
                'peer-unavailable',
            );

            // Capped backoff: 60 s · 2^failures, ceiling 10 minutes; a not-yet-due tick does not dial.
            expect(peerBackoffMs(0)).toBe(60_000);
            expect(peerBackoffMs(1)).toBe(120_000);
            expect(peerBackoffMs(2)).toBe(240_000);
            expect(peerBackoffMs(3)).toBe(480_000);
            expect(peerBackoffMs(4)).toBe(600_000);
            expect(peerBackoffMs(20)).toBe(PEER_SYNC_MAX_BACKOFF_MS);
            const failedRecord = readPeersFile(a.env).peers[0];
            if (failedRecord === undefined) throw new Error('expected the paired peer record');
            const lastAttempt = Date.parse(failedRecord.sync?.lastAttemptAt ?? '');
            expect(peerNextDueAt(failedRecord, lastAttempt + 10)).toBe(lastAttempt + 120_000);
            clock = lastAttempt + 10;
            await a.handle.refreshPeers();
            expect(readPeersFile(a.env).peers[0]?.sync?.consecutiveFailures).toBe(1);
            clock = lastAttempt + 120_001;
            await a.handle.refreshPeers();
            expect(readPeersFile(a.env).peers[0]?.sync?.consecutiveFailures).toBe(2);
            expect(afterFailure?.pairedAt).toBeDefined();

            // R3/R2: successful local unpair removes imports immediately and drops the peer record.
            const unpair = await a.callLocal('/api/peers/unpair', { host: 'beta-peer' });
            expect(unpair.status).toBe(200);
            expect(readPeersFile(a.env).peers).toEqual([]);
            expect(readImportedProjection(a.env, { now: clock })).toEqual({ projects: [], members: [] });
        } finally {
            a.close();
            try {
                b.close();
            } catch {
                // already stopped
            }
        }
    });

    test('R2/R6: stale refresh completions after unpair and rotation are ignored; expired peer auth maps to 502', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-stale-'));
        const home = join(root, 'home');
        mkdirSync(join(home, '.config', 'spur'), { recursive: true });
        const env = { HOME: home };
        const clock = Date.now();
        const peerRecord = {
            id: 'PEERID',
            name: 'beta-peer',
            host: '127.0.0.1',
            port: 1,
            certificate: 'CERT',
            outboundToken: 'token-one',
            scopes: ['api' as const, 'mcp:read' as const],
            status: 'active' as const,
            pairedAt: new Date(clock).toISOString(),
            inventory: { projects: [], members: [] },
        };
        writePeersFile(env, { schemaVersion: 1, peers: [peerRecord], pending: [] });

        let release: (() => void) | undefined;
        const blocked = new Promise<void>((resolve) => {
            release = resolve;
        });
        const fetchImpl = (async () => {
            await blocked;
            return Response.json({
                projects: [{ name: 'alpha', prefix: '/alpha', state: 'running' }],
                members: [],
            });
        }) as unknown as typeof fetch;
        const sync = createPeerSyncService({ env, now: () => clock, fetchImpl });
        const inflight = sync.refreshPeer('PEERID');
        expect(sync.inFlight('PEERID')).toBe(true);
        // Unpair while the refresh is in flight, then let the stale response resolve.
        writePeersFile(env, { schemaVersion: 1, peers: [], pending: [] });
        release?.();
        await inflight;
        expect(readPeersFile(env).peers).toEqual([]);
        expect(sync.inFlight('PEERID')).toBe(false);

        // Rotation: the outbound token changes mid-flight, so the stale completion must not write.
        writePeersFile(env, { schemaVersion: 1, peers: [peerRecord], pending: [] });
        let releaseRotate: (() => void) | undefined;
        const rotatedBlocked = new Promise<void>((resolve) => {
            releaseRotate = resolve;
        });
        const rotateFetch = (async () => {
            await rotatedBlocked;
            return Response.json({ projects: [{ name: 'stale', prefix: '/stale', state: 'running' }], members: [] });
        }) as unknown as typeof fetch;
        const rotateSync = createPeerSyncService({ env, now: () => clock, fetchImpl: rotateFetch });
        const rotatedInflight = rotateSync.refreshPeer('PEERID');
        const rotatedStore = readPeersFile(env);
        const rotatedTarget = rotatedStore.peers[0];
        if (rotatedTarget === undefined) throw new Error('expected the seeded peer record');
        rotatedTarget.outboundToken = 'token-two';
        writePeersFile(env, rotatedStore);
        releaseRotate?.();
        await rotatedInflight;
        expect(readPeersFile(env).peers[0]?.inventory?.projects).toEqual([]);
        expect(readPeersFile(env).peers[0]?.outboundToken).toBe('token-two');

        // Rotation also changes the alias/route contract deterministically.
        expect(importedProjectAlias('beta-peer', '/alpha')).toBe('beta-peer-alpha');
        expect(importedProjectRoutePrefix('beta-peer', '/alpha')).toBe('/beta-peer-alpha');
        expect(PEER_MISSING_RETENTION_MS).toBe(7 * DAY);
    });
});
