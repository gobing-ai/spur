#!/usr/bin/env bun

/**
 * Workflow-owned standalone-review manifest capture/finalization.
 *
 * This is intentionally a plugin script rather than a public `spur` verb: the workflow already
 * owns the lifecycle, while this adapter owns only safe path validation, working-file digests and
 * atomic manifest writes. It uses argv arrays for Git so target paths never become shell code.
 */

import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

type JsonObject = Record<string, unknown>;

const usage = 'usage: standalone-review-manifest.ts <prepare|finalize> --run-id <id> [options]';

function argsMap(argv: string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        if (!key?.startsWith('--')) continue;
        const value = argv[i + 1];
        // `--selector` intentionally accepts selector syntax such as `--scope path`; do not
        // mistake that value for another option. Required options validate their own values.
        if (value === undefined) throw new Error(`missing value for ${key}`);
        out.set(key, value);
        i++;
    }
    return out;
}

function required(options: Map<string, string>, key: string): string {
    const value = options.get(key);
    if (value === undefined || value.trim() === '') throw new Error(`${key} is required`);
    return value;
}

function safeRunId(raw: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(raw)) throw new Error(`unsafe run id: ${raw}`);
    return raw;
}

function runGit(args: string[], input?: string): string {
    const result = spawnSync('git', args, {
        cwd: process.cwd(),
        input,
        encoding: 'utf8',
        timeout: 30_000,
    });
    if (result.error || result.status !== 0) {
        throw new Error(`git ${args[0] ?? 'command'} failed${result.stderr ? `: ${result.stderr.trim()}` : ''}`);
    }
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

function validateTargetPath(raw: string): string {
    const normalized = raw.replaceAll('\\', '/');
    if (normalized.includes('\0') || normalized.includes('\n') || normalized.includes('\r')) {
        throw new Error(`target path contains a line delimiter: ${raw}`);
    }
    const root = resolve(process.cwd());
    const absolute = resolve(root, normalized);
    const rel = relative(root, absolute).split(sep).join('/');
    if (rel === '' || rel === '..' || rel.startsWith('../') || rel.startsWith('/') || rel !== normalized) {
        throw new Error(`target path is not a root-relative path: ${raw}`);
    }
    let stat: ReturnType<typeof lstatSync>;
    try {
        stat = lstatSync(absolute);
    } catch {
        throw new Error(`target path is missing or not a regular file: ${raw}`);
    }
    if (!stat.isFile()) throw new Error(`target path is missing or not a regular file: ${raw}`);
    if (stat.isSymbolicLink()) throw new Error(`target path must not be a symlink: ${raw}`);
    let realRoot: string;
    let realTarget: string;
    try {
        realRoot = realpathSync(root);
        realTarget = realpathSync(absolute);
    } catch {
        throw new Error(`target path cannot be resolved safely: ${raw}`);
    }
    const realRel = relative(realRoot, realTarget).split(sep).join('/');
    if (realRel === '' || realRel === '..' || realRel.startsWith('../') || realRel.startsWith('/')) {
        throw new Error(`target path resolves outside the workspace: ${raw}`);
    }
    const tracked = runGit(['ls-files', '--error-unmatch', '--', rel]);
    if (tracked !== rel) throw new Error(`target path is not tracked: ${raw}`);
    return rel;
}

function targetDigest(paths: string[]): string {
    const normalized = [...new Set(paths)].sort((a, b) => a.localeCompare(b));
    const records = normalized.map((path) => {
        const safePath = validateTargetPath(path);
        const stat = lstatSync(resolve(process.cwd(), safePath));
        const mode = (stat.mode & 0o111) !== 0 ? 'executable' : 'regular';
        const hash = runGit(['hash-object', '--', safePath]);
        return `${safePath}\t${mode}\t${hash}`;
    });
    if (records.length === 0) throw new Error('target digest is empty');
    return `git:${runGit(['hash-object', '--stdin'], `${records.join('\n')}\n`)}`;
}

function runPaths(runId: string): { dir: string; manifest: string; status: string; result: string; paths: string } {
    safeRunId(runId);
    const dir = join(process.cwd(), '.spur', 'run');
    return {
        dir,
        manifest: join(dir, 'reviews', `${runId}.json`),
        status: join(dir, `${runId}-standalone-review.status`),
        result: join(dir, `${runId}-standalone-review-result.json`),
        paths: join(dir, `${runId}-standalone-review-targets.list`),
    };
}

function writeJson(path: string, value: JsonObject): void {
    const temp = `${path}.tmp`;
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(temp, path);
}

function writeStatus(path: string, status: string): void {
    writeFileSync(path, `${status}\n`);
}

function failManifest(paths: ReturnType<typeof runPaths>, manifest: JsonObject, reason: string): void {
    const finishedAt = new Date().toISOString();
    writeJson(paths.manifest, { ...manifest, status: 'incomplete', reason, finishedAt });
    writeStatus(paths.status, 'incomplete');
}

function prepare(options: Map<string, string>): void {
    const runId = safeRunId(required(options, '--run-id'));
    const paths = runPaths(runId);
    mkdirSync(join(paths.dir, 'reviews'), { recursive: true });
    const selector = options.get('--selector') ?? '';
    const focus = options.get('--focus') ?? 'all';
    const manifest: JsonObject = {
        schemaVersion: 'review-manifest/v1',
        reviewId: runId,
        runId,
        sourceRevision: (() => {
            try {
                return runGit(['rev-parse', 'HEAD']);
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
    writeJson(paths.manifest, manifest);
    writeFileSync(join(paths.dir, `${runId}-standalone-review-manifest.path`), `${paths.manifest}\n`);
    writeFileSync(join(paths.dir, `${runId}-standalone-review-result.path`), `${paths.result}\n`);

    try {
        const targets = parseStringArray(required(options, '--targets-json'), 'targetsJson');
        const targetPaths = parseStringArray(required(options, '--target-paths-json'), 'targetPathsJson');
        const normalizedPaths = [...new Set(targetPaths.map(validateTargetPath))].sort((a, b) => a.localeCompare(b));
        const digest = targetDigest(normalizedPaths);
        writeJson(paths.manifest, { ...manifest, targets, targetPaths: normalizedPaths, targetDigest: digest });
        Bun.write(paths.paths, `${normalizedPaths.join('\n')}\n`);
        writeStatus(paths.status, 'prepared');
    } catch (error) {
        failManifest(paths, manifest, String(error instanceof Error ? error.message : error));
    }
}

async function main(): Promise<void> {
    const operation = process.argv[2];
    const options = argsMap(process.argv.slice(3));
    if (operation === 'prepare') prepare(options);
    else if (operation === 'finalize') await finalizeAsync(options);
    else throw new Error(usage);
}

async function finalizeAsync(options: Map<string, string>): Promise<void> {
    const runId = safeRunId(required(options, '--run-id'));
    const paths = runPaths(runId);
    const raw = Bun.file(paths.manifest);
    if (!(await raw.exists())) throw new Error(`review manifest is missing: ${paths.manifest}`);
    const manifest = JSON.parse(await raw.text()) as JsonObject;
    const resultPath = options.get('--result-path') ?? paths.result;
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
            const frozen = (await Bun.file(paths.paths).text()).split(/\r?\n/).filter(Boolean);
            const declared = [...new Set(manifestPaths as string[])].sort((a, b) => a.localeCompare(b));
            const actual = [...new Set(frozen)].sort((a, b) => a.localeCompare(b));
            const currentDigest = targetDigest(actual);
            const currentRevision = runGit(['rev-parse', 'HEAD']);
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
        result = JSON.parse(await Bun.file(resultPath).text()) as JsonObject;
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
    writeJson(paths.manifest, {
        ...manifest,
        status,
        reason,
        finishedAt: new Date().toISOString(),
        findings: Array.isArray(result.findings) ? result.findings : [],
        evidenceRefs: Array.isArray(result.evidenceRefs) ? result.evidenceRefs : [],
        checks: Array.isArray(result.checks) ? result.checks : [],
    });
    writeStatus(paths.status, status);
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
