import { createHash } from 'node:crypto';
import { join, relative, resolve, sep } from 'node:path';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import {
    atomicWriteJson,
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import { resolveRunArtifactPath } from './run-path';

type JsonObject = Record<string, unknown>;

function required(value: string | undefined, key: string): string {
    if (value === undefined || value.trim() === '') throw new Error(`${key} is required`);
    return value;
}

function safeRunId(raw: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(raw)) throw new Error(`unsafe run id: ${raw}`);
    return raw;
}

async function runGit(executor: ProcessExecutor, workdir: string, args: string[]): Promise<string> {
    const result = await executor.run({ command: 'git', args, cwd: workdir, timeout: 30_000 });
    if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
    return result.stdout.trim();
}

function parseStringArray(raw: string, name: string, nonEmpty = true): string[] {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch (error) {
        throw new Error(`${name} is not valid JSON: ${String(error)}`);
    }
    if (
        !Array.isArray(value) ||
        (nonEmpty && value.length === 0) ||
        value.some((item) => typeof item !== 'string' || item === '')
    ) {
        throw new Error(`${name} must be a ${nonEmpty ? 'non-empty ' : ''}JSON array of strings`);
    }
    return [...new Set(value as string[])];
}

async function validateTargetPath(
    fs: FileSystem,
    executor: ProcessExecutor,
    workdir: string,
    raw: string,
): Promise<string> {
    const normalized = raw.replaceAll('\\', '/');
    if (normalized.includes('\0') || normalized.includes('\n') || normalized.includes('\r')) {
        throw new Error(`target path contains a line delimiter: ${raw}`);
    }
    const root = resolve(workdir);
    const absolute = resolve(root, normalized);
    const rel = relative(root, absolute).split(sep).join('/');
    if (rel === '' || rel === '..' || rel.startsWith('../') || rel.startsWith('/') || rel !== normalized) {
        throw new Error(`target path is not a root-relative path: ${raw}`);
    }
    const stat = await fs.stat(absolute);
    if (!stat?.isFile()) throw new Error(`target path is missing or not a regular file: ${raw}`);
    if (!fs.realPath) throw new Error('physical file validation unavailable');
    const realRel = relative(fs.realPath(root), fs.realPath(absolute)).split(sep).join('/');
    if (realRel === '' || realRel === '..' || realRel.startsWith('../') || realRel.startsWith('/')) {
        throw new Error(`target path resolves outside the workspace: ${raw}`);
    }
    if (realRel !== rel) throw new Error(`target path must not be a symlink: ${raw}`);
    const tracked = await runGit(executor, workdir, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', rel]);
    if (tracked !== rel) throw new Error(`target path is not tracked: ${raw}`);
    return rel;
}

async function targetDigest(
    fs: FileSystem,
    executor: ProcessExecutor,
    workdir: string,
    paths: string[],
): Promise<string> {
    const normalized = [...new Set(paths)].sort();
    const records = [];
    for (const path of normalized) {
        const safePath = await validateTargetPath(fs, executor, workdir, path);
        const index = await runGit(executor, workdir, ['--literal-pathspecs', 'ls-files', '--stage', '--', safePath]);
        const change = await runGit(executor, workdir, [
            '--literal-pathspecs',
            '-c',
            'core.filemode=true',
            'diff',
            '--raw',
            '--no-abbrev',
            '--',
            safePath,
        ]);
        const hash = await runGit(executor, workdir, ['hash-object', '--no-filters', '--', safePath]);
        records.push([safePath, index, change, hash]);
    }
    if (!records.length) throw new Error('target digest is empty');
    return `sha256:${createHash('sha256').update(JSON.stringify(records)).digest('hex')}`;
}

function runPaths(
    workdir: string,
    runId: string,
): { dir: string; manifest: string; status: string; result: string; paths: string } {
    safeRunId(runId);
    const dir = join(workdir, '.spur', 'run');
    return {
        dir,
        manifest: join(dir, 'reviews', `${runId}.json`),
        status: join(dir, `${runId}-standalone-review.status`),
        result: join(dir, `${runId}-standalone-review-result.json`),
        paths: join(dir, `${runId}-standalone-review-targets.list`),
    };
}

async function writeStatus(fs: FileSystem, path: string, status: string): Promise<void> {
    await fs.writeFile(path, `${status}\n`);
}

async function prepare(
    fs: FileSystem,
    executor: ProcessExecutor,
    workdir: string,
    runId: string,
    vars: Record<string, string>,
): Promise<void> {
    const paths = runPaths(workdir, runId);
    await fs.ensureDir(join(paths.dir, 'reviews'));
    const selector = vars.selector ?? '';
    const focus = vars.focus ?? 'all';
    const manifest: JsonObject = {
        schemaVersion: 'review-manifest/v1',
        reviewId: runId,
        runId,
        sourceRevision: await (async () => {
            try {
                return await runGit(executor, workdir, ['rev-parse', 'HEAD']);
            } catch {
                return 'unavailable';
            }
        })(),
        selector,
        targets: [],
        focus,
        targetDigest: '',
        startedAt: new Date().toISOString(),
        status: 'running',
    };
    await atomicWriteJson(paths.manifest, manifest, fs);
    await fs.writeFile(join(paths.dir, `${runId}-standalone-review-manifest.path`), `${paths.manifest}\n`);
    await fs.writeFile(join(paths.dir, `${runId}-standalone-review-result.path`), `${paths.result}\n`);

    try {
        const targets = parseStringArray(required(vars.targetsJson, 'targetsJson'), 'targetsJson');
        const targetPaths = parseStringArray(required(vars.targetPathsJson, 'targetPathsJson'), 'targetPathsJson');
        const normalizedPaths = [...new Set(targetPaths)].sort();
        const digest = await targetDigest(fs, executor, workdir, normalizedPaths);
        await atomicWriteJson(
            paths.manifest,
            { ...manifest, targets, targetPaths: normalizedPaths, targetDigest: digest },
            fs,
        );
        await fs.writeFile(paths.paths, `${normalizedPaths.join('\n')}\n`);
        await writeStatus(fs, paths.status, 'prepared');
    } catch (error) {
        await atomicWriteJson(
            paths.manifest,
            {
                ...manifest,
                status: 'incomplete',
                reason: String(error instanceof Error ? error.message : error),
                finishedAt: new Date().toISOString(),
            },
            fs,
        );
        await writeStatus(fs, paths.status, 'incomplete');
    }
}

async function finalize(fs: FileSystem, executor: ProcessExecutor, workdir: string, runId: string): Promise<void> {
    const paths = runPaths(workdir, runId);
    const manifest = JSON.parse(await fs.readFile(paths.manifest)) as JsonObject;
    const resultPath = paths.result;
    let status = 'complete';
    let reason = '';
    const manifestPaths = manifest.targetPaths;
    if (
        manifest.schemaVersion !== 'review-manifest/v1' ||
        manifest.reviewId !== runId ||
        manifest.runId !== runId ||
        typeof manifest.targetDigest !== 'string' ||
        !Array.isArray(manifestPaths) ||
        manifestPaths.some((path) => typeof path !== 'string' || path === '')
    ) {
        status = 'incomplete';
        reason = 'missing or malformed review manifest identity';
    } else {
        try {
            const frozen = (await fs.readFile(paths.paths)).split(/\r?\n/).filter(Boolean);
            const declared = [...new Set(manifestPaths as string[])].sort((a, b) => a.localeCompare(b));
            const actual = [...new Set(frozen)].sort((a, b) => a.localeCompare(b));
            const currentDigest = await targetDigest(fs, executor, workdir, actual);
            const currentRevision = await runGit(executor, workdir, ['rev-parse', 'HEAD']);
            if (
                JSON.stringify(declared) !== JSON.stringify(actual) ||
                manifest.sourceRevision !== currentRevision ||
                manifest.targetDigest !== currentDigest
            ) {
                status = 'stale';
                reason = 'source revision or target digest changed during review';
            }
        } catch (error) {
            status = 'stale';
            reason = String(error instanceof Error ? error.message : error);
        }
    }
    let result: JsonObject = {};
    try {
        const parsed: unknown = JSON.parse(await fs.readFile(resultPath));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('review result must be an object');
        }
        result = parsed as JsonObject;
    } catch {
        if (status === 'complete') {
            status = 'incomplete';
            reason = 'missing or malformed standalone review result';
        }
    }
    const validResult =
        result.schemaVersion === 'standalone-review-result/v1' &&
        result.runId === runId &&
        result.targetDigest === manifest.targetDigest &&
        result.status === 'complete' &&
        Array.isArray(result.findings) &&
        Array.isArray(result.evidenceRefs) &&
        Array.isArray(result.checks);
    if (!validResult) {
        if (status === 'complete') {
            status = 'incomplete';
            reason = 'missing or malformed standalone review result';
        }
    }
    await atomicWriteJson(
        paths.manifest,
        {
            ...manifest,
            status,
            reason,
            finishedAt: new Date().toISOString(),
            findings: Array.isArray(result.findings) ? result.findings : [],
            evidenceRefs: Array.isArray(result.evidenceRefs) ? result.evidenceRefs : [],
            checks: Array.isArray(result.checks) ? result.checks : [],
        },
        fs,
    );
    await writeStatus(fs, paths.status, status);
}

/** Capture and validate review evidence using the workflow runtime ports. */
export class StandaloneReviewActionRunner implements ActionRunner {
    readonly kind = 'standalone-review';

    constructor(
        private readonly fs: FileSystem = createNodeFileSystem(),
        private readonly executor: ProcessExecutor = new NodeProcessExecutor(),
    ) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const workdir = context.workdir ?? process.cwd();
        try {
            const paths = runPaths(workdir, context.runId);
            for (const path of [
                paths.manifest,
                paths.status,
                paths.result,
                paths.paths,
                join(paths.dir, `${context.runId}-standalone-review-manifest.path`),
                join(paths.dir, `${context.runId}-standalone-review-result.path`),
            ]) {
                await resolveRunArtifactPath(this.fs, workdir, path);
            }
            if (options.operation === 'prepare') {
                await prepare(
                    this.fs,
                    this.executor,
                    workdir,
                    context.runId,
                    (context.vars ?? {}) as Record<string, string>,
                );
            } else if (options.operation === 'finalize') {
                await finalize(this.fs, this.executor, workdir, context.runId);
            } else {
                return { ok: false, error: 'Unknown standalone-review operation' };
            }
            return { ok: true };
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    }
}
