import { z } from 'zod';
import { improvementDefaultsSchema } from './improvement';

/**
 * Improvement campaign definition + operation shapes (feature I67, task 1539; design
 * `measured-improvement-campaigns.md` §3, ADR-158).
 *
 * A campaign is DATA: it declares finite lifetime limits, an explicit target allowlist and the
 * I64 preparation binding per target. It cannot execute commands, grant adoption authority or
 * enable a scheduler, so nothing here is a capability — every field is a bound the application
 * service refuses to exceed and the domain DAO arbitrates atomically.
 *
 * Shape only: the application service performs path/symlink safety, I64 binding qualification and
 * the aggregate admission. This module never reads the filesystem or the database.
 */

/** The six campaign operations the bundled workflow exposes (design §3). */
export const IMPROVEMENT_CAMPAIGN_OPERATIONS = ['preview', 'activate', 'tick', 'pause', 'resume', 'stop'] as const;

/** One campaign operation. `preview` is the default and mutates nothing. */
export type ImprovementCampaignOperation = (typeof IMPROVEMENT_CAMPAIGN_OPERATIONS)[number];

/** Campaign lifetime states. `closed` is the only state the duplicate-activation index ignores. */
export const IMPROVEMENT_CAMPAIGN_STATUSES = ['active', 'paused', 'stopping', 'exhausted', 'closed'] as const;

/** One campaign lifetime status. */
export type ImprovementCampaignStatus = (typeof IMPROVEMENT_CAMPAIGN_STATUSES)[number];

/** Admission states (design §4). Non-`closed` admissions still own a proposal claim. */
export const IMPROVEMENT_CAMPAIGN_EXPERIMENT_STATES = [
    'reserved',
    'launching',
    'running',
    'paused',
    'interrupted',
    'awaiting-decision',
    'blocked',
    'closed',
] as const;

/** One admission state. */
export type ImprovementCampaignExperimentState = (typeof IMPROVEMENT_CAMPAIGN_EXPERIMENT_STATES)[number];

/**
 * Closed proposal-surface vocabulary a campaign may target.
 *
 * Mirrors the domain's `EvolutionTargetSurface`; the application service asserts the two lists stay
 * assignable, so a surface added on one side fails to compile on the other.
 */
export const IMPROVEMENT_CAMPAIGN_TARGET_SURFACES = [
    'rule',
    'workflow',
    'decision',
    'skill',
    'budget',
    'code',
] as const;

/** One targetable proposal surface. */
export type ImprovementCampaignTargetSurface = (typeof IMPROVEMENT_CAMPAIGN_TARGET_SURFACES)[number];

/** Ceiling for `maxReservedWallMs` and any declared child wall bound: 24 hours. */
export const IMPROVEMENT_CAMPAIGN_MAX_WALL_MS = 24 * 60 * 60 * 1000;

/** Ceiling for `lifetimeMs`: 30 days. Expiry is never extended. */
export const IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/** Grammatically safe campaign key (also safe as a path segment and a scheduler job fragment). */
export const IMPROVEMENT_CAMPAIGN_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * Finite, required lifetime limits.
 *
 * Every bound is a positive integer with a hard ceiling: an unbounded campaign is unrepresentable,
 * which is the point (ADR-158 consequence — conservative reservations may leave credits unused;
 * they can never overspend).
 */
export const improvementCampaignLimitsSchema = z
    .object({
        maxExperiments: z.number().int().min(1).max(100),
        maxCandidateAttempts: z.number().int().min(1).max(1500),
        maxReservedWallMs: z.number().int().min(1).max(IMPROVEMENT_CAMPAIGN_MAX_WALL_MS),
        lifetimeMs: z.number().int().min(1).max(IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS),
    })
    .strict();

/** Frozen aggregate limits of one campaign lifetime. */
export type ImprovementCampaignLimits = z.infer<typeof improvementCampaignLimitsSchema>;

/**
 * The pinned background executor and the child experiment's declared bounds.
 *
 * `maxAttempts`/`maxWallClockMs` are reserved whole at admission and never clamped, so a child that
 * declares more than the campaign can fit is refused instead of silently narrowed. `executor` is
 * trusted transport configuration — a host-session executor cannot run unattended and is refused at
 * activation.
 */
export const improvementCampaignChildSchema = z
    .object({
        executor: z.string().trim().min(1),
        maxAttempts: z.number().int().min(1).max(1500),
        maxWallClockMs: z.number().int().min(1).max(IMPROVEMENT_CAMPAIGN_MAX_WALL_MS),
    })
    .strict();

/** Pinned executor plus the whole-child reservation bounds. */
export type ImprovementCampaignChild = z.infer<typeof improvementCampaignChildSchema>;

/**
 * One target's complete I64 preparation request: exactly one of a bundled `profileId` or an
 * explicit `contractPath`, plus optional tunables/bindings.
 *
 * Exactly-one is enforced here rather than by a second contract resolver: the application service
 * hands the resolved request to I64's preparation seam, which owns qualification.
 */
export const improvementCampaignBindingSchema = z
    .object({
        profileId: z.string().trim().min(1).optional(),
        contractPath: z.string().trim().min(1).optional(),
        defaults: improvementDefaultsSchema.optional(),
        bindings: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()
    .refine((value) => (value.profileId === undefined) !== (value.contractPath === undefined), {
        message: 'a binding declares exactly one of profileId or contractPath',
    });

/** One target's preparation binding. */
export type ImprovementCampaignBinding = z.infer<typeof improvementCampaignBindingSchema>;

/**
 * Bounded candidate selection (design §5).
 *
 * `candidateScanLimit` bounds the retained-proposal window; a truncation is disclosed, never
 * silently widened. `proposalIds` is the optional exact-id narrowing.
 */
export const improvementCampaignProposalFilterSchema = z
    .object({
        targetSurfaces: z.array(z.enum(IMPROVEMENT_CAMPAIGN_TARGET_SURFACES)).min(1),
        proposalIds: z.array(z.string().trim().min(1)).optional(),
        candidateScanLimit: z.number().int().min(1).max(100).default(20),
    })
    .strict();

/** Bounded proposal selection settings. */
export type ImprovementCampaignProposalFilter = z.infer<typeof improvementCampaignProposalFilterSchema>;

/**
 * A v1 campaign definition.
 *
 * Strict everywhere: an unknown key (notably `maxCostUsd`, which complete mutation/evaluator cost
 * accounting cannot honour) fails the load naming its path instead of being ignored.
 */
export const improvementCampaignDefinitionSchema = z
    .object({
        schemaVersion: z.literal(1),
        campaignKey: z.string().regex(IMPROVEMENT_CAMPAIGN_KEY_PATTERN, {
            message: 'campaignKey must be a safe lowercase identifier ([a-z0-9][a-z0-9._-]{0,63})',
        }),
        targetAllowlist: z.array(z.string().trim().min(1)).min(1),
        proposalFilter: improvementCampaignProposalFilterSchema,
        bindingsByTarget: z.record(z.string().trim().min(1), improvementCampaignBindingSchema),
        limits: improvementCampaignLimitsSchema,
        child: improvementCampaignChildSchema,
    })
    .strict();

/** One validated campaign definition. */
export type ImprovementCampaignDefinition = z.infer<typeof improvementCampaignDefinitionSchema>;

/** Operation name for the bundled workflow's `operation` var. */
export const improvementCampaignOperationSchema = z.enum(IMPROVEMENT_CAMPAIGN_OPERATIONS);
