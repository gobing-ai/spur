import { describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    createPeerService,
    type InviteView,
    loopbackFetch,
    type PeerInventory,
    type PeerService,
    type PeerUnpairResult,
    peerCallerGeneration,
    pinnedFetch,
    readPeerCertificate,
    readPeersFile,
    resolveCallerToken,
    writePeersFile,
} from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import { type GatewayHandle, startGateway } from '../src/gateway';
import { createPeerListenerManager, type PeerListenerManager } from '../src/peer-listener';

/**
 * G93 task 1708 acceptance evidence: SSH invite pairing, overlapping peer generation rotation
 * and local-first unpair. AC1 (R1-R4) and AC2 (R5).
 */

const REPO_ROOT = resolve(import.meta.dir, '../../..');
const CLI_ENTRY = resolve(import.meta.dir, '../../cli/src/index.ts');
const DAY_MS = 86_400_000;

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

interface CliResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

async function runProjectsCli(args: string[], env: Record<string, string | undefined>): Promise<CliResult> {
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

interface TestInstall {
    name: string;
    home: string;
    env: Record<string, string | undefined>;
    gatewayPort: number;
    peerPort: number;
    handle: GatewayHandle;
    callLocal(path: string, body?: Record<string, unknown>): Promise<Response>;
    peersFile(): string;
    callersFile(): string;
    close(): void;
}

function startTestInstall(root: string, name: string): TestInstall {
    const home = join(root, name);
    mkdirSync(home, { recursive: true });
    const gatewayPort = freePort();
    const peerPort = freePort();
    const env: Record<string, string | undefined> = {
        HOME: home,
        SPUR_PROJECTS_FILE: join(home, 'projects.json'),
        SPUR_CALLERS_FILE: join(home, 'callers.json'),
    };
    const config = { agent: { fleet: { members: [] } } } as unknown as SpurConfig;
    const handle = startGateway({
        port: gatewayPort,
        host: 'localhost',
        env,
        localApi: 'require',
        mcp: { enabled: false, env },
        peerPort,
        peerHosts: ['127.0.0.1'],
        deps: {
            port: gatewayPort,
            listProjects: async () => [],
            ensureUpstream: async () => 0,
            loadProjectConfig: async () => config,
        },
    });
    return {
        name,
        home,
        env,
        gatewayPort,
        peerPort,
        handle,
        callLocal: async (path, body) => {
            const response = await loopbackFetch(fetch, { env })(`http://localhost:${gatewayPort}${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return response;
        },
        peersFile: () => join(home, '.config', 'spur', 'peers.json'),
        callersFile: () => join(home, 'callers.json'),
        close: () => handle.stop(),
    };
}

function writeExecutable(dir: string, name: string, body: string): string {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name);
    writeFileSync(path, body, { mode: 0o755 });
    chmodSync(path, 0o755);
    return path;
}

function sshStubEnv(options: {
    stubDir: string;
    shimDir: string;
    logFile: string;
    peerHome: string;
    peerGatewayPort: number;
}): Record<string, string | undefined> {
    return {
        PATH: `${options.stubDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
        SPUR_TEST_SSH_LOG: options.logFile,
        SPUR_TEST_SHIM_DIR: options.shimDir,
        SPUR_TEST_BUN: process.execPath,
        SPUR_TEST_CLI: CLI_ENTRY,
        SPUR_TEST_PEER_HOME: options.peerHome,
        SPUR_TEST_PEER_GATEWAY_PORT: String(options.peerGatewayPort),
    };
}

const HAPPY_SSH_STUB = `#!/bin/sh
printf '%s\\n' "$*" >> "$SPUR_TEST_SSH_LOG"
if [ "$1" != "127.0.0.1" ]; then
  echo "ssh: Could not resolve hostname $1" >&2
  exit 255
fi
HOME="$SPUR_TEST_PEER_HOME" SPUR_GATEWAY_PORT="$SPUR_TEST_PEER_GATEWAY_PORT" PATH="$SPUR_TEST_SHIM_DIR:/usr/bin:/bin:/usr/sbin:/sbin" sh -c "$2"
`;

function createShim(dir: string): void {
    writeExecutable(dir, 'spur', '#!/bin/sh\nexec "$SPUR_TEST_BUN" "$SPUR_TEST_CLI" "$@"\n');
}

function readJson(path: string): Record<string, unknown> {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function readRegistry(path: string): { schemaVersion: number; callers: Array<Record<string, unknown>> } {
    return readJson(path) as unknown as { schemaVersion: number; callers: Array<Record<string, unknown>> };
}

function peerCallers(callersFile: string): Array<Record<string, unknown>> {
    return readRegistry(callersFile).callers.filter((entry) => String(entry.callerId).startsWith('peer:'));
}

describe('projects pair — SSH invite flow and recovery messages (1708 R1/R2/R3)', () => {
    test('R1/R3: --host without --code fetches the invite over SSH, pairs, and re-pair keeps one record with replaced tokens', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-ssh-'));
        const a = startTestInstall(root, 'machine-a');
        const b = startTestInstall(root, 'machine-b');
        const stubDir = join(root, 'bin');
        const shimDir = join(root, 'shim');
        const logFile = join(root, 'ssh.log');
        createShim(shimDir);
        writeExecutable(stubDir, 'ssh', HAPPY_SSH_STUB);
        const envA: Record<string, string | undefined> = {
            HOME: a.home,
            SPUR_GATEWAY_PORT: String(a.gatewayPort),
            ...sshStubEnv({
                stubDir,
                shimDir,
                logFile,
                peerHome: b.home,
                peerGatewayPort: b.gatewayPort,
            }),
        };
        try {
            const first = await runProjectsCli(
                ['pair', '--host', '127.0.0.1', '--port', String(b.peerPort), '--json'],
                envA,
            );
            expect(first.exitCode).toBe(0);
            expect(first.stderr).toBe('');
            const firstOut = JSON.parse(first.stdout) as {
                ok: true;
                consumed: boolean;
                stored: boolean;
                peer: { id: string; host: string; port: number; status: string };
            };
            expect(firstOut.ok).toBe(true);
            expect(firstOut.consumed).toBe(true);
            expect(firstOut.stored).toBe(true);
            expect(firstOut.peer.host).toBe('127.0.0.1');
            expect(firstOut.peer.port).toBe(b.peerPort);
            expect(firstOut.peer.status).toBe('active');
            const log = readFileSync(logFile, 'utf8').trim().split('\n');
            expect(log[0]).toBe('127.0.0.1 env PATH="$PATH:$HOME/.bun/bin" spur projects pair --invite --json');
            expect(first.stdout).not.toContain('--invite');
            // One record on each side after the SSH-driven pair.
            const aPeersFirst = readJson(a.peersFile()).peers as Array<Record<string, unknown>>;
            const bPeersFirst = readJson(b.peersFile()).peers as Array<Record<string, unknown>>;
            expect(aPeersFirst).toHaveLength(1);
            expect(bPeersFirst).toHaveLength(1);
            expect(peerCallers(b.callersFile())).toHaveLength(1);
            expect(peerCallers(a.callersFile())).toHaveLength(1);
            const oldAOutbound = String(aPeersFirst[0]?.outboundToken);
            const oldBOutbound = String(bPeersFirst[0]?.outboundToken);
            const peerId = firstOut.peer.id;

            // Re-pair the same host by SSH: both tokens are replaced and one pair survives.
            const second = await runProjectsCli(
                ['pair', '--host', '127.0.0.1', '--port', String(b.peerPort), '--json'],
                envA,
            );
            expect(second.exitCode).toBe(0);
            expect(JSON.parse(second.stdout).peer.id).toBe(peerId);
            const aPeersSecond = readJson(a.peersFile()).peers as Array<Record<string, unknown>>;
            const bPeersSecond = readJson(b.peersFile()).peers as Array<Record<string, unknown>>;
            expect(aPeersSecond).toHaveLength(1);
            expect(bPeersSecond).toHaveLength(1);
            expect(peerCallers(b.callersFile())).toHaveLength(1);
            expect(peerCallers(a.callersFile())).toHaveLength(1);
            const newAOutbound = String(aPeersSecond[0]?.outboundToken);
            const newBOutbound = String(bPeersSecond[0]?.outboundToken);
            expect(newAOutbound).not.toBe(oldAOutbound);
            expect(newBOutbound).not.toBe(oldBOutbound);

            // Old credentials no longer authorize; the replacement tokens do.
            const bCert = await readPeerCertificate('127.0.0.1', b.peerPort);
            const inventoryUrl = `https://127.0.0.1:${b.peerPort}/api/peers/inventory`;
            const oldToken = await pinnedFetch(bCert, inventoryUrl, {
                method: 'GET',
                headers: { authorization: `Bearer ${oldAOutbound}` },
            });
            expect(oldToken.status).toBe(401);
            const newToken = await pinnedFetch(bCert, inventoryUrl, {
                method: 'GET',
                headers: { authorization: `Bearer ${newAOutbound}` },
            });
            expect(newToken.status).toBe(200);
        } finally {
            a.close();
            b.close();
        }
    });

    test('R2: SSH failure, missing Spur, incompatible Spur and stopped gateway are distinct recoveries naming --code', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-ssh-fail-'));
        const a = startTestInstall(root, 'machine-a');
        const shimDir = join(root, 'shim');
        const logFile = join(root, 'ssh.log');
        createShim(shimDir);
        const baseEnv = { HOME: a.home, SPUR_GATEWAY_PORT: String(a.gatewayPort) };
        const runWithStub = async (
            stubBody: string,
            args: string[],
            extraEnv: Record<string, string | undefined> = {},
        ) => {
            const stubDir = mkdtempSync(join(root, 'bin-'));
            writeExecutable(stubDir, 'ssh', stubBody);
            const result = await runProjectsCli(args, {
                ...baseEnv,
                ...sshStubEnv({
                    stubDir,
                    shimDir,
                    logFile,
                    peerHome: join(root, 'peer-home'),
                    peerGatewayPort: freePort(),
                }),
                ...extraEnv,
            });
            expect(result.exitCode).toBe(1);
            return (JSON.parse(result.stdout) as { ok: boolean; error: string }).error;
        };
        try {
            const sshFailure = await runWithStub(
                '#!/bin/sh\necho "ssh: connect to host $1 port 22: Connection refused" >&2\nexit 255\n',
                ['pair', '--host', 'peer.example', '--json'],
            );
            const missingSpur = await runWithStub('#!/bin/sh\necho "sh: 1: spur: not found" >&2\nexit 127\n', [
                'pair',
                '--host',
                '127.0.0.1',
                '--json',
            ]);
            const incompatible = await runWithStub(
                '#!/bin/sh\necho "error: unknown option \'--invite\'" >&2\nexit 1\n',
                ['pair', '--host', '127.0.0.1', '--json'],
            );
            // Stopped peer gateway: the stub runs the real remote CLI against a closed gateway port.
            const stoppedDir = mkdtempSync(join(root, 'bin-stopped-'));
            writeExecutable(stoppedDir, 'ssh', HAPPY_SSH_STUB);
            const stoppedRun = await runProjectsCli(['pair', '--host', '127.0.0.1', '--json'], {
                ...baseEnv,
                ...sshStubEnv({
                    stubDir: stoppedDir,
                    shimDir,
                    logFile,
                    peerHome: join(root, 'peer-home'),
                    peerGatewayPort: freePort(),
                }),
            });
            expect(stoppedRun.exitCode).toBe(1);
            const stoppedGateway = (JSON.parse(stoppedRun.stdout) as { ok: boolean; error: string }).error;

            expect(sshFailure).toMatch(/^SSH to peer\.example failed/);
            expect(sshFailure).toContain('spur projects pair --host peer.example --code <code>');
            expect(missingSpur).toMatch(/^Spur is missing or not on PATH/);
            expect(missingSpur).toContain('--code <code>');
            expect(incompatible).toMatch(/does not support/);
            expect(incompatible).toContain('--code <code>');
            expect(stoppedGateway).toMatch(/^The Spur gateway is not running/);
            expect(stoppedGateway).toContain('spur self serve --gateway');
            expect(stoppedGateway).toContain('--code <code>');
            expect(new Set([sshFailure, missingSpur, incompatible, stoppedGateway]).size).toBe(4);

            // Option-shaped hosts are refused before any SSH spawn.
            const before = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
            const rejected = await runProjectsCli(['pair', '--host', '-oProxyCommand=evil', '--json'], baseEnv);
            expect(rejected.exitCode).toBe(1);
            expect(JSON.parse(rejected.stdout).error).toMatch(/invalid peer host/);
            const after = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
            expect(after).toBe(before);
        } finally {
            a.close();
        }
    });
});

interface PeerNode {
    name: string;
    home: string;
    env: Record<string, string | undefined>;
    port: number;
    service: PeerService;
    manager: PeerListenerManager | undefined;
    peersFile(): string;
    callersFile(): string;
    close(): void;
}

function defaultInventory(name: string): PeerInventory {
    return { projects: [{ name: `${name}-proj`, prefix: `/${name}-proj`, state: 'stopped' }], members: [] };
}

function buildPeerNode(options: {
    root: string;
    name: string;
    now: () => number;
    port?: number;
    inventory?: PeerInventory;
    manageListener?: boolean;
}): PeerNode {
    const home = join(options.root, options.name);
    mkdirSync(home, { recursive: true });
    const port = options.port ?? freePort();
    const env: Record<string, string | undefined> = {
        HOME: home,
        SPUR_CALLERS_FILE: join(home, 'callers.json'),
    };
    let manager: PeerListenerManager | undefined;
    const service = createPeerService({
        env,
        gatewayPort: port,
        peerPort: port,
        now: options.now,
        registryPath: join(home, 'callers.json'),
        machineName: () => options.name,
        inventory: async () => options.inventory ?? defaultInventory(options.name),
        ...(options.manageListener === false ? {} : { onListenerChange: () => manager?.sync() }),
    });
    if (options.manageListener !== false) {
        manager = createPeerListenerManager({ service, hosts: () => ['127.0.0.1'], intervalMs: 60000 });
    }
    return {
        name: options.name,
        home,
        env,
        port,
        service,
        manager,
        peersFile: () => join(home, '.config', 'spur', 'peers.json'),
        callersFile: () => join(home, 'callers.json'),
        close: () => manager?.stop(),
    };
}

function peerFetch(node: PeerNode, path: string, init: RequestInit): Promise<Response> {
    const cert = node.service.localCertificate().certPem;
    return pinnedFetch(cert, `https://127.0.0.1:${node.port}${path}`, init);
}

function peerOutboundToken(node: PeerNode, peerId: string): string {
    const store = readPeersFile(node.env);
    const record = store.peers.find((entry) => entry.id === peerId);
    return record?.outboundToken ?? '';
}

function peerId(node: PeerNode): string {
    return node.service.localCertificate().fingerprint;
}

describe('peer generation rotation (1708 R4)', () => {
    test('AC1: staged overlap, first-use retirement, original-expiry bound and re-pair clearing', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-rotate-'));
        const clock = { value: Date.parse('2026-12-24T00:00:00.000Z') };
        const a = buildPeerNode({ root, name: 'a', now: () => clock.value });
        const b = buildPeerNode({ root, name: 'b', now: () => clock.value });
        try {
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] }).code,
            });
            const bId = peerId(b);
            const aId = peerId(a);
            const oldAOutbound = peerOutboundToken(a, bId);
            const oldBOutbound = peerOutboundToken(b, aId);
            expect(oldAOutbound.length).toBeGreaterThan(0);
            expect(oldBOutbound.length).toBeGreaterThan(0);

            // Advance into the 30-day rotation window and rotate one direction first: A's
            // caller record for B stages a replacement for the token B uses to call A.
            const pairTime = clock.value;
            clock.value += 61 * DAY_MS;
            await a.service.refreshRotations();
            const newBOutbound = peerOutboundToken(b, aId);
            expect(newBOutbound).not.toBe(oldBOutbound);
            expect(peerOutboundToken(a, bId)).toBe(oldAOutbound);
            expect(peerCallerGeneration(bId, { registryPath: a.callersFile() })?.pending).toBeDefined();
            expect(peerCallerGeneration(aId, { registryPath: b.callersFile() })?.pending).toBeUndefined();
            // Delivered raw staging is cleared from the private peer store.
            expect(readPeersFile(a.env).peers[0]?.rotationPending).toBeUndefined();

            // Both old and new credentials work during the overlap; first authorized new-token
            // use retires the old generation immediately (B -> A).
            const aInventory = (token: string) =>
                peerFetch(a, '/api/peers/inventory', { method: 'GET', headers: { authorization: `Bearer ${token}` } });
            expect((await aInventory(oldBOutbound)).status).toBe(200);
            expect((await aInventory(newBOutbound)).status).toBe(200);
            expect((await aInventory(oldBOutbound)).status).toBe(401);
            expect((await aInventory(newBOutbound)).status).toBe(200);
            expect(peerCallerGeneration(bId, { registryPath: a.callersFile() })?.pending).toBeUndefined();

            // Rotate the other direction: B's caller record for A stages the replacement for the
            // token A uses to call B. It remains overlapping until the original expiry.
            await b.service.refreshRotations();
            const newAOutbound = peerOutboundToken(a, bId);
            expect(newAOutbound).not.toBe(oldAOutbound);
            expect(peerCallerGeneration(aId, { registryPath: b.callersFile() })?.pending).toBeDefined();
            expect(readPeersFile(b.env).peers[0]?.rotationPending).toBeUndefined();
            const bInventory = (token: string) =>
                peerFetch(b, '/api/peers/inventory', {
                    method: 'GET',
                    headers: { authorization: `Bearer ${token}` },
                });
            expect((await bInventory(oldAOutbound)).status).toBe(200);
            // Original expiry bounds the old token even while the replacement is unused.
            clock.value = pairTime + 90 * DAY_MS + 1;
            expect((await bInventory(oldAOutbound)).status).toBe(401);
            expect((await bInventory(newAOutbound)).status).toBe(200);
            expect((await bInventory(oldAOutbound)).status).toBe(401);
            expect(peerCallerGeneration(aId, { registryPath: b.callersFile() })?.pending).toBeUndefined();

            // Re-pair clears any staged generation and replaces both tokens; old ones stay dead.
            clock.value = pairTime + 91 * DAY_MS;
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] }).code,
            });
            expect(peerCallerGeneration(aId, { registryPath: b.callersFile() })?.pending).toBeUndefined();
            expect(peerCallerGeneration(bId, { registryPath: a.callersFile() })?.pending).toBeUndefined();
            const repAOutbound = peerOutboundToken(a, bId);
            const repBOutbound = peerOutboundToken(b, aId);
            expect(repAOutbound).not.toBe(newAOutbound);
            expect(repBOutbound).not.toBe(newBOutbound);
            expect(peerCallers(b.callersFile())).toHaveLength(1);
            expect(peerCallers(a.callersFile())).toHaveLength(1);
            const stale = await peerFetch(b, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${newAOutbound}` },
            });
            expect(stale.status).toBe(401);
            const fresh = await peerFetch(b, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${repAOutbound}` },
            });
            expect(fresh.status).toBe(200);
        } finally {
            a.close();
            b.close();
        }
    });

    test('AC1: interrupted staging recovers on a cold restart and repeated delivery is idempotent', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-rotate-recover-'));
        const clock = { value: Date.parse('2026-12-24T00:00:00.000Z') };
        const a = buildPeerNode({ root, name: 'a', now: () => clock.value });
        const b = buildPeerNode({ root, name: 'b', now: () => clock.value });
        try {
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] }).code,
            });
            const bId = peerId(b);
            const aId = peerId(a);
            const oldBOutbound = peerOutboundToken(b, aId);
            clock.value += 61 * DAY_MS;

            // Peer offline during staging: raw token and staged digest persist, delivery fails.
            b.close();
            await a.service.refreshRotations();
            const pendingRaw = readPeersFile(a.env).peers[0]?.rotationPending;
            expect(pendingRaw?.token).toBeDefined();
            expect(peerCallerGeneration(bId, { registryPath: a.callersFile() })?.pending).toBeDefined();

            // Simulate a crash between the private peer-store write and the registry staging write.
            const registry = readRegistry(a.callersFile());
            for (const entry of registry.callers) {
                if (entry.callerId === `peer:${bId}`) {
                    delete entry.pendingTokenHash;
                    delete entry.pendingExpiresAt;
                }
            }
            writeFileSync(a.callersFile(), `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600 });
            chmodSync(a.callersFile(), 0o600);
            expect(peerCallerGeneration(bId, { registryPath: a.callersFile() })?.pending).toBeUndefined();

            // Cold restart A and bring B back; recovery re-stages the digest and delivers the raw token.
            a.close();
            const a2 = buildPeerNode({ root, name: 'a', now: () => clock.value, port: a.port });
            a2.manager?.sync();
            const b2 = buildPeerNode({ root, name: 'b', now: () => clock.value, port: b.port });
            b2.manager?.sync();
            try {
                await a2.service.refreshRotations();
                expect(peerCallerGeneration(bId, { registryPath: a2.callersFile() })?.pending).toBeDefined();
                expect(readPeersFile(a2.env).peers[0]?.rotationPending).toBeUndefined();
                const newBOutbound = peerOutboundToken(b2, peerId(a2));
                expect(newBOutbound).toBe(String(pendingRaw?.token));
                // Repeated delivery is idempotent and old/new acceptance behaves the same.
                await a2.service.refreshRotations();
                expect(peerOutboundToken(b2, peerId(a2))).toBe(newBOutbound);
                const aInventory = (token: string) =>
                    peerFetch(a2, '/api/peers/inventory', {
                        method: 'GET',
                        headers: { authorization: `Bearer ${token}` },
                    });
                expect((await aInventory(oldBOutbound)).status).toBe(200);
                expect((await aInventory(newBOutbound)).status).toBe(200);
                expect((await aInventory(oldBOutbound)).status).toBe(401);
            } finally {
                a2.close();
                b2.close();
            }
        } finally {
            a.close();
            b.close();
        }
    });

    test('AC1: rotation ignores a revoked peer caller and never resurrects it', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-rotate-revoked-'));
        const clock = { value: Date.parse('2026-12-24T00:00:00.000Z') };
        const a = buildPeerNode({ root, name: 'a', now: () => clock.value });
        const b = buildPeerNode({ root, name: 'b', now: () => clock.value });
        try {
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] }).code,
            });
            const aId = peerId(a);
            // Revoke B's inbound caller record for A directly; rotation must skip it.
            const registryPath = b.callersFile();
            const old = readRegistry(registryPath);
            old.callers = old.callers.filter((entry) => entry.callerId !== `peer:${aId}`);
            writeFileSync(registryPath, `${JSON.stringify(old, null, 2)}\n`, { mode: 0o600 });
            chmodSync(registryPath, 0o600);
            clock.value += 61 * DAY_MS;
            await b.service.refreshRotations();
            expect(peerCallerGeneration(aId, { registryPath })).toBeNull();
            expect(readPeersFile(b.env).peers[0]?.rotationPending).toBeUndefined();
        } finally {
            a.close();
            b.close();
        }
    });
});

describe('projects unpair (1708 R5, AC2)', () => {
    test('AC2: offline unpair revokes local access first, removes the peer, prints the remote command and repeats safely', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-unpair-'));
        const a = buildPeerNode({ root, name: 'a', now: Date.now });
        const b = buildPeerNode({ root, name: 'b', now: Date.now });
        try {
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] }).code,
            });
            const aId = peerId(a);
            const bId = peerId(b);
            const aTokenForB = peerOutboundToken(a, bId); // issued by B, used B -> A? no: A -> B
            const bTokenForA = peerOutboundToken(b, aId); // issued by A, used B -> A
            b.close();
            const result = await a.service.unpair({ host: '127.0.0.1' });
            expect(result.ok).toBe(true);
            expect(result.status).toBe('unpaired');
            expect(result.localRevoked).toBe(true);
            expect(result.removed).toBe(true);
            expect(result.remoteNotified).toBe(false);
            expect(result.remoteCleanupCommand).toBe('spur projects unpair --host a');
            expect(JSON.stringify(result)).not.toContain(aTokenForB);
            expect(JSON.stringify(result)).not.toContain(bTokenForA);
            // Local state removed and the credential issued to the peer revoked.
            expect(readPeersFile(a.env).peers).toHaveLength(0);
            expect(readPeersFile(a.env).pending).toHaveLength(0);
            expect(peerCallers(a.callersFile())).toHaveLength(0);
            expect(resolveCallerToken(bTokenForA, { registryPath: a.callersFile(), allowPeer: true })).toBeNull();
            // Reopening the listener for a fresh invite proves the old credential is refused, not just unreachable.
            a.service.createInvite({ scopes: ['mcp:read'] });
            a.manager?.sync();
            const stale = await peerFetch(a, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${bTokenForA}` },
            });
            expect(stale.status).toBe(401);
            // Repeated unpair is safe and reports nothing left to do.
            const again = await a.service.unpair({ host: '127.0.0.1' });
            expect(again.ok).toBe(true);
            expect(again.status).toBe('not-paired');
            expect(again.localRevoked).toBe(false);
        } finally {
            a.close();
            b.close();
        }
    });

    test('R5: live unpair notifies the peer, which revokes and removes its side; ambiguous host fails', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-unpair-live-'));
        const clock = { value: Date.parse('2026-12-24T00:00:00.000Z') };
        const a = buildPeerNode({ root, name: 'a', now: () => clock.value });
        const b = buildPeerNode({ root, name: 'b', now: () => clock.value });
        const c = buildPeerNode({ root, name: 'c', now: () => clock.value });
        try {
            await a.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: b.service.createInvite({ scopes: ['mcp:read'] }).code,
            });
            await a.service.pair({
                host: '127.0.0.1',
                port: c.port,
                code: c.service.createInvite({ scopes: ['mcp:read'] }).code,
            });
            // Both peers share the same address string; unpair by address fails ambiguity.
            await expect(a.service.unpair({ host: '127.0.0.1' })).rejects.toThrow(/matches multiple paired peers/);
            const aId = peerId(a);
            const bId = peerId(b);
            const bTokenForA = peerOutboundToken(b, aId);
            const live = await a.service.unpair({ host: 'b' });
            expect(live.remoteNotified).toBe(true);
            expect(live.remoteCleanupCommand).toBeUndefined();
            expect(readPeersFile(a.env).peers.map((entry) => entry.id)).toEqual([peerId(c)]);
            expect(readPeersFile(b.env).peers).toHaveLength(0);
            expect(peerCallers(b.callersFile())).toHaveLength(0);
            expect(resolveCallerToken(bTokenForA, { registryPath: b.callersFile(), allowPeer: true })).toBeNull();
            expect(peerCallerGeneration(aId, { registryPath: b.callersFile() })).toBeNull();
            expect(peerId(b)).toBe(bId);
        } finally {
            a.close();
            b.close();
            c.close();
        }
    });

    test('AC2: CLI unpair over a live local gateway prints the remote cleanup step and revokes the old credential', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peer-unpair-cli-'));
        const a = startTestInstall(root, 'machine-a');
        const b = startTestInstall(root, 'machine-b');
        try {
            const inviteResponse = await b.callLocal('/api/peers/invite', { scopes: ['a2a:send', 'mcp:read'] });
            expect(inviteResponse.status).toBe(200);
            const invite = ((await inviteResponse.json()) as { invite: InviteView }).invite;
            const paired = await runProjectsCli(
                ['pair', '--host', '127.0.0.1', '--port', String(b.peerPort), '--code', invite.code, '--json'],
                { HOME: a.home, SPUR_GATEWAY_PORT: String(a.gatewayPort) },
            );
            expect(paired.exitCode).toBe(0);
            const bStore = readJson(b.peersFile()).peers as Array<{ outboundToken: string }>;
            const bToA = String(bStore[0]?.outboundToken);
            b.close();

            const unpairRun = await runProjectsCli(['unpair', '--host', '127.0.0.1', '--json'], {
                HOME: a.home,
                SPUR_GATEWAY_PORT: String(a.gatewayPort),
            });
            expect(unpairRun.exitCode).toBe(0);
            const result = JSON.parse(unpairRun.stdout) as PeerUnpairResult;
            expect(result.ok).toBe(true);
            expect(result.status).toBe('unpaired');
            expect(result.localRevoked).toBe(true);
            expect(result.removed).toBe(true);
            expect(result.remoteNotified).toBe(false);
            expect(result.remoteCleanupCommand).toMatch(/^spur projects unpair --host \S+$/);
            expect(readJson(a.peersFile()).peers).toEqual([]);
            expect(peerCallers(a.callersFile())).toEqual([]);
            // The old peer credential is refused on the next request once a listener exists again.
            const reopen = await a.callLocal('/api/peers/invite', {});
            expect(reopen.status).toBe(200);
            const cert = await readPeerCertificate('127.0.0.1', a.peerPort);
            const stale = await pinnedFetch(cert, `https://127.0.0.1:${a.peerPort}/api/peers/inventory`, {
                method: 'GET',
                headers: { authorization: `Bearer ${bToA}` },
            });
            expect(stale.status).toBe(401);

            const repeatRun = await runProjectsCli(['unpair', '--host', '127.0.0.1', '--json'], {
                HOME: a.home,
                SPUR_GATEWAY_PORT: String(a.gatewayPort),
            });
            expect(repeatRun.exitCode).toBe(0);
            expect((JSON.parse(repeatRun.stdout) as PeerUnpairResult).status).toBe('not-paired');

            // Missing --host is a usage error before the gateway.
            const missing = await runProjectsCli(['unpair', '--json'], {
                HOME: a.home,
                SPUR_GATEWAY_PORT: String(a.gatewayPort),
            });
            expect(missing.exitCode).toBe(1);
            expect(JSON.parse(missing.stdout).error).toMatch(/--host <h> is required/);
        } finally {
            a.close();
            b.close();
        }
    });
});

describe('peer rotation staging store (1708 R4)', () => {
    test('malformed rotationPending fails closed and a valid staging round-trips', () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-peer-rotation-store-'));
        const env = { HOME: home };
        const base = {
            schemaVersion: 1,
            pending: [],
            peers: [
                {
                    id: 'PEER1',
                    name: 'peer',
                    host: '127.0.0.1',
                    port: 3000,
                    certificate: '-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n',
                    outboundToken: 'token-value',
                    scopes: ['mcp:read'],
                    status: 'active',
                    pairedAt: '2026-12-24T00:00:00.000Z',
                },
            ],
        };
        const valid = {
            ...base,
            peers: [
                {
                    ...base.peers[0],
                    rotationPending: { token: 'raw', expiresAt: '2027-03-01T00:00:00.000Z' },
                },
            ],
        };
        writePeersFile(env, valid as never);
        expect(readPeersFile(env).peers[0]?.rotationPending?.token).toBe('raw');
        writePeersFile(env, {
            ...base,
            peers: [{ ...base.peers[0], rotationPending: { token: '', expiresAt: 'not-a-date' } }],
        } as never);
        expect(() => readPeersFile(env)).toThrow(/malformed rotationPending/);
    });
});
