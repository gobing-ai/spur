/**
 * G94 auth-retirement integrated lane for `bun run a2a-two-install-e2e` (task 1714).
 *
 * Runs isolated synthetic installs with real Spur gateway/project processes, real startup
 * refusals for every retired YAML key and environment selector, a real isolated fleet receiver,
 * and a real browser over the direct and gateway Board/Settings routes. Per-scenario outcomes
 * and sanitized observations feed `docs/reports/g94-auth-retirement-e2e-receipt.json`; screenshots
 * land under `.spur/run/1714-auth/`. Every issued credential is scanned out before a receipt exists.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { A2aHttpClient, normalizeProjectPath } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import { buildBoardToTemp, removeBoardBuild } from '../../apps/web/tests/test-helpers/board-build';
import { availableBrowserBinary, type BrowserSession, launchBrowser } from '../../apps/web/tests/test-helpers/cdp';
import {
    captureShot,
    dom,
    freePort,
    httpJson,
    linkBoard,
    runBoardFlow,
    signInWithKeyboard,
    waitForDom,
    writeProjectConfig,
} from './peer-auth-lane';
import { CapturedProcess, isolatedEnv, parseJson, runCommand, waitForHealth } from './peer-auth-lane-harness';

const ROOT = resolve(import.meta.dir, '../..');
const BUN = process.execPath;
const CLI = join(ROOT, 'apps/cli/src/index.ts');
const ARTIFACT_REL = '.spur/run/1714-auth';
const ARTIFACT_DIR = resolve(ROOT, ARTIFACT_REL);

const RETIRED_KEYS = [
    'server.mcp.authEnv',
    'server.a2a.authEnv',
    'server.mcp.allowUnauthenticated',
    'server.a2a.allowUnauthenticated',
    'server.allowUnauthenticatedApi',
] as const;

export interface G94ScenarioOutcome {
    scenario: string;
    requirement: string;
    title: string;
    status: 'passed' | 'failed' | 'pending';
    observations: string[];
}

export interface G94LaneResult {
    scenarios: G94ScenarioOutcome[];
    tools: Record<string, string>;
    browserVersion: string | null;
    artifacts: { screenshots: string[] };
    secretScan: { scannedSources: number; secretValues: number; leaks: number; status: 'passed' | 'failed' };
    observations: Record<string, unknown>;
    releasePrerequisite: Record<string, unknown>;
    /** Values used only by the outer receipt scan; never serialized. */
    receiptSecrets: string[];
}

export interface G94LaneOptions {
    record: (step: string, requirement: string, command: string, passed: boolean, evidence: string) => void;
    keep: boolean;
}

interface Install {
    key: string;
    home: string;
    gatewayCwd: string;
    gatewayPort: number;
    gatewayHost: string;
    tokenEnv: string;
    operatorToken: string;
    localApi?: 'warn' | 'require';
    extraEnv: Record<string, string>;
    paths: { projects: string; callers: string; events: string; localToken: string };
}

interface RunBoundedResult {
    code: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
}

function lanIpAddress(): string {
    for (const entries of Object.values(networkInterfaces())) {
        for (const entry of entries ?? []) {
            if (entry.family === 'IPv4' && !entry.internal) return entry.address;
        }
    }
    return '127.0.0.1';
}

function envForInstall(install: Install, extra: Record<string, string> = {}): Record<string, string> {
    return isolatedEnv({
        HOME: install.home,
        SPUR_GATEWAY_PORT: String(install.gatewayPort),
        SPUR_PROJECTS_FILE: install.paths.projects,
        SPUR_CALLERS_FILE: install.paths.callers,
        SPUR_GATEWAY_EVENT_LOG: install.paths.events,
        SPUR_AUTH_TOKEN_ENV: install.tokenEnv,
        [install.tokenEnv]: install.operatorToken,
        SPUR_TELEMETRY_ENABLED: '0',
        ...install.extraEnv,
        ...extra,
    });
}

async function runBounded(
    name: string,
    cmd: string[],
    cwd: string,
    env: Record<string, string>,
    timeoutMs = 15_000,
): Promise<RunBoundedResult> {
    const proc = new CapturedProcess(name, cmd, { cwd, env });
    let timedOut = false;
    const result = await Promise.race([
        proc.wait().then((value) => ({ ...value, timedOut: false })),
        Bun.sleep(timeoutMs).then(async () => {
            timedOut = true;
            proc.child.kill('SIGKILL');
            await proc.wait();
            return { code: -1, stdout: proc.stdout.trim(), stderr: proc.stderr.trim(), timedOut };
        }),
    ]);
    return result;
}

async function portAnswering(port: number, host = '127.0.0.1'): Promise<boolean> {
    try {
        await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(600) });
        return true;
    } catch {
        return false;
    }
}

async function streamProbe(
    url: string,
    headers: Record<string, string> = {},
): Promise<{ status: number; contentType: string }> {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(4_000) });
    const status = response.status;
    const contentType = response.headers.get('content-type') ?? '';
    if (response.body !== null) {
        const reader = response.body.getReader();
        await Promise.race([reader.read().catch(() => undefined), Bun.sleep(300)]);
        await reader.cancel().catch(() => undefined);
    }
    return { status, contentType };
}

function parseEvents(path: string): Array<Record<string, unknown>> {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
            const parsed = parseJson<Record<string, unknown>>(line);
            return parsed === null ? [] : [parsed];
        });
}

function countEvents(path: string, kind: string, name?: string): number {
    return parseEvents(path).filter((event) => event.kind === kind && (name === undefined || event.name === name))
        .length;
}

function makeInstall(
    scratch: string,
    key: string,
    opts: {
        gatewayPort: number;
        gatewayHost?: string;
        localApi?: 'warn' | 'require';
        tokenEnv: string;
        operatorToken: string;
        extraEnv?: Record<string, string>;
    },
): Install {
    const home = join(scratch, key);
    const gatewayCwd = join(home, 'main');
    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
    mkdirSync(join(gatewayCwd, '.spur'), { recursive: true });
    const install: Install = {
        key,
        home,
        gatewayCwd,
        gatewayPort: opts.gatewayPort,
        gatewayHost: opts.gatewayHost ?? '127.0.0.1',
        tokenEnv: opts.tokenEnv,
        operatorToken: opts.operatorToken,
        ...(opts.localApi === undefined ? {} : { localApi: opts.localApi }),
        extraEnv: opts.extraEnv ?? {},
        paths: {
            projects: join(home, 'projects.json'),
            callers: join(home, 'callers.json'),
            events: join(home, 'gateway.events.jsonl'),
            localToken: join(home, '.config', 'spur', 'local-token'),
        },
    };
    writeProjectConfig(gatewayCwd, `${key}-main`, [
        'server:',
        '  auth:',
        `    tokenEnv: ${opts.tokenEnv}`,
        ...(opts.localApi === undefined ? [] : [`    localApi: ${opts.localApi}`]),
        '  gateway:',
        `    port: ${opts.gatewayPort}`,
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

function writeRegistry(install: Install, entries: Array<{ name: string; path: string; port: number }>): void {
    writeFileSync(
        install.paths.projects,
        JSON.stringify({
            schema_version: 1,
            projects: entries.map((entry) => ({
                name: entry.name,
                path: normalizeProjectPath(entry.path),
                host: 'localhost',
                port: entry.port,
                prefix: `/${entry.name}`,
            })),
        }),
    );
}

async function waitForEventCount(
    path: string,
    kind: string,
    name: string,
    minCount: number,
    timeoutMs = 3_000,
): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    let count = countEvents(path, kind, name);
    while (count < minCount && Date.now() < deadline) {
        await Bun.sleep(50);
        count = countEvents(path, kind, name);
    }
    return count;
}

function readRegistry(
    install: Install,
): Array<{ name: string; path: string; host?: string; port: number; prefix?: string }> {
    try {
        const parsed = parseJson<{
            projects?: Array<{ name: string; path: string; host?: string; port: number; prefix?: string }>;
        }>(readFileSync(install.paths.projects, 'utf8'));
        return parsed?.projects ?? [];
    } catch {
        return [];
    }
}

function registryPort(install: Install, name: string): number {
    return readRegistry(install).find((entry) => entry.name === name)?.port ?? 0;
}

function writeProject(root: string, name: string, install: Install, lines: readonly string[] = []): void {
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeProjectConfig(root, name, [
        'server:',
        '  auth:',
        `    tokenEnv: ${install.tokenEnv}`,
        ...(install.localApi === undefined ? [] : [`    localApi: ${install.localApi}`]),
        ...lines,
    ]);
}

function startProcess(
    name: string,
    cmd: string[],
    cwd: string,
    env: Record<string, string>,
    cleanup: CapturedProcess[],
): CapturedProcess {
    const proc = new CapturedProcess(name, cmd, { cwd, env });
    cleanup.push(proc);
    return proc;
}

function gatewayBase(install: Install): string {
    return `http://${install.gatewayHost}:${install.gatewayPort}`;
}

async function startGateway(install: Install, cleanup: CapturedProcess[]): Promise<void> {
    startProcess(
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
            '--no-open',
            '--no-logo',
        ],
        install.gatewayCwd,
        envForInstall(install),
        cleanup,
    );
    if (!(await waitForHealth(`${gatewayBase(install)}/api/health`, 30_000))) {
        throw new Error(`gateway ${install.key} never became healthy`);
    }
}

async function startProjectProcess(
    name: string,
    root: string,
    port: number,
    host: string,
    install: Install,
    cleanup: CapturedProcess[],
    extraEnv: Record<string, string> = {},
): Promise<CapturedProcess> {
    const proc = startProcess(
        `project-${name}`,
        [BUN, CLI, 'self', 'serve', '--cwd', root, '--port', String(port), '--host', host, '--no-open', '--no-logo'],
        root,
        envForInstall(install, extraEnv),
        cleanup,
    );
    if (!(await waitForHealth(`http://${host}:${port}/api/health`, 30_000))) {
        throw new Error(`project ${name} never became healthy on ${host}:${port}`);
    }
    return proc;
}

async function issueCaller(install: Install, callerId: string, args: string[], secrets: Set<string>): Promise<string> {
    const result = await runCommand(
        `caller-${callerId}`,
        [BUN, CLI, 'agent', 'caller-issue', callerId, ...args, '--json'],
        { cwd: install.home, env: envForInstall(install) },
    );
    const body = parseJson<{ token?: string }>(result.stdout);
    if (result.code !== 0 || typeof body?.token !== 'string' || body.token === '') {
        throw new Error(
            `caller-issue ${callerId} failed: ${result.stdout.slice(0, 200)} ${result.stderr.slice(0, 200)}`,
        );
    }
    secrets.add(body.token);
    return body.token;
}

function cleanupRoots(roots: string[]): void {
    for (const root of roots) {
        const lockDir = join(root, '.spur', 'server-owner.lock');
        if (!existsSync(lockDir)) continue;
        for (const entry of readdirSync(lockDir)) {
            const pid = Number.parseInt(entry.split('-')[0] ?? '', 10);
            if (!Number.isInteger(pid) || pid <= 0) continue;
            try {
                process.kill(pid, 'SIGTERM');
            } catch {
                // gone
            }
        }
    }
}

async function stopAll(cleanups: CapturedProcess[], roots: string[]): Promise<void> {
    for (const proc of cleanups) {
        try {
            await proc.stop();
        } catch {
            // already gone
        }
    }
    cleanupRoots(roots);
}

export async function runG94AuthRetirementLane(options: G94LaneOptions): Promise<G94LaneResult> {
    const { record, keep } = options;
    const scratch = mkdtempSync(join(tmpdir(), 'spur-g94-lane-'));
    mkdirSync(ARTIFACT_DIR, { recursive: true });

    const secrets = new Set<string>();
    const observations: Record<string, unknown> = {};
    const screenshots: string[] = [];
    const scenarios: G94ScenarioOutcome[] = [];
    const scannedTexts: string[] = [];
    let buildDir: string | undefined;

    const addSecret = (value: string): void => {
        if (value.length >= 8) secrets.add(value);
    };
    const resources: { cleanup: CapturedProcess[]; roots: string[] } = { cleanup: [], roots: [] };

    const scenario = async (
        id: string,
        requirement: string,
        title: string,
        fn: (obs: (text: string, ok?: boolean) => void, outcome: G94ScenarioOutcome) => Promise<void>,
    ): Promise<void> => {
        const outcome: G94ScenarioOutcome = {
            scenario: id,
            requirement,
            title,
            status: 'passed',
            observations: [],
        };
        const obs = (text: string, ok = true): void => {
            outcome.observations.push(ok ? text : `FAILED: ${text}`);
            if (!ok) outcome.status = 'failed';
        };
        try {
            await fn(obs, outcome);
        } catch (error) {
            outcome.status = 'failed';
            outcome.observations.push(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
        }
        scenarios.push(outcome);
        record(
            `G94-${id}`,
            requirement,
            title,
            outcome.status !== 'failed',
            outcome.observations.join('; ').slice(0, 1600),
        );
    };

    let browser: BrowserSession | undefined;
    let evilServer: ReturnType<typeof Bun.serve> | undefined;
    let tools: Record<string, string> = {};
    let browserVersion: string | null = null;

    try {
        const a2aVersion = await runCommand('a2a-version', ['a2a', 'version'], {
            cwd: ROOT,
            env: isolatedEnv(),
        });
        tools = {
            bun: Bun.version,
            a2a: a2aVersion.stdout.split('\n')[0] ?? '',
            browser: availableBrowserBinary() ?? '',
            node: existsSync('/usr/bin/openssl')
                ? (
                      await runCommand('openssl-version', ['/usr/bin/openssl', 'version'], {
                          cwd: ROOT,
                          env: isolatedEnv(),
                      })
                  ).stdout
                : '',
        };
        if (tools.browser !== '') buildDir = await buildBoardToTemp();
        const lanIp = lanIpAddress();

        // ── R7 prerequisite: 1711 PASS + recorded G93 release evidence + migration materials ──
        await scenario('R7', 'R7', 'G94 starts after the G93 transition release', async (obs, outcome) => {
            const verdictPath = join(ROOT, '.spur/run/1711-verdict.json');
            const verdict = existsSync(verdictPath)
                ? parseJson<{ verdict?: string; wbs?: string }>(readFileSync(verdictPath, 'utf8'))
                : null;
            obs(
                `task 1711 verdict artifact retained (${verdictPath.replace(`${ROOT}/`, '')})`,
                existsSync(verdictPath),
            );
            obs('task 1711 verdict is PASS', verdict?.verdict === 'PASS' && verdict?.wbs === '1711');
            const taskDir = join(ROOT, 'docs/tasks6');
            const task1711 = readdirSync(taskDir).find((name) => name.startsWith('1711_'));
            const task1712 = readdirSync(taskDir).find((name) => name.startsWith('1712_'));
            const t1711 = task1711 === undefined ? '' : readFileSync(join(taskDir, task1711), 'utf8');
            const t1712 = task1712 === undefined ? '' : readFileSync(join(taskDir, task1712), 'utf8');
            obs('task 1711 file records done status', /status:\s*done/.test(t1711));
            obs(
                'task 1712 records the G93 release tag prerequisite',
                t1712.includes('1711') && /PENDING|pending/.test(t1712) && /release tag/i.test(t1712),
            );
            const git = async (args: string[]): Promise<string> => {
                const result = await runCommand('git-probe', ['git', ...args], { cwd: ROOT, env: isolatedEnv() });
                return result.code === 0 ? result.stdout.trim() : '';
            };
            const head = await git(['rev-parse', 'HEAD']);
            const branch = await git(['branch', '--show-current']);
            const latestTag = await git(['describe', '--tags', '--abbrev=0']);
            const taggedAtHead = await git(['tag', '--points-at', 'HEAD']);
            const tagLog = latestTag === '' ? '' : await git(['log', '-1', '--format=%H %cI', latestTag]);
            obs('release tree identity recorded (branch, HEAD, latest tag, tag commit)', true);
            const releaseTag: string | null = null;
            const shipped = false;
            obs(
                `shipped G93 warning release evidence is PENDING (unmet): latest tag ${latestTag || '(none)'} predates G93; HEAD ${head.slice(0, 12)} is ${taggedAtHead === '' ? 'not tagged' : `tagged ${taggedAtHead}`}; no published release provenance exists in docs/reports`,
                !shipped,
            );
            const installDoc = readFileSync(join(ROOT, 'docs/install.md'), 'utf8');
            const envDoc = readFileSync(join(ROOT, 'docs/help/environment_variables.md'), 'utf8');
            const exampleConfig = readFileSync(join(ROOT, 'config/config.example.yaml'), 'utf8');
            obs(
                'migration guidance names retired settings and unified replacements',
                installDoc.includes('G94 rejects') &&
                    installDoc.includes('server.auth.tokenEnv') &&
                    installDoc.includes('server.auth.localApi') &&
                    envDoc.includes('Retired in G94') &&
                    envDoc.includes('SPUR_MCP_AUTH_ENV') &&
                    exampleConfig.includes('G94 retired per-surface server auth settings'),
            );
            outcome.status = 'pending';
            outcome.observations.push(
                `release prerequisite status=PENDING (unmet): 1711 PASS verified; shipped G93 release tag=${releaseTag ?? 'PENDING'}; tag ancestry=${tagLog || '(none)'}; implementation readiness remains pending on this external release gate`,
            );
            observations.releasePrerequisite = {
                status: 'pending',
                satisfied: false,
                task1711: {
                    verdict: verdict?.verdict ?? 'absent',
                    source: '.spur/run/1711-verdict.json',
                    taskStatus: /status:\s*done/.test(t1711) ? 'done' : 'unknown',
                },
                recordedInTask1712: {
                    status: 'recorded-pending',
                    source: task1712 === undefined ? null : `docs/tasks6/${task1712}`,
                },
                shippedRelease: {
                    status: 'pending',
                    satisfied: false,
                    tag: releaseTag,
                    latestTag: latestTag || null,
                    latestTagCommit: tagLog || null,
                    branch: branch || null,
                    head: head || null,
                    taggedAtHead: taggedAtHead || null,
                    note: 'No release tag contains G93; a local tag alone would not prove shipment and no published-release provenance is present.',
                },
                migrationGuidance: {
                    docs: [
                        'docs/install.md',
                        'docs/help/environment_variables.md',
                        'config/config.example.yaml',
                        '.env.example',
                    ],
                    present: true,
                },
            };
        });

        // ── R1 default require matrix + real browser direct/gateway Board sessions ───────────
        await scenario('R1', 'R1', 'Local API credentials are required by default', async (obs) => {
            const cleanup: CapturedProcess[] = [];
            const roots: string[] = [];
            const base = join(scratch, 'r1');
            mkdirSync(base, { recursive: true });
            const tokenEnv = 'G94_DEFAULT_OP';
            const operatorToken = 'g94-default-operator-token';
            addSecret(operatorToken);
            const fleetMemberToken = 'g94-fleet-member-token';
            addSecret(fleetMemberToken);
            const gatewayPort = await freePort();
            const install = makeInstall(base, 'default', {
                gatewayPort,
                tokenEnv,
                operatorToken,
                // localApi omitted on purpose: the G94 default must be require.
                extraEnv: { G94_FLEET_MEMBER_TOKEN: fleetMemberToken },
            });
            const defaultLines = (extra: readonly string[] = []): readonly string[] => [
                '  mcp:',
                '    enabled: true',
                '  a2a:',
                '    enabled: true',
                ...extra,
            ];
            const alphaRoot = join(install.home, 'projects', 'alpha');
            writeProject(alphaRoot, 'alpha', install, [
                ...defaultLines([
                    'agent:',
                    '  fleet:',
                    '    enabled: true',
                    '    members:',
                    '      - id: coder',
                    '        executor: claude',
                    '      - id: remote',
                    '        a2a: http://127.0.0.1:9/a2a/members/g94-unused',
                    '        authEnv: G94_FLEET_MEMBER_TOKEN',
                ]),
            ]);
            const dormantRoot = join(install.home, 'projects', 'dormant');
            writeProject(dormantRoot, 'dormant', install, defaultLines());
            const dormantCtlRoot = join(install.home, 'projects', 'dormantctl');
            writeProject(dormantCtlRoot, 'dormantctl', install, defaultLines());
            roots.push(alphaRoot, dormantRoot, dormantCtlRoot);
            writeRegistry(install, [
                { name: 'alpha', path: alphaRoot, port: 0 },
                { name: 'dormant', path: dormantRoot, port: 0 },
                { name: 'dormantctl', path: dormantCtlRoot, port: 0 },
            ]);
            if (buildDir !== undefined) linkBoard(alphaRoot, buildDir);

            try {
                const alphaPort = await freePort();
                await startProjectProcess('alpha', alphaRoot, alphaPort, '127.0.0.1', install, cleanup, {
                    G94_FLEET_MEMBER_TOKEN: fleetMemberToken,
                });
                writeRegistry(install, [
                    { name: 'alpha', path: alphaRoot, port: alphaPort },
                    { name: 'dormant', path: dormantRoot, port: 0 },
                    { name: 'dormantctl', path: dormantCtlRoot, port: 0 },
                ]);
                await startGateway(install, cleanup);

                const localTokenPath = install.paths.localToken;
                const localToken = existsSync(localTokenPath) ? readFileSync(localTokenPath, 'utf8').trim() : '';
                if (localToken !== '') addSecret(localToken);
                const apiCaller = await issueCaller(install, 'api-caller', ['--scope', 'api'], secrets);
                const noScopeCaller = await issueCaller(install, 'no-scope', ['--scope', 'mcp:read'], secrets);
                const alphaLimitedCaller = await issueCaller(
                    install,
                    'alpha-limited',
                    ['--scope', 'api', '--project', 'alpha'],
                    secrets,
                );
                const dormantLimitedCaller = await issueCaller(
                    install,
                    'dormant-limited',
                    ['--scope', 'api', '--project', 'dormant'],
                    secrets,
                );

                const gw = gatewayBase(install);
                const direct = `http://127.0.0.1:${alphaPort}`;
                const auth = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });
                const healthPublic = await httpJson(`${gw}/api/health`);
                const healthPublicBody = (healthPublic.json ?? {}) as Record<string, unknown>;
                obs(
                    `gateway public liveness without credential is bare liveness (HTTP ${healthPublic.status}, no projects/counters)`,
                    healthPublic.status === 200 &&
                        healthPublicBody.gateway === true &&
                        healthPublicBody.projects === undefined &&
                        healthPublicBody.counters === undefined,
                );
                const detailHealth = await httpJson(`${gw}/api/health`, { headers: auth(operatorToken) });
                const detailBody = (detailHealth.json ?? {}) as {
                    projects?: unknown[];
                    counters?: { requests?: number };
                };
                obs(
                    `credentialed gateway health returns detail (HTTP ${detailHealth.status})`,
                    detailHealth.status === 200 &&
                        Array.isArray(detailBody.projects) &&
                        typeof detailBody.counters?.requests === 'number',
                );
                const directHealth = await httpJson(`${direct}/api/health`);
                obs(`direct project public liveness is 200 without credential`, directHealth.status === 200);
                const cardPath = '/a2a/members/alpha-coder/.well-known/agent-card.json';
                const directCard = await httpJson(`${direct}${cardPath}`);
                obs(
                    `public agent card is reachable without credential (HTTP ${directCard.status})`,
                    directCard.status === 200,
                );
                const boardDirect = await httpJson(`${direct}/board`);
                obs(
                    `public Board sign-in page is reachable without credential (HTTP ${boardDirect.status})`,
                    boardDirect.status === 200,
                );

                const timelineBefore = await httpJson(`${direct}/api/inbox/timeline?limit=100`, {
                    headers: auth(operatorToken),
                });
                const beforeText = timelineBefore.text;

                for (const [label, headers, expected] of [
                    ['missing credential', {}, 401],
                    ['malformed credential', { Authorization: 'Bearer malformed-token' }, 401],
                    ['wrong scope caller', auth(noScopeCaller), 403],
                ] as const) {
                    const directRes = await httpJson(`${direct}/api/project`, { headers });
                    const prefixedRes = await httpJson(`${gw}/alpha/api/project`, { headers });
                    obs(
                        `direct ${label} on protected project API → HTTP ${directRes.status}`,
                        directRes.status === expected,
                    );
                    obs(
                        `gateway prefixed ${label} on protected project API → HTTP ${prefixedRes.status}`,
                        prefixedRes.status === expected,
                    );
                }
                const tunnelDirect = await httpJson(`${direct}/api/project`, {
                    headers: { 'x-forwarded-for': '203.0.113.9' },
                });
                const tunnelGateway = await httpJson(`${gw}/alpha/api/project`, {
                    headers: { 'x-forwarded-for': '203.0.113.9' },
                });
                obs(
                    `tunnel-shaped direct missing credential refused → HTTP ${tunnelDirect.status}`,
                    tunnelDirect.status === 401,
                );
                obs(
                    `tunnel-shaped gateway missing credential refused → HTTP ${tunnelGateway.status}`,
                    tunnelGateway.status === 401,
                );
                const tunnelLocalToken = await httpJson(`${direct}/api/project`, {
                    headers: { ...auth(localToken), 'x-forwarded-for': '203.0.113.9' },
                });
                obs(
                    `machine-local token refused from forwarded (external) ingress → HTTP ${tunnelLocalToken.status}`,
                    localToken !== '' && tunnelLocalToken.status === 401,
                );
                const operatorTunnel = await httpJson(`${direct}/api/project`, {
                    headers: { ...auth(operatorToken), 'x-forwarded-for': '203.0.113.9' },
                });
                obs(
                    `operator credential accepted from forwarded ingress → HTTP ${operatorTunnel.status}`,
                    operatorTunnel.status === 200,
                );

                const wrongProject = await httpJson(`${gw}/dormant/api/project`, { headers: auth(alphaLimitedCaller) });
                obs(
                    `project-limited caller refused on another project → HTTP ${wrongProject.status}`,
                    wrongProject.status === 403,
                );
                const oppositeWrongProject = await httpJson(`${gw}/alpha/api/project`, {
                    headers: auth(dormantLimitedCaller),
                });
                obs(
                    `project-limited caller for dormant refused on alpha → HTTP ${oppositeWrongProject.status}`,
                    oppositeWrongProject.status === 403,
                );
                const ownProject = await httpJson(`${gw}/alpha/api/project`, { headers: auth(alphaLimitedCaller) });
                obs(
                    `project-limited caller reaches its own project → HTTP ${ownProject.status}`,
                    ownProject.status === 200,
                );

                for (const [label, headers, expected] of [
                    ['operator', auth(operatorToken), 200],
                    ['api-scope caller', auth(apiCaller), 200],
                    ['machine-local', auth(localToken), 200],
                ] as const) {
                    const directRes = await httpJson(`${direct}/api/project`, { headers });
                    const gatewayRes = await httpJson(`${gw}/alpha/api/project`, { headers });
                    obs(
                        `${label} credential on direct project API → HTTP ${directRes.status}`,
                        directRes.status === expected,
                    );
                    obs(
                        `${label} credential on gateway prefixed project API → HTTP ${gatewayRes.status}`,
                        gatewayRes.status === expected,
                    );
                }
                const localHealthDetail = await httpJson(`${gw}/api/health`, { headers: auth(localToken) });
                obs(
                    `machine-local credential gets gateway health detail → HTTP ${localHealthDetail.status}`,
                    localHealthDetail.status === 200,
                );
                const apiHealthDetail = await httpJson(`${gw}/api/health`, { headers: auth(apiCaller) });
                obs(
                    `api-scope caller gets gateway health detail → HTTP ${apiHealthDetail.status}`,
                    apiHealthDetail.status === 200,
                );

                const deniedBodies = [
                    'g94-denied-direct-missing',
                    'g94-denied-direct-malformed',
                    'g94-denied-direct-scope',
                    'g94-denied-prefixed-missing',
                    'g94-denied-prefixed-malformed',
                    'g94-denied-prefixed-scope',
                    'g94-denied-prefixed-tunnel',
                ];
                const deniedCall = async (
                    url: string,
                    headers: Record<string, string>,
                    body: string,
                ): Promise<number> => {
                    const res = await httpJson(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...headers },
                        body: JSON.stringify({ to: 'operator', body }),
                    });
                    return res.status;
                };
                const deniedStatuses = [
                    await deniedCall(`${direct}/api/inbox/messages`, {}, 'g94-denied-direct-missing'),
                    await deniedCall(
                        `${direct}/api/inbox/messages`,
                        { Authorization: 'Bearer malformed-token' },
                        'g94-denied-direct-malformed',
                    ),
                    await deniedCall(`${direct}/api/inbox/messages`, auth(noScopeCaller), 'g94-denied-direct-scope'),
                    await deniedCall(`${gw}/alpha/api/inbox/messages`, {}, 'g94-denied-prefixed-missing'),
                    await deniedCall(
                        `${gw}/alpha/api/inbox/messages`,
                        { Authorization: 'Bearer malformed-token' },
                        'g94-denied-prefixed-malformed',
                    ),
                    await deniedCall(
                        `${gw}/alpha/api/inbox/messages`,
                        auth(noScopeCaller),
                        'g94-denied-prefixed-scope',
                    ),
                    await deniedCall(
                        `${gw}/alpha/api/inbox/messages`,
                        { 'x-forwarded-for': '203.0.113.9' },
                        'g94-denied-prefixed-tunnel',
                    ),
                ];
                obs(
                    `denied protected mutation matrix returns 401/401/403/401/401/403/401 (${deniedStatuses.join('/')})`,
                    deniedStatuses.join('/') === '401/401/403/401/401/403/401',
                );
                const authorizedMutation = await httpJson(`${direct}/api/inbox/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...auth(operatorToken) },
                    body: JSON.stringify({ to: 'operator', body: 'g94-authorized-direct-mutation' }),
                });
                obs(
                    `authorized protected mutation succeeds → HTTP ${authorizedMutation.status}`,
                    authorizedMutation.status === 200,
                );
                const timelineAfter = await httpJson(`${direct}/api/inbox/timeline?limit=100`, {
                    headers: auth(operatorToken),
                });
                const afterText = timelineAfter.text;
                obs(
                    'denied mutations left project state unchanged; authorized mutation persisted',
                    afterText.includes('g94-authorized-direct-mutation') &&
                        deniedBodies.every((body) => !afterText.includes(body)),
                );
                void beforeText;

                const streamMatrix = [
                    ['missing', {}, 401],
                    ['malformed', { Authorization: 'Bearer bad' }, 401],
                    ['wrong scope', auth(noScopeCaller), 403],
                    ['authorized operator', auth(operatorToken), 200],
                ] as const;
                for (const [label, headers, expected] of streamMatrix) {
                    const directStream = await streamProbe(`${direct}/api/events/planning`, headers);
                    obs(
                        `direct protected event stream ${label} → HTTP ${directStream.status}`,
                        directStream.status === expected &&
                            (expected !== 200 || directStream.contentType.includes('text/event-stream')),
                    );
                }
                for (const [label, headers, expected] of streamMatrix) {
                    const gatewayStream = await streamProbe(`${gw}/alpha/api/events/planning`, headers);
                    obs(
                        `gateway prefixed protected event stream ${label} → HTTP ${gatewayStream.status}`,
                        gatewayStream.status === expected &&
                            (expected !== 200 || gatewayStream.contentType.includes('text/event-stream')),
                    );
                }

                // State/warm-counter zero side effects for denied gateway controls and prefixed warming.
                const eventsPath = install.paths.events;
                const warmBefore = countEvents(eventsPath, 'upstream.ensure', 'dormant');
                const dormantBefore = registryPort(install, 'dormant');
                const dormantCtlBefore = registryPort(install, 'dormantctl');
                const deniedDormant: number[] = [];
                for (const [url, headers, body] of [
                    [`${gw}/dormant/api/project`, {}, undefined],
                    [`${gw}/dormant/api/project`, { Authorization: 'Bearer bad' }, undefined],
                    [`${gw}/dormant/api/project`, auth(noScopeCaller), undefined],
                    [`${gw}/dormant/api/project`, auth(alphaLimitedCaller), undefined],
                    [`${gw}/dormant/api/project`, { 'x-forwarded-for': '203.0.113.9' }, undefined],
                    [`${gw}/api/projects/start`, {}, JSON.stringify({ path: dormantCtlRoot })],
                    [
                        `${gw}/api/projects/start`,
                        { Authorization: 'Bearer bad' },
                        JSON.stringify({ path: dormantCtlRoot }),
                    ],
                    [`${gw}/api/projects/start`, auth(noScopeCaller), JSON.stringify({ path: dormantCtlRoot })],
                ] as const) {
                    const res = await httpJson(url, {
                        ...(body === undefined ? {} : { method: 'POST', body }),
                        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
                    });
                    deniedDormant.push(res.status);
                }
                obs(
                    `denied prefixed and lifecycle requests statuses (${deniedDormant.join('/')}) are 401/401/403/403/401/401/401/403`,
                    deniedDormant.join('/') === '401/401/403/403/401/401/401/403',
                );
                const warmAfterDenied = countEvents(eventsPath, 'upstream.ensure', 'dormant');
                const dormantAfterDenied = registryPort(install, 'dormant');
                const dormantCtlAfterDenied = registryPort(install, 'dormantctl');
                obs(
                    `denied requests left dormant projects unwarmed (ports ${dormantAfterDenied}/${dormantCtlAfterDenied}, warm events ${warmBefore}→${warmAfterDenied})`,
                    dormantBefore === 0 &&
                        dormantCtlBefore === 0 &&
                        dormantAfterDenied === 0 &&
                        dormantCtlAfterDenied === 0 &&
                        warmAfterDenied === warmBefore,
                );
                const stopDenied = await httpJson(`${gw}/api/projects/stop`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: alphaRoot }),
                });
                obs(
                    `uncredentialed gateway stop control refused → HTTP ${stopDenied.status}`,
                    stopDenied.status === 401,
                );
                obs(`refused stop control left alpha listener healthy`, await portAnswering(alphaPort));

                const warmAuthorized = await httpJson(`${gw}/dormant/api/project`, { headers: auth(operatorToken) });
                obs(
                    `authorized gateway prefixed request warms dormant project → HTTP ${warmAuthorized.status}`,
                    warmAuthorized.status === 200,
                );
                const warmAfterAuthorized = await waitForEventCount(
                    eventsPath,
                    'upstream.ensure',
                    'dormant',
                    warmAfterDenied + 1,
                );
                const dormantAfterAuthorized = registryPort(install, 'dormant');
                obs(
                    `authorized warm recorded (port ${dormantAfterAuthorized}, warm events ${warmAfterDenied}→${warmAfterAuthorized})`,
                    dormantAfterAuthorized > 0 && warmAfterAuthorized > warmAfterDenied,
                );
                const startAuthorized = await httpJson(`${gw}/api/projects/start`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...auth(operatorToken) },
                    body: JSON.stringify({ path: normalizeProjectPath(dormantCtlRoot) }),
                });
                obs(
                    `authorized gateway lifecycle start control succeeds → HTTP ${startAuthorized.status}`,
                    startAuthorized.status === 200,
                );
                obs(
                    `authorized start bound dormantctl port ${registryPort(install, 'dormantctl')}`,
                    registryPort(install, 'dormantctl') > 0,
                );
                const stopAuthorized = await httpJson(`${gw}/api/projects/stop`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...auth(operatorToken) },
                    body: JSON.stringify({ path: normalizeProjectPath(dormantRoot) }),
                });
                obs(
                    `authorized gateway stop control succeeds → HTTP ${stopAuthorized.status}`,
                    stopAuthorized.status === 200,
                );
                const restartAuthorized = await httpJson(`${gw}/api/projects/start`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...auth(operatorToken) },
                    body: JSON.stringify({ path: normalizeProjectPath(dormantRoot) }),
                });
                obs(
                    `authorized gateway start control restarts dormant → HTTP ${restartAuthorized.status}`,
                    restartAuthorized.status === 200 && registryPort(install, 'dormant') > 0,
                );

                observations.r1 = {
                    warmBefore,
                    warmAfterDenied,
                    warmAfterAuthorized,
                    dormantPortAfterDenied: dormantAfterDenied,
                    dormantPortAfterAuthorized: dormantAfterAuthorized,
                    dormantCtlPortAfterDenied: dormantCtlAfterDenied,
                    deniedStatuses,
                    streamMatrix: streamMatrix.map(([label, , expected]) => `${label}:${expected}`),
                    mutationDeniedCount: deniedBodies.length,
                };

                // Real browser direct and prefixed gateway Board session/event-stream/sign-out.
                if (availableBrowserBinary() === undefined) {
                    obs('real browser binary available', false);
                } else {
                    browser = await launchBrowser();
                    browserVersion = browser.version;
                    evilServer = Bun.serve({
                        port: 0,
                        hostname: '127.0.0.1',
                        fetch: () =>
                            new Response('<!doctype html><title>cross-site</title><body>cross-site</body>', {
                                headers: { 'content-type': 'text/html; charset=utf-8' },
                            }),
                    });
                    const evilOrigin = `http://127.0.0.1:${evilServer.port}`;
                    const flows: Record<string, Record<string, unknown>> = {
                        direct: await runBoardFlow(browser, {
                            label: 'direct',
                            origin: direct,
                            boardPath: '/board',
                            apiBase: `${direct}/api`,
                            token: operatorToken,
                            evilOrigin,
                            secure: false,
                            shots: screenshots,
                            evidenceDir: ARTIFACT_REL,
                        }),
                        gateway: await runBoardFlow(browser, {
                            label: 'gateway',
                            origin: gw,
                            boardPath: '/alpha/board',
                            apiBase: `${gw}/alpha/api`,
                            token: operatorToken,
                            evilOrigin,
                            secure: false,
                            shots: screenshots,
                            evidenceDir: ARTIFACT_REL,
                        }),
                    };
                    for (const label of ['direct', 'gateway'] as const) {
                        const flow = flows[label] ?? {};
                        obs(`${label}: real browser sign-in opens Board shell`, flow.shell === true);
                        obs(
                            `${label}: HttpOnly SameSite=Strict session cookie unreadable by page script`,
                            flow.httpOnly === true && flow.sameSite === 'Strict' && flow.readableByScript === false,
                        );
                        obs(
                            `${label}: authorized browser write → HTTP ${String(flow.writeStatus)}`,
                            flow.writeStatus === 200,
                        );
                        obs(
                            `${label}: live planning event stream connected (${String(flow.liveEvent)})`,
                            flow.liveEvent === 'connected',
                        );
                        obs(
                            `${label}: cross-site session/write refused (${String(flow.crossSiteSessionStatus)}/${String(flow.crossSiteWriteStatus)})`,
                            (flow.crossSiteSessionStatus === 401 || flow.crossSiteSessionStatus === 403) &&
                                (flow.crossSiteWriteStatus === 401 || flow.crossSiteWriteStatus === 403),
                        );
                        obs(
                            `${label}: sign-out cleared cookie, closed streams and ended access (last read ${String(flow.postSignOutStatus)})`,
                            flow.postSignOutStatus === 401 &&
                                flow.cookieAfterSignOut === false &&
                                flow.streamsClosed === true,
                        );
                    }
                    observations.browserDefault = {
                        version: browser.version,
                        direct: flows.direct,
                        gateway: flows.gateway,
                    };
                    await browser.close();
                    browser = undefined;
                    evilServer.stop(true);
                    evilServer = undefined;
                }
            } finally {
                if (browser !== undefined) {
                    await browser.close().catch(() => undefined);
                    browser = undefined;
                }
                evilServer?.stop(true);
                evilServer = undefined;
                await stopAll(cleanup, roots);
            }
        });

        // ── R2 explicit require parity + explicit warn local-only behavior ───────────────────
        await scenario(
            'R2',
            'R2',
            'Local API credentials are required by explicit require; warn is local only',
            async (obs) => {
                const cleanup: CapturedProcess[] = [];
                const roots: string[] = [];
                const base = join(scratch, 'r2');
                mkdirSync(base, { recursive: true });
                try {
                    // explicit require install
                    const reqOpToken = 'g94-require-operator-token';
                    addSecret(reqOpToken);
                    const reqGatewayPort = await freePort();
                    const requireInstall = makeInstall(base, 'require', {
                        gatewayPort: reqGatewayPort,
                        tokenEnv: 'G94_REQUIRE_OP',
                        operatorToken: reqOpToken,
                        localApi: 'require',
                    });
                    const reqRoot = join(requireInstall.home, 'projects', 'reqproj');
                    writeProject(reqRoot, 'reqproj', requireInstall, ['  mcp:', '    enabled: true']);
                    roots.push(reqRoot);
                    writeRegistry(requireInstall, [{ name: 'reqproj', path: reqRoot, port: 0 }]);
                    const reqPort = await freePort();
                    await startProjectProcess('reqproj', reqRoot, reqPort, '127.0.0.1', requireInstall, cleanup);
                    writeRegistry(requireInstall, [{ name: 'reqproj', path: reqRoot, port: reqPort }]);
                    await startGateway(requireInstall, cleanup);
                    const reqGw = gatewayBase(requireInstall);
                    const reqDirect = `http://127.0.0.1:${reqPort}`;
                    const reqNoCredDirect = await httpJson(`${reqDirect}/api/project`);
                    const reqNoCredPrefixed = await httpJson(`${reqGw}/reqproj/api/project`);
                    const reqNoCredControl = await httpJson(`${reqGw}/api/projects/start`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: reqRoot }),
                    });
                    const reqBadDirect = await httpJson(`${reqDirect}/api/project`, {
                        headers: { Authorization: 'Bearer bad' },
                    });
                    const reqOkDirect = await httpJson(`${reqDirect}/api/project`, {
                        headers: { Authorization: `Bearer ${reqOpToken}` },
                    });
                    const reqOkGateway = await httpJson(`${reqGw}/reqproj/api/project`, {
                        headers: { Authorization: `Bearer ${reqOpToken}` },
                    });
                    obs(
                        `explicit require refuses missing credential direct/prefixed/control → HTTP ${reqNoCredDirect.status}/${reqNoCredPrefixed.status}/${reqNoCredControl.status}`,
                        reqNoCredDirect.status === 401 &&
                            reqNoCredPrefixed.status === 401 &&
                            reqNoCredControl.status === 401,
                    );
                    obs(
                        `explicit require refuses malformed bearer → HTTP ${reqBadDirect.status}`,
                        reqBadDirect.status === 401,
                    );
                    obs(
                        `explicit require accepts operator direct/prefixed → HTTP ${reqOkDirect.status}/${reqOkGateway.status}`,
                        reqOkDirect.status === 200 && reqOkGateway.status === 200,
                    );

                    // explicit warn install + real project listener
                    const warnOpToken = 'g94-warn-operator-token';
                    addSecret(warnOpToken);
                    const warnGatewayPort = await freePort();
                    const warnInstall = makeInstall(base, 'warn', {
                        gatewayPort: warnGatewayPort,
                        tokenEnv: 'G94_WARN_OP',
                        operatorToken: warnOpToken,
                        localApi: 'warn',
                    });
                    const warnRoot = join(warnInstall.home, 'projects', 'warnproj');
                    writeProject(warnRoot, 'warnproj', warnInstall, ['  mcp:', '    enabled: false']);
                    roots.push(warnRoot);
                    writeRegistry(warnInstall, [{ name: 'warnproj', path: warnRoot, port: 0 }]);
                    const warnPort = await freePort();
                    const warnProc = await startProjectProcess(
                        'warnproj',
                        warnRoot,
                        warnPort,
                        '127.0.0.1',
                        warnInstall,
                        cleanup,
                    );
                    writeRegistry(warnInstall, [{ name: 'warnproj', path: warnRoot, port: warnPort }]);
                    await startGateway(warnInstall, cleanup);
                    const gw = gatewayBase(warnInstall);
                    const direct = `http://127.0.0.1:${warnPort}`;
                    const auth = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

                    const localDirect = await httpJson(`${direct}/api/project`);
                    obs(
                        `explicit warn strictly local direct request without credential succeeds → HTTP ${localDirect.status}`,
                        localDirect.status === 200,
                    );
                    const warnEventPath = warnInstall.paths.events;
                    const deprecationBefore = countEvents(warnEventPath, 'guard.deprecated');
                    const localPrefixed = await httpJson(`${gw}/warnproj/api/inbox/messages`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ to: 'operator', body: 'g94-warn-local-1' }),
                    });
                    const deprecationAfterFirst = countEvents(warnEventPath, 'guard.deprecated');
                    obs(
                        `explicit warn strictly local prefixed request succeeds → HTTP ${localPrefixed.status}; guard.deprecated observed (${deprecationBefore}→${deprecationAfterFirst})`,
                        localPrefixed.status === 200 && deprecationAfterFirst >= deprecationBefore + 1,
                    );
                    const localPrefixedRepeat = await httpJson(`${gw}/warnproj/api/inbox/messages`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ to: 'operator', body: 'g94-warn-local-2' }),
                    });
                    const deprecationAfterRepeat = countEvents(warnEventPath, 'guard.deprecated');
                    obs(
                        'explicit warn emits one deprecation per client+route (repeat same route silent)',
                        localPrefixedRepeat.status === 200 && deprecationAfterRepeat === deprecationAfterFirst,
                    );
                    const localPrefixedOtherRoute = await httpJson(`${gw}/warnproj/api/project`);
                    const deprecationAfterRoute = countEvents(warnEventPath, 'guard.deprecated');
                    obs(
                        `explicit warn new route records a new deprecation event (${deprecationAfterRepeat}→${deprecationAfterRoute})`,
                        localPrefixedOtherRoute.status === 200 && deprecationAfterRoute > deprecationAfterRepeat,
                    );
                    const warnLog = `${warnProc.stdout}\n${warnProc.stderr}`;
                    scannedTexts.push(warnLog);
                    obs(
                        'explicit warn deprecation carries no credential value in server logs',
                        !warnLog.includes(warnOpToken),
                    );
                    const timeline = await httpJson(`${direct}/api/inbox/timeline?limit=100`, {
                        headers: auth(warnOpToken),
                    });
                    obs(
                        'explicit warn local mutations persisted under warn mode',
                        timeline.status === 200 &&
                            timeline.text.includes('g94-warn-local-1') &&
                            timeline.text.includes('g94-warn-local-2'),
                    );

                    const badDirect = await httpJson(`${direct}/api/project`, {
                        headers: { Authorization: 'Bearer invalid-token' },
                    });
                    const badPrefixed = await httpJson(`${gw}/warnproj/api/project`, {
                        headers: { Authorization: 'Bearer invalid-token' },
                    });
                    const badPost = await httpJson(`${direct}/api/inbox/messages`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer invalid-token' },
                        body: JSON.stringify({ to: 'operator', body: 'g94-warn-bad-token' }),
                    });
                    obs(
                        `explicit warn never admits supplied invalid credentials direct/prefixed → HTTP ${badDirect.status}/${badPrefixed.status}/${badPost.status}`,
                        badDirect.status === 401 && badPrefixed.status === 401 && badPost.status === 401,
                    );

                    const deprecationBeforeForwarded = countEvents(warnEventPath, 'guard.deprecated');
                    const forwardedPrefixed = await httpJson(`${gw}/warnproj/api/inbox/messages`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
                        body: JSON.stringify({ to: 'operator', body: 'g94-warn-forwarded-tunnel' }),
                    });
                    const forwardedDirect = await httpJson(`${direct}/api/project`, {
                        headers: { 'x-forwarded-for': '203.0.113.7' },
                    });
                    const deprecationAfterForwarded = countEvents(warnEventPath, 'guard.deprecated');
                    obs(
                        `explicit warn forwarded/tunneled missing credentials refused → HTTP ${forwardedPrefixed.status}/${forwardedDirect.status}`,
                        forwardedPrefixed.status === 401 && forwardedDirect.status === 401,
                    );
                    obs(
                        'forwarded refusal emitted no deprecation event and mutated nothing',
                        deprecationAfterForwarded === deprecationBeforeForwarded &&
                            !timeline.text.includes('g94-warn-forwarded-tunnel'),
                    );
                    const postForwardedTimeline = await httpJson(`${direct}/api/inbox/timeline?limit=100`, {
                        headers: auth(warnOpToken),
                    });
                    obs(
                        'forwarded/invalid mutations left state unchanged',
                        !postForwardedTimeline.text.includes('g94-warn-forwarded-tunnel') &&
                            !postForwardedTimeline.text.includes('g94-warn-bad-token'),
                    );

                    for (const [label, token] of [
                        ['operator', warnOpToken],
                        ['machine-local', readFileSync(warnInstall.paths.localToken, 'utf8').trim()],
                    ] as const) {
                        if (token === '') continue;
                        addSecret(token);
                        const res = await httpJson(`${direct}/api/project`, { headers: auth(token) });
                        const prefixedRes = await httpJson(`${gw}/warnproj/api/project`, { headers: auth(token) });
                        obs(
                            `explicit warn authorized ${label} credential works direct/prefixed → HTTP ${res.status}/${prefixedRes.status}`,
                            res.status === 200 && prefixedRes.status === 200,
                        );
                    }

                    // Real non-loopback listener: external uncredentialed traffic is refused even under warn.
                    if (lanIp !== '127.0.0.1') {
                        const externalInstall = makeInstall(base, 'warn-external', {
                            gatewayPort: await freePort(),
                            tokenEnv: 'G94_WARN_EXT_OP',
                            operatorToken: 'g94-warn-external-token',
                            localApi: 'warn',
                        });
                        addSecret(externalInstall.operatorToken);
                        const externalRoot = join(externalInstall.home, 'projects', 'extproj');
                        writeProject(externalRoot, 'extproj', externalInstall, ['  mcp:', '    enabled: false']);
                        roots.push(externalRoot);
                        const externalPort = await freePort();
                        await startProjectProcess(
                            'extproj',
                            externalRoot,
                            externalPort,
                            lanIp,
                            externalInstall,
                            cleanup,
                        );
                        const extUrl = `http://${lanIp}:${externalPort}`;
                        const extNoCred = await httpJson(`${extUrl}/api/project`);
                        const extBad = await httpJson(`${extUrl}/api/project`, {
                            headers: { Authorization: 'Bearer bad' },
                        });
                        const extOp = await httpJson(`${extUrl}/api/project`, {
                            headers: auth(externalInstall.operatorToken),
                        });
                        const extPostNoCred = await httpJson(`${extUrl}/api/inbox/messages`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ to: 'operator', body: 'g94-warn-external-denied' }),
                        });
                        obs(
                            `external LAN listener explicit warn refuses missing/invalid credentials → HTTP ${extNoCred.status}/${extBad.status}/${extPostNoCred.status}`,
                            extNoCred.status === 401 && extBad.status === 401 && extPostNoCred.status === 401,
                        );
                        obs(
                            `external LAN listener explicit warn accepts operator credential → HTTP ${extOp.status}`,
                            extOp.status === 200,
                        );
                        observations.warnExternalListener = {
                            host: lanIp,
                            statuses: [extNoCred.status, extBad.status, extPostNoCred.status, extOp.status],
                        };
                    } else {
                        obs('external LAN listener explicit warn checked on a non-loopback interface', false);
                    }

                    observations.r2 = {
                        deprecationEvents: {
                            before: deprecationBefore,
                            afterFirstRoute: deprecationAfterFirst,
                            afterRepeat: deprecationAfterRepeat,
                            afterSecondRoute: deprecationAfterRoute,
                            afterForwarded: deprecationAfterForwarded,
                        },
                        explicitRequireStatuses: [
                            reqNoCredDirect.status,
                            reqNoCredPrefixed.status,
                            reqNoCredControl.status,
                            reqBadDirect.status,
                            reqOkDirect.status,
                            reqOkGateway.status,
                        ],
                        warnStatuses: {
                            localDirect: localDirect.status,
                            localPrefixed: localPrefixed.status,
                            invalid: [badDirect.status, badPrefixed.status, badPost.status],
                            forwarded: [forwardedPrefixed.status, forwardedDirect.status],
                        },
                    };
                } finally {
                    await stopAll(cleanup, roots);
                }
            },
        );

        // ── R3 every retired YAML key in each raw layer + combined entries, real startup refusal ──
        await scenario(
            'R3',
            'R3',
            'Retired server auth keys fail config loading with upgrade guidance',
            async (obs) => {
                const base = join(scratch, 'r3');
                mkdirSync(base, { recursive: true });
                const keyYaml = (path: string, value: string): string => {
                    const segments = path.split('.');
                    if (segments.length === 2) return `${segments[0]}:\n  ${segments[1]}: ${value}\n`;
                    return `${segments[0]}:\n  ${segments[1]}:\n    ${segments[2]}: ${value}\n`;
                };
                const replacements: Record<string, string[]> = {
                    'server.mcp.authEnv': ['server.auth.tokenEnv'],
                    'server.a2a.authEnv': ['server.auth.tokenEnv'],
                    'server.mcp.allowUnauthenticated': ['credentialed access', 'server.auth.localApi'],
                    'server.a2a.allowUnauthenticated': ['credentialed access', 'server.auth.localApi'],
                    'server.allowUnauthenticatedApi': ['server.auth.localApi'],
                    combined: ['server.auth.tokenEnv', 'server.auth.localApi', 'credentialed access'],
                };
                const cases: Array<{
                    label: string;
                    globalYaml?: string;
                    projectYaml?: string;
                    expectedKeys: string[];
                    expectedFiles: string[];
                    expectedReplacements: string[];
                    forbidden: string[];
                }> = [];
                for (const key of RETIRED_KEYS) {
                    const value = `SYNTHETIC_RETIRED_${key.replace(/\./g, '_')}_VALUE`;
                    addSecret(value);
                    cases.push({
                        label: `global:${key}`,
                        globalYaml: `${keyYaml(key, value)}\n`,
                        expectedKeys: [key],
                        expectedFiles: ['GLOBAL_PLACEHOLDER'],
                        expectedReplacements: replacements[key] ?? [],
                        forbidden: [value],
                    });
                    cases.push({
                        label: `project:${key}`,
                        projectYaml: `${keyYaml(key, value)}\n`,
                        expectedKeys: [key],
                        expectedFiles: ['PROJECT_PLACEHOLDER'],
                        expectedReplacements: replacements[key] ?? [],
                        forbidden: [value],
                    });
                }
                const combinedGlobalSecret = 'SYNTHETIC_COMBINED_GLOBAL_SECRET_VALUE';
                const combinedProjectSecret = 'SYNTHETIC_COMBINED_PROJECT_NULL_VALUE';
                addSecret(combinedGlobalSecret);
                addSecret(combinedProjectSecret);
                cases.push({
                    label: 'combined:all-five-both-layers',
                    globalYaml: [
                        'server:',
                        '  mcp:',
                        `    authEnv: ${combinedGlobalSecret}`,
                        '    allowUnauthenticated: false',
                        '  allowUnauthenticatedApi: false',
                        '',
                    ].join('\n'),
                    projectYaml: [
                        'server:',
                        '  a2a:',
                        `    authEnv: ${combinedProjectSecret}`,
                        '    allowUnauthenticated: null',
                        '',
                    ].join('\n'),
                    expectedKeys: [...RETIRED_KEYS],
                    expectedFiles: ['GLOBAL_PLACEHOLDER', 'PROJECT_PLACEHOLDER'],
                    expectedReplacements: replacements.combined ?? [],
                    forbidden: [combinedGlobalSecret, combinedProjectSecret, 'false', 'null'],
                });

                const outcomes: Array<Record<string, unknown>> = [];
                for (const [index, spec] of cases.entries()) {
                    const caseRoot = join(base, `case-${index}`);
                    const home = join(caseRoot, 'home');
                    const projectRoot = join(caseRoot, 'project');
                    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
                    mkdirSync(join(projectRoot, '.spur'), { recursive: true });
                    writeFileSync(join(projectRoot, '.spur', 'config.yaml'), `version: "1.2"\nname: case-${index}\n`);
                    let globalPath: string | undefined;
                    let projectPath: string | undefined;
                    if (spec.globalYaml !== undefined) {
                        globalPath = join(home, '.config', 'spur', 'config.yaml');
                        writeFileSync(globalPath, `version: "1.2"\nname: global-${index}\n${spec.globalYaml}`);
                    }
                    if (spec.projectYaml !== undefined) {
                        projectPath = join(projectRoot, '.spur', 'config.yaml');
                        writeFileSync(projectPath, `version: "1.2"\nname: project-${index}\n${spec.projectYaml}`);
                    }
                    const port = await freePort();
                    const result = await runBounded(
                        `r3-${index}`,
                        [
                            BUN,
                            CLI,
                            'self',
                            'serve',
                            '--cwd',
                            projectRoot,
                            '--port',
                            String(port),
                            '--host',
                            '127.0.0.1',
                            '--no-open',
                            '--no-logo',
                        ],
                        projectRoot,
                        isolatedEnv({
                            HOME: home,
                            SPUR_PROJECTS_FILE: join(home, 'projects.json'),
                            SPUR_SLASH_COMMANDS_FILE: join(home, 'slash.json'),
                            SPUR_GATEWAY_EVENT_LOG: join(home, 'events.jsonl'),
                            SPUR_TELEMETRY_ENABLED: '0',
                        }),
                    );
                    const output = `${result.stdout}\n${result.stderr}`;
                    scannedTexts.push(output);
                    const expectedFiles = spec.expectedFiles.map((placeholder) =>
                        placeholder === 'GLOBAL_PLACEHOLDER' ? (globalPath ?? '') : (projectPath ?? ''),
                    );
                    const bound = await portAnswering(port);
                    const keysFound = spec.expectedKeys.every((key) => output.includes(key));
                    const filesFound = expectedFiles
                        .filter((file) => file !== '')
                        .every((file) => output.includes(file));
                    const replacementsFound = spec.expectedReplacements.every((replacement) =>
                        output.includes(replacement),
                    );
                    const redacted = spec.forbidden.every((value) => !output.includes(value));
                    const refusedBeforeBind =
                        !result.timedOut &&
                        result.code !== 0 &&
                        output.includes('Retired server auth settings are no longer supported') &&
                        !bound;
                    const ok = keysFound && filesFound && replacementsFound && redacted && refusedBeforeBind;
                    if (!ok) {
                        obs(
                            `startup refusal ${spec.label}: exit=${result.code} timedOut=${String(result.timedOut)} refused=${String(refusedBeforeBind)} keys=${String(keysFound)} files=${String(filesFound)} replacements=${String(replacementsFound)} redacted=${String(redacted)} listenerBound=${String(bound)}`,
                            false,
                        );
                    } else {
                        obs(
                            `startup refusal ${spec.label}: exit=${result.code} keys+files+replacements named, redacted, listenerBound=false`,
                        );
                    }
                    outcomes.push({
                        case: spec.label,
                        exitCode: result.code,
                        timedOut: result.timedOut,
                        listenerBound: bound,
                        keysFound,
                        filesFound,
                        replacementsFound,
                        redacted,
                    });
                }
                // The gateway service is the second actual startup surface; its unique config-layer
                // refusal must name the file/key/replacement and exit before the gateway binds.
                const gatewayRoot = join(base, 'gateway-case');
                const gatewayHome = join(gatewayRoot, 'home');
                const gatewayProjectRaw = join(gatewayRoot, 'project');
                mkdirSync(join(gatewayHome, '.config', 'spur'), { recursive: true });
                mkdirSync(join(gatewayProjectRaw, '.spur'), { recursive: true });
                const gatewayProject = normalizeProjectPath(gatewayProjectRaw);
                const gatewayConfigPath = join(gatewayProject, '.spur', 'config.yaml');
                writeFileSync(
                    gatewayConfigPath,
                    'version: "1.2"\nname: gateway-retired\nserver:\n  allowUnauthenticatedApi: true\n',
                );
                const gatewayPort = await freePort();
                const gatewayResult = await runBounded(
                    'r3-gateway',
                    [
                        BUN,
                        CLI,
                        'self',
                        'serve',
                        '--gateway',
                        '--cwd',
                        gatewayProject,
                        '--port',
                        String(gatewayPort),
                        '--host',
                        '127.0.0.1',
                        '--no-open',
                        '--no-logo',
                    ],
                    gatewayProject,
                    isolatedEnv({
                        HOME: gatewayHome,
                        SPUR_PROJECTS_FILE: join(gatewayHome, 'projects.json'),
                        SPUR_SLASH_COMMANDS_FILE: join(gatewayHome, 'slash.json'),
                        SPUR_GATEWAY_EVENT_LOG: join(gatewayHome, 'events.jsonl'),
                        SPUR_TELEMETRY_ENABLED: '0',
                    }),
                );
                const gatewayOutput = `${gatewayResult.stdout}\n${gatewayResult.stderr}`;
                scannedTexts.push(gatewayOutput);
                const gatewayBound = await portAnswering(gatewayPort);
                const gatewayOk =
                    !gatewayResult.timedOut &&
                    gatewayResult.code !== 0 &&
                    gatewayOutput.includes('server.allowUnauthenticatedApi') &&
                    gatewayOutput.includes(gatewayConfigPath) &&
                    gatewayOutput.includes('server.auth.localApi') &&
                    !gatewayBound;
                obs(
                    `gateway startup refusal project:server.allowUnauthenticatedApi (exit=${gatewayResult.code}, bound=${String(gatewayBound)})`,
                    gatewayOk,
                );
                outcomes.push({
                    case: 'gateway:project:server.allowUnauthenticatedApi',
                    exitCode: gatewayResult.code,
                    timedOut: gatewayResult.timedOut,
                    listenerBound: gatewayBound,
                    keysFound: gatewayOutput.includes('server.allowUnauthenticatedApi'),
                    filesFound: gatewayOutput.includes(gatewayConfigPath),
                    replacementsFound: gatewayOutput.includes('server.auth.localApi'),
                    redacted: true,
                });
                observations.retiredYamlKeys = {
                    cases: outcomes,
                    count: outcomes.length,
                    replacements,
                    combinedIncludesFalseNull: true,
                };
                obs(
                    `exercised ${outcomes.length} isolated startup refusal cases across both raw layers and combined entries`,
                );
            },
        );

        // ── R4 retired env selectors: empty/secret service startup + cache/no-file/injected fixture ──
        await scenario('R4', 'R4', 'Retired environment settings fail with upgrade guidance', async (obs) => {
            const base = join(scratch, 'r4');
            mkdirSync(base, { recursive: true });
            const selectorCases = [
                { name: 'SPUR_MCP_AUTH_ENV', value: 'SYNTHETIC_RETIRED_ENV_SECRET_MCP' },
                { name: 'SPUR_A2A_AUTH_ENV', value: 'SYNTHETIC_RETIRED_ENV_SECRET_A2A' },
            ] as const;
            const results: Array<Record<string, unknown>> = [];
            for (const spec of selectorCases) {
                addSecret(spec.value);
                for (const [label, value] of [
                    ['empty', ''],
                    ['secret', spec.value],
                ] as const) {
                    const caseRoot = join(base, `${spec.name}-${label}`);
                    const home = join(caseRoot, 'home');
                    const projectRoot = join(caseRoot, 'project');
                    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
                    mkdirSync(join(projectRoot, '.spur'), { recursive: true });
                    writeFileSync(
                        join(projectRoot, '.spur', 'config.yaml'),
                        'version: "1.2"\nname: retired-env-case\nserver:\n  auth:\n    tokenEnv: G94_OK_TOKEN\n    localApi: require\n',
                    );
                    const port = await freePort();
                    const env = isolatedEnv({
                        HOME: home,
                        SPUR_PROJECTS_FILE: join(home, 'projects.json'),
                        SPUR_SLASH_COMMANDS_FILE: join(home, 'slash.json'),
                        SPUR_GATEWAY_EVENT_LOG: join(home, 'events.jsonl'),
                        SPUR_TELEMETRY_ENABLED: '0',
                        SPUR_AUTH_TOKEN_ENV: 'G94_OK_TOKEN',
                        G94_OK_TOKEN: 'g94-ok-token-value',
                        [spec.name]: value,
                    });
                    const result = await runBounded(
                        `r4-${spec.name}-${label}`,
                        [
                            BUN,
                            CLI,
                            'self',
                            'serve',
                            '--cwd',
                            projectRoot,
                            '--port',
                            String(port),
                            '--host',
                            '127.0.0.1',
                            '--no-open',
                            '--no-logo',
                        ],
                        projectRoot,
                        env,
                    );
                    const output = `${result.stdout}\n${result.stderr}`;
                    scannedTexts.push(output);
                    const bound = await portAnswering(port);
                    const refusedBeforeBind =
                        !result.timedOut &&
                        result.code !== 0 &&
                        output.includes(spec.name) &&
                        output.includes('server.auth.tokenEnv') &&
                        !bound;
                    const redacted = value === '' || !output.includes(value);
                    obs(
                        `${spec.name} ${
                            label === 'empty' ? 'set empty' : 'set with value'
                        } isolated startup refusal (exit=${result.code}, bound=${String(bound)}, redacted=${String(redacted)})`,
                        refusedBeforeBind && redacted,
                    );
                    results.push({
                        selector: spec.name,
                        valueKind: label,
                        exitCode: result.code,
                        timedOut: result.timedOut,
                        listenerBound: bound,
                        namedSelector: output.includes(spec.name),
                        namedReplacement: output.includes('server.auth.tokenEnv'),
                        redacted,
                    });
                }

                // Effective-environment fixture: no-file, warm-cache, injected-env (in a child process).
                const fixtureRoot = join(base, `fixture-${spec.name}`);
                const fixtureHome = join(fixtureRoot, 'home');
                const warmDir = join(fixtureRoot, 'warm');
                const emptyDir = join(fixtureRoot, 'empty');
                mkdirSync(join(fixtureHome, '.config', 'spur'), { recursive: true });
                mkdirSync(join(warmDir, '.spur'), { recursive: true });
                mkdirSync(emptyDir, { recursive: true });
                writeFileSync(join(warmDir, '.spur', 'config.yaml'), 'version: "1.2"\nname: cached\n');
                const script = `
import { loadSpurConfig } from ${JSON.stringify(join(ROOT, 'packages/config/src/loader.ts'))};
import { buildConfigFromEnv, setEnvVar, removeEnvVar } from ${JSON.stringify(join(ROOT, 'packages/config/src/index.ts'))};
const [warmDir, emptyDir, selector, secret] = process.argv.slice(1);
const out = {};
const first = await loadSpurConfig(warmDir);
out.warmFirst = first.name ?? '';
setEnvVar(selector, secret);
try { await loadSpurConfig(warmDir); out.warmCache = 'LOADED'; } catch (e) { out.warmCache = String(e.message); }
removeEnvVar(selector);
setEnvVar(selector, '');
try { await loadSpurConfig(emptyDir); out.noFileEmpty = 'LOADED'; } catch (e) { out.noFileEmpty = String(e.message); }
removeEnvVar(selector);
try { out.noFileControl = String((await loadSpurConfig(emptyDir)).name ?? 'defaults'); } catch (e) { out.noFileControl = 'ERR:' + String(e.message); }
setEnvVar(selector, secret);
try { await loadSpurConfig(emptyDir); out.noFileSecret = 'LOADED'; } catch (e) { out.noFileSecret = String(e.message); }
removeEnvVar(selector);
const injected = (value) => { try { buildConfigFromEnv({ [selector]: value }, null); return 'LOADED'; } catch (e) { return String(e.message); } };
out.injectedEmpty = injected('');
out.injectedSecret = injected(secret);
try { buildConfigFromEnv({}, null); out.injectedControl = 'ok'; } catch (e) { out.injectedControl = 'ERR:' + String(e.message); }
process.stdout.write(JSON.stringify(out));
`;
                const fixture = await runCommand(
                    `r4-fixture-${spec.name}`,
                    [BUN, '-e', script, warmDir, emptyDir, spec.name, spec.value],
                    {
                        cwd: ROOT,
                        env: isolatedEnv({
                            HOME: fixtureHome,
                            SPUR_SKIP_GLOBAL_CONFIG: 'true',
                            SPUR_SKIP_PROJECT_CONFIG: 'true',
                        }),
                    },
                );
                const parsed = parseJson<Record<string, string>>(fixture.stdout) ?? {};
                const mentions = (text: string | undefined): boolean =>
                    typeof text === 'string' && text.includes(spec.name) && text.includes('server.auth.tokenEnv');
                const fixtureOk =
                    fixture.code === 0 &&
                    parsed.warmFirst === 'cached' &&
                    mentions(parsed.warmCache) &&
                    !parsed.warmCache?.includes(spec.value) &&
                    mentions(parsed.noFileEmpty) &&
                    mentions(parsed.noFileSecret) &&
                    !parsed.noFileSecret?.includes(spec.value) &&
                    parsed.noFileControl === 'defaults' &&
                    mentions(parsed.injectedEmpty) &&
                    mentions(parsed.injectedSecret) &&
                    !parsed.injectedSecret?.includes(spec.value) &&
                    parsed.injectedControl === 'ok';
                obs(
                    `${spec.name} effective-environment fixture (warm cache, no-file, injected env with empty/secret) rejects before cache/no-file returns`,
                    fixtureOk,
                );
                results.push({
                    selector: spec.name,
                    fixture: {
                        code: fixture.code,
                        warmCacheRejectedBeforeCache: mentions(parsed.warmCache),
                        noFileEmptyRejected: mentions(parsed.noFileEmpty),
                        noFileSecretRejectedBeforeNoFile: mentions(parsed.noFileSecret),
                        noFileControl: parsed.noFileControl,
                        injectedEmptyRejected: mentions(parsed.injectedEmpty),
                        injectedSecretRejected: mentions(parsed.injectedSecret),
                        injectedControl: parsed.injectedControl,
                        redacted: !JSON.stringify(parsed).includes(spec.value),
                    },
                });
            }
            observations.retiredEnvSelectors = { cases: results };
            obs(
                'verified both selectors with empty/secret service startup, warm-cache, no-file and injected-env paths',
            );
        });

        // ── R5 fleet member authEnv preserved + real isolated receiver accepts it ────────────
        await scenario('R5', 'R5', 'Fleet member authentication remains compatible', async (obs) => {
            const cleanup: CapturedProcess[] = [];
            const base = join(scratch, 'r5');
            mkdirSync(base, { recursive: true });
            const fleetToken = 'g94-fleet-receiver-token';
            addSecret(fleetToken);
            const receiverRoot = join(base, 'g94-receiver');
            const receiverHome = join(base, 'receiver-home');
            mkdirSync(join(receiverRoot, '.spur'), { recursive: true });
            mkdirSync(join(receiverHome, '.config', 'spur'), { recursive: true });
            writeProjectConfig(receiverRoot, 'g94-receiver', [
                'server:',
                '  auth:',
                '    tokenEnv: G94_FLEET_TOKEN',
                '    localApi: require',
                '  a2a:',
                '    enabled: true',
                '  mcp:',
                '    enabled: false',
                'agent:',
                '  fleet:',
                '    enabled: true',
                '    members:',
                '      - id: worker',
                '        executor: claude',
            ]);
            writeFileSync(join(receiverHome, 'projects.json'), JSON.stringify({ schema_version: 1, projects: [] }));
            const receiverPort = await freePort();
            const receiverProc = startProcess(
                'fleet-receiver',
                [
                    BUN,
                    CLI,
                    'self',
                    'serve',
                    '--cwd',
                    receiverRoot,
                    '--port',
                    String(receiverPort),
                    '--host',
                    '127.0.0.1',
                    '--no-open',
                    '--no-logo',
                ],
                receiverRoot,
                isolatedEnv({
                    HOME: receiverHome,
                    SPUR_PROJECTS_FILE: join(receiverHome, 'projects.json'),
                    SPUR_CALLERS_FILE: join(receiverHome, 'callers.json'),
                    SPUR_GATEWAY_EVENT_LOG: join(receiverHome, 'events.jsonl'),
                    SPUR_TELEMETRY_ENABLED: '0',
                    SPUR_AUTH_TOKEN_ENV: 'G94_FLEET_TOKEN',
                    G94_FLEET_TOKEN: fleetToken,
                }),
                cleanup,
            );
            try {
                if (!(await waitForHealth(`http://127.0.0.1:${receiverPort}/api/health`, 30_000))) {
                    throw new Error('fleet receiver never became healthy');
                }
                const baseUrl = `http://127.0.0.1:${receiverPort}/a2a/members/g94-receiver-worker`;
                const cardUrl = `${baseUrl}/.well-known/agent-card.json`;
                const publicCard = await httpJson(cardUrl);
                obs(`receiver public agent card is reachable → HTTP ${publicCard.status}`, publicCard.status === 200);
                const sendBody = JSON.stringify({
                    message: { messageId: 'g94-raw-1', role: 'user', parts: [{ text: 'raw fleet proof' }] },
                    configuration: { returnImmediately: true },
                });
                const noAuth = await httpJson(`${baseUrl}/message:send`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: sendBody,
                });
                const badAuth = await httpJson(`${baseUrl}/message:send`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-fleet-token' },
                    body: sendBody,
                });
                obs(
                    `real receiver refuses missing/wrong fleet credential → HTTP ${noAuth.status}/${badAuth.status}`,
                    noAuth.status === 401 && badAuth.status === 401,
                );

                const senderRoot = join(base, 'g94-sender');
                mkdirSync(join(senderRoot, '.spur'), { recursive: true });
                writeProjectConfig(senderRoot, 'g94-sender', [
                    'server:',
                    '  auth:',
                    '    tokenEnv: G94_SENDER_OP',
                    '    localApi: require',
                    'agent:',
                    '  fleet:',
                    '    enabled: true',
                    '    members:',
                    '      - id: remote',
                    `        a2a: ${baseUrl}`,
                    '        authEnv: G94_FLEET_TOKEN',
                ]);
                const liveEnv = getEnvVars();
                const previousSkip = liveEnv.SPUR_SKIP_GLOBAL_CONFIG;
                liveEnv.SPUR_SKIP_GLOBAL_CONFIG = 'true';
                let declaredAuthEnv = '';
                try {
                    const loaded = await loadSpurConfig(senderRoot);
                    const member = loaded.agent?.fleet?.members?.[0];
                    declaredAuthEnv = member?.authEnv ?? '';
                    observations.r5Member = {
                        instanceId: 'g94-receiver-worker',
                        a2a: baseUrl,
                        declaredAuthEnv,
                        preserved: declaredAuthEnv === 'G94_FLEET_TOKEN',
                    };
                } finally {
                    if (previousSkip === undefined) delete liveEnv.SPUR_SKIP_GLOBAL_CONFIG;
                    else liveEnv.SPUR_SKIP_GLOBAL_CONFIG = previousSkip;
                }
                obs('declared fleet member authEnv survives config load', declaredAuthEnv === 'G94_FLEET_TOKEN');
                const client = new A2aHttpClient({ env: { G94_FLEET_TOKEN: fleetToken } });
                const memberRef = {
                    instanceId: 'g94-receiver-worker',
                    member: 'worker',
                    a2a: baseUrl,
                    authEnv: declaredAuthEnv,
                };
                const resolved = await client.token(memberRef);
                obs('normal member transport resolves the declared outbound credential', resolved === fleetToken);
                const sent = await client.send(memberRef, 'g94 fleet credential proof', 'g94-fleet-msg-1');
                obs(
                    `receiver accepts the configured fleet credential (taskId present=${String(typeof sent.taskId === 'string' && sent.taskId !== '')})`,
                    typeof sent.taskId === 'string' && sent.taskId !== '',
                );
                const readBack = await client.get(memberRef, sent.taskId);
                obs(
                    `receiver task read-back succeeds after authenticated send (id=${readBack.id === sent.taskId})`,
                    readBack.id === sent.taskId,
                );
                const serverText = `${receiverProc.stdout}\n${receiverProc.stderr}`;
                scannedTexts.push(serverText);
                obs('receiver logs carry no configured fleet token value', !serverText.includes(fleetToken));
            } finally {
                await stopAll(cleanup, [receiverRoot]);
            }
        });

        // ── R6 shipped surfaces + real Settings view (General + Agents/A2A members) ──────────
        await scenario('R6', 'R6', 'Shipped surfaces expose only unified server auth settings', async (obs) => {
            const cleanup: CapturedProcess[] = [];
            const roots: string[] = [];
            const base = join(scratch, 'r6');
            mkdirSync(base, { recursive: true });
            const schema = JSON.parse(readFileSync(join(ROOT, 'apps/cli/schemas/spur-config.schema.json'), 'utf8')) as {
                properties?: {
                    server?: { properties?: Record<string, unknown> };
                    agent?: {
                        properties?: {
                            fleet?: { properties?: { members?: { items?: { properties?: Record<string, unknown> } } } };
                        };
                    };
                };
            };
            const serverProps = schema.properties?.server?.properties ?? {};
            const serverText = JSON.stringify(serverProps);
            const retiredSchemaKeys = ['allowUnauthenticated', 'allowUnauthenticatedApi', 'authEnv'].filter((key) =>
                serverText.includes(`"${key}"`),
            );
            const authProps = (serverProps.auth ?? {}) as { properties?: Record<string, unknown> };
            const localApiDefault = (authProps.properties?.localApi ?? {}) as { default?: string };
            const fleetAuthEnv =
                schema.properties?.agent?.properties?.fleet?.properties?.members?.items?.properties?.authEnv;
            obs('generated JSON schema server block removes all five retired keys', retiredSchemaKeys.length === 0);
            obs(
                'generated schema offers server.auth.tokenEnv/localApi (default require) and fleet member authEnv',
                authProps.properties?.tokenEnv !== undefined &&
                    authProps.properties?.localApi !== undefined &&
                    localApiDefault.default === 'require' &&
                    fleetAuthEnv !== undefined,
            );

            const configSources = [
                'config/config.example.yaml',
                'config/config.global.yaml',
                'apps/cli/config/config.example.yaml',
                'apps/cli/config/config.global.yaml',
            ];
            const surfaceResults: Record<string, unknown> = {};
            for (const file of configSources) {
                const text = readFileSync(join(ROOT, file), 'utf8');
                const active = text
                    .split('\n')
                    .filter((line) => !line.trim().startsWith('#'))
                    .join('\n');
                const retiredActive =
                    RETIRED_KEYS.some((key) => active.includes(key.split('.').pop() ?? '')) ||
                    /^\s*(authEnv|allowUnauthenticated|allowUnauthenticatedApi)\s*:/m.test(active);
                const unified =
                    text.includes('tokenEnv') &&
                    !/localApi:\s*warn\b/.test(text) &&
                    (text.includes('localApi: require') || file.includes('config.global.yaml'));
                surfaceResults[file] = { retiredActive, unified };
                obs(
                    `${file}: active lines expose unified auth only and no retired server keys`,
                    unified && !retiredActive,
                );
            }
            const envExample = readFileSync(join(ROOT, '.env.example'), 'utf8');
            const envActive = envExample
                .split('\n')
                .filter((line) => !line.trim().startsWith('#'))
                .join('\n');
            const envRetiredActive = envActive.includes('SPUR_MCP_AUTH_ENV') || envActive.includes('SPUR_A2A_AUTH_ENV');
            const envGuidance = envExample.includes('Rejected — setting either makes config loading FAIL (G94)');
            obs(
                '.env.example active lines have no retired selectors, unified auth keys are documented, retired names appear only in rejection guidance',
                !envRetiredActive &&
                    envExample.includes('SPUR_AUTH_TOKEN_ENV') &&
                    envExample.includes('SPUR_AUTH_LOCAL_API') &&
                    envGuidance,
            );
            const mcpJson = JSON.parse(readFileSync(join(ROOT, 'plugins/sp/mcp.json'), 'utf8')) as {
                mcpServers?: { spur?: { envVars?: string[] } };
            };
            const mcpEnvVars = mcpJson.mcpServers?.spur?.envVars ?? [];
            obs(
                'plugin mcp.json allowlist uses unified SPUR_AUTH_TOKEN_ENV only',
                mcpEnvVars.includes('SPUR_AUTH_TOKEN_ENV') &&
                    !mcpEnvVars.includes('SPUR_MCP_AUTH_ENV') &&
                    !mcpEnvVars.includes('SPUR_A2A_AUTH_ENV'),
            );
            const helpFiles = [
                'docs/help/environment_variables.md',
                'docs/help/cmd_serve.md',
                'docs/help/how_to_use_spur_for_daily_software_development.md',
                'docs/install.md',
                'plugins/sp/skills/spur-cli/references/self.md',
                'plugins/sp/skills/spur-cli/references/serve.md',
                'plugins/sp/skills/spur-cli/references/mcp-tools.md',
            ];
            const helpResults: Record<string, unknown> = {};
            const retiredIdentifiers = [...RETIRED_KEYS, 'SPUR_MCP_AUTH_ENV', 'SPUR_A2A_AUTH_ENV'];
            for (const file of helpFiles) {
                const text = readFileSync(join(ROOT, file), 'utf8');
                const lines = text.split('\n');
                const unified = /server\.auth\.(tokenEnv|localApi)|SPUR_AUTH_TOKEN_ENV|SPUR_AUTH_LOCAL_API/.test(text);
                const retiredLines = lines.flatMap((line, index) =>
                    retiredIdentifiers.some((identifier) => line.includes(identifier)) ? [index] : [],
                );
                const guidanceContext = /retir|G94|migrat|reject|no longer|do not set|fail(?:s|ing)? (?:to )?load/i;
                const badMention = retiredLines.find((index) => {
                    const window = lines.slice(Math.max(0, index - 3), Math.min(lines.length, index + 4)).join('\n');
                    return !guidanceContext.test(window);
                });
                const ok = unified && badMention === undefined;
                helpResults[file] = {
                    unified,
                    retiredMentions: retiredLines.length,
                    guidanceOnly: badMention === undefined,
                };
                obs(
                    `${file}: unified auth documented${retiredLines.length === 0 ? ' with no retired names' : ` and ${retiredLines.length} retired mention(s) confined to migration guidance`}`,
                    ok,
                );
            }
            obs(
                'config templates and maintained help migration guidance identify retired settings and replacements',
                readFileSync(join(ROOT, 'docs/install.md'), 'utf8').includes('G94 rejects') &&
                    readFileSync(join(ROOT, 'docs/help/environment_variables.md'), 'utf8').includes('Retired in G94'),
            );
            observations.builtSurfaces = {
                schema: {
                    retiredServerKeys: retiredSchemaKeys,
                    serverAuthKeys: Object.keys(authProps.properties ?? {}),
                    localApiDefault: localApiDefault.default ?? null,
                    fleetMemberAuthEnv: fleetAuthEnv !== undefined,
                },
                configs: surfaceResults,
                envExample: { retiredActive: envRetiredActive, guidance: envGuidance },
                pluginMcp: { envVars: mcpEnvVars },
                help: helpResults,
            };

            // Real Settings view in a built Board, signed in with the operator token.
            if (availableBrowserBinary() === undefined || buildDir === undefined) {
                obs('real browser + built Board available for Settings view', false);
            } else {
                const tokenEnv = 'G94_DEFAULT_OP';
                const operatorToken = 'g94-settings-operator-token';
                addSecret(operatorToken);
                const fleetMemberToken = 'g94-settings-fleet-member-token';
                addSecret(fleetMemberToken);
                const gatewayPort = await freePort();
                const install = makeInstall(base, 'settings', {
                    gatewayPort,
                    tokenEnv,
                    operatorToken,
                    extraEnv: { G94_FLEET_MEMBER_TOKEN: fleetMemberToken },
                });
                const alphaRoot = join(install.home, 'projects', 'alpha');
                writeProject(alphaRoot, 'alpha', install, [
                    '  mcp:',
                    '    enabled: true',
                    '  a2a:',
                    '    enabled: true',
                    'agent:',
                    '  fleet:',
                    '    enabled: true',
                    '    members:',
                    '      - id: coder',
                    '        executor: claude',
                    '      - id: remote',
                    '        a2a: http://127.0.0.1:9/a2a/members/g94-unused',
                    '        authEnv: G94_FLEET_MEMBER_TOKEN',
                ]);
                roots.push(alphaRoot);
                writeRegistry(install, [{ name: 'alpha', path: alphaRoot, port: 0 }]);
                linkBoard(alphaRoot, buildDir);
                try {
                    const alphaPort = await freePort();
                    await startProjectProcess('alpha', alphaRoot, alphaPort, '127.0.0.1', install, cleanup, {
                        G94_FLEET_MEMBER_TOKEN: fleetMemberToken,
                    });
                    writeRegistry(install, [{ name: 'alpha', path: alphaRoot, port: alphaPort }]);
                    await startGateway(install, cleanup);
                    browser = await launchBrowser();
                    browserVersion = browser.version;
                    const origin = `http://127.0.0.1:${alphaPort}`;
                    const page = await browser.newPage();
                    await browser.navigate(`${origin}/board`, page);
                    await waitForDom(
                        browser,
                        page,
                        'Boolean(document.querySelector("[data-testid=board-signin]"))',
                        'settings sign-in view',
                    );
                    await signInWithKeyboard(browser, page, operatorToken);
                    await waitForDom(
                        browser,
                        page,
                        'Boolean(document.querySelector("[data-testid=sidebar-collapse], [data-testid=sidebar-expand]"))',
                        'settings signed-in shell',
                    );
                    await browser.navigate(`${origin}/board/settings/general`, page);
                    await waitForDom(
                        browser,
                        page,
                        'Boolean(document.querySelector("[data-settings-shell]"))',
                        'settings general shell',
                    );
                    await waitForDom(
                        browser,
                        page,
                        'Boolean(document.querySelector("[data-services] [data-service-surface]"))',
                        'settings general services',
                    );
                    const generalText = await dom<string>(browser, page, 'document.body.innerText');
                    const generalDom = await dom<string>(browser, page, 'document.body.innerHTML');
                    await captureShot(browser, page, 'settings-general.png', screenshots, ARTIFACT_REL);
                    const retiredInSettings = [
                        'allowUnauthenticated',
                        'SPUR_MCP_AUTH_ENV',
                        'SPUR_A2A_AUTH_ENV',
                        'server.mcp.authEnv',
                        'server.a2a.authEnv',
                    ].filter((term) => generalText.includes(term));
                    obs(
                        `real Settings General view offers unified operator credential ${tokenEnv} (Bearer auth)`,
                        generalText.includes(tokenEnv) && generalText.includes('Bearer auth'),
                    );
                    obs(
                        `real Settings General view names no retired auth setting (${retiredInSettings.join(', ') || 'none'})`,
                        retiredInSettings.length === 0,
                    );
                    void generalDom;

                    await browser.navigate(`${origin}/board/projects/fleet`, page);
                    await waitForDom(
                        browser,
                        page,
                        'Boolean(document.querySelector("[data-a2a-members-section]")) && document.body.innerText.includes("G94_FLEET_MEMBER_TOKEN")',
                        'Projects › Fleet A2A members',
                    );
                    const agentsText = await dom<string>(browser, page, 'document.body.innerText');
                    await captureShot(browser, page, 'projects-fleet.png', screenshots, ARTIFACT_REL);
                    const retiredInAgents = [
                        'allowUnauthenticated',
                        'SPUR_MCP_AUTH_ENV',
                        'SPUR_A2A_AUTH_ENV',
                        'server.mcp.authEnv',
                        'server.a2a.authEnv',
                    ].filter((term) => agentsText.includes(term));
                    obs(
                        'real Projects › Fleet A2A members view retains the declared fleet member authEnv credential name',
                        agentsText.includes('G94_FLEET_MEMBER_TOKEN') && /set/.test(agentsText),
                    );
                    obs(
                        `real Projects › Fleet view names no retired auth setting (${retiredInAgents.join(', ') || 'none'})`,
                        retiredInAgents.length === 0,
                    );
                    observations.settingsView = {
                        general: {
                            operatorEnvVisible: generalText.includes(tokenEnv),
                            bearerAuthVisible: generalText.includes('Bearer auth'),
                            retiredTerms: retiredInSettings,
                        },
                        agents: {
                            fleetMemberCredentialVisible: agentsText.includes('G94_FLEET_MEMBER_TOKEN'),
                            retiredTerms: retiredInAgents,
                        },
                    };
                    await browser.close();
                    browser = undefined;
                } finally {
                    if (browser !== undefined) {
                        await browser.close().catch(() => undefined);
                        browser = undefined;
                    }
                    await stopAll(cleanup, roots);
                }
            }
        });

        // ── Sanitized secret scan over captured process streams, logs and event files ────────
        const leaks: string[] = [];
        let scannedSources = scannedTexts.length;
        for (const proc of resources.cleanup) {
            scannedTexts.push(`${proc.name}\n${proc.stdout}\n${proc.stderr}`);
        }
        // Collect event files written by installs created in scenarios under the main scratch.
        const eventFiles: string[] = [];
        const discover = (dir: string, depth = 0): void => {
            if (depth > 4 || !existsSync(dir)) return;
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name);
                if (entry.isDirectory()) discover(path, depth + 1);
                else if (entry.name.endsWith('gateway.events.jsonl') || entry.name.endsWith('serve-spawn.log'))
                    eventFiles.push(path);
            }
        };
        discover(scratch);
        for (const file of eventFiles) {
            scannedTexts.push(readFileSync(file, 'utf8'));
        }
        scannedSources += eventFiles.length;
        for (const secret of secrets) {
            for (const text of scannedTexts) {
                if (text.includes(secret)) leaks.push(`captured source includes a secret of length ${secret.length}`);
            }
        }
        const secretScan = {
            scannedSources,
            secretValues: secrets.size,
            leaks: leaks.length,
            status: leaks.length === 0 ? ('passed' as const) : ('failed' as const),
        };
        record(
            'G94-secret-scan',
            'R3',
            'scan G94 captured streams, event logs and diagnostics for issued credentials',
            leaks.length === 0 && secrets.size > 0,
            `${secrets.size} secrets scanned across ${scannedSources} captured sources; leaks=${leaks.length}`,
        );
        observations.secretScan = secretScan;
        observations.tools = tools;
        observations.releaseTree = {
            branch: observations.releasePrerequisite
                ? (observations.releasePrerequisite as { shippedRelease?: { branch?: string } }).shippedRelease?.branch
                : undefined,
            head: observations.releasePrerequisite
                ? (observations.releasePrerequisite as { shippedRelease?: { head?: string } }).shippedRelease?.head
                : undefined,
        };

        return {
            scenarios: [...scenarios].sort((a, b) => Number(a.scenario.slice(1)) - Number(b.scenario.slice(1))),
            tools,
            browserVersion,
            artifacts: { screenshots },
            secretScan,
            observations,
            releasePrerequisite: (observations.releasePrerequisite as Record<string, unknown> | undefined) ?? {
                status: 'pending',
                satisfied: false,
            },
            receiptSecrets: [...secrets],
        };
    } finally {
        if (browser !== undefined) await browser.close().catch(() => undefined);
        evilServer?.stop(true);
        await stopAll(resources.cleanup, resources.roots);
        if (buildDir !== undefined) removeBoardBuild(buildDir);
        if (!keep) rmSync(scratch, { recursive: true, force: true });
    }
}
