import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import type { RatchetCaps } from '../../../src/evolution/ratchet-runner';
import { RsiLoopService } from '../../../src/evolution/rsi-loop-service';
import {
    EvolutionCanarySettleActionRunner,
    EvolutionCycleActionRunner,
    EvolutionLeaseActionRunner,
    EvolutionReleaseActionRunner,
} from '../../../src/workflow/actions/evolution';

/**
 * RSI loop builtins (feature I623 R4/R5/AC3).
 *
 * Each action is a thin adapter over a service, so the failure modes are about honesty: a host with
 * no evolution stack must report `skipped` rather than throw, a held lease must end the run, and the
 * release step must never fail the closing path.
 */
const CAPS: RatchetCaps = {
    maxTrialsPerCycle: 2,
    maxCostUsdPerCycle: 1,
    maxWallClockMsPerCycle: 60_000,
    cooldownHours: 72,
    canaryWindowRuns: 5,
    canaryWindowHours: 48,
    tier2Pr: false,
};

const context = (runId: string): ActionRunContext =>
    ({
        runId,
        stateOrNodeId: 'start',
        vars: {},
        env: {},
    }) as unknown as ActionRunContext;

describe('evolution builtins (I623 R4)', () => {
    test('an unconfigured host reports skipped instead of failing any step', async () => {
        expect(await new EvolutionLeaseActionRunner({}).execute({}, context('r1'))).toMatchObject({
            ok: true,
            data: { skipped: 'evolution-not-configured' },
        });
        expect(await new EvolutionCycleActionRunner({}).execute({}, context('r1'))).toMatchObject({
            ok: true,
            data: { skipped: 'evolution-not-configured' },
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
            const deps = { getDb: async () => adapter, caps: () => CAPS };
            expect(await new EvolutionLeaseActionRunner(deps).execute({}, context('run-a'))).toMatchObject({
                ok: true,
                data: { admitted: true },
                setVars: { __evolutionLease: 'admitted' },
            });
            const second = await new EvolutionLeaseActionRunner(deps).execute({}, context('run-b'));
            expect(second).toMatchObject({
                ok: true,
                terminal: true,
                data: { admitted: false, reason: 'already-running' },
                setVars: { __evolutionLease: 'already-running' },
            });
            expect(await new EvolutionReleaseActionRunner(deps).execute({}, context('run-a'))).toMatchObject({
                ok: true,
                data: { released: true },
            });
        } finally {
            await adapter.close();
        }
    });

    test('the cycle action reports the summary counters and sets the summary vars', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rsi-builtin-'));
        try {
            const service = new RsiLoopService({
                projectRoot: dir,
                candidates: async () => [],
                isSuppressed: async () => false,
                runTrial: async () => {
                    throw new Error('no trial should run for an empty queue');
                },
                now: () => new Date('2026-11-29T05:30:00.000Z'),
            });
            const result = await new EvolutionCycleActionRunner({
                loopService: () => service,
                caps: () => CAPS,
            }).execute({}, context('run-c'));
            expect(result).toMatchObject({
                ok: true,
                data: { trials: 0, stopReason: 'queue-empty', remaining: 0 },
                setVars: { __rsiStopReason: 'queue-empty', __rsiTrials: '0' },
            });
        } finally {
            rmSync(dir, { recursive: true, force: true });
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
