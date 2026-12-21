/**
 * D68 1643 — the `fixall.gate` action runner: option validation and `.spur/run/` path confinement
 * before any write or dispatch, plus one real execution against a temp git repo.
 */
import { describe, expect, spyOn, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { StandaloneGateActionRunner } from '../../../src/workflow/actions/standalone-gate';

function context(workdir: string): Parameters<StandaloneGateActionRunner['execute']>[1] {
    return { runId: 'r1', stateOrNodeId: 's1', workdir, vars: {}, env: {} };
}

describe('StandaloneGateActionRunner option validation', () => {
    test('rejects a missing command, runId, attempt or timeout before dispatch', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-fixall-action-'));
        const executor = new NodeProcessExecutor();
        const run = spyOn(executor, 'run');
        try {
            const base = {
                command: 'exit 0',
                runId: 'fx1',
                attempt: '1',
                timeoutMs: '5000',
                statusFile: '.spur/run/fx1-fixall-1-gate.status',
                logFile: '.spur/run/fx1-fixall-1-gate.log',
                findingsFile: '.spur/run/fx1-fixall-1-findings.json',
                exitFile: '.spur/run/fx1-fixall-1-exit.json',
                routeFile: '.spur/run/fx1-fixall-1-gate.route',
            };
            for (const [patch, needle] of [
                [{ command: '' }, 'command'],
                [{ runId: '' }, 'runId'],
                [{ attempt: '0' }, 'attempt'],
                [{ timeoutMs: 'nope' }, 'timeoutMs'],
            ] as const) {
                const result = await new StandaloneGateActionRunner(executor, createNodeFileSystem()).execute(
                    { ...base, ...patch },
                    context(dir),
                );
                expect(result.ok).toBe(false);
                expect(result.error).toContain(needle);
            }
            expect(run).not.toHaveBeenCalled();
        } finally {
            run.mockRestore();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects artifact paths outside .spur/run before any write or dispatch', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-fixall-action-'));
        const executor = new NodeProcessExecutor();
        const run = spyOn(executor, 'run');
        try {
            const base = {
                command: 'exit 0',
                runId: 'fx2',
                attempt: '1',
                timeoutMs: '5000',
                statusFile: '.spur/run/fx2-fixall-1-gate.status',
                logFile: '.spur/run/fx2-fixall-1-gate.log',
                findingsFile: '.spur/run/fx2-fixall-1-findings.json',
                exitFile: '.spur/run/fx2-fixall-1-exit.json',
                routeFile: '.spur/run/fx2-fixall-1-gate.route',
            };
            for (const [key, bad] of [
                ['statusFile', '../escape.status'],
                ['logFile', '.spur/run-other/gate.log'],
                ['findingsFile', 'findings.json'],
            ] as const) {
                const result = await new StandaloneGateActionRunner(executor, createNodeFileSystem()).execute(
                    { ...base, [key]: bad },
                    context(dir),
                );
                expect(result.ok).toBe(false);
                expect(result.error).toContain(key);
            }
            const required = await new StandaloneGateActionRunner(executor, createNodeFileSystem()).execute(
                { ...base, requireFiles: ['../outside.json'] },
                context(dir),
            );
            expect(required.ok).toBe(false);
            expect(required.error).toContain('requireFiles');
            expect(run).not.toHaveBeenCalled();
        } finally {
            run.mockRestore();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test.each([true, false])('runs one real gate attempt with explicit progress path=%s', async (explicitProgress) => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-fixall-action-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            writeFileSync(join(dir, '.gitignore'), '.spur/\n');
            writeFileSync(join(dir, 'a.ts'), 'export const a = 1;\n');
            for (const args of [
                ['init', '-q'],
                ['config', 'user.email', 'fixture@example.invalid'],
                ['config', 'user.name', 'fixture'],
                ['add', '-A'],
                ['commit', '-q', '-m', 'seed'],
            ]) {
                const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
                if (res.status !== 0) throw new Error(res.stderr);
            }
            const result = await new StandaloneGateActionRunner(
                new NodeProcessExecutor(),
                createNodeFileSystem(),
            ).execute(
                {
                    command: 'echo ran; exit 0',
                    scope: '.',
                    runId: 'fx3',
                    attempt: '1',
                    timeoutMs: '5000',
                    statusFile: '.spur/run/fx3-fixall-1-gate.status',
                    logFile: '.spur/run/fx3-fixall-1-gate.log',
                    findingsFile: '.spur/run/fx3-fixall-1-findings.json',
                    exitFile: '.spur/run/fx3-fixall-1-exit.json',
                    routeFile: '.spur/run/fx3-fixall-1-gate.route',
                    ...(explicitProgress ? { progressFile: '.spur/run/fx3-fixall-progress.json' } : {}),
                },
                context(dir),
            );
            expect(result.ok).toBe(true);
            expect(result.data?.status).toBe('PASS');
            expect(result.data?.route).toBe('pass');
            expect(readFileSync(join(dir, '.spur', 'run', 'fx3-fixall-1-gate.status'), 'utf8').trim()).toBe('PASS');
            expect(readFileSync(join(dir, '.spur', 'run', 'fx3-fixall-1-gate.log'), 'utf8')).toContain('ran');
            expect(
                JSON.parse(readFileSync(join(dir, '.spur', 'run', 'fx3-fixall-progress.json'), 'utf8')),
            ).toBeDefined();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
