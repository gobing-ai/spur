import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/bootstrap';
import type { ServerContext } from '../src/context';
import { withApiAuth } from './helpers/api-auth';

let fixture: string;
let root: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
    fixture = await mkdtemp(join(tmpdir(), 'spur-project-files-'));
    root = join(fixture, 'project');
    await mkdir(join(root, 'docs'), { recursive: true });
    await mkdir(join(root, '.spur', 'run'), { recursive: true });
    await mkdir(join(fixture, 'outside'));
    const git = Bun.spawnSync(['git', 'init', '--quiet', root]);
    expect(git.exitCode).toBe(0);
    await Promise.all([
        writeFile(join(root, 'index.ts'), 'export const value = 42;\n'),
        writeFile(join(root, 'docs', 'guide.md'), '# Guide\n'),
        writeFile(join(root, 'docs', 'archive.bin'), new Uint8Array([0, 255])),
        writeFile(join(root, 'docs', 'large.txt'), 'x'.repeat(256 * 1024 + 1)),
        writeFile(join(root, '.gitignore'), 'ignored.txt\n'),
        writeFile(join(root, '.env.local'), 'fixture token'),
        writeFile(join(root, 'ignored.txt'), 'fixture ignored'),
        writeFile(join(root, '.spur', 'run', 'private.md'), 'fixture private'),
        writeFile(join(fixture, 'outside', 'external.md'), 'fixture outside'),
        symlink(join(fixture, 'outside'), join(root, 'docs', 'external')),
    ]);
    expect(Bun.spawnSync(['git', 'add', 'index.ts'], { cwd: root }).exitCode).toBe(0);
    await writeFile(join(root, 'index.ts'), 'export const value = 43;\n');
    app = withApiAuth(createApp(undefined, { ctx: { cwd: root } as ServerContext }));
});

afterAll(async () => {
    await rm(fixture, { recursive: true, force: true });
});

test('the Files API lists immediate children and previews current working-tree source', async () => {
    const listing = await app.request('/api/project/files');
    expect(listing.status).toBe(200);
    expect(await listing.json()).toEqual({
        entries: [
            { kind: 'directory', name: 'docs', path: 'docs' },
            { kind: 'file', name: '.gitignore', path: '.gitignore' },
            { kind: 'file', name: 'index.ts', path: 'index.ts' },
        ],
    });

    const docs = await app.request('/api/project/files?path=docs');
    expect(await docs.json()).toEqual({
        entries: ['archive.bin', 'guide.md', 'large.txt'].map((name) => ({ kind: 'file', name, path: `docs/${name}` })),
    });

    const preview = await app.request('/api/project/files/preview?path=index.ts');
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('no-store');
    expect(await preview.json()).toEqual({ path: 'index.ts', content: 'export const value = 43;\n' });
    expect(
        (
            await app.request('/api/project/files/preview?path=index.ts', {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
            })
        ).status,
    ).toBe(404);
});

test('the Files API refuses ineligible, non-text and oversized previews', async () => {
    for (const path of [
        '../outside/external.md',
        'docs/external/external.md',
        '.env.local',
        '.git/config',
        'ignored.txt',
        '.spur/run/private.md',
    ]) {
        const response = await app.request(`/api/project/files/preview?${new URLSearchParams({ path })}`);
        expect(response.status).toBe(404);
    }
    expect((await app.request('/api/project/files/preview?path=docs/archive.bin')).status).toBe(415);
    expect((await app.request('/api/project/files/preview?path=docs/large.txt')).status).toBe(413);
});

test('the Files API filters nested project paths by query while excluding ineligible entries', async () => {
    const guideQuery = await app.request('/api/project/files?query=guide');
    expect(guideQuery.status).toBe(200);
    expect(await guideQuery.json()).toEqual({
        entries: [{ kind: 'file', name: 'guide.md', path: 'docs/guide.md' }],
    });

    const scopedArchive = await app.request('/api/project/files?path=docs&query=archive');
    expect(scopedArchive.status).toBe(200);
    expect(await scopedArchive.json()).toEqual({
        entries: [{ kind: 'file', name: 'archive.bin', path: 'docs/archive.bin' }],
    });

    for (const query of ['env', 'ignored', 'private', 'external']) {
        const res = await app.request(`/api/project/files?${new URLSearchParams({ query })}`);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ entries: [] });
    }
});
