import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, type SpurConfig, setEnvVar } from '@gobing-ai/spur-config';
import { applyCliMigrations, type DbAdapter, DecisionLogDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { EventBus } from '@gobing-ai/ts-infra';
import { executorRescue, settleExecutorFailureOutcome } from '../../src/decision/executor-rescue';
import type { SystemEventBus } from '../../src/services/system-event-tap';

/**
 * 1264 R4 — the executor rescue is wired only under its opt-in flag.
 *
 * The seam is one function on the service context; the composition root is the only place that
 * reads `workflows.executorFailureDecisionMaker`, and with the flag absent nothing is added (the
 * default context stays byte-identical, AC4). With it on, the function redacts the failure text
 * and resolves through the real decision service, so an offline maker degrades to "no rescue"
 * instead of failing the run.
 */
describe('executorRescue (task 1264 R4)', () => {
    function projectWithConfig(configBody: string): string {
        const dir = mkdtempSync(join(tmpdir(), 'spur-cli-context-rescue-'));
        mkdirSync(join(dir, '.spur'), { recursive: true });
        writeFileSync(join(dir, '.spur', 'config.yaml'), configBody);
        return dir;
    }

    function deps(_cwd: string): {
        config: SpurConfig;
        env: Record<string, string | undefined>;
        output: { write: (m: string) => void; error: (m: string) => void };
        errors: string[];
        getDb: () => Promise<never>;
    } {
        const errors: string[] = [];
        return {
            config: { workflows: { executorFailureDecisionMaker: true } } as SpurConfig,
            env: { SPUR_TEST_TOKEN: 'secret-value-12345' },
            output: { write: () => {}, error: (message: string) => errors.push(message) },
            errors,
            // No DB in this sandbox: the sink path must degrade, not throw.
            getDb: () => Promise.reject(new Error('no db in this test')),
        };
    }

    test('AC4: an absent/off flag adds no seam at all', () => {
        const d = deps(projectWithConfig('{}'));
        expect(executorRescue(null, '/tmp', d.env, d.output, d.getDb)).toEqual({});
        expect(
            executorRescue(
                { workflows: { executorFailureDecisionMaker: false } } as SpurConfig,
                '/tmp',
                d.env,
                d.output,
                d.getDb,
            ),
        ).toEqual({});
    });

    test('AC5: the wired seam redacts the failure text and degrades when the maker cannot answer', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const wired = executorRescue(d.config, cwd, d.env, d.output, d.getDb);
        expect(typeof wired.classifyUnmatchedFailure).toBe('function');
        // The offline `typesafe` maker serves the `task-defect` fallback, so the rescue declines —
        // and the run keeps today's behaviour rather than failing on the rescue.
        await expect(
            wired.classifyUnmatchedFailure?.('provider said: credits depleted secret-value-12345', { runId: 'run-1' }),
        ).resolves.toBeUndefined();
        // A non-auth failure is not re-raised as an error string either.
        expect(d.errors.join(' ')).not.toContain('secret-value-12345');
    });

    test('AC5 (R5): the wired seam emits its decision events on the run bus, attributed to executor', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const ends: Record<string, unknown>[] = [];
        const rejected: unknown[] = [];
        bus.on('decision.end', (event) => ends.push(event as Record<string, unknown>));
        bus.on('decision.rejected', (event) => rejected.push(event));
        // Without the run's bus the rescue wrote decision_logs only, so `--reliability` and the
        // 1263 outcome verb never saw it; and the shipped catalog's required `wbs` param (which
        // the seam cannot supply) rejected every rescue before it reached a maker.
        const wired = executorRescue(d.config, cwd, d.env, d.output, d.getDb, bus as unknown as SystemEventBus);
        await wired.classifyUnmatchedFailure?.('provider said: credits depleted', { runId: 'run-r5' });
        expect(rejected).toHaveLength(0);
        expect(d.errors).toEqual([]);
        expect(ends).toHaveLength(1);
        expect(JSON.stringify(ends[0])).toContain('"caller":"executor"');
        expect(JSON.stringify(ends[0])).toContain('run-r5');
    });
    test('a ledger that rejects the event write is reported and never fails the rescue', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.exec(
                "CREATE TRIGGER reject_events BEFORE INSERT ON system_events BEGIN SELECT RAISE(ABORT, 'ledger is read-only'); END",
            );
            const wired = executorRescue(d.config, cwd, d.env, d.output, async () => db);
            await expect(
                wired.classifyUnmatchedFailure?.('provider said: credits depleted', { runId: 'run-ro' }),
            ).resolves.toBeUndefined();
            expect(d.errors.join(' ')).toContain('system_events tap: persist failed');
        } finally {
            db.close();
        }
    });
    test('a rescue without a run bus persists the matching terminal event and log row', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const wired = executorRescue(d.config, cwd, d.env, d.output, async () => db);
            await wired.classifyUnmatchedFailure?.('provider said: credits depleted', { runId: 'run-no-bus' });
            const rows = (await new DecisionLogDao(db).list()).rows;
            expect(rows).toHaveLength(1);
            expect(rows[0]?.caller).toBe('executor');
            const ended = await new SystemEventDao(db).decisionEndByInvocation(String(rows[0]?.id));
            expect(ended).toMatchObject({ decisionId: 'executor-failure-class', runId: 'run-no-bus' });
        } finally {
            db.close();
        }
    });
    test('accepted rescue calls settle the preceding failure and next successful dispatch in the real ledger', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const original = getEnvVar('KEV_BASE_URL');
        let answer = 'auth';
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: () =>
                Response.json({
                    answers: {
                        'executor-failure-class': {
                            type: 'choice',
                            choice: answer,
                            confidence: 0.98,
                            probabilities: Object.fromEntries(
                                ['resource-exhaustion', 'auth', 'task-defect'].map((key) => [
                                    key,
                                    key === answer ? 0.98 : 0.01,
                                ]),
                            ),
                        },
                    },
                }),
        });
        setEnvVar('KEV_BASE_URL', `http://127.0.0.1:${server.port}`);
        try {
            await applyCliMigrations(db);
            const wired = executorRescue(d.config, cwd, d.env, d.output, async () => db);
            const dao = new DecisionLogDao(db);
            const events = new SystemEventDao(db);
            await wired.settleExecutorFailure?.('unknown-run', 'failed');
            expect(await wired.classifyUnmatchedFailure?.('credentials expired', { runId: 'rescue' })).toBe('auth');
            const first = (await dao.list()).rows[0];
            expect(first?.outcome).toBe('accepted');
            expect(await wired.classifyUnmatchedFailure?.('credentials expired again', { runId: 'rescue' })).toBe(
                'auth',
            );
            expect(await events.decisionOutcomeByInvocation(String(first?.id))).toBe('failed');
            const second = (await dao.list()).rows.find((row) => row.id !== first?.id);
            await wired.settleExecutorFailure?.('rescue', 'succeeded');
            expect(await events.decisionOutcomeByInvocation(String(second?.id))).toBe('succeeded');
            answer = 'task-defect';
            expect(
                await wired.classifyUnmatchedFailure?.('compile error', { runId: 'another-rescue' }),
            ).toBeUndefined();
            const third = (await dao.list({ run_id: 'another-rescue' })).rows[0];
            expect(third).toMatchObject({ outcome: 'accepted', value: 'task-defect' });
        } finally {
            if (original === undefined) removeEnvVar('KEV_BASE_URL');
            else setEnvVar('KEV_BASE_URL', original);
            server.stop(true);
            db.close();
        }
    });

    test('a failed event insert reports the ledger outage without changing the rescue result', async () => {
        const cwd = projectWithConfig('{}');
        const d = deps(cwd);
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            // An unmigrated database fails real event inserts.
            const wired = executorRescue(
                { ...d.config, decisions: { maker: 'no-such-maker' } } as SpurConfig,
                cwd,
                d.env,
                d.output,
                async () => db,
            );
            expect(await wired.classifyUnmatchedFailure?.('provider failed', { runId: 'unmigrated' })).toBeUndefined();
            expect(d.errors.some((message) => message.includes('system_events tap: persist failed'))).toBe(true);
        } finally {
            db.close();
        }
    });
});

describe('settleExecutorFailureOutcome (task 1489 R6/R7)', () => {
    /** A migrated in-memory ledger carrying one `decision.end` row for `inv-1`. */
    async function ledgerWithServedDecision(): Promise<DbAdapter> {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        await new SystemEventDao(adapter).insert({
            id: 'end-1',
            event_name: 'decision.end',
            occurred_at: '2026-11-29T00:00:00.000Z',
            payload_json: JSON.stringify({
                schemaVersion: 2,
                event: 'decision.end',
                occurredAt: '2026-11-29T00:00:00.000Z',
                severity: 'info',
                data: {
                    invocationId: 'inv-1',
                    decisionId: 'executor-failure-class',
                    value: 'auth',
                    source: 'model',
                    maker: 'typesafe',
                },
                context: {},
                presentation: {},
            }),
            run_id: 'run-1',
        });
        return adapter;
    }

    const deps = (adapter: DbAdapter) => ({
        getDb: async () => adapter,
        cwd: '/tmp/project',
        env: {},
    });

    test('records the observed outcome for a served invocation', async () => {
        const adapter = await ledgerWithServedDecision();
        try {
            await settleExecutorFailureOutcome(deps(adapter), 'inv-1', 'succeeded');
            expect(await new SystemEventDao(adapter).decisionOutcomeByInvocation('inv-1')).toBe('succeeded');
        } finally {
            await adapter.close();
        }
    });

    test('an unknown invocation id is swallowed, never thrown into the step', async () => {
        const adapter = await ledgerWithServedDecision();
        try {
            await expect(
                settleExecutorFailureOutcome(deps(adapter), 'no-such-invocation', 'failed'),
            ).resolves.toBeUndefined();
        } finally {
            await adapter.close();
        }
    });

    test('a ledger failure is swallowed too', async () => {
        const failing = {
            getDb: () => Promise.reject(new Error('no db')),
            cwd: '/tmp/project',
            env: {},
        };
        await expect(settleExecutorFailureOutcome(failing, 'inv-1', 'failed')).resolves.toBeUndefined();
    });
});
