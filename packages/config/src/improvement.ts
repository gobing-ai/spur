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

/** The profile kinds the measured-improvement catalog admits. */
export const IMPROVEMENT_PROFILE_KINDS = [
    'code-latency',
    'structured-prompt',
    'code-peak-rss',
    'loaded-skill-behavior',
] as const;

/** A scenario family a profile can describe (`code-latency` / `structured-prompt` / `code-peak-rss` / `loaded-skill-behavior`). */
export type ImprovementProfileKind = (typeof IMPROVEMENT_PROFILE_KINDS)[number];

/**
 * The three frozen calibration modules a `code-peak-rss` workload must declare (design §4.1).
 *
 * They live in config because they are frozen binding policy: the resolver hashes them and the
 * adapter runs them on every invocation, so a workload without all three cannot be qualified.
 */
export interface ImprovementRssControlPaths {
    low: string;
    high: string;
    wrong: string;
}

/**
 * One declared skill manifest for a `loaded-skill-behavior` experiment (design §4.2).
 *
 * `entry` is the skill's main instruction file and `files` is the COMPLETE declared set (entry
 * included). Nothing is inferred from an installed skill name: an unlisted file is out of contract.
 */
export interface ImprovementSkillManifest {
    entry: string;
    files: string[];
}

/** The two frozen control skills and the tuning-drawn case subset they are judged on. */
export interface ImprovementSkillControls {
    good: ImprovementSkillManifest;
    broken: ImprovementSkillManifest;
    cases: string[];
}

/** The bridge identity an experiment freezes and every receipt must reproduce. */
export interface ImprovementExecutionIdentity {
    executor: string;
    model: string;
    version?: string;
    settingsHash?: string;
}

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

/**
 * Per-invocation lineage binding (feature I66, task 1537; design measured-improvement-lineage §4).
 *
 * Deliberately NOT part of the profile entry: a proposal is never a global/project default. The
 * measurement context is validated against the resolved experiment by the application layer, so its
 * shape stays an opaque record here (labels, identities and conflicts are that layer's business).
 */
export const improvementLineageRequestSchema = z
    .object({
        proposalId: z.string().min(1),
        measurementContext: z.record(z.string(), z.unknown()).optional(),
    })
    .strict();

/** One invocation's proposal + measurement-context binding. */
export type ImprovementLineageRequest = z.infer<typeof improvementLineageRequestSchema>;

/** The optional root `improvement` section, keyed by bundled profile id. */
export const improvementConfigSchema = z.object({
    profiles: z.record(z.string(), improvementProfileEntrySchema).default({}),
});

/** Merged `improvement` project settings handed to the resolver by the composition root. */
export type ImprovementConfig = z.infer<typeof improvementConfigSchema>;
