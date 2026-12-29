import { describe, expect, test } from 'bun:test';
import { AgentConfigSchema, type RoutingPolicy } from '@gobing-ai/spur-config';
import {
    chooseStageTier,
    decideQuota,
    isRoutingStage,
    nearQuotaReset,
    nextTierAbove,
    resolveStageTier,
    routingActive,
    tierLadderFromFloor,
} from '../../src/services/stage-routing';

const policy = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;

describe('stage-routing (1736)', () => {
    test('resolveStageTier: design scope, implement complexity, verify priority and repair count', () => {
        expect(resolveStageTier(policy, { stage: 'design', scope: 'feature' })).toBe('capable-3');
        expect(resolveStageTier(policy, { stage: 'design', scope: 'task' })).toBe('capable-2');
        expect(resolveStageTier(policy, { stage: 'implement', complexity: 'simple' })).toBe('standard');
        expect(resolveStageTier(policy, { stage: 'implement' })).toBe('capable-1');
        expect(resolveStageTier(policy, { stage: 'implement', complexity: 'complex' })).toBe('capable-2');
        expect(resolveStageTier(policy, { stage: 'verify', priority: 'P0' })).toBe('capable-3');
        expect(resolveStageTier(policy, { stage: 'verify', priority: 'P1' })).toBe('capable-3');
        expect(resolveStageTier(policy, { stage: 'verify', priority: 'P3' })).toBe('capable-2');
        expect(resolveStageTier(policy, { stage: 'repair', coderTier: 'standard', repairs: 1 })).toBe('standard');
        expect(resolveStageTier(policy, { stage: 'repair', coderTier: 'standard', repairs: 2 })).toBe('capable-2');
        expect(resolveStageTier(policy, { stage: 'repair', coderTier: 'capable-3', repairs: 2 })).toBe('capable-3');
    });

    test('chooseStageTier precedence: pin > routing policy > role tier > stage seed', () => {
        const request = { stage: 'implement' as const, complexity: 'complex' as const };
        expect(chooseStageTier({ pinTier: 'cheap', policy, request, roleTier: 'standard', seedTier: 'cheap' })).toBe(
            'cheap',
        );
        expect(chooseStageTier({ policy, request, roleTier: 'standard', seedTier: 'cheap' })).toBe('capable-2');
        const off: RoutingPolicy = { ...policy, enabled: false };
        expect(chooseStageTier({ policy: off, request, roleTier: 'standard', seedTier: 'cheap' })).toBe('standard');
        expect(chooseStageTier({ request, seedTier: 'cheap' })).toBe('cheap');
    });

    test('routingActive, isRoutingStage and the ladder helpers', () => {
        expect(routingActive(undefined)).toBe(false);
        expect(routingActive({ ...policy, enabled: false })).toBe(false);
        expect(routingActive(policy)).toBe(true);
        expect(isRoutingStage('verify')).toBe(true);
        expect(isRoutingStage('ship')).toBe(false);
        expect(tierLadderFromFloor('capable-1')).toEqual(['capable-1', 'capable-2', 'capable-3']);
        expect(nextTierAbove('standard')).toBe('capable-1');
        expect(nextTierAbove(undefined)).toBeUndefined();
        expect(nextTierAbove('capable-3')).toBeUndefined();
    });
});

describe('decideQuota (1740 §3.6)', () => {
    const now = new Date('2026-12-28T12:00:00.000Z');
    const soon = '2026-12-28T12:30:00.000Z';
    const far = '2026-12-28T15:00:00.000Z';
    const past = '2026-12-28T11:00:00.000Z';

    test('important coding (P0/P1) climbs while the batch cap has room', () => {
        for (const priority of ['P0', 'P1']) {
            expect(
                decideQuota(policy, {
                    request: { stage: 'implement', priority },
                    higherTierAvailable: true,
                    climbsUsed: 0,
                    now,
                }).action,
            ).toBe('climb');
        }
    });

    test('lower-priority coding waits for a near reset, else climbs within the cap, else asks', () => {
        expect(
            decideQuota(policy, {
                request: { stage: 'implement', priority: 'P2' },
                higherTierAvailable: true,
                resetsAt: soon,
                climbsUsed: 0,
                now,
            }),
        ).toMatchObject({ action: 'wait', until: soon });
        expect(
            decideQuota(policy, {
                request: { stage: 'implement', priority: 'P2' },
                higherTierAvailable: true,
                resetsAt: far,
                climbsUsed: 0,
                now,
            }).action,
        ).toBe('climb');
        expect(
            decideQuota(policy, {
                request: { stage: 'implement', priority: 'P2' },
                higherTierAvailable: true,
                resetsAt: past,
                climbsUsed: 3,
                now,
            }).action,
        ).toBe('ask');
    });

    test('design and verify climb to a higher tier; never go lower; wait or ask at the cap', () => {
        expect(
            decideQuota(policy, {
                request: { stage: 'verify', priority: 'P2' },
                higherTierAvailable: true,
                climbsUsed: 0,
                now,
            }).action,
        ).toBe('climb');
        expect(
            decideQuota(policy, {
                request: { stage: 'design' },
                higherTierAvailable: false,
                resetsAt: soon,
                climbsUsed: 0,
                now,
            }),
        ).toMatchObject({ action: 'wait', until: soon });
        expect(
            decideQuota(policy, {
                request: { stage: 'design' },
                higherTierAvailable: true,
                climbsUsed: 3,
                now,
            }).action,
        ).toBe('ask');
    });

    test('the cap counts every climb, including design and verify', () => {
        expect(
            decideQuota(policy, {
                request: { stage: 'implement', priority: 'P0' },
                higherTierAvailable: true,
                climbsUsed: 3,
                now,
            }).action,
        ).toBe('ask');
    });

    test('nearQuotaReset accepts only a future reset within the window', () => {
        expect(nearQuotaReset(soon, now, 60)).toBe(soon);
        expect(nearQuotaReset(past, now, 60)).toBeUndefined();
        expect(nearQuotaReset(far, now, 60)).toBeUndefined();
        expect(nearQuotaReset(undefined, now, 60)).toBeUndefined();
        expect(nearQuotaReset('not-a-date', now, 60)).toBeUndefined();
    });
});
