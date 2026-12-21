/**
 * D97 1652 — host-owned guarded refactor service mirror test.
 *
 * The engine-driven contract lives in `tests/workflow/refactor-pipeline.test.ts`; this mirror
 * covers the service's pure mode resolution and its fail-closed resolve path on a non-repository
 * workdir (no baseline, no lens work, no edits, report routed).
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveRefactorMode, resolveRefactorRun } from '../../src/services/refactor-run';

describe('refactor-run host service (1652)', () => {
    test('resolveRefactorMode derives host interactive and subprocess headless modes', () => {
        expect(resolveRefactorMode('interactive', '')).toBe('interactive');
        expect(resolveRefactorMode('headless', 'host')).toBe('headless');
        expect(resolveRefactorMode('', 'host')).toBe('interactive');
        expect(resolveRefactorMode('', '')).toBe('headless');
        expect(resolveRefactorMode('', 'fleet')).toBe('headless');
    });

    test('resolve outside a Git repository fails closed with a report route and no scope work', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-refactor-run-'));
        try {
            const result = await resolveRefactorRun({
                workdir: dir,
                runId: 'service-resolve-fail',
                scope: 'src',
                focus: 'auto',
                description: '',
                fixPolicy: 'none',
                mode: 'headless',
                auto: false,
                checkCommand: 'bun check.mjs',
            });
            expect(result.route).toBe('report');
            expect(result.vars.refactorRoute).toBe('report');
            expect(result.errors?.some((error) => error.code === 'not-a-repo')).toBe(true);
            const ledger = JSON.parse(
                readFileSync(join(dir, '.spur', 'run', 'service-resolve-fail-refactor-run.json'), 'utf8'),
            ) as { stop?: { outcome?: string; reason?: string } };
            expect(ledger.stop?.outcome).toBe('failed');
            expect(ledger.stop?.reason).toContain('resolve:not-a-repo');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
