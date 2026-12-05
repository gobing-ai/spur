import { describe, expect, test } from 'bun:test';
import {
    IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS,
    IMPROVEMENT_CAMPAIGN_MAX_WALL_MS,
    type ImprovementCampaignDefinition,
    improvementCampaignDefinitionSchema,
} from '../src';

/**
 * Campaign definition shape (I67 task 1539; design §3). Every bound here is a refusal in the
 * application service, so an unbounded or over-bounded campaign must be unrepresentable.
 */

function definition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        campaignKey: 'weekly-latency',
        targetAllowlist: ['src/a.ts'],
        proposalFilter: { targetSurfaces: ['code'] },
        bindingsByTarget: { 'src/a.ts': { contractPath: 'contracts/a.json' } },
        limits: { maxExperiments: 3, maxCandidateAttempts: 120, maxReservedWallMs: 60_000, lifetimeMs: 3_600_000 },
        child: { executor: 'claude', maxAttempts: 20, maxWallClockMs: 30_000 },
        ...overrides,
    };
}

function parsed(overrides: Record<string, unknown> = {}): ImprovementCampaignDefinition {
    return improvementCampaignDefinitionSchema.parse(definition(overrides));
}

describe('improvementCampaignDefinitionSchema', () => {
    test('accepts a complete bounded definition and defaults the candidate scan limit', () => {
        const result = parsed();
        expect(result.proposalFilter.candidateScanLimit).toBe(20);
        expect(result.bindingsByTarget['src/a.ts']).toEqual({ contractPath: 'contracts/a.json' });
    });

    test('a total-cost cap is refused because complete cost is unobservable', () => {
        const withCost = improvementCampaignDefinitionSchema.safeParse(
            definition({ limits: { ...(definition().limits as object), maxCostUsd: 5 } }),
        );
        expect(withCost.success).toBe(false);
    });

    test('every limit is required, positive and ceiling-bounded', () => {
        expect(improvementCampaignDefinitionSchema.safeParse(definition({ limits: {} })).success).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(
                definition({
                    limits: { maxExperiments: 0, maxCandidateAttempts: 1, maxReservedWallMs: 1, lifetimeMs: 1 },
                }),
            ).success,
        ).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(
                definition({
                    limits: {
                        maxExperiments: 101,
                        maxCandidateAttempts: 1,
                        maxReservedWallMs: 1,
                        lifetimeMs: 1,
                    },
                }),
            ).success,
        ).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(
                definition({
                    limits: {
                        maxExperiments: 1,
                        maxCandidateAttempts: 1,
                        maxReservedWallMs: IMPROVEMENT_CAMPAIGN_MAX_WALL_MS + 1,
                        lifetimeMs: IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS,
                    },
                }),
            ).success,
        ).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(
                definition({
                    limits: {
                        maxExperiments: 1,
                        maxCandidateAttempts: 1,
                        maxReservedWallMs: 1,
                        lifetimeMs: IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS + 1,
                    },
                }),
            ).success,
        ).toBe(false);
    });

    test('a binding declares exactly one of profileId or contractPath', () => {
        const both = improvementCampaignDefinitionSchema.safeParse(
            definition({
                bindingsByTarget: { 'src/a.ts': { profileId: 'code-latency', contractPath: 'contracts/a.json' } },
            }),
        );
        const neither = improvementCampaignDefinitionSchema.safeParse(
            definition({ bindingsByTarget: { 'src/a.ts': {} } }),
        );
        expect(both.success).toBe(false);
        expect(neither.success).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.parse(
                definition({ bindingsByTarget: { 'src/a.ts': { profileId: 'code-latency' } } }),
            ).bindingsByTarget['src/a.ts'],
        ).toEqual({ profileId: 'code-latency' });
    });

    test('a campaign key must be path-safe and lowercase', () => {
        for (const campaignKey of ['Weekly', '../x', 'a/b', '', 'a'.repeat(65)]) {
            expect(improvementCampaignDefinitionSchema.safeParse(definition({ campaignKey })).success).toBe(false);
        }
        expect(parsed({ campaignKey: 'a.b_c-1' }).campaignKey).toBe('a.b_c-1');
    });

    test('at least one allowlisted target and one target surface are required', () => {
        expect(improvementCampaignDefinitionSchema.safeParse(definition({ targetAllowlist: [] })).success).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(definition({ proposalFilter: { targetSurfaces: [] } }))
                .success,
        ).toBe(false);
        expect(
            improvementCampaignDefinitionSchema.safeParse(
                definition({ proposalFilter: { targetSurfaces: ['nonsense'] } }),
            ).success,
        ).toBe(false);
    });

    test('an unknown key fails the load instead of being ignored', () => {
        expect(improvementCampaignDefinitionSchema.safeParse(definition({ scheduler: 'on' })).success).toBe(false);
        expect(improvementCampaignDefinitionSchema.safeParse(definition({ schemaVersion: 2 })).success).toBe(false);
    });
});
