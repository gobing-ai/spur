/**
 * 1555 R8 (F9): the handoff dispatch hop reports what it OBSERVED.
 *
 * The old hop was one shell line: tag every ready task `fleet:auto`, claim nothing, observe nothing.
 * Each test below pins one state where that line was a lie — a manual run, an offline consumer, a
 * handoff with nothing ready, a consumer that accepted only part of the set — plus the one state where
 * a dispatch really happened.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinationRunDao, createMigratedDb, ProjectClaimDao, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { HandoffDispatchActionRunner } from '../../../src/workflow/actions/handoff-dispatch';
import { SPUR_HANDOFF_SCHEMA_ID } from '../../../src/workflow/handoff-schema';

const dirs: string[] = [];
afterEachCleanup();

function afterEachCleanup(): void {
    // bun has no global afterEach here; tests call cleanup() through try/finally instead.
}

async function stage(
    ready: Array<{ wbs: string; ready: boolean }>,
): Promise<{ cwd: string; artifact: string; cleanup: () => void }> {
    const cwd = mkdtempSync(join(tmpdir(), 'handoff-dispatch-'));
    dirs.push(cwd);
    const artifact = join(cwd, '.spur', 'run', 'run-1-idea-handoff.json');
    createNodeFileSystem(cwd);
    const fs = createNodeFileSystem(cwd);
    await fs.ensureDir(join(cwd, '.spur', 'run'));
    writeFileSync(
        artifact,
        `${JSON.stringify({
            schema: SPUR_HANDOFF_SCHEMA_ID,
            runId: 'run-1',
            featureId: 'G83',
            ready,
            recommendedNext: { workflow: 'task-pipeline', vars: { featureId: 'G83' }, command: '/sp:dev-run --all' },
            summary: 'x',
            autoEligible: true,
        })}\n`,
    );
    return { cwd, artifact, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

function ctx(cwd: string): { workdir: string; vars: Record<string, string>; env: Record<string, string> } {
    return { workdir: cwd, vars: {}, env: {} };
}

async function withClaim(cwd: string, live: boolean): Promise<() => Promise<void>> {
    const db = await createMigratedDb({ url: ':memory:' });
    if (live) await new ProjectClaimDao(db).claim(cwd, 'write', 'proj-orchestrator', 60_000, 1);
    return async () => {
        await db.close();
    };
}

describe('1555 R8: the dispatch hop never claims an unobserved dispatch', () => {
    test('a historical run is not evidence that this handoff was accepted', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        await new CoordinationRunDao(db).insertStart({
            specId: 'old-writer',
            agentKind: 'claude',
            processId: null,
            runId: 'old-run',
            generation: 1,
            startedAt: new Date(0).toISOString(),
            taskId: '0601',
        });
        let clock = 1_000;
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {},
            now: () => clock,
            sleep: async () => {
                clock += 40_000;
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'dispatched-unobserved', accepted: [], unobserved: ['0601'] });
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('a writer claim under rest is not a live GTD consumer', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const db = await createMigratedDb({ url: ':memory:' });
        let tagged = false;
        await new ProjectClaimDao(db).claim(staged.cwd, 'write', 'proj-writer', 60_000, 1);
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {
                tagged = true;
            },
            accepted: async () => true,
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'consumer-offline', tagged: [], accepted: [] });
            expect(tagged).toBe(false);
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('manual mode tags nothing and reports the ready set as unobserved', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const tagged: string[] = [];
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => {
                throw new Error('must not read the db in manual mode');
            },
            tag: async (wbs: string) => {
                tagged.push(wbs);
            },
        });
        try {
            const result = await runner.execute(
                { artifact: staged.artifact, dispatch: 'manual' },
                ctx(staged.cwd) as never,
            );
            expect(result.ok).toBe(true);
            expect(result.data).toMatchObject({ state: 'manual', tagged: [], unobserved: ['0601'] });
            expect(tagged).toEqual([]);
        } finally {
            staged.cleanup();
        }
    });

    test('no ready task dispatches nothing', async () => {
        const staged = await stage([{ wbs: '0601', ready: false }]);
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => {
                throw new Error('must not read the db when nothing is ready');
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'nothing-ready', tagged: [], accepted: [] });
        } finally {
            staged.cleanup();
        }
    });

    test('an offline consumer tags nothing, names why, and never starts a daemon', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const tagged: string[] = [];
        const close = await withClaim(staged.cwd, false);
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => {
                const db = await createMigratedDb({ url: ':memory:' });
                return db;
            },
            tag: async (wbs: string) => {
                tagged.push(wbs);
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.ok).toBe(true);
            expect(result.data).toMatchObject({ state: 'consumer-offline', tagged: [], accepted: [] });
            expect(String((result.data as { reason?: string }).reason)).toContain("no live 'orchestrator' claim");
            expect(tagged).toEqual([]);
        } finally {
            await close();
            staged.cleanup();
        }
    });

    test('a live consumer with full acceptance reports dispatched', async () => {
        const staged = await stage([
            { wbs: '0601', ready: true },
            { wbs: '0602', ready: true },
        ]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const tagged: string[] = [];
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async (wbs: string) => {
                tagged.push(wbs);
            },
            accepted: async (wbs: string) => wbs === '0601' || wbs === '0602',
            sleep: async () => undefined,
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(tagged).toEqual(['0601', '0602']);
            expect(result.data).toMatchObject({
                state: 'dispatched',
                tagged: ['0601', '0602'],
                accepted: ['0601', '0602'],
                unobserved: [],
            });
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('a partial acceptance is reported as partial, not as success', async () => {
        const staged = await stage([
            { wbs: '0601', ready: true },
            { wbs: '0602', ready: true },
        ]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        let clock = 0;
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {
                /* recorded through the accepted stub */
            },
            accepted: async (wbs: string) => wbs === '0601',
            now: () => clock,
            // Each poll advances the clock past the bounded wait after the first observation.
            sleep: async () => {
                clock += 40_000;
            },
        });
        try {
            const result = await runner.execute(
                { artifact: staged.artifact, waitMs: 30_000 },
                ctx(staged.cwd) as never,
            );
            expect(result.data).toMatchObject({ state: 'partial', accepted: ['0601'], unobserved: ['0602'] });
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('an unreadable or invalid artifact fails the hop instead of dispatching', async () => {
        const staged = await stage([]);
        writeFileSync(staged.artifact, '{"schema":"not-a-handoff"}\n');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => {
                throw new Error('must not read the db for an invalid artifact');
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.ok).toBe(false);
            expect(String(result.error)).toContain('valid spur.handoff/v1 artifact');
        } finally {
            staged.cleanup();
        }
    });
});

// A broken tag hop used to throw out of the action, so the pipeline saw an action error instead of
// the truth ("nothing was dispatched"). The hop reports it like every other outcome.
describe('1555 R8: a failed tag hop is reported, not thrown', () => {
    test('no task tagged → dispatch-failed with one reason per task', async () => {
        const staged = await stage([
            { wbs: '0601', ready: true },
            { wbs: '0602', ready: true },
        ]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {
                throw new Error('spur task update exited 1');
            },
            sleep: async () => undefined,
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.ok).toBe(true);
            expect(result.data).toMatchObject({
                state: 'dispatch-failed',
                tagged: [],
                accepted: [],
                unobserved: ['0601', '0602'],
            });
            const failed = (result.data as { failed: Array<{ wbs: string; reason: string }> }).failed;
            expect(failed.map((row) => row.wbs)).toEqual(['0601', '0602']);
            expect(failed[0]?.reason).toContain('exited 1');
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('a partial tag failure leaves the tagged task observable and the other unobserved', async () => {
        const staged = await stage([
            { wbs: '0601', ready: true },
            { wbs: '0602', ready: true },
        ]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async (wbs: string) => {
                if (wbs === '0602') throw new Error('tag refused');
            },
            accepted: async (wbs: string) => wbs === '0601',
            sleep: async () => undefined,
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({
                state: 'partial',
                tagged: ['0601'],
                accepted: ['0601'],
                unobserved: ['0602'],
            });
        } finally {
            await db.close();
            staged.cleanup();
        }
    });
});
