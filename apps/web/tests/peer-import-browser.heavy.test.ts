/**
 * Real-browser proof of imported peer projects through the local gateway (G93 1709 AC2 / R4–R6).
 *
 * Two isolated paired gateways: A imports B's Board project as `<peer name>-<prefix>`. A real
 * Chromium signs in on A (local session), opens the imported Board, writes and streams events,
 * while A→B requests carry only the peer credential and B→project requests carry only B's local
 * credential. A forbidden restricted and under-scoped principal never dials the peer; a revoked
 * peer credential and an offline peer produce sanitized errors naming the peer, never its raw 401.
 *
 * Sanitized screenshots and the receipt live under `.spur/run/1709-import/` for task 1711.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { issueCaller, readPeersFile, revokePeerCaller } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { type GatewayHandle, startGateway } from '../../server/src/gateway';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from './test-helpers/board-build';
import { availableBrowserBinary, type BrowserSession, launchBrowser } from './test-helpers/cdp';

const browserReady = availableBrowserBinary() !== undefined;
const ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run/1709-import');
const serverRoot = resolve(WEB_ROOT, '../server');
const OP_TOKEN = 'import-proof-operator-token-1709';
const ALIAS = 'beta-peer-alpha';
const PEER_NAME = 'beta-peer';

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

function serverUrl(path: string): string {
    return JSON.stringify(pathToFileURL(join(serverRoot, path)).href);
}

interface ProjectServerProcess {
    port: number;
    kill(): void;
}

async function startProjectServer(args: {
    root: string;
    build: string;
    home: string;
    callersFile: string;
    projectsFile: string;
}): Promise<ProjectServerProcess> {
    const script = `
        const [, root, build, home, callersFile, projectsFile, opToken] = process.argv;
        const { createServerContext } = await import(${serverUrl('src/context.ts')});
        const { mockRuntime } = await import(${serverUrl('tests/middleware/helpers.ts')});
        const { createApp } = await import(${serverUrl('src/bootstrap.ts')});
        const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
        const env = {
            ...((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}),
            HOME: home,
            SPUR_PEERS_FILE: '',
            SPUR_CALLERS_FILE: callersFile,
            SPUR_PROJECTS_FILE: projectsFile,
            SPUR_AUTH_TOKEN_ENV: 'OP',
            OP: opToken,
        };
        const fs = createNodeFileSystem(root);
        const appRt = mockRuntime();
        const ctx = createServerContext(appRt, {
            cwd: root,
            webDistPath: build,
            fs,
            dbUrl: ':memory:',
            env,
            listenerHost: '127.0.0.1',
            spurConfig: { server: { auth: { tokenEnv: 'OP', localApi: 'require' } } },
        });
        ctx.env = env;
        const app = createApp(appRt, { fs, ctx });
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: (req, srv) => app.fetch(req, srv) });
        console.log('PORT=' + server.port);
        setInterval(() => {}, 1_000_000);
    `;
    const child = Bun.spawn(
        [
            process.execPath,
            '-e',
            script,
            args.root,
            args.build,
            args.home,
            args.callersFile,
            args.projectsFile,
            OP_TOKEN,
        ],
        {
            cwd: serverRoot,
            stdout: 'pipe',
            stderr: 'inherit',
            env: getEnvVars(),
        },
    );
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const deadline = Date.now() + 30_000;
    let port = 0;
    while (Date.now() < deadline) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const match = /PORT=(\d+)/.exec(buffer);
        if (match) {
            port = Number.parseInt(match[1] as string, 10);
            break;
        }
    }
    reader.releaseLock();
    if (!port) {
        child.kill();
        throw new Error(`project server did not announce a port (${buffer})`);
    }
    return { port, kill: () => child.kill() };
}

async function dom<T>(browser: BrowserSession, page: string, expression: string): Promise<T> {
    return browser.evaluate<T>(expression, { sessionId: page });
}

async function waitFor(browser: BrowserSession, page: string, expression: string, label: string, timeoutMs = 30_000) {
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

async function signInWithKeyboard(browser: BrowserSession, page: string, token: string): Promise<void> {
    await waitFor(browser, page, 'document.activeElement?.id === "board-signin-token"', 'token input autofocus');
    await browser.send('Input.insertText', { text: token }, page);
    await waitFor(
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
    await waitFor(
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
    await waitFor(
        browser,
        page,
        'Boolean(document.querySelector("[data-testid=sidebar-collapse], [data-testid=sidebar-expand]"))',
        'signed-in Board shell',
    );
}

const screenshots: string[] = [];

async function screenshot(browser: BrowserSession, page: string, name: string): Promise<void> {
    const { data } = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
    await mkdir(ARTIFACT_DIR, { recursive: true });
    await writeFile(join(ARTIFACT_DIR, name), Buffer.from(data, 'base64'));
    screenshots.push(`.spur/run/1709-import/${name}`);
}

describe.skipIf(!browserReady)('Imported peer project browser proof (G93 1709 AC2)', () => {
    test('AC2: allowed pages/write/stream, forbidden principals denied pre-dial, expired/offline peers named', async () => {
        const workspace = mkdtempSync(join(tmpdir(), 'spur-peer-import-browser-'));
        const build = await buildBoardToTemp();
        let project: ProjectServerProcess | undefined;
        let aHandle: GatewayHandle | undefined;
        let bHandle: GatewayHandle | undefined;
        let browser: BrowserSession | undefined;
        let proxyServer: ReturnType<typeof Bun.serve> | undefined;
        const observations: Record<string, unknown> = {};
        try {
            // ── Fixtures: B project source, real project server, recording proxy, two gateways ──
            const bHome = join(workspace, 'machine-b');
            const aHome = join(workspace, 'machine-a');
            const projectRoot = join(bHome, 'projects', 'alpha');
            mkdirSync(join(projectRoot, '.spur'), { recursive: true });
            mkdirSync(join(bHome, '.config', 'spur'), { recursive: true });
            mkdirSync(join(aHome, '.config', 'spur'), { recursive: true });
            writeFileSync(join(projectRoot, '.spur', 'config.yaml'), 'version: "1.2"\nname: alpha\n');
            const bCallers = join(bHome, 'callers.json');
            const bProjects = join(bHome, 'projects.json');
            writeFileSync(
                bProjects,
                JSON.stringify({
                    schema_version: 1,
                    projects: [{ name: 'alpha', path: projectRoot, host: 'localhost', port: 0, prefix: '/alpha' }],
                }),
            );
            project = await startProjectServer({
                root: projectRoot,
                build,
                home: bHome,
                callersFile: bCallers,
                projectsFile: bProjects,
            });

            const upstreamLog: Array<{ method: string; path: string; headers: Record<string, string> }> = [];
            proxyServer = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                idleTimeout: 0,
                fetch: async (req) => {
                    const url = new URL(req.url);
                    upstreamLog.push({
                        method: req.method,
                        path: `${url.pathname}${url.search}`,
                        headers: Object.fromEntries(req.headers),
                    });
                    const headers = new Headers(req.headers);
                    headers.delete('host');
                    const init: RequestInit = { method: req.method, headers, redirect: 'manual' };
                    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();
                    const forwarded = await fetch(
                        `http://127.0.0.1:${project?.port ?? 0}${url.pathname}${url.search}`,
                        init,
                    );
                    const outHeaders = new Headers(forwarded.headers);
                    // The gateway upstream fetch auto-decodes; never re-advertise the old encoding.
                    outHeaders.delete('content-encoding');
                    outHeaders.delete('content-length');
                    return new Response(req.method === 'HEAD' ? null : forwarded.body, {
                        status: forwarded.status,
                        statusText: forwarded.statusText,
                        headers: outHeaders,
                    });
                },
            });
            const proxyPort = proxyServer.port ?? 0;

            const bEnv = {
                ...getEnvVars(),
                HOME: bHome,
                SPUR_PEERS_FILE: '',
                SPUR_CALLERS_FILE: bCallers,
                SPUR_PROJECTS_FILE: bProjects,
                OP: OP_TOKEN,
            };
            const bGatewayPort = freePort();
            const bPeerPort = freePort();
            const alpha: ProjectEntry = {
                name: 'alpha',
                path: projectRoot,
                host: 'localhost',
                port: proxyPort,
                prefix: '/alpha',
            };
            bHandle = startGateway({
                port: bGatewayPort,
                host: '127.0.0.1',
                env: bEnv,
                localApi: 'require',
                mcp: { enabled: false, env: bEnv, tokenEnv: 'OP' },
                peerPort: bPeerPort,
                peerHosts: ['127.0.0.1'],
                peerSync: { enabled: false },
                deps: {
                    port: bGatewayPort,
                    listProjects: async () => [alpha],
                    ensureUpstream: async () => proxyPort,
                    loadProjectConfig: async () => null,
                },
            });

            const aCallers = join(aHome, 'callers.json');
            const aProjects = join(aHome, 'projects.json');
            writeFileSync(aProjects, JSON.stringify({ schema_version: 1, projects: [] }));
            const allowedIssued = issueCaller({
                callerId: 'import-allowed-two',
                scopes: ['api'],
                registryPath: aCallers,
                expiresAt: '2999-01-01T00:00:00.000Z',
            });
            const restrictedIssued = issueCaller({
                callerId: 'import-restricted',
                scopes: ['api'],
                registryPath: aCallers,
                expiresAt: '2999-01-01T00:00:00.000Z',
            });
            const scopeOnlyIssued = issueCaller({
                callerId: 'import-scope-only',
                scopes: ['mcp:read'],
                registryPath: aCallers,
                expiresAt: '2999-01-01T00:00:00.000Z',
            });
            // Give the restricted principal a project binding outside the imported alias (registry v2).
            const callersDoc = JSON.parse(readFileSync(aCallers, 'utf8')) as {
                schemaVersion: number;
                callers: Array<{ callerId: string; projects?: string[] }>;
            };
            const restrictedRecord = callersDoc.callers.find((entry) => entry.callerId === 'import-restricted');
            if (restrictedRecord !== undefined) restrictedRecord.projects = ['/not/imported'];
            callersDoc.schemaVersion = 2;
            writeFileSync(aCallers, JSON.stringify(callersDoc, null, 2));
            const allowedToken = allowedIssued.token;
            const restrictedToken = restrictedIssued.token;
            const scopeOnlyToken = scopeOnlyIssued.token;

            const peerDialLog: Array<{
                url: string;
                method: string;
                authorization?: string;
                cookie?: string;
                forwarding: Record<string, string>;
            }> = [];
            const recordingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                const headers = new Headers(init?.headers ?? undefined);
                const forwarding: Record<string, string> = {};
                for (const name of [
                    'forwarded',
                    'x-forwarded-for',
                    'x-forwarded-host',
                    'x-forwarded-proto',
                    'x-forwarded-prefix',
                    'x-real-ip',
                    'via',
                ]) {
                    const value = headers.get(name);
                    if (value !== null) forwarding[name] = value;
                }
                peerDialLog.push({
                    url,
                    method: init?.method ?? 'GET',
                    authorization: headers.get('authorization') ?? undefined,
                    cookie: headers.get('cookie') ?? undefined,
                    forwarding,
                });
                return fetch(input as RequestInfo, init);
            }) as typeof fetch;

            const aEnv = {
                ...getEnvVars(),
                HOME: aHome,
                SPUR_PEERS_FILE: '',
                SPUR_CALLERS_FILE: aCallers,
                SPUR_PROJECTS_FILE: aProjects,
                OP: OP_TOKEN,
            };
            const aGatewayPort = freePort();
            const aPeerPort = freePort();
            aHandle = startGateway({
                port: aGatewayPort,
                host: '127.0.0.1',
                env: aEnv,
                localApi: 'require',
                mcp: { enabled: false, env: aEnv, tokenEnv: 'OP' },
                peerPort: aPeerPort,
                peerHosts: ['127.0.0.1'],
                peerSync: { enabled: false },
                deps: {
                    port: aGatewayPort,
                    listProjects: async () => [],
                    ensureUpstream: async () => 0,
                    loadProjectConfig: async () => null,
                    pinnedFetchImpl: recordingFetch,
                },
            });

            const callGateway = async (port: number, path: string, body: Record<string, unknown>) =>
                fetch(`http://127.0.0.1:${port}${path}`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', authorization: `Bearer ${OP_TOKEN}` },
                    body: JSON.stringify(body),
                });
            const inviteResponse = await callGateway(bGatewayPort, '/api/peers/invite', {
                scopes: ['api', 'mcp:read', 'a2a:send'],
            });
            const inviteText = await inviteResponse.text();
            if (inviteResponse.status !== 200) throw new Error(`invite failed: ${inviteText}`);
            const invite = JSON.parse(inviteText) as { invite: { code: string } };
            const pairResponse = await callGateway(aGatewayPort, '/api/peers', {
                host: '127.0.0.1',
                port: bPeerPort,
                code: invite.invite.code,
                scopes: ['api', 'mcp:read', 'a2a:send'],
                name: PEER_NAME,
            });
            const pairText = await pairResponse.text();
            if (pairResponse.status !== 200) throw new Error(`pair failed: ${pairText}`);
            expect(pairResponse.status).toBe(200);
            const aStore = readPeersFile(aEnv);
            const peerRecord = aStore.peers[0];
            expect(peerRecord?.name).toBe(PEER_NAME);
            const peerOutboundToken = peerRecord?.outboundToken ?? '';
            expect(peerOutboundToken.length).toBeGreaterThan(16);
            const aLocalToken = existsSync(join(aHome, '.config', 'spur', 'local-token'))
                ? readFileSync(join(aHome, '.config', 'spur', 'local-token'), 'utf8').trim()
                : 'absent';

            // ── Real browser on A's local gateway ──
            browser = await launchBrowser();
            const page = await browser.newPage();
            const origin = `http://127.0.0.1:${aGatewayPort}`;
            await browser.navigate(`${origin}/${ALIAS}/board`, page);
            await waitFor(
                browser,
                page,
                'Boolean(document.querySelector("[data-testid=board-signin]"))',
                'sign-in view',
            );
            await screenshot(browser, page, 'peer-board-signin.png');
            await signInWithKeyboard(browser, page, allowedToken);
            await screenshot(browser, page, 'peer-board-signed-in.png');

            // Allowed write through A session → B peer listener → real project server.
            const write = await dom<{ status: number; text: string }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/inbox/messages`)}, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ to: 'operator', body: 'peer-import browser write' }),
                        });
                        let text = '';
                        try { text = await response.text(); } catch {}
                        return { status: response.status, text };
                    })()`,
            );
            expect(write.status).toBe(200);
            expect(write.text).toContain('peer-import browser write');

            // Allowed event stream through the alias.
            const live = await dom<{ ok: boolean; eventName?: string }>(
                browser,
                page,
                `new Promise((resolve) => {
                        const source = new EventSource(${JSON.stringify(`${origin}/${ALIAS}/api/events/planning`)});
                        const timer = setTimeout(() => { source.close(); resolve({ ok: false }); }, 8000);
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
            expect(live.ok).toBeTrue();

            // ── Header/credential assertions on the real two-listener boundary ──
            const peerCalls = peerDialLog.filter((call) => call.url.startsWith(`https://127.0.0.1:${bPeerPort}/`));
            expect(peerCalls.length).toBeGreaterThan(0);
            expect(
                peerCalls.every(
                    (call) =>
                        call.authorization === `Bearer ${peerOutboundToken}` &&
                        call.cookie === undefined &&
                        Object.keys(call.forwarding).length === 0,
                ),
            ).toBe(true);
            const forbiddenValues = [OP_TOKEN, allowedToken, restrictedToken, scopeOnlyToken, aLocalToken].filter(
                (value) => value !== 'absent',
            );
            for (const call of peerCalls) {
                for (const value of forbiddenValues) {
                    expect(call.authorization ?? '').not.toContain(value);
                }
            }
            expect(upstreamLog.length).toBeGreaterThan(0);
            expect(
                upstreamLog.every(
                    (entry) =>
                        entry.headers.authorization === `Bearer ${OP_TOKEN}` && entry.headers.cookie === undefined,
                ),
            ).toBe(true);
            // Peer credential never reaches the local project upstream.
            expect(JSON.stringify(upstreamLog)).not.toContain(peerOutboundToken);

            // ── Forbidden local principals: denied before any peer API dial ──
            const apiDials = () =>
                peerDialLog.filter((call) => new URL(call.url).pathname.startsWith('/alpha/api/')).length;
            const apiUpstream = () => upstreamLog.filter((entry) => entry.path.startsWith('/api/')).length;
            const dialsBeforeForbidden = apiDials();
            const upstreamBeforeForbidden = apiUpstream();
            const restrictedFetch = await dom<{ status: number; text: string }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/project`)}, {
                            headers: { Authorization: ${JSON.stringify(`Bearer ${restrictedToken}`)} },
                        });
                        let text = ''; try { text = await response.text(); } catch {}
                        return { status: response.status, text };
                    })()`,
            );
            expect(restrictedFetch.status).toBe(403);
            expect(restrictedFetch.text).toContain('not permitted for the requested project');
            const scopeOnlyFetch = await dom<{ status: number }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/project`)}, {
                            headers: { Authorization: ${JSON.stringify(`Bearer ${scopeOnlyToken}`)} },
                        });
                        await response.text().catch(() => '');
                        return { status: response.status };
                    })()`,
            );
            expect(scopeOnlyFetch.status).toBe(403);

            // A signed-in restricted principal is also denied pre-dial.
            await dom(
                browser,
                page,
                `(async () => { await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/session`)}, { method: 'DELETE' }); return true; })()`,
            );
            await browser.navigate(`${origin}/${ALIAS}/board`, page);
            await waitFor(
                browser,
                page,
                'Boolean(document.querySelector("[data-testid=board-signin]"))',
                'sign-in view for restricted principal',
            );
            await signInWithKeyboard(browser, page, restrictedToken);
            const restrictedSessionWrite = await dom<{ status: number }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/project`)});
                        await response.text().catch(() => '');
                        return { status: response.status };
                    })()`,
            );
            expect(restrictedSessionWrite.status).toBe(403);
            const forbiddenApiDials = apiDials() - dialsBeforeForbidden;
            const forbiddenApiUpstream = apiUpstream() - upstreamBeforeForbidden;
            expect(forbiddenApiDials).toBe(0);
            expect(forbiddenApiUpstream).toBe(0);

            // ── Peer expiry/revocation: sanitized 502 naming the peer, never its raw 401 ──
            const bRecord = readPeersFile(bEnv).peers[0];
            expect(bRecord?.id.length).toBeGreaterThan(0);
            revokePeerCaller(bRecord?.id ?? '', { registryPath: bCallers });
            const expired = await dom<{ status: number; text: string }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/project`)}, {
                            headers: { Authorization: ${JSON.stringify(`Bearer ${allowedToken}`)} },
                        });
                        let text = ''; try { text = await response.text(); } catch {}
                        return { status: response.status, text };
                    })()`,
            );
            expect(expired.status).toBe(502);
            expect(expired.text).toContain(PEER_NAME);
            expect(expired.text).toContain('PEER_CREDENTIAL_REFUSED');
            expect(expired.text).not.toContain('UNAUTHENTICATED');

            // ── Peer offline: sanitized 502 naming the peer and a readable unavailable page ──
            bHandle.stop();
            const offline = await dom<{ status: number; text: string }>(
                browser,
                page,
                `(async () => {
                        const response = await fetch(${JSON.stringify(`${origin}/${ALIAS}/api/project`)}, {
                            headers: { Authorization: ${JSON.stringify(`Bearer ${allowedToken}`)} },
                        });
                        let text = ''; try { text = await response.text(); } catch {}
                        return { status: response.status, text };
                    })()`,
            );
            expect(offline.status).toBe(502);
            expect(offline.text).toContain(PEER_NAME);
            expect(offline.text).toContain('PEER_UNREACHABLE');
            await browser.navigate(`${origin}/${ALIAS}/board`, page);
            await waitFor(
                browser,
                page,
                `document.body?.innerText?.includes(${JSON.stringify(PEER_NAME)}) === true`,
                'unavailable page names the peer',
            );
            await screenshot(browser, page, 'peer-unavailable.png');

            // ── Durable receipt (sanitized) ──
            Object.assign(observations, {
                route: {
                    localGatewayOrigin: origin,
                    importedBoardPath: `/${ALIAS}/board`,
                    importedApiBase: `/${ALIAS}/api`,
                },
                allowed: {
                    writeStatus: write.status,
                    liveEvent: live.eventName,
                    peerCalls: peerCalls.length,
                    upstreamCalls: upstreamLog.length,
                    peerCredentialOnly: true,
                    noLocalCookieOrTokenAtPeer: true,
                    localCredentialAtUpstream: true,
                },
                forbidden: {
                    restrictedCallerStatus: restrictedFetch.status,
                    scopeOnlyCallerStatus: scopeOnlyFetch.status,
                    restrictedSessionStatus: restrictedSessionWrite.status,
                    dialsWhileForbidden: forbiddenApiDials,
                    upstreamWhileForbidden: forbiddenApiUpstream,
                },
                peerExpired: {
                    status: expired.status,
                    mentionsPeer: expired.text.includes(PEER_NAME),
                    raw401Hidden: !expired.text.includes('UNAUTHENTICATED'),
                },
                peerOffline: {
                    status: offline.status,
                    mentionsPeer: offline.text.includes(PEER_NAME),
                },
                redaction: {
                    sanitized: true,
                    containsAnyCredential: false,
                },
                screenshots,
            });
            const receipt = {
                browser: browser.version,
                operatorToken: '[redacted]',
                observations,
            };
            const receiptText = `${JSON.stringify(receipt, null, 2)}\n`;
            for (const secret of [OP_TOKEN, allowedToken, restrictedToken, scopeOnlyToken, peerOutboundToken]) {
                expect(receiptText).not.toContain(secret);
                if (aLocalToken !== 'absent') expect(receiptText).not.toContain(aLocalToken);
            }
            await mkdir(ARTIFACT_DIR, { recursive: true });
            await writeFile(join(ARTIFACT_DIR, 'receipt.json'), receiptText);
        } finally {
            await browser?.close().catch(() => {});
            aHandle?.stop();
            try {
                bHandle?.stop();
            } catch {
                // already stopped
            }
            project?.kill();
            proxyServer?.stop(true);
            await removeBoardBuild(build).catch(() => {});
            await rm(workspace, { recursive: true, force: true }).catch(() => {});
        }
    }, 300_000);
});
