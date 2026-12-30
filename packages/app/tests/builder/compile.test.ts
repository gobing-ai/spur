import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releaseAssetNames, writeSha256Sums } from '../../src/builder/binaries';
import {
    BuildError,
    type BuildRunner,
    buildCli,
    buildCompiledBinary,
    buildOutputPath,
    buildServer,
    patchTsRuntimeImport,
    resolveSourceRoot,
} from '../../src/builder/compile';

// Release compiled binaries before the next test allocates another checkout.
const scratchDirs: string[] = [];
function scratchDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    scratchDirs.push(dir);
    return dir;
}
afterEach(() => {
    for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Compile service internals (A93 1354 R2/R3). The decision rules under test are the ones a failed
 * build depends on: refuse a non-checkout, one lock, and the ts-runtime patch restored even when the
 * build throws.
 */
const DIST = `const moduleSpecifier = '@gobing-ai/ts-db';
export async function load() { return await import(moduleSpecifier); }
`;

function checkout(): string {
    const root = scratchDir('spur-compile-unit-');
    const dist = join(root, 'node_modules', '@gobing-ai', 'ts-runtime', 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(root, 'node_modules', '@gobing-ai', 'ts-runtime', 'package.json'), '{"name":"x","main":"m"}');
    writeFileSync(join(dist, 'runtime-node-bun.js'), DIST);
    mkdirSync(join(root, 'apps', 'cli', 'src'), { recursive: true });
    mkdirSync(join(root, 'apps', 'server', 'src'), { recursive: true });
    mkdirSync(join(root, 'packages', 'app'), { recursive: true });
    writeFileSync(join(root, 'apps', 'cli', 'package.json'), '{}');
    writeFileSync(join(root, 'packages', 'app', 'package.json'), '{}');
    writeFileSync(join(root, 'apps', 'cli', 'src', 'index.ts'), 'console.log(1);\n');
    writeFileSync(join(root, 'apps', 'server', 'src', 'index.ts'), 'console.log(2);\n');
    return root;
}

const distPath = (root: string): string =>
    join(root, 'node_modules', '@gobing-ai', 'ts-runtime', 'dist', 'runtime-node-bun.js');

const okRunner =
    (seen: string[][] = []): BuildRunner =>
    async (command, args) => {
        seen.push([command, ...args]);
        return { command, args: [...args], exitCode: 0, stdout: 'built', stderr: '' };
    };

describe('resolveSourceRoot', () => {
    test('relative roots resolve from the invocation cwd; a non-checkout is refused', () => {
        const root = checkout();
        expect(resolveSourceRoot('.', root)).toBe(root);
        expect(resolveSourceRoot(root, '/')).toBe(root);
        expect(() => resolveSourceRoot('.', tmpdir())).toThrow(BuildError);
    });
});

describe('patches', () => {
    test('the ts-runtime patch is exclusive and always restorable', () => {
        const root = checkout();
        const restore = patchTsRuntimeImport(root);
        const lock = `${distPath(root)}.spur-compile.lock`;
        expect(existsSync(lock)).toBe(true);
        expect(readFileSync(distPath(root), 'utf-8')).toContain("await import('@gobing-ai/ts-db')");
        expect(() => patchTsRuntimeImport(root)).toThrow('another compiled build holds');
        restore();
        expect(existsSync(lock)).toBe(false);
        expect(readFileSync(distPath(root), 'utf-8')).toBe(DIST);
    });
});

describe('buildCompiledBinary', () => {
    test('restores the patch after a successful build and reports artifacts', async () => {
        const root = checkout();
        const seen: string[][] = [];
        const result = await buildCompiledBinary({
            entry: join(root, 'apps', 'cli', 'src', 'index.ts'),
            outfile: join(root, 'dist', 'cli', 'spur'),
            sourceRoot: root,
            run: okRunner(seen),
        });
        expect(result.ok).toBe(true);
        expect(result.artifacts).toEqual([{ path: join(root, 'dist', 'cli', 'spur'), kind: 'binary' }]);
        expect(seen[0]?.slice(0, 3)).toEqual(['bun', 'build', join(root, 'apps', 'cli', 'src', 'index.ts')]);
        expect(readFileSync(distPath(root), 'utf-8')).toBe(DIST);
    });

    test('a nonzero compiler exit is a BuildError and the checkout is restored', async () => {
        const root = checkout();
        const failing: BuildRunner = async (command, args) => ({
            command,
            args: [...args],
            exitCode: 2,
            stdout: '',
            stderr: 'boom',
        });
        await expect(
            buildCompiledBinary({
                entry: join(root, 'apps', 'cli', 'src', 'index.ts'),
                outfile: join(root, 'dist', 'cli', 'spur'),
                sourceRoot: root,
                run: failing,
            }),
        ).rejects.toThrow('bun build failed with exit code 2');
        expect(readFileSync(distPath(root), 'utf-8')).toBe(DIST);
    });

    test('cross-compilation passes one target per invocation', async () => {
        const root = checkout();
        const seen: string[][] = [];
        const result = await buildCompiledBinary({
            entry: join(root, 'apps', 'cli', 'src', 'index.ts'),
            outfile: join(root, 'dist', 'cli', 'spur-linux-x64'),
            sourceRoot: root,
            targets: ['bun-linux-x64'],
            run: okRunner(seen),
        });
        expect(seen[0]).toContain('--target=bun-linux-x64');
        expect(result.artifacts[0]?.kind).toBe('binary:bun-linux-x64');
    });
});

describe('buildCli and release assets', () => {
    test('buildCli validates the checkout before opening a lock', async () => {
        await expect(buildCli({ cwd: tmpdir(), run: okRunner() })).rejects.toThrow('not a Spur source checkout');
    });

    test('the six release names and SHA256SUMS format stay pinned', async () => {
        expect(releaseAssetNames()).toEqual([
            'spur-darwin-arm64',
            'spur-darwin-x64',
            'spur-linux-arm64',
            'spur-linux-x64',
            'spur-windows-x64.exe',
            'spur-windows-arm64.exe',
        ]);
        const dir = scratchDir('spur-sums-');
        writeFileSync(join(dir, 'spur-linux-x64'), 'bytes');
        const content = await writeSha256Sums(dir, ['spur-linux-x64']);
        expect(content).toBe(`${new Bun.CryptoHasher('sha256').update('bytes').digest('hex')}  spur-linux-x64\n`);
        expect(readFileSync(join(dir, 'SHA256SUMS'), 'utf-8')).toBe(content);
    });

    test('buildOutputPath joins under the source root', () => {
        expect(buildOutputPath('/repo', 'dist', 'cli', 'spur')).toBe(join('/repo', 'dist', 'cli', 'spur'));
    });
});

describe('buildServer and the default runner', () => {
    test('buildServer targets the checkout dist/server path', async () => {
        const root = checkout();
        const seen: string[][] = [];
        const result = await buildServer({ cwd: root, run: okRunner(seen) });
        expect(result.artifacts[0]?.path).toBe(join(root, 'dist', 'server', 'spur-server'));
        expect(seen[0]).toContain(join(root, 'apps', 'server', 'src', 'index.ts'));
    });

    test('the default runner captures a real child exit (no injected runner)', async () => {
        const root = checkout();
        const result = await buildCompiledBinary({
            entry: join(root, 'apps', 'cli', 'src', 'index.ts'),
            outfile: join(root, 'dist', 'cli', 'spur'),
            sourceRoot: root,
        });
        expect(result.ok).toBe(true);
        expect(result.diagnostics[0]?.exitCode).toBe(0);
        expect(existsSync(join(root, 'dist', 'cli', 'spur'))).toBe(true);
        expect(readFileSync(distPath(root), 'utf-8')).toBe(DIST);
    }, 60_000);
});

describe('failure paths leave the checkout usable', () => {
    const request = (root: string, run: BuildRunner) => ({
        entry: join(root, 'apps', 'cli', 'src', 'index.ts'),
        outfile: join(root, 'dist', 'cli', 'spur'),
        sourceRoot: root,
        run,
    });

    test('a changed ts-runtime dist is named and its lock released', () => {
        const root = checkout();
        writeFileSync(distPath(root), 'export const nothing = 1;\n');
        expect(() => patchTsRuntimeImport(root)).toThrow('no variable-specifier ts-db import found');
        expect(existsSync(`${distPath(root)}.spur-compile.lock`)).toBe(false);
    });

    test('a lock that cannot be created for another reason is not reported as a concurrent build', () => {
        const root = checkout();
        rmSync(join(root, 'node_modules', '@gobing-ai', 'ts-runtime', 'dist'), { recursive: true });
        expect(() => patchTsRuntimeImport(root)).toThrow('ENOENT');
    });

    test('a failed restore is reported together with the build failure that preceded it', async () => {
        const root = checkout();
        // Losing the dist directory mid-build makes the restore write fail.
        const run: BuildRunner = async (command, args) => {
            rmSync(join(root, 'node_modules', '@gobing-ai', 'ts-runtime', 'dist'), { recursive: true });
            return { command, args: [...args], exitCode: 3, stdout: '', stderr: 'boom' };
        };
        const error = await buildCompiledBinary(request(root, run)).catch((err: unknown) => err);
        expect(error).toBeInstanceOf(BuildError);
        expect((error as Error).message).toContain('patch restore failed: ');
        expect((error as Error).message).toContain('during cleanup after: bun build failed with exit code 3');
    });
});
