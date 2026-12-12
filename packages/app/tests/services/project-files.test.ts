import { expect, test } from 'bun:test';
import { link, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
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
