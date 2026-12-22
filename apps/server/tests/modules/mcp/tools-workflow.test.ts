/**
 * Task 1445 R7 — the `tools-workflow` module's own contract: every descriptor it exports has a handler
 * in its dispatch map, and no handler is unreachable. What each handler does is asserted where the
 * dispatcher is (tests/modules/mcp-module.test.ts), so this file stays a composition check.
 *
 * 1555 R12 adds the one exception: the inline receipt is a trust boundary of its own (an object from
 * outside the process), so its strict validation is asserted here.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkItemReceipt } from '@gobing-ai/spur-app';
import { RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createServerContext } from '../../../src/context';
import { createMcpHandler } from '../../../src/modules/mcp';
import { InvalidArgumentsError, MIN_MCP_PROTOCOL_VERSION } from '../../../src/modules/mcp/protocol';
import { descriptors, dispatch } from '../../../src/modules/mcp/tools-workflow';
import { mockRuntime } from '../../middleware/helpers';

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
    test('1558: MCP wire resumes two artifact gates with a stable persisted run after handler recreation', async () => {
        const dir = workdir();
        const file = join(dir, 'two-rounds.yaml');
        writeFileSync(
            file,
            `name: mcp-two-rounds
kind: state-machine
initialState: implement
states:
  - id: implement
    onEnter:
      - kind: agent.run
        options: { role: coder, input: implement }
  - id: review
    onEnter:
      - kind: agent.run
        options: { role: reviewer, input: review }
  - id: done
transitions:
  - { from: implement, to: review, guard: { kind: always } }
  - { from: review, to: done, guard: { kind: always } }
terminalStates: [done]
`,
        );
        const server = createServerContext(mockRuntime(), {
            cwd: dir,
            fs: createNodeFileSystem(dir),
            dbUrl: ':memory:',
        });
        const db = await server.getDb();
        const runId = 'mcp-two-rounds';
        const call = async (state: string, id: number) => {
            const response = await createMcpHandler(server)(
                new Request('http://localhost/mcp', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION },
                    body: JSON.stringify({
                        jsonrpc: '2.0',
                        id,
                        method: 'tools/call',
                        params: {
                            name: 'sp_workflow_continue',
                            arguments: { runId, receipt: receipt({ runId, state }) },
                        },
                    }),
                }),
            );
            expect(response.status).toBe(200);
            const body = (await response.json()) as {
                id: number;
                result: { structuredContent: { runId: string; status: string } };
            };
            expect(body.id).toBe(id);
            expect(body.result.structuredContent.runId).toBe(runId);
            return body.result.structuredContent;
        };
        try {
            expect((await server.workflowService().run(file, { runId, vars: { executor: 'host' } })).status).toBe(
                'paused',
            );
            expect((await call('implement', 1)).status).toBe('paused');
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('paused');
            expect((await call('review', 2)).status).toBe('done');
            expect((await new RunDao(db).traceRowById(runId))?.status).toBe('done');
            for (const state of ['implement', 'review']) {
                expect(
                    JSON.parse(readFileSync(join(dir, '.spur/run', runId, 'receipts', `${state}.json`), 'utf8')),
                ).toMatchObject({ runId, state, outcome: 'done' });
            }
            const receiptDir = join(import.meta.dir, '../../../../../.spur/run');
            mkdirSync(receiptDir, { recursive: true });
            writeFileSync(
                join(receiptDir, '1558-mcp-two-rounds-receipt.json'),
                JSON.stringify(
                    {
                        schemaVersion: 1,
                        fixture: true,
                        pass: true,
                        runId,
                        status: (await new RunDao(db).traceRowById(runId))?.status,
                        receipts: ['implement', 'review'].map((state) =>
                            JSON.parse(
                                readFileSync(join(dir, '.spur/run', runId, 'receipts', `${state}.json`), 'utf8'),
                            ),
                        ),
                    },
                    null,
                    2,
                ),
            );
        } finally {
            await db.close();
        }
    });

    test('real MCP continuation rejects invalid receipts without writes and completes valid inline and file receipts', async () => {
        const dir = workdir();
        const workflow = join(dir, 'host.yaml');
        writeFileSync(
            workflow,
            `name: mcp-receipt-proof
kind: state-machine
initialState: implement
states:
  - id: implement
    onEnter:
      - kind: agent.run
        options: { role: coder, input: implement }
  - id: done
transitions:
  - from: implement
    to: done
    guard: { kind: always }
terminalStates: [done]
`,
        );
        const server = createServerContext(mockRuntime(), {
            cwd: dir,
            fs: createNodeFileSystem(dir),
            dbUrl: ':memory:',
        });
        const service = server.workflowService();
        const db = await server.getDb();
        try {
            expect((await service.run(workflow, { runId: 'mcp-inline', vars: { executor: 'host' } })).status).toBe(
                'paused',
            );
            const before = await new RunDao(db).traceRowById('mcp-inline');
            const invalid = [
                { ...receipt({ runId: 'mcp-inline' }), extra: true },
                receipt({ runId: 'mcp-inline', reason: 42 as never }),
                receipt({ runId: 'mcp-inline', contract: { extra: true } as never }),
                receipt({ runId: 'mcp-inline', files: ['../outside'] }),
                receipt({ runId: 'mcp-inline', executor: 'subprocess' }),
                receipt({ runId: 'other-run' }),
                receipt({ runId: 'mcp-inline', state: 'review' }),
            ];
            const canonical = join(dir, '.spur/run/mcp-inline/receipts/implement.json');
            for (const value of invalid) {
                await expect(
                    dispatch.sp_workflow_continue?.(server, { runId: 'mcp-inline', receipt: value }),
                ).rejects.toThrow();
                expect(await new RunDao(db).traceRowById('mcp-inline')).toEqual(before);
                expect(existsSync(canonical)).toBe(false);
            }
            const result = await dispatch.sp_workflow_continue?.(server, {
                runId: 'mcp-inline',
                receipt: receipt({ runId: 'mcp-inline' }),
            });
            expect(result).toMatchObject({ status: 'done' });
            expect(JSON.parse(readFileSync(canonical, 'utf8'))).toMatchObject({ runId: 'mcp-inline', outcome: 'done' });

            expect((await service.run(workflow, { runId: 'mcp-file', vars: { executor: 'host' } })).status).toBe(
                'paused',
            );
            const fileReceipt = join(dir, '.spur/run/mcp-file/receipts/implement.json');
            mkdirSync(join(dir, '.spur/run/mcp-file/receipts'), { recursive: true });
            writeFileSync(fileReceipt, JSON.stringify(receipt({ runId: 'mcp-file' })));
            expect(
                await dispatch.sp_workflow_continue?.(server, { runId: 'mcp-file', answerText: fileReceipt }),
            ).toMatchObject({
                status: 'done',
            });
        } finally {
            await db.close();
        }
    });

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
