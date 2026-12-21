/**
 * Standalone (non-task) quality-gate operation for the fixall workflow (D68 task 1643).
 *
 * `qualityGateMain` is WBS-bound: its artifacts and receipts name a task, and its exit taxonomy
 * maps any non-0/1 exit to BLOCKED. A standalone validation command has no task identity and a
 * completed non-zero exit (e.g. 2) is a real diagnostic failure. This seam reuses the bounded
 * process executor, the host-wide gate lock, the finding/coverage extractors and the alternate-tree
 * capture, and adds only the non-task run-context: run-scoped artifacts, a raw exit file, and the
 * completed-failure classification. Nothing here mutates the shared `command.gate` semantics.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ProcessExecutor, ProcessOutcome, ProcessResult } from '@gobing-ai/ts-runtime';
import { createGitAlternateTree } from '../workflow/proof-input-fingerprint';
import {
    acquireGateLock,
    extractFindings,
    type GateLock,
    GateLockTimeoutError,
    parseCoverageThreshold,
    scanCoverageShortfalls,
} from './quality-gate';

/** Observed validation status for one standalone gate attempt. */
export type StandaloneGateStatus = 'PASS' | 'FAIL' | 'BLOCKED';
/** Workflow route derived from the observed status and progress. */
export type StandaloneGateRoute = 'pass' | 'fail' | 'blocked' | 'no-progress';

/** Parsed source anchors and below-threshold coverage from the validation log. */
export interface StandaloneGateFindings {
    anchors: string[];
    coverageShortfalls: string[];
}

/** Persisted result of one bounded standalone validation attempt. */
export interface StandaloneGateOutcome {
    status: StandaloneGateStatus;
    route: StandaloneGateRoute;
    exitCode: number | null;
    timedOut: boolean;
    noProgress: boolean;
    ran: boolean;
    blockedReason: string | null;
    digest: string;
    findings: StandaloneGateFindings;
    logTail: string;
    durationMs: number;
}

/** Trusted command, scope, limits and artifact destinations for the gate. */
export interface StandaloneGateRunOptions {
    cwd: string;
    /** Trusted validation command (config-supplied, never model text). Executed via `/bin/sh -c`. */
    command: string;
    /** Raw `--scope` value; normalized and containment-checked here. */
    scope: string;
    runId: string;
    attempt: number;
    timeoutMs: number;
    processExecutor: ProcessExecutor;
    statusFile: string;
    logFile: string;
    findingsFile: string;
    exitFile: string;
    routeFile: string;
    /** Fixed-name route token consumed by the graph guards (last executed attempt). */
    latestRouteFile?: string;
    progressFile: string;
    /** Snapshot of paths already dirty before the run (preserved, never treated as drift). */
    preexistingFile?: string;
    /** Prior attempt artifacts that must exist non-empty before a recheck may run. */
    requireFiles?: readonly string[];
    env?: Record<string, string>;
    logLine?: (line: string) => void;
}

/** Carry the host gate lock if it was acquired; `release` is a no-op otherwise. */
function safeRelease(lock: GateLock | undefined): void {
    try {
        lock?.release();
    } catch {
        // Release is best-effort; a stale claim is reclaimed by the next holder.
    }
}

/**
 * Classification for a standalone gate run: an actual completed process (outcome `exit`) with
 * exit 0 is PASS and with any non-zero exit is FAIL — the raw exit survives in the exit file. A
 * timeout, signal, cancellation or launch error never decides; it is BLOCKED.
 */
export function classifyStandaloneGate(
    exitCode: number | null,
    outcome: ProcessOutcome | undefined,
): { status: StandaloneGateStatus; timedOut: boolean; blockedReason: string | null } {
    if (outcome === 'timeout') return { status: 'BLOCKED', timedOut: true, blockedReason: 'timeout' };
    const completed = outcome === undefined ? exitCode !== null : outcome === 'exit';
    if (completed && exitCode === 0) return { status: 'PASS', timedOut: false, blockedReason: null };
    if (completed && exitCode !== null && exitCode >= 0) {
        return { status: 'FAIL', timedOut: false, blockedReason: null };
    }
    return { status: 'BLOCKED', timedOut: false, blockedReason: `launch-failure:${outcome ?? 'no-exit'}` };
}

/**
 * Normalize `--scope` to a repo-root relative path and reject escapes: absolute paths, `..`
 * traversal, missing paths and symlinks resolving outside the workdir. `.` means the whole tree.
 */
export function normalizeStandaloneScope(
    cwd: string,
    raw: string | undefined,
): { ok: true; scope: string } | { ok: false; reason: string } {
    const input = (raw ?? '').trim() === '' ? '.' : (raw ?? '').trim();
    if (isAbsolute(input) || input.startsWith('~') || /^[A-Za-z]:[\\/]/.test(input)) {
        return { ok: false, reason: `scope-escape:absolute ${input}` };
    }
    if (input.split(/[\\/]/).includes('..')) return { ok: false, reason: `scope-escape:${input}` };
    let root: string;
    try {
        root = realpathSync(cwd);
    } catch {
        return { ok: false, reason: 'scope-unresolvable:workdir' };
    }
    let realTarget: string;
    try {
        realTarget = realpathSync(resolve(root, input));
    } catch {
        return { ok: false, reason: `scope-missing:${input}` };
    }
    const rel = relative(root, realTarget);
    if (rel === '') return { ok: true, scope: '.' };
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        return { ok: false, reason: `scope-escape:${input}` };
    }
    return { ok: true, scope: rel.split(sep).join('/') };
}

/** True when `path` (repo-root relative, POSIX) sits inside the normalized scope. */
export function pathInStandaloneScope(path: string, scope: string): boolean {
    if (scope === '.' || scope === '') return true;
    return path === scope || path.startsWith(`${scope}/`);
}

/** Parse `git status --porcelain --untracked-files=all` output into repo-root relative paths. */
export function parsePorcelainPaths(output: string): string[] {
    const paths: string[] = [];
    for (const line of output.split('\n')) {
        if (line.trim() === '') continue;
        let path = line.slice(3).trim();
        const arrow = path.lastIndexOf(' -> ');
        if (arrow >= 0) path = path.slice(arrow + 4).trim();
        if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
        if (path !== '') paths.push(path);
    }
    return paths;
}

function readLines(path: string): string[] {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
}

interface ProgressState {
    tree: string;
    digest: string;
    status: StandaloneGateStatus;
    attempt: number;
    findings: StandaloneGateFindings;
}

function readProgress(path: string): ProgressState | null {
    if (!existsSync(path)) return null;
    try {
        const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<ProgressState>;
        if (typeof raw.digest !== 'string' || typeof raw.tree !== 'string' || raw.status === undefined) return null;
        return {
            tree: raw.tree,
            digest: raw.digest,
            status: raw.status,
            attempt: typeof raw.attempt === 'number' ? raw.attempt : 0,
            findings: {
                anchors: Array.isArray(raw.findings?.anchors) ? raw.findings.anchors : [],
                coverageShortfalls: Array.isArray(raw.findings?.coverageShortfalls)
                    ? raw.findings.coverageShortfalls
                    : [],
            },
        };
    } catch {
        return null;
    }
}

function tailOf(text: string, lines = 40): string {
    const all = text.split('\n');
    return all.slice(Math.max(0, all.length - lines)).join('\n');
}

function scanFindings(cwd: string, logText: string): StandaloneGateFindings {
    const anchors = extractFindings(logText)
        .trim()
        .split(/\s+/)
        .filter((anchor) => anchor !== '');
    let coverageShortfalls: string[] = [];
    const bunfigPath = join(cwd, 'bunfig.toml');
    if (existsSync(bunfigPath)) {
        const threshold = parseCoverageThreshold(readFileSync(bunfigPath, 'utf8'));
        if (threshold !== null) coverageShortfalls = scanCoverageShortfalls(logText, threshold);
    }
    return { anchors, coverageShortfalls };
}

/**
 * Execute one standalone gate attempt: proof digest, scope drift check, no-progress skip, locked
 * bounded execution, complete log, findings, raw exit and status artifacts.
 */
export async function runStandaloneGate(options: StandaloneGateRunOptions): Promise<StandaloneGateOutcome> {
    const abs = (path: string): string => (isAbsolute(path) ? path : join(options.cwd, path));
    const write = (path: string, content: string): void => {
        const target = abs(path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    };
    const writeFiles = (input: {
        status: StandaloneGateStatus;
        route: StandaloneGateRoute;
        exitCode: number | null;
        timedOut: boolean;
        ran: boolean;
        blockedReason: string | null;
        log: string;
        findings: StandaloneGateFindings;
        durationMs: number;
    }): void => {
        write(options.logFile, input.log);
        write(options.statusFile, `${input.status}\n`);
        write(options.routeFile, `${input.route}\n`);
        if (options.latestRouteFile !== undefined) write(options.latestRouteFile, `${input.route}\n`);
        write(options.findingsFile, `${JSON.stringify(input.findings, null, 2)}\n`);
        write(
            options.exitFile,
            `${JSON.stringify(
                {
                    exitCode: input.exitCode,
                    timedOut: input.timedOut,
                    ran: input.ran,
                    status: input.status,
                    route: input.route,
                    blockedReason: input.blockedReason,
                    durationMs: input.durationMs,
                    attempt: options.attempt,
                },
                null,
                2,
            )}\n`,
        );
    };

    const startedAt = Date.now();
    const blocked = (reason: string, findings: StandaloneGateFindings = { anchors: [], coverageShortfalls: [] }) => {
        const log = `fixall gate blocked: ${reason}\n`;
        writeFiles({
            status: 'BLOCKED',
            route: 'blocked',
            exitCode: null,
            timedOut: false,
            ran: false,
            blockedReason: reason,
            log,
            findings,
            durationMs: Date.now() - startedAt,
        });
        return {
            status: 'BLOCKED' as const,
            route: 'blocked' as const,
            exitCode: null,
            timedOut: false,
            noProgress: false,
            ran: false,
            blockedReason: reason,
            digest: '',
            findings,
            logTail: log,
            durationMs: Date.now() - startedAt,
        };
    };

    const command = options.command.trim();
    if (command === '') return blocked('missing-validation-command');

    const scopeResult = normalizeStandaloneScope(options.cwd, options.scope);
    if (!scopeResult.ok) return blocked(scopeResult.reason);
    const scope = scopeResult.scope;

    const missingProof = (options.requireFiles ?? []).filter((file) => {
        const target = abs(file);
        if (!existsSync(target)) return true;
        // A silent command legitimately leaves an empty log; a required JSON proof must carry data.
        if (file.endsWith('.status')) return readFileSync(target, 'utf8').trim() !== 'FAIL';
        if (!file.endsWith('.json')) return false;
        try {
            const proof = JSON.parse(readFileSync(target, 'utf8'));
            return (
                proof?.attempt !== options.attempt - 1 ||
                !Array.isArray(proof.changedPaths) ||
                !Array.isArray(proof.probes) ||
                !Array.isArray(proof.residuals)
            );
        } catch {
            return true;
        }
    });
    if (missingProof.length > 0) return blocked(`missing-proof:${missingProof.join(',')}`);

    let tree: string;
    try {
        tree = await createGitAlternateTree(options.cwd, [], options.processExecutor);
    } catch {
        return blocked('proof-unavailable:git-tree');
    }
    const fingerprint = (inputTree: string) =>
        createHash('sha256').update(`${inputTree}|${command}|${scope}`, 'utf8').digest('hex');
    const digest = fingerprint(tree);
    const scopeChanges = async (before: string, after: string): Promise<string[]> => {
        const diff = await options.processExecutor.run({
            command: 'git',
            args: ['diff-tree', '-r', '--no-commit-id', '--name-only', '-z', '--no-renames', before, after],
            cwd: options.cwd,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (diff.exitCode !== 0) throw new Error('git diff-tree failed');
        return diff.stdout.split('\0').filter((path) => path !== '' && !pathInStandaloneScope(path, scope));
    };

    const progress = readProgress(abs(options.progressFile));
    if (options.attempt > 1) {
        if (
            progress === null ||
            progress.attempt !== options.attempt - 1 ||
            progress.status !== 'FAIL' ||
            progress.digest !== fingerprint(progress.tree)
        )
            return blocked('missing-proof:prior-progress');
        try {
            const offending = await scopeChanges(progress.tree, tree);
            if (offending.length > 0) return blocked(`scope-escape:${offending.join(',')}`);
        } catch {
            return blocked('proof-unavailable:scope-diff');
        }
    }
    if (progress !== null && progress.digest === digest && progress.status === 'FAIL') {
        const log = `fixall gate: no-progress — inputs unchanged since attempt ${progress.attempt}; validation command not re-run\n`;
        const durationMs = Date.now() - startedAt;
        writeFiles({
            status: 'FAIL',
            route: 'no-progress',
            exitCode: null,
            timedOut: false,
            ran: false,
            blockedReason: null,
            log,
            findings: progress.findings,
            durationMs,
        });
        return {
            status: 'FAIL',
            route: 'no-progress',
            exitCode: null,
            timedOut: false,
            noProgress: true,
            ran: false,
            blockedReason: null,
            digest,
            findings: progress.findings,
            logTail: log,
            durationMs,
        };
    }

    // Scope drift: any path changed since the pre-existing snapshot that lies outside the scope is
    // an unauthorized edit; unrelated pre-existing edits are preserved (never reverted) and ignored.
    let changed: string[];
    try {
        const status = await options.processExecutor.run({
            command: 'git',
            args: ['status', '--porcelain', '--untracked-files=all'],
            cwd: options.cwd,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (status.exitCode !== 0) return blocked('proof-unavailable:git-status');
        changed = parsePorcelainPaths(status.stdout);
    } catch {
        return blocked('proof-unavailable:git-status');
    }
    const preexisting = new Set(
        options.preexistingFile === undefined
            ? []
            : parsePorcelainPaths(
                  readLines(abs(options.preexistingFile))
                      .map((path) => `?? ${path}`)
                      .join('\n'),
              ),
    );
    const offending = changed.filter((path) => !preexisting.has(path) && !pathInStandaloneScope(path, scope));
    if (offending.length > 0) return blocked(`scope-escape:${offending.join(',')}`);

    let lock: GateLock | undefined;
    try {
        lock = acquireGateLock(
            { wbs: 'fixall', runId: options.runId, qualityGateCmd: command },
            options.logLine ?? (() => {}),
        );
    } catch (error) {
        if (error instanceof GateLockTimeoutError) return blocked('lock-timeout');
        throw error;
    }

    let result: ProcessResult;
    try {
        result = await options.processExecutor.run({
            command: '/bin/sh',
            args: ['-c', command],
            cwd: options.cwd,
            ...(options.env !== undefined ? { env: options.env } : {}),
            forceBuffered: true,
            rejectOnError: false,
            timeout: options.timeoutMs,
        });
    } finally {
        safeRelease(lock);
    }

    let classified = classifyStandaloneGate(result.exitCode, result.outcome);
    if (classified.status !== 'BLOCKED') {
        let reason: string | null = null;
        try {
            const after = await createGitAlternateTree(options.cwd, [], options.processExecutor);
            if (after !== tree) {
                const offending = await scopeChanges(tree, after);
                if (offending.length > 0) reason = `scope-escape:${offending.join(',')}`;
                else if (classified.status === 'PASS') reason = 'gate-input-changed';
            }
        } catch {
            reason = 'proof-unavailable:post-gate-tree';
        }
        if (reason !== null) classified = { status: 'BLOCKED', timedOut: false, blockedReason: reason };
    }
    const logText = `${result.stdout}${result.stderr}`;
    const findings = scanFindings(options.cwd, logText);
    const durationMs = Date.now() - startedAt;
    const route: StandaloneGateRoute =
        classified.status === 'PASS' ? 'pass' : classified.status === 'FAIL' ? 'fail' : 'blocked';
    writeFiles({
        status: classified.status,
        route,
        exitCode: result.exitCode,
        timedOut: classified.timedOut,
        ran: true,
        blockedReason: classified.blockedReason,
        log: logText,
        findings,
        durationMs,
    });
    const nextProgress: ProgressState = {
        tree,
        digest,
        status: classified.status,
        attempt: options.attempt,
        findings,
    };
    write(options.progressFile, `${JSON.stringify(nextProgress, null, 2)}\n`);
    return {
        status: classified.status,
        route,
        exitCode: result.exitCode,
        timedOut: classified.timedOut,
        noProgress: false,
        ran: true,
        blockedReason: classified.blockedReason,
        digest,
        findings,
        logTail: tailOf(logText),
        durationMs,
    };
}
