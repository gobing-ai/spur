import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { IdeaCheckActionRunner } from '../../../src/workflow/actions/idea-check';

// Ways the action can go wrong: a FAIL aborts the run instead of routing the retry; a PASS leaves the
// previous attempt's FAIL or problem list behind; a bad option reads as a passed check.

let dir: string;
const run = (name: string) => join(dir, '.spur', 'run', `r1-idea-${name}`);
const noProcess = {
    run: async () => {
        throw new Error('unexpected process');
    },
} as unknown as ProcessExecutor;

function execute(options: Record<string, unknown>) {
    const context: ActionRunContext = { runId: 'r1', stateOrNodeId: 'discovery', workdir: dir, vars: {}, env: {} };
    return new IdeaCheckActionRunner(noProcess, createNodeFileSystem()).execute(options, context);
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spur-idea-check-'));
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('IdeaCheckActionRunner', () => {
    test('a lost statement is recorded as FAIL, and the repaired report replaces it with PASS', async () => {
        writeFileSync(run('input.md'), 'Preview the page. Export to PDF.');
        writeFileSync(run('eval-report.md'), '## Requirement inventory\n\n- I1 — Preview the page\n');
        expect(await execute({ check: 'input', runId: 'r1' })).toMatchObject({ ok: true, data: { status: 'FAIL' } });
        expect(readFileSync(run('input-check.status'), 'utf8')).toBe('FAIL\n');
        expect(readFileSync(run('input-check.md'), 'utf8')).toBe('- not in the report: Export to PDF.\n');

        writeFileSync(
            run('eval-report.md'),
            '## Requirement inventory\n\n- I1 — Preview the page\n- I2 — Export to PDF\n',
        );
        expect(await execute({ check: 'input', runId: 'r1' })).toMatchObject({ ok: true, data: { status: 'PASS' } });
        expect(readFileSync(run('input-check.status'), 'utf8')).toBe('PASS\n');
        expect(readFileSync(run('input-check.md'), 'utf8')).toBe('');
    });

    test.each([
        [{ check: 'other', runId: 'r1' }, 'check must be'],
        [{ check: 'input' }, 'runId is required'],
        [{ check: 'followups', runId: 'r1' }, 'spurBin'],
    ])('bad options %j fail the action', async (options, message) => {
        const result = await execute(options);
        expect(result.ok).toBe(false);
        expect(result.error).toContain(message);
    });
});
