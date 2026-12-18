import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { HitlResponder, StateMachineWorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import { capture, openWatch } from '../../src/evolution/snapshot';
import type { AgentService } from '../../src/services/agent-service';
import { EvolutionService } from '../../src/services/evolution-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';

test('the engine factory emits evolution.promoted through the canonical event bus', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spur-engine-evolution-'));
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const emitted: { name: string; payload: unknown }[] = [];
    try {
        mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
        const target = '.spur/context/learnings.md';
        writeFileSync(join(dir, target), 'original\n');
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(adapter),
            trials: new EvolutionTrialDao(adapter),
        });
        const ingested = await evolution.ingestProposals([
            {
                source: 'history-anatomy',
                findingKey: 'factory:canary',
                targetSurface: 'code',
                targetPath: target,
                autonomyTier: 1,
                hypothesis: 'emit through factory',
                expectedDelta: {},
            },
        ]);
        const proposalId = ingested.inserted[0]?.id;
        if (proposalId === undefined) throw new Error('ingest returned no id');
        capture({ projectRoot: dir, trialId: proposalId, proposalId, targetPath: target });
        openWatch(dir, proposalId, {
            proposalId,
            trialId: proposalId,
            targetPath: target,
            baselineMetrics: {},
            windowRuns: 5,
            windowExpiresAt: '2026-11-28T00:00:00.000Z',
            promotedAt: '2026-11-27T00:00:00.000Z',
        });

        const ctx = {
            cwd: dir,
            getDb: async () => adapter,
            agentService: () => ({ runTraced: async () => ({ exitCode: 0, stdout: '' }) }) as unknown as AgentService,
            ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
            hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }) as unknown as HitlResponder,
            events: () => ({
                emit: async (name: string, payload: unknown) => {
                    emitted.push({ name, payload });
                },
            }),
        } as unknown as WorkflowAppServiceContext;
        const engine = await new WorkflowEngineFactory(ctx).createEngineService();
        // 1609 R1: the shipped rsi-loop definition is retired; the factory canary slice it
        // exercised is the settlement action alone on a two-state graph.
        const definition = {
            kind: 'state-machine',
            name: 'evolution-canary-fixture',
            initialState: 'settle',
            terminalStates: ['done'],
            states: [{ id: 'settle', onEnter: [{ kind: 'evolution.canary-settle', options: {} }] }, { id: 'done' }],
            transitions: [{ from: 'settle', to: 'done', guard: { kind: 'always' } }],
        } as StateMachineWorkflowDef;
        const result = await engine.run(definition, {
            runId: 'factory-canary',
            workdir: dir,
            vars: { __runId: 'factory-canary' },
        });
        expect(result).toMatchObject({ status: 'done', finalState: 'done' });
        expect(emitted.map((event) => event.name)).toContain('evolution.promoted');
    } finally {
        await adapter.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
