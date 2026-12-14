import { expect, test } from 'bun:test';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listProjectFiles, previewProjectFile } from '../../src/services/project-files';

test('the project file service reads literal Git paths and refuses file aliases', async () => {
    const root = await mkdtemp(join(tmpdir(), 'spur-file-service-'));
    try {
        const name = '[draft] guide.md';
        const content = '# Draft\n';
        expect(Bun.spawnSync(['git', 'init', '--quiet', root]).exitCode).toBe(0);
        await writeFile(join(root, name), content);
        await symlink(name, join(root, 'alias.md'));
        expect(await listProjectFiles(root)).toEqual([{ kind: 'file', name, path: name }]);
        expect(await previewProjectFile(root, name)).toEqual({ path: name, content });
        await expect(previewProjectFile(root, 'alias.md')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await link(join(root, name), join(root, 'hardlink.md'));
        await expect(previewProjectFile(root, 'hardlink.md')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('listProjectFiles filters eligible nested paths case-insensitively when query is provided', async () => {
    const root = await mkdtemp(join(tmpdir(), 'spur-file-filter-'));
    try {
        await mkdir(join(root, 'docs', 'nested'), { recursive: true });
        await mkdir(join(root, '.spur', 'run'), { recursive: true });
        expect(Bun.spawnSync(['git', 'init', '--quiet', root]).exitCode).toBe(0);
        await Promise.all([
            writeFile(join(root, 'index.ts'), 'export {};\n'),
            writeFile(join(root, 'docs', 'guide.md'), '# Guide\n'),
            writeFile(join(root, 'docs', 'nested', 'deep-guide.txt'), 'deep\n'),
            writeFile(join(root, '.gitignore'), 'ignored-guide.md\n'),
            writeFile(join(root, 'ignored-guide.md'), 'ignored\n'),
            writeFile(join(root, '.env.local'), 'SECRET=1\n'),
            writeFile(join(root, '.spur', 'run', 'private-guide.md'), 'private\n'),
        ]);
        await symlink(join(root, 'docs', 'guide.md'), join(root, 'docs', 'alias-guide.md'));

        expect(await listProjectFiles(root, '', 'GUIDE')).toEqual([
            { kind: 'file', name: 'guide.md', path: 'docs/guide.md' },
            { kind: 'file', name: 'deep-guide.txt', path: 'docs/nested/deep-guide.txt' },
        ]);
        expect(await listProjectFiles(root, '', 'docs/gui')).toEqual([
            { kind: 'file', name: 'guide.md', path: 'docs/guide.md' },
        ]);
        expect(await listProjectFiles(root, 'docs', 'index')).toEqual([]);
        expect(await listProjectFiles(root, 'docs', 'deep')).toEqual([
            { kind: 'file', name: 'deep-guide.txt', path: 'docs/nested/deep-guide.txt' },
        ]);
        expect(await listProjectFiles(root, '', 'env')).toEqual([]);
        expect(await listProjectFiles(root, '', '   ')).toEqual([
            { kind: 'directory', name: 'docs', path: 'docs' },
            { kind: 'file', name: '.gitignore', path: '.gitignore' },
            { kind: 'file', name: 'index.ts', path: 'index.ts' },
        ]);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
