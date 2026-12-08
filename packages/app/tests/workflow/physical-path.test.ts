import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { resolveConfinedPath } from '../../src/workflow/physical-path';

describe('resolveConfinedPath', () => {
    test('keeps existing and missing descendants under the physical root', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-physical-'));
        mkdirSync(join(root, 'nested'), { recursive: true });
        writeFileSync(join(root, 'nested', 'input.md'), 'ok');
        const fs = createNodeFileSystem(root);

        expect(await resolveConfinedPath(fs, root, 'nested/input.md')).toBe(join(root, 'nested', 'input.md'));
        expect(await resolveConfinedPath(fs, root, 'nested/new.txt')).toBe(join(root, 'nested', 'new.txt'));
        expect(await resolveConfinedPath(fs, root, 'nested/..notes')).toBe(join(root, 'nested', '..notes'));
    });

    test('rejects lexical escapes, symlink escapes, and dangling links', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-physical-'));
        const outside = mkdtempSync(join(tmpdir(), 'spur-physical-outside-'));
        writeFileSync(join(outside, 'secret.txt'), 'secret');
        symlinkSync(outside, join(root, 'linked'));
        symlinkSync(join(outside, 'missing.txt'), join(root, 'dangling'));
        const fs = createNodeFileSystem(root);

        await expect(resolveConfinedPath(fs, root, '../escape.txt')).rejects.toThrow(/escapes/);
        await expect(resolveConfinedPath(fs, root, 'linked/secret.txt')).rejects.toThrow(/escapes/);
        await expect(resolveConfinedPath(fs, root, 'dangling')).rejects.toThrow(/symlink|physical|escapes/);
    });
});
