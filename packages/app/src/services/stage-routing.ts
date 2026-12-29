/**
 * Stage-tier routing policy (feature B22, task 1736): one pure function decides
 * a stage's capability tier floor from the operator-owned `agent.routing` block.
 * No I/O, no resolver election — the existing resolver still elects the cheapest
 * executor at or above the floor.
 */
import { EXECUTOR_CAPABILITY_TIERS, type RoutingPolicy } from '@gobing-ai/spur-config';
import { type CapabilityTier, effectiveTaskComplexity, type TaskComplexity, TIER_RANK } from '@gobing-ai/spur-domain';

/** Stages the routing policy knows (design §4). */
export const ROUTING_STAGES = ['design', 'implement', 'verify', 'repair'] as const;

/** One of the routing policy's stage names. */
export type RoutingStage = (typeof ROUTING_STAGES)[number];

/** True when `value` is a stage the routing policy knows. */
export function isRoutingStage(value: string): value is RoutingStage {
    return (ROUTING_STAGES as readonly string[]).includes(value);
}

/** What the caller knows about the dispatch being routed (design §4 StageRequest). */
export interface StageRequest {
    stage: RoutingStage;
    scope?: 'feature' | 'task';
    complexity?: TaskComplexity;
    priority?: string;
    repairs?: number;
    coderTier?: CapabilityTier;
}

/** True when the policy block is present and not switched off. */
export function routingActive(policy: RoutingPolicy | undefined): policy is RoutingPolicy {
    return policy !== undefined && policy.enabled === true;
}

/** The tier the routing policy alone assigns to a stage request (design §3.1, §4). */
export function resolveStageTier(policy: RoutingPolicy, request: StageRequest): CapabilityTier {
    switch (request.stage) {
        case 'design':
            return request.scope === 'feature' ? policy.design.feature : policy.design.task;
        case 'implement':
            return policy.implement[effectiveTaskComplexity(request.complexity).complexity];
        case 'verify':
            if (request.priority === 'P0') return policy.verify.P0;
            if (request.priority === 'P1') return policy.verify.P1;
            return policy.verify.default;
        case 'repair': {
            const coder = request.coderTier ?? policy.implement.normal;
            const repairs = request.repairs ?? 0;
            if (repairs <= policy.repair.same_tier) return coder;
            return TIER_RANK[policy.repair.then] > TIER_RANK[coder] ? policy.repair.then : coder;
        }
    }
}

/**
 * Full precedence, first match wins (R3): explicit pin; routing policy; role tier;
 * stage seed. An inactive policy falls through to the legacy role/seed values.
 */
export function chooseStageTier(input: {
    pinTier?: CapabilityTier;
    policy?: RoutingPolicy;
    request: StageRequest;
    roleTier?: CapabilityTier;
    seedTier?: CapabilityTier;
}): CapabilityTier | undefined {
    if (input.pinTier !== undefined) return input.pinTier;
    if (routingActive(input.policy)) return resolveStageTier(input.policy, input.request);
    return input.roleTier ?? input.seedTier;
}

/** The ladder a routed floor implies for retries: that tier, then each higher tier. */
export function tierLadderFromFloor(floor: CapabilityTier): CapabilityTier[] {
    const start = EXECUTOR_CAPABILITY_TIERS.indexOf(floor);
    if (start === -1) return [floor];
    return [...EXECUTOR_CAPABILITY_TIERS.slice(start)] as CapabilityTier[];
}

/** The next tier above `current` on the executor ladder, or undefined at the top. */
export function nextTierAbove(current: CapabilityTier | undefined): CapabilityTier | undefined {
    if (current === undefined) return undefined;
    const index = EXECUTOR_CAPABILITY_TIERS.indexOf(current);
    if (index === -1 || index + 1 >= EXECUTOR_CAPABILITY_TIERS.length) return undefined;
    return EXECUTOR_CAPABILITY_TIERS[index + 1] as CapabilityTier;
}

/** The quota decision for one exhausted dispatch (design §3.6). */
export type QuotaAction = 'climb' | 'wait' | 'ask';

/** Result of {@link decideQuota}. */
export interface QuotaDecision {
    action: QuotaAction;
    reason: string;
    /** Set for `wait`: the UTC reset time the run resumes at. */
    until?: string;
}

/** The earliest valid future reset within `maxMinutes`, or undefined when unknown / too far / past. */
export function nearQuotaReset(resetsAt: string | undefined, now: Date, maxMinutes: number): string | undefined {
    if (resetsAt === undefined || resetsAt === '') return undefined;
    const at = new Date(resetsAt);
    if (Number.isNaN(at.getTime())) return undefined;
    const delta = at.getTime() - now.getTime();
    if (delta <= 0 || delta > maxMinutes * 60_000) return undefined;
    return at.toISOString();
}

/**
 * 1740 §3.6 decision table: given a confirmed quota exhaustion and the routing policy,
 * decide whether to climb, wait for a near reset, or ask the operator. Pure.
 *
 * - `quota.climb` priorities in coding (implement/repair) climb while the batch cap has room.
 * - Other coding priorities wait for a near reset, else climb within the cap.
 * - Design and verification climb when a higher tier exists; otherwise wait or ask and never
 *   go lower (the resolver never dispatches below the floor).
 * - At the cap or with no higher tier: wait for a near reset, else ask.
 */
export function decideQuota(
    policy: RoutingPolicy,
    input: {
        request: StageRequest;
        higherTierAvailable: boolean;
        resetsAt?: string;
        climbsUsed: number;
        now: Date;
    },
): QuotaDecision {
    const maxClimbs = policy.quota.max_climbs;
    const capUsed = input.climbsUsed >= maxClimbs;
    const canClimb = !capUsed && input.higherTierAvailable;
    const exhaustion = capUsed
        ? `batch climb cap reached (${input.climbsUsed}/${maxClimbs})`
        : 'no higher tier available';
    const reset = nearQuotaReset(input.resetsAt, input.now, policy.quota.max_wait_minutes);
    const coding = input.request.stage === 'implement' || input.request.stage === 'repair';
    const climbsNow =
        coding &&
        input.request.priority !== undefined &&
        (policy.quota.climb as readonly string[]).includes(input.request.priority);
    if (canClimb && climbsNow) {
        return {
            action: 'climb',
            reason: `quota exhausted at ${input.request.stage}; priority ${input.request.priority} climbs within the batch cap`,
        };
    }
    if (!coding) {
        if (canClimb) {
            return {
                action: 'climb',
                reason: `${input.request.stage} uses a higher tier and never dispatches below its floor`,
            };
        }
        return reset !== undefined
            ? { action: 'wait', reason: `${exhaustion}; waiting for the quota reset`, until: reset }
            : { action: 'ask', reason: `${exhaustion} and no near reset; operator must wait or change the config` };
    }
    if (reset !== undefined) {
        return { action: 'wait', reason: 'waiting for a near quota reset before climbing', until: reset };
    }
    if (canClimb) {
        return { action: 'climb', reason: 'no near reset known; climbing within the batch cap' };
    }
    return { action: 'ask', reason: `${exhaustion} and no near reset; operator must wait or change the config` };
}
