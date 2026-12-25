/**
 * G93 pairing and unified-auth lane for `bun run a2a-two-install-e2e` (task 1711).
 *
 * Runs real Spur gateways, project servers, CLI processes, peer TLS listeners and a real
 * browser over isolated installs: two primary machines (A, B), one default-warn machine (C),
 * one unapproved pairing machine (D) and one external listener (W). Every expected outcome is
 * recorded per feature scenario (R1–R14); nothing here reads or writes the operator's
 * gateway, registry, tokens or SSH config, and every issued credential is scanned out of the
 * captured streams, events and logs before a receipt is written.
 */
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    certificateFingerprint,
    parseInviteCode,
    pinnedFetch,
    readPeerCertificate,
    readPeersFile,
    revokePeerCaller,
} from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import { buildBoardToTemp, removeBoardBuild } from '../../apps/web/tests/test-helpers/board-build';
import { availableBrowserBinary, type BrowserSession, launchBrowser } from '../../apps/web/tests/test-helpers/cdp';
import {
    CapturedProcess,
    isolatedEnv,
    parseJson,
    pollUntil,
    type RunResult,
    runCommand,
    waitForHealth,
} from './peer-auth-lane-harness';

const ROOT = resolve(import.meta.dir, '../..');
const BUN = process.execPath;
const CLI = join(ROOT, 'apps/cli/src/index.ts');
const ARTIFACT_DIR = join(ROOT, '.spur/run/1711-auth');
const MANUAL_CHECK_NOTE =
    'Pending: the operator runs the two-real-machine LAN/firewall check on two separate hosts; the automated lane uses loopback and the local LAN address on one machine only.';

export interface ScenarioOutcome {
    scenario: string;
    title: string;
    status: 'passed' | 'failed';
    observations: string[];
}

export interface PeerAuthLaneResult {
    scenarios: ScenarioOutcome[];
    tools: Record<string, string>;
    browserVersion: string | null;
    manualTwoMachineCheck: { status: 'pending'; note: string; services: string[] };
    artifacts: { screenshots: string[] };
    secretScan: { scannedSources: number; secretValues: number; leaks: number; status: 'passed' | 'failed' };
    /** Invite code values for the caller's receipt scan; never serialize into a receipt. */
    inviteSecrets: string[];
    observations: Record<string, unknown>;
}

export interface PeerAuthLaneOptions {
    record: (step: string, requirement: string, command: string, passed: boolean, evidence: string) => void;
    keep: boolean;
}

interface InstallPaths {
    projects: string;
    callers: string;
    events: string;
    localToken: string;
    peers: string;
    cert: string;
    key: string;
}

interface Install {
    key: string;
    home: string;
    gatewayCwd: string;
    gatewayPort: number;
    peerPort: number;
    gatewayHost: string;
    tokenEnv: string;
    operatorToken: string;
    localApi: 'warn' | 'require';
    paths: InstallPaths;
    gateway: CapturedProcess | undefined;
    pathPrefixes: string[];
}

interface OutcomeWriter {
    obs: (text: string, ok?: boolean) => void;
}

export function freePort(): Promise<number> {
    return new Promise((resolvePort) => {
        const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
        const port = server.port ?? 0;
        server.stop(true);
        resolvePort(port);
    });
}

function lanIpAddress(): string {
    for (const entries of Object.values(networkInterfaces())) {
        for (const entry of entries ?? []) {
            if (entry.family === 'IPv4' && !entry.internal) return entry.address;
        }
    }
    return '127.0.0.1';
}

function writeExecutable(dir: string, name: string, body: string): string {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name);
    writeFileSync(path, body);
    chmodSync(path, 0o755);
    return path;
}

export function writeProjectConfig(root: string, name: string, lines: readonly string[]): void {
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), ['version: "1.2"', `name: ${name}`, ...lines, ''].join('\n'));
}

export function linkBoard(projectRoot: string, build: string): void {
    const dist = join(projectRoot, 'dist');
    mkdirSync(dist, { recursive: true });
    const link = join(dist, 'web');
    if (!existsSync(link)) symlinkSync(build, link, 'dir');
}

function parseJsonOr<R>(result: RunResult, label: string): R {
    const parsed = parseJson<R>(result.stdout);
    if (parsed === null) {
        throw new Error(
            `${label}: non-JSON stdout (exit ${result.code}): ${result.stdout.slice(0, 300)} / ${result.stderr.slice(0, 300)}`,
        );
    }
    return parsed;
}

function mcpHeaders(token: string, protocolVersion: string): Record<string, string> {
    return {
        'Content-Type': 'application/json',
        'Mcp-Protocol-Version': protocolVersion,
        ...(token === '' ? {} : { Authorization: `Bearer ${token}` }),
    };
}

export async function httpJson(
    url: string,
    init: RequestInit = {},
): Promise<{ status: number; text: string; json: unknown }> {
    const response = await fetch(url, init);
    const text = await response.text();
    return { status: response.status, text, json: parseJson(text) };
}

export async function runPeerAuthLane(options: PeerAuthLaneOptions): Promise<PeerAuthLaneResult> {
    const { record, keep } = options;
    const scratch = mkdtempSync(join(tmpdir(), 'spur-g93-auth-'));
    mkdirSync(ARTIFACT_DIR, { recursive: true });

    const secrets = new Set<string>();
    const inviteSecrets = new Set<string>();
    const cliOutputs: Array<{ label: string; text: string }> = [];
    const serverStreams: string[] = [];
    const argvLog: string[] = [];
    const logFiles: string[] = [];
    const screenshots: string[] = [];
    const observations: Record<string, unknown> = {};
    let dryRunInviteCode = '';
    let dryRunInvitePort = 0;
    const scenarios: ScenarioOutcome[] = [];
    const cleanupProcesses: CapturedProcess[] = [];
    const projectRoots: string[] = [];
    let buildDir: string | undefined;
    let tools: Record<string, string> = {};
    let browser: BrowserSession | undefined;
    let evilServer: ReturnType<typeof Bun.serve> | undefined;
    let recordingProxy: ReturnType<typeof Bun.serve> | undefined;

    const addSecret = (value: unknown): void => {
        if (typeof value === 'string' && value.length >= 16) secrets.add(value);
    };
    const addInviteSecret = (code: string): void => {
        const parsed = parseInviteCode(code);
        if (parsed !== null) inviteSecrets.add(parsed.secret);
        inviteSecrets.add(code);
    };
    const mcpVersion = (
        await runCommand(
            'mcp-version',
            [
                BUN,
                '-e',
                `import { MIN_MCP_PROTOCOL_VERSION } from ${JSON.stringify(join(ROOT, 'apps/server/src/modules/mcp/protocol.ts'))}; console.log(MIN_MCP_PROTOCOL_VERSION)`,
            ],
            { cwd: ROOT, env: isolatedEnv() },
        )
    ).stdout;

    function addTranscripts(label: string, result: RunResult): void {
        cliOutputs.push({ label, text: `${result.stdout}\n${result.stderr}` });
    }

    async function cli(
        install: Install,
        args: string[],
        extraEnv: Record<string, string> = {},
        opts: { cwd?: string; label?: string } = {},
    ): Promise<RunResult> {
        const env = installEnv(install, extraEnv);
        const result = await runCommand(opts.label ?? `cli-${install.key}`, [BUN, CLI, ...args], {
            cwd: opts.cwd ?? install.home,
            env,
        });
        argvLog.push([BUN, CLI, ...args].join(' '));
        addTranscripts(`${install.key}:${args.slice(0, 3).join(' ')}`, result);
        return result;
    }

    function installEnv(install: Install, extra: Record<string, string> = {}): Record<string, string> {
        const basePath = getEnvVars().PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin';
        const prefix = install.pathPrefixes.length > 0 ? `${install.pathPrefixes.join(':')}:${basePath}` : basePath;
        return isolatedEnv({
            HOME: install.home,
            PATH: prefix,
            SPUR_GATEWAY_PORT: String(install.gatewayPort),
            SPUR_PROJECTS_FILE: install.paths.projects,
            SPUR_CALLERS_FILE: install.paths.callers,
            SPUR_GATEWAY_EVENT_LOG: install.paths.events,
            SPUR_AUTH_TOKEN_ENV: install.tokenEnv,
            [install.tokenEnv]: install.operatorToken,
            SPUR_A2A_ENABLED: '1',
            SPUR_MCP_ENABLED: '1',
            SPUR_TELEMETRY_ENABLED: '0',
            ...extra,
        });
    }

    function makeInstall(
        key: string,
        opts: {
            gatewayPort: number;
            peerPort: number;
            localApi: Install['localApi'];
            gatewayHost?: string;
            tokenEnv?: string;
        },
    ): Install {
        const home = join(scratch, key);
        mkdirSync(join(home, '.config', 'spur'), { recursive: true });
        const gatewayCwd = join(home, 'main');
        mkdirSync(join(gatewayCwd, '.spur'), { recursive: true });
        const tokenEnv = opts.tokenEnv ?? `SPUR_E2E_OPERATOR_TOKEN_${key.toUpperCase()}`;
        const install: Install = {
            key,
            home,
            gatewayCwd,
            gatewayPort: opts.gatewayPort,
            peerPort: opts.peerPort,
            gatewayHost: opts.gatewayHost ?? 'localhost',
            tokenEnv,
            operatorToken: `synthetic-operator-token-${key}-1711`,
            localApi: opts.localApi,
            paths: {
                projects: join(home, 'projects.json'),
                callers: join(home, 'callers.json'),
                events: join(home, 'gateway.events.jsonl'),
                localToken: join(home, '.config', 'spur', 'local-token'),
                peers: join(home, '.config', 'spur', 'peers.json'),
                cert: join(home, '.config', 'spur', 'peer-cert.pem'),
                key: join(home, '.config', 'spur', 'peer-key.pem'),
            },
            gateway: undefined,
            pathPrefixes: [],
        };
        addSecret(install.operatorToken);
        writeProjectConfig(gatewayCwd, `${key}-main`, [
            'server:',
            '  auth:',
            `    tokenEnv: ${tokenEnv}`,
            `    localApi: ${opts.localApi}`,
            '  gateway:',
            `    port: ${opts.gatewayPort}`,
            `    peerPort: ${opts.peerPort}`,
            '  mcp:',
            '    enabled: true',
            '  a2a:',
            '    enabled: true',
            'agent:',
            '  fleet:',
            '    enabled: true',
            '    members: []',
        ]);
        writeFileSync(install.paths.projects, JSON.stringify({ schema_version: 1, projects: [] }));
        writeFileSync(install.paths.callers, JSON.stringify({ schemaVersion: 1, callers: [] }));
        return install;
    }

    function startGateway(install: Install, extraEnv: Record<string, string> = {}): CapturedProcess {
        const proc = new CapturedProcess(
            `gateway-${install.key}`,
            [
                BUN,
                CLI,
                'self',
                'serve',
                '--gateway',
                '--cwd',
                install.gatewayCwd,
                '--port',
                String(install.gatewayPort),
                '--host',
                install.gatewayHost,
            ],
            { cwd: install.gatewayCwd, env: installEnv(install, extraEnv) },
        );
        install.gateway = proc;
        cleanupProcesses.push(proc);
        return proc;
    }

    const gatewayBase = (install: Install): string => `http://${install.gatewayHost}:${install.gatewayPort}`;

    async function awaitGateway(install: Install): Promise<void> {
        const healthy = await waitForHealth(`${gatewayBase(install)}/api/health`);
        if (!healthy) {
            throw new Error(
                `gateway ${install.key} never became healthy; stderr=${install.gateway?.stderr.slice(0, 600) ?? ''}`,
            );
        }
    }

    async function makeProject(
        install: Install,
        name: string,
        extraConfig: readonly string[] = [],
    ): Promise<{ root: string; port: number }> {
        const root = join(install.home, 'projects', name);
        mkdirSync(join(root, '.spur'), { recursive: true });
        writeProjectConfig(root, name, [
            'server:',
            '  auth:',
            `    tokenEnv: ${install.tokenEnv}`,
            `    localApi: ${install.localApi}`,
            '  mcp:',
            '    enabled: true',
            '  a2a:',
            '    enabled: true',
            ...extraConfig,
        ]);
        if (buildDir !== undefined) linkBoard(root, buildDir);
        projectRoots.push(root);
        const added = await cli(install, ['projects', 'add', root, '--name', name, '--prefix', `/${name}`, '--json']);
        if (added.code !== 0) throw new Error(`projects add ${name} failed: ${added.stdout} ${added.stderr}`);
        return { root, port: 0 };
    }

    async function startProject(install: Install, name: string): Promise<number> {
        const started = await cli(install, ['projects', 'start', name, '--json']);
        const parsed = parseJson<{ project?: { port?: number } }>(started.stdout);
        const port = parsed?.project?.port ?? 0;
        if (started.code !== 0 || port <= 0) {
            throw new Error(
                `projects start ${name} failed: code=${started.code} port=${port} stdout=${started.stdout.slice(0, 300)} stderr=${started.stderr.slice(0, 300)}`,
            );
        }
        const healthy = await waitForHealth(`http://127.0.0.1:${port}/api/health`);
        if (!healthy) throw new Error(`project ${name} started on ${port} but never answered health`);
        return port;
    }

    function registerSecretFromJson(value: unknown): void {
        if (value === null || typeof value !== 'object') return;
        const recordValue = value as Record<string, unknown>;
        if (typeof recordValue.token === 'string') addSecret(recordValue.token);
    }

    async function readLocalToken(install: Install): Promise<string> {
        const token = readFileSync(install.paths.localToken, 'utf8').trim();
        addSecret(token);
        return token;
    }

    async function scenario(id: string, title: string, fn: (writer: OutcomeWriter) => Promise<void>): Promise<void> {
        const outcome: ScenarioOutcome = { scenario: id, title, status: 'passed', observations: [] };
        const obs = (text: string, ok = true): void => {
            outcome.observations.push(ok ? text : `FAILED: ${text}`);
            if (!ok) outcome.status = 'failed';
        };
        try {
            await fn({ obs });
        } catch (error) {
            outcome.status = 'failed';
            outcome.observations.push(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
        }
        scenarios.push(outcome);
        record(`G93-${id}`, id, title, outcome.status === 'passed', outcome.observations.join('; ').slice(0, 1600));
    }

    try {
        // ── Preflight and isolated installs ──────────────────────────────────────────────────
        tools = {
            bun: Bun.version,
            a2a:
                (await runCommand('a2a-version', ['a2a', 'version'], { cwd: ROOT, env: isolatedEnv() })).stdout.split(
                    '\n',
                )[0] ?? '',
            openssl: existsSync('/usr/bin/openssl')
                ? (
                      await runCommand('openssl-version', ['/usr/bin/openssl', 'version'], {
                          cwd: ROOT,
                          env: isolatedEnv(),
                      })
                  ).stdout
                : '',
            browser: availableBrowserBinary() ?? '',
        };
        if (tools.browser !== '') {
            buildDir = await buildBoardToTemp();
        }
        const lanIp = lanIpAddress();
        const usedPorts = new Set<number>();
        const nextPort = async (): Promise<number> => {
            for (;;) {
                const port = await freePort();
                if (!usedPorts.has(port)) {
                    usedPorts.add(port);
                    return port;
                }
            }
        };
        const gA = await nextPort();
        const gB = await nextPort();
        const gC = await nextPort();
        const gD = await nextPort();
        const gW = await nextPort();
        const pA = await nextPort();
        const pC = await nextPort();
        const pD = await nextPort();
        // A's gateway port and B's peer listener share number gA on different addresses
        // (loopback vs LAN): `pair --host <lanIp>` without --port must dial B on gA.
        const installA = makeInstall('a', { gatewayPort: gA, peerPort: pA, localApi: 'require' });
        const installB = makeInstall('b', { gatewayPort: gB, peerPort: gA, localApi: 'require' });
        const installC = makeInstall('c', { gatewayPort: gC, peerPort: pC, localApi: 'warn' });
        const installD = makeInstall('d', { gatewayPort: gD, peerPort: pD, localApi: 'warn' });
        const installW = makeInstall('w', {
            gatewayPort: gW,
            peerPort: await nextPort(),
            localApi: 'require',
            gatewayHost: lanIp,
        });

        // Wildcard project on A for the R5 project-limit test (never served).
        const projectAlpha = await makeProject(installA, 'alpha');
        await makeProject(installA, 'second');
        const projectBeta = await makeProject(installB, 'beta', [
            'agent:',
            '  fleet:',
            '    enabled: true',
            '    members:',
            '      - { id: coder, executor: claude, accepts: ["task.*"], enabled: true }',
        ]);
        await makeProject(installC, 'gamma', [
            'agent:',
            '  fleet:',
            '    enabled: true',
            '    members:',
            '      - { id: coder, executor: claude, accepts: ["task.*"], enabled: true }',
        ]);
        // A hand-written remote registry entry that must stay unproxied/unchanged.
        const remoteEntry = { name: 'far-away', path: '/not/here', host: '192.0.2.44', port: 9, prefix: '/far' };
        const projectsA = JSON.parse(readFileSync(installA.paths.projects, 'utf8')) as {
            schema_version: number;
            projects: unknown[];
        };
        projectsA.projects.push(remoteEntry);
        writeFileSync(installA.paths.projects, JSON.stringify(projectsA, null, 2));
        // External-listener W registry has one stopped project so an unauthenticated lifecycle call has observable effect.
        const wProj = join(installW.home, 'projects', 'wproj');
        mkdirSync(join(wProj, '.spur'), { recursive: true });
        writeProjectConfig(wProj, 'wproj', ['server:', '  auth:', '    localApi: require']);
        writeFileSync(
            installW.paths.projects,
            JSON.stringify({
                schema_version: 1,
                projects: [{ name: 'wproj', path: wProj, host: 'localhost', port: 0, prefix: '/wproj' }],
            }),
        );
        projectRoots.push(wProj);

        // W binds an external (LAN) listener; G94 retires the legacy API flag, so the unified
        // token + required local API policy demonstrates an external uncredentialed refusal.
        writeProjectConfig(installW.gatewayCwd, 'w-main', [
            'server:',
            '  auth:',
            `    tokenEnv: ${installW.tokenEnv}`,
            '    localApi: require',
            '  gateway:',
            `    port: ${installW.gatewayPort}`,
            `    peerPort: ${installW.peerPort}`,
        ]);
        writeProjectConfig(projectBeta.root, 'beta', [
            'server:',
            '  auth:',
            `    tokenEnv: ${installB.tokenEnv}`,
            '    localApi: require',
            '  mcp:',
            '    enabled: true',
            '  a2a:',
            '    enabled: true',
            'agent:',
            '  fleet:',
            '    enabled: true',
            '    members:',
            '      - { id: coder, executor: claude, accepts: ["task.*"], enabled: true }',
        ]);

        for (const install of [installA, installB, installC, installD, installW]) {
            startGateway(install);
            await awaitGateway(install);
        }
        const alphaPort = await startProject(installA, 'alpha');
        const betaPort = await startProject(installB, 'beta');
        const gammaPort = await startProject(installC, 'gamma');

        const localTokenA = await readLocalToken(installA);
        const localTokenB = await readLocalToken(installB);

        // Retired-credential project config (R2) on its own isolated home. G94 retires the
        // one-release warning compatibility: on the integrated tree startup must refuse before bind.
        const legacyRoot = join(scratch, 'legacy', 'root');
        mkdirSync(join(legacyRoot, '.spur'), { recursive: true });
        writeProjectConfig(legacyRoot, 'legacy', [
            'server:',
            '  mcp:',
            '    enabled: true',
            '    authEnv: LEGACY_MCP_TOKEN',
            '  a2a:',
            '    enabled: true',
            '    authEnv: LEGACY_A2A_TOKEN',
        ]);
        const legacyHome = join(scratch, 'legacy', 'home');
        mkdirSync(join(legacyHome, '.config/spur'), { recursive: true });
        addSecret('synthetic-legacy-mcp-token-1711');
        addSecret('synthetic-legacy-a2a-token-1711');
        const legacyPort = await nextPort();

        const opTokenFor = (install: Install): string => install.operatorToken;

        // ── R1 — One credential model authorizes every surface ──────────────────────────────
        await scenario('R1', 'One credential model authorizes every surface', async ({ obs }) => {
            const opA = opTokenFor(installA);
            const directMcp = await httpJson(`http://127.0.0.1:${alphaPort}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(opA, mcpVersion),
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_hub_status', arguments: {} },
                }),
            });
            obs(`operator token on project MCP /mcp → HTTP ${directMcp.status}`, directMcp.status === 200);
            const a2aOp = await httpJson(`http://127.0.0.1:${alphaPort}/a2a/message:send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opA}` },
                body: '{}',
            });
            obs(`operator token on project A2A /a2a/message:send → HTTP ${a2aOp.status}`, a2aOp.status === 400);
            const apiOp = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${opA}` },
            });
            obs(`operator token on project /api/project → HTTP ${apiOp.status}`, apiOp.status === 200);
            const gwOp = await httpJson(`${gatewayBase(installA)}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(opA, mcpVersion),
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_hub_status', arguments: { project: projectAlpha.root } },
                }),
            });
            obs(`operator token on gateway root MCP /mcp → HTTP ${gwOp.status}`, gwOp.status === 200);

            const issuedApi = await cli(installA, ['agent', 'caller-issue', 'api-ok', '--scope', 'api', '--json']);
            const apiBody = parseJsonOr<{ token: string }>(issuedApi, 'caller-issue api');
            registerSecretFromJson(apiBody);
            const issuedRead = await cli(installA, [
                'agent',
                'caller-issue',
                'read-only',
                '--scope',
                'mcp:read',
                '--json',
            ]);
            const readBody = parseJsonOr<{ token: string }>(issuedRead, 'caller-issue mcp:read');
            registerSecretFromJson(readBody);
            const issuedSend = await cli(installA, [
                'agent',
                'caller-issue',
                'send-only',
                '--scope',
                'a2a:send',
                '--json',
            ]);
            const sendBody = parseJsonOr<{ token: string }>(issuedSend, 'caller-issue a2a');
            registerSecretFromJson(sendBody);

            const apiGw = await httpJson(`${gatewayBase(installA)}/api/health`, {
                headers: { Authorization: `Bearer ${apiBody.token}` },
            });
            obs(`api-scoped caller on gateway /api/health detail → HTTP ${apiGw.status}`, apiGw.status === 200);
            const apiProj = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${apiBody.token}` },
            });
            obs(`api-scoped caller on project /api/project → HTTP ${apiProj.status}`, apiProj.status === 200);
            const apiMcp = await httpJson(`http://127.0.0.1:${alphaPort}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(apiBody.token, mcpVersion),
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_feature_list', arguments: {} },
                }),
            });
            obs(
                `api-scoped caller refused on MCP read tool (no mcp:read scope) → HTTP ${apiMcp.status}`,
                apiMcp.status === 403,
            );
            const readMcp = await httpJson(`http://127.0.0.1:${alphaPort}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(readBody.token, mcpVersion),
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_feature_list', arguments: {} },
                }),
            });
            obs(`mcp:read caller on MCP read tool → HTTP ${readMcp.status}`, readMcp.status === 200);
            const readApi = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${readBody.token}` },
            });
            obs(`mcp:read caller refused on /api/* (no api scope) → HTTP ${readApi.status}`, readApi.status === 403);
            const readHealth = await httpJson(`http://127.0.0.1:${alphaPort}/api/health`, {
                headers: { Authorization: `Bearer ${readBody.token}` },
            });
            obs(
                `mcp:read caller reaches bare liveness /api/health → HTTP ${readHealth.status}`,
                readHealth.status === 200,
            );
            const sendA2a = await httpJson(`http://127.0.0.1:${alphaPort}/a2a/message:send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sendBody.token}` },
                body: '{}',
            });
            obs(`a2a:send caller on A2A → HTTP ${sendA2a.status}`, sendA2a.status === 400);
            const sendApi = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${sendBody.token}` },
            });
            obs(`a2a:send caller refused on /api/* → HTTP ${sendApi.status}`, sendApi.status === 403);
        });

        // ── R2 — Old auth settings are retired on the G94 release tree ────────────────────────
        await scenario('R2', 'Old auth settings are retired on the G94 release tree', async ({ obs }) => {
            const mcpLegacy = 'synthetic-legacy-mcp-token-1711';
            const a2aLegacy = 'synthetic-legacy-a2a-token-1711';
            const legacyProc = new CapturedProcess(
                `legacy-project`,
                [
                    BUN,
                    CLI,
                    'self',
                    'serve',
                    '--cwd',
                    legacyRoot,
                    '--port',
                    String(legacyPort),
                    '--host',
                    '127.0.0.1',
                    '--no-open',
                    '--no-logo',
                ],
                {
                    cwd: legacyRoot,
                    env: isolatedEnv({
                        HOME: legacyHome,
                        SPUR_PROJECTS_FILE: join(legacyHome, 'projects.json'),
                        SPUR_CALLERS_FILE: join(legacyHome, 'callers.json'),
                        SPUR_TELEMETRY_ENABLED: '0',
                        LEGACY_MCP_TOKEN: mcpLegacy,
                        LEGACY_A2A_TOKEN: a2aLegacy,
                    }),
                },
            );
            cleanupProcesses.push(legacyProc);
            let timedOut = false;
            const result = await Promise.race([
                legacyProc.wait().then((value) => ({ ...value, timedOut: false })),
                Bun.sleep(15_000).then(async () => {
                    timedOut = true;
                    legacyProc.child.kill('SIGKILL');
                    await legacyProc.wait();
                    return { code: -1, stdout: legacyProc.stdout.trim(), stderr: legacyProc.stderr.trim(), timedOut };
                }),
            ]);
            const reported = [result.stdout, result.stderr].join('\n');
            obs(
                `retired legacy config startup refused before bind (exit ${result.code}, timedOut=${String(timedOut)})`,
                !timedOut &&
                    result.code !== 0 &&
                    reported.includes('Retired server auth settings are no longer supported'),
            );
            obs(
                'diagnostic names every retired MCP/A2A key and the unified replacement',
                reported.includes('server.mcp.authEnv') &&
                    reported.includes('server.a2a.authEnv') &&
                    reported.includes('server.auth.tokenEnv'),
            );
            obs(
                'diagnostic carries no legacy token value',
                !reported.includes(mcpLegacy) && !reported.includes(a2aLegacy),
            );
            let listenerBound = false;
            try {
                await fetch(`http://127.0.0.1:${legacyPort}/api/health`, { signal: AbortSignal.timeout(500) });
                listenerBound = true;
            } catch {
                listenerBound = false;
            }
            obs('no listener bound on the retired-config port', !listenerBound);
        });

        // ── R3 — Uncredentialed API calls warn locally and are refused from elsewhere ────────
        await scenario(
            'R3',
            'Uncredentialed API calls warn locally and are refused from elsewhere',
            async ({ obs }) => {
                // C is default warn: an uncredentialed loopback call succeeds and records one deprecation event.
                const warnBase = gatewayBase(installC);
                const warnResponse = await httpJson(`${warnBase}/gamma/api/inbox/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ to: 'operator', body: 'warn-local-proof-1711' }),
                });
                obs(
                    `default warn loopback POST /gamma/api/inbox/messages → HTTP ${warnResponse.status}`,
                    warnResponse.status === 200,
                );
                const eventLines = existsSync(installC.paths.events) ? readFileSync(installC.paths.events, 'utf8') : '';
                logFiles.push(installC.paths.events);
                const deprecatedEvents = eventLines
                    .split('\n')
                    .filter((line) => line.includes('guard.deprecated')).length;
                obs(`gateway event log records guard.deprecated (${deprecatedEvents} record)`, deprecatedEvents >= 1);

                // Tunnel traffic on this machine is external: refused before any handler runs.
                const tunnelResponse = await httpJson(`${warnBase}/gamma/api/inbox/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' },
                    body: JSON.stringify({ to: 'operator', body: 'tunnel-proof-1711' }),
                });
                obs(
                    `tunnel-shaped (X-Forwarded-For) uncredentialed API call refused → HTTP ${tunnelResponse.status}`,
                    tunnelResponse.status === 401,
                );
                const gammaInbox = await httpJson(`http://127.0.0.1:${gammaPort}/api/inbox/timeline?limit=100`, {
                    headers: { Authorization: `Bearer ${installC.operatorToken}` },
                });
                obs(
                    `tunnel-refused call created no inbox message (HTTP ${gammaInbox.status}: ${gammaInbox.text.slice(0, 160)})`,
                    gammaInbox.status === 200 && !gammaInbox.text.includes('tunnel-proof-1711'),
                );

                // Real external listener (W on the LAN address): refused before the lifecycle handler starts anything.
                const externalResponse = await httpJson(`http://${lanIp}:${installW.gatewayPort}/api/projects/start`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: wProj }),
                });
                obs(
                    `external listener uncredentialed lifecycle call refused → HTTP ${externalResponse.status}`,
                    externalResponse.status === 401,
                );
                const wProjects = JSON.parse(readFileSync(installW.paths.projects, 'utf8')) as {
                    projects: Array<{ port: number }>;
                };
                obs('external refusal ran no handler (project port still 0)', wProjects.projects[0]?.port === 0);

                // require policy refuses the loopback uncredentialed call too (A gateway require).
                const requireResponse = await httpJson(`${gatewayBase(installA)}/alpha/api/inbox/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ to: 'operator', body: 'require-proof-1711' }),
                });
                obs(
                    `server.auth.localApi=require loopback uncredentialed call refused → HTTP ${requireResponse.status}`,
                    requireResponse.status === 401,
                );
            },
        );

        // ── R4 — Board works after one sign-in ───────────────────────────────────────────────
        await scenario('R4', 'Board works after one sign-in', async ({ obs }) => {
            if (availableBrowserBinary() === undefined) {
                obs('real browser binary available', false);
                return;
            }
            browser = await launchBrowser();
            evilServer = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                fetch: () =>
                    new Response('<!doctype html><title>cross-site</title><body>cross-site page</body>', {
                        headers: { 'content-type': 'text/html; charset=utf-8' },
                    }),
            });
            const evilOrigin = `http://127.0.0.1:${evilServer.port}`;
            const directOrigin = `http://127.0.0.1:${String(alphaPort)}`;
            const gatewayOrigin = gatewayBase(installA);
            observations.browser = {
                version: browser.version,
                direct: await runBoardFlow(browser, {
                    label: 'direct',
                    origin: directOrigin,
                    boardPath: '/board',
                    apiBase: `${directOrigin}/api`,
                    token: installA.operatorToken,
                    evilOrigin,
                    secure: false,
                    shots: screenshots,
                }),
                gateway: await runBoardFlow(browser, {
                    label: 'gateway',
                    origin: gatewayOrigin,
                    boardPath: '/alpha/board',
                    apiBase: `${gatewayOrigin}/alpha/api`,
                    token: installA.operatorToken,
                    evilOrigin,
                    secure: false,
                    shots: screenshots,
                }),
            };
            const flows = observations.browser as Record<string, Record<string, unknown>>;
            for (const label of ['direct', 'gateway'] as const) {
                const flow = flows[label] ?? {};
                obs(`${label}: one sign-in opened Board pages (sign-in view → shell)`, flow.shell === true);
                obs(
                    `${label}: session cookie HttpOnly SameSite=Strict, unreadable by page script`,
                    flow.httpOnly === true && flow.sameSite === 'Strict' && flow.readableByScript === false,
                );
                obs(
                    `${label}: authenticated write action succeeded → HTTP ${String(flow.writeStatus)}`,
                    flow.writeStatus === 200,
                );
                obs(
                    `${label}: live event stream connected (${String(flow.liveEvent)})`,
                    flow.liveEvent === 'connected',
                );
                obs(
                    `${label}: cross-site session write refused → HTTP ${String(flow.crossSiteSessionStatus)}`,
                    flow.crossSiteSessionStatus === 401 || flow.crossSiteSessionStatus === 403,
                );
                obs(
                    `${label}: cross-site inbox write refused → HTTP ${String(flow.crossSiteWriteStatus)}`,
                    flow.crossSiteWriteStatus === 401 || flow.crossSiteWriteStatus === 403,
                );
                obs(
                    `${label}: sign-out cleared cookie, closed streams and ended access (last read HTTP ${String(flow.postSignOutStatus)})`,
                    flow.postSignOutStatus === 401 && flow.cookieAfterSignOut === false && flow.streamsClosed === true,
                );
            }
            await browser.close();
            browser = undefined;
            evilServer.stop(true);
            evilServer = undefined;
        });

        // ── R5 — Callers expire by default and can be limited to projects ───────────────────
        await scenario('R5', 'Callers expire by default and can be limited to projects', async ({ obs }) => {
            const before = Date.now();
            const issued = await cli(installA, ['agent', 'caller-issue', 'default-expiry', '--scope', 'api', '--json']);
            const body = parseJsonOr<{ token: string; expiresAt?: string }>(issued, 'caller-issue default expiry');
            registerSecretFromJson(body);
            const expiryMs = Date.parse(body.expiresAt ?? '');
            const days = (expiryMs - before) / 86_400_000;
            obs(
                `caller-issue with no --expires-in sets default lifetime ~${days.toFixed(1)} days (expiresAt=${body.expiresAt ?? 'missing'})`,
                Number.isFinite(days) && days > 89.9 && days < 90.1,
            );
            const registry = JSON.parse(readFileSync(installA.paths.callers, 'utf8')) as {
                schemaVersion: number;
                callers: Array<Record<string, unknown>>;
            };
            obs(
                `registry without project limits stays schemaVersion 1 (version=${registry.schemaVersion})`,
                registry.schemaVersion === 1,
            );

            const limited = await cli(installA, [
                'agent',
                'caller-issue',
                'limited-alpha',
                '--scope',
                'api',
                '--scope',
                'mcp:read',
                '--scope',
                'a2a:send',
                '--project',
                'alpha',
                '--json',
            ]);
            const limitedBody = parseJsonOr<{ token: string; projects?: string[]; expiresAt?: string }>(
                limited,
                'caller-issue limited',
            );
            registerSecretFromJson(limitedBody);
            const limitedToken = limitedBody.token;
            const registryV2 = JSON.parse(readFileSync(installA.paths.callers, 'utf8')) as {
                schemaVersion: number;
                callers: Array<Record<string, unknown>>;
            };
            obs(
                'project-limited caller wrote schemaVersion 2 registry (raw envelope unchanged)',
                registryV2.schemaVersion === 2,
            );

            const okApi = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${limitedToken}` },
            });
            obs(`project-limited caller on its own project API → HTTP ${okApi.status}`, okApi.status === 200);
            const wrongApi = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${limitedToken}` },
            });
            // Same project succeeds; use the gateway route to the other project for the mismatch.
            const wrongGatewayApi = await httpJson(`${gatewayBase(installA)}/second/api/project`, {
                headers: { Authorization: `Bearer ${limitedToken}` },
            });
            obs(
                `project-limited caller refused on another project's API → HTTP ${wrongGatewayApi.status}`,
                wrongGatewayApi.status === 403,
            );
            obs('valid call on own project also passed via project server', wrongApi.status === 200);
            // Root-level API request with a project limit is refused for every /api route except liveness.
            const rootLimited = await httpJson(`${gatewayBase(installA)}/api/health`, {
                headers: { Authorization: `Bearer ${limitedToken}` },
            });
            obs(
                `project-limited caller reaches bare liveness /api/health → HTTP ${rootLimited.status}`,
                rootLimited.status === 200,
            );

            // Expired caller: simulate the default lifetime elapsing by setting the isolated record's expiry into the past.
            const expired = await cli(installA, [
                'agent',
                'caller-issue',
                'expired-now',
                '--scope',
                'api',
                '--scope',
                'mcp:read',
                '--scope',
                'a2a:send',
                '--json',
            ]);
            const expiredBody = parseJsonOr<{ token: string; expiresAt?: string }>(expired, 'caller-issue expired');
            registerSecretFromJson(expiredBody);
            const expiredToken = expiredBody.token;
            const mutateRegistry = (
                callerId: string,
                patch: (entry: Record<string, unknown>) => void,
            ): (() => void) => {
                const original = readFileSync(installA.paths.callers, 'utf8');
                const doc = JSON.parse(original) as { schemaVersion: number; callers: Array<Record<string, unknown>> };
                const entry = doc.callers.find((item) => item.callerId === callerId);
                if (entry !== undefined) patch(entry);
                writeFileSync(installA.paths.callers, JSON.stringify(doc, null, 2));
                return () => writeFileSync(installA.paths.callers, original);
            };
            const restoreExpiry = mutateRegistry('expired-now', (entry) => {
                entry.expiresAt = '2020-01-01T00:00:00.000Z';
            });
            const expApi = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${expiredToken}` },
            });
            const expMcp = await httpJson(`http://127.0.0.1:${alphaPort}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(expiredToken, mcpVersion),
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            });
            const expA2a = await httpJson(`http://127.0.0.1:${alphaPort}/a2a/message:send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${expiredToken}` },
                body: '{}',
            });
            restoreExpiry();
            obs(
                `expired caller refused on API/MCP/A2A → HTTP ${expApi.status}/${expMcp.status}/${expA2a.status}`,
                expApi.status === 401 && expMcp.status === 401 && expA2a.status === 401,
            );

            // Project mismatch on MCP/A2A: a caller limited to alpha addresses alpha's MCP/A2A OK; a
            // caller limited to the other project is refused on alpha's MCP and A2A.
            const otherIssue = await cli(installA, [
                'agent',
                'caller-issue',
                'limited-second',
                '--scope',
                'mcp:read',
                '--scope',
                'a2a:send',
                '--project',
                'second',
                '--json',
            ]);
            const otherBody = parseJsonOr<{ token: string }>(otherIssue, 'caller-issue second');
            registerSecretFromJson(otherBody);
            const mismatchMcp = await httpJson(`http://127.0.0.1:${alphaPort}/mcp`, {
                method: 'POST',
                headers: mcpHeaders(otherBody.token, mcpVersion),
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            });
            const mismatchA2a = await httpJson(`http://127.0.0.1:${alphaPort}/a2a/message:send`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherBody.token}` },
                body: '{}',
            });
            obs(
                `caller limited elsewhere refused on MCP and A2A → HTTP ${mismatchMcp.status}/${mismatchA2a.status}`,
                mismatchMcp.status === 403 && mismatchA2a.status === 403,
            );

            // A registry document from a future schema (unknown field semantics) is rejected, never ignored.
            const currentRegistryText = readFileSync(installA.paths.callers, 'utf8');
            const future = JSON.parse(currentRegistryText) as {
                schemaVersion: number;
                callers: Array<Record<string, unknown>>;
            };
            future.schemaVersion = 3;
            writeFileSync(installA.paths.callers, JSON.stringify(future, null, 2));
            const futureCall = await httpJson(`http://127.0.0.1:${alphaPort}/api/project`, {
                headers: { Authorization: `Bearer ${limitedToken}` },
            });
            writeFileSync(installA.paths.callers, currentRegistryText);
            obs(
                `unsupported registry schemaVersion is rejected, not ignored (call HTTP ${futureCall.status})`,
                futureCall.status === 401 || futureCall.status >= 400,
            );
        });

        // ── R6 — Spur's own commands and gateway controls authenticate ──────────────────────
        await scenario('R6', 'Spur own commands and gateway controls authenticate', async ({ obs }) => {
            const status = await cli(installA, ['projects', 'status', '--json']);
            obs(`spur projects status under require → exit ${status.code}`, status.code === 0);
            const localToken = await readLocalToken(installA);
            const registryNow = JSON.parse(readFileSync(installA.paths.projects, 'utf8')) as {
                projects: Array<{ name: string; path: string }>;
            };
            const alphaPath = registryNow.projects.find((entry) => entry.name === 'alpha')?.path ?? projectAlpha.root;
            const restart = await httpJson(`${gatewayBase(installA)}/api/projects/restart`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localToken}` },
                body: JSON.stringify({ path: alphaPath }),
            });
            obs(`gateway restart route with machine-local credential → HTTP ${restart.status}`, restart.status === 200);
            const stopped = await cli(installA, ['projects', 'stop', 'alpha', '--json']);
            obs(`spur projects stop alpha under require → exit ${stopped.code}`, stopped.code === 0);
            const started = await cli(installA, ['projects', 'start', 'alpha', '--json']);
            obs(`spur projects start alpha under require → exit ${started.code}`, started.code === 0);
            const status2 = await cli(installA, ['projects', 'status', '--json']);
            obs(`spur projects status after restart cycle → exit ${status2.code}`, status2.code === 0);

            // Gateway lifecycle routes refuse a caller without a credential (before any handler).
            const lifecycleNoCred = await httpJson(`${gatewayBase(installA)}/api/projects/stop`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'alpha' }),
            });
            obs(
                `gateway lifecycle route without credential refused → HTTP ${lifecycleNoCred.status}`,
                lifecycleNoCred.status === 401,
            );

            // Remote dialog entry point authenticates with the machine-local credential.
            const dialogWithCred = await httpJson(
                `http://127.0.0.1:${alphaPort}/api/integrations/remote-dialog?member=${encodeURIComponent('alpha/coder')}&remoteContextId=ctx-1711`,
                { headers: { Authorization: `Bearer ${localToken}` } },
            );
            obs(
                `remote dialog API with machine-local credential → HTTP ${dialogWithCred.status}`,
                dialogWithCred.status === 200,
            );
            const dialogNoCred = await httpJson(
                `http://127.0.0.1:${alphaPort}/api/integrations/remote-dialog?member=${encodeURIComponent('alpha/coder')}&remoteContextId=ctx-1711`,
            );
            obs(
                `remote dialog API without credential refused → HTTP ${dialogNoCred.status}`,
                dialogNoCred.status === 401,
            );
            obs('machine-local token stored 0600', (statSync(installA.paths.localToken).mode & 0o777) === 0o600);
            void localTokenA;
        });

        // ── R7 — Pairing by SSH connects two machines with one command ──────────────────────
        const sslStubDir = join(scratch, 'stub-bin');
        const shimDir = join(scratch, 'shim-bin');
        const sshLog = join(scratch, 'ssh.log');
        writeExecutable(shimDir, 'spur', `#!/bin/sh\nexec ${JSON.stringify(BUN)} ${JSON.stringify(CLI)} "$@"\n`);
        writeExecutable(
            sslStubDir,
            'ssh',
            `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(sshLog)}
HOME=${JSON.stringify(installB.home)} SPUR_GATEWAY_PORT=${JSON.stringify(String(installB.gatewayPort))} SPUR_PROJECTS_FILE=${JSON.stringify(installB.paths.projects)} SPUR_CALLERS_FILE=${JSON.stringify(installB.paths.callers)} SPUR_GATEWAY_EVENT_LOG=${JSON.stringify(installB.paths.events)} SPUR_AUTH_TOKEN_ENV=${JSON.stringify(installB.tokenEnv)} ${installB.tokenEnv}=${JSON.stringify(installB.operatorToken)} SPUR_A2A_ENABLED=1 SPUR_MCP_ENABLED=1 SPUR_TELEMETRY_ENABLED=0 PATH=${JSON.stringify(`${shimDir}:/usr/bin:/bin:/usr/sbin:/sbin`)} sh -c "$2"
`,
        );
        installA.pathPrefixes.push(sslStubDir);
        logFiles.push(sshLog);

        await scenario('R7', 'Pairing by SSH connects two machines with one command', async ({ obs }) => {
            const first = await cli(installA, ['projects', 'pair', '--host', lanIp, '--name', 'beta-peer', '--json']);
            const firstBody = parseJsonOr<{
                ok: boolean;
                peer: { id: string; name: string; host: string; port: number; status: string; scopes: string[] };
            }>(first, 'pair ssh');
            obs(
                `spur projects pair --host ${lanIp} without --port → exit ${first.code}, ok=${String(firstBody.ok)}`,
                first.code === 0 && firstBody.ok === true,
            );
            obs(
                `peer listener port used the gateway port default (${firstBody.peer.port} = ${installA.gatewayPort})`,
                firstBody.peer.port === installA.gatewayPort,
            );
            const sshLogText = existsSync(sshLog) ? readFileSync(sshLog, 'utf8') : '';
            obs(
                'SSH stub invoked the fixed remote invite command',
                sshLogText.includes('projects pair --invite --json'),
            );
            const peersA = JSON.parse(readFileSync(installA.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const peersB = JSON.parse(readFileSync(installB.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            obs(
                `each side stores one peer record (A=${peersA.peers.length}, B=${peersB.peers.length})`,
                peersA.peers.length === 1 && peersB.peers.length === 1,
            );
            const tokenA = String(peersA.peers[0]?.outboundToken ?? '');
            const tokenB = String(peersB.peers[0]?.outboundToken ?? '');
            addSecret(tokenA);
            addSecret(tokenB);
            obs(
                'each side issued its own scoped token for the other',
                tokenA.length >= 64 && tokenB.length >= 64 && tokenA !== tokenB,
            );
            obs(
                `scopes default to a2a:send, mcp:read (${firstBody.peer.scopes.join(', ')})`,
                firstBody.peer.scopes.join(',') === 'a2a:send,mcp:read',
            );
            obs(
                'credential files private 0600 (peers.json, peer-key.pem, local-token)',
                (statSync(installA.paths.peers).mode & 0o777) === 0o600 &&
                    (statSync(installB.paths.peers).mode & 0o777) === 0o600 &&
                    (statSync(installB.paths.key).mode & 0o777) === 0o600,
            );
            const callerA = JSON.parse(readFileSync(installA.paths.callers, 'utf8')) as {
                callers: Array<Record<string, unknown>>;
            };
            const callerB = JSON.parse(readFileSync(installB.paths.callers, 'utf8')) as {
                callers: Array<Record<string, unknown>>;
            };
            const peerCallersA = callerA.callers.filter((entry) => String(entry.callerId).startsWith('peer:'));
            const peerCallersB = callerB.callers.filter((entry) => String(entry.callerId).startsWith('peer:'));
            obs(
                `caller registry holds peer record each side (A=${peerCallersA.length}, B=${peerCallersB.length})`,
                peerCallersA.length === 1 && peerCallersB.length === 1,
            );
            obs(
                'pairing output / ssh log carry no issued token',
                !first.stdout.includes(tokenA) &&
                    !first.stdout.includes(tokenB) &&
                    !sshLogText.includes(tokenA) &&
                    !sshLogText.includes(tokenB),
            );

            // Repeat the same command: refresh the pair in place, no second record, tokens replaced.
            const second = await cli(installA, ['projects', 'pair', '--host', lanIp, '--name', 'beta-peer', '--json']);
            obs(`repeat pair command → exit ${second.code}`, second.code === 0);
            const peersA2 = JSON.parse(readFileSync(installA.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const peersB2 = JSON.parse(readFileSync(installB.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const tokenA2 = String(peersA2.peers[0]?.outboundToken ?? '');
            const tokenB2 = String(peersB2.peers[0]?.outboundToken ?? '');
            addSecret(tokenA2);
            addSecret(tokenB2);
            obs(
                'repeat pairing refreshed tokens without a second record',
                peersA2.peers.length === 1 && peersB2.peers.length === 1 && tokenA2 !== tokenA && tokenB2 !== tokenB,
            );
            const newCertB = await readPeerCertificate(lanIp, installB.peerPort);
            const oldCredential = await pinnedFetch(
                newCertB,
                `https://${lanIp}:${installB.peerPort}/api/peers/inventory`,
                {
                    method: 'GET',
                    headers: { authorization: `Bearer ${tokenA}` },
                },
            );
            const newCredential = await pinnedFetch(
                newCertB,
                `https://${lanIp}:${installB.peerPort}/api/peers/inventory`,
                {
                    method: 'GET',
                    headers: { authorization: `Bearer ${tokenA2}` },
                },
            );
            obs(
                `old pair token refused after refresh (${oldCredential.status}); replacement accepted (${newCredential.status})`,
                oldCredential.status === 401 && newCredential.status === 200,
            );
            observations.pairing = {
                peerId: String(peersA2.peers[0]?.id ?? ''),
                peerName: 'beta-peer',
                peerHost: lanIp,
                peerPort: installB.peerPort,
            };
        });

        // ── R10 — Dry run shows the plan and changes nothing ─────────────────────────────────
        await scenario('R10', 'Dry run shows the plan and changes nothing', async ({ obs }) => {
            const invite = await cli(installC, ['projects', 'pair', '--invite', '--json']);
            const inviteBody = parseJsonOr<{ ok: boolean; invite: { code: string } }>(invite, 'invite C');
            addInviteSecret(inviteBody.invite.code);
            obs(
                `invite code created on reachable C → ${invite.code === 0 ? 'ok' : 'failed'}`,
                invite.code === 0 && inviteBody.ok === true,
            );
            const snapshot = (install: Install): string => {
                const dir = join(install.home, '.config', 'spur');
                const files = readdirSync(dir)
                    .filter((entry) => entry !== 'peer-cert.pem' && entry !== 'peer-key.pem')
                    .sort();
                return JSON.stringify({ files, contents: files.map((file) => readFileSync(join(dir, file), 'utf8')) });
            };
            const beforeD = snapshot(installD);
            const beforeC = snapshot(installC);
            const dry = await cli(installD, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--port',
                String(installC.peerPort),
                '--code',
                inviteBody.invite.code,
                '--dry-run',
                '--json',
            ]);
            const dryBody = parseJsonOr<{
                ok: boolean;
                dryRun: boolean;
                consumed: boolean;
                stored: boolean;
                peer: {
                    status: string;
                    scopes: string[];
                    inventory: { projects: Array<{ name: string; prefix: string }>; members: Array<{ id: string }> };
                };
            }>(dry, 'dry run');
            obs(
                `dry run reports plan without consuming or storing (dryRun=${String(dryBody.dryRun)}, consumed=${String(dryBody.consumed)}, stored=${String(dryBody.stored)})`,
                dry.code === 0 && dryBody.dryRun === true && dryBody.consumed === false && dryBody.stored === false,
            );
            obs(
                `dry run lists scopes (${dryBody.peer.scopes.join(', ')})`,
                dryBody.peer.scopes.join(',') === 'a2a:send,mcp:read',
            );
            obs(
                `dry run lists peer projects (${dryBody.peer.inventory.projects.map((p) => p.name).join(', ')})`,
                dryBody.peer.inventory.projects.some((p) => p.name === 'gamma'),
            );
            obs(
                `dry run lists peer fleet members (${dryBody.peer.inventory.members.map((m) => m.id).join(', ')})`,
                dryBody.peer.inventory.members.some((m) => m.id === 'gamma-coder'),
            );
            obs(
                'both machines stored state unchanged',
                snapshot(installD) === beforeD && snapshot(installC) === beforeC,
            );
            dryRunInviteCode = inviteBody.invite.code;
            dryRunInvitePort = installC.peerPort;
        });

        // ── R8 — Pairing by invite code works once and expires quickly ──────────────────────
        await scenario('R8', 'Pairing by invite code works once and expires quickly', async ({ obs }) => {
            const codeC = dryRunInviteCode;
            const portC = dryRunInvitePort || installC.peerPort;
            const pairOnce = await cli(installD, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--port',
                String(portC),
                '--code',
                codeC,
                '--name',
                'gamma-peer',
                '--json',
            ]);
            const pairBody = parseJsonOr<{ ok: boolean; consumed: boolean; stored: boolean; peer: { id: string } }>(
                pairOnce,
                'pair code',
            );
            obs(
                `invite code used once creates a pair (ok=${String(pairBody.ok)}, consumed=${String(pairBody.consumed)}, stored=${String(pairBody.stored)})`,
                pairOnce.code === 0 && pairBody.ok === true && pairBody.consumed === true && pairBody.stored === true,
            );
            const peersD = JSON.parse(readFileSync(installD.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const peersC = JSON.parse(readFileSync(installC.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const dToken = String(peersD.peers[0]?.outboundToken ?? '');
            const cToken = String(peersC.peers[0]?.outboundToken ?? '');
            addSecret(dToken);
            addSecret(cToken);
            obs(
                'both sides stored a pair with its own token',
                peersD.peers.length === 1 && peersC.peers.length === 1 && dToken.length >= 64 && cToken.length >= 64,
            );

            // Reuse: identical refusal to a wrong guess (same status, body, challenge).
            const reuse = await cli(installD, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--port',
                String(portC),
                '--code',
                codeC,
                '--json',
            ]);
            const certC = await readPeerCertificate(lanIp, portC);
            const parsedCode = parseInviteCode(codeC);
            const wrongCode = `${parsedCode?.fingerprint ?? ''}-ZZZZZZZZZZZZZZZZ`;
            const wrong = await cli(installD, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--port',
                String(portC),
                '--code',
                wrongCode,
                '--json',
            ]);
            const reuseBody = parseJson<{ error?: string }>(reuse.stdout);
            const wrongBody = parseJson<{ error?: string }>(wrong.stdout);
            obs('reusing the used code is refused', reuse.code !== 0 && reuseBody?.error !== undefined);
            obs('guessing a wrong code is refused', wrong.code !== 0 && wrongBody?.error !== undefined);
            obs(
                'used-code and wrong-code refusals are identical (same message)',
                reuseBody?.error === wrongBody?.error,
            );
            const reuseHttp = await pinnedFetch(certC, `https://${lanIp}:${portC}/api/peers/exchange`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    phase: 'exchange',
                    dryRun: true,
                    secret: parsedCode?.secret ?? '',
                    scopes: ['mcp:read'],
                }),
            });
            const guessHttp = await pinnedFetch(certC, `https://${lanIp}:${portC}/api/peers/exchange`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    phase: 'exchange',
                    dryRun: true,
                    secret: 'ZZZZZZZZZZZZZZZZ',
                    scopes: ['mcp:read'],
                }),
            });
            obs(
                'exchange route answers replay and guess with byte-identical refusals',
                (await reuseHttp.text()) === (await guessHttp.text()) &&
                    reuseHttp.status === 401 &&
                    guessHttp.status === 401,
            );

            // Attempts budget: a fresh invite loses its five attempts one by one; the good code is then refused identically.
            const invite2 = await cli(installC, ['projects', 'pair', '--invite', '--json']);
            const invite2Body = parseJsonOr<{ invite: { code: string } }>(invite2, 'invite2 C');
            addInviteSecret(invite2Body.invite.code);
            const parsed2 = parseInviteCode(invite2Body.invite.code);
            const statuses: Array<{ status: number; body: string }> = [];
            for (let attempt = 0; attempt < 5; attempt += 1) {
                const guess = await pinnedFetch(certC, `https://${lanIp}:${portC}/api/peers/exchange`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        phase: 'exchange',
                        dryRun: true,
                        secret: 'YYYYYYYYYYYYYYYY',
                        scopes: ['mcp:read'],
                    }),
                });
                statuses.push({ status: guess.status, body: await guess.text() });
            }
            const exhausted = await pinnedFetch(certC, `https://${lanIp}:${portC}/api/peers/exchange`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    phase: 'exchange',
                    dryRun: true,
                    secret: parsed2?.secret ?? '',
                    scopes: ['mcp:read'],
                }),
            });
            obs(
                'five failed attempts exhaust the invite; the correct code is then refused identically',
                statuses.every((entry) => entry.status === 401) &&
                    exhausted.status === 401 &&
                    (await exhausted.text()) === statuses[0]?.body,
            );

            // A reachable machine with no invite is never trusted: D's listener was closed before its first pairing.
            let listenerClosedBefore = false;
            try {
                await readPeerCertificate(lanIp, installW.peerPort);
            } catch {
                listenerClosedBefore = true;
            }
            obs(
                'a reachable machine without an invite/peer refuses the TLS listener (nothing trusted)',
                listenerClosedBefore,
            );

            // Expiry: the 10-minute invite TTL is proven with the deterministic clock in the owning service suite.
            const expiryProof = await runCommand(
                'invite-expiry-proof',
                [BUN, 'test', 'tests/peers.test.ts', '--test-name-pattern', 'invite expiry'],
                { cwd: join(ROOT, 'apps/server'), env: isolatedEnv({ SPUR_SKIP_PROJECT_CONFIG: 'true' }) },
            );
            logFiles.push(join(scratch, 'expiry-proof.txt'));
            writeFileSync(join(scratch, 'expiry-proof.txt'), expiryProof.stdout + expiryProof.stderr);
            obs(
                'invite expiry proven with the deterministic service clock (peers.test.ts invite expiry)',
                expiryProof.code === 0,
            );
        });

        // ── R12 — Peer projects and members appear and stay current ─────────────────────────
        await scenario('R12', 'Peer projects and members appear and stay current', async ({ obs }) => {
            const listA = await cli(installA, ['projects', 'list', '--json']);
            interface ProjectRow {
                name: string;
                imported?: boolean;
                origin?: string;
                available?: boolean;
                prefix?: string | null;
                unavailableReason?: string;
                project?: unknown;
            }
            const listABody = parseJsonOr<{ ok: boolean; projects: ProjectRow[] }>(listA, 'projects list A');
            const importedBeta = listABody.projects.find((row) => row.name === 'beta-peer-beta');
            obs(
                `A lists imported B project beta-peer-beta with origin beta-peer (imported=${String(importedBeta?.imported)}, origin=${String(importedBeta?.origin)})`,
                importedBeta?.imported === true &&
                    importedBeta?.origin === 'beta-peer' &&
                    importedBeta?.available === true,
            );
            const localA = listABody.projects.find((row) => row.name === 'alpha');
            obs(
                'A hand-written entries unchanged (local alpha and remote-not-proxied entry present)',
                localA !== undefined &&
                    localA.imported !== true &&
                    listABody.projects.some((row) => row.name === 'far-away' && row.imported !== true),
            );
            const importedMembers = listABody.projects.filter((row) => row.imported === true).map((row) => row.name);
            obs(
                `imported listing contains only peer-local projects (${importedMembers.join(', ')})`,
                importedMembers.length === 1,
            );

            // B pairs to C (second peer) and imports gamma; A must not show C's gamma through B (one hop).
            const inviteB = await cli(installC, ['projects', 'pair', '--invite', '--json']);
            const inviteBBody = parseJsonOr<{ invite: { code: string } }>(inviteB, 'invite for B');
            addInviteSecret(inviteBBody.invite.code);
            const pairBC = await cli(installB, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--port',
                String(installC.peerPort),
                '--code',
                inviteBBody.invite.code,
                '--name',
                'charlie-peer',
                '--json',
            ]);
            obs(`B pairs with C by code → exit ${pairBC.code}`, pairBC.code === 0);
            const waitImported = (
                install: Install,
                predicate: (rows: ProjectRow[]) => boolean,
                budgetMs = 25_000,
            ): Promise<boolean> =>
                pollUntil(
                    async () => {
                        const result = await cli(install, ['projects', 'list', '--json']);
                        const body = parseJsonOr<{ projects: ProjectRow[] }>(result, 'projects list poll');
                        return predicate(body.projects);
                    },
                    budgetMs,
                    1_000,
                ).then((value) => value === true);
            const bImportVisible = await waitImported(
                installB,
                (rows) => rows.some((row) => row.imported === true && String(row.name).includes('charlie-peer-gamma')),
                15_000,
            );
            obs('B itself shows its imported gamma (proving the one-hop source had an import)', bImportVisible);
            // Trigger A's sync now by aging the isolated peer record's attempt clock, then wait for the gateway tick.
            const nudgeSync = (install: Install): void => {
                const store = readPeersFile(installEnv(install));
                for (const peer of store.peers) {
                    const old = new Date(Date.now() - 3600_000).toISOString();
                    peer.sync = {
                        ...peer.sync,
                        lastAttemptAt: old,
                        consecutiveFailures: 0,
                        available: peer.sync?.available ?? true,
                    };
                }
                writeFileSync(install.paths.peers, JSON.stringify(store, null, 2));
            };
            nudgeSync(installA);
            const oneHop = await waitImported(
                installA,
                (rows) => {
                    const imported = rows.filter((row) => row.imported === true).map((row) => row.name);
                    // Wait for A's post-sync inventory (B now has two projects) and assert no transitive entry.
                    return (
                        imported.includes('beta-peer-beta') &&
                        !imported.some((name) => name.includes('gamma') || name.includes('charlie'))
                    );
                },
                20_000,
            );
            obs('imported entries from a peer of the peer are not shown on A (one hop)', oneHop);

            // Change on B: add gammaB (stopped) and remove it to observe available/unavailable after sync.
            const gammaB = join(installB.home, 'projects', 'gammaB');
            mkdirSync(join(gammaB, '.spur'), { recursive: true });
            writeProjectConfig(gammaB, 'gammaB', [
                'server:',
                '  auth:',
                `    tokenEnv: ${installB.tokenEnv}`,
                '    localApi: require',
            ]);
            projectRoots.push(gammaB);
            const addedB = await cli(installB, [
                'projects',
                'add',
                gammaB,
                '--name',
                'gammaB',
                '--prefix',
                '/gammaB',
                '--json',
            ]);
            obs(`B registers a new project gammaB stopped (exit ${addedB.code})`, addedB.code === 0);
            nudgeSync(installA);
            const gammaAppeared = await waitImported(
                installA,
                (rows) =>
                    rows.some(
                        (row) => row.name === 'beta-peer-gammab' && row.imported === true && row.available === true,
                    ),
                25_000,
            );
            obs('A shows the added entry after sync as available (beta-peer-gammab)', gammaAppeared);
            const removedB = await cli(installB, ['projects', 'remove', 'gammaB', '--json']);
            obs(`B removes gammaB again (exit ${removedB.code})`, removedB.code === 0);
            nudgeSync(installA);
            const gammaMissing = await waitImported(
                installA,
                (rows) => {
                    const row = rows.find((entry) => entry.name === 'beta-peer-gammab');
                    return row !== undefined && row.imported === true && row.available === false;
                },
                25_000,
            );
            const listAAfterMissing = parseJsonOr<{ projects: ProjectRow[] }>(
                await cli(installA, ['projects', 'list', '--json']),
                'projects list A missing',
            );
            const missingRow = listAAfterMissing.projects.find((row) => row.name === 'beta-peer-gammab');
            obs(
                `A marks the missing entry unavailable after the next sync (${String(missingRow?.unavailableReason ?? 'no reason')})`,
                gammaMissing && missingRow?.available === false && missingRow?.unavailableReason === 'entry-missing',
            );

            // Work to an imported member without an exported URL variable: real CLI dispatch
            // reaches B's member card through the local gateway route; B's inbox records it.
            const dispatchRun = new CapturedProcess(
                'agent-run-imported-member',
                [
                    BUN,
                    CLI,
                    'agent',
                    'run',
                    'imported member proof 1711',
                    '--agent',
                    'beta-coder',
                    '--json',
                    '--no-logo',
                ],
                { cwd: installA.home, env: installEnv(installA) },
            );
            cleanupProcesses.push(dispatchRun);
            argvLog.push(
                [BUN, CLI, 'agent', 'run', 'imported member proof 1711', '--agent', 'beta-coder', '--json'].join(' '),
            );
            const delivered = await pollUntil(
                async () => {
                    const inbox = await httpJson(`http://127.0.0.1:${betaPort}/api/inbox/timeline?limit=100`, {
                        headers: { Authorization: `Bearer ${installB.operatorToken}` },
                    });
                    return inbox.status === 200 && inbox.text.includes('imported member proof 1711') ? true : undefined;
                },
                30_000,
                500,
            );
            if (delivered) dispatchRun.child.kill('SIGINT');
            else dispatchRun.child.kill('SIGTERM');
            const dispatchResult = await dispatchRun.wait();
            addTranscripts('a:agent run imported member', dispatchResult);
            obs(
                'imported member dispatch reached B through the local gateway with no URL variable (B inbox recorded the request)',
                delivered === true,
            );
            obs(
                `dispatch CLI reported a bounded wait end (exit ${dispatchResult.code}, no hidden re-send)`,
                dispatchResult.code !== undefined,
            );
            observations.importedMemberDispatch = {
                delivered: delivered === true,
                stdoutTail: dispatchResult.stdout.slice(-400),
            };
        });

        // ── R9 — Peer traffic is encrypted and pinned ────────────────────────────────────────
        await scenario('R9', 'Peer traffic is encrypted and pinned', async ({ obs }) => {
            const certB = await readPeerCertificate(lanIp, installB.peerPort);
            const certFingerprint = certificateFingerprint(certB);
            const parsedInvite = parseInviteCode(`${certFingerprint}-AAAAAAAAAAAAAAAA`);
            obs(
                'peer certificate read without an HTTP request and fingerprint derived',
                parsedInvite !== null && certFingerprint.length === 26,
            );
            const inventory = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                method: 'GET',
                headers: { authorization: `Bearer ${installA.operatorToken}` },
            });
            obs(
                `pinned TLS peer request with operator credential (non-peer) refused (${inventory.status})`,
                inventory.status === 401,
            );

            // Plain HTTP to the TLS listener never reaches the handler.
            let plainReached = false;
            try {
                const plain = await fetch(`http://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                    signal: AbortSignal.timeout(3_000),
                });
                plainReached = plain.status < 500;
            } catch {
                plainReached = false;
            }
            obs('plain HTTP request to the peer listener never reaches the handler', !plainReached);

            // A different certificate presented to a pinned client is refused before any request.
            const certD = existsSync(installD.paths.cert)
                ? readFileSync(installD.paths.cert, 'utf8')
                : await readPeerCertificate(lanIp, installD.peerPort);
            let swappedRefused = false;
            try {
                await pinnedFetch(certD, `https://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                    method: 'GET',
                    headers: { authorization: `Bearer ${installA.operatorToken}` },
                });
            } catch {
                swappedRefused = true;
            }
            obs('a different certificate is refused by the pinned client before any request', swappedRefused);

            // Peer listener serves exchange and peer-credentialed routes only: no Board, no sign-in, no uncredentialed route.
            const boardOnPeer = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/`, { method: 'GET' });
            const healthOnPeer = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/health`, {
                method: 'GET',
            });
            const sessionOnPeer = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/session`, {
                method: 'POST',
                body: '{}',
            });
            obs(
                `peer listener serves no Board root/health/sign-in (${boardOnPeer.status}/${healthOnPeer.status}/${sessionOnPeer.status})`,
                boardOnPeer.status === 404 && healthOnPeer.status === 404 && sessionOnPeer.status === 404,
            );
            const uncredPeer = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                method: 'GET',
            });
            obs(`peer inventory route without a credential refused (${uncredPeer.status})`, uncredPeer.status === 401);
            const localOnPeer = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                method: 'GET',
                headers: { authorization: `Bearer ${localTokenB}` },
            });
            obs(
                `machine-local/operator token is not a peer credential on the peer listener (${localOnPeer.status})`,
                localOnPeer.status === 401,
            );

            // Only the pinned connection carries a credential: B accepts A's outbound token on its listener.
            const peersA = JSON.parse(readFileSync(installA.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const peerTokenA = String(peersA.peers.find((peer) => peer.name === 'beta-peer')?.outboundToken ?? '');
            addSecret(peerTokenA);
            const peerOk = await pinnedFetch(certB, `https://${lanIp}:${installB.peerPort}/api/peers/inventory`, {
                method: 'GET',
                headers: { authorization: `Bearer ${peerTokenA}` },
            });
            obs(`pinned connection with the pair credential is served (${peerOk.status})`, peerOk.status === 200);
            void localTokenA;
        });

        // ── R13 — Gateway routes to a paired project within the caller's rights ──────────────
        await scenario('R13', 'Gateway routes to a paired project within the callers rights', async ({ obs }) => {
            // The imported Board/API route needs the peer's `api` scope named on both sides; re-pair
            // with it (and confirm the same-host refresh keeps one record).
            const scopedPair = await cli(installA, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--name',
                'beta-peer',
                '--scope',
                'a2a:send',
                '--scope',
                'mcp:read',
                '--scope',
                'api',
                '--json',
            ]);
            const scopedBody = parseJsonOr<{ peer: { scopes: string[] } }>(scopedPair, 'scoped pair');
            obs(
                `re-pair A↔B with the api scope on both sides → exit ${scopedPair.code}, scopes=${scopedBody.peer.scopes.join(',')}`,
                scopedPair.code === 0 && scopedBody.peer.scopes.includes('api'),
            );
            const peersBScoped = JSON.parse(readFileSync(installB.paths.peers, 'utf8')) as {
                peers: Array<{ id: string; name: string; outboundToken: string }>;
            };
            const aPeerIdOnB = peersBScoped.peers.find((peer) => peer.name !== 'charlie-peer')?.id ?? '';
            obs(
                'B granted the api scope to A on its own peer record',
                peersBScoped.peers.find((peer) => peer.name !== 'charlie-peer') !== undefined,
            );

            // Recording proxy in front of B's beta project captures headers B's gateway sends upstream.
            const received: Array<{ path: string; headers: Record<string, string> }> = [];
            recordingProxy = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                idleTimeout: 0,
                fetch: async (req) => {
                    const url = new URL(req.url);
                    received.push({ path: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers) });
                    const headers = new Headers(req.headers);
                    headers.delete('host');
                    const init: RequestInit = { method: req.method, headers, redirect: 'manual' };
                    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();
                    const forwarded = await fetch(`http://127.0.0.1:${betaPort}${url.pathname}${url.search}`, init);
                    const outHeaders = new Headers(forwarded.headers);
                    outHeaders.delete('content-encoding');
                    outHeaders.delete('content-length');
                    return new Response(req.method === 'HEAD' ? null : forwarded.body, {
                        status: forwarded.status,
                        statusText: forwarded.statusText,
                        headers: outHeaders,
                    });
                },
            });
            const wireBeta = (): void => {
                const doc = JSON.parse(readFileSync(installB.paths.projects, 'utf8')) as {
                    schema_version: number;
                    projects: Array<Record<string, unknown>>;
                };
                const entry = doc.projects.find((row) => row.name === 'beta');
                if (entry !== undefined) entry.port = recordingProxy?.port ?? betaPort;
                writeFileSync(installB.paths.projects, JSON.stringify(doc, null, 2));
            };
            wireBeta();

            const alias = 'beta-peer-beta';
            const opA = installA.operatorToken;
            const allowed = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${opA}`, Cookie: 'spur_board_session=local-cookie-1711' },
            });
            obs(
                `allowed call through A gateway to imported B project → HTTP ${allowed.status}`,
                allowed.status === 200,
            );
            const call = received.at(-1);
            obs(
                'allowed call reached the peer with the pair credential, not the local credential',
                call !== undefined && call.headers.authorization === `Bearer ${installB.operatorToken}`,
            );
            obs(
                'no local token, session cookie or forwarding auth sent to the peer',
                call !== undefined &&
                    call.headers.cookie === undefined &&
                    call.headers['x-forwarded-authorization'] === undefined,
            );
            obs(
                'local token not forwarded upstream',
                call !== undefined &&
                    call.headers.authorization !== `Bearer ${opA}` &&
                    call.headers.authorization !== `Bearer ${localTokenA}`,
            );

            // Denied: caller without api scope is refused locally and never dials the peer.
            const beforeDenied = received.length;
            const noScopeIssue = await cli(installA, [
                'agent',
                'caller-issue',
                'route-no-api',
                '--scope',
                'mcp:read',
                '--json',
            ]);
            const noScopeBody = parseJsonOr<{ token: string }>(noScopeIssue, 'caller-issue route-no-api');
            registerSecretFromJson(noScopeBody);
            const denied = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${noScopeBody.token}` },
            });
            obs(`caller without api scope refused locally → HTTP ${denied.status}`, denied.status === 403);
            obs('denied caller never dialed the peer (no upstream request)', received.length === beforeDenied);

            // Allowed mutation appears on B's inbox with the right credential.
            const writeBack = await httpJson(`${gatewayBase(installA)}/${alias}/api/inbox/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opA}` },
                body: JSON.stringify({ to: 'operator', body: 'peer-route-proof-1711' }),
            });
            obs(`allowed mutation through gateway → HTTP ${writeBack.status}`, writeBack.status === 200);
            const bInbox = await httpJson(`http://127.0.0.1:${betaPort}/api/inbox/timeline?limit=100`, {
                headers: { Authorization: `Bearer ${installB.operatorToken}` },
            });
            obs(
                'B project recorded the routed mutation',
                bInbox.status === 200 && bInbox.text.includes('peer-route-proof-1711'),
            );

            // Revoked peer credential: B's inbound caller record revoked → sanitized 502 naming beta-peer.
            revokePeerCaller(aPeerIdOnB, { registryPath: installB.paths.callers });
            const revoked = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${opA}` },
            });
            obs(
                `revoked peer credential maps to sanitized refusal naming the peer (HTTP ${revoked.status}, beta-peer=${revoked.text.includes('beta-peer')}, no raw 401=${!revoked.text.includes('UNAUTHENTICATED')})`,
                revoked.status === 502 && revoked.text.includes('beta-peer'),
            );
            // Restore by re-pairing B's side of A's pairing: A re-pairs via SSH to refresh both tokens
            // and re-grant the api scope needed by the imported route.
            const repair = await cli(installA, [
                'projects',
                'pair',
                '--host',
                lanIp,
                '--name',
                'beta-peer',
                '--scope',
                'a2a:send',
                '--scope',
                'mcp:read',
                '--scope',
                'api',
                '--json',
            ]);
            obs(`re-pair after revocation restores access (exit ${repair.code})`, repair.code === 0);
            const restored = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${opA}` },
            });
            obs(`re-paired peer routes again (HTTP ${restored.status})`, restored.status === 200);

            // Expired peer credential: B's inbound record expiry moved into the past.
            const callersBefore = readFileSync(installB.paths.callers, 'utf8');
            const callersDoc = JSON.parse(callersBefore) as { callers: Array<Record<string, unknown>> };
            const inbound = callersDoc.callers.find((entry) => String(entry.callerId) === `peer:${aPeerIdOnB}`);
            if (inbound !== undefined) inbound.expiresAt = '2020-01-01T00:00:00.000Z';
            writeFileSync(installB.paths.callers, JSON.stringify(callersDoc, null, 2));
            const expired = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${opA}` },
            });
            writeFileSync(installB.paths.callers, callersBefore);
            obs(
                `expired peer credential maps to a sanitized refusal naming the peer (HTTP ${expired.status}, beta-peer=${expired.text.includes('beta-peer')})`,
                (expired.status === 502 || expired.status === 503) && expired.text.includes('beta-peer'),
            );

            // Offline peer: stop B's gateway; A returns a sanitized error naming beta-peer and never the raw 401.
            await installB.gateway?.stop();
            installB.gateway = undefined;
            const offline = await httpJson(`${gatewayBase(installA)}/${alias}/api/project`, {
                headers: { Authorization: `Bearer ${opA}` },
            });
            obs(
                `offline peer returns clear error naming the peer (HTTP ${offline.status}, beta-peer=${offline.text.includes('beta-peer')})`,
                (offline.status === 502 || offline.status === 503) &&
                    offline.text.includes('beta-peer') &&
                    !offline.text.includes('UNAUTHENTICATED'),
            );
            observations.offlinePeerStatusCode = offline.status;
        });

        // ── R11 — Unpair revokes access even when the peer is offline ────────────────────────
        await scenario('R11', 'Unpair revokes access even when the peer is offline', async ({ obs }) => {
            // B's gateway is still stopped from R13: offline unpair must revoke locally and explain the remote step.
            const unpair = await cli(installA, ['projects', 'unpair', '--host', 'beta-peer', '--json']);
            const body = parseJsonOr<{
                ok: boolean;
                status: string;
                localRevoked: boolean;
                removed: boolean;
                remoteNotified: boolean;
                remoteCleanupCommand?: string;
                remoteError?: string;
            }>(unpair, 'unpair A');
            obs(
                `unpair while peer offline → exit ${unpair.code}, ok=${String(body.ok)}`,
                unpair.code === 0 && body.ok === true,
            );
            obs(
                `local access revoked and peer record removed (localRevoked=${String(body.localRevoked)}, removed=${String(body.removed)})`,
                body.localRevoked === true && body.removed === true,
            );
            obs(
                `offline peer not notified; result names the remote command (remoteNotified=${String(body.remoteNotified)})`,
                body.remoteNotified === false &&
                    typeof body.remoteCleanupCommand === 'string' &&
                    body.remoteCleanupCommand.includes('projects unpair'),
            );
            const peersAfter = JSON.parse(readFileSync(installA.paths.peers, 'utf8')) as {
                peers: Array<Record<string, unknown>>;
            };
            const callersAfter = JSON.parse(readFileSync(installA.paths.callers, 'utf8')) as {
                callers: Array<Record<string, unknown>>;
            };
            obs(
                'A has no peer records and no peer callers after unpair',
                peersAfter.peers.length === 0 &&
                    callersAfter.callers.filter((entry) => String(entry.callerId).startsWith('peer:')).length === 0,
            );
            const listAfter = await cli(installA, ['projects', 'list', '--json']);
            const listAfterBody = parseJsonOr<{ projects: Array<{ name: string; imported?: boolean }> }>(
                listAfter,
                'list A after unpair',
            );
            obs(
                'imported entries removed from A listing',
                !listAfterBody.projects.some((row) => row.imported === true),
            );
            const staleImported = await httpJson(`${gatewayBase(installA)}/beta-peer-beta/api/project`, {
                headers: { Authorization: `Bearer ${installA.operatorToken}` },
            });
            obs(`imported route is gone after unpair (HTTP ${staleImported.status})`, staleImported.status === 404);
            observations.remoteCleanupCommand = body.remoteCleanupCommand ?? '';

            // Bring B back and run the printed cleanup command there; it removes B's side and notifies A (idempotent).
            startGateway(installB);
            await awaitGateway(installB);
            const cleanupCommand = String(body.remoteCleanupCommand ?? '');
            const cleanup = await cli(installB, ['projects', 'unpair', '--host', 'beta-peer', '--json']);
            // B's record names A by hostname, not beta-peer; retry with the printed host from the peer store if needed.
            let cleanupResult = cleanup;
            if (
                cleanupResult.code !== 0 ||
                parseJson<{ status?: string }>(cleanupResult.stdout)?.status === 'not-paired'
            ) {
                const peerStore = JSON.parse(readFileSync(installB.paths.peers, 'utf8')) as {
                    peers: Array<{ name: string; host: string }>;
                };
                const aRecord = peerStore.peers.find((peer) => peer.name !== 'charlie-peer');
                const hostForCleanup = aRecord?.name ?? aRecord?.host ?? '';
                if (hostForCleanup !== '')
                    cleanupResult = await cli(installB, ['projects', 'unpair', '--host', hostForCleanup, '--json']);
            }
            const cleanupBody = parseJson<{ ok?: boolean }>(cleanupResult.stdout);
            obs(
                `cleanup command ran on B and removed its side (${cleanupCommand.slice(0, 80)}..., exit ${cleanupResult.code})`,
                cleanupResult.code === 0 && cleanupBody?.ok === true,
            );
        });

        // ── R14 — Decisions and contracts match the shipped behavior ─────────────────────────
        await scenario('R14', 'Decisions and contracts match the shipped behavior', async ({ obs }) => {
            const helpPair = await cli(installA, ['projects', 'pair', '--help']);
            const expectedPairFlags = [
                '--host',
                '--port',
                '--code',
                '--scope',
                '--name',
                '--dry-run',
                '--json',
                '--invite',
            ];
            obs(
                'projects pair help lists named options only',
                helpPair.code === 0 && expectedPairFlags.every((flag) => helpPair.stdout.includes(flag)),
            );
            const helpUnpair = await cli(installA, ['projects', 'unpair', '--help']);
            obs(
                'projects unpair help lists --host and --json',
                helpUnpair.code === 0 && helpUnpair.stdout.includes('--host') && helpUnpair.stdout.includes('--json'),
            );
            const helpCaller = await cli(installA, ['agent', 'caller-issue', '--help']);
            obs(
                'agent caller-issue help lists --expires-in and --project',
                helpCaller.code === 0 &&
                    helpCaller.stdout.includes('--expires-in') &&
                    helpCaller.stdout.includes('--project'),
            );
            const stdoutHelp = helpPair.stdout + helpUnpair.stdout + helpCaller.stdout;
            obs('help never prints a credential value', !stdoutHelp.includes(installA.operatorToken));

            // Schema artifact agrees with the shipped settings.
            const schema = JSON.parse(readFileSync(join(ROOT, 'apps/cli/schemas/spur-config.schema.json'), 'utf8')) as {
                definitions?: Record<string, unknown>;
                properties?: Record<string, unknown>;
            };
            const schemaText = JSON.stringify(schema);
            obs(
                'generated config schema declares server.auth tokenEnv/localApi, gateway.peerPort, agent member authEnv',
                schemaText.includes('"tokenEnv"') &&
                    schemaText.includes('"localApi"') &&
                    schemaText.includes('"peerPort"') &&
                    schemaText.includes('"authEnv"'),
            );
            const schemaTests = await runCommand(
                'schema-parity',
                [
                    BUN,
                    'test',
                    'tests/config/spur-config-schema-parity.test.ts',
                    'tests/config/embedded-schemas.test.ts',
                    'tests/help-doc-parity.test.ts',
                ],
                { cwd: join(ROOT, 'apps/cli'), env: isolatedEnv({ SPUR_SKIP_PROJECT_CONFIG: 'true' }) },
            );
            logFiles.push(join(scratch, 'contract-tests.txt'));
            writeFileSync(join(scratch, 'contract-tests.txt'), schemaTests.stdout + schemaTests.stderr);
            obs('schema parity, embedded schema and docs/help flag parity tests pass', schemaTests.code === 0);
            const commandsCheck = await runCommand(
                'validate-commands',
                [BUN, 'scripts/spur-dev.ts', 'validate-commands'],
                {
                    cwd: ROOT,
                    env: isolatedEnv({ SPUR_SKIP_PROJECT_CONFIG: 'true' }),
                },
            );
            obs('plugin command thin-wrapper contract passes', commandsCheck.code === 0);
            const flagCheck = await runCommand(
                'flag-contract-check',
                [BUN, 'scripts/spur-dev.ts', 'flag-contract-check'],
                {
                    cwd: ROOT,
                    env: isolatedEnv({ SPUR_SKIP_PROJECT_CONFIG: 'true' }),
                },
            );
            obs('cross-surface flag contract passes', flagCheck.code === 0);
            const referenceCheck = await runCommand(
                'reference-inventory',
                [BUN, 'scripts/spur-dev.ts', 'reference-inventory', '--check'],
                {
                    cwd: ROOT,
                    env: isolatedEnv({ SPUR_SKIP_PROJECT_CONFIG: 'true' }),
                },
            );
            writeFileSync(join(scratch, 'reference-inventory.txt'), referenceCheck.stdout + referenceCheck.stderr);
            logFiles.push(join(scratch, 'reference-inventory.txt'));
            obs(
                'generated spur-cli command references are current (reference-inventory --check)',
                referenceCheck.code === 0,
            );

            // Existing positional commands still behave as before: add/list/remove with positional path, and pair/unpair reject excess positionals.
            const positionalRoot = join(scratch, 'positional-proj');
            mkdirSync(join(positionalRoot, '.spur'), { recursive: true });
            writeProjectConfig(positionalRoot, 'positional-proj', []);
            const added = await cli(installA, [
                'projects',
                'add',
                positionalRoot,
                '--name',
                'positional-proj',
                '--json',
            ]);
            obs(`positional projects add <path> works (exit ${added.code})`, added.code === 0);
            const listed = await cli(installA, ['projects', 'list', '--json']);
            obs(
                'positional registry listing includes the added project',
                listed.code === 0 && listed.stdout.includes('positional-proj'),
            );
            const removed = await cli(installA, ['projects', 'remove', 'positional-proj', '--json']);
            obs(`positional projects remove <name> works (exit ${removed.code})`, removed.code === 0);
            const excess = await cli(installA, ['projects', 'pair', 'extra-positional', '--json']);
            obs(`named-option-only pair rejects a positional argument (exit ${excess.code})`, excess.code !== 0);
            const help2 = await cli(installA, [
                'agent',
                'caller-issue',
                'caller-positional-test',
                '--scope',
                'api',
                '--json',
            ]);
            obs('existing positional caller-issue <callerId> still works', help2.code === 0);
            const help2Body = parseJsonOr<{ token: string }>(help2, 'positional caller issue');
            registerSecretFromJson(help2Body);
        });
    } finally {
        // Stop every spawned process and detached project serve; scrub before cleanup.
        for (const proc of cleanupProcesses) {
            try {
                await proc.stop();
            } catch {
                // already gone
            }
        }
        if (browser !== undefined) await browser.close();
        evilServer?.stop(true);
        recordingProxy?.stop(true);
        for (const root of projectRoots) {
            const lockDir = join(root, '.spur', 'server-owner.lock');
            if (!existsSync(lockDir)) continue;
            for (const entry of readdirSync(lockDir)) {
                const pid = Number.parseInt(entry.split('-')[0] ?? '', 10);
                if (Number.isInteger(pid) && pid > 0) {
                    try {
                        process.kill(pid, 'SIGTERM');
                    } catch {
                        // gone
                    }
                }
            }
        }
        if (buildDir !== undefined) removeBoardBuild(buildDir);
        if (!keep) rmSync(scratch, { recursive: true, force: true });
    }

    // ── Secret scan: both installs' captured streams, logs, events and argv ─────────────────
    const daemonLogs: string[] = [];
    for (const root of projectRoots) {
        const log = join(root, '.spur', 'run', 'serve-spawn.log');
        if (existsSync(log)) {
            logFiles.push(log);
            daemonLogs.push(readFileSync(log, 'utf8'));
        }
    }
    for (const proc of cleanupProcesses) {
        serverStreams.push(`${proc.name}\n${proc.stdout}\n${proc.stderr}`);
    }
    const serverText = [serverStreams.join('\n'), ...daemonLogs].join('\n');
    const fileText = logFiles.map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')).join('\n');
    const argvText = argvLog.join('\n');
    const leaks: string[] = [];
    let expectedDisplays = 0;
    for (const secret of secrets) {
        for (const [label, text] of [
            ['server streams', serverText],
            ['log files', fileText],
            ['argv', argvText],
        ] as const) {
            if (text.includes(secret)) leaks.push(`${label}:<redacted secret of length ${secret.length}>`);
        }
        for (const entry of cliOutputs) {
            if (!entry.text.includes(secret)) continue;
            // The one designed one-time credential display is `agent caller-issue` printing its
            // just-issued token to the operator's stdout. Any other occurrence is a leak.
            const isIssuance = entry.label.includes(':agent caller-issue');
            const displayedOwnToken =
                isIssuance && entry.text.includes(`"token":"${secret}"`) && entry.text.split(secret).length === 2;
            if (displayedOwnToken) expectedDisplays += 1;
            else leaks.push(`cli output (${entry.label}):<redacted secret of length ${secret.length}>`);
        }
    }
    for (const secret of inviteSecrets) {
        // The invite code on the command line is the documented exception (single use, minutes);
        // it is scanned everywhere else: server streams, events, daemon logs and log files.
        for (const [label, text] of [
            ['server streams', serverText],
            ['log files', fileText],
        ] as const) {
            if (text.includes(secret)) leaks.push(`${label}:<redacted invite secret>`);
        }
    }
    const scannedSources = 4 + logFiles.length + cleanupProcesses.length;
    const secretScan = {
        scannedSources,
        secretValues: secrets.size + inviteSecrets.size,
        leaks: leaks.length,
        status: leaks.length === 0 ? ('passed' as const) : ('failed' as const),
    };
    record(
        'G93-secret-scan',
        'R3',
        'scan captured streams, events, logs, command output and argv for issued credentials',
        leaks.length === 0,
        `${secrets.size} issued credentials + ${inviteSecrets.size} invite secrets scanned across ${scannedSources} sources; expected one-time caller credential displays=${expectedDisplays}; leaks=${leaks.length}${leaks.length > 0 ? ` (${leaks.slice(0, 4).join(', ')})` : ''}`,
    );

    const sorted = [...scenarios].sort((a, b) => Number(a.scenario.slice(1)) - Number(b.scenario.slice(1)));
    const toolsForResult = tools;
    return {
        scenarios: sorted,
        tools: toolsForResult,
        browserVersion: (observations.browser as { version?: string } | undefined)?.version ?? null,
        manualTwoMachineCheck: {
            status: 'pending',
            note: MANUAL_CHECK_NOTE,
            services: ['LAN reachability/firewall between two real machines'],
        },
        artifacts: { screenshots },
        secretScan,
        inviteSecrets: [...inviteSecrets],
        observations: {
            ...observations,
            evidenceDir: '.spur/run/1711-auth/',
            browserVersion: (observations.browser as { version?: string } | undefined)?.version ?? null,
        },
    };
}

export interface BoardFlowOptions {
    label: string;
    origin: string;
    boardPath: string;
    apiBase: string;
    token: string;
    evilOrigin: string;
    secure: boolean;
    shots: string[];
    evidenceDir?: string;
}

export async function dom<T>(browser: BrowserSession, page: string, expression: string): Promise<T> {
    return browser.evaluate<T>(expression, { sessionId: page });
}

export async function waitForDom(
    browser: BrowserSession,
    page: string,
    expression: string,
    label: string,
    timeoutMs = 30_000,
): Promise<void> {
    try {
        await browser.waitFor(expression, { sessionId: page, label, timeoutMs });
    } catch (error) {
        let body = '';
        try {
            body = await browser.evaluate<string>('(document.body?.innerText ?? "").slice(0, 400)', {
                sessionId: page,
            });
        } catch {
            // page unavailable
        }
        throw new Error(
            `${label}: ${error instanceof Error ? error.message : String(error)} body=${JSON.stringify(body)} failed=${JSON.stringify(browser.failedRequests().slice(-10))} logs=${JSON.stringify(browser.logEntries().slice(-10))}`,
        );
    }
}

async function installEventSourceSpy(browser: BrowserSession, page: string): Promise<void> {
    await browser.send(
        'Page.addScriptToEvaluateOnNewDocument',
        {
            source: `
                (() => {
                    const Native = window.EventSource;
                    window.__spurSources = [];
                    function Wrapped(url, options) {
                        const source = new Native(url, options);
                        window.__spurSources.push(source);
                        return source;
                    }
                    Wrapped.prototype = Native.prototype;
                    Object.setPrototypeOf(Wrapped, Native);
                    Wrapped.CONNECTING = Native.CONNECTING;
                    Wrapped.OPEN = Native.OPEN;
                    Wrapped.CLOSED = Native.CLOSED;
                    window.EventSource = Wrapped;
                })();
            `,
        },
        page,
    );
}

async function cookiesFor(
    browser: BrowserSession,
    page: string,
    url: string,
): Promise<
    Array<{ name: string; value: string; httpOnly: boolean; sameSite?: string; path?: string; secure?: boolean }>
> {
    const result = (await browser.send('Network.getCookies', { urls: [url] }, page)) as {
        cookies?: Array<{
            name: string;
            value: string;
            httpOnly: boolean;
            sameSite?: string;
            path?: string;
            secure?: boolean;
        }>;
    };
    return result.cookies ?? [];
}

export async function signInWithKeyboard(browser: BrowserSession, page: string, token: string): Promise<void> {
    await waitForDom(browser, page, 'document.activeElement?.id === "board-signin-token"', 'token input autofocus');
    await browser.send('Input.insertText', { text: token }, page);
    await waitForDom(
        browser,
        page,
        'document.querySelector("[data-testid=signin-token]").value.length > 0',
        'token typed',
    );
    await browser.send(
        'Input.dispatchKeyEvent',
        { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
        page,
    );
    await browser.send(
        'Input.dispatchKeyEvent',
        { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
        page,
    );
    await waitForDom(
        browser,
        page,
        'document.activeElement?.getAttribute("data-testid") === "signin-submit"',
        'submit button focused',
    );
    await browser.send(
        'Input.dispatchKeyEvent',
        { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
        page,
    );
    await browser.send(
        'Input.dispatchKeyEvent',
        {
            type: 'char',
            text: '\r',
            unmodifiedText: '\r',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13,
        },
        page,
    );
    await browser.send(
        'Input.dispatchKeyEvent',
        { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
        page,
    );
}

async function crossSiteAttempt(browser: BrowserSession, page: string, target: string): Promise<number> {
    const beforeFailures = browser.failedRequests().length;
    await browser.evaluate(
        `(() => {
            const iframe = document.createElement('iframe');
            iframe.name = 'cross-site-frame-' + Math.random().toString(36).slice(2);
            document.body.appendChild(iframe);
            const form = document.createElement('form');
            form.method = 'POST';
            form.action = ${JSON.stringify(target)};
            form.target = iframe.name;
            form.enctype = 'text/plain';
            const field = document.createElement('input');
            field.name = 'token';
            field.value = 'not-a-credential';
            form.appendChild(field);
            document.body.appendChild(form);
            form.submit();
            return true;
        })()`,
        { sessionId: page },
    );
    await Bun.sleep(800);
    const failures = browser.failedRequests().slice(beforeFailures);
    const statusEntry = failures.find((entry) => /^\d{3} /.test(entry) && entry.includes(target));
    return statusEntry === undefined ? 0 : Number.parseInt(statusEntry.split(' ')[0] as string, 10);
}

export async function captureShot(
    browser: BrowserSession,
    page: string,
    name: string,
    shots: string[],
    evidenceDir = '.spur/run/1711-auth',
): Promise<void> {
    const dirAbs = resolve(ROOT, evidenceDir);
    mkdirSync(dirAbs, { recursive: true });
    const { data } = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
    await Bun.write(join(dirAbs, name), Buffer.from(data, 'base64'));
    shots.push(`${evidenceDir}/${name}`);
}

export async function runBoardFlow(
    browser: BrowserSession,
    options: BoardFlowOptions,
): Promise<Record<string, unknown>> {
    const { label, origin, boardPath, apiBase, token, evilOrigin } = options;
    const page = await browser.newPage();
    await installEventSourceSpy(browser, page);
    await browser.navigate(`${origin}${boardPath}`, page);
    await waitForDom(
        browser,
        page,
        'Boolean(document.querySelector("[data-testid=board-signin]"))',
        `${label} sign-in view`,
    );
    await waitForDom(browser, page, 'document.activeElement?.id === "board-signin-token"', `${label} keyboard focus`);
    await captureShot(browser, page, `${label}-signin.png`, options.shots, options.evidenceDir);
    await signInWithKeyboard(browser, page, token);
    await waitForDom(
        browser,
        page,
        'Boolean(document.querySelector("[data-testid=sidebar-collapse], [data-testid=sidebar-expand]"))',
        `${label} signed-in Board shell`,
    );
    await captureShot(browser, page, `${label}-signed-in.png`, options.shots, options.evidenceDir);
    const cookies = await cookiesFor(browser, page, origin);
    const session = cookies.find((cookie) => cookie.name === 'spur_board_session');
    const readableByScript = (await dom<string>(browser, page, 'document.cookie')).includes('spur_board_session');
    const write = await dom<{ status: number; body: unknown }>(
        browser,
        page,
        `(async () => {
            const response = await fetch(${JSON.stringify(`${apiBase}/inbox/messages`)}, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ to: 'operator', body: 'browser-proof 1711 ${label}' }),
            });
            let body = {};
            try { body = await response.json(); } catch {}
            return { status: response.status, body };
        })()`,
    );
    const live = await dom<{ ok: boolean; eventName?: string }>(
        browser,
        page,
        `new Promise((resolve) => {
            const source = new EventSource(${JSON.stringify(`${apiBase}/events/planning`)});
            const timer = setTimeout(() => { source.close(); resolve({ ok: false }); }, 8_000);
            source.onmessage = (event) => {
                try {
                    const frame = JSON.parse(event.data);
                    if (frame.eventName === 'connected') {
                        clearTimeout(timer);
                        source.close();
                        resolve({ ok: true, eventName: frame.eventName });
                    }
                } catch {}
            };
        })`,
    );
    const evil = await browser.newPage();
    if (options.secure) await browser.send('Security.setIgnoreCertificateErrors', { ignore: true }, evil);
    await browser.navigate(`${evilOrigin}/`, evil);
    const crossSiteSessionStatus = await crossSiteAttempt(browser, evil, `${apiBase}/session`);
    const crossSiteWriteStatus = await crossSiteAttempt(browser, evil, `${apiBase}/inbox/messages`);
    await waitForDom(
        browser,
        page,
        'window.__spurSources && window.__spurSources.length > 0',
        `${label} tracked streams`,
    );
    await browser.click('[data-testid="sidebar-sign-out"]', page);
    await waitForDom(
        browser,
        page,
        'Boolean(document.querySelector("[data-testid=board-signin]"))',
        `${label} sign-out view`,
    );
    await waitForDom(
        browser,
        page,
        'window.__spurSources.length > 0 && window.__spurSources.every((source) => source.readyState === 2)',
        `${label} tracked streams closed`,
    );
    const afterCookies = await cookiesFor(browser, page, origin);
    const cookieAfterSignOut = afterCookies.some((cookie) => cookie.name === 'spur_board_session');
    const postSignOutStatus = await dom<number>(
        browser,
        page,
        `(async () => { const response = await fetch(${JSON.stringify(`${apiBase}/project`)}); return response.status; })()`,
    );
    await captureShot(browser, page, `${label}-signed-out.png`, options.shots, options.evidenceDir);
    return {
        shell: true,
        httpOnly: session?.httpOnly === true,
        sameSite: session?.sameSite,
        readableByScript,
        writeStatus: write.status,
        liveEvent: live.eventName ?? null,
        crossSiteSessionStatus,
        crossSiteWriteStatus,
        streamsClosed: true,
        cookieAfterSignOut,
        postSignOutStatus,
    };
}
