import { z } from 'zod';

/**
 * Goal-first improvement project configuration (feature I64, task 1531; design §8.1).
 *
 * Additive and opt-in: an absent `improvement` root preserves today's behavior. A declared
 * `improvement.profiles.<id>` entry pins the catalog profile version the project wants plus the
 * settings it overrides. This module owns SHAPE only — the application resolver merges
 * bundled -> merged-config -> run-override precedence and enforces the engine caps after merging
 * (never clamping), so a cap can only ever be refused with a reason, not silently narrowed here.
 */

/** The two profile kinds the frozen I64 design admits. */
export const IMPROVEMENT_PROFILE_KINDS = ['code-latency', 'structured-prompt'] as const;

/** A scenario family a profile can describe (`code-latency` / `structured-prompt`). */
export type ImprovementProfileKind = (typeof IMPROVEMENT_PROFILE_KINDS)[number];

/**
 * The measured-improvement contract tunables a profile or project setting may override.
 *
 * Deliberately closed: `metric` comes from the profile kind and `maxCostUsd` stays refused
 * (complete mutation and evaluation cost is unobservable), so neither is reachable from config.
 */
export const IMPROVEMENT_DEFAULT_KEYS = [
    'minGain',
    'repetitions',
    'maxAttempts',
    'maxWallClockMs',
    'evaluationTimeoutMs',
    'maxConsecutiveMisses',
] as const;

/** One tunable key a `defaults` block can set. */
export type ImprovementDefaultKey = (typeof IMPROVEMENT_DEFAULT_KEYS)[number];

/**
 * Partial override of the existing contract's tunables.
 *
 * Strict on purpose: an unknown or misspelled key fails the config load naming its path instead of
 * silently resolving a bundled value the operator believed they had overridden. `null` is invalid
 * (absence is expressed by omitting the key) and every count is a positive integer.
 */
export const improvementDefaultsSchema = z
    .object({
        minGain: z.number().nonnegative().optional(),
        repetitions: z.number().int().positive().optional(),
        maxAttempts: z.number().int().positive().optional(),
        maxWallClockMs: z.number().int().positive().optional(),
        evaluationTimeoutMs: z.number().int().positive().optional(),
        maxConsecutiveMisses: z.number().int().positive().optional(),
    })
    .strict();

/** Tunables a project may override; absent members keep the bundled profile value. */
export type ImprovementDefaults = z.infer<typeof improvementDefaultsSchema>;

/**
 * One project selection of a bundled profile: a pinned catalog version plus optional settings.
 *
 * `version` is required — a profile entry that does not pin a version would silently follow
 * whatever the bundled catalog ships next, which is exactly the drift the freeze forbids.
 * `bindings` stays an opaque record here because its required members are kind-specific and only
 * the resolver (which knows the catalog) can validate them.
 */
export const improvementProfileEntrySchema = z
    .object({
        version: z.number().int().positive(),
        defaults: improvementDefaultsSchema.optional(),
        bindings: z.record(z.string(), z.unknown()).optional(),
    })
    .strict();

/** One `improvement.profiles.<id>` entry. */
export type ImprovementProfileEntry = z.infer<typeof improvementProfileEntrySchema>;

/** The optional root `improvement` section, keyed by bundled profile id. */
export const improvementConfigSchema = z.object({
    profiles: z.record(z.string(), improvementProfileEntrySchema).default({}),
});

/** Merged `improvement` project settings handed to the resolver by the composition root. */
export type ImprovementConfig = z.infer<typeof improvementConfigSchema>;
