import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';

/** Minimal Git context reported by `spur self status`. */
export interface GitContext {
    root: string | null;
    branch: string | null;
    dirty: boolean;
}

/** Resolve Git metadata without depending on the retired workspace package. */
export async function gitContext(cwd: string): Promise<GitContext> {
    const executor = new NodeProcessExecutor({ defaultTimeout: 5_000, defaultMaxOutput: 128_000 });
    const root = await executor.run({
        command: 'git',
        args: ['rev-parse', '--show-toplevel'],
        cwd,
        forceBuffered: true,
    });
    if (root.exitCode !== 0) {
        return { root: null, branch: null, dirty: false };
    }

    const branch = await executor.run({
        command: 'git',
        args: ['branch', '--show-current'],
        cwd,
        forceBuffered: true,
    });
    const status = await executor.run({
        command: 'git',
        args: ['status', '--short'],
        cwd,
        forceBuffered: true,
    });

    return {
        root: root.stdout.trim(),
        branch: branch.exitCode === 0 ? branch.stdout.trim() || null : null,
        dirty: status.exitCode === 0 && status.stdout.trim().length > 0,
    };
}

/** One changed-path entry decoded from `git status --porcelain` v1 output. */
export interface PorcelainEntry {
    path: string;
    untracked: boolean;
}

/**
 * Parse `git status --porcelain` v1 lines (`XY <path>`, or `R  <old> -> <new>`).
 * Shared by `agent-run.ts` scope guard and `history-anatomy.ts` working-tree diff.
 */
export function parsePorcelainV1(stdout: string): PorcelainEntry[] {
    const entries: PorcelainEntry[] = [];
    for (const line of stdout.split('\n')) {
        if (line.length < 4) continue;
        let path = line.slice(3);
        const arrow = path.indexOf(' -> ');
        if (arrow !== -1) path = path.slice(arrow + 4);
        path = path.trim().replace(/^"|"$/g, '');
        if (path) entries.push({ path, untracked: line.startsWith('??') });
    }
    return entries;
}

/**
 * Parse `git status --porcelain -z` output into changed paths, optionally filtering
 * untracked bookkeeping entries.
 */
export function parsePorcelainZRaw(stdout: string, skipUntracked?: (path: string) => boolean): string[] {
    const tokens = stdout.split('\u0000');
    const paths: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const entry = tokens[i] ?? '';
        if (entry.length < 4) continue;
        const path = entry.slice(3);
        if (entry.slice(0, 2) === '??' && skipUntracked?.(path)) continue;
        paths.push(path);
        if (/[RC]/.test(entry.slice(0, 2))) i++;
    }
    return paths;
}
