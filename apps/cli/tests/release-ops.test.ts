import { afterAll, afterEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { registryTimeHasVersion, bumpVer as runBumpVer, dropTags as runDropTags } from '../src/release-ops';
import { createCapturedOutput } from './helpers';

// Task 0617 R3: the test sibling the spur-dev release command never had. Every case drives
// a throwaway git repo so the tag/push paths run against real git (a local bare "origin").

// Each case makes ~10 real git spawns (plus `bun install` on --all); under full-suite concurrency
// that can exceed bun's 5s default while the assertions are sound (same class as 0976 R3).
setDefaultTimeout(20_000);

const repos: string[] = [];

function bumpVer(args: string[], repo: string): Promise<void> {
    return runBumpVer(args, repo, createCapturedOutput());
}

function dropTags(args: string[], repo: string): Promise<void> {
    return runDropTags(args, repo, createCapturedOutput());
}

function sh(cwd: string, cmd: string[]): string {
    const result = Bun.spawnSync(cmd, { cwd });
    if (result.exitCode !== 0) {
        throw new Error(`${cmd.join(' ')} failed: ${result.stderr.toString()} ${result.stdout.toString()}`);
    }
    return result.stdout.toString().trim();
}

let templateRoot: string | undefined;

function getTemplateRoot(): string {
    if (templateRoot !== undefined) return templateRoot;
    const root = join(tmpdir(), `spur-builder-tpl-${crypto.randomUUID()}`);
    const repo = join(root, 'repo');
    const origin = join(root, 'origin.git');
    mkdirSync(join(repo, 'pkgs', 'lib'), { recursive: true });
    sh(root, ['git', 'init', '--bare', origin]);
    sh(repo, ['git', 'init']);
    sh(repo, ['git', 'config', 'user.email', 'test@example.com']);
    sh(repo, ['git', 'config', 'user.name', 'Test']);
    writeFileSync(
        join(repo, 'package.json'),
        `${JSON.stringify({ name: '@demo/root', version: '0.1.0', workspaces: ['pkgs/*'] }, null, 4)}\n`,
    );
    writeFileSync(
        join(repo, 'pkgs', 'lib', 'package.json'),
        `${JSON.stringify({ name: '@demo/lib', version: '0.1.0' }, null, 4)}\n`,
    );
    mkdirSync(join(repo, 'pkgs', 'app'), { recursive: true });
    writeFileSync(
        join(repo, 'pkgs', 'app', 'package.json'),
        `${JSON.stringify({ name: '@demo/app', version: '0.1.0', dependencies: { '@demo/lib': 'workspace:0.1.0' } }, null, 4)}\n`,
    );
    sh(repo, ['git', 'add', '.']);
    sh(repo, ['git', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'commit', '-m', 'init']);
    sh(repo, ['git', 'remote', 'add', 'origin', '../origin.git']);
    templateRoot = root;
    return root;
}

function mkRepo(): { repo: string; origin: string } {
    const root = join(tmpdir(), `spur-builder-${crypto.randomUUID()}`);
    repos.push(root);
    cpSync(getTemplateRoot(), root, { recursive: true });
    return { repo: join(root, 'repo'), origin: join(root, 'origin.git') };
}
function localTags(cwd: string): string[] {
    return Bun.spawnSync(['git', 'tag', '-l'], { cwd })
        .stdout.toString()
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean);
}

function remoteTags(cwd: string): string[] {
    return Bun.spawnSync(['git', 'ls-remote', '--tags', 'origin'], { cwd })
        .stdout.toString()
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => line.replace(/^.*refs\/tags\//, '').replace(/\^\{\}$/, ''));
}

afterEach(() => {
    for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
});
afterAll(() => {
    if (templateRoot !== undefined) rmSync(templateRoot, { recursive: true, force: true });
});

describe('builder bump-ver', () => {
    test('bumps and drops the release tag for a private root-only project', async () => {
        const { repo } = mkRepo();
        writeFileSync(
            join(repo, 'package.json'),
            JSON.stringify({ name: 'bot-workspace', private: true, version: '0.0.0' }),
        );
        sh(repo, ['git', 'add', 'package.json']);
        sh(repo, ['git', 'commit', '-m', 'root package']);
        await bumpVer(['1.0.0'], repo);
        expect((await Bun.file(join(repo, 'package.json')).json()).version).toBe('1.0.0');
        expect((await Bun.file(join(repo, 'pkgs/lib/package.json')).json()).version).toBe('0.1.0');
        expect(localTags(repo)).toEqual(['v1.0.0']);
        expect(sh(repo, ['git', 'cat-file', '-t', 'v1.0.0'])).toBe('tag');
        await dropTags(['1.0.0'], repo);
        expect(localTags(repo)).toEqual([]);
    });

    test('plugin-install-smoke failure aborts the bump before any mutation', async () => {
        const { repo } = mkRepo();
        mkdirSync(join(repo, 'scripts', 'commands'), { recursive: true });
        writeFileSync(join(repo, 'scripts', 'commands', 'plugin-install-smoke.ts'), 'process.exit(1);\n');
        const manifestPath = join(repo, 'package.json');
        const manifest = (await Bun.file(manifestPath).json()) as { scripts: Record<string, string> };
        manifest.scripts = { 'plugin-smoke': 'bun scripts/commands/plugin-install-smoke.ts' };
        writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'gate']);

        await expect(bumpVer(['lib', '9.9.9'], repo)).rejects.toThrow('plugin-install-smoke failed');
        expect((await Bun.file(join(repo, 'pkgs', 'lib', 'package.json')).json()).version).toBe('0.1.0');
        expect(localTags(repo)).toEqual([]);
    });

    test('bumps one package: manifest, commit, annotated tag, no push', async () => {
        const { repo } = mkRepo();
        await bumpVer(['lib', '0.2.0'], repo);

        const manifest = await Bun.file(join(repo, 'pkgs', 'lib', 'package.json')).json();
        expect(manifest.version).toBe('0.2.0');
        expect(localTags(repo)).toContain('@demo/lib-v0.2.0');
        expect(sh(repo, ['git', 'log', '-1', '--pretty=%s'])).toBe('chore(release): bump lib to 0.2.0');
        // No push: the tag must not exist on origin.
        expect(remoteTags(repo)).not.toContain('@demo/lib-v0.2.0');
    });

    test('--push pushes the branch and the tag to origin', async () => {
        const { repo } = mkRepo();
        await bumpVer(['lib', '0.2.0', '--push'], repo);
        expect(remoteTags(repo)).toContain('@demo/lib-v0.2.0');
    });

    test('--push gives git pushes a timeout beyond the default 30s command deadline', async () => {
        // Regression (0.4.0 bump-ver --push failure): the executor's 30s default killed the
        // push mid pre-push-hook (cog + lint ≈ 35s on the spur repo), so every push failed.
        const { repo } = mkRepo();
        const timeouts: (number | null | undefined)[] = [];
        const real = NodeProcessExecutor.prototype.run;
        using _spy = spyOn(NodeProcessExecutor.prototype, 'run').mockImplementation(async function (
            this: NodeProcessExecutor,
            options: Parameters<typeof real>[0],
        ) {
            timeouts.push(options.timeout);
            return real.call(this, options);
        });
        await bumpVer(['lib', '0.2.0', '--push'], repo);
        const pushRuns = timeouts.filter((t): t is number => t != null);
        expect(pushRuns.length).toBe(2); // branch push + trigger tag push
        expect(pushRuns.every((t) => t > 30_000)).toBeTrue();
    });

    test('--all --push ships only the aggregate tag when push.followTags is set', async () => {
        // Regression (0.3.59): with push.followTags=true, the single-tag push still bundled
        // every same-commit trace tag into one push; GitHub drops tag push events when >3
        // tags arrive at once, so the publish workflow never triggered.
        const { repo } = mkRepo();
        sh(repo, ['git', 'config', 'push.followTags', 'true']);
        await bumpVer(['--all', '0.3.0', '--push'], repo);
        expect(remoteTags(repo)).toEqual(['@demo/root-v0.3.0', '@demo/root-v0.3.0']); // ref + ^{} peel
        expect(localTags(repo)).toContain('@demo/lib-v0.3.0');
    });

    test('--all bumps the workspace-pinned set with per-package + aggregate tags', async () => {
        const { repo } = mkRepo();
        await bumpVer(['--all', '0.3.0'], repo);

        const lib = await Bun.file(join(repo, 'pkgs', 'lib', 'package.json')).json();
        const app = await Bun.file(join(repo, 'pkgs', 'app', 'package.json')).json();
        expect(lib.version).toBe('0.3.0');
        // app is not pinned by anyone, so --all leaves it alone.
        expect(app.version).toBe('0.1.0');
        // The workspace pin cascades to the consumer manifest.
        expect(app.dependencies['@demo/lib']).toBe('workspace:0.3.0');
        const tags = localTags(repo);
        expect(tags).toContain('@demo/lib-v0.3.0');
        expect(tags).toContain('@demo/root-v0.3.0');
    });

    test('rejects invalid semver', async () => {
        const { repo } = mkRepo();
        await expect(bumpVer(['lib', 'not-semver'], repo)).rejects.toThrow('not a valid semver');
    });

    test('rejects unknown package ids with the available ids', async () => {
        const { repo } = mkRepo();
        await expect(bumpVer(['nope', '0.2.0'], repo)).rejects.toThrow('unknown package "nope"');
    });

    test('registry time map marks a published-then-unpublished version as spent', () => {
        expect(registryTimeHasVersion('{"0.4.50":"2026-09-01T04:02:10.800Z"}', '0.4.50')).toBeTrue();
        expect(registryTimeHasVersion('{"0.4.49":"2026-11-27T07:57:00.000Z"}', '0.4.50')).toBeFalse();
        expect(registryTimeHasVersion('not json', '0.4.50')).toBeFalse();
    });

    test('rejects a version npm burned by publishing then unpublishing (0.4.50 class)', async () => {
        // 0.4.50 was published 2026-09-01 and later unpublished: `npm view <pkg>@0.4.50` 404s, so
        // the old guard let the bump through and the publish workflow burnt its build only to hit
        // E400 "Cannot publish over previously published version". The registry `time` map still
        // lists the number, and npm never accepts it again.
        const { repo } = mkRepo();
        const real = NodeProcessExecutor.prototype.run;
        using _spy = spyOn(NodeProcessExecutor.prototype, 'run').mockImplementation(async function (
            this: NodeProcessExecutor,
            options: Parameters<typeof real>[0],
        ) {
            const argv = [options.command, ...(options.args ?? [])].join(' ');
            const base = { command: options.command, args: [...(options.args ?? [])], durationMs: 1 };
            if (argv === 'npm view @demo/lib@0.4.50 version') {
                return { ...base, exitCode: 1, stdout: '', stderr: 'npm error code E404' };
            }
            if (argv === 'npm view @demo/lib time --json') {
                return {
                    ...base,
                    exitCode: 0,
                    stdout: '{"0.4.50":"2026-09-01T04:02:10.800Z","modified":"2026-11-01T00:00:00.000Z"}',
                    stderr: '',
                };
            }
            return real.call(this, options);
        });

        await expect(bumpVer(['lib', '0.4.50'], repo)).rejects.toThrow('unpublished');
        expect((await Bun.file(join(repo, 'pkgs', 'lib', 'package.json')).json()).version).toBe('0.1.0');
        expect(localTags(repo)).toEqual([]);
    });

    test('refuses to release on a dirty tree', async () => {
        const { repo } = mkRepo();
        writeFileSync(join(repo, 'pkgs', 'lib', 'package.json'), '{}\n');
        await expect(bumpVer(['lib', '0.2.0'], repo)).rejects.toThrow('working tree is not clean');
    });

    test('tolerates runtime db noise (.spur/spur.db* / logs) left by CLI startup on a pristine repo', async () => {
        const { repo } = mkRepo();
        mkdirSync(join(repo, '.spur', 'logs'), { recursive: true });
        writeFileSync(join(repo, '.spur', 'spur.db'), '');
        writeFileSync(join(repo, '.spur', 'spur.db-wal'), '');
        writeFileSync(join(repo, '.spur', 'logs', 'run.log'), '');
        await bumpVer(['lib', '0.2.0'], repo);
        expect(localTags(repo)).toContain('@demo/lib-v0.2.0');
    });

    test('builder.bump-ver config overrides tag separator and commit scope', async () => {
        const { repo } = mkRepo();
        await runBumpVer(
            ['lib', '0.2.0'],
            repo,
            createCapturedOutput(),
            // Partial by intent: zod defaults fill the unset knobs.
            {
                builder: { 'bump-ver': { tagVersionSeparator: '--', releaseCommitScope: 'ship' } },
            } as unknown as Parameters<typeof runBumpVer>[3],
        );
        expect(localTags(repo)).toContain('@demo/lib--0.2.0');
        expect(sh(repo, ['git', 'log', '-1', '--format=%s'])).toBe('chore(ship): bump lib to 0.2.0');
    });

    test('plugin-manifest carriers sync per-platform mirrors and stage them', async () => {
        const { repo } = mkRepo();
        for (const dir of ['.cursor-plugin', '.codex-plugin']) {
            mkdirSync(join(repo, dir), { recursive: true });
            writeFileSync(
                join(repo, dir, 'plugin.json'),
                `${JSON.stringify({ name: 'cc', version: '0.1.0', description: 'mirror' }, null, 4)}\n`,
            );
        }
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'add mirrors']);

        await runBumpVer(['lib', '0.2.0'], repo, createCapturedOutput(), {
            builder: {
                'bump-ver': {
                    versionCarriers: [
                        { type: 'plugin-manifest', paths: ['.cursor-plugin/plugin.json', '.codex-plugin/plugin.json'] },
                    ],
                },
            },
        } as unknown as Parameters<typeof runBumpVer>[3]);
        for (const dir of ['.cursor-plugin', '.codex-plugin']) {
            const manifest = await Bun.file(join(repo, dir, 'plugin.json')).json();
            expect(manifest.version).toBe('0.2.0');
            expect(manifest.description).toBe('mirror');
        }
        // Carriers are part of the release commit, not left dangling in the tree.
        expect(sh(repo, ['git', 'status', '--porcelain'])).toBe('');
    });

    test('ts-literal carrier overrides the probed file and identifier', async () => {
        const { repo } = mkRepo();
        mkdirSync(join(repo, 'pkgs', 'lib', 'src'), { recursive: true });
        writeFileSync(join(repo, 'pkgs', 'lib', 'src', 'version.ts'), `export const APP_VERSION: '0.1.0';\n`);
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'add version source']);

        await runBumpVer(['lib', '0.2.0'], repo, createCapturedOutput(), {
            builder: {
                'bump-ver': {
                    versionCarriers: [{ type: 'ts-literal', file: 'src/version.ts', identifier: 'APP_VERSION' }],
                },
            },
        } as unknown as Parameters<typeof runBumpVer>[3]);
        expect(await Bun.file(join(repo, 'pkgs', 'lib', 'src', 'version.ts')).text()).toContain("APP_VERSION: '0.2.0'");
    });

    test('unknown carrier type fails loudly with the registered names, before any mutation', async () => {
        const { repo } = mkRepo();
        await expect(
            runBumpVer(['lib', '0.2.0'], repo, createCapturedOutput(), {
                builder: { 'bump-ver': { versionCarriers: [{ type: 'version-file', paths: ['VERSION'] }] } },
            } as unknown as Parameters<typeof runBumpVer>[3]),
        ).rejects.toThrow('unknown version carrier type "version-file" (registered: plugin-manifest, ts-literal)');
        // Failed pre-flight must not have tagged or committed anything.
        expect(localTags(repo)).toEqual([]);
    });

    test('refuses to re-tag an existing local tag', async () => {
        const { repo } = mkRepo();
        await bumpVer(['lib', '0.2.0'], repo);
        // Reset the manifest so the second run passes the clean-tree gate.
        sh(repo, ['git', 'reset', '--hard', 'HEAD~1']);
        await expect(bumpVer(['lib', '0.2.0'], repo)).rejects.toThrow('tag already exists locally');
    });
});

describe('builder drop-tags', () => {
    test('deletes the local tag and leaves origin untouched without --remote', async () => {
        const { repo } = mkRepo();
        await bumpVer(['lib', '0.2.0', '--push'], repo);
        await dropTags(['lib', '0.2.0'], repo);
        expect(localTags(repo)).not.toContain('@demo/lib-v0.2.0');
        expect(remoteTags(repo)).toContain('@demo/lib-v0.2.0');
    });

    test('--remote deletes the tag on origin too', async () => {
        const { repo } = mkRepo();
        await bumpVer(['lib', '0.2.0', '--push'], repo);
        await dropTags(['lib', '0.2.0', '--remote'], repo);
        expect(localTags(repo)).not.toContain('@demo/lib-v0.2.0');
        expect(remoteTags(repo)).not.toContain('@demo/lib-v0.2.0');
    });

    test('--all drops per-package and aggregate tags', async () => {
        const { repo } = mkRepo();
        await bumpVer(['--all', '0.3.0', '--push'], repo);
        await dropTags(['--all', '0.3.0', '--remote'], repo);
        expect(localTags(repo)).toEqual([]);
        expect(remoteTags(repo)).toEqual([]);
    });
});

describe('builder edge paths', () => {
    test('rejects bump-ver and drop-tags with missing args via usage', async () => {
        const { repo } = mkRepo();
        await expect(bumpVer([], repo)).rejects.toThrow('Usage');
        await expect(bumpVer(['lib'], repo)).rejects.toThrow('Usage');
        await expect(dropTags([], repo)).rejects.toThrow('Usage');
        await expect(dropTags(['lib'], repo)).rejects.toThrow('Usage');
        await expect(dropTags(['nope', '0.2.0'], repo)).rejects.toThrow('unknown package "nope"');
    });

    test('fails when the root has no package.json', async () => {
        const root = join(tmpdir(), `spur-builder-nopkg-${crypto.randomUUID()}`);
        repos.push(root);
        mkdirSync(root, { recursive: true });
        await expect(bumpVer(['--all', '0.2.0'], root)).rejects.toThrow('no package.json found');
    });

    test('treats a non-object root manifest as absent', async () => {
        const root = join(tmpdir(), `spur-builder-badpkg-${crypto.randomUUID()}`);
        repos.push(root);
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, 'package.json'), '"just a string"\n');
        await expect(bumpVer(['--all', '0.2.0'], root)).rejects.toThrow('no package.json found');
    });

    test('supports {packages:[...]} workspaces form and skips globs without manifests', async () => {
        const root = join(tmpdir(), `spur-builder-objws-${crypto.randomUUID()}`);
        repos.push(root);
        const repo = join(root, 'repo');
        mkdirSync(join(repo, 'pkgs', 'a'), { recursive: true });
        writeFileSync(
            join(repo, 'package.json'),
            `${JSON.stringify({ name: '@demo/root', version: '0.1.0', workspaces: { packages: ['pkgs/*'] } }, null, 4)}\n`,
        );
        writeFileSync(
            join(repo, 'pkgs', 'a', 'package.json'),
            `${JSON.stringify({ name: '@demo/a', version: '0.1.0' }, null, 4)}\n`,
        );
        // pkgs/empty has no manifest; the glob must simply skip it rather than explode.
        mkdirSync(join(repo, 'pkgs', 'empty'), { recursive: true });
        sh(root, ['git', 'init', '--bare', join(root, 'origin.git')]);
        sh(repo, ['git', 'init']);
        sh(repo, ['git', 'config', 'user.email', 'test@example.com']);
        sh(repo, ['git', 'config', 'user.name', 'Test']);
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'init']);
        sh(repo, ['git', 'remote', 'add', 'origin', join(root, 'origin.git')]);
        await bumpVer(['a', '0.2.0'], repo);
        expect(localTags(repo)).toContain('@demo/a-v0.2.0');
    });

    test('--all with nothing pinned errors', async () => {
        const root = join(tmpdir(), `spur-builder-nopin-${crypto.randomUUID()}`);
        repos.push(root);
        const repo = join(root, 'repo');
        mkdirSync(join(repo, 'pkgs', 'a'), { recursive: true });
        writeFileSync(
            join(repo, 'package.json'),
            `${JSON.stringify({ name: '@demo/root', version: '0.1.0', workspaces: ['pkgs/*'] }, null, 4)}\n`,
        );
        writeFileSync(
            join(repo, 'pkgs', 'a', 'package.json'),
            `${JSON.stringify({ name: '@demo/a', version: '0.1.0' }, null, 4)}\n`,
        );
        sh(repo, ['git', 'init']);
        sh(repo, ['git', 'config', 'user.email', 'test@example.com']);
        sh(repo, ['git', 'config', 'user.name', 'Test']);
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'init']);
        await expect(bumpVer(['--all', '0.2.0'], repo)).rejects.toThrow('nothing to bump');
    });

    test('warns when binaryVersion pattern is absent and skips malformed marketplace', async () => {
        const { repo } = mkRepo();
        mkdirSync(join(repo, 'pkgs', 'lib', 'src'), { recursive: true });
        writeFileSync(join(repo, 'pkgs', 'lib', 'src', 'config.ts'), `export const mode = 'fast';\n`);
        mkdirSync(join(repo, '.claude-plugin'), { recursive: true });
        writeFileSync(
            join(repo, '.claude-plugin', 'marketplace.json'),
            `${JSON.stringify({ name: 'demo' }, null, 4)}\n`,
        );
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'add metadata']);
        await bumpVer(['lib', '0.2.0'], repo);
        expect(localTags(repo)).toContain('@demo/lib-v0.2.0');
    });

    test('bumps plugin manifests in marketplace.json and plugin.json', async () => {
        const { repo } = mkRepo();
        mkdirSync(join(repo, '.claude-plugin', 'plugins', 'sp'), { recursive: true });
        writeFileSync(
            join(repo, '.claude-plugin', 'marketplace.json'),
            `${JSON.stringify({ name: 'demo', plugins: [{ name: 'sp', description: 'demo plugin', version: '0.1.0', source: '.claude-plugin/plugins/sp' }] }, null, 4)}\n`,
        );
        writeFileSync(
            join(repo, '.claude-plugin', 'plugins', 'sp', 'plugin.json'),
            `${JSON.stringify({ name: 'sp', version: '0.1.0' }, null, 4)}\n`,
        );
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'add release metadata']);

        await bumpVer(['lib', '0.2.0'], repo);
        const marketplace = await Bun.file(join(repo, '.claude-plugin', 'marketplace.json')).json();
        expect(marketplace.plugins[0].version).toBe('0.2.0');
        const pluginJson = await Bun.file(join(repo, '.claude-plugin', 'plugins', 'sp', 'plugin.json')).json();
        expect(pluginJson.version).toBe('0.2.0');
    });

    test('refreshes a previously staged plugin copy in the shipping package', async () => {
        const { repo } = mkRepo();
        // A94 1410: the staging generator is an app-layer service now, so the release path calls it
        // in-process with explicit roots instead of spawning a repository script.
        // Canonical root trees at the old version…
        mkdirSync(join(repo, 'plugins', 'sp'), { recursive: true });
        mkdirSync(join(repo, '.claude-plugin'), { recursive: true });
        writeFileSync(
            join(repo, '.claude-plugin', 'marketplace.json'),
            `${JSON.stringify({ name: 'demo', plugins: [{ name: 'sp', version: '0.1.0', source: 'plugins/sp' }] }, null, 4)}\n`,
        );
        writeFileSync(
            join(repo, 'plugins', 'sp', 'plugin.json'),
            `${JSON.stringify({ name: 'sp', version: '0.1.0' }, null, 4)}\n`,
        );
        // …and a stale staged copy in the released package (what a bun-linked global resolves).
        mkdirSync(join(repo, 'pkgs', 'lib', 'plugins', 'sp'), { recursive: true });
        mkdirSync(join(repo, 'pkgs', 'lib', '.claude-plugin'), { recursive: true });
        writeFileSync(
            join(repo, 'pkgs', 'lib', '.claude-plugin', 'marketplace.json'),
            `${JSON.stringify({ name: 'demo', plugins: [{ name: 'sp', version: '0.0.0', source: 'plugins/sp' }] }, null, 4)}\n`,
        );
        writeFileSync(
            join(repo, 'pkgs', 'lib', 'plugins', 'sp', 'plugin.json'),
            `${JSON.stringify({ name: 'sp', version: '0.0.0' }, null, 4)}\n`,
        );
        sh(repo, ['git', 'add', '.']);
        sh(repo, ['git', 'commit', '-m', 'add staged copy']);

        await bumpVer(['lib', '0.2.0'], repo);

        const stagedMarketplace = await Bun.file(
            join(repo, 'pkgs', 'lib', '.claude-plugin', 'marketplace.json'),
        ).json();
        expect(stagedMarketplace.plugins[0].version).toBe('0.2.0');
        const stagedPluginJson = await Bun.file(join(repo, 'pkgs', 'lib', 'plugins', 'sp', 'plugin.json')).json();
        expect(stagedPluginJson.version).toBe('0.2.0');
    });

    test('drop-tags tolerates absent local and remote tags', async () => {
        const { repo } = mkRepo();
        // Neither @demo/lib-v0.2.0 nor @demo/root-v0.2.0 exist anywhere.
        await dropTags(['lib', '0.2.0', '--remote'], repo);
        await dropTags(['--all', '0.2.0', '--remote'], repo);
        expect(localTags(repo)).toEqual([]);
    });

    test('detached HEAD blocks a release', async () => {
        const { repo } = mkRepo();
        sh(repo, ['git', 'checkout', '--detach']);
        await expect(bumpVer(['lib', '0.2.0'], repo)).rejects.toThrow('detached HEAD');
    });

    test('surfaces git failures as errors', async () => {
        const { repo } = mkRepo();
        sh(repo, ['rm', '-rf', '.git']);
        await expect(bumpVer(['lib', '0.2.0'], repo)).rejects.toThrow('git status');
    });
});
