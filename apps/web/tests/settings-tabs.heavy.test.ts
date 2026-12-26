import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getEnvVars } from '@gobing-ai/spur-config';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from './test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

const ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run/1630-build');
const STATUS_ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run/1631-build');
const ENV_SECRET = 'fake-env-secret-77';
const INLINE_SECRET = 'fake-inline-secret-42';
const AUTH_SELECTED_SECRET = 'selectedcred1988';
const GLOBAL_CONFIG_NAME = 'settings-e2e-global';

interface ApiCapture {
    url: string;
    status: number;
    body: string;
}

test.skipIf(availableBrowserBinary() === undefined)(
    'Settings tabs work end to end in a real browser against the real server',
    async () => {
        const mkroot = await mkdtemp(join(tmpdir(), 'spur-settings-e2e-'));
        // Fleet member ids derive from the project slug: the temp suffix must be lowercase to stay valid.
        const root = join(dirname(mkroot), basename(mkroot).toLowerCase());
        await rename(mkroot, root);
        let build: string | undefined;
        let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
        let server: ReturnType<typeof Bun.spawn> | undefined;
        let gateway: ReturnType<typeof Bun.serve> | undefined;
        try {
            const home = join(root, 'home');
            await mkdir(join(home, '.config', 'spur'), { recursive: true });
            await writeFile(join(home, '.config', 'spur', 'config.yaml'), `name: ${GLOBAL_CONFIG_NAME}\n`);
            await mkdir(join(root, '.spur', 'decisions'), { recursive: true });
            await writeFile(
                join(root, '.spur', 'config.yaml'),
                [
                    'version: "1.2"',
                    'name: settings-e2e',
                    'server:',
                    '    auth:',
                    '        tokenEnv: SPUR_MCP_TOKEN',
                    '    mcp:',
                    '        enabled: true',
                    'agent:',
                    '    executors:',
                    '        - name: probe',
                    '          agent: claude',
                    `          api_key: ${INLINE_SECRET}`,
                    '    fleet:',
                    '        enabled: true',
                    '        members:',
                    '            - id: alpha',
                    '              executor: probe',
                    '',
                ].join('\n'),
            );
            await mkdir(join(root, '.spur', 'workflows'), { recursive: true });
            await writeFile(
                join(root, '.spur', 'workflows', 'settings-e2e-flow.yaml'),
                'name: settings-e2e-flow\nkind: state-machine\ninitialState: start\nterminalStates: [done]\nstates:\n  - id: start\n  - id: done\ntransitions:\n  - from: start\n    to: done\n    trigger: proceed\n',
            );
            // Stand-in gateway health endpoint for the served-gateway branch of General.
            gateway = Bun.serve({
                hostname: '127.0.0.1',
                port: 0,
                fetch: () =>
                    Response.json({
                        counters: {
                            since: new Date(Date.now() - 4_500).toISOString(),
                            requests: 0,
                            status4xx: 0,
                            status5xx: 0,
                            upstreamRestarts: {},
                        },
                        mcp: { enabled: false, auth: { envName: '', tokenPresent: false } },
                    }),
            });
            await writeFile(
                join(root, '.spur', 'decisions', 'e2e-choice.yaml'),
                [
                    'version: 1',
                    'decisions:',
                    '    e2e-pick:',
                    '        type: choice',
                    '        description: Which option wins the E2E fixture?',
                    '        instructions: Answer with the fallback option when unsure.',
                    '        fallback: beta',
                    '        criteria:',
                    '            alpha: first option',
                    '            beta: second option',
                    '',
                ].join('\n'),
            );

            build = await buildBoardToTemp();
            const serverRoot = join(WEB_ROOT, '../server');
            const contextUrl = pathToFileURL(join(serverRoot, 'src/context.ts')).href;
            const bootstrapUrl = pathToFileURL(join(serverRoot, 'src/bootstrap.ts')).href;
            const serverConfigUrl = pathToFileURL(join(serverRoot, 'src/server-config.ts')).href;
            const helpersUrl = pathToFileURL(join(serverRoot, 'tests/middleware/helpers.ts')).href;
            server = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `const [, root, build] = process.argv;
                    const { createServerContext } = await import(${JSON.stringify(contextUrl)});
                    const { mockRuntime } = await import(${JSON.stringify(helpersUrl)});
                    const { createApp } = await import(${JSON.stringify(bootstrapUrl)});
                    const { serverBootstrapConfig } = await import(${JSON.stringify(serverConfigUrl)});
                    const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
                    const { getEnvVars } = await import('@gobing-ai/spur-config');
                    const fs = createNodeFileSystem(root);
                    const appRt = mockRuntime();
                    const ctx = createServerContext(appRt, { cwd: root, webDistPath: build, fs, dbUrl: ':memory:', bootConfig: serverBootstrapConfig(getEnvVars()) });
                    const app = createApp(appRt, { fs, ctx });
                    const srv = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: app.fetch });
                    console.log(srv.url.href);`,
                    root,
                    build,
                ],
                {
                    cwd: serverRoot,
                    stdout: 'pipe',
                    stderr: 'inherit',
                    env: {
                        ...getEnvVars(),
                        HOME: home,
                        SPUR_GATEWAY_PORT: String(gateway.port),
                        SPUR_AUTH_LOCAL_API: 'warn',
                        SPUR_AUTH_TOKEN_ENV: 'SPUR_MCP_NAMESPACE',
                        SPUR_MCP_ENABLED: 'true',
                        SPUR_FAKE_API_TOKEN: ENV_SECRET,
                        SPUR_MCP_TOKEN: ENV_SECRET,
                        SPUR_MCP_NAMESPACE: AUTH_SELECTED_SECRET,
                    },
                },
            );
            const stdout = server.stdout as ReadableStream<Uint8Array> | undefined;
            if (stdout === undefined) throw new Error('The Settings fixture server has no stdout pipe.');
            const reader = stdout.getReader();
            const decoder = new TextDecoder();
            let origin = '';
            try {
                while (!origin.includes('\n')) {
                    const chunk = await reader.read();
                    if (chunk.done) throw new Error('The Settings fixture server exited before listening.');
                    origin += decoder.decode(chunk.value, { stream: true });
                }
            } finally {
                reader.releaseLock();
            }
            origin = origin.trim();

            browser = await launchBrowser();
            const b = browser;
            const page = await browser.newPage();
            const evaluate = <T>(expression: string) => b.evaluate<T>(expression, { sessionId: page });
            const wait = (selector: string, label = selector) =>
                b.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, {
                    sessionId: page,
                    label,
                });
            const click = (selector: string) => b.click(selector, page);
            const screenshot = async (name: string) => {
                await mkdir(ARTIFACT_DIR, { recursive: true });
                const capture = (await b.send('Page.captureScreenshot', { format: 'png' }, page)) as {
                    data: string;
                };
                await writeFile(join(ARTIFACT_DIR, name), Buffer.from(capture.data, 'base64'));
            };
            const pressEscape = async () => {
                for (const type of ['keyDown', 'keyUp']) {
                    await b.send(
                        'Input.dispatchKeyEvent',
                        { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                        page,
                    );
                }
            };

            const tabsVisited: string[] = [];
            await browser.navigate(new URL('/board/settings/general', origin).href, page);

            // ── General tab ──
            await wait('#settings-tab-general');
            await wait('[data-general-view]');
            await wait('[data-runtime-grid]');
            await wait('[data-dependency-table]');
            await wait('[data-env-vars]');
            await wait('[data-paths] tbody tr');
            await wait('[data-services]');
            expect(
                await evaluate<boolean>(`Boolean(document.querySelector('[data-reload-button][aria-label] svg'))`),
            ).toBe(true);
            tabsVisited.push('general');

            // Tab strip Home/End roving focus (R2).
            await evaluate(`(() => {
                document.querySelector('#settings-tab-general').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
            })()`);
            await browser.waitFor(
                `document.querySelector('#settings-tab-workflows')?.getAttribute('aria-selected') === 'true'`,
                { sessionId: page, label: 'End selects last tab' },
            );
            await evaluate(`(() => {
                document.querySelector('#settings-tab-workflows').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
            })()`);
            await browser.waitFor(
                `document.querySelector('#settings-tab-general')?.getAttribute('aria-selected') === 'true'`,
                { sessionId: page, label: 'Home selects first tab' },
            );

            await wait('[data-paths] tbody tr');
            await wait('[data-services] > div');

            // The actual server database target is reported without invented paths.
            const runtimeText = await evaluate<string>(`document.querySelector('[data-runtime-grid]').textContent`);
            expect(runtimeText).toContain('Database target');
            expect(runtimeText).toContain('in-memory');
            const pathLabels = await evaluate<string[]>(
                `[...document.querySelectorAll('[data-paths] tbody tr td:first-child')].map((cell) => cell.textContent)`,
            );
            expect(pathLabels).not.toContain('Project database');

            // Environment tables use exactly Name / Description / Value with safe auth references.
            const envHeaders = await evaluate<string[][]>(
                `[...document.querySelectorAll('[data-env-vars] table thead tr')].map((row) => [...row.querySelectorAll('th')].map((th) => th.textContent.trim()))`,
            );
            expect(envHeaders.length).toBeGreaterThan(0);
            for (const header of envHeaders) expect(header).toEqual(['Name', 'Description', 'Value']);
            const envRows = await evaluate<Record<string, string>>(`(() => {
                const out = {};
                for (const row of document.querySelectorAll('[data-env-var]')) out[row.getAttribute('data-env-var')] = row.textContent;
                return out;
            })()`);
            expect(envRows.SPUR_MCP_NAMESPACE).toContain('chars');
            expect(envRows.SPUR_MCP_TOKEN).toContain('chars');
            // G94 retired the per-surface selectors: they are not offered in the env inventory.
            expect(envRows.SPUR_A2A_AUTH_ENV).toBeUndefined();
            expect(envRows.SPUR_MCP_AUTH_ENV).toBeUndefined();
            expect(envRows.SPUR_MCP_NAMESPACE).not.toContain(AUTH_SELECTED_SECRET);
            expect(envRows.SPUR_MCP_TOKEN).not.toContain(ENV_SECRET);

            // Standalone backend until the gateway fixture answers.
            expect(await evaluate<string>(`document.querySelector('[data-services]').textContent`)).toContain(
                'Standalone backend',
            );
            expect(await evaluate<number>(`document.querySelectorAll('[data-service-surface]').length`)).toBe(4);
            expect(
                await evaluate<string>(`document.querySelector('[data-service-surface="project-mcp"]').textContent`),
            ).toContain('spur mcp --url ');

            // Count Board requests and route the integrations status call under a gateway prefix.
            await evaluate(`(() => {
                const orig = window.fetch.bind(window);
                window.__refreshCounts = {};
                window.__gatewayServed = false;
                window.fetch = (input, init) => {
                    const req = input instanceof Request ? input : new Request(input, init);
                    const url = req.url;
                    const key = url.includes('/integrations/status') ? 'integrations'
                        : url.includes('/project/settings/general') ? 'general'
                        : url.includes('/project/configs') ? 'configs'
                        : url.includes('/project/settings/status') ? 'status'
                        : url.includes('/project/settings/decisions') ? 'decisions' : 'other';
                    window.__refreshCounts[key] = (window.__refreshCounts[key] || 0) + 1;
                    if (window.__gatewayServed && url.includes('/integrations/status')) {
                        const headers = new Headers(req.headers);
                        headers.set('x-forwarded-prefix', '/spur-new');
                        // A gateway-served request is external ingress, so G93/G94 require a credential.
                        headers.set('Authorization', 'Bearer ${AUTH_SELECTED_SECRET}');
                        return orig(new Request(req, { headers }));
                    }
                    return orig(input, init);
                };
            })()`);
            await evaluate(`window.__gatewayServed = true`);
            const countsBeforeGeneral = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            await click('[data-general-view] [data-reload-button]');
            await browser.waitFor(
                `!document.querySelector('[data-services]').textContent.includes('Standalone backend')`,
                { sessionId: page, label: 'gateway served state rendered' },
            );
            const generalRefresh = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            expect(generalRefresh.general).toBeGreaterThan(countsBeforeGeneral.general ?? 0);
            expect(generalRefresh.integrations).toBeGreaterThan(countsBeforeGeneral.integrations ?? 0);
            const servedGatewayText = await evaluate<string>(`document.querySelector('[data-services]').textContent`);
            expect(servedGatewayText).toContain('http://127.0.0.1:');
            expect(servedGatewayText).toContain('·');
            expect(servedGatewayText).not.toContain('Startup time unavailable');
            expect(await evaluate<number>(`document.querySelectorAll('[data-service-surface]').length`)).toBe(4);

            // Both themes render the General tab.
            await evaluate(`document.documentElement.setAttribute('data-theme', 'dark')`);
            await screenshot('settings-general.png');
            await evaluate(`document.documentElement.setAttribute('data-theme', 'light')`);
            await screenshot('settings-general-light.png');
            const themeBg = await evaluate<string>(`getComputedStyle(document.body).backgroundColor`);
            expect(themeBg.length).toBeGreaterThan(0);
            await evaluate(`document.documentElement.setAttribute('data-theme', 'dark')`);

            // ── Config tab ──
            await click('#settings-tab-config');
            await wait('[data-config-view]');
            await wait('[data-config-subtabs]');
            await wait('[data-yaml-viewer]');
            await browser.waitFor(
                `document.querySelector('[data-yaml-viewer]')?.textContent?.includes(${JSON.stringify(GLOBAL_CONFIG_NAME)})`,
                { sessionId: page, label: 'global YAML rendered' },
            );
            const countsBeforeConfig = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            await click('[data-config-view] [data-reload-button]');
            await browser.waitFor(`(window.__refreshCounts.configs || 0) > ${countsBeforeConfig.configs ?? 0}`, {
                sessionId: page,
                label: 'config refresh requested',
            });
            await click('[data-subtab="project"]');
            await browser.waitFor(
                `(() => {
                    const text = document.querySelector('[data-yaml-viewer]')?.textContent ?? '';
                    return text.includes('settings-e2e') && text.includes('probe') && text.includes('[REDACTED]');
                })()`,
                { sessionId: page, label: 'project YAML rendered' },
            );
            expect(await evaluate<boolean>(`!document.querySelector('[data-effective-values]')`)).toBe(true);
            tabsVisited.push('config');
            await screenshot('settings-config.png');

            // ── Status tab ──
            await click('#settings-tab-status');
            await wait('[data-status-view]');
            await wait('[data-status-card]');
            tabsVisited.push('status');
            const totalCards = await evaluate<number>(`document.querySelectorAll('[data-status-card]').length`);
            const EXPECTED_CARDS = [
                'agent',
                'builder',
                'decision',
                'feature',
                'history',
                'projects',
                'rule',
                'self',
                'task',
                'workflow',
            ];
            const cardNouns = await evaluate<string[]>(
                `[...document.querySelectorAll('[data-status-card]')].map((el) => el.getAttribute('data-status-card'))`,
            );
            expect(cardNouns).toEqual(EXPECTED_CARDS);
            expect(await evaluate<boolean>(`!document.querySelector('[data-status-card^="self."]')`)).toBe(true);
            const detailSelectors = EXPECTED_CARDS.map((noun) => `[data-${noun}-details]`);
            const missingDetails = await evaluate<string[]>(
                `${JSON.stringify(detailSelectors)}.filter((selector) => !document.querySelector(selector))`,
            );
            expect(missingDetails).toEqual([]);
            const ALLOWED_LINKS = [
                '/board/settings/agents',
                '/board/settings/decisions',
                '/board/features',
                '/board/history',
                '/board/projects',
                '/board/settings/general',
                '/board/tasks',
                '/board/settings/workflows',
            ];
            const statusLinks = await evaluate<string[]>(
                `[...document.querySelectorAll('[data-status-link]')].map((anchor) => anchor.getAttribute('href'))`,
            );
            expect(statusLinks.length).toBeGreaterThan(0);
            expect(statusLinks.every((href) => ALLOWED_LINKS.includes(href))).toBe(true);
            await screenshot('settings-status.png');
            await click('[data-filter-attention]');
            await browser.waitFor(`document.querySelectorAll('[data-status-card]').length <= ${totalCards}`, {
                sessionId: page,
                label: 'attention filter applied',
            });
            await click('[data-filter-all]');
            const badgeBefore = await evaluate<string>(
                `document.querySelector('#settings-tab-status')?.textContent ?? ''`,
            );
            // A broken project rule changes the next server response: rule degrades and the shell badge updates.
            await mkdir(join(root, '.spur', 'rules'), { recursive: true });
            await writeFile(join(root, '.spur', 'rules', 'broken.yaml'), 'id: broken\ninvalid: [');
            const countsBeforeStatus = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            await click('[data-status-view] [data-reload-button]');
            await browser.waitFor(
                `(window.__refreshCounts.status || 0) > ${countsBeforeStatus.status ?? 0} && document.querySelector('[data-status-card="rule"]')?.textContent?.includes('degraded') === true && document.querySelector('#settings-tab-status')?.textContent?.includes('Status · ') === true`,
                { sessionId: page, label: 'status refresh reflects degraded rule and shell badge' },
            );
            await wait('[data-status-card]');
            const badgeAfter = await evaluate<string>(
                `document.querySelector('#settings-tab-status')?.textContent ?? ''`,
            );
            expect(badgeAfter).not.toBe(badgeBefore);
            const badgeCount = await evaluate<number>(
                `Number((document.querySelector('#settings-tab-status')?.textContent ?? '').split('·')[1])`,
            );
            const attentionFromChips = await evaluate<number>(
                `[...document.querySelectorAll('[data-state-chip]')].filter((el) => ['degraded', 'missing', 'error', 'unavailable'].includes(el.getAttribute('data-state-chip'))).reduce((sum, el) => sum + Number((el.textContent ?? '').split(':')[1] ?? 0), 0)`,
            );
            expect(badgeCount).toBe(attentionFromChips);
            // Per-card screenshots of the ten dedicated renderers.
            await mkdir(STATUS_ARTIFACT_DIR, { recursive: true });
            for (const nounName of EXPECTED_CARDS) {
                const clip = await evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
                    const el = document.querySelector('[data-status-card="${nounName}"]');
                    el.scrollIntoView({ block: 'center' });
                    const rect = el.getBoundingClientRect();
                    return {
                        x: Math.max(0, rect.x),
                        y: Math.max(0, rect.y),
                        width: Math.min(rect.width, window.innerWidth - Math.max(0, rect.x)),
                        height: Math.min(rect.height, window.innerHeight - Math.max(0, rect.y)),
                    };
                })()`);
                const capture = (await b.send(
                    'Page.captureScreenshot',
                    { format: 'png', clip: { ...clip, scale: 1 } },
                    page,
                )) as { data: string };
                await writeFile(
                    join(STATUS_ARTIFACT_DIR, `status-${nounName}.png`),
                    Buffer.from(capture.data, 'base64'),
                );
            }
            await evaluate(`document.querySelector('[data-status-view]')?.scrollTo(0, 0)`);

            // JSON inspect dialog: opens, traps focus, closes on Escape, returns focus to trigger.
            const noun = await evaluate<string>(
                `document.querySelector('[data-status-card]').getAttribute('data-status-card')`,
            );
            await click(`[data-inspect="${noun}"]`);
            await wait(`[data-json-dialog="${noun}"]`);
            await pressEscape();
            await browser.waitFor(`!document.querySelector('[data-json-dialog]')`, {
                sessionId: page,
                label: 'JSON dialog closed on Escape',
            });
            expect(
                await evaluate<boolean>(
                    `document.activeElement === document.querySelector('[data-inspect="${noun}"]')`,
                ),
            ).toBe(true);

            // ── Decisions tab ──
            await click('#settings-tab-decisions');
            await wait('[data-decisions-view]');
            await wait('[data-decision-layer="project"] [data-decision-item="e2e-pick"][title="e2e-choice.yaml"]');
            tabsVisited.push('decisions');
            await evaluate(
                `document.querySelector('[data-decision-item="e2e-pick"]').scrollIntoView({ block: 'center' })`,
            );
            await click('[data-decision-item="e2e-pick"]');
            await wait('[data-answers-table]');
            await wait('[data-fallback-marker]');
            await evaluate(`document.querySelector('[data-raw-yaml-toggle]').scrollIntoView({ block: 'center' })`);
            await click('[data-raw-yaml-toggle]');
            await wait('[data-raw-yaml-dialog]');
            await screenshot('settings-decisions.png');
            await pressEscape();
            await browser.waitFor(`!document.querySelector('[data-raw-yaml-dialog]')`, {
                sessionId: page,
                label: 'Raw YAML dialog closed on Escape',
            });
            await wait('[data-reliability]');
            const countsBeforeDecisions = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            await click('[data-decisions-view] [data-reload-button]');
            await browser.waitFor(`(window.__refreshCounts.decisions || 0) > ${countsBeforeDecisions.decisions ?? 0}`, {
                sessionId: page,
                label: 'decisions refresh requested',
            });
            await browser.waitFor(
                `document.querySelector('[data-decision-item="e2e-pick"]')?.getAttribute('aria-pressed') === 'true' && Boolean(document.querySelector('[data-answers-table]'))`,
                { sessionId: page, label: 'decision selection survives refresh' },
            );

            // ── Agents ──
            await click('#settings-tab-agents');
            await browser.waitFor(`(document.querySelector('#settings-tab-panel-agents')?.children.length ?? 0) > 0`, {
                sessionId: page,
                label: 'agents panel rendered',
            });
            await wait('[data-roles-section]');
            await wait('[data-fleet-link] a[href$="/board/projects/fleet"]');
            await wait('[data-mcp-readiness-section]');
            await click('[data-section-filter="roles"]');
            expect(await evaluate<boolean>(`document.querySelector('[data-mcp-readiness-section]').hidden`)).toBe(true);
            await click('[data-section-filter="all"]');
            expect(await evaluate<boolean>(`document.querySelector('[data-fleet-section]') === null`)).toBe(true);
            tabsVisited.push('agents');
            await screenshot('settings-agents.png');

            // ── Workflows ──
            await click('#settings-tab-workflows');
            await wait('#workflow-select option[value="settings-e2e-flow"]');
            await evaluate(`(() => {
                const select = document.querySelector('#workflow-select');
                select.value = 'settings-e2e-flow';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await wait('[data-testid="workflow-diagram-view"]');
            expect(await evaluate<string>("document.querySelector('#workflow-select').value")).toBe(
                'settings-e2e-flow',
            );
            tabsVisited.push('workflows');
            await screenshot('settings-workflows.png');

            // ── Redaction: every captured /api/ body and the rendered DOM ──
            const apiCaptures = await evaluate<ApiCapture[]>(`(async () => {
                const urls = [
                    '/api/project/settings/general',
                    '/api/project/settings/status',
                    '/api/project/settings/config/effective',
                    '/api/project/settings/decisions',
                    '/api/project/configs',
                    '/api/configs',
                    '/api/project/workflows',
                    '/api/workflows',
                ];
                const out = [];
                for (const url of urls) {
                    const res = await fetch(url);
                    out.push({ url, status: res.status, body: await res.text() });
                }
                return out;
            })()`);
            expect(apiCaptures.every((capture) => capture.status === 200)).toBe(true);
            for (const noun of ['configs', 'workflows']) {
                const canonical = apiCaptures.find((capture) => capture.url === `/api/project/${noun}`);
                const alias = apiCaptures.find((capture) => capture.url === `/api/${noun}`);
                expect(JSON.parse(canonical?.body ?? 'null')).toEqual(JSON.parse(alias?.body ?? 'null'));
            }
            const html = await evaluate<string>(`document.documentElement.outerHTML`);
            const leaks = [
                ...apiCaptures
                    .filter(
                        (capture) =>
                            capture.body.includes(ENV_SECRET) ||
                            capture.body.includes(INLINE_SECRET) ||
                            capture.body.includes(AUTH_SELECTED_SECRET),
                    )
                    .map((capture) => capture.url),
                ...(html.includes(ENV_SECRET) || html.includes(INLINE_SECRET) || html.includes(AUTH_SELECTED_SECRET)
                    ? ['documentElement']
                    : []),
            ];
            expect(leaks).toEqual([]);

            // ── Agents → Projects › Fleet: the link lands on the roster that moved there ──
            const refreshCounts = await evaluate<Record<string, number>>(`({...window.__refreshCounts})`);
            await click('#settings-tab-agents');
            // The link renders under a loading banner; click only once the feed has settled the layout.
            await wait('[data-roles-section]');
            await wait('[data-fleet-link] a');
            await click('[data-fleet-link] a');
            await wait('[data-fleet-section] [data-roster-grid]');
            await wait('[data-a2a-members-section]');
            const rosterEntries = await evaluate<number>(
                `document.querySelectorAll('[data-fleet-section] [data-roster-entry]').length`,
            );
            expect(rosterEntries).toBeGreaterThan(0);
            expect(await evaluate<string>(`document.querySelector('[data-fleet-section]').textContent`)).toContain(
                'Fleet Enabled',
            );
            await screenshot('projects-fleet.png');
            await click('[data-fleet-section] [data-roster-entry] button');
            await wait('[data-member-detail] [data-member-start]');
            await screenshot('projects-fleet-member.png');

            const consoleErrors = browser.logEntries().filter((entry) => entry.level === 'error');
            expect(consoleErrors).toEqual([]);
            expect(browser.failedRequests()).toEqual([]);
            expect(tabsVisited).toEqual(['general', 'config', 'status', 'decisions', 'agents', 'workflows']);

            await mkdir(STATUS_ARTIFACT_DIR, { recursive: true });
            await writeFile(
                join(STATUS_ARTIFACT_DIR, 'settings-status.json'),
                `${JSON.stringify(
                    {
                        pass: true,
                        browser: b.version,
                        command: 'bun test --config=bunfig.heavy.toml ./apps/web/tests/settings-tabs.heavy.test.ts',
                        cards: EXPECTED_CARDS,
                        detailsVerified: true,
                        links: statusLinks,
                        screenshots: EXPECTED_CARDS.map((nounName) => `status-${nounName}.png`),
                        attentionBadge: { before: badgeBefore, after: badgeAfter, count: badgeCount },
                        parity: {
                            test: 'apps/server/tests/modules/settings/status-parity.test.ts',
                            cliNouns: EXPECTED_CARDS,
                        },
                        sideEffects: { test: 'apps/cli/tests/commands/noun-status.test.ts', noMutation: true },
                        assertions: { secretLeaks: leaks, consoleErrors: 0, failedRequests: 0 },
                    },
                    null,
                    2,
                )}\n`,
            );
            await mkdir(ARTIFACT_DIR, { recursive: true });
            await writeFile(
                join(ARTIFACT_DIR, 'settings-tabs.json'),
                `${JSON.stringify(
                    {
                        pass: true,
                        browser: b.version,
                        command: 'bun test --config=bunfig.heavy.toml ./apps/web/tests/settings-tabs.heavy.test.ts',
                        tabsVisited,
                        refreshCounts,
                        yamlSubtabs: ['global', 'project'],
                        gatewayServed: true,
                        fleetEntries: rosterEntries,
                        requests: apiCaptures.map((capture) => ({ url: capture.url, status: capture.status })),
                        assertions: { secretLeaks: leaks, consoleErrors: 0, failedRequests: 0 },
                    },
                    null,
                    2,
                )}\n`,
            );
        } finally {
            await browser?.close();
            if (server !== undefined) {
                server.kill();
                await server.exited;
            }
            gateway?.stop(true);
            removeBoardBuild(build);
            await rm(root, { recursive: true, force: true });
        }
    },
    600_000,
);
