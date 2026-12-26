import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    certificateFingerprint,
    createPeerService,
    createPeerSyncService,
    type GatewayEvent,
    InviteRefusalError,
    type InviteView,
    issueCaller,
    loopbackFetch,
    type PeerInventory,
    type PeerService,
    PeerUnreachableError,
    parseInviteCode,
    pinnedFetch,
    readPeerCertificate,
    readPeersFile,
} from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { type GatewayHandle, startGateway } from '../src/gateway';
import { createPeerListenerManager, type PeerListenerManager } from '../src/peer-listener';

/**
 * G93 task 1707 acceptance evidence: pairing by invite code over a pinned TLS peer listener.
 * AC1 (single success, expiry, attempt budget, replay, interruption, one-way), AC2 (pinned TLS,
 * certificate substitution, plain HTTP, peer route exposure) and AC3 (dry run changes nothing).
 */

const REPO_ROOT = resolve(import.meta.dir, '../../..');
const CLI_ENTRY = resolve(import.meta.dir, '../../cli/src/index.ts');
const INVITE_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}-[0-9A-HJKMNP-TV-Z]{16}$/;

/** A free loopback TCP port (bind port 0, read the assigned one, release it). */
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

/** Run the real CLI asynchronously so the in-process gateway can answer while it runs. */
async function runCli(args: string[], env: Record<string, string | undefined>): Promise<CliResult> {
    const proc = Bun.spawn([process.execPath, CLI_ENTRY, 'projects', 'pair', ...args], {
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
    events: GatewayEvent[];
    projects: ProjectEntry[];
    fleet: Array<{ id: string; executor?: string; accepts?: string[]; enabled?: boolean }>;
    callLocal(path: string, body?: Record<string, unknown>): Promise<Response>;
    peersFile(): string;
    callersFile(): string;
    close(): void;
}

function startTestInstall(root: string, options: Pick<TestInstall, 'name' | 'projects' | 'fleet'>): TestInstall {
    const home = join(root, options.name);
    mkdirSync(home, { recursive: true });
    const gatewayPort = freePort();
    const peerPort = freePort();
    const env: Record<string, string | undefined> = {
        HOME: home,
        SPUR_PROJECTS_FILE: join(home, 'projects.json'),
        SPUR_CALLERS_FILE: join(home, 'callers.json'),
    };
    const events: GatewayEvent[] = [];
    const config = {
        agent: { fleet: { members: options?.fleet ?? [] } },
    } as unknown as SpurConfig;
    const handle = startGateway({
        port: gatewayPort,
        host: 'localhost',
        env,
        localApi: 'require',
        // Presence (even disabled) bootstraps the machine-local token shared with the CLI.
        mcp: { enabled: false, env },
        peerPort,
        peerHosts: ['127.0.0.1'],
        deps: {
            port: gatewayPort,
            listProjects: async () => install.projects,
            ensureUpstream: async () => 0,
            loadProjectConfig: async () => config,
            onEvent: (event) => events.push(event),
        },
    });
    const install: TestInstall = {
        name: options.name,
        home,
        env,
        gatewayPort,
        peerPort,
        handle,
        events,
        projects: options.projects,
        fleet: options.fleet,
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
    return install;
}

function alphaProject(home: string, name = 'alpha'): ProjectEntry {
    return { name, path: join(home, 'projects', name), host: 'localhost', port: 0, prefix: `/${name}` };
}

function readJsonFile(path: string): Record<string, unknown> {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function collectStrings(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
    else if (value !== null && typeof value === 'object') {
        for (const item of Object.values(value)) collectStrings(item, out);
    }
    return out;
}

describe('projects pair — gateway, CLI and real TLS listener (G93 1707)', () => {
    test('AC1/AC2/AC3: invite, pinned pair, one-way/one-cycle, route exposure and private credentials', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-gateway-'));
        const a = startTestInstall(root, {
            name: 'machine-a',
            projects: [],
            fleet: [],
        });
        const b = startTestInstall(root, {
            name: 'machine-b',
            projects: [],
            fleet: [],
        });
        // Install B gets a project and a fleet member for the inventory and dry-run assertions.
        b.projects.push(alphaProject(b.home, 'alpha'));
        b.fleet.push({ id: 'coder', executor: 'claude', accepts: ['task.*'], enabled: true });
        try {
            // R5: the peer listener is closed while neither an invite nor a peer exists.
            await expect(readPeerCertificate('127.0.0.1', b.peerPort)).rejects.toBeInstanceOf(PeerUnreachableError);
            await expect(readPeerCertificate('127.0.0.1', a.peerPort)).rejects.toBeInstanceOf(PeerUnreachableError);

            // R1/R2: invite via CLI JSON.
            const inviteRun = await runCli(['--invite', '--scope', 'a2a:send', '--scope', 'mcp:read', '--json'], {
                HOME: b.home,
                SPUR_GATEWAY_PORT: String(b.gatewayPort),
            });
            expect(inviteRun.exitCode).toBe(0);
            const inviteOut = JSON.parse(inviteRun.stdout) as { ok: boolean; invite: InviteView };
            expect(inviteOut.ok).toBe(true);
            expect(inviteOut.invite.code).toMatch(INVITE_CODE_PATTERN);
            expect(inviteOut.invite.scopes).toEqual(['a2a:send', 'mcp:read']);
            const parsedCode = parseInviteCode(inviteOut.invite.code);
            expect(parsedCode).not.toBeNull();

            // R5: creating an invite opens the TLS peer listener.
            const bCert = await readPeerCertificate('127.0.0.1', b.peerPort);
            expect(certificateFingerprint(bCert)).toBe(parsedCode?.fingerprint ?? '');
            expect(existsSync(a.peersFile())).toBe(false);

            // R7/AC3: dry run lists scopes, projects and members, changes nothing on either side.
            const snapshot = () => ({
                aDir: collectStrings(
                    existsSync(join(a.home, '.config', 'spur')) ? readdirNames(join(a.home, '.config', 'spur')) : [],
                ),
                aPeers: existsSync(a.peersFile()) ? readFileSync(a.peersFile(), 'utf8') : null,
                aCallers: existsSync(a.callersFile()) ? readFileSync(a.callersFile(), 'utf8') : null,
                bPeers: existsSync(b.peersFile()) ? readFileSync(b.peersFile(), 'utf8') : null,
                bCallers: existsSync(b.callersFile()) ? readFileSync(b.callersFile(), 'utf8') : null,
                bCert: readFileSync(join(b.home, '.config', 'spur', 'peer-cert.pem'), 'utf8'),
            });
            const beforeDry = snapshot();
            const dryRun = await runCli(
                [
                    '--host',
                    '127.0.0.1',
                    '--port',
                    String(b.peerPort),
                    '--code',
                    inviteOut.invite.code,
                    '--dry-run',
                    '--json',
                ],
                { HOME: a.home, SPUR_GATEWAY_PORT: String(a.gatewayPort) },
            );
            expect(dryRun.exitCode).toBe(0);
            const dryOut = JSON.parse(dryRun.stdout) as {
                ok: boolean;
                dryRun: boolean;
                consumed: boolean;
                stored: boolean;
                peer: { status: string; scopes: string[]; inventory: PeerInventory; id: string };
            };
            expect(dryOut.ok).toBe(true);
            expect(dryOut.dryRun).toBe(true);
            expect(dryOut.consumed).toBe(false);
            expect(dryOut.stored).toBe(false);
            expect(dryOut.peer.status).toBe('planned');
            expect(dryOut.peer.scopes).toEqual(['a2a:send', 'mcp:read']);
            expect(dryOut.peer.inventory.projects).toEqual([{ name: 'alpha', prefix: '/alpha', state: 'stopped' }]);
            expect(dryOut.peer.inventory.members).toEqual([
                { id: 'alpha-coder', agent: 'claude', capabilities: ['task.*'], state: 'declared', project: '/alpha' },
            ]);
            expect(dryRun.stdout).not.toContain(parsedCode?.secret ?? 'unreachable');
            expect(dryRun.stderr).toBe('');
            const afterDry = snapshot();
            expect(afterDry).toEqual(beforeDry);

            // AC1/R2/R3/R8: pair completes; both sides issue scoped tokens and reach each other.
            const pairRun = await runCli(
                [
                    '--host',
                    '127.0.0.1',
                    '--port',
                    String(b.peerPort),
                    '--code',
                    inviteOut.invite.code,
                    '--name',
                    'beta-peer',
                    '--json',
                ],
                { HOME: a.home, SPUR_GATEWAY_PORT: String(a.gatewayPort) },
            );
            expect(pairRun.exitCode).toBe(0);
            const pairOut = JSON.parse(pairRun.stdout) as {
                ok: boolean;
                dryRun: boolean;
                consumed: boolean;
                stored: boolean;
                reverseReachable: boolean;
                peer: { id: string; name: string; status: string; scopes: string[]; inventory: PeerInventory };
            };
            expect(pairOut.ok).toBe(true);
            expect(pairOut.dryRun).toBe(false);
            expect(pairOut.consumed).toBe(true);
            expect(pairOut.stored).toBe(true);
            expect(pairOut.reverseReachable).toBe(true);
            expect(pairOut.peer.id).toBe(parsedCode?.fingerprint ?? '');
            expect(pairOut.peer.name).toBe('beta-peer');
            expect(pairOut.peer.status).toBe('active');
            expect(pairOut.peer.scopes).toEqual(['a2a:send', 'mcp:read']);
            expect(pairOut.peer.inventory.projects.map((project) => project.name)).toEqual(['alpha']);

            // R6: credentials are 0600 private files and never appear in CLI output or gateway events.
            expect(statSync(a.peersFile()).mode & 0o777).toBe(0o600);
            expect(statSync(b.peersFile()).mode & 0o777).toBe(0o600);
            expect(statSync(join(b.home, '.config', 'spur', 'peer-key.pem')).mode & 0o777).toBe(0o600);
            const aStore = readJsonFile(a.peersFile());
            const bStore = readJsonFile(b.peersFile());
            const aPeerToken = (aStore.peers as Array<{ outboundToken: string }>)[0]?.outboundToken ?? '';
            const bPeerToken = (bStore.peers as Array<{ outboundToken: string }>)[0]?.outboundToken ?? '';
            expect(aPeerToken.length).toBeGreaterThanOrEqual(64);
            expect(bPeerToken.length).toBeGreaterThanOrEqual(64);
            const bCallers = readFileSync(b.callersFile(), 'utf8');
            const aCallers = readFileSync(a.callersFile(), 'utf8');
            expect(bCallers).toContain('peer:');
            expect(aCallers).toContain('peer:');
            for (const leaked of [aPeerToken, bPeerToken]) {
                expect(JSON.stringify({ inviteRun, dryRun, pairRun })).not.toContain(leaked);
                expect(JSON.stringify(b.events)).not.toContain(leaked);
                expect(JSON.stringify(a.events)).not.toContain(leaked);
                expect(bCallers).not.toContain(leaked);
                expect(aCallers).not.toContain(leaked);
            }

            // R5/AC2: peer listener route exposure — exchange is public, peer routes need peer credentials.
            const exchangeUrl = `https://127.0.0.1:${b.peerPort}/api/peers/exchange`;
            const unauth = await pinnedFetch(bCert, exchangeUrl, { method: 'POST', body: '{' });
            expect(unauth.status).toBe(400);
            // Replay of the used invite is refused identically to a wrong secret.
            const replayRefusal = await pinnedFetch(bCert, exchangeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    phase: 'exchange',
                    dryRun: true,
                    secret: parsedCode?.secret ?? '',
                    scopes: ['mcp:read'],
                }),
            });
            const wrongRefusal = await pinnedFetch(bCert, exchangeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    phase: 'exchange',
                    dryRun: true,
                    secret: 'ZZZZZZZZZZZZZZZZ',
                    scopes: ['mcp:read'],
                }),
            });
            expect(replayRefusal.status).toBe(401);
            expect(wrongRefusal.status).toBe(401);
            expect(await replayRefusal.text()).toBe(await wrongRefusal.text());
            expect(replayRefusal.headers.get('www-authenticate')).toBe(wrongRefusal.headers.get('www-authenticate'));

            // Plain HTTP never reaches the peer handler (TLS required); other routes are 404.
            await expect(fetch(`http://127.0.0.1:${b.peerPort}/api/peers/inventory`)).rejects.toThrow();
            // A calls B with the token B issued to A (A's outbound token).
            const aToken = (aStore.peers as Array<{ outboundToken: string }>)[0]?.outboundToken ?? '';
            const inventoryUrl = `https://127.0.0.1:${b.peerPort}/api/peers/inventory`;
            const noAuthInventory = await pinnedFetch(bCert, inventoryUrl, { method: 'GET' });
            expect(noAuthInventory.status).toBe(401);
            const operatorLocal = await pinnedFetch(bCert, inventoryUrl, {
                method: 'GET',
                headers: {
                    authorization: `Bearer ${readFileSync(join(b.home, '.config', 'spur', 'local-token'), 'utf8').trim()}`,
                },
            });
            expect(operatorLocal.status).toBe(401);
            const publicCaller = issueCaller({
                callerId: 'public-reader',
                scopes: ['mcp:read'],
                registryPath: b.callersFile(),
            });
            const nonPeerCaller = await pinnedFetch(bCert, inventoryUrl, {
                method: 'GET',
                headers: { authorization: `Bearer ${publicCaller.token}` },
            });
            expect(nonPeerCaller.status).toBe(401);
            const peerInventory = await pinnedFetch(bCert, inventoryUrl, {
                method: 'GET',
                headers: { authorization: `Bearer ${aToken}` },
            });
            expect(peerInventory.status).toBe(200);
            expect(((await peerInventory.json()) as PeerInventory).projects[0]?.name).toBe('alpha');
            for (const path of ['/', '/api/health', '/favicon.svg', '/mcp']) {
                const response = await pinnedFetch(bCert, `https://127.0.0.1:${b.peerPort}${path}`, { method: 'GET' });
                expect(response.status).toBe(404);
            }
            const sessionOnPeer = await pinnedFetch(bCert, `https://127.0.0.1:${b.peerPort}/api/session`, {
                method: 'POST',
                body: '{}',
            });
            expect(sessionOnPeer.status).toBe(404);

            // R6: a peer token is admitted on the peer listener only, never on the plain gateway.
            const peerOnPlain = await fetch(`http://localhost:${b.gatewayPort}/api/peers/invite`, {
                method: 'POST',
                headers: { authorization: `Bearer ${aToken}`, 'content-type': 'application/json' },
                body: '{}',
            });
            expect(peerOnPlain.status).toBe(401);
            const healthWithPeer = await fetch(`http://localhost:${b.gatewayPort}/api/health`, {
                headers: { authorization: `Bearer ${aToken}` },
            });
            expect(((await healthWithPeer.json()) as Record<string, unknown>).projects).toBeUndefined();

            // R4: certificate substitution is refused before any request is sent.
            const other = startTestInstall(mkdtempSync(join(tmpdir(), 'spur-peers-other-')), {
                name: 'other',
                projects: [],
                fleet: [],
            });
            try {
                const otherInvite = await other.callLocal('/api/peers/invite', { scopes: ['mcp:read'] });
                expect(otherInvite.status).toBe(200);
                const otherCert = await readPeerCertificate('127.0.0.1', other.peerPort);
                expect(certificateFingerprint(otherCert)).not.toBe(certificateFingerprint(bCert));
                // Pinning B's certificate against other's listener refuses without handler execution.
                await expect(
                    pinnedFetch(bCert, `https://127.0.0.1:${other.peerPort}/api/peers/exchange`, {
                        method: 'POST',
                        body: '{}',
                    }),
                ).rejects.toThrow();
            } finally {
                other.close();
            }
        } finally {
            a.close();
            b.close();
        }
    });

    test('R2/R6: CLI rejects invalid modes, positionals, port and scope before the network; missing gateway names the start command', async () => {
        const env: Record<string, string | undefined> = {
            HOME: mkdtempSync(join(tmpdir(), 'spur-peers-cli-')),
            SPUR_GATEWAY_PORT: String(freePort()),
        };
        const cases: Array<{ args: string[]; pattern: RegExp }> = [
            { args: [], pattern: /specify --invite/ },
            { args: ['--invite', '--host', 'peer.local'], pattern: /--invite cannot be combined with --host/ },
            { args: ['--invite', '--dry-run'], pattern: /--invite accepts only --scope and --json/ },
            { args: ['--host', 'peer.local', '--code', ''], pattern: /--code must not be empty/ },
            { args: ['--host', '-oProxyCommand=bad', '--code', 'x'], pattern: /invalid peer host/ },
            { args: ['--host', 'peer.local', '--code', 'x', '--port', '0'], pattern: /Invalid --port/ },
            { args: ['--host', 'peer.local', '--code', 'x', '--scope', 'nonsense'], pattern: /unknown peer scope/ },
        ];
        for (const item of cases) {
            const result = await runCli([...item.args, '--json'], env);
            expect(result.exitCode).toBe(1);
            const parsed = JSON.parse(result.stdout) as { ok: boolean; error: string };
            expect(parsed.ok).toBe(false);
            expect(parsed.error).toMatch(item.pattern);
        }
        // Positional input is rejected by the command parser.
        const positional = await runCli(['extra-positional', '--host', 'peer.local', '--code', 'x'], env);
        expect(positional.exitCode).not.toBe(0);
        // No gateway on the configured port names the start command.
        const inviteDown = await runCli(['--invite', '--json'], env);
        expect(inviteDown.exitCode).toBe(1);
        const inviteDownJson = JSON.parse(inviteDown.stdout) as { ok: boolean; error: string };
        expect(inviteDownJson.error).toContain('Local gateway is not running');
        expect(inviteDownJson.error).toContain('spur self serve --gateway');
    });

    test('R2: --port defaults to the configured gateway schema default (3000)', async () => {
        // A minimal HTTP listener stands in for the local gateway and records the pair request.
        const captured: { body: Record<string, unknown> | null } = { body: null };
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: async (req) => {
                if (req.method !== 'POST') return Response.json({ ok: true, gateway: true });
                const body = (await req.json()) as Record<string, unknown>;
                captured.body = body;
                return Response.json({
                    ok: true,
                    dryRun: true,
                    consumed: false,
                    stored: false,
                    peer: {
                        id: 'PLANNED',
                        name: 'peer.local',
                        host: 'peer.local',
                        port: body.port,
                        scopes: ['a2a:send', 'mcp:read'],
                        status: 'planned',
                        inventory: { projects: [], members: [] },
                    },
                });
            },
        });
        try {
            const home = mkdtempSync(join(tmpdir(), 'spur-peers-port-'));
            const result = await runCli(['--host', 'peer.local', '--code', 'ABCDEF', '--json'], {
                HOME: home,
                SPUR_GATEWAY_PORT: String(server.port),
            });
            expect(result.exitCode).toBe(0);
            expect(captured.body?.port).toBe(server.port);
            expect(captured.body?.host).toBe('peer.local');
        } finally {
            server.stop(true);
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

/** A pairing service with a real TLS listener on 127.0.0.1 and an injectable clock. */
function startPeerNode(
    root: string,
    name: string,
    options: { now: () => number; inventory?: PeerInventory; manageListener?: boolean },
): PeerNode {
    const home = join(root, name);
    mkdirSync(home, { recursive: true });
    const port = freePort();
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
        machineName: () => name,
        inventory: async () =>
            options.inventory ?? {
                projects: [{ name: `${name}-proj`, prefix: `/${name}-proj`, state: 'stopped' }],
                members: [],
            },
        ...(options.manageListener === false ? {} : { onListenerChange: () => manager?.sync() }),
    });
    if (options.manageListener !== false) {
        manager = createPeerListenerManager({ service, hosts: () => ['127.0.0.1'], intervalMs: 60000 });
    }
    return {
        name,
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

/** Pinned request to one peer node's listener using its own certificate as pin. */
function peerFetch(node: PeerNode, path: string, init: RequestInit): Promise<Response> {
    const cert = node.service.localCertificate().certPem;
    return pinnedFetch(cert, `https://127.0.0.1:${node.port}${path}`, init);
}

function postJson(body: Record<string, unknown>): RequestInit {
    return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function freshClock(): { value: number } {
    return { value: Date.parse('2026-12-24T00:00:00.000Z') };
}

describe('projects pair — service lifecycle with deterministic clock', () => {
    test('AC1: invite expiry, five-attempt refusal budget, failed dry runs and pending expiry keep access closed', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-service-'));
        const clock = freshClock();
        const b = startPeerNode(root, 'b', { now: () => clock.value });
        try {
            const invite = b.service.createInvite({ scopes: ['mcp:read'] });
            const secret = parseInviteCode(invite.code)?.secret ?? '';
            // Valid dry run returns the plan but writes no peer store and consumes nothing.
            const dry = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({ phase: 'exchange', dryRun: true, secret, scopes: ['mcp:read'] }),
            );
            expect(dry.status).toBe(200);
            const dryBody = (await dry.json()) as { phase: string; scopes: string[]; inventory: PeerInventory };
            expect(dryBody.phase).toBe('dry');
            expect(dryBody.scopes).toEqual(['mcp:read']);
            expect(dryBody.inventory.projects[0]?.name).toBe('b-proj');
            expect(existsSync(b.peersFile())).toBe(false);

            const attempt = async (candidate: string) => {
                const response = await peerFetch(
                    b,
                    '/api/peers/exchange',
                    postJson({ phase: 'exchange', dryRun: true, secret: candidate, scopes: ['mcp:read'] }),
                );
                return {
                    status: response.status,
                    body: await response.text(),
                    challenge: response.headers.get('www-authenticate'),
                };
            };
            const wrong = '2222222222222222';
            const refusals = [];
            for (let i = 0; i < 4; i++) refusals.push(await attempt(wrong));
            // Four failures leave the invite valid; the fifth exhausts the budget.
            expect((await attempt(secret)).status).toBe(200);
            refusals.push(await attempt(wrong));
            const exhausted = await attempt(secret);
            for (const refusal of [...refusals, exhausted]) {
                expect(refusal.status).toBe(401);
                expect(refusal.body).toBe(refusals[0]?.body ?? 'missing');
                expect(refusal.challenge).toBe(refusals[0]?.challenge ?? 'missing');
            }

            // Expiry: the invite answers until its ten-minute lifetime passes, then refuses identically.
            const invite2 = b.service.createInvite({ scopes: ['mcp:read'] });
            const secret2 = parseInviteCode(invite2.code)?.secret ?? '';
            expect((await attempt(secret2)).status).toBe(200);
            clock.value += 10 * 60_000 + 1;
            const expired = await attempt(secret2);
            expect(expired.status).toBe(401);
            expect(expired.body).toBe(refusals[0]?.body ?? 'missing');
            // No invite, pending or peer remains: the reaping sync closes the TLS listener (R5).
            b.manager?.sync();
            await expect(readPeerCertificate('127.0.0.1', b.port)).rejects.toBeInstanceOf(PeerUnreachableError);

            // Pending exchange expiry: the staged token never authorizes and the exchange expires.
            const b2 = startPeerNode(root, 'b2', { now: () => clock.value });
            const a3 = startPeerNode(root, 'a3', { now: () => clock.value, manageListener: false });
            try {
                const invite3 = b2.service.createInvite({ scopes: ['mcp:read'] });
                const a3Cert = a3.service.localCertificate();
                const accepted = (await (
                    await peerFetch(
                        b2,
                        '/api/peers/exchange',
                        postJson({
                            phase: 'exchange',
                            secret: parseInviteCode(invite3.code)?.secret,
                            certificate: a3Cert.certPem,
                            port: a3.port,
                            name: 'a3',
                            scopes: ['mcp:read'],
                            token: '55'.repeat(16),
                        }),
                    )
                ).json()) as { pendingId: string; token: string };
                const stagedCall = await peerFetch(b2, '/api/peers/inventory', {
                    method: 'GET',
                    headers: { authorization: `Bearer ${accepted.token}` },
                });
                expect(stagedCall.status).toBe(401);
                clock.value += 10 * 60_000 + 1;
                const lateConfirm = await peerFetch(
                    b2,
                    '/api/peers/exchange',
                    postJson({ phase: 'confirm', pendingId: accepted.pendingId }),
                );
                expect(lateConfirm.status).toBe(409);
                b2.manager?.sync();
                const b2Store = readJsonFile(b2.peersFile());
                expect(b2Store.pending).toHaveLength(0);
                expect(b2Store.peers).toHaveLength(0);
                await expect(readPeerCertificate('127.0.0.1', b2.port)).rejects.toBeInstanceOf(PeerUnreachableError);
            } finally {
                b2.close();
                a3.close();
            }
        } finally {
            b.close();
        }
    });

    test('AC1/R3/R5: scope caps, peer-route scope checks, simultaneous exchange and replay refusal', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-scope-'));
        const clock = freshClock();
        const b = startPeerNode(root, 'b', { now: () => clock.value });
        const a1 = startPeerNode(root, 'a1', { now: () => clock.value });
        const a2 = startPeerNode(root, 'a2', { now: () => clock.value });
        const c = startPeerNode(root, 'c', { now: () => clock.value });
        const d = startPeerNode(root, 'd', { now: () => clock.value });
        try {
            // Requested scopes beyond the invite are capped in both directions (R3).
            const narrowed = b.service.createInvite({ scopes: ['mcp:read'] });
            const capped = await a1.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: narrowed.code,
                scopes: ['a2a:send', 'mcp:read', 'api'],
            });
            expect(capped.peer.scopes).toEqual(['mcp:read']);
            expect(capped.peer.status).toBe('active');
            const bCallers = readJsonFile(b.callersFile()).callers as Array<{ callerId: string; scopes: string[] }>;
            const a1Id = a1.service.localCertificate().fingerprint;
            expect(bCallers.find((entry) => entry.callerId === `peer:${a1Id}`)?.scopes).toEqual(['mcp:read']);
            const aCallers = readJsonFile(a1.callersFile()).callers as Array<{ callerId: string; scopes: string[] }>;
            const bId = b.service.localCertificate().fingerprint;
            expect(aCallers.find((entry) => entry.callerId === `peer:${bId}`)?.scopes).toEqual(['mcp:read']);

            // An api-only invite grants api but still refuses the mcp:read inventory route.
            const apiOnly = b.service.createInvite({ scopes: ['api'] });
            const apiPair = await a2.service.pair({
                host: '127.0.0.1',
                port: b.port,
                code: apiOnly.code,
                scopes: ['api'],
            });
            expect(apiPair.peer.scopes).toEqual(['api']);
            const a2Token = (readJsonFile(a2.peersFile()).peers as Array<{ outboundToken: string }>)[0]?.outboundToken;
            const inventoryDenied = await peerFetch(b, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${a2Token}` },
            });
            expect(inventoryDenied.status).toBe(403);
            const verifyOk = await peerFetch(b, '/api/peers/verify', {
                method: 'POST',
                headers: { authorization: `Bearer ${a2Token}` },
            });
            expect(verifyOk.status).toBe(200);
            expect(((await verifyOk.json()) as { reverseReachable: boolean }).reverseReachable).toBe(true);

            // Simultaneous exchange with one code: exactly one peer wins, the other refusal is identical.
            const raced = b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] });
            const results = await Promise.allSettled([
                c.service.pair({ host: '127.0.0.1', port: b.port, code: raced.code }),
                d.service.pair({ host: '127.0.0.1', port: b.port, code: raced.code }),
            ]);
            const fulfilled = results.filter((result) => result.status === 'fulfilled');
            const rejected = results.filter((result) => result.status === 'rejected');
            expect(fulfilled).toHaveLength(1);
            expect(rejected).toHaveLength(1);
            expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(InviteRefusalError);
            const refusedNode = results[0]?.status === 'rejected' ? c : d;
            expect(existsSync(refusedNode.peersFile())).toBe(false);
            expect(existsSync(refusedNode.callersFile())).toBe(false);
            // Replay after commit is refused identically to every other invite refusal.
            const replay = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({
                    phase: 'exchange',
                    secret: parseInviteCode(raced.code)?.secret,
                    certificate: c.service.localCertificate().certPem,
                    port: c.port,
                    name: 'c',
                    scopes: ['mcp:read'],
                    token: '77'.repeat(16),
                }),
            );
            expect(replay.status).toBe(401);
            const replayBody = await replay.text();
            const otherRefusal = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({
                    phase: 'exchange',
                    dryRun: true,
                    secret: '3333333333333333',
                    scopes: ['mcp:read'],
                }),
            );
            expect(await otherRefusal.text()).toBe(replayBody);
        } finally {
            b.close();
            a1.close();
            a2.close();
            c.close();
            d.close();
        }
    });

    test('AC1/R8: interrupted commit stays closed, reconciles on retry/idempotent confirm, one-way is distinct from pending', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-commit-'));
        const clock = freshClock();
        const b = startPeerNode(root, 'b', { now: () => clock.value });
        const a = startPeerNode(root, 'a', { now: () => clock.value, manageListener: false });
        try {
            const invite = b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] });
            const secret = parseInviteCode(invite.code)?.secret;
            const aCert = a.service.localCertificate();
            const token1 = '11'.repeat(16);
            const first = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({
                    phase: 'exchange',
                    secret,
                    certificate: aCert.certPem,
                    port: a.port,
                    name: 'a',
                    scopes: ['mcp:read'],
                    token: token1,
                }),
            );
            expect(first.status).toBe(200);
            const accepted = (await first.json()) as { pendingId: string; token: string };
            // Pending credential is staged privately and cannot reach peer routes yet.
            const closedInventory = await peerFetch(b, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${accepted.token}` },
            });
            expect(closedInventory.status).toBe(401);
            const stagedStore = readJsonFile(b.peersFile());
            expect((stagedStore.peers as unknown[]).length).toBe(0);
            expect((stagedStore.pending as Array<{ state: string }>)[0]?.state).toBe('pending');
            expect(existsSync(a.peersFile())).toBe(false);

            // Retry of the uncommitted exchange reconciles the same pending id and issued token.
            const token2 = '22'.repeat(16);
            const retried = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({
                    phase: 'exchange',
                    secret,
                    certificate: aCert.certPem,
                    port: a.port,
                    name: 'a',
                    scopes: ['mcp:read'],
                    token: token2,
                }),
            );
            expect(retried.status).toBe(200);
            const retriedBody = (await retried.json()) as { pendingId: string; token: string };
            expect(retriedBody.pendingId).toBe(accepted.pendingId);
            expect(retriedBody.token).toBe(accepted.token);
            const retriedStore = readJsonFile(b.peersFile());
            expect((retriedStore.pending as unknown[]).length).toBe(1);
            expect((retriedStore.pending as Array<{ outboundToken: string }>)[0]?.outboundToken).toBe(token2);

            // Confirm commits B; repeating confirm is idempotent and a second exchange cannot authorize.
            const confirm = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({ phase: 'confirm', pendingId: accepted.pendingId }),
            );
            expect(confirm.status).toBe(200);
            const committed = (await confirm.json()) as { phase: string; token: string };
            expect(committed.phase).toBe('committed');
            expect(committed.token).toBe(accepted.token);
            const confirmAgain = await peerFetch(
                b,
                '/api/peers/exchange',
                postJson({ phase: 'confirm', pendingId: accepted.pendingId }),
            );
            expect(confirmAgain.status).toBe(200);
            expect(await confirmAgain.text()).toBe(JSON.stringify(committed));
            const bCallers = readJsonFile(b.callersFile()).callers as Array<{ callerId: string }>;
            expect(bCallers.filter((entry) => entry.callerId.startsWith('peer:'))).toHaveLength(1);
            const nowOpen = await peerFetch(b, '/api/peers/inventory', {
                method: 'GET',
                headers: { authorization: `Bearer ${accepted.token}` },
            });
            expect(nowOpen.status).toBe(200);

            // Reverse reachability B -> A fails because A has no listener: reported reachable false.
            const verify = await peerFetch(b, '/api/peers/verify', {
                method: 'POST',
                headers: { authorization: `Bearer ${accepted.token}` },
            });
            expect(verify.status).toBe(200);
            expect(((await verify.json()) as { reverseReachable: boolean }).reverseReachable).toBe(false);

            // A full pair with no A listener completes as one-way, distinct from an uncommitted pair:
            // both sides hold active tokens even though A cannot be reached back.
            const b2 = startPeerNode(root, 'b2', { now: () => clock.value });
            const a2 = startPeerNode(root, 'a2', { now: () => clock.value, manageListener: false });
            try {
                const invite2 = b2.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] });
                const outcome = await a2.service.pair({
                    host: '127.0.0.1',
                    port: b2.port,
                    code: invite2.code,
                });
                expect(outcome.reverseReachable).toBe(false);
                expect(outcome.peer.status).toBe('one-way');
                const a2Store = readJsonFile(a2.peersFile());
                expect((a2Store.peers as Array<{ status: string }>)[0]?.status).toBe('one-way');
                const a2Token = (a2Store.peers as Array<{ outboundToken: string }>)[0]?.outboundToken ?? '';
                const activeInventory = await peerFetch(b2, '/api/peers/inventory', {
                    method: 'GET',
                    headers: { authorization: `Bearer ${a2Token}` },
                });
                expect(activeInventory.status).toBe(200);
            } finally {
                b2.close();
                a2.close();
            }
        } finally {
            b.close();
            a.close();
        }
    });

    test('the inviting side never records its own inventory as the peer inventory, and syncs the real one at once', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-inventory-'));
        const clock = freshClock();
        const b = startPeerNode(root, 'b', { now: () => clock.value });
        const a = startPeerNode(root, 'a', { now: () => clock.value });
        try {
            const invite = b.service.createInvite({ scopes: ['a2a:send', 'mcp:read'] });
            const outcome = await a.service.pair({ host: '127.0.0.1', port: b.port, code: invite.code });
            expect(outcome.reverseReachable).toBe(true);

            const projectNames = (node: PeerNode) =>
                (readPeersFile(node.env).peers[0]?.inventory?.projects ?? []).map((project) => project.name);
            // The initiator still receives the inviter's inventory in the exchange.
            expect(outcome.peer.inventory.projects.map((project) => project.name)).toEqual(['b-proj']);
            expect(projectNames(a)).toEqual(['b-proj']);
            expect(projectNames(b)).toEqual([]);

            // No clock advance: the first sync is due immediately and leaves no stale own entries behind.
            await createPeerSyncService({ env: b.env, now: () => clock.value }).refreshDue();
            expect(projectNames(b)).toEqual(['a-proj']);
        } finally {
            b.close();
            a.close();
        }
    });

    test('service helper surfaces: listener port fallback, active peer metadata and invalid invite inputs', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-peers-meta-'));
        const clock = freshClock();
        const node = startPeerNode(root, 'meta', { now: () => clock.value });
        try {
            expect(node.service.listenerPort()).toBe(node.port);
            // Malformed code, invalid host/port/scope never read the network.
            await expect(node.service.pair({ host: 'not a host', port: node.port, code: 'nope' })).rejects.toThrow(
                /invalid peer host/,
            );
            await expect(node.service.pair({ host: '127.0.0.1', port: 0, code: 'nope' })).rejects.toThrow(
                /invalid peer port/,
            );
            await expect(
                node.service.pair({ host: '127.0.0.1', port: node.port, code: 'nope', scopes: ['bogus'] }),
            ).rejects.toThrow(/unknown peer scope/);
            await expect(
                node.service.pair({ host: '127.0.0.1', port: node.port, code: 'nope' }),
            ).rejects.toBeInstanceOf(InviteRefusalError);
            expect(node.service.activePeers()).toEqual([]);
            // An invite refuses conflicting or invalid scope lists at creation.
            expect(() => node.service.createInvite({ scopes: ['worker'] })).toThrow(/unknown peer scope/);
            expect(node.service.listenerNeeded()).toBe(false);
        } finally {
            node.close();
        }
    });
});

function readdirNames(path: string): string[] {
    try {
        return readdirSync(path).sort();
    } catch {
        return [];
    }
}
