/**
 * D68 1643 — standalone (non-task) gate seam probes: exit classification, scope containment and
 * porcelain parsing, plus the missing-proof rejection (no command run).
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import {
    classifyStandaloneGate,
    normalizeStandaloneScope,
    parsePorcelainPaths,
    runStandaloneGate,
} from '../../src/services/standalone-gate';

describe('classifyStandaloneGate (D68 1643 R2)', () => {
    test('completed non-zero exit (including 2) is FAIL; timeout/signal/launch error is BLOCKED', () => {
        expect(classifyStandaloneGate(0, 'exit')).toEqual({ status: 'PASS', timedOut: false, blockedReason: null });
        expect(classifyStandaloneGate(1, 'exit')).toEqual({ status: 'FAIL', timedOut: false, blockedReason: null });
        expect(classifyStandaloneGate(2, 'exit')).toEqual({ status: 'FAIL', timedOut: false, blockedReason: null });
        expect(classifyStandaloneGate(7, 'exit').status).toBe('FAIL');
        expect(classifyStandaloneGate(null, 'timeout')).toEqual({
            status: 'BLOCKED',
            timedOut: true,
            blockedReason: 'timeout',
        });
        expect(classifyStandaloneGate(null, 'signal').status).toBe('BLOCKED');
        expect(classifyStandaloneGate(127, 'error').status).toBe('BLOCKED');
        expect(classifyStandaloneGate(null, undefined).status).toBe('BLOCKED');
    });
});

describe('normalizeStandaloneScope (D68 1643 R2)', () => {
    test('accepts in-repo paths and rejects traversal, absolute, missing and symlink escapes', () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-fixall-scope-'));
        const outside = mkdtempSync(join(tmpdir(), 'spur-fixall-outside-'));
        try {
            mkdirSync(join(root, 'src', 'deep'), { recursive: true });
            const link = join(root, 'link');
            const res = spawnSync('ln', ['-s', outside, link]);
            expect(res.status).toBe(0);
            expect(normalizeStandaloneScope(root, '.')).toEqual({ ok: true, scope: '.' });
            expect(normalizeStandaloneScope(root, 'src')).toEqual({ ok: true, scope: 'src' });
            expect(normalizeStandaloneScope(root, 'src/deep')).toEqual({ ok: true, scope: 'src/deep' });
            expect(normalizeStandaloneScope(root, '../escape').ok).toBe(false);
            expect(normalizeStandaloneScope(root, 'src/..').ok).toBe(false);
            expect(normalizeStandaloneScope(root, '/etc').ok).toBe(false);
            expect(normalizeStandaloneScope(root, 'missing-dir').ok).toBe(false);
            expect(normalizeStandaloneScope(root, 'link').ok).toBe(false);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(outside, { recursive: true, force: true });
        }
    });
});

test('parsePorcelainPaths keeps rename targets and drops status prefixes', () => {
    const out = [' M src/a.ts', '?? src/new.ts', 'R  old/b.ts -> src/b.ts', 'D  other/gone.ts'].join('\n');
    expect(parsePorcelainPaths(out)).toEqual(['src/a.ts', 'src/new.ts', 'src/b.ts', 'other/gone.ts']);
});

describe('runStandaloneGate (D68 1643 R2)', () => {
    test('missing required proof blocks without running the command', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-fixall-proof-'));
        try {
            const outcome = await runStandaloneGate({
                cwd,
                command: 'exit 0',
                scope: '.',
                runId: 'proof-x1',
                attempt: 2,
                timeoutMs: 5000,
                processExecutor: new NodeProcessExecutor(),
                statusFile: '.spur/run/proof-x1-fixall-2-gate.status',
                logFile: '.spur/run/proof-x1-fixall-2-gate.log',
                findingsFile: '.spur/run/proof-x1-fixall-2-findings.json',
                exitFile: '.spur/run/proof-x1-fixall-2-exit.json',
                routeFile: '.spur/run/proof-x1-fixall-2-gate.route',
                progressFile: '.spur/run/proof-x1-fixall-progress.json',
                requireFiles: ['.spur/run/proof-x1-fixall-1-gate.status'],
            });
            expect(outcome.status).toBe('BLOCKED');
            expect(outcome.route).toBe('blocked');
            expect(outcome.ran).toBe(false);
            expect(outcome.blockedReason).toContain('missing-proof');
            expect(readFileSync(join(cwd, '.spur/run/proof-x1-fixall-2-gate.status'), 'utf8').trim()).toBe('BLOCKED');
            const exit = JSON.parse(readFileSync(join(cwd, '.spur/run/proof-x1-fixall-2-exit.json'), 'utf8')) as {
                ran: boolean;
                exitCode: number | null;
            };
            expect(exit.ran).toBe(false);
            expect(exit.exitCode).toBeNull();
            expect(existsSync(join(cwd, '.spur/run/proof-x1-fixall-2-gate.log'))).toBe(true);
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});

describe('runStandaloneGate pre-existing edits (D68 1645 R2)', () => {
    test('an unrelated pre-existing dirty path outside scope is preserved and never blocks the gate', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-fixall-preexisting-'));
        try {
            for (const args of [
                ['init', '-q'],
                ['config', 'user.email', 'fixture@example.invalid'],
                ['config', 'user.name', 'fixture'],
            ]) {
                const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
                if (res.status !== 0) throw new Error(res.stderr);
            }
            mkdirSync(join(cwd, 'src'), { recursive: true });
            mkdirSync(join(cwd, 'other'), { recursive: true });
            writeFileSync(join(cwd, '.gitignore'), '.spur/\n');
            writeFileSync(join(cwd, 'src', 'a.ts'), 'export const a = 1;\n');
            writeFileSync(join(cwd, 'other', 'b.ts'), 'export const b = 1;\n');
            writeFileSync(join(cwd, 'other', 'dirty.txt'), 'untouched\n');
            for (const args of [
                ['add', '-A'],
                ['commit', '-q', '-m', 'seed'],
            ]) {
                const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
                if (res.status !== 0) throw new Error(res.stderr);
            }
            // A pre-existing out-of-scope dirty edit, snapshotted before the gate runs.
            writeFileSync(join(cwd, 'other', 'dirty.txt'), 'operator edit\n');
            mkdirSync(join(cwd, '.spur', 'run'), { recursive: true });
            writeFileSync(join(cwd, '.spur', 'run', 'pre.txt'), 'other/dirty.txt\n');
            const outcome = await runStandaloneGate({
                cwd,
                command: 'echo ok; exit 0',
                scope: 'src',
                runId: 'pre-x1',
                attempt: 1,
                timeoutMs: 5000,
                processExecutor: new NodeProcessExecutor(),
                statusFile: '.spur/run/pre-x1-fixall-1-gate.status',
                logFile: '.spur/run/pre-x1-fixall-1-gate.log',
                findingsFile: '.spur/run/pre-x1-fixall-1-findings.json',
                exitFile: '.spur/run/pre-x1-fixall-1-exit.json',
                routeFile: '.spur/run/pre-x1-fixall-1-gate.route',
                progressFile: '.spur/run/pre-x1-fixall-progress.json',
                preexistingFile: '.spur/run/pre.txt',
            });
            expect(outcome.status).toBe('PASS');
            expect(outcome.route).toBe('pass');
            expect(outcome.ran).toBe(true);
            expect(readFileSync(join(cwd, 'other', 'dirty.txt'), 'utf8')).toBe('operator edit\n');
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});
