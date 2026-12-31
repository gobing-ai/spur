import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { signInBoard } from '../test-helpers/board-signin';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

const OPERATOR_TOKEN = 'files-browser-operator-token';
const OPERATOR_TOKEN_ENV = 'SPUR_FILES_BROWSER_OPERATOR';

test.skipIf(availableBrowserBinary() === undefined)(
    'Files opens from the Board and previews highlighted source from the serving project',
    async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-board-files-'));
        let build: string | undefined;
        try {
            await mkdir(join(root, 'docs', 'features'), { recursive: true });
            await writeFile(
                join(root, 'docs', 'features', 'A342_search.md'),
                '---\nschema_version: 1\nid: A342\nname: Board search\nstatus: backlog\npriority: P2\ntags: []\ncreated_at: 2026-12-30T00:00:00.000Z\nupdated_at: 2026-12-30T00:00:00.000Z\n---\n\n## Goal\n\nFindThisFeature\n',
            );
            expect(Bun.spawnSync(['git', 'init', '--quiet', root]).exitCode).toBe(0);
            await writeFile(join(root, 'index.ts'), 'export const value = 42;\n');
            await writeFile(
                join(root, 'docs', 'guide.md'),
                '---\ntitle: Guide Doc\ntags:\n  - docs\n---\n\n# Guide\n\n```\n<img src="x" onerror="alert(1)">\n```\n',
            );
            await writeFile(join(root, 'docs', 'raw.unknown'), '  literal source\n');
            await writeFile(join(root, 'docs', 'archive.bin'), new Uint8Array([0, 255]));
            build = await buildBoardToTemp();
            const server = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `import { createApp } from '@gobing-ai/spur-server';
                    const [, root, build] = process.argv;
                    const { createServerContext } = await import('./src/context.ts');
                    const { mockRuntime } = await import('./tests/middleware/helpers.ts');
                    const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
                    const fs = createNodeFileSystem(root);
                    const runtime = mockRuntime();
                    const ctx = createServerContext(runtime, { cwd: root, webDistPath: build, fs, dbUrl: ':memory:' });
                    const app = createApp(runtime, { fs, ctx });
                    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
                    console.log(server.url.href);`,
                    root,
                    build,
                ],
                {
                    cwd: join(WEB_ROOT, '../server'),
                    stdout: 'pipe',
                    stderr: 'inherit',
                    // G94: protected local API calls need the unified operator credential; the
                    // browser exchanges it for the Board session cookie below.
                    env: {
                        ...getEnvVars(),
                        SPUR_AUTH_TOKEN_ENV: OPERATOR_TOKEN_ENV,
                        [OPERATOR_TOKEN_ENV]: OPERATOR_TOKEN,
                    },
                },
            );
            await using _serverScope = {
                async [Symbol.asyncDispose]() {
                    server.kill();
                    await server.exited;
                },
            };
            const reader = server.stdout.getReader();
            const decoder = new TextDecoder();
            let origin = '';
            try {
                while (!origin.includes('\n')) {
                    const chunk = await reader.read();
                    if (chunk.done) throw new Error('The Files fixture server exited before listening.');
                    origin += decoder.decode(chunk.value, { stream: true });
                }
            } finally {
                reader.releaseLock();
            }
            const browser = await launchBrowser();
            try {
                const page = await browser.newPage();
                const click = (selector: string) =>
                    browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, {
                        sessionId: page,
                    });
                const wait = (selector: string) =>
                    browser.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, {
                        sessionId: page,
                        label: selector,
                    });

                await browser.navigate(new URL('/board/tasks', origin.trim()).href, page);
                await signInBoard(browser, page, OPERATOR_TOKEN);
                await wait('aside a[href$="/board/files"]');
                await click('aside a[href$="/board/files"]');
                await wait('[aria-label="Project files"] h2');
                await wait('[data-files-shell] [data-file-path="index.ts"]');
                expect(
                    await browser.evaluate(
                        `(() => {
                            const tree = document.querySelector('[aria-label="Project files"]');
                            const preview = document.querySelector('[aria-label="File preview"]');
                            return {
                                root: tree.querySelector('h2').textContent,
                                emptyPreview: preview.textContent,
                                childCollapsed: !tree.querySelector('details').open
                            };
                        })()`,
                        { sessionId: page },
                    ),
                ).toEqual({
                    root: 'Project root',
                    emptyPreview: 'Select a file from the project tree to preview its source.',
                    childCollapsed: true,
                });
                await click('[data-file-path="index.ts"]');
                await wait('[aria-label="File preview"] [data-testid="files-code-viewer"] .token.keyword');
                expect(
                    await browser.evaluate(
                        `(() => {
                            const viewer = document.querySelector('[aria-label="File preview"] [data-testid="files-code-viewer"]');
                            const gutter = viewer.querySelector('[data-testid="files-line-numbers"]');
                            return {
                                code: viewer.querySelector('code').textContent,
                                lines: gutter ? Array.from(gutter.children).map((el) => el.textContent) : [],
                                bg: getComputedStyle(viewer).backgroundColor,
                            };
                        })()`,
                        { sessionId: page },
                    ),
                ).toEqual({
                    code: 'export const value = 42;\n',
                    lines: ['1'],
                    bg: 'rgb(13, 17, 23)',
                });

                await click('summary[data-file-path="docs"]');
                await wait('[data-file-path="docs/guide.md"]');
                await click('[data-file-path="docs/guide.md"]');
                await wait('[aria-label="File preview"] [data-testid="files-markdown-body"] h1');
                const review = await browser.evaluate<{
                    heading: string | null;
                    hasRawFrontmatter: boolean;
                    hasMetadataToggle: boolean;
                    source: string;
                    editable: boolean;
                    images: number;
                    left: boolean;
                    tsIcon: string | null;
                }>(
                    `(() => {
                    const tree = document.querySelector('[aria-label="Project files"]');
                    const panel = document.querySelector('[aria-label="File preview"]');
                    const mdBody = panel.querySelector('[data-testid="files-markdown-body"]');
                    const tsIconEl = tree.querySelector('[data-file-path="index.ts"] [data-file-icon]');
                    return {
                        heading: mdBody.querySelector('h1')?.textContent ?? null,
                        hasRawFrontmatter: (mdBody.textContent ?? '').includes('Guide Doc'),
                        hasMetadataToggle: Boolean(panel.querySelector('[data-testid="metadata-toggle"]')),
                        source: panel.querySelector('code').textContent,
                        editable: Boolean(panel.querySelector('[contenteditable=true], textarea, input')),
                        images: panel.querySelectorAll('img').length,
                        left: tree.getBoundingClientRect().right <= panel.getBoundingClientRect().left,
                        tsIcon: tsIconEl ? tsIconEl.getAttribute('data-file-icon') : null
                    };
                })()`,
                    { sessionId: page },
                );
                expect(review).toEqual({
                    heading: 'Guide',
                    hasRawFrontmatter: false,
                    hasMetadataToggle: true,
                    source: '<img src="x" onerror="alert(1)">\n',
                    editable: false,
                    images: 0,
                    left: true,
                    tsIcon: 'typescript',
                });

                await click('[data-file-path="docs/raw.unknown"]');
                await wait('[aria-label="File preview"] pre code');
                expect(
                    await browser.evaluate(
                        'document.querySelector("[aria-label=\\"File preview\\"] code").textContent',
                        { sessionId: page },
                    ),
                ).toBe('  literal source\n');
                await click('[data-file-path="docs/archive.bin"]');
                await wait('[aria-label="File preview"] [role="alert"]');

                // A341: the Files Project-root magnifier opens the search dialog; a hit selects its preview.
                await wait('[data-testid="files-search-button"]');
                await click('[data-testid="files-search-button"]');
                await wait('[data-testid="search-dialog"] #search-query');
                await browser.waitFor(`document.activeElement?.id === 'search-query'`, {
                    sessionId: page,
                    label: 'search dialog initial focus',
                });
                await browser.send('Input.insertText', { text: 'value' }, page);
                await browser.waitFor(`document.getElementById('search-query')?.value === 'value'`, {
                    sessionId: page,
                    label: 'search query input',
                });
                await click('[data-testid="search-dialog"] button[type="submit"]');
                await wait('[data-testid="search-hit"]');
                await click('[data-testid="search-hit"]');
                await wait('[aria-label="File preview"] [data-testid="files-code-viewer"] .token.keyword');
                expect(
                    await browser.evaluate(
                        `(() => ({
                            dialogOpen: Boolean(document.querySelector('[data-testid="search-dialog"]')),
                            path: document.querySelector('[aria-label="File preview"] h2')?.textContent ?? null,
                            lines: Array.from(document.querySelectorAll('[aria-label="File preview"] [data-testid="files-line-numbers"] > div')).map((el) => el.textContent)
                        }))()`,
                        { sessionId: page },
                    ),
                ).toEqual({ dialogOpen: false, path: 'index.ts', lines: ['1'] });

                await click('[aria-controls="files-tree-dock"]');
                expect(
                    await browser.evaluate('document.querySelector("#files-tree-dock").hasAttribute("hidden")', {
                        sessionId: page,
                    }),
                ).toBe(true);
                await click('[aria-controls="files-tree-dock"]');
                expect(
                    await browser.evaluate('document.querySelector("#files-tree-dock").hasAttribute("hidden")', {
                        sessionId: page,
                    }),
                ).toBe(false);

                // A342: shortcuts leave editable fields and other dialogs alone.
                await click('aside a[href$="/board/tasks"]');
                await browser.waitFor("location.pathname.endsWith('/board/tasks')", {
                    sessionId: page,
                    label: 'Tasks',
                });
                const key = (key: string, modifiers = 0) =>
                    browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers }, page);
                const evaluate = (expression: string) => browser.evaluate(expression, { sessionId: page });
                await wait('[aria-label="Filter by WBS or feature"]');
                await evaluate(
                    `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '+ New Task').click()`,
                );
                const closeTask = '[role="dialog"][aria-label="New Task"] button[aria-label="Close"]';
                await wait(closeTask);
                expect(
                    await evaluate(`document.querySelector('${closeTask}').dispatchEvent(
                    new KeyboardEvent('keydown', {key: 'k', ctrlKey: true, bubbles: true, cancelable: true}))`),
                ).toBe(true);
                await click(closeTask);
                expect(
                    await evaluate(`(() => {
                    const input = document.body.appendChild(document.createElement('input'));
                    const press = (target, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown',
                        { key: 'k', ctrlKey: true, bubbles: true, cancelable: true, ...options }));
                    const editable = press(input);
                    input.remove();
                    const dialog = document.body.appendChild(document.createElement('dialog'));
                    dialog.showModal();
                    const modal = press(dialog);
                    dialog.remove();
                    document.addEventListener('keydown', e => e.preventDefault(), { once: true });
                    press(document.body);
                    return [editable, modal, press(document.body, {isComposing: true}), press(document.body, {shiftKey: true})];
                })()`),
                ).toEqual([true, true, true, true]);
                expect(await evaluate("document.querySelector('#search-query') === null")).toBe(true);
                await click('aside [aria-keyshortcuts="Meta+K Control+K"]');
                await wait('#search-query:focus');
                await click('[aria-label="Close search"]');
                await wait('aside [aria-keyshortcuts][aria-expanded="false"]');
                await evaluate(`document.querySelector('aside a[href$="/board/files"]').focus()`);
                await key('k', 2);
                await wait('#search-query:focus');
                await key('Escape');
                await wait('aside a[href$="/board/files"]:focus');
                expect(await evaluate('location.pathname')).toBe('/board/tasks');
                await click('aside a[href$="/board/features"]');
                await wait('[data-features-shell]');
                await key('k', 4);
                await wait('#search-query:focus');
                await wait('[data-testid="search-hit"]');
                await click('[data-testid="search-hit"]');
                await wait('[aria-label="File preview"] [data-testid="files-code-viewer"] .token.keyword');
                expect(await evaluate('location.pathname')).toBe('/board/files');
                expect(await evaluate(`document.querySelector('[aria-label="File preview"] h2').textContent`)).toBe(
                    'index.ts',
                );

                await key('k', 2);
                await wait('#search-query:focus');
                await evaluate("document.querySelector('#search-query').select()");
                await browser.send('Input.insertText', { text: 'FindThisFeature' }, page);
                await click('[data-testid="search-dialog"] button[type="submit"]');
                await wait('[title="Open docs/features/A342_search.md"]');
                const featureLink = 'a[href="/board/features/A342"]';
                await wait(featureLink);
                await click(featureLink);
                await wait('[data-testid="body-preview"]');
                expect(await evaluate(`document.querySelector('[data-testid="body-preview"]').textContent`)).toContain(
                    'FindThisFeature',
                );
                expect(await evaluate("document.querySelector('#search-query') === null")).toBe(true);
                await click('[aria-label="Close detail"]');
                await browser.waitFor("location.pathname === '/board/features'", {
                    sessionId: page,
                    label: 'closed feature',
                });

                const artifact = join(WEB_ROOT, '../../.spur/run/board-files-proof');
                await mkdir(artifact, { recursive: true });
                await writeFile(
                    join(artifact, 'receipt.json'),
                    JSON.stringify({ passed: true, globalSearch: true, review }, null, 2),
                );
            } finally {
                await browser.close();
            }
        } finally {
            if (build) removeBoardBuild(build);
            await rm(root, { recursive: true, force: true });
        }
    },
    180_000,
);
