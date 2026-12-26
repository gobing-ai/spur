import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractGateErrors, qualityGateMain as main, QUALITY_GATE_USAGE } from '../../src/services/quality-gate';

// Script-absorption PR-3: the mode dispatch behind `spur task gate` (formerly the plugin
// script glue) — argv/env validation, exit codes and usage text stay contract-tested here.
test('main: run and recheck return the gate failure exit code in the selected cwd', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quality-gate-main-'));
    const original = process.stdout.write;
    process.stdout.write = () => true;
    try {
        for (const mode of ['run', 'recheck']) {
            expect(main([mode], { wbs: '1033', qualityGateCmd: 'exit 1' }, { cwd: dir })).toBe(1);
            expect(main([mode], { wbs: '1033', qualityGateCmd: 'exit 0' }, { cwd: dir })).toBe(0);
            expect(main([mode], { wbs: '1033', qualityGateCmd: '' }, { cwd: dir })).toBe(1);
        }
    } finally {
        process.stdout.write = original;
        rmSync(dir, { recursive: true, force: true });
    }
});

test('main: a bad mode and a missing wbs each exit 2 with the reason on stderr', () => {
    const writes: string[] = [];
    const original = process.stderr.write;
    process.stderr.write = ((chunk: Uint8Array | string): boolean => {
        writes.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
        return true;
    }) as typeof process.stderr.write;
    try {
        expect(main([], { wbs: '' })).toBe(2);
        expect(writes.join('')).toBe(`${QUALITY_GATE_USAGE}\n`);
        expect(main(['run'], { wbs: '' })).toBe(2);
        expect(writes.join('')).toContain('quality-gate: env `wbs` is required\n');
    } finally {
        process.stderr.write = original;
    }
});

// 1723 R3: `failure-class` reads real error lines, not the `path:line` anchors the repair hop uses.
test('main: a red gate leaves its error lines for failure-class, and a green or blocked one clears them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quality-gate-errors-'));
    const original = process.stdout.write;
    const originalErr = process.stderr.write;
    process.stdout.write = () => true;
    process.stderr.write = () => true;
    const errors = (): string => readFileSync(join(dir, '.spur/run/1723-test-gate.errors'), 'utf8');
    try {
        writeFileSync(
            join(dir, 'red.txt'),
            [
                '$ bun run test',
                '(pass) a > prints src/ok.ts:1',
                'error: expect(received).toBe(expected)',
                'Expected: 1',
                'Received: 2',
                '(fail) a > adds [1.00ms]',
                'error: script "test" exited with code 1',
                '',
            ].join('\n'),
        );
        const run = (mode: string, cmd: string, extra = {}): number =>
            main([mode], { wbs: '1723', qualityGateCmd: cmd, ...extra }, { cwd: dir });
        expect(run('run', 'cat red.txt; exit 1')).toBe(1);
        expect(errors()).toBe(
            'error: expect(received).toBe(expected)\nExpected: 1\nReceived: 2\n(fail) a > adds [1.00ms]\n',
        );
        expect(run('run', 'cat red.txt; exit 0')).toBe(0);
        expect(errors()).toBe('');
        expect(run('recheck', 'echo "sh: biome: command not found"; exit 127')).toBe(1);
        expect(errors()).toBe('sh: biome: command not found\n');
        expect(run('run', 'sleep 5', { gateTimeoutMs: '50' })).toBe(2);
        expect(errors()).toBe('');
    } finally {
        process.stdout.write = original;
        process.stderr.write = originalErr;
        rmSync(dir, { recursive: true, force: true });
    }
});

test('extractGateErrors: keeps each failure shape, falls back to the tail, and stays bounded', () => {
    expect(extractGateErrors('src/a.ts(3,5): error TS2304: Cannot find name x.\nExited with code 2\n')).toBe(
        'src/a.ts(3,5): error TS2304: Cannot find name x.\n',
    );
    // An unrecognized failure still reaches the maker, without coverage rows or command echoes.
    expect(extractGateErrors('$ make all\n src/a.ts | 100.00 | 100.00 | \nit broke oddly\n')).toBe('it broke oddly\n');
    // The first errors survive the decide step's 2000-character cut whole.
    const many = extractGateErrors(
        Array.from({ length: 200 }, (_, i) => `(fail) case ${i} ${'x'.repeat(400)}`).join('\n'),
    );
    expect(many.startsWith('(fail) case 0 ')).toBe(true);
    expect(many.length).toBeLessThanOrEqual(1900);
});
