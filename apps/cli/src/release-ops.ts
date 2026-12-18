import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundlePlugins } from '@gobing-ai/spur-app/builder';
import type { BuilderBumpVerConfig, SpurConfig } from '@gobing-ai/spur-config';
import { resolveBuilderBumpVerConfig } from '@gobing-ai/spur-config';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { CommandOutput } from './output';
import { consoleOutput } from './output';
import {
    defaultLiteralProbe,
    findLiteralProbe,
    parseVersionCarriers,
    type RegisteredCarrier,
} from './version-carriers';

/**
 * Release plumbing shared by the public `spur builder` noun and the internal
 * `bun scripts/spur-dev.ts bump-ver|drop-tags` forwarders (task 0617, ADR-051).
 *
 * Generic by design: package set, aggregate tag, and workspace pins are all
 * discovered from the repo's own manifests, so any git+semver release flow works.
 * Everything takes an explicit `repoRoot` so tests can drive temp git repos.
 * Terminal output goes through the `CommandOutput` seam (default: console) so the
 * CLI noun can render through `context.output` while scripts keep console output.
 */

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?(?:\+[0-9A-Za-z-.]+)?$/;

interface ReleaseConfig {
    packageDir: string;
    packageName: string;
    privateRootPackage: boolean;
    /** Optional source file whose version constant must be rewritten alongside package.json. */
    versionSourceFile?: string;
    /** Identifier carrying the version in `versionSourceFile` (default `binaryVersion`). */
    versionLiteralIdentifier?: string;
    tagVersionSeparator: string;
    publishWorkflow: string;
    releaseCommitType: string;
    releaseCommitScope: string;
    releaseCommitSubject: (version: string) => string;
    releaseTagMessage: (tag: string) => string;
    ghRunListLimit: number;
}

interface WorkspaceManifest {
    /** Repo-relative package directory, e.g. `apps/cli`. */
    dir: string;
    name: string;
    version: string;
    manifest: Record<string, unknown>;
}

interface ReleaseContext {
    repoRoot: string;
    rootName: string;
    /** Package whose own tag triggers the publish workflow (see `resolveAggregatePackage`). */
    aggregate?: ReleaseConfig;
    packages: Map<string, ReleaseConfig>;
    /** Packages bumped together by the aggregate (`--all`) path: those pinned via `workspace:` by another workspace package. */
    allPackages: ReleaseConfig[];
    /** Extra version carriers (plugin-manifest mirrors, ts-literal overrides) registered in `version-carriers.ts`. */
    versionCarriers: RegisteredCarrier[];
}

/** The git tag that, when pushed, triggers the publish workflow. */
function releaseTag(config: ReleaseConfig, version: string): string {
    if (config.packageDir === '.') return `v${version}`;
    return `${config.packageName}${config.tagVersionSeparator}${version}`;
}

/**
 * The package whose own release tag triggers the publish workflow for the aggregate (`--all`)
 * path. `builder.bump-ver.aggregatePackage` names it by unscoped id; the default keeps the
 * historical discovery — the package whose full name equals the workspace root manifest name
 * (`@gobing-ai/spur` for the spur repo). That default is unreachable when the root manifest name
 * is unscoped: root `knowledge-kit` never equals `@gobing-ai/knowledge-kit`, so `--all` skipped
 * the CLI and pushed an aggregate tag no publish workflow matched.
 */
function resolveAggregatePackage(
    aggregatePackage: string | undefined,
    packages: Map<string, ReleaseConfig>,
    rootName: string,
): ReleaseConfig | undefined {
    if (aggregatePackage !== undefined) {
        const config = packages.get(aggregatePackage);
        if (config === undefined) {
            throw new Error(
                `unknown builder.bump-ver.aggregatePackage "${aggregatePackage}". Package IDs: ${[...packages.keys()].join(', ')}`,
            );
        }
        return config;
    }
    return [...packages.values()].find((c) => c.packageName === rootName);
}

/**
 * The tag the `--all` path pushes to trigger the publish workflow. With a resolved aggregate
 * package it is that package's own scoped release tag; without one the historical
 * `<rootName>-v<version>` form is preserved byte-identical.
 */
function resolveAggregateTag(ctx: ReleaseContext, version: string): string {
    return ctx.aggregate === undefined ? `${ctx.rootName}-v${version}` : releaseTag(ctx.aggregate, version);
}

/** Run a command, capturing stdout; never throws (caller checks `ok`). */
// The pre-push hook chain (lefthook: cog check + bun run lint) takes ~35s; the 30s
// executor default kills the push mid-hook (run 37545591250-era bump-ver --push failure).
const PUSH_TIMEOUT_MS = 600_000;

async function run(
    repoRoot: string,
    cmd: string[],
    timeoutMs?: number,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    const executor = new NodeProcessExecutor({ defaultTimeout: 30_000, defaultMaxOutput: 512_000 });
    const result = await executor.run({
        command: cmd[0] ?? '',
        args: cmd.slice(1),
        cwd: repoRoot,
        forceBuffered: true,
        timeout: timeoutMs,
    });
    return {
        ok: result.exitCode === 0,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString().trim(),
    };
}

/** Run git and return trimmed stdout; throws with context on failure. */
/**
 * Verify bun.lock against the bumped manifests with the publish workflow's exact gate.
 * Fails loud before the release commit is created so a broken tag can't be cut.
 */
async function verifyLockfile(ctx: ReleaseContext, output: CommandOutput): Promise<void> {
    const lockPath = join(ctx.repoRoot, 'bun.lock');
    if (!existsSync(lockPath) || Bun.file(lockPath).size === 0) return;
    const result = await run(ctx.repoRoot, ['bun', 'install', '--frozen-lockfile']);
    if (!result.ok) {
        throw new Error(`bun install --frozen-lockfile failed after bump — bun.lock is inconsistent: ${result.stderr}`);
    }
    output.write('  ↳ bun.lock: verified (bun install --frozen-lockfile)');
}

/**
 * Release gate (task 0669 class): the plugin must be installable from a bare
 * snapshot — hooks/scripts/lib may only import node:/bun: builtins, relative
 * paths, or `import type` (see scripts/commands/plugin-install-smoke.ts). Runs before any
 * manifest mutation so a bad plugin can't be tagged. Skips with a visible note
 * when the gate script itself is absent (e.g. the throwaway bump-ver test repos).
 */
/**
 * Re-stage the plugin copy a publishable package ships.
 *
 * `bundlePlugins` owns the source/package layout knowledge and runs in-process (A94 1410 moved it
 * from `scripts/commands/` into the app layer, so there is no generator script to spawn). A repo
 * without a canonical `plugins/` tree — the throwaway bump-ver fixtures — is a visible skip.
 */
async function stagePluginCopy(
    ctx: ReleaseContext,
    pkgDir: string,
    packageDir: string,
    output: CommandOutput,
): Promise<void> {
    const pluginSource = join(ctx.repoRoot, 'plugins');
    if (!existsSync(pluginSource)) {
        output.write(`  ↳ bundle-plugins: no plugins/ tree in this repo — ${packageDir} left as staged`);
        return;
    }
    try {
        await bundlePlugins({
            sourceRoot: ctx.repoRoot,
            pluginTarget: join(pkgDir, 'plugins'),
            marketplaceTarget: join(pkgDir, '.claude-plugin'),
            pluginSource,
            marketplaceSource: join(ctx.repoRoot, '.claude-plugin'),
        });
    } catch (error) {
        throw new Error(
            `bundle-plugins failed while refreshing ${packageDir}; refusing to release a stale plugin copy: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    output.write(`Refreshed staged plugin copy in ${packageDir}`);
}

async function assertPluginInstallable(ctx: ReleaseContext, output: CommandOutput): Promise<void> {
    const smokePath = join(ctx.repoRoot, 'scripts', 'commands', 'plugin-install-smoke.ts');
    if (!existsSync(smokePath)) {
        output.write('  ↳ plugin-install-smoke: gate script not present in this repo — skipped');
        return;
    }
    const result = await run(ctx.repoRoot, ['bun', 'run', 'plugin-smoke']);
    if (!result.ok) {
        if (result.stdout) output.write(result.stdout);
        if (result.stderr) output.write(result.stderr);
        throw new Error(
            'plugin-install-smoke failed — fix the plugin surface before releasing (bun run plugin-smoke).',
        );
    }
    output.write('  ↳ plugin-install-smoke: plugin surface is standalone and installs clean');
}

async function git(repoRoot: string, args: string[], timeoutMs?: number): Promise<string> {
    const result = await run(repoRoot, ['git', ...args], timeoutMs);
    if (!result.ok) {
        throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
    }
    return result.stdout;
}

/**
 * True when the registry's `time` map knows `version`. Covers a version that was published and
 * later unpublished: it 404s on `npm view <name>@<version>` but stays in `time`, and npm then
 * refuses that number forever (E400 on publish), so it must block a release like a live one.
 */
export function registryTimeHasVersion(timeJson: string, version: string): boolean {
    try {
        const map = JSON.parse(timeJson) as unknown;
        return map !== null && typeof map === 'object' && Object.hasOwn(map, version);
    } catch {
        return false;
    }
}

/**
 * Why `name@version` cannot be released, or null when the number is free: `published` for a live
 * version, `unpublished` for a burned one (release 0.4.50: published 2026-09-01, unpublished, then
 * re-bumped and rejected by npm mid-publish).
 */
async function npmVersionConflict(
    repoRoot: string,
    name: string,
    version: string,
): Promise<'published' | 'unpublished' | null> {
    const direct = await run(repoRoot, ['npm', 'view', `${name}@${version}`, 'version']);
    if (direct.ok && direct.stdout === version) return 'published';
    const time = await run(repoRoot, ['npm', 'view', name, 'time', '--json']);
    if (time.ok && registryTimeHasVersion(time.stdout, version)) return 'unpublished';
    return null;
}

/** Throw with the operator's next step when the version number is already spent on npm. */
async function assertNpmVersionFree(repoRoot: string, name: string, version: string): Promise<void> {
    const conflict = await npmVersionConflict(repoRoot, name, version);
    if (conflict === 'published') {
        throw new Error(`${name}@${version} is already published on npm. Use a new version.`);
    }
    if (conflict === 'unpublished') {
        throw new Error(
            `${name}@${version} was published and then unpublished — npm never accepts that number again. Use a new version.`,
        );
    }
}

/** Read a JSON object file, or null when absent/malformed. */
async function readJson(path: string): Promise<Record<string, unknown> | null> {
    const file = Bun.file(path);
    if (!(await file.exists())) return null;
    try {
        const parsed = (await file.json()) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return parsed as Record<string, unknown>;
    } catch {
        return null;
    }
}

/** Best-effort read of the root manifest's `workspaces` globs (array or `{packages: []}`). */
function rootWorkspaceGlobs(repoRoot: string): string[] {
    let root: unknown;
    try {
        root = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    } catch {
        return [];
    }
    if (root === null || typeof root !== 'object') return [];
    const raw: unknown = (root as Record<string, unknown>).workspaces;
    const rawPackages = (raw as Record<string, unknown> | null | undefined)?.packages;
    const list: unknown[] = Array.isArray(raw) ? raw : Array.isArray(rawPackages) ? rawPackages : [];
    return list.filter((g): g is string => typeof g === 'string');
}

/** Expand root `workspaces` globs into repo-relative package dirs containing a package.json. */
function workspaceDirs(repoRoot: string): string[] {
    const dirs: string[] = [];
    for (const glob of rootWorkspaceGlobs(repoRoot)) {
        if (!glob.endsWith('/*')) continue;
        const parent = glob.slice(0, -2);
        const parentAbs = join(repoRoot, parent);
        if (!existsSync(parentAbs)) continue;
        for (const entry of readdirSync(parentAbs, { withFileTypes: true })) {
            if (entry.isDirectory() && existsSync(join(parentAbs, entry.name, 'package.json'))) {
                dirs.push(`${parent}/${entry.name}`);
            }
        }
    }
    return dirs;
}

/**
 * Discover every workspace package and derive its release config. The CLI id for each
 * package is its unscoped name (`@gobing-ai/spur` -> `spur`).
 */
async function releaseContext(
    repoRoot: string,
    bumpVerConfig: BuilderBumpVerConfig = resolveBuilderBumpVerConfig(null),
): Promise<ReleaseContext> {
    const rootManifest = await readJson(join(repoRoot, 'package.json'));
    if (rootManifest === null) {
        throw new Error(`no package.json found at ${repoRoot} — builder operates on a package workspace root.`);
    }
    const rootName = typeof rootManifest.name === 'string' ? rootManifest.name : 'root';

    const workspaces: WorkspaceManifest[] = [];
    for (const dir of workspaceDirs(repoRoot)) {
        const manifest = await readJson(join(repoRoot, dir, 'package.json'));
        if (manifest === null) continue;
        workspaces.push({
            dir,
            name: typeof manifest.name === 'string' ? manifest.name : dir,
            version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
            manifest,
        });
    }
    if (
        rootManifest.workspaces === undefined &&
        typeof rootManifest.name === 'string' &&
        typeof rootManifest.version === 'string' &&
        SEMVER.test(rootManifest.version)
    ) {
        workspaces.push({ dir: '.', name: rootName, version: rootManifest.version, manifest: rootManifest });
    }

    const shortName = (name: string): string => name.split('/').pop() ?? name;
    const versionCarriers = parseVersionCarriers(bumpVerConfig.versionCarriers);
    const packages = new Map<string, ReleaseConfig>();
    for (const ws of workspaces) {
        const probe = findLiteralProbe(versionCarriers, ws.dir) ?? defaultLiteralProbe;
        const literalProbe = join(ws.dir, probe.file);
        const versionSourceFile = existsSync(join(repoRoot, literalProbe)) ? literalProbe : undefined;
        packages.set(shortName(ws.name), {
            packageDir: ws.dir,
            packageName: ws.name,
            privateRootPackage: ws.dir === '.' && ws.manifest.private === true,
            versionSourceFile,
            versionLiteralIdentifier: versionSourceFile === undefined ? undefined : probe.identifier,
            tagVersionSeparator: bumpVerConfig.tagVersionSeparator,
            publishWorkflow: bumpVerConfig.publishWorkflow,
            releaseCommitType: bumpVerConfig.releaseCommitType,
            releaseCommitScope: bumpVerConfig.releaseCommitScope,
            releaseCommitSubject: (version: string) => `bump ${shortName(ws.name)} to ${version}`,
            releaseTagMessage: (tag: string) => `release: ${tag}`,
            ghRunListLimit: bumpVerConfig.ghRunListLimit,
        });
    }

    // The `--all` set: workspace packages pinned as `workspace:` deps by any other workspace package,
    // PLUS the aggregate package whose tag triggers the publish workflow — named explicitly by
    // `builder.bump-ver.aggregatePackage` or, by default, discovered as the package whose name
    // equals the workspace root name (the CLI release target, e.g. `@gobing-ai/spur`). The package
    // the aggregate tag names MUST be bumped by `--all` — otherwise a bare
    // `bump-ver <version> --push` pushes an aggregate tag whose version the CLI does not carry, and
    // the publish gate (tag version == package.json version) fails or the run never ships (dogfood
    // 2026-08-21: 0.3.57 was never published because the CLI stayed at 0.3.55; the same class hit
    // an unscoped root name, where the default silently matched no package at all).
    const pinnedNames = new Set<string>();
    for (const ws of workspaces) {
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies'] as const) {
            const deps = ws.manifest[field];
            if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) continue;
            for (const [dep, spec] of Object.entries(deps)) {
                if (typeof spec === 'string' && spec.startsWith('workspace:') && dep !== ws.name) {
                    pinnedNames.add(dep);
                }
            }
        }
    }
    const aggregate = resolveAggregatePackage(bumpVerConfig.aggregatePackage, packages, rootName);
    if (aggregate !== undefined) pinnedNames.add(aggregate.packageName);
    const allPackages = [...packages.values()].filter((c) => pinnedNames.has(c.packageName));

    return { repoRoot, rootName, aggregate, packages, allPackages, versionCarriers };
}

/**
 * Scan every workspace package.json for `"<pkgName>": "workspace:<oldVersion>"`
 * and rewrite to `"workspace:<newVersion>"`. Returns the relative paths
 * of any manifest files that were changed (already written to disk).
 */
async function updateWorkspacePins(
    ctx: ReleaseContext,
    pkgName: string,
    oldVersion: string,
    newVersion: string,
    output: CommandOutput,
): Promise<string[]> {
    const changed: string[] = [];
    // The root manifest can pin workspace packages too (e.g. the root `dependencies` on the
    // CLI's config package); skipping it left a stale `workspace:<oldVersion>` pin behind
    // (0.3.87 and 0.3.88 both shipped broken tags).
    for (const dir of ['.', ...workspaceDirs(ctx.repoRoot)]) {
        const relPath = dir === '.' ? 'package.json' : `${dir}/package.json`;
        const manifest = await readJson(join(ctx.repoRoot, relPath));
        if (manifest === null) continue;
        let dirty = false;
        const pin = `workspace:${oldVersion}`;
        const nextPin = `workspace:${newVersion}`;
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies'] as const) {
            const deps = manifest[field];
            if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) continue;
            const map = deps as Record<string, unknown>;
            if (map[pkgName] === pin) {
                map[pkgName] = nextPin;
                dirty = true;
            }
        }
        if (dirty) {
            await Bun.write(join(ctx.repoRoot, relPath), `${JSON.stringify(manifest, null, 4)}\n`);
            output.write(`  ↳ ${relPath}: ${pkgName} workspace pin ${oldVersion} → ${newVersion}`);
            changed.push(relPath);
        }
    }
    if (changed.length === 0) return changed;
    // bun install ignores stale workspace spec strings (bun 1.3.x treats workspace deps as
    // path-resolved), so the lock's spec lines are rewritten in lockstep with the manifests;
    // verifyLockfile then runs the publish workflow's exact gate before the commit is made.
    const lockPath = join(ctx.repoRoot, 'bun.lock');
    if (existsSync(lockPath)) {
        const lock = await Bun.file(lockPath).text();
        const staleSpec = `"${pkgName}": "workspace:${oldVersion}"`;
        if (lock.includes(staleSpec)) {
            await Bun.write(lockPath, lock.split(staleSpec).join(`"${pkgName}": "workspace:${newVersion}"`));
            output.write(`  ↳ bun.lock: ${pkgName} workspace pin ${oldVersion} → ${newVersion}`);
        }
    }
    return changed;
}

/**
 * Rewrite the `binaryVersion` string literal in a source file so the compiled
 * binary carries the correct version without runtime package.json reads.
 * Returns `true` when the file was actually modified.
 */
async function updateVersionSourceFile(
    ctx: ReleaseContext,
    filePath: string,
    previous: string,
    next: string,
    output: CommandOutput,
    identifier = 'binaryVersion',
): Promise<boolean> {
    const absPath = join(ctx.repoRoot, filePath);
    const content = await Bun.file(absPath).text();
    // Match: <identifier>: 'x.y.z' or "x.y.z" (identifier is a code identifier; escape is belt-and-braces).
    const pattern = new RegExp(
        `(${identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*['"])\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z-.]+)?(?:\\+[0-9A-Za-z-.]+)?(['"])`,
    );
    const updated = content.replace(pattern, `$1${next}$2`);
    if (updated === content) {
        output.write(`  ⚠ ${filePath}: ${identifier} pattern not found (expected ${previous})`);
        return false;
    }
    await Bun.write(absPath, updated);
    output.write(`  ↳ ${filePath}: ${identifier} ${previous} → ${next}`);
    return true;
}

/**
 * Run every registered repo-wide carrier sync (e.g. plugin-manifest mirrors).
 * Carriers without repo-wide behavior are skipped by their missing hook.
 */
async function syncExtraCarriers(
    ctx: ReleaseContext,
    version: string,
    staged: string[],
    output: CommandOutput,
): Promise<void> {
    for (const carrier of ctx.versionCarriers) {
        await carrier.def.syncRepoWide?.(carrier.value, { repoRoot: ctx.repoRoot }, version, staged, output);
    }
}

/**
 * Sync `.claude-plugin/marketplace.json` and each listed plugin's `plugin.json`
 * to `version` (the plugin ships alongside the CLI, not independently — ADR-022).
 * No-ops when the marketplace file is absent. Appends changed paths to `staged`.
 */
async function syncMarketplaceAndPlugins(
    ctx: ReleaseContext,
    version: string,
    staged: string[],
    output: CommandOutput,
): Promise<void> {
    const marketplacePath = join(ctx.repoRoot, '.claude-plugin', 'marketplace.json');
    const marketplaceFile = Bun.file(marketplacePath);
    if (!(await marketplaceFile.exists())) return;

    const marketplace = await readJson(marketplacePath);
    const rawPlugins = marketplace?.plugins;
    if (marketplace === null || !Array.isArray(rawPlugins)) return;

    type MarketplacePlugin = Record<string, unknown> & { name: string; version: string; source: string };
    const isPlugin = (entry: unknown): entry is MarketplacePlugin =>
        entry !== null &&
        typeof entry === 'object' &&
        typeof (entry as Record<string, unknown>).name === 'string' &&
        typeof (entry as Record<string, unknown>).version === 'string' &&
        typeof (entry as Record<string, unknown>).source === 'string';
    // Mutate the parsed entries in place: extra fields (e.g. description) must
    // survive the version rewrite — narrowed copies would silently drop them.
    const plugins = rawPlugins.filter(isPlugin);

    let mpUpdated = false;
    for (const entry of plugins) {
        if (entry.version !== version) {
            entry.version = version;
            mpUpdated = true;
        }
    }
    if (mpUpdated) {
        marketplace.plugins = plugins;
        await Bun.write(marketplacePath, `${JSON.stringify(marketplace, null, 4)}\n`);
        staged.push('.claude-plugin/marketplace.json');
        output.write(`Bumped marketplace plugins to ${version}`);
    }

    // Update each plugin's own plugin.json manifest.
    for (const entry of plugins) {
        const pluginJsonPath = join(ctx.repoRoot, entry.source, 'plugin.json');
        const pluginJson = await readJson(pluginJsonPath);
        if (pluginJson === null) {
            output.write(`  ⚠ plugin.json not found at ${entry.source}/plugin.json — skipping`);
            continue;
        }
        if (pluginJson.version !== version) {
            pluginJson.version = version;
            await Bun.write(pluginJsonPath, `${JSON.stringify(pluginJson, null, 4)}\n`);
            staged.push(`${entry.source}/plugin.json`);
            output.write(`Bumped ${entry.source}/plugin.json to ${version}`);
        }
    }

    // Refresh the staged publish copies (`<package>/plugins` + `<package>/.claude-plugin`).
    // npm packs from the package dir, so bundle-plugins stages the root trees into it — and a
    // `bun link`ed global install resolves those staged copies. Skipping this left the 0.4.9
    // release serving 0.4.8 plugin manifests to consumers of the link (2026-10-15 incident).
    // Only a previously staged tree is refreshed; the release flow never creates one.
    //
    // A93 1355: the staging module stays a repository generator, so the release path DRIVES it as a
    // subprocess instead of value-importing repository tooling into the app (ADR-130 boundary). A
    // checkout without the generator (a throwaway bump-ver fixture repo) skips with a visible note,
    // exactly like the plugin-install-smoke gate above.
    for (const config of ctx.packages.values()) {
        const pkgDir = join(ctx.repoRoot, config.packageDir);
        const stagedMarketplace = join(pkgDir, '.claude-plugin', 'marketplace.json');
        if (!existsSync(stagedMarketplace)) continue;
        await stagePluginCopy(ctx, pkgDir, config.packageDir, output);
    }
}

async function assertCleanTreeOnBranch(ctx: ReleaseContext): Promise<string> {
    // CLI startup eagerly creates the runtime SQLite state (.spur/spur.db* + logs/),
    // which dirties a pristine repo before dispatch — that noise is not
    // release-relevant state. Everything else (tracked edits, other untracked
    // files) still blocks. -uall is required because porcelain collapses a fully
    // untracked .spur/ into `?? .spur/`, hiding the per-file distinction.
    const RUNTIME_NOISE = /^\?\? \.spur\/(?:spur\.db|spur\.db-shm|spur\.db-wal|logs\/)/;
    const status = (await git(ctx.repoRoot, ['status', '--porcelain', '--untracked-files=all']))
        .split('\n')
        .filter((line) => line !== '' && !RUNTIME_NOISE.test(line))
        .join('\n');
    if (status !== '') {
        throw new Error('working tree is not clean. Commit or stash changes before releasing.');
    }
    const branch = await git(ctx.repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branch === 'HEAD') {
        throw new Error('detached HEAD — checkout a branch before releasing.');
    }
    return branch;
}

async function assertTagFree(
    ctx: ReleaseContext,
    config: ReleaseConfig,
    tag: string,
    version: string,
    output: CommandOutput,
): Promise<void> {
    const localTags = new Set((await git(ctx.repoRoot, ['tag', '-l'])).split('\n').filter(Boolean));
    if (localTags.has(tag)) {
        throw new Error(
            `tag already exists locally: ${tag}. Run "spur builder drop-tags ${config.packageName.split('/').pop()} ${version}" first.`,
        );
    }
    // Remote clash is best-effort: a missing/unreachable origin must not block a
    // release (the push step would surface a genuine remote problem anyway).
    const remote = await run(ctx.repoRoot, ['git', 'ls-remote', '--tags', 'origin']);
    if (remote.ok && remote.stdout.includes(`refs/tags/${tag}`)) {
        throw new Error(
            `tag already exists on origin: ${tag}. Run "spur builder drop-tags ${config.packageName.split('/').pop()} ${version} --remote" first.`,
        );
    }
    if (!remote.ok) {
        output.write('warning: could not check origin for tag clashes (remote unreachable); continuing.');
    }
}

async function bumpVersion(
    ctx: ReleaseContext,
    config: ReleaseConfig,
    version: string,
    options: { push: boolean },
    output: CommandOutput,
): Promise<void> {
    if (!SEMVER.test(version)) {
        throw new Error(`"${version}" is not a valid semver version (expected e.g. 0.1.4).`);
    }

    const tag = releaseTag(config, version);
    const branch = await assertCleanTreeOnBranch(ctx);
    await assertTagFree(ctx, config, tag, version, output);

    if (!config.privateRootPackage) await assertNpmVersionFree(ctx.repoRoot, config.packageName, version);
    await assertPluginInstallable(ctx, output);
    const manifestPath = join(ctx.repoRoot, config.packageDir, 'package.json');
    const manifest = await readJson(manifestPath);
    if (manifest === null) throw new Error(`missing or malformed manifest at ${config.packageDir}/package.json`);
    const previous = typeof manifest.version === 'string' ? manifest.version : '0.0.0';
    manifest.version = version;
    await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
    output.write(`${config.packageName}: ${previous} -> ${version}`);

    const staged = [`${config.packageDir}/package.json`];
    // Update in-source version constant (e.g. binaryVersion in config.ts) for compiled binaries.
    if (config.versionSourceFile) {
        const updated = await updateVersionSourceFile(
            ctx,
            config.versionSourceFile,
            previous,
            version,
            output,
            config.versionLiteralIdentifier,
        );
        if (updated) staged.push(config.versionSourceFile);
    }
    // Cascade workspace pin updates for consumers of this package.
    staged.push(...(await updateWorkspacePins(ctx, config.packageName, previous, version, output)));
    await syncMarketplaceAndPlugins(ctx, version, staged, output);
    await syncExtraCarriers(ctx, version, staged, output);
    await verifyLockfile(ctx, output);
    const lockPath = join(ctx.repoRoot, 'bun.lock');
    if (existsSync(lockPath) && Bun.file(lockPath).size > 0) staged.push('bun.lock');
    await git(ctx.repoRoot, ['add', ...staged]);

    const message = `${config.releaseCommitType}(${config.releaseCommitScope}): ${config.releaseCommitSubject(version)}`;
    await git(ctx.repoRoot, ['commit', '-m', message]);
    output.write(`Committed: ${message}`);

    await git(ctx.repoRoot, ['tag', '-a', tag, '-m', config.releaseTagMessage(tag)]);
    output.write(`Tagged: ${tag}`);

    if (!options.push) {
        output.write('\nDone (local). Review, then push to release:');
        output.write(`  git push origin ${branch}`);
        output.write(`  git push origin ${tag}`);
        output.write('Or re-run with --push next time to do this automatically.');
        return;
    }

    output.write(`\nPushing branch ${branch} (tags excluded)...`);
    // --no-follow-tags: push.followTags in user git config would silently bundle all
    // annotated release tags into this branch push; >3 tags in one push makes GitHub
    // drop every tag push event, so the publish workflow never triggers.
    await git(ctx.repoRoot, ['push', '--no-follow-tags', 'origin', branch], PUSH_TIMEOUT_MS);
    output.write(`Pushing release trigger tag ${tag}...`);
    // --no-follow-tags here too: every per-package trace tag points at this same commit,
    // so push.followTags would bundle them into this single-tag push — recreating the
    // >3-tags-in-one-push event drop the branch push was fixed for (0.3.59 shipped 6 tags).
    await git(ctx.repoRoot, ['push', '--no-follow-tags', 'origin', tag], PUSH_TIMEOUT_MS);

    output.write(`\nReleased ${version}. The publish workflow should now be running:`);
    output.write(`  gh run list --workflow=${config.publishWorkflow} --limit ${config.ghRunListLimit}`);
}

async function bumpAll(
    ctx: ReleaseContext,
    version: string,
    options: { push: boolean },
    output: CommandOutput,
): Promise<void> {
    if (!SEMVER.test(version)) {
        throw new Error(`"${version}" is not a valid semver version (expected e.g. 0.1.4).`);
    }
    if (ctx.allPackages.length === 0) {
        throw new Error('no workspace packages are pinned via "workspace:" by another package — nothing to bump.');
    }

    const branch = await assertCleanTreeOnBranch(ctx);
    const configs = ctx.allPackages;
    const aggregateTag = resolveAggregateTag(ctx, version);

    // Pre-flight: check all tags (aggregate + per-package) and npm before touching any file.
    const existingLocal = new Set((await git(ctx.repoRoot, ['tag', '-l'])).split('\n').filter(Boolean));
    const allTags = [aggregateTag, ...configs.map((c) => releaseTag(c, version))];
    for (const tag of allTags) {
        if (existingLocal.has(tag)) throw new Error(`tag already exists locally: ${tag}`);
    }
    await assertPluginInstallable(ctx, output);
    const remoteRefs = await git(ctx.repoRoot, ['ls-remote', '--tags', 'origin']);
    for (const tag of allTags) {
        if (remoteRefs.includes(`refs/tags/${tag}`)) {
            throw new Error(
                `tag already exists on origin: ${tag}. Run "spur builder drop-tags --all ${version} --remote" first.`,
            );
        }
    }
    for (const config of configs) {
        if (!config.privateRootPackage) await assertNpmVersionFree(ctx.repoRoot, config.packageName, version);
    }

    // Bump all manifests in one pass.
    const staged: string[] = [];
    for (const config of configs) {
        const manifestPath = join(ctx.repoRoot, config.packageDir, 'package.json');
        const manifest = await readJson(manifestPath);
        if (manifest === null) {
            throw new Error(`missing or malformed manifest at ${config.packageDir}/package.json`);
        }
        const previous = typeof manifest.version === 'string' ? manifest.version : '0.0.0';
        manifest.version = version;
        await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
        output.write(`${config.packageName}: ${previous} -> ${version}`);
        staged.push(`${config.packageDir}/package.json`);
        if (config.versionSourceFile) {
            const updated = await updateVersionSourceFile(
                ctx,
                config.versionSourceFile,
                previous,
                version,
                output,
                config.versionLiteralIdentifier,
            );
            if (updated) staged.push(config.versionSourceFile);
        }
        staged.push(...(await updateWorkspacePins(ctx, config.packageName, previous, version, output)));
    }

    await syncMarketplaceAndPlugins(ctx, version, staged, output);
    await syncExtraCarriers(ctx, version, staged, output);
    await verifyLockfile(ctx, output);
    const lockPath = join(ctx.repoRoot, 'bun.lock');
    if (existsSync(lockPath) && Bun.file(lockPath).size > 0) staged.push('bun.lock');
    await git(ctx.repoRoot, ['add', ...staged]);

    const shortNames = configs.map((c) => c.packageName.split('/').pop() ?? c.packageName).join(' + ');
    const message = `chore(release): bump ${shortNames} to ${version}`;
    await git(ctx.repoRoot, ['commit', '-m', message]);
    output.write(`Committed: ${message}`);

    // Per-package tags for traceability + aggregate tag to trigger publish.
    for (const config of configs) {
        const tag = releaseTag(config, version);
        if (tag !== aggregateTag) {
            await git(ctx.repoRoot, ['tag', '-a', tag, '-m', config.releaseTagMessage(tag)]);
            output.write(`Tagged (trace): ${tag}`);
        }
    }
    await git(ctx.repoRoot, [
        'tag',
        '-a',
        aggregateTag,
        '-m',
        `${ctx.aggregate?.packageName ?? ctx.rootName} ${version} — ${shortNames}`,
    ]);
    output.write(`Tagged (publish): ${aggregateTag}`);

    if (!options.push) {
        output.write('\nDone (local). Review, then push to release:');
        output.write(`  git push origin ${branch}`);
        output.write(`  git push origin ${aggregateTag}`);
        output.write('Or re-run with --push next time to do this automatically.');
        return;
    }

    output.write(`\nPushing branch ${branch} (tags excluded)...`);
    // Same followTags guard as bumpVersion: the branch push must not smuggle the
    // per-package trace tags past GitHub's >3-tags-per-push event limit.
    await git(ctx.repoRoot, ['push', '--no-follow-tags', 'origin', branch], PUSH_TIMEOUT_MS);
    output.write(`Pushing release trigger tag ${aggregateTag}...`);
    // --no-follow-tags here too: the trace tags all point at this same commit, so
    // push.followTags would bundle them into this push and re-trigger the >3-tags drop.
    await git(ctx.repoRoot, ['push', '--no-follow-tags', 'origin', aggregateTag], PUSH_TIMEOUT_MS);

    output.write(`\nReleased ${version}. The publish workflow should now be running:`);
    output.write('  gh run list --workflow=publish.yml --limit 3');
}

async function dropTagsFor(
    ctx: ReleaseContext,
    config: ReleaseConfig,
    version: string,
    options: { remote: boolean },
    output: CommandOutput,
): Promise<void> {
    if (!SEMVER.test(version)) {
        throw new Error(`"${version}" is not a valid semver version (expected e.g. 0.1.2).`);
    }
    const tag = releaseTag(config, version);

    const localTags = new Set((await git(ctx.repoRoot, ['tag', '-l'])).split('\n').filter(Boolean));
    if (localTags.has(tag)) {
        await git(ctx.repoRoot, ['tag', '-d', tag]);
        output.write(`Deleted local tag ${tag}`);
    } else {
        output.write(`No local tag ${tag}`);
    }

    if (options.remote) {
        const result = await run(ctx.repoRoot, ['git', 'push', 'origin', `:refs/tags/${tag}`]);
        output.write(result.ok ? `Deleted remote tag ${tag}` : `Remote tag ${tag} not present or already removed`);
    }
}

async function dropAll(
    ctx: ReleaseContext,
    version: string,
    options: { remote: boolean },
    output: CommandOutput,
): Promise<void> {
    if (!SEMVER.test(version)) {
        throw new Error(`"${version}" is not a valid semver version (expected e.g. 0.1.2).`);
    }
    for (const config of ctx.allPackages) {
        await dropTagsFor(ctx, config, version, options, output);
    }
    // Also drop the aggregate tag.
    const aggregateTag = resolveAggregateTag(ctx, version);
    const localTags = new Set((await git(ctx.repoRoot, ['tag', '-l'])).split('\n').filter(Boolean));
    if (localTags.has(aggregateTag)) {
        await git(ctx.repoRoot, ['tag', '-d', aggregateTag]);
        output.write(`Deleted local tag ${aggregateTag}`);
    }
    if (options.remote) {
        const result = await run(ctx.repoRoot, ['git', 'push', 'origin', `:refs/tags/${aggregateTag}`]);
        output.write(
            result.ok
                ? `Deleted remote tag ${aggregateTag}`
                : `Remote tag ${aggregateTag} not present or already removed`,
        );
    }
}

function releaseUsage(message?: string): Error {
    const usage = [
        'Usage:',
        '  bump-ver <version> | bump-ver --all <version> [--push]    bump all released packages',
        '  bump-ver <package-id> <version> [--push]                 bump one package, commit, tag',
        '  drop-tags <version> | drop-tags --all <version> [--remote]  drop all release tags',
        '  drop-tags <package-id> <version> [--remote]              drop one package release tag',
    ].join('\n');
    return new Error(message === undefined ? usage : `${message}\n\n${usage}`);
}

/**
 * `spur builder bump-ver` — bump one package or all, commit, tag, optionally push.
 * "All packages" is the default: a bare `bump-ver <version>` (single positional that parses
 * as semver, or explicit `--all`) bumps every released package. The two-arg
 * `bump-ver <pkg> <version>` form scopes to one package.
 */
export async function bumpVer(
    args: string[],
    repoRoot: string = process.cwd(),
    output: CommandOutput = consoleOutput,
    spurConfig?: Pick<SpurConfig, 'builder'> | null,
): Promise<void> {
    const ctx = await releaseContext(repoRoot, resolveBuilderBumpVerConfig(spurConfig));
    const positional = args.filter((arg) => !arg.startsWith('--'));
    if (args.includes('--all') || (positional.length === 1 && SEMVER.test(positional[0] ?? ''))) {
        const allVersion = positional[0];
        if (!allVersion) throw releaseUsage('bump-ver [--all] <version> [--push]');
        await bumpAll(ctx, allVersion, { push: args.includes('--push') }, output);
        return;
    }
    const packageId = positional[0];
    const version = positional[1];
    if (!packageId || !version) throw releaseUsage('bump-ver <version> | bump-ver <package-id> <version> [--push]');
    const config = ctx.packages.get(packageId);
    if (config === undefined) {
        throw releaseUsage(`unknown package "${packageId}". Package IDs: ${[...ctx.packages.keys()].join(', ')}`);
    }
    await bumpVersion(ctx, config, version, { push: args.includes('--push') }, output);
}

/**
 * `spur builder drop-tags` — delete one package's release tag or all of them.
 * Mirrors `bumpVer`: a bare `drop-tags <version>` drops every released tag (plus the
 * aggregate); `drop-tags <pkg> <version>` scopes to one.
 */
export async function dropTags(
    args: string[],
    repoRoot: string = process.cwd(),
    output: CommandOutput = consoleOutput,
    spurConfig?: Pick<SpurConfig, 'builder'> | null,
): Promise<void> {
    const ctx = await releaseContext(repoRoot, resolveBuilderBumpVerConfig(spurConfig));
    const positional = args.filter((arg) => !arg.startsWith('--'));
    if (args.includes('--all') || (positional.length === 1 && SEMVER.test(positional[0] ?? ''))) {
        const allVersion = positional[0];
        if (!allVersion) throw releaseUsage('drop-tags [--all] <version> [--remote]');
        await dropAll(ctx, allVersion, { remote: args.includes('--remote') }, output);
        return;
    }
    const packageId = positional[0];
    const version = positional[1];
    if (!packageId || !version) {
        throw releaseUsage('drop-tags <version> | drop-tags <package-id> <version> [--remote]');
    }
    const config = ctx.packages.get(packageId);
    if (config === undefined) {
        throw releaseUsage(`unknown package "${packageId}". Package IDs: ${[...ctx.packages.keys()].join(', ')}`);
    }
    await dropTagsFor(ctx, config, version, { remote: args.includes('--remote') }, output);
}

// ── Pre-publish guard + publish (script-absorption PR-9) ─────────────────────────

/**
 * Collect marketplace / plugin-manifest versions that differ from `pkgVersion` (task 0500 R6;
 * absorbed from the retired `scripts/commands/check-marketplace-version.ts`). Pure form:
 * `plugins` is each listed plugin's `plugin.json` label + version.
 */
export function findMarketplaceVersionDriftFrom(
    marketplaceText: string,
    plugins: Array<{ label: string; version: string }>,
    pkgVersion: string,
): string[] {
    let marketplace: { plugins?: Array<{ name?: string; version?: string }> };
    try {
        marketplace = JSON.parse(marketplaceText) as typeof marketplace;
    } catch (error) {
        throw new Error(
            `.claude-plugin/marketplace.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    const drift: string[] = [];
    for (const entry of marketplace.plugins ?? []) {
        if (entry.version !== pkgVersion) {
            drift.push(`marketplace plugin "${entry.name}": ${entry.version} (package is ${pkgVersion})`);
        }
    }
    for (const plugin of plugins) {
        if (plugin.version !== pkgVersion) drift.push(`${plugin.label}: ${plugin.version} (package is ${pkgVersion})`);
    }
    return drift;
}

/**
 * `spur builder bump-ver --check [target]` — fail when `.claude-plugin/marketplace.json` or a
 * listed plugin's `plugin.json` drifted from `target`'s package version (default: the aggregate
 * package whose tag triggers publish). Read-only; runs on `prepublishOnly`, so it reads the
 * repo-root sources, never staged copies. Returns the exit code (1 on drift).
 */
export async function checkVersionDrift(
    target: string | undefined,
    repoRoot: string = process.cwd(),
    output: CommandOutput = consoleOutput,
    spurConfig?: Pick<SpurConfig, 'builder'> | null,
): Promise<number> {
    const ctx = await releaseContext(repoRoot, resolveBuilderBumpVerConfig(spurConfig));
    const config = target === undefined ? ctx.aggregate : ctx.packages.get(target);
    if (config === undefined) {
        throw releaseUsage(
            target === undefined
                ? 'bump-ver --check needs a package id (no aggregate package is configured)'
                : `unknown package "${target}". Package IDs: ${[...ctx.packages.keys()].join(', ')}`,
        );
    }
    const manifest = await readJson(join(repoRoot, config.packageDir, 'package.json'));
    const pkgVersion = typeof manifest?.version === 'string' ? manifest.version : '';
    const marketplacePath = join(repoRoot, '.claude-plugin', 'marketplace.json');
    const marketplaceFile = Bun.file(marketplacePath);
    if (!(await marketplaceFile.exists())) {
        output.write('No .claude-plugin/marketplace.json — nothing to check.');
        return 0;
    }
    const marketplaceText = await marketplaceFile.text();
    const plugins: Array<{ label: string; version: string }> = [];
    try {
        const parsed = JSON.parse(marketplaceText) as { plugins?: Array<{ source?: unknown }> };
        for (const entry of parsed.plugins ?? []) {
            if (typeof entry.source !== 'string') continue;
            const label = join(entry.source, 'plugin.json').replace(/^\.\//, '');
            const pluginJson = await readJson(join(repoRoot, entry.source, 'plugin.json'));
            plugins.push({ label, version: typeof pluginJson?.version === 'string' ? pluginJson.version : '' });
        }
    } catch {
        // Malformed JSON is reported by findMarketplaceVersionDriftFrom below.
    }
    const drift = findMarketplaceVersionDriftFrom(marketplaceText, plugins, pkgVersion);
    if (drift.length > 0) {
        output.error(`Marketplace/plugin version drift:\n  ${drift.join('\n  ')}`);
        return 1;
    }
    output.write('Marketplace/plugin versions match package version.');
    return 0;
}

/** Command runner seam for {@link publishPackage} (tests stub the build and `npm publish`). */
export type PublishRunner = (
    cwd: string,
    cmd: string[],
) => Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number | null }>;

const PUBLISH_TIMEOUT_MS = 30 * 60_000;

/** Default {@link PublishRunner}: the process seam, buffered, 30-minute ceiling. */
export const defaultPublishRunner: PublishRunner = async (cwd, cmd) => {
    const executor = new NodeProcessExecutor({ defaultMaxOutput: 16 * 1024 * 1024 });
    const result = await executor.run({
        command: cmd[0] ?? '',
        args: cmd.slice(1),
        cwd,
        forceBuffered: true,
        timeout: PUBLISH_TIMEOUT_MS,
        rejectOnError: false,
    });
    return {
        ok: result.exitCode === 0,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString().trim(),
        exitCode: result.exitCode,
    };
};

/**
 * Rewrite a manifest's `workspace:` and `catalog:` ranges for npm: private workspace packages
 * (bundled at build time) are dropped, public ones pinned `^<version>`, catalog ranges resolved
 * from the root `workspaces.catalog`. Mutates `manifest`; returns the number of rewrites.
 */
export function resolvePublishRanges(
    manifest: Record<string, unknown>,
    workspaces: Map<string, { version?: string; private: boolean }>,
    catalog: Record<string, string>,
): number {
    let changed = 0;
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies'] as const) {
        const deps = manifest[field] as Record<string, string> | undefined;
        if (!deps) continue;
        for (const [name, range] of Object.entries(deps)) {
            if (range.startsWith('workspace:')) {
                const info = workspaces.get(name);
                if (info === undefined) throw new Error(`workspace package not found: ${name}`);
                if (info.private) {
                    delete deps[name];
                } else {
                    if (!info.version) throw new Error(`workspace package has no version: ${name}`);
                    deps[name] = `^${info.version}`;
                }
                changed++;
            } else if (range === 'catalog:') {
                const resolved = catalog[name];
                if (!resolved) throw new Error(`catalog entry not found in root workspaces.catalog: ${name}`);
                deps[name] = resolved;
                changed++;
            }
        }
    }
    return changed;
}

/**
 * `spur builder publish <dir> [--otp <code>]` — CI publish for npm Trusted Publishing (OIDC;
 * absorbed from the retired `scripts/commands/publish.ts`). Resolves workspace/catalog ranges
 * in `<dir>/package.json`, builds (`bun run build:bundle`, so bin files exist before npm ≥ 11
 * validates them), runs `npm publish --access public`, and restores the manifest on every path.
 */
export async function publishPackage(
    target: string | undefined,
    opts: { repoRoot?: string; otp?: string; output?: CommandOutput; runner?: PublishRunner } = {},
): Promise<void> {
    if (!target) throw new Error('usage: spur builder publish <package-dir> [--otp <code>]');
    const repoRoot = opts.repoRoot ?? process.cwd();
    const output = opts.output ?? consoleOutput;
    const runner = opts.runner ?? defaultPublishRunner;
    const dir = (target.startsWith('/') ? target : join(repoRoot, target)).replace(/\/+$/, '');
    const manifestPath = join(dir, 'package.json');
    const manifestFile = Bun.file(manifestPath);
    if (!(await manifestFile.exists())) throw new Error(`no package.json at ${dir}`);
    const original = await manifestFile.text();
    const manifest = JSON.parse(original) as Record<string, unknown>;

    const workspaces = new Map<string, { version?: string; private: boolean }>();
    for (const wsDir of workspaceDirs(repoRoot)) {
        const pkg = await readJson(join(repoRoot, wsDir, 'package.json'));
        if (pkg !== null && typeof pkg.name === 'string') {
            workspaces.set(pkg.name, {
                ...(typeof pkg.version === 'string' ? { version: pkg.version } : {}),
                private: pkg.private === true,
            });
        }
    }
    const root = await readJson(join(repoRoot, 'package.json'));
    const catalog = ((root?.workspaces as { catalog?: Record<string, string> } | undefined)?.catalog ?? {}) as Record<
        string,
        string
    >;

    const changed = resolvePublishRanges(manifest, workspaces, catalog);
    if (changed > 0) {
        await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
        output.write(`Resolved ${changed} workspace/catalog range(s)`);
    }
    // The resolved manifest must never outlive this call — restore on every exit path.
    try {
        const build = await runner(dir, ['bun', 'run', 'build:bundle']);
        if (!build.ok) {
            if (build.stderr) output.error(build.stderr);
            throw new Error(`build:bundle failed (exit ${build.exitCode})`);
        }
        const publishArgs = ['npm', 'publish', '--access', 'public'];
        if (opts.otp) publishArgs.push('--otp', opts.otp);
        const result = await runner(dir, publishArgs);
        const text = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
        if (text) output.write(text);
        if (!result.ok) throw new Error(`npm publish failed (exit ${result.exitCode})`);
    } finally {
        if (changed > 0) await Bun.write(manifestPath, original);
    }
}
