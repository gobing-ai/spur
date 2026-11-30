#!/usr/bin/env bun
/**
 * Environment capability preflight before the feature suite (task 1503).
 *
 * Probes the four host capabilities the suite depends on — git worktree creation,
 * fixture `git init` under `apps/cli/tests/`, `.spur/` file writability (never `spur.db`),
 * and child `bun` spawn — cleaning up every probe artifact in `finally`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PROBE_TIMEOUT_MS = 10_000;

export interface GatePreflightOptions {
    cwd?: string;
    log?: (line: string) => void;
}

function runProbeCmd(cwd: string, cmd: string, args: string[]): { ok: boolean; error: string } {
    const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS });
    if (res.error) return { ok: false, error: res.error.message };
    if (res.status !== 0) {
        const msg = (res.stderr ?? res.stdout ?? '').trim().split('\n')[0] ?? `exit ${res.status ?? 1}`;
        return { ok: false, error: msg };
    }
    return { ok: true, error: '' };
}

function probeGitWorktree(cwd: string): string | null {
    const wtDir = join(tmpdir(), `spur-preflight-wt-${process.pid}-${Date.now()}`);
    try {
        const res = runProbeCmd(cwd, 'git', ['worktree', 'add', '--detach', wtDir, 'HEAD']);
        return res.ok ? null : res.error;
    } finally {
        runProbeCmd(cwd, 'git', ['worktree', 'remove', '--force', wtDir]);
        runProbeCmd(cwd, 'git', ['worktree', 'prune']);
        rmSync(wtDir, { recursive: true, force: true });
    }
}

function probeFixtureGitInit(cwd: string): string | null {
    const parent = existsSync(join(cwd, 'apps', 'cli', 'tests')) ? join(cwd, 'apps', 'cli', 'tests') : cwd;
    let dir: string | undefined;
    try {
        dir = mkdtempSync(join(parent, '.tmp-preflight-init-'));
        const res = runProbeCmd(dir, 'git', ['init', '-q']);
        return res.ok ? null : res.error;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    } finally {
        if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    }
}

function probeSpurWrite(cwd: string): string | null {
    const file = join(cwd, '.spur', `.preflight-${process.pid}-${Date.now()}.tmp`);
    try {
        writeFileSync(file, 'ok\n');
        return null;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    } finally {
        try {
            if (existsSync(file)) unlinkSync(file);
        } catch {
            // Best-effort cleanup.
        }
    }
}

function probeChildSpawn(cwd: string): string | null {
    const res = runProbeCmd(cwd, 'bun', ['--version']);
    return res.ok ? null : res.error;
}

/** Run all four capability probes and return 0 on success or 1 if any failed. */
export function runGatePreflight(options: GatePreflightOptions = {}): number {
    const cwd = resolve(options.cwd ?? process.cwd());
    const log = options.log ?? ((line: string) => console.log(line));
    const startedAt = Date.now();

    const probes: Array<{ capability: string; run: () => string | null }> = [
        { capability: 'git worktree', run: () => probeGitWorktree(cwd) },
        { capability: 'fixture git init', run: () => probeFixtureGitInit(cwd) },
        { capability: '.spur write', run: () => probeSpurWrite(cwd) },
        { capability: 'child spawn', run: () => probeChildSpawn(cwd) },
    ];

    const failures: string[] = [];
    for (const probe of probes) {
        const error = probe.run();
        if (error !== null) {
            failures.push(`gate preflight: ${probe.capability} unavailable — ${error}`);
        }
    }

    if (failures.length > 0) {
        for (const line of failures) log(line);
        return 1;
    }

    const elapsedMs = Date.now() - startedAt;
    log(`gate preflight: ok (${probes.length} probes, ${elapsedMs}ms)`);
    return 0;
}

if (import.meta.main) {
    process.exit(runGatePreflight());
}
