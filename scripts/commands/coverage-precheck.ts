#!/usr/bin/env bun
/**
 * Scoped coverage pre-pass before the full repo-wide `test` link (task 1501).
 *
 * Computes the change set from `.coverage/coverage-certification.json`'s `gitTreeSha` to the
 * current tree, maps changed source files to tests via `lightScope`, runs `bun test --coverage`
 * per workspace (never `--publish-coverage`), and checks `bunfig.toml` thresholds on the changed
 * source files only.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { lightScope, parseCoverageThreshold, readWorkspaceGraph, scanCoverageShortfalls } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';

/**
 * Chosen by Plan step 0: no certified full-suite `lcov.info` was present to prove zero false
 * positives from out-of-scope tests, so the pre-pass ships in advisory mode.
 */
export const PRECHECK_MODE: 'fail' | 'advisory' = 'advisory';

const SOURCE_FILE_RE = /(?:^|\/)src\/.+\.tsx?$/;

export interface CoveragePrecheckOptions {
    cwd?: string;
    mode?: 'fail' | 'advisory';
    log?: (line: string) => void;
}

interface CertificationRecord {
    status?: string;
    gitTreeSha?: string;
}

function readCertifiedBase(cwd: string): string | null {
    const certPath = join(cwd, '.coverage', 'coverage-certification.json');
    if (!existsSync(certPath)) return null;
    try {
        const parsed = JSON.parse(readFileSync(certPath, 'utf8')) as CertificationRecord;
        if (parsed.status !== 'certified' || typeof parsed.gitTreeSha !== 'string' || parsed.gitTreeSha.length === 0) {
            return null;
        }
        return parsed.gitTreeSha;
    } catch {
        return null;
    }
}

function gitLines(cwd: string, args: string[]): string[] {
    try {
        const out = execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.length > 0);
    } catch {
        return [];
    }
}

function collectChangedSources(cwd: string, baseTree: string): string[] {
    const candidates = new Set<string>([
        ...gitLines(cwd, ['diff', '--name-only', baseTree, 'HEAD']),
        ...gitLines(cwd, ['diff', '--name-only', 'HEAD']),
        ...gitLines(cwd, ['ls-files', '--others', '--exclude-standard']),
    ]);
    return [...candidates].filter((p) => SOURCE_FILE_RE.test(p) && existsSync(join(cwd, p))).sort();
}

function collectSiblingTests(cwd: string, workspace: string, sourceFile: string, out: Set<string>): void {
    const testsRoot = join(cwd, workspace, 'tests');
    if (!existsSync(testsRoot)) return;
    const stem = basename(sourceFile, extname(sourceFile));
    const prefix = `${stem}-`;
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith('.test.ts')) {
                out.add(relative(cwd, full).replaceAll('\\', '/'));
            }
        }
    };
    walk(testsRoot);
}

/** Run the scoped coverage pre-pass and return the process exit code (0 or 1). */
export async function runCoveragePrecheck(options: CoveragePrecheckOptions = {}): Promise<number> {
    const cwd = resolve(options.cwd ?? process.cwd());
    const mode = options.mode ?? PRECHECK_MODE;
    const log = options.log ?? ((line: string) => console.log(line));

    const baseTree = readCertifiedBase(cwd);
    if (baseTree === null) {
        log('coverage pre-pass: skipped (no certified coverage base)');
        return 0;
    }

    const changed = collectChangedSources(cwd, baseTree);
    if (changed.length === 0) {
        log('coverage pre-pass: skipped (empty change set)');
        return 0;
    }

    const bunfigPath = join(cwd, 'bunfig.toml');
    const threshold = existsSync(bunfigPath) ? parseCoverageThreshold(readFileSync(bunfigPath, 'utf8')) : null;
    if (threshold === null) {
        log('coverage pre-pass: skipped (no coverageThreshold in bunfig.toml)');
        return 0;
    }

    const graph = readWorkspaceGraph(cwd);
    const scope = lightScope(changed, (p) => existsSync(join(cwd, p)), graph);
    const allTests = new Set<string>(scope.tests);
    for (const src of changed) {
        for (const ws of scope.workspaces) {
            if (src.startsWith(`${ws}/`)) collectSiblingTests(cwd, ws, src, allTests);
        }
    }
    if (allTests.size === 0) {
        log('coverage pre-pass: skipped (no mapped tests)');
        return 0;
    }

    const byWorkspace = new Map<string, string[]>();
    for (const testPath of [...allTests].sort()) {
        const ws = scope.workspaces.find((w) => testPath.startsWith(`${w}/`));
        if (ws === undefined) continue;
        const list = byWorkspace.get(ws) ?? [];
        list.push(testPath.slice(ws.length + 1));
        byWorkspace.set(ws, list);
    }

    const childEnv: Record<string, string | undefined> = { ...getEnvVars(), NO_COLOR: '1' };
    delete childEnv.FORCE_COLOR;
    delete childEnv.CLICOLOR_FORCE;

    const changedSet = new Set(changed);
    const shortfalls: string[] = [];
    let runnerFailed = false;
    for (const [ws, relTests] of byWorkspace.entries()) {
        const wsAbs = join(cwd, ws);
        const res = spawnSync(process.execPath, ['test', '--coverage', '--coverage-reporter=text', ...relTests], {
            cwd: wsAbs,
            encoding: 'utf8',
            env: childEnv,
        });
        if (res.error !== undefined || res.signal !== null) {
            runnerFailed = true;
            const detail = res.error ? res.error.message : `killed by ${res.signal}`;
            log(`coverage pre-pass: runner failed in ${ws} (${detail})`);
            continue;
        }
        const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
        for (const line of scanCoverageShortfalls(output, threshold)) {
            const match = /^quality gate: coverage shortfall ([^:]+):/.exec(line);
            const rawPath = match?.[1];
            if (rawPath === undefined) continue;
            const repoPath = rawPath.startsWith(`${ws}/`) ? rawPath : `${ws}/${rawPath}`;
            if (!changedSet.has(repoPath)) continue;
            shortfalls.push(line.replace(rawPath, repoPath));
        }
    }

    for (const line of shortfalls) log(line);
    if ((shortfalls.length > 0 || runnerFailed) && mode === 'fail') return 1;
    return 0;
}

if (import.meta.main) {
    const code = await runCoveragePrecheck();
    process.exit(code);
}
