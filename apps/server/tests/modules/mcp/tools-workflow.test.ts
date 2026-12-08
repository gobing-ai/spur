/**
 * Task 1445 R7 — the `tools-workflow` module's own contract: every descriptor it exports has a handler
 * in its dispatch map, and no handler is unreachable. What each handler does is asserted where the
 * dispatcher is (tests/modules/mcp-module.test.ts), so this file stays a composition check.
 *
 * 1555 R12 adds the one exception: the inline receipt is a trust boundary of its own (an object from
 * outside the process), so its strict validation is asserted here.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkItemReceipt } from '@gobing-ai/spur-app';
import { InvalidArgumentsError } from '../../../src/modules/mcp/protocol';
import { descriptors, dispatch } from '../../../src/modules/mcp/tools-workflow';

const dirs: string[] = [];

function workdir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-mcp-wf-'));
    dirs.push(dir);
    return dir;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function receipt(overrides: Partial<WorkItemReceipt> = {}): WorkItemReceipt {
    return {
        runId: 'run-1',
        state: 'implement',
        executor: 'host',
        outcome: 'done',
        startedAt: '2026-12-07T10:00:00.000Z',
        finishedAt: '2026-12-07T10:05:00.000Z',
        files: [],
        reason: null,
        ...overrides,
    };
}

/** A ctx whose `continuePaused` records the options it was handed instead of resuming. */
function ctx(cwd: string): { calls: unknown[]; ctx: never } {
    const calls: unknown[] = [];
    const service = {
        continuePaused: async (_runId: string, opts: unknown) => {
            calls.push(opts);
            return { runId: 'run-1', status: 'done' };
        },
        latestPausedRun: async () => undefined,
    };
    return { calls, ctx: { cwd, workflowService: () => service } as never };
}

describe('mcp tools-workflow', () => {
    test('descriptors and dispatch name the same tools', () => {
        expect(descriptors.length).toBeGreaterThan(0);
        expect(descriptors.map((tool) => tool.name).sort()).toEqual(Object.keys(dispatch).sort());
    });

    test('G83 1553 (F8): sp_workflow_continue declares additionalProperties: false', () => {
        const desc = descriptors.find((d) => d.name === 'sp_workflow_continue');
        expect((desc?.inputSchema as Record<string, unknown> | undefined)?.additionalProperties).toBe(false);
    });

    // 1555 R12: the receipts below are all things a lenient parser would have coerced into a
    // plausible receipt and persisted as completion evidence for work that never happened.
    describe('a malformed inline receipt is refused before any write', () => {
        const handler = dispatch.sp_workflow_continue;

        const refused: Array<[string, unknown]> = [
            ['not an object', 'receipt'],
            ['an unknown key', { ...receipt(), extra: true }],
            ['a missing required field', { runId: 'run-1', state: 'implement' }],
            ['a traversable run id', { ...receipt(), runId: '../escape' }],
            ['a bad executor', { ...receipt(), executor: 'daemon' }],
            ['a non-ISO timestamp', { ...receipt(), startedAt: 'yesterday' }],
            ['a done receipt with no finish instant', { ...receipt(), finishedAt: null }],
            ['a reversed interval', { ...receipt(), finishedAt: '2026-12-07T09:00:00.000Z' }],
            ['an empty file entry', { ...receipt(), files: [''] }],
            ['an empty contract', { ...receipt(), contract: '' }],
        ];

        for (const [label, value] of refused) {
            test(label, async () => {
                const dir = workdir();
                const { calls, ctx: fakeCtx } = ctx(dir);
                await expect(handler?.(fakeCtx, { runId: 'run-1', receipt: value })).rejects.toThrow(
                    InvalidArgumentsError,
                );
                expect(calls).toEqual([]);
                expect(existsSync(join(dir, '.spur', 'run'))).toBe(false);
            });
        }
    });

    test('a canonical receipt reaches the resume as an object, with no intermediate file', async () => {
        const dir = workdir();
        const { calls, ctx: fakeCtx } = ctx(dir);
        await handlerContinue(fakeCtx);
        expect(calls).toEqual([{ receipt: receipt() }]);
        expect(existsSync(join(dir, '.spur'))).toBe(false);

        async function handlerContinue(c: never): Promise<void> {
            await dispatch.sp_workflow_continue?.(c, { runId: 'run-1', receipt: receipt() });
        }
    });

    test('receipt and answerText together are refused', async () => {
        const dir = workdir();
        const { calls, ctx: fakeCtx } = ctx(dir);
        await expect(
            dispatch.sp_workflow_continue?.(fakeCtx, { runId: 'run-1', receipt: receipt(), answerText: 'x' }),
        ).rejects.toThrow(InvalidArgumentsError);
        expect(calls).toEqual([]);
        expect(readdirSync(dir)).toEqual([]);
    });
});
