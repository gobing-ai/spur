/**
 * D97 1652 — `refactor-pipeline` builtin action runner mirror test.
 *
 * The end-to-end state machine contract lives in `tests/workflow/refactor-pipeline.test.ts`; this
 * mirror pins the runner's operation dispatch shape: an unknown operation fails closed, and a
 * known operation forwards the service route/vars through `ActionResult.setVars`.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import { RefactorPipelineActionRunner } from '../../../src/workflow/actions/refactor-pipeline';

function context(workdir: string, vars: Record<string, string> = {}): ActionRunContext {
    return {
        runId: 'runner-mirror-1',
        stateOrNodeId: 'resolve',
        workdir,
        vars,
        env: {},
    };
}

describe('refactor-pipeline action runner (1652)', () => {
    test('declares the refactor-pipeline kind and rejects an unknown operation', async () => {
        const runner = new RefactorPipelineActionRunner();
        expect(runner.kind).toBe('refactor-pipeline');
        const dir = mkdtempSync(join(tmpdir(), 'spur-refactor-runner-'));
        try {
            const result = await runner.execute({ operation: 'not-an-operation' }, context(dir));
            expect(result.ok).toBe(false);
            expect(result.error).toContain('unknown operation');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('dispatches a known operation and merges the service route into run vars', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-refactor-runner-'));
        try {
            const runner = new RefactorPipelineActionRunner();
            const result = await runner.execute(
                { operation: 'resolve' },
                context(dir, {
                    scope: 'src',
                    focus: 'auto',
                    description: '',
                    fixPolicy: 'none',
                    mode: 'headless',
                    executor: '',
                    auto: 'false',
                    checkCommand: 'bun check.mjs',
                }),
            );
            expect(result.ok).toBe(true);
            expect(result.setVars?.refactorRoute).toBe('report');
            expect((result.data as { route?: string } | undefined)?.route).toBe('report');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
