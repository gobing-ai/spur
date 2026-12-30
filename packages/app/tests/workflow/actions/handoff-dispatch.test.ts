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
import { InboxService } from '../../../src/services/inbox-service';
import { HandoffDispatchActionRunner } from '../../../src/workflow/actions/handoff-dispatch';
import { SPUR_HANDOFF_SCHEMA_ID } from '../../../src/workflow/handoff-schema';

const dirs: string[] = [];
afterEachCleanup();

function afterEachCleanup(): void {
    // bun has no global afterEach here; tests call cleanup() through try/finally instead.
}

async function stage(
    ready: Array<{ wbs: string; ready: boolean }>,
    autoEligible = true,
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
            autoEligible,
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

    test('automatic mode refuses a handoff that is not auto-eligible before reading or tagging', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }], false);
        const db = await createMigratedDb({ url: ':memory:' });
        let tagged = false;
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {
                tagged = true;
            },
        });
        try {
            const result = await runner.execute(
                { dispatch: 'auto', artifact: staged.artifact },
                ctx(staged.cwd) as never,
            );
            expect(result.data).toMatchObject({ state: 'not-auto-eligible', tagged: [], accepted: [] });
            expect(tagged).toBe(false);
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('automatic mode rechecks the exact ready set and refuses stale task/dependency readiness', async () => {
        const staged = await stage([
            { wbs: '0601', ready: true },
            { wbs: '0602', ready: true },
        ]);
        const db = await createMigratedDb({ url: ':memory:' });
        const tagged: string[] = [];
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            readiness: async () => ({ ready: ['0601'], reasons: { '0602': 'dependency 0600 is not done' } }),
            tag: async (wbs: string) => {
                tagged.push(wbs);
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'not-ready', tagged: [], accepted: [] });
            expect(String((result.data as { reason?: string }).reason)).toContain('0602');
            expect(tagged).toEqual([]);
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('a live claim is not enough when the declared GTD consumer is not admitted', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const db = await createMigratedDb({ url: ':memory:' });
        let tagged = false;
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'wrong-holder', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            admitConsumer: async () => ({ online: false, reason: 'declared orchestrator is not the live holder' }),
            tag: async () => {
                tagged = true;
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'consumer-offline', tagged: [], accepted: [] });
            expect(String((result.data as { reason?: string }).reason)).toContain('not the live holder');
            expect(tagged).toBe(false);
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('acceptance reports the exact request identity returned by the consumer', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            tag: async () => {},
            acceptedRequest: async (request) => ({
                accepted: request.wbs === '0601',
                requestId: 'msg_exact_1',
                requestKey: 'fleet:task:0601:1',
            }),
            sleep: async () => undefined,
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'dispatched', accepted: ['0601'] });
            expect((result.data as { acceptedRequests?: unknown[] }).acceptedRequests).toEqual([
                { wbs: '0601', requestId: 'msg_exact_1', requestKey: 'fleet:task:0601:1' },
            ]);
        } finally {
            await db.close();
            staged.cleanup();
        }
    });

    test('the default observer proves a fresh request through the real InboxService, not a run timestamp', async () => {
        const staged = await stage([{ wbs: '0601', ready: true }]);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, 'gtd');
        let clock = 10_000;
        const inbox = new InboxService({ getDb: async () => db, now: () => clock });
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => db,
            now: () => clock,
            tag: async () => {
                await inbox.send({
                    from: 'spur',
                    to: 'proj-orchestrator',
                    body: 'handoff task',
                    kind: 'request',
                    requestKey: 'fleet:task:0601:1',
                    taskId: '0601',
                });
            },
            sleep: async () => {
                clock += 1;
            },
        });
        try {
            const result = await runner.execute({ artifact: staged.artifact, waitMs: 10 }, ctx(staged.cwd) as never);
            expect(result.data).toMatchObject({ state: 'dispatched', accepted: ['0601'] });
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

describe('handoff.dispatch refusals and observation failures', () => {
    type Deps = ConstructorParameters<typeof HandoffDispatchActionRunner>[0];

    /** Run the hop against a live GTD consumer with an instant clock; `deps` overrides any seam. */
    async function dispatch(
        deps: Partial<Deps> = {},
        ready: Array<{ wbs: string; ready: boolean }> = [{ wbs: '0601', ready: true }],
        setup: { autoEligible?: boolean; strategy?: 'gtd' | 'rest' } = {},
    ) {
        const staged = await stage(ready, setup.autoEligible ?? true);
        const db = await createMigratedDb({ url: ':memory:' });
        await new ProjectClaimDao(db).claim(staged.cwd, 'orchestrator', 'proj-orchestrator', 60_000, 1);
        await new ProjectStrategyDao(db).set(staged.cwd, setup.strategy ?? 'gtd');
        const tagged: string[] = [];
        let clock = 1_000;
        try {
            const result = await new HandoffDispatchActionRunner({
                getDb: async () => db,
                tag: async (wbs: string) => {
                    tagged.push(wbs);
                },
                now: () => clock,
                sleep: async () => {
                    clock += 40_000;
                },
                ...deps,
            }).execute({ handoffFile: staged.artifact }, ctx(staged.cwd) as never);
            return { result, tagged, data: result.data as { state: string; reason?: string } };
        } finally {
            await db.close();
            staged.cleanup();
        }
    }

    test('an unnamed or unreadable handoff is not a dispatch order', async () => {
        const runner = new HandoffDispatchActionRunner({
            getDb: async () => {
                throw new Error('must not read the db without a valid handoff');
            },
        });
        const unnamed = await runner.execute({}, ctx('/tmp') as never);
        expect(unnamed).toMatchObject({ ok: false });
        expect(unnamed.error).toContain('requires `handoffFile`');
        const absent = await runner.execute({ handoffFile: 'absent.json' }, ctx('/tmp') as never);
        expect(absent).toMatchObject({ ok: false });
        expect(absent.error).toContain('cannot read a valid spur.handoff/v1 artifact at absent.json');
    });

    test('duplicate task ids and a non-auto-eligible handoff tag nothing', async () => {
        const row = { wbs: '0601', ready: true };
        const duplicate = await dispatch({}, [row, row]);
        expect(duplicate.data.state).toBe('not-ready');
        const ineligible = await dispatch({}, [row], { autoEligible: false });
        expect(ineligible.data.state).toBe('not-auto-eligible');
        expect([...duplicate.tagged, ...ineligible.tagged]).toEqual([]);
    });

    test('a consumer that is stale, off strategy, unreadable or not admitted tags nothing and says why', async () => {
        const reasons: Array<[string, Awaited<ReturnType<typeof dispatch>>]> = [
            ['claim is stale', await dispatch({ now: () => 10_000_000_000_000 })],
            ['strategy is not GTD', await dispatch({}, undefined, { strategy: 'rest' })],
            [
                'could not be read: db locked',
                await dispatch({
                    getDb: async () => {
                        throw new Error('db locked');
                    },
                }),
            ],
            [
                'admission failed: no fleet',
                await dispatch({
                    admitConsumer: async () => {
                        throw new Error('no fleet');
                    },
                }),
            ],
            ['is not admitted', await dispatch({ admitConsumer: async () => ({ online: false }) })],
        ];
        for (const [reason, run] of reasons) {
            expect(run.data.state).toBe('consumer-offline');
            expect(run.data.reason).toContain(reason);
            expect(run.tagged).toEqual([]);
        }
    });

    test('readiness that cannot be refreshed, or that changed since the handoff, stops the dispatch', async () => {
        const failed = await dispatch({
            readiness: async () => {
                throw new Error('check crashed');
            },
        });
        expect(failed.data).toMatchObject({ state: 'not-ready' });
        expect(failed.data.reason).toContain('check crashed');
        const changed = await dispatch({ readiness: async () => ({ ready: [], reasons: { '0601': 'dep reopened' } }) });
        expect(changed.data.reason).toBe('fresh readiness changed for 0601: dep reopened');
        expect([...failed.tagged, ...changed.tagged]).toEqual([]);
    });

    test('an acceptance without this request’s identity, or a failed lookup, stays unobserved', async () => {
        const lookups: Array<NonNullable<Deps['acceptedRequest']>> = [
            async () => ({ accepted: true }),
            async () => ({ accepted: true, requestId: 'r1', requestKey: 'fleet:task:9999:1' }),
            async () => {
                throw new Error('inbox unavailable');
            },
        ];
        for (const acceptedRequest of lookups) {
            expect((await dispatch({ acceptedRequest })).data).toMatchObject({
                state: 'dispatched-unobserved',
                accepted: [],
                unobserved: ['0601'],
            });
        }
    });

    test('the default tag hop reports the CLI failure per task instead of throwing', async () => {
        const processExecutor = {
            run: async () => ({ exitCode: 3, stdout: '', stderr: 'task locked\n' }),
        } as unknown as NonNullable<Deps['processExecutor']>;
        const { data } = await dispatch({ tag: undefined, processExecutor });
        expect(data).toMatchObject({
            state: 'dispatch-failed',
            failed: [{ wbs: '0601', reason: 'tagging 0601 for dispatch failed (exit 3): task locked' }],
        });
    });
});
