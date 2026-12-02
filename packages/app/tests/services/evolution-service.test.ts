import { describe, expect, test } from 'bun:test';
import {
    applyCliMigrations,
    EvolutionProposalDao,
    type EvolutionProposalRow,
    EvolutionTrialDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    EvolutionNotFoundError,
    EvolutionService,
    EvolutionValidationError,
    evolutionProposalInputSchema,
    normalizeHypothesis,
} from '../../src/services/evolution-service';

const NOW = new Date('2026-11-29T00:00:00.000Z');

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        source: 'history-anatomy',
        findingKey: 'gate-red:0042',
        targetSurface: 'workflow',
        targetPath: 'packages/app/src/services/gate-x.ts',
        autonomyTier: 1,
        hypothesis: 'Raising the gate timeout removes the red gate',
        expectedDelta: { gateFailureRate: -0.1 },
        evidenceRef: 'docs/report/2026-11-29-history-anatomy.md',
        ...overrides,
    };
}

async function setup() {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const proposals = new EvolutionProposalDao(adapter);
    const trials = new EvolutionTrialDao(adapter);
    return {
        service: new EvolutionService({ proposals, trials }),
        proposals,
        trials,
        close: () => adapter.close(),
    };
}

/** Ingest one proposal and immediately reject it, so the target carries negative memory. */
async function seedNegative(service: EvolutionService, hypothesis = 'the failing hypothesis') {
    const ingested = await service.ingestProposals([proposal({ hypothesis })], { now: NOW });
    const row = ingested.inserted[0] as EvolutionProposalRow;
    await service.recordTrial({
        proposalId: row.id,
        outcome: 'rejected',
        measuredDelta: { gateFailureRate: 0.01 },
        rootCause: 'no measurable delta',
        now: NOW,
    });
    return row;
}

/** Ingest one proposal on a second target and promote it, so the ledger carries positive memory. */
async function seedPositive(service: EvolutionService, hypothesis = 'the winning hypothesis') {
    const ingested = await service.ingestProposals(
        [
            proposal({
                findingKey: 'gate-red:0099',
                targetSurface: 'skill',
                targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
                hypothesis,
            }),
        ],
        { now: NOW },
    );
    const row = ingested.inserted[0] as EvolutionProposalRow;
    await service.recordTrial({
        proposalId: row.id,
        outcome: 'promoted',
        measuredDelta: { verifiedWithoutCorrectionRate: 0.2 },
        now: NOW,
    });
    return row;
}

describe('evolutionProposalInputSchema (1491 R1/R8)', () => {
    test('accepts every source, including I624’s aggregator', () => {
        for (const source of [
            'history-anatomy',
            'workflow-profile',
            'rule-trace',
            'decision-reliability',
            'spur-doctor',
            'canary-rollback',
            'cross-project-aggregator',
        ]) {
            expect(evolutionProposalInputSchema.safeParse(proposal({ source })).success).toBe(true);
        }
    });

    test('rejects a tier outside 0..3, an empty hypothesis and an unknown surface', () => {
        expect(evolutionProposalInputSchema.safeParse(proposal({ autonomyTier: 4 })).success).toBe(false);
        expect(evolutionProposalInputSchema.safeParse(proposal({ hypothesis: '   ' })).success).toBe(false);
        expect(evolutionProposalInputSchema.safeParse(proposal({ targetSurface: 'database' })).success).toBe(false);
        expect(evolutionProposalInputSchema.safeParse(proposal({ findingKey: '' })).success).toBe(false);
    });
});

describe('EvolutionService.ingestProposals (1491 R5/R6)', () => {
    test('persists a valid proposal as queued with its expected delta', async () => {
        const { service, proposals, close } = await setup();
        const result = await service.ingestProposals([proposal()], { now: NOW });

        expect(result.inserted).toHaveLength(1);
        expect(result.updated).toHaveLength(0);
        expect(result.suppressed).toHaveLength(0);
        const [row] = await proposals.list();
        expect(row?.status).toBe('queued');
        expect(row?.autonomy_tier).toBe(1);
        expect(JSON.parse(row?.expected_delta_json ?? '{}')).toEqual({ gateFailureRate: -0.1 });
        close();
    });

    test('AC6: re-ingesting the same payload updates in place and refreshes updatedAt', async () => {
        const { service, proposals, close } = await setup();
        const first = await service.ingestProposals([proposal()], { now: NOW });
        const later = new Date('2026-11-29T03:00:00.000Z');
        const second = await service.ingestProposals([proposal({ evidenceRef: 'docs/report/2026-11-29-second.md' })], {
            now: later,
        });

        expect(second.inserted).toHaveLength(0);
        expect(second.updated).toHaveLength(1);
        expect(second.updated[0]?.id).toBe(first.inserted[0]?.id);
        const rows = await proposals.list();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.updated_at).toBe(later.toISOString());
        expect(rows[0]?.evidence_ref).toBe('docs/report/2026-11-29-second.md');
        close();
    });

    test('AC4/AC7: one invalid item among valid ones throws and writes zero rows', async () => {
        const { service, proposals, close } = await setup();
        await expect(
            service.ingestProposals([proposal(), proposal({ findingKey: 'other', autonomyTier: 9 })], { now: NOW }),
        ).rejects.toBeInstanceOf(EvolutionValidationError);
        await expect(service.ingestProposals([{ findingKey: '' }], { now: NOW })).rejects.toThrow(/proposal 0:/);

        expect(await proposals.list()).toHaveLength(0);
        close();
    });

    test('AC2: an active cooldown suppresses a fresh proposal as sim-cooldown', async () => {
        const { service, proposals, close } = await setup();
        const rejected = await seedNegative(service, 'the failing hypothesis');

        await service.recordTrial({
            proposalId: rejected.id,
            outcome: 'reverted',
            measuredDelta: { gateFailureRate: 0.02 },
            rootCause: 'regressed p95',
            cooldownHours: 24,
            now: NOW,
        });

        const result = await service.ingestProposals([proposal({ hypothesis: 'a brand new idea' })], { now: NOW });
        expect(result.inserted).toHaveLength(0);
        expect(result.suppressed).toEqual([
            { findingKey: 'gate-red:0042', targetPath: 'packages/app/src/services/gate-x.ts', reason: 'sim-cooldown' },
        ]);
        expect(await proposals.findActive('gate-red:0042', 'packages/app/src/services/gate-x.ts')).toBeNull();
        close();
    });

    test('AC2: a verbatim retry of a failed hypothesis is sim-repeat-negative', async () => {
        const { service, close } = await setup();
        await seedNegative(service, 'Add a retry around the gate');

        const result = await service.ingestProposals([proposal({ hypothesis: '  add a   retry around the GATE ' })], {
            now: NOW,
        });
        expect(result.suppressed.map((item) => item.reason)).toEqual(['sim-repeat-negative']);
        close();
    });

    test('overrideHypothesis clears suppression only for a hypothesis that never failed', async () => {
        const { service, close } = await setup();
        await seedNegative(service, 'Add a retry around the gate');

        const same = await service.ingestProposals(
            [proposal({ hypothesis: 'Add a retry around the gate', overrideHypothesis: true })],
            { now: NOW },
        );
        expect(same.suppressed.map((item) => item.reason)).toEqual(['sim-repeat-negative']);

        const distinct = await service.ingestProposals(
            [proposal({ hypothesis: 'Widen the gate budget instead', overrideHypothesis: true })],
            { now: NOW },
        );
        expect(distinct.inserted).toHaveLength(1);
        close();
    });

    test('AC5: after the cooldown expires a fresh hypothesis is accepted again', async () => {
        const { service, proposals, close } = await setup();
        const rejected = await seedNegative(service, 'the failing hypothesis');
        await service.recordTrial({
            proposalId: rejected.id,
            outcome: 'reverted',
            measuredDelta: {},
            rootCause: 'regressed',
            cooldownHours: 1,
            now: NOW,
        });

        const after = new Date('2026-11-29T02:00:00.000Z');
        const result = await service.ingestProposals([proposal({ hypothesis: 'a different idea' })], { now: after });
        expect(result.inserted).toHaveLength(1);
        expect((await proposals.list({ statuses: ['queued'] })).length).toBeGreaterThan(0);
        close();
    });
});

describe('EvolutionService.lookupMemory (1491 R4/R7)', () => {
    test('AC5: an empty ledger returns empty lists and no cooldown', async () => {
        const { service, close } = await setup();
        expect(await service.lookupMemory({ now: NOW })).toEqual({
            positiveTrials: [],
            negativeTrials: [],
            cooldowns: [],
            cooldownActive: false,
            cooldownUntil: null,
        });
        close();
    });

    test('keyed lookup reports the cooldown window and the negative trials with root causes', async () => {
        const { service, close } = await setup();
        const rejected = await seedNegative(service, 'the failing hypothesis');
        await service.recordTrial({
            proposalId: rejected.id,
            outcome: 'rejected',
            measuredDelta: { gateFailureRate: 0.02 },
            rootCause: 'no measurable delta',
            cooldownHours: 6,
            now: NOW,
        });

        const memory = await service.lookupMemory({
            findingKey: 'gate-red:0042',
            targetPath: 'packages/app/src/services/gate-x.ts',
            now: new Date('2026-11-29T01:00:00.000Z'),
        });

        expect(memory.cooldownActive).toBe(true);
        expect(memory.cooldownUntil).toBe('2026-11-29T06:00:00.000Z');
        expect(memory.cooldowns).toEqual([
            {
                findingKey: 'gate-red:0042',
                targetPath: 'packages/app/src/services/gate-x.ts',
                cooldownUntil: '2026-11-29T06:00:00.000Z',
            },
        ]);
        expect(memory.negativeTrials).toHaveLength(2);
        expect(memory.negativeTrials[0]?.negative_root_cause).toBe('no measurable delta');
        close();
    });

    test('AC7: an unkeyed lookup lists every active cooldown and reports no keyed cooldown', async () => {
        const { service, close } = await setup();
        const rejected = await seedNegative(service);
        await service.recordTrial({
            proposalId: rejected.id,
            outcome: 'reverted',
            measuredDelta: {},
            rootCause: 'regressed',
            cooldownHours: 2,
            now: NOW,
        });

        const memory = await service.lookupMemory({ now: NOW });
        expect(memory.cooldowns).toHaveLength(1);
        expect(memory.cooldownActive).toBe(false);
        expect(memory.cooldownUntil).toBeNull();
        expect(memory.negativeTrials.length).toBeGreaterThan(0);
        close();
    });

    test('AC2 (1509): positiveTrials ride beside negativeTrials and never change suppression', async () => {
        const { service, close } = await setup();
        const won = await seedPositive(service, 'trim the redundant checklist');
        await seedNegative(service, 'the failing hypothesis');

        const memory = await service.lookupMemory({ now: NOW });
        expect(memory.positiveTrials).toHaveLength(1);
        expect(memory.positiveTrials[0]?.outcome).toBe('promoted');
        expect(memory.positiveTrials[0]?.hypothesis).toBe('trim the redundant checklist');
        expect(memory.positiveTrials[0]?.measured_delta_json).toBe('{"verifiedWithoutCorrectionRate":0.2}');
        expect(memory.negativeTrials).toHaveLength(1);
        expect(memory.cooldowns).toEqual([]);
        expect(memory.cooldownActive).toBe(false);

        const keyed = await service.lookupMemory({
            findingKey: won.finding_key,
            targetPath: won.target_path,
            now: NOW,
        });
        expect(keyed.positiveTrials.map((trial) => trial.id)).toEqual(memory.positiveTrials.map((trial) => trial.id));
        expect(keyed.negativeTrials).toHaveLength(0);

        // A promoted hypothesis is prior success, not prior failure: it must not suppress a re-proposal.
        const retried = await service.ingestProposals([proposal({ hypothesis: 'trim the redundant checklist' })], {
            now: NOW,
        });
        expect(retried.suppressed).toHaveLength(0);
        expect(retried.inserted).toHaveLength(1);
        close();
    });

    test('an expired cooldown stops being active', async () => {
        const { service, close } = await setup();
        const rejected = await seedNegative(service);
        await service.recordTrial({
            proposalId: rejected.id,
            outcome: 'reverted',
            measuredDelta: {},
            rootCause: 'regressed',
            cooldownHours: 1,
            now: NOW,
        });

        const memory = await service.lookupMemory({
            findingKey: 'gate-red:0042',
            targetPath: 'packages/app/src/services/gate-x.ts',
            now: new Date('2026-11-29T05:00:00.000Z'),
        });
        expect(memory.cooldownActive).toBe(false);
        expect(memory.cooldownUntil).toBeNull();
        expect(memory.cooldowns).toHaveLength(0);
        close();
    });
});

describe('EvolutionService.recordTrial (1491 R6)', () => {
    test('promoted moves the proposal and records the measured delta', async () => {
        const { service, close } = await setup();
        const ingested = await service.ingestProposals([proposal()], { now: NOW });
        const result = await service.recordTrial({
            proposalId: ingested.inserted[0]?.id as string,
            outcome: 'promoted',
            measuredDelta: { gateFailureRate: -0.12 },
            cooldownHours: 0,
            now: NOW,
        });

        expect(result.proposal.status).toBe('promoted');
        expect(JSON.parse(result.trial.measured_delta_json)).toEqual({ gateFailureRate: -0.12 });
        expect(result.proposal.cooldown_until).toBe('2026-11-29T00:00:00.000Z');
        close();
    });

    test('a canary trial can record promoted while the proposal stays evaluating', async () => {
        const { service, proposals, close } = await setup();
        const ingested = await service.ingestProposals([proposal()], { now: NOW });
        const result = await service.recordTrial({
            proposalId: ingested.inserted[0]?.id as string,
            outcome: 'promoted',
            proposalStatus: 'evaluating',
            measuredDelta: {},
            now: NOW,
        });

        expect(result.proposal.status).toBe('evaluating');
        expect((await proposals.findById(result.proposal.id))?.status).toBe('evaluating');
        close();
    });

    test('`error` returns the proposal to queued', async () => {
        const { service, close } = await setup();
        const ingested = await service.ingestProposals([proposal()], { now: NOW });
        const result = await service.recordTrial({
            proposalId: ingested.inserted[0]?.id as string,
            outcome: 'error',
            measuredDelta: {},
            rootCause: 'runner crashed',
            now: NOW,
        });

        expect(result.proposal.status).toBe('queued');
        expect(result.trial.negative_root_cause).toBe('runner crashed');
        close();
    });

    test('a negative outcome without a root cause is a validation error and writes nothing', async () => {
        const { service, trials, close } = await setup();
        const ingested = await service.ingestProposals([proposal()], { now: NOW });

        await expect(
            service.recordTrial({
                proposalId: ingested.inserted[0]?.id as string,
                outcome: 'rejected',
                measuredDelta: {},
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EvolutionValidationError);
        expect(await trials.listForProposal(ingested.inserted[0]?.id as string)).toHaveLength(0);
        close();
    });

    test('an unknown proposal id is a not-found error', async () => {
        const { service, close } = await setup();
        await expect(
            service.recordTrial({ proposalId: 'evp_missing', outcome: 'promoted', measuredDelta: {}, now: NOW }),
        ).rejects.toBeInstanceOf(EvolutionNotFoundError);
        close();
    });
});

describe('normalizeHypothesis', () => {
    test('trims, collapses whitespace and case-folds', () => {
        expect(normalizeHypothesis('  Add   a RETRY ')).toBe('add a retry');
    });
});
