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
    'workflow-eval',
] as const;

/** A scenario family a profile can describe (`code-latency` / `structured-prompt` / `code-peak-rss` / `loaded-skill-behavior` / `workflow-eval`). */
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

/**
 * Workflow-eval measurement boundary (feature I68, task 1542; design workflow-eval-improvement §4-5).
 *
 * These are SHAPE-only schemas: path safety, hash seals, parent-pause identity and comparator
 * qualification are application concerns. Every object is strict so an unknown member — a claimed
 * PASS, an arbitrary result path — fails the parse instead of riding along unchecked.
 */
const SHA256_HEX = /^[a-f0-9]{64}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The only primary metric v1 admits: comparator-recorded pipeline wall time per fixture execution. */
export const WORKFLOW_EVAL_METRIC = 'workflow_fixture_wall_ms';

/** The pinned installed comparator: bundled CLI entry, its bytes and the runtime that executes it. */
export const workflowEvalComparatorSchema = z
    .object({
        entry: z.string().min(1),
        entryHash: z.string().regex(SHA256_HEX),
        version: z.string().min(1),
        runtime: z.string().min(1),
        runtimeVersion: z.string().min(1),
    })
    .strict();

/** Installed comparator identity frozen into bindings and every request. */
export type WorkflowEvalComparator = z.infer<typeof workflowEvalComparatorSchema>;

/** One declared fixture: a stable name, its stratum and its project-local template body. */
export const workflowEvalFixtureSchema = z
    .object({
        name: z.string().regex(SAFE_NAME),
        split: z.enum(['tuning', 'holdout']),
        path: z.string().min(1),
    })
    .strict();

/** The protected bindings document a `workflow-eval` experiment freezes (design §4). */
export const workflowEvalBindingsSchema = z
    .object({
        schemaVersion: z.literal(1),
        metric: z.literal(WORKFLOW_EVAL_METRIC),
        sourceCommit: z.string().regex(/^[a-f0-9]{40}$/),
        workflowPath: z.string().min(1),
        fixtures: z.array(workflowEvalFixtureSchema).min(2),
        fixtureConfigPath: z.string().min(1),
        supportPaths: z.array(z.string().min(1)).default([]),
        requiredGates: z.array(z.string().regex(SAFE_NAME)).min(1),
        samples: z.number().int().min(3).max(20).default(3),
        maxRelativeSpread: z.number().min(0).max(1).default(0.25),
        comparator: workflowEvalComparatorSchema,
    })
    .strict();

/** Parsed workflow-eval bindings (defaults applied). */
export type WorkflowEvalBindings = z.infer<typeof workflowEvalBindingsSchema>;

/**
 * The `workflow-eval` profile's `workflowEval` binding (task 1543): everything the generated bindings
 * document needs beyond the generic `targetPath` (workflow), `tuningCases` and `finalCases` (one tuning
 * and one holdout fixture body). `fixtures` adds further named fixtures to either split.
 */
export const workflowEvalProfileBindingSchema = workflowEvalBindingsSchema
    .omit({ schemaVersion: true, metric: true, workflowPath: true, fixtures: true })
    .extend({ fixtures: z.array(workflowEvalFixtureSchema).default([]) })
    .strict();

/** Parsed `workflowEval` profile binding. */
export type WorkflowEvalProfileBinding = z.infer<typeof workflowEvalProfileBindingSchema>;

const hashedPathSchema = z.object({ path: z.string().min(1), hash: z.string().regex(SHA256_HEX) }).strict();

/** One immutable measurement request a paused parent seals before it stops (design §5). */
export const workflowEvalMeasurementRequestSchema = z
    .object({
        schemaVersion: z.literal(1),
        kind: z.literal('workflow-eval-measurement-request'),
        requestId: z.string().regex(/^wer_[a-f0-9]{32}$/),
        parentRunId: z.string().regex(/^[A-Za-z0-9_-]+$/),
        operation: z.string().min(1),
        label: z.enum(['baseline', 'negative', 'candidate', 'final']),
        attempt: z.number().int().nonnegative(),
        outerRepetition: z.number().int().nonnegative(),
        sequence: z.number().int().positive(),
        split: z.enum(['tuning', 'final']),
        snapshotHash: z.string().regex(SHA256_HEX),
        sourceCommit: z.string().regex(/^[a-f0-9]{40}$/),
        workflowPath: z.string().min(1),
        fixtureConfigPath: z.string().min(1),
        overlay: z.array(hashedPathSchema).min(1),
        fixtures: z
            .array(
                z
                    .object({
                        name: z.string().regex(SAFE_NAME),
                        path: z.string().min(1),
                        hash: z.string().regex(SHA256_HEX),
                    })
                    .strict(),
            )
            .min(1),
        requiredGates: z.array(z.string().regex(SAFE_NAME)).min(1),
        samples: z.number().int().min(3).max(20),
        maxRelativeSpread: z.number().min(0).max(1),
        comparator: workflowEvalComparatorSchema,
        deadline: z.string().datetime(),
        timeoutMs: z.number().int().positive(),
        resultPath: z.literal('result.json'),
    })
    .strict();

/** A sealed workflow-eval measurement request. */
export type WorkflowEvalMeasurementRequest = z.infer<typeof workflowEvalMeasurementRequestSchema>;

/** One request-qualified raw fixture execution (stable fixture identity, never the legacy variance). */
export const workflowEvalObservationSchema = z
    .object({
        fixture: z.string().regex(SAFE_NAME),
        repetition: z.number().int().nonnegative(),
        childRunId: z.string().min(1),
        wbs: z.string().min(1),
        wallClockMs: z.number().nonnegative(),
        exitCode: z.number().int(),
        verdict: z.string().nullable(),
        gateOutcomes: z.array(z.string()),
        definitionDigest: z.string().nullable(),
        tokenCost: z.number().nullable(),
        recordHash: z.string().regex(SHA256_HEX),
    })
    .strict();

/** One raw observation. */
export type WorkflowEvalObservation = z.infer<typeof workflowEvalObservationSchema>;

/** The bound servicing receipt a native continuation consumes exactly once (design §5). */
export const workflowEvalMeasurementReceiptSchema = z
    .object({
        schemaVersion: z.literal(1),
        kind: z.literal('workflow-eval-measurement-receipt'),
        requestId: z.string().regex(/^wer_[a-f0-9]{32}$/),
        requestHash: z.string().regex(SHA256_HEX),
        parentRunId: z.string().min(1),
        operation: z.string().min(1),
        label: z.enum(['baseline', 'negative', 'candidate', 'final']),
        split: z.enum(['tuning', 'final']),
        sequence: z.number().int().positive(),
        outerRepetition: z.number().int().nonnegative(),
        snapshotHash: z.string().regex(SHA256_HEX),
        status: z.enum(['measured', 'refused']),
        reason: z.string().nullable(),
        passed: z.boolean(),
        score: z.number().nonnegative().nullable(),
        repetitionMeans: z.array(z.number().nonnegative()),
        relativeSpread: z.number().nonnegative().nullable(),
        observations: z.array(workflowEvalObservationSchema),
        observationsHash: z.string().regex(SHA256_HEX),
        definitionDigest: z.string().nullable(),
        comparator: workflowEvalComparatorSchema,
        // Legacy tokenCost is history-window data: never a known complete experiment cost (design §7).
        costUsd: z.null(),
        costLimitation: z.string().min(1),
        completedAt: z.string().datetime(),
    })
    .strict();

/** A published workflow-eval measurement receipt. */
export type WorkflowEvalMeasurementReceipt = z.infer<typeof workflowEvalMeasurementReceiptSchema>;
