import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
