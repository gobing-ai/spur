/**
 * Real-browser proof of the Board sign-in session (G93 1706 AC1 / R1–R5).
 *
 * Builds the production Board, boots a real project server (`localApi: require`) and the
 * gateway proxy, then drives Chromium over CDP:
 * - direct HTTP Board: sign-in view → keyboard sign-in → HttpOnly SameSite=Strict cookie →
 *   protected write → live planning stream → cross-site write refused → sign-out clears the
 *   cookie, closes Board EventSources and blocks access again;
 * - prefixed gateway Board: the same one-sign-in flow through `/proj/*`;
 * - HTTPS-origin gateway: Secure cookie attribute and the same flow;
 * - open stream ends on caller revocation (short keepalive fixture).
 *
 * Screenshots are sanitized (token field empty or removed) under `.spur/run/1706-auth/`; the
 * receipt `.spur/run/1706-auth/receipt.json` records the browser version, resolved route/cookie
 * contract for 1709/1711 and per-scenario observations without credential values.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGatewayHandler, type GatewayDeps, issueCaller, revokeCaller } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from './test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

const browserReady = availableBrowserBinary() !== undefined;
const ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run/1706-auth');
const serverRoot = resolve(WEB_ROOT, '../server');
const OP_TOKEN = 'browser-proof-operator-token-1706';
const PREFIX = '/proj';
const PROXY_HOST = 'board.localhost';

interface ProjectServerProcess {
    port: number;
    origin: string;
    kill(): void;
}

function serverUrl(path: string): string {
    return JSON.stringify(pathToFileURL(join(serverRoot, path)).href);
}

async function startProjectServer(args: {
    root: string;
    build: string;
    home: string;
    callersFile: string;
    projectsFile: string;
    keepaliveMs: number;
}): Promise<ProjectServerProcess> {
    const script = `
        const [, root, build, home, callersFile, projectsFile, opToken, keepalive] = process.argv;
        const { createServerContext } = await import(${serverUrl('src/context.ts')});
        const { mockRuntime } = await import(${serverUrl('tests/middleware/helpers.ts')});
        const { createApp } = await import(${serverUrl('src/bootstrap.ts')});
        const { setSseKeepaliveIntervalMsForTests } = await import(${serverUrl('src/modules/sse/stream-helpers.ts')});
        const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
        setSseKeepaliveIntervalMsForTests(Number(keepalive));
        const env = {
            ...((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}),
            HOME: home,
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
            String(args.keepaliveMs),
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
    return {
        port,
        origin: `http://127.0.0.1:${port}`,
        kill: () => child.kill(),
    };
}

async function opensslCert(dir: string): Promise<{ cert: string; key: string } | null> {
    const certPath = join(dir, 'cert.pem');
    const keyPath = join(dir, 'key.pem');
    const generated = Bun.spawnSync(
        [
            '/usr/bin/openssl',
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-nodes',
            '-keyout',
            keyPath,
            '-out',
            certPath,
            '-days',
            '1',
            '-subj',
            '/CN=localhost',
        ],
        { stdout: 'ignore', stderr: 'ignore' },
    );
    if (generated.exitCode !== 0) return null;
    return { cert: await readFile(certPath, 'utf-8'), key: await readFile(keyPath, 'utf-8') };
}

let build: string | undefined;
let workspace: string | undefined;
let project: ProjectServerProcess | undefined;
let gateway: ReturnType<typeof Bun.serve> | undefined;
let tlsGateway: ReturnType<typeof Bun.serve> | undefined;
let evilPageServer: ReturnType<typeof Bun.serve> | undefined;
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
let receipt: Record<string, unknown> = {};

const screenshots: string[] = [];
const observations: Record<string, unknown> = {};

async function dom<T>(page: string, expression: string): Promise<T> {
    if (!browser) throw new Error('browser not started');
    return browser.evaluate<T>(expression, { sessionId: page });
}

async function waitFor(page: string, expression: string, label: string, timeoutMs = 30_000): Promise<void> {
    if (!browser) throw new Error('browser not started');
    try {
        await browser.waitFor(expression, { sessionId: page, label, timeoutMs });
    } catch (error) {
        let href = 'unknown';
        let body = '';
        try {
            href = await browser.evaluate<string>('location.href', { sessionId: page });
            body = await browser.evaluate<string>('(document.body?.innerText ?? "").slice(0, 400)', {
                sessionId: page,
            });
        } catch {
            // page unavailable
        }
        const failed = browser.failedRequests().slice(-10);
        const logs = browser.logEntries().slice(-10);
        throw new Error(
            `${label}: ${error instanceof Error ? error.message : String(error)} href=${href} body=${JSON.stringify(body)} failed=${JSON.stringify(failed)} logs=${JSON.stringify(logs)}`,
        );
    }
}

async function screenshot(page: string, name: string): Promise<void> {
    if (!browser) throw new Error('browser not started');
    const { data } = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
    await mkdir(ARTIFACT_DIR, { recursive: true });
    await writeFile(join(ARTIFACT_DIR, name), Buffer.from(data, 'base64'));
    screenshots.push(`.spur/run/1706-auth/${name}`);
}

async function installEventSourceSpy(page: string): Promise<void> {
    if (!browser) throw new Error('browser not started');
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
    page: string,
    url: string,
): Promise<
    Array<{
        name: string;
        value: string;
        httpOnly: boolean;
        sameSite?: string;
        path?: string;
        secure?: boolean;
        session?: boolean;
        expires?: number;
        domain?: string;
    }>
> {
    if (!browser) throw new Error('browser not started');
    const result = (await browser.send('Network.getCookies', { urls: [url] }, page)) as {
        cookies?: Array<{
            name: string;
            value: string;
            httpOnly: boolean;
            sameSite?: string;
            path?: string;
            secure?: boolean;
            session?: boolean;
            expires?: number;
            domain?: string;
        }>;
    };
    return result.cookies ?? [];
}

async function signInWithKeyboard(page: string, token: string): Promise<void> {
    if (!browser) throw new Error('browser not started');
    await waitFor(page, 'document.activeElement?.id === "board-signin-token"', 'token input autofocus');
    await browser.send('Input.insertText', { text: token }, page);
    await waitFor(page, 'document.querySelector("[data-testid=signin-token]").value.length > 0', 'token typed');
    // Tab moves focus to the submit button; Enter activates it from the keyboard.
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
        page,
        'Boolean(document.querySelector("[data-testid=sidebar-collapse], [data-testid=sidebar-expand]"))',
        'signed-in Board shell',
    );
}

async function crossSiteAttempt(page: string, target: string): Promise<{ status: number; failed: string[] }> {
    if (!browser) throw new Error('browser not started');
    const beforeFailures = browser.failedRequests().length;
    await dom(
        page,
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
    );
    await Bun.sleep(800);
    const failures = browser.failedRequests().slice(beforeFailures);
    const statusEntry = failures.find((entry) => /^\d{3} /.test(entry) && entry.includes(target));
    const status = statusEntry === undefined ? 0 : Number.parseInt(statusEntry.split(' ')[0] as string, 10);
    return { status, failed: failures };
}

async function assertSessionCookie(page: string, origin: string, secureExpected: boolean): Promise<void> {
    const cookies = await cookiesFor(page, origin);
    const session = cookies.find((cookie) => cookie.name === 'spur_board_session');
    expect(session).toBeDefined();
    expect(session?.httpOnly).toBeTrue();
    expect(session?.sameSite).toBe('Strict');
    expect(session?.path).toBe('/');
    expect(session?.secure).toBe(secureExpected);
    expect(session?.domain).not.toStartWith('.');
    const lifetimeMs = (session?.expires ?? 0) * 1000 - Date.now();
    expect(lifetimeMs).toBeGreaterThan(11 * 60 * 60 * 1000);
    expect(lifetimeMs).toBeLessThan(13 * 60 * 60 * 1000);
    // Page script cannot read the HttpOnly session cookie.
    const readable = await dom<string>(page, 'document.cookie');
    expect(readable).not.toContain('spur_board_session');
}

async function runBoardFlow(
    page: string,
    options: {
        label: string;
        origin: string;
        boardPath: string;
        apiBase: string;
        token: string;
        evilOrigin: string;
        secure: boolean;
    },
): Promise<void> {
    const { label, origin, boardPath, apiBase, token, evilOrigin, secure } = options;
    await browser?.navigate(`${origin}${boardPath}`, page);
    await waitFor(page, 'Boolean(document.querySelector("[data-testid=board-signin]"))', `${label} sign-in view`);
    await waitFor(page, 'document.activeElement?.id === "board-signin-token"', `${label} keyboard focus`);
    // Sanitized screenshot: sign-in view before any token is entered.
    await screenshot(page, `${label}-signin.png`);

    await signInWithKeyboard(page, token);
    await assertSessionCookie(page, origin, secure);
    await screenshot(page, `${label}-signed-in.png`);

    // Protected write through the authenticated cookie.
    const write = await dom<{ status: number; body: Record<string, unknown> }>(
        page,
        `(async () => {
            const response = await fetch(${JSON.stringify(`${apiBase}/inbox/messages`)}, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ to: 'operator', body: 'browser-proof write' }),
            });
            let body = {};
            try { body = await response.json(); } catch {}
            return { status: response.status, body };
        })()`,
    );
    expect(write.status).toBe(200);
    expect(JSON.stringify(write.body)).toContain('browser-proof write');

    // Live event stream with the session cookie.
    const live = await dom<{ ok: boolean; eventName?: string }>(
        page,
        `new Promise((resolve) => {
            const source = new EventSource(${JSON.stringify(`${apiBase}/events/planning`)});
            const timer = setTimeout(() => { source.close(); resolve({ ok: false }); }, 8000);
            source.onmessage = (event) => {
                try {
                    const frame = JSON.parse(event.data);
                    if (frame.eventName === 'connected') {
                        clearTimeout(timer);
                        window.__proofLiveSource = source;
                        resolve({ ok: true, eventName: frame.eventName });
                    }
                } catch {}
            };
        })`,
    );
    expect(live.ok).toBeTrue();
    expect(live.eventName).toBe('connected');
    await dom(page, '(() => { window.__proofLiveSource.close(); return true; })()');

    // A cross-site write from a different origin is refused (network failure captured from CDP).
    const evil = await browser?.newPage();
    if (!evil || !browser) throw new Error('browser not started');
    if (secure) await browser.send('Security.setIgnoreCertificateErrors', { ignore: true }, evil);
    await browser.navigate(`${evilOrigin}/`, evil);
    const crossSite = await crossSiteAttempt(evil, `${apiBase}/session`);
    expect([401, 403]).toContain(crossSite.status);
    const crossSiteWrite = await crossSiteAttempt(evil, `${apiBase}/inbox/messages`);
    expect([401, 403]).toContain(crossSiteWrite.status);

    // Board opens its shared planning stream; sign-out closes it and ends browser access.
    const beforeSignOut = await dom<Array<{ readyState: number }>>(
        page,
        'window.__spurSources.map((source) => ({ readyState: source.readyState }))',
    );
    expect(beforeSignOut.some((source) => source.readyState === 1)).toBeTrue();
    await browser?.click('[data-testid="sidebar-sign-out"]', page);
    await waitFor(page, 'Boolean(document.querySelector("[data-testid=board-signin]"))', `${label} sign-out`);
    await waitFor(
        page,
        'window.__spurSources.length > 0 && window.__spurSources.every((source) => source.readyState === 2)',
        `${label} tracked streams closed`,
    );
    const after = await cookiesFor(page, origin);
    expect(after.some((cookie) => cookie.name === 'spur_board_session')).toBeFalse();
    const postSignOut = await dom<number>(
        page,
        `(async () => { const response = await fetch(${JSON.stringify(`${apiBase}/project`)}); return response.status; })()`,
    );
    expect(postSignOut).toBe(401);
    await screenshot(page, `${label}-signed-out.png`);
    observations[label] = {
        write: write.status,
        live: live.eventName,
        crossSite: crossSite.status,
        crossSiteWrite: crossSiteWrite.status,
        postSignOut,
    };
}

beforeAll(async () => {
    if (!browserReady) return;
    const mk = await mkdtemp(join(tmpdir(), 'spur-session-browser-'));
    workspace = mk;
    const root = join(mk, 'project');
    const home = join(mk, 'home');
    await mkdir(root, { recursive: true });
    await mkdir(join(root, '.spur'), { recursive: true });
    await mkdir(join(home, '.config', 'spur'), { recursive: true });
    await writeFile(join(root, '.spur', 'config.yaml'), 'version: "1.2"\nname: alpha\n');
    const callersFile = join(mk, 'callers.json');
    const projectsFile = join(mk, 'projects.json');
    await writeFile(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [{ name: 'alpha', path: root, host: 'localhost', port: 0, prefix: PREFIX }],
        }),
    );

    build = await buildBoardToTemp();
    project = await startProjectServer({
        root,
        build,
        home,
        callersFile,
        projectsFile,
        keepaliveMs: 200,
    });

    const env = {
        ...getEnvVars(),
        HOME: home,
        SPUR_CALLERS_FILE: callersFile,
        SPUR_PROJECTS_FILE: projectsFile,
        SPUR_AUTH_TOKEN_ENV: 'OP',
        OP: OP_TOKEN,
    };
    const entry: ProjectEntry = {
        name: 'alpha',
        path: root,
        host: 'localhost',
        port: project.port,
        prefix: PREFIX,
    };
    const deps: GatewayDeps = {
        port: 0,
        listProjects: async () => [entry],
        ensureUpstream: async () => project?.port ?? 0,
        env,
        tokenEnv: 'OP',
        localApi: 'require',
        bindHost: '127.0.0.1',
        remoteAddress: () => '127.0.0.1',
        edge: { bindHost: '127.0.0.1', allowedHosts: ['localhost', PROXY_HOST] },
        boardAuthHost: PROXY_HOST,
    };
    const handler = createGatewayHandler(deps);
    gateway = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: handler });

    const keys = await opensslCert(mk);
    if (keys !== null) {
        tlsGateway = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            idleTimeout: 0,
            tls: { cert: keys.cert, key: keys.key },
            fetch: (request) => {
                const headers = new Headers(request.headers);
                headers.set('x-forwarded-proto', 'https');
                return handler(new Request(request, { headers }));
            },
        });
    }

    evilPageServer = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () =>
            new Response('<!doctype html><title>cross-site page</title><body>cross-site</body>', {
                headers: { 'content-type': 'text/html; charset=utf-8' },
            }),
    });

    browser = await launchBrowser();
    receipt = {
        browser: browser.version,
        operatorToken: '[redacted]',
        routes: {
            signIn: 'POST /api/session',
            signOut: 'DELETE /api/session',
            cookie: 'spur_board_session; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200; host-only; Secure on trusted HTTPS',
            directApiBase: '/api',
            gatewayApiBase: `${PREFIX}/api`,
        },
        screenshots,
        observations,
    };
}, 600_000);

afterAll(async () => {
    receipt = { ...receipt, screenshots, observations };
    await mkdir(ARTIFACT_DIR, { recursive: true });
    await writeFile(join(ARTIFACT_DIR, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
    await browser?.close();
    tlsGateway?.stop(true);
    gateway?.stop(true);
    evilPageServer?.stop(true);
    project?.kill();
    if (build) removeBoardBuild(build);
    if (workspace) await rm(workspace, { recursive: true, force: true });
});

describe.skipIf(!browserReady)('Board session sign-in browser proof (G93 1706 AC1)', () => {
    test('proxy-authenticated hostname opens the Board without a Spur session', async () => {
        if (!browser || !tlsGateway) throw new Error('HTTPS browser fixture missing');
        const page = await browser.newPage();
        await browser.send('Security.setIgnoreCertificateErrors', { ignore: true }, page);
        const origin = `https://${PROXY_HOST}:${tlsGateway.port}`;
        await browser.navigate(`${origin}${PREFIX}/board`, page);
        await waitFor(
            page,
            'Boolean(document.querySelector("[data-testid=sidebar-footer]"))',
            'Board loaded without a Spur session',
        );
        expect(await dom(page, 'document.querySelector("[data-testid=board-signin]") === null')).toBeTrue();
        expect(await dom(page, 'document.querySelector("[data-testid=sidebar-sign-out]") === null')).toBeTrue();
        expect((await cookiesFor(page, origin)).some((cookie) => cookie.name === 'spur_board_session')).toBeFalse();
        observations.proxy = { boardOpened: true, spurSession: false };
    }, 60_000);

    test('direct HTTP Board: one sign-in covers actions and streams; cross-site write refused; sign-out ends access', async () => {
        if (!browser || !project || !gateway || !evilPageServer) throw new Error('fixture missing');
        const page = await browser.newPage();
        await installEventSourceSpy(page);
        const evilOrigin = `http://127.0.0.1:${evilPageServer.port}`;
        await runBoardFlow(page, {
            label: 'direct',
            origin: project.origin,
            boardPath: '/board',
            apiBase: `${project.origin}/api`,
            token: OP_TOKEN,
            evilOrigin,
            secure: false,
        });

        // Open stream ends on caller revocation (short keepalive): a revoked caller loses stream access.
        const callersFile = join(workspace as string, 'callers.json');
        const caller = issueCaller({
            callerId: 'browser-stream-probe',
            scopes: ['api'],
            registryPath: callersFile,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        await waitFor(page, 'Boolean(document.querySelector("[data-testid=board-signin]"))', 'sign-in after sign-out');
        await signInWithKeyboard(page, caller.token);
        await dom(
            page,
            `(() => {
                window.__revokedLive = false;
                window.__revokedError = false;
                const source = new EventSource(${JSON.stringify(`${project?.origin}/api/events/planning`)});
                window.__revokedSource = source;
                source.onmessage = (event) => {
                    try { if (JSON.parse(event.data).eventName === 'connected') window.__revokedLive = true; } catch {}
                };
                source.onerror = () => { window.__revokedError = true; };
                return true;
            })()`,
        );
        await waitFor(page, 'window.__revokedLive === true', 'caller stream connected');
        revokeCaller('browser-stream-probe', callersFile);
        await waitFor(page, 'window.__revokedError === true', 'revoked stream cut on keepalive', 8000);
        await dom(page, '(() => { window.__revokedSource.close(); return true; })()');
        observations.streamRevocation = { live: true, endedAfterRevoke: true };
    }, 300_000);

    test('prefixed gateway Board: same session works for pages, actions and live events', async () => {
        if (!browser || !gateway || !project || !evilPageServer) throw new Error('fixture missing');
        const page = await browser.newPage();
        await installEventSourceSpy(page);
        const origin = `http://127.0.0.1:${gateway.port}`;
        const evilOrigin = `http://127.0.0.1:${evilPageServer.port}`;
        await runBoardFlow(page, {
            label: 'gateway',
            origin,
            boardPath: `${PREFIX}/board`,
            apiBase: `${origin}${PREFIX}/api`,
            token: OP_TOKEN,
            evilOrigin,
            secure: false,
        });
    }, 300_000);

    test('HTTPS-origin gateway: Secure cookie attribute and the same one-sign-in flow', async () => {
        if (!browser || !tlsGateway || !project || !evilPageServer) {
            if (browserReady && tlsGateway === undefined) {
                observations.https = 'openssl unavailable; HTTPS-origin fixture not run';
            }
            return;
        }
        const page = await browser.newPage();
        await browser.send('Security.setIgnoreCertificateErrors', { ignore: true }, page);
        await installEventSourceSpy(page);
        const origin = `https://localhost:${tlsGateway.port}`;
        const evilOrigin = `http://127.0.0.1:${evilPageServer.port}`;
        await runBoardFlow(page, {
            label: 'https',
            origin,
            boardPath: `${PREFIX}/board`,
            apiBase: `${origin}${PREFIX}/api`,
            token: OP_TOKEN,
            evilOrigin,
            secure: true,
        });
    }, 300_000);
});
