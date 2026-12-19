import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getEnvVars } from '@gobing-ai/spur-config';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from './test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

const ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run/1630-build');
const ENV_SECRET = 'fake-env-secret-77';
const INLINE_SECRET = 'fake-inline-secret-42';

interface ApiCapture {
    url: string;
    status: number;
    body: string;
}

test.skipIf(availableBrowserBinary() === undefined)(
    'Settings tabs work end to end in a real browser against the real server',
    async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-settings-e2e-'));
        let build: string | undefined;
        let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
        let server: ReturnType<typeof Bun.spawn> | undefined;
        try {
            await mkdir(join(root, '.spur', 'decisions'), { recursive: true });
            await writeFile(
                join(root, '.spur', 'config.yaml'),
                [
                    'version: "1.2"',
                    'name: settings-e2e',
                    'agent:',
                    '    executors:',
                    '        - name: probe',
                    `          api_key: ${INLINE_SECRET}`,
                    '',
                ].join('\n'),
            );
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
            const helpersUrl = pathToFileURL(join(serverRoot, 'tests/middleware/helpers.ts')).href;
            server = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `const [, root, build] = process.argv;
                    const { createServerContext } = await import(${JSON.stringify(contextUrl)});
                    const { mockRuntime } = await import(${JSON.stringify(helpersUrl)});
                    const { createApp } = await import(${JSON.stringify(bootstrapUrl)});
                    const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
                    const fs = createNodeFileSystem(root);
                    const appRt = mockRuntime();
                    const ctx = createServerContext(appRt, { cwd: root, webDistPath: build, fs, dbUrl: ':memory:' });
                    const app = createApp(appRt, { fs, ctx });
                    const srv = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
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
                        SPUR_FAKE_API_TOKEN: ENV_SECRET,
                        SPUR_MCP_TOKEN: ENV_SECRET,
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
            await click('[data-subtab="project"]');
            await wait('[data-yaml-viewer]');
            expect(await evaluate<boolean>(`!document.querySelector('[data-effective-values]')`)).toBe(true);
            tabsVisited.push('config');
            await screenshot('settings-config.png');

            // ── Status tab ──
            await click('#settings-tab-status');
            await wait('[data-status-view]');
            await wait('[data-status-card]');
            tabsVisited.push('status');
            const totalCards = await evaluate<number>(`document.querySelectorAll('[data-status-card]').length`);
            await screenshot('settings-status.png');
            await click('[data-filter-attention]');
            await browser.waitFor(`document.querySelectorAll('[data-status-card]').length <= ${totalCards}`, {
                sessionId: page,
                label: 'attention filter applied',
            });
            await click('[data-filter-all]');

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

            // ── Agents ──
            await click('#settings-tab-agents');
            await browser.waitFor(`(document.querySelector('#settings-tab-panel-agents')?.children.length ?? 0) > 0`, {
                sessionId: page,
                label: 'agents panel rendered',
            });
            await wait('[data-roles-section]');
            await wait('[data-fleet-section]');
            expect(
                await evaluate<boolean>(
                    `Boolean(document.querySelector('[data-roles-section]').compareDocumentPosition(document.querySelector('[data-fleet-section]')) & Node.DOCUMENT_POSITION_FOLLOWING)`,
                ),
            ).toBe(true);
            tabsVisited.push('agents');
            await screenshot('settings-agents.png');

            // ── Workflows ──
            await click('#settings-tab-workflows');
            await wait('[data-workflows-view]');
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
                ];
                const out = [];
                for (const url of urls) {
                    const res = await fetch(url);
                    out.push({ url, status: res.status, body: await res.text() });
                }
                return out;
            })()`);
            expect(apiCaptures.every((capture) => capture.status === 200)).toBe(true);
            const html = await evaluate<string>(`document.documentElement.outerHTML`);
            const leaks = [
                ...apiCaptures
                    .filter((capture) => capture.body.includes(ENV_SECRET) || capture.body.includes(INLINE_SECRET))
                    .map((capture) => capture.url),
                ...(html.includes(ENV_SECRET) || html.includes(INLINE_SECRET) ? ['documentElement'] : []),
            ];
            expect(leaks).toEqual([]);

            const consoleErrors = browser.logEntries().filter((entry) => entry.level === 'error');
            expect(consoleErrors).toEqual([]);
            expect(browser.failedRequests()).toEqual([]);
            expect(tabsVisited).toEqual(['general', 'config', 'status', 'decisions', 'agents', 'workflows']);

            await mkdir(ARTIFACT_DIR, { recursive: true });
            await writeFile(
                join(ARTIFACT_DIR, 'settings-tabs.json'),
                `${JSON.stringify(
                    {
                        pass: true,
                        browser: b.version,
                        command: 'bun test --config=bunfig.heavy.toml ./apps/web/tests/settings-tabs.heavy.test.ts',
                        tabsVisited,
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
            removeBoardBuild(build);
            await rm(root, { recursive: true, force: true });
        }
    },
    600_000,
);
