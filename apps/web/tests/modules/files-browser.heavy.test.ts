import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

test.skipIf(availableBrowserBinary() === undefined)(
    'Files opens from the Board and previews highlighted source from the serving project',
    async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-board-files-'));
        let build: string | undefined;
        try {
            await mkdir(join(root, 'docs'));
            expect(Bun.spawnSync(['git', 'init', '--quiet', root]).exitCode).toBe(0);
            await writeFile(join(root, 'index.ts'), 'export const value = 42;\n');
            await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n\n```\n<img src="x" onerror="alert(1)">\n```\n');
            await writeFile(join(root, 'docs', 'raw.unknown'), '  literal source\n');
            await writeFile(join(root, 'docs', 'archive.bin'), new Uint8Array([0, 255]));
            build = await buildBoardToTemp();
            const server = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `import { createApp } from '@gobing-ai/spur-server';
                    const [, root, build] = process.argv;
                    const app = createApp(undefined, { ctx: { cwd: root, webDistPath: build } });
                    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
                    console.log(server.url.href);`,
                    root,
                    build,
                ],
                { cwd: join(WEB_ROOT, '../server'), stdout: 'pipe', stderr: 'inherit' },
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
                await wait('[aria-label="File preview"] .token.keyword');
                expect(
                    await browser.evaluate(
                        'document.querySelector("[aria-label=\\"File preview\\"] code").textContent',
                        { sessionId: page },
                    ),
                ).toBe('export const value = 42;\n');

                await click('summary[data-file-path="docs"]');
                await wait('[data-file-path="docs/guide.md"]');
                await click('[data-file-path="docs/guide.md"]');
                await wait('[aria-label="File preview"] .token.title');
                const review = await browser.evaluate<{
                    source: string;
                    editable: boolean;
                    images: number;
                    left: boolean;
                }>(
                    `(() => {
                    const tree = document.querySelector('[aria-label="Project files"]');
                    const panel = document.querySelector('[aria-label="File preview"]');
                    return {
                        source: panel.querySelector('code').textContent,
                        editable: Boolean(panel.querySelector('[contenteditable=true], textarea, input')),
                        images: panel.querySelectorAll('img').length,
                        left: tree.getBoundingClientRect().right <= panel.getBoundingClientRect().left
                    };
                })()`,
                    { sessionId: page },
                );
                expect(review).toEqual({
                    source: '# Guide\n\n```\n<img src="x" onerror="alert(1)">\n```\n',
                    editable: false,
                    images: 0,
                    left: true,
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

                const artifact = join(WEB_ROOT, '../../.spur/run/board-files-proof');
                await mkdir(artifact, { recursive: true });
                await writeFile(join(artifact, 'receipt.json'), JSON.stringify({ passed: true, review }, null, 2));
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
