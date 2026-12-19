import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import {
    type HitlResponder,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
    WorkflowEngineHost,
} from '@gobing-ai/ts-dual-workflow-engine';
import type { AgentService } from '../../../src/services/agent-service';
import type { RuleService } from '../../../src/services/rule-service';
import {
    acquireRsiLoopLease,
    EvolutionCanarySettleActionRunner,
    EvolutionCycleActionRunner,
    EvolutionDailyAttributionActionRunner,
    EvolutionLeaseActionRunner,
    EvolutionReleaseActionRunner,
} from '../../../src/workflow/actions/evolution';
import { registerSpurBuiltins } from '../../../src/workflow/builtins';

/**
 * RSI loop builtins (feature I623 R4/R5/AC3; cycle retired in I626).
 *
 * Each action is a thin adapter: an unconfigured host reports `skipped`, a held lease ends the
 * run, `evolution.cycle` degrades to `evolution-not-configured`, and `release` never fails.
 */
const context = (runId: string): ActionRunContext =>
    ({
        runId,
        stateOrNodeId: 'start',
        vars: {},
        env: {},
    }) as unknown as ActionRunContext;

describe('evolution builtins (I623 R4 / I626)', () => {
    test('an unconfigured host reports skipped instead of failing any step', async () => {
        expect(await new EvolutionLeaseActionRunner({}).execute({}, context('r1'))).toMatchObject({
            ok: true,
            data: { skipped: 'evolution-not-configured' },
        });
        expect(await new EvolutionCycleActionRunner({}).execute({}, context('r1'))).toMatchObject({
            ok: true,
            data: { skipped: 'evolution-not-configured' },
            setVars: { __rsiStopReason: 'not-configured' },
        });
        expect(await new EvolutionCanarySettleActionRunner({}).execute()).toMatchObject({
            ok: true,
            data: { settled: 0, skipped: 'evolution-not-configured' },
        });
        expect(await new EvolutionReleaseActionRunner({}).execute({}, context('r1'))).toMatchObject({
            ok: true,
            data: { released: false, skipped: 'evolution-not-configured' },
        });
    });

    test('a held lease ends the run terminally and sets the routing var', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const deps = { getDb: async () => adapter, maxWallClockMsPerCycle: () => 60_000 };
            expect(await new EvolutionLeaseActionRunner(deps).execute({}, context('run-a'))).toMatchObject({
                ok: true,
                data: { admitted: true },
                setVars: { __evolutionLease: 'admitted' },
            });
            const second = await new EvolutionLeaseActionRunner(deps).execute({}, context('run-b'));
            expect(second).toMatchObject({
                ok: true,
                data: { admitted: false, reason: 'already-running' },
                setVars: { __evolutionLease: 'already-running' },
            });
            expect(second.terminal).toBeUndefined();
            expect(await new EvolutionReleaseActionRunner(deps).execute({}, context('run-a'))).toMatchObject({
                ok: true,
                data: { released: true },
            });
        } finally {
            await adapter.close();
        }
    });

    test('a held lease follows start → done and records already-running without a cycle', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dir = mkdtempSync(join(tmpdir(), 'rsi-held-engine-'));
        try {
            await acquireRsiLoopLease(adapter, { runId: 'holder', wallClockMs: 60_000 });
            const host = new WorkflowEngineHost();
            registerSpurBuiltins(host, {
                agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
                ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
                hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
                evolution: {
                    getDb: async () => adapter,
                    maxWallClockMsPerCycle: () => 60_000,
                },
            });
            // 1609 R1: the shipped rsi-loop definition is retired; the lease-blocked slice it
            // exercised (start lease -> guarded terminal edge -> release + receipt) lives inline.
            const definition = {
                kind: 'state-machine',
                name: 'rsi-lease-fixture',
                initialState: 'start',
                terminalStates: ['done'],
                failureStates: ['failed'],
                vars: { __runId: '', __evolutionLease: '' },
                states: [
                    { id: 'start', onEnter: [{ kind: 'evolution.lease', options: {} }] },
                    {
                        id: 'done',
                        onEnter: [
                            { kind: 'evolution.release', options: {} },
                            {
                                kind: 'shell',
                                options: {
                                    command: `mkdir -p .spur/run; v="$__evolutionLease"; [ -n "$v" ] || v=unknown; printf '%s\\n' "$v" > ".spur/run/$__runId-rsi-lease.status"`,
                                },
                            },
                        ],
                    },
                    { id: 'failed', onEnter: [{ kind: 'evolution.release', options: {} }] },
                ],
                transitions: [
                    {
                        from: 'start',
                        to: 'done',
                        guard: {
                            kind: 'shell',
                            options: { command: 'test "$__evolutionLease" = "already-running"' },
                        },
                    },
                    { from: 'start', to: 'failed', guard: { kind: 'always' } },
                ],
            } as StateMachineWorkflowDef;
            const result = await new StateMachineDriver({
                host,
                persistence: new MemoryWorkflowPersistenceAdapter(),
            }).run(definition, { runId: 'run-blocked', workdir: dir, vars: { __runId: 'run-blocked' } });
            expect(result).toMatchObject({ status: 'done', finalState: 'done', transitionsTaken: 1 });
            expect(readFileSync(join(dir, '.spur/run/run-blocked-rsi-lease.status'), 'utf-8')).toBe(
                'already-running\n',
            );
        } finally {
            await adapter.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the cycle action skips as evolution-not-configured even when evolution deps are present', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        try {
            const result = await new EvolutionCycleActionRunner({
                getDb: async () => adapter,
                maxWallClockMsPerCycle: () => 60_000,
            }).execute({}, context('run-c'));
            expect(result).toMatchObject({
                ok: true,
                data: { skipped: 'evolution-not-configured' },
                setVars: { __rsiStopReason: 'not-configured' },
            });
        } finally {
            await adapter.close();
        }
    });

    test('the settle action counts outcomes by settlement', async () => {
        const result = await new EvolutionCanarySettleActionRunner({
            settleCanaries: async () =>
                [
                    { record: { settlement: 'reverted' }, restored: true },
                    { record: { settlement: 'promoted' }, restored: false },
                ] as never,
        }).execute();
        expect(result).toMatchObject({ ok: true, data: { settled: 2, reverted: 1, promoted: 1 } });
    });
});

describe('evolution.daily-attribution runner (1621 R3/R4)', () => {
    const TZ = 'America/Los_Angeles';
    function report(day: string, key: string): string {
        return [
            '---',
            'identity:',
            '  contractVersion: "1"',
            '  mode: daily',
            `  date: "${day}"`,
            `  timezone: ${TZ}`,
            '  bounds:',
            `    since: ${day}T00:00:00.000-08:00`,
            `    until: ${day}T23:59:59.999-08:00`,
            '  sources:',
            'windowState: "closed"',
            'generatedAt: "2026-12-18T23:00:00.000Z"',
            'validatedAt: "2026-12-18T23:05:00.000Z"',
            'artifactDigest: "abc"',
            'runId: "run-1"',
            'coverage:',
            '---',
            '',
            '# History anatomy report',
            '',
            '## Findings',
            '',
            `- \`key\`: \`${key}\``,
        ].join('\n');
    }

    test('missing report path, unconfigured evolution and unreadable report skip without failing', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-attribution-runner-'));
        try {
            const ctx = {
                runId: 'run-1',
                stateOrNodeId: 'publish',
                workdir: root,
                vars: {},
                env: {},
            } as unknown as ActionRunContext;
            const unconfigured = await new EvolutionDailyAttributionActionRunner().execute(
                { reportPath: 'docs/report/x.md' },
                ctx,
            );
            expect(unconfigured.data).toEqual({ skipped: 'evolution-not-configured', diagnostics: [] });

            const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(adapter);
            const configured = new EvolutionDailyAttributionActionRunner({ getDb: async () => adapter });
            const noPath = await configured.execute({}, ctx);
            expect((noPath.data as Record<string, unknown>).skipped).toBe('report-path-missing');
            const unreadable = await configured.execute({ reportPath: 'docs/report/missing.md' }, ctx);
            expect((unreadable.data as Record<string, unknown>).skipped).toBe('report-unreadable');
            expect(((unreadable.data as Record<string, unknown>).diagnostics as string[])[0]).toMatch(
                /^report-unreadable:/,
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a validated daily report records the observation through the real sqlite ledger', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-attribution-runner-ok-'));
        try {
            mkdirSync(join(root, 'docs', 'report'), { recursive: true });
            writeFileSync(
                join(root, 'docs', 'report', '2026-12-17-history-anatomy.md'),
                report('2026-12-17', 'workflow:agents-md:navigation'),
            );
            const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(adapter);
            const ctx = {
                runId: 'run-2',
                stateOrNodeId: 'publish',
                workdir: root,
                vars: {},
                env: {},
            } as unknown as ActionRunContext;
            const runner = new EvolutionDailyAttributionActionRunner({
                getDb: async () => adapter,
                now: () => new Date('2026-12-18T23:00:00.000Z'),
            });
            const result = await runner.execute({ reportPath: 'docs/report/2026-12-17-history-anatomy.md' }, ctx);
            expect(result.ok).toBe(true);
            const data = result.data as Record<string, unknown>;
            expect(data.observation).toEqual({ recorded: true, day: '2026-12-17', findingKeys: 1 });
            expect(data.attributions).toEqual([]);
            expect(data.diagnostics).toEqual([]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a failing database open degrades to an attribution-failed advisory', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-attribution-runner-fail-'));
        try {
            writeFileSync(join(root, 'report.md'), report('2026-12-17', 'workflow:agents-md:navigation'));
            const ctx = {
                runId: 'run-3',
                stateOrNodeId: 'publish',
                workdir: root,
                vars: {},
                env: {},
            } as unknown as ActionRunContext;
            const runner = new EvolutionDailyAttributionActionRunner({
                getDb: async () => {
                    throw new Error('db locked');
                },
            });
            const result = await runner.execute({ reportPath: 'report.md' }, ctx);
            expect(result.ok).toBe(true);
            const data = result.data as Record<string, unknown>;
            expect(data.skipped).toBe('attribution-failed');
            expect((data.diagnostics as string[])[0]).toContain('db locked');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
