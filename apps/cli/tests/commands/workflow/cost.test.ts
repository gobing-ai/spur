/**
 * Unit tests for `spur workflow cost` (script-absorption PR-9).
 * Covers text, `--by-state`, `--json`, `--since`, `--include-bookkeeping`, `--budget`, and
 * `--measured-file` branches.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { main } from '../../../src/index';
import { createCapturedOutput } from '../../helpers';

const FIX = join(import.meta.dir, '../../fixtures/script-absorption-pr9');
let scratch = '';

async function run(argv: string[]) {
    const output = createCapturedOutput();
    const exitCode = await main(argv, { cwd: scratch, output, env: { PATH: getEnvVars().PATH, HOME: scratch } });
    return { exitCode, stdout: output.messages.join('\n'), stderr: output.errors.join('\n') };
}

beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'cli-cost-'));
    mkdirSync(join(scratch, 'config'), { recursive: true });
    // The command reads the project workflow layer (.spur/workflows).
    mkdirSync(join(scratch, '.spur', 'workflows'), { recursive: true });
    cpSync(join(FIX, 'workflows'), join(scratch, '.spur', 'workflows'), { recursive: true });
    cpSync(join(FIX, 'pipeline-budgets.json'), join(scratch, 'config/pipeline-budgets.json'));
    const db = await createMigratedDb({ url: join(scratch, '.spur/spur.db') });
    try {
        for (const stmt of readFileSync(join(FIX, 'seed.sql'), 'utf-8').split(';')) {
            const trimmed = stmt.trim();
            if (trimmed.length > 0) await db.exec(trimmed);
        }
    } finally {
        await db.close();
    }
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('spur workflow cost', () => {
    test('--measured-file without --budget is a usage error (exit 1)', async () => {
        const r = await run(['workflow', 'cost', '--measured-file', 'x.json']);
        expect(r.exitCode).toBe(1);
        expect(r.stderr).toContain('spur workflow cost: --measured-file requires --budget');
    });

    test('--budget --json emits the gate result as stable JSON', async () => {
        const r = await run(['workflow', 'cost', '--budget', 'config/pipeline-budgets.json', '--json']);
        expect(r.exitCode).toBe(1);
        const parsed = JSON.parse(r.stdout) as { ok: boolean; errors: string[]; exitCode: number };
        expect(parsed.ok).toBe(false);
        expect(parsed.exitCode).toBe(1);
        expect(parsed.errors[0]).toContain('MISSING BUDGET: pipeline=zz-unbudgeted');
    });

    test('a missing budget file is reported (exit 1)', async () => {
        const r = await run(['workflow', 'cost', '--budget', 'nope.json']);
        expect(r.exitCode).toBe(1);
        expect(r.stderr).toContain('spur workflow cost:');
    });

    test('an absolute --budget path is accepted', async () => {
        const r = await run([
            'workflow',
            'cost',
            '--budget',
            join(FIX, 'pipeline-budgets.json'),
            '--workflow',
            'pr-review',
        ]);
        // zz-unbudgeted still fails coverage; the point here is the absolute budget path is accepted.
        expect(r.stdout).toContain('workflow cost --budget: FAIL (1 failure(s))');
    });

    test('default human output renders workflow and stalled-run lines', async () => {
        const r = await run(['workflow', 'cost', '--include-bookkeeping']);
        expect(r.exitCode).toBe(0);
        expect(r.stdout).toContain('wrapup-pipeline: wall=n=2');
    });

    test('--by-state with --since and --include-bookkeeping renders state rows', async () => {
        const r = await run(['workflow', 'cost', '--by-state', '--since', '2025-08-01', '--include-bookkeeping']);
        expect(r.exitCode).toBe(0);
        expect(r.stdout).toContain('doc-sync');
    });

    test('--budget with --measured-file and repeated --workflow flags evaluates budgets', async () => {
        const r = await run([
            'workflow',
            'cost',
            '--budget',
            join(FIX, 'pipeline-budgets.json'),
            '--measured-file',
            join(FIX, 'measured-over.json'),
            '--workflow',
            'wrapup-pipeline',
            '--workflow',
            'pr-review',
            '--json',
        ]);
        expect(r.exitCode).toBe(1);
        const parsed = JSON.parse(r.stdout) as { ok: boolean; errors: string[] };
        expect(parsed.ok).toBe(false);
        expect(parsed.errors.some((e) => e.includes('wrapup-pipeline'))).toBe(true);
    });
});

describe('spur workflow cost — bundled workflows-dir fallback (1488 R7)', () => {
    test('a checkout with no .spur/workflows lists the bundled definitions', async () => {
        const bare = mkdtempSync(join(tmpdir(), 'cli-cost-bare-'));
        try {
            const output = createCapturedOutput();
            const exitCode = await main(['workflow', 'cost', '--json'], {
                cwd: bare,
                output,
                env: { PATH: getEnvVars().PATH, HOME: bare },
            });
            // With no project workflow layer the definitions resolve from the bundled config tree,
            // so the default cohort is not silently empty. No DB → the report is still well-formed.
            expect(exitCode).toBe(0);
            const parsed = JSON.parse(output.messages.join('\n')) as { workflows?: unknown[] };
            expect(Array.isArray(parsed.workflows)).toBe(true);
        } finally {
            rmSync(bare, { recursive: true, force: true });
        }
    });
});
