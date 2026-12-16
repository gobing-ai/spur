/**
 * Shared measured-improvement contract seam (feature I64, task 1531; design §8.1–8.2).
 *
 * Two consumers read this module and nothing else:
 * - the runtime action (`workflow/actions/measured-improvement.ts`) normalizes whatever contract it
 *   is handed with {@link normalizeMeasuredImprovementContract};
 * - the preparation service (`workflow/improvement/prepare.ts`) resolves a profile and MATERIALIZES
 *   a contract that the same normalizer accepts unchanged.
 *
 * There is exactly one normalizer: the runtime previously owned a private copy, and a second one
 * beside it is the drift the freeze forbids. Everything here is pure string/number work — no
 * process, model or capability probe — so resolution can be reasoned about (and tested) without a
 * filesystem.
 */
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import {
    IMPROVEMENT_DEFAULT_KEYS,
    IMPROVEMENT_PROFILE_KINDS,
    type ImprovementDefaultKey,
    type ImprovementDefaults,
    type ImprovementExecutionIdentity,
    type ImprovementProfileKind,
    type ImprovementRssControlPaths,
    type ImprovementSkillControls,
    WORKFLOW_EVAL_METRIC,
    type WorkflowEvalBindings,
    type WorkflowEvalProfileBinding,
    workflowEvalProfileBindingSchema,
} from '@gobing-ai/spur-config';
import type { FileSystem } from '@gobing-ai/ts-runtime';

/** Ceilings the existing engine enforces; a profile may tighten them, never raise them. */
export const IMPROVEMENT_ENGINE_LIMITS = {
    repetitions: 20,
    attempts: 15,
    wallClockMs: 24 * 60 * 60 * 1000,
    evaluationTimeoutMs: 10 * 60 * 1000,
} as const;

/** Bundled profile descriptors, relative to the resolved bundled config root. */
export const IMPROVEMENT_PROFILES_DIR = 'improvement/profiles';
/** Bundled evaluator assets, relative to the resolved bundled config root. */
export const IMPROVEMENT_EVALUATORS_DIR = 'improvement/evaluators';
/** Grammatically safe bundled profile id (also the descriptor file stem). */
export const IMPROVEMENT_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * The single refusal text for a total-cost cap.
 *
 * Complete mutation and evaluation cost is unobservable, so an explicit contract may not declare
 * `maxCostUsd`; both the action and preparation quote this one string instead of drifting.
 */
export const UNBOUNDED_COST_REFUSAL =
    'maxCostUsd is refused: complete mutation and evaluation cost is not observable; use an unbounded-cost contract and inspect null cost evidence';

/** Direction in which a valid candidate must improve its measured score. */
export type ImprovementMetric = 'maximize' | 'minimize';

/** Evaluator executable and literal argv, invoked without a shell. */
export interface EvaluatorCommand {
    command: string;
    args?: string[];
}

/**
 * Opt-in external measurement (feature I68, design workflow-eval-improvement §6): the builtin seals
 * a request and pauses instead of launching a process; only validated contract/profile data selects it.
 */
export interface WorkflowEvalReceiptEvaluator {
    kind: 'workflow-eval-receipt';
    /** Protected workflow-eval bindings document; must be one of `evaluatorPaths`. */
    bindingsPath: string;
}

/** Frozen, model-neutral experiment contract consumed by the builtin. */
export interface MeasuredImprovementContract {
    targetPaths: string[];
    inputPaths: string[];
    evaluatorPaths: string[];
    evaluator: EvaluatorCommand | WorkflowEvalReceiptEvaluator;
    finalEvaluator?: EvaluatorCommand;
    metric: ImprovementMetric;
    minGain: number;
    repetitions: number;
    maxAttempts: number;
    maxWallClockMs: number;
    evaluationTimeoutMs: number;
    maxConsecutiveMisses: number;
    /** A total cap cannot be enforced without complete mutation and evaluation accounting. */
    maxCostUsd?: number;
}

/** Contract shape after normalization: argv is always materialized and lists never dangle. */
export interface NormalizedMeasuredImprovementContract extends MeasuredImprovementContract {
    targetPaths: string[];
    inputPaths: string[];
    evaluatorPaths: string[];
    evaluator: (EvaluatorCommand & { args: string[] }) | WorkflowEvalReceiptEvaluator;
    finalEvaluator?: EvaluatorCommand & { args: string[] };
}

/** True when the contract measures through sealed workflow-eval requests instead of a process. */
export function isReceiptEvaluator(
    evaluator: NormalizedMeasuredImprovementContract['evaluator'],
): evaluator is WorkflowEvalReceiptEvaluator {
    return 'kind' in evaluator && evaluator.kind === 'workflow-eval-receipt';
}

/** One trusted bundled profile descriptor (`config/improvement/profiles/<id>.json`). */
export interface ImprovementProfileDefinition {
    schemaVersion: 1;
    id: string;
    version: number;
    kind: ImprovementProfileKind;
    /** Adapter asset path relative to the bundled config root, e.g. `improvement/evaluators/<id>.mjs`. */
    evaluatorAsset: string;
    metric: ImprovementMetric;
    unit: string;
    aggregation: string;
    /** Bundled defaults; merged config and run overrides refine them in that order. */
    defaults: ImprovementDefaults;
    /** Binding names this profile cannot run without (on top of the kind's structural fields). */
    requiredBindings: string[];
}

/** Structured-prompt execution binding: a declared one-shot bridge, never a version probe. */
export interface ImprovementExecutionBinding {
    command: string;
    args: string[];
    identity: string;
}

/** The workload mode a `code-peak-rss` binding declares; nothing else is measured. */
export type ImprovementRssWorkloadMode = 'single-process';

/**
 * Kind-specific project bindings after merge + defaulting.
 *
 * The record written to `bindings.json` is exactly the frozen §8.3/§8.4/§4.1 field set for the
 * profile's kind — optionals absent in KEEP their documented default so the adapter never re-derives
 * policy.
 */
export interface NormalizedImprovementBindings {
    targetPath: string;
    tuningCases: string;
    finalCases: string;
    inputPaths: string[];
    exportName?: string;
    warmupIterations?: number;
    iterationsPerSample?: number;
    sampleCount?: number;
    maxRelativeSpread?: number;
    settingsPath?: string;
    execution?: ImprovementExecutionBinding;
    maxCases?: number;
    samples?: number;
    iterations?: number;
    workloadMode?: ImprovementRssWorkloadMode;
    controlPaths?: ImprovementRssControlPaths;
    minControlSeparationBytes?: number;
    skillFiles?: string[];
    controlSkills?: ImprovementSkillControls;
    executionIdentity?: ImprovementExecutionIdentity;
    workflowEval?: WorkflowEvalProfileBinding;
}

/** Tunables after bundled -> merged-config -> run-override precedence. */
export interface ImprovementEffectiveValues {
    minGain: number;
    repetitions: number;
    maxAttempts: number;
    maxWallClockMs: number;
    evaluationTimeoutMs: number;
    maxConsecutiveMisses: number;
}

/** Where one effective tunable came from; deliberately coarse (a merged object has no leaf origin). */
export type ImprovementValueSource = 'bundled' | 'merged-config' | 'run-override';

/** Per-tunable provenance labels. */
export type ImprovementValueSources = Record<ImprovementDefaultKey, ImprovementValueSource>;

/** Frozen binding field vocabulary per profile kind. */
export const IMPROVEMENT_BINDING_FIELDS: Record<ImprovementProfileKind, readonly string[]> = {
    'code-latency': [
        'targetPath',
        'exportName',
        'tuningCases',
        'finalCases',
        'inputPaths',
        'warmupIterations',
        'iterationsPerSample',
        'sampleCount',
        'maxRelativeSpread',
    ],
    'structured-prompt': [
        'targetPath',
        'tuningCases',
        'finalCases',
        'inputPaths',
        'settingsPath',
        'execution',
        'maxCases',
    ],
    'code-peak-rss': [
        'targetPath',
        'exportName',
        'tuningCases',
        'finalCases',
        'inputPaths',
        'samples',
        'iterations',
        'maxRelativeSpread',
        'workloadMode',
        'controlPaths',
        'minControlSeparationBytes',
    ],
    'loaded-skill-behavior': [
        'targetPath',
        'tuningCases',
        'finalCases',
        'inputPaths',
        'settingsPath',
        'execution',
        'maxCases',
        'skillFiles',
        'controlSkills',
        'executionIdentity',
    ],
    'workflow-eval': ['targetPath', 'tuningCases', 'finalCases', 'inputPaths', 'workflowEval'],
};

/** Bindings a kind cannot run without, independent of what a descriptor declares. */
export const IMPROVEMENT_REQUIRED_BINDINGS: Record<ImprovementProfileKind, readonly string[]> = {
    'code-latency': ['targetPath', 'tuningCases', 'finalCases'],
    'structured-prompt': ['targetPath', 'tuningCases', 'finalCases', 'execution'],
    'code-peak-rss': ['targetPath', 'tuningCases', 'finalCases', 'controlPaths', 'minControlSeparationBytes'],
    'loaded-skill-behavior': [
        'targetPath',
        'tuningCases',
        'finalCases',
        'execution',
        'skillFiles',
        'controlSkills',
        'executionIdentity',
    ],
    'workflow-eval': ['targetPath', 'tuningCases', 'finalCases', 'workflowEval'],
};

/** Documented defaults for optional binding members (frozen §8.3/§8.4 values). */
export const IMPROVEMENT_BINDING_DEFAULTS = {
    'code-latency': {
        exportName: 'default',
        warmupIterations: 5,
        iterationsPerSample: 10,
        sampleCount: 5,
        maxRelativeSpread: 0.25,
    },
    'structured-prompt': { maxCases: 10 },
    'code-peak-rss': {
        exportName: 'default',
        samples: 5,
        iterations: 10,
        maxRelativeSpread: 0.25,
        workloadMode: 'single-process',
    },
    'loaded-skill-behavior': { maxCases: 10 },
} as const;

/** Rejection raised by any normalizer in this seam; callers map it to a status, never a crash. */
export class MeasuredImprovementError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'MeasuredImprovementError';
    }
}

/** Hex SHA-256 of a string. */
export function sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Key-sorted JSON so equivalent semantic input always hashes identically. */
export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
    if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** Require a plain object (not null, not an array). */
export function objectRecord(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new MeasuredImprovementError(`${label} must be an object`);
    }
    return value as Record<string, unknown>;
}

/** Require an array of non-empty strings, normalizing separators and rejecting duplicates. */
export function stringList(value: unknown, label: string, required: boolean): string[] {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.trim() !== '')) {
        throw new MeasuredImprovementError(`${label} must be an array of non-empty strings`);
    }
    const values = value.map((item) => (item as string).replaceAll('\\', '/'));
    if (required && values.length === 0) throw new MeasuredImprovementError(`${label} must not be empty`);
    if (new Set(values).size !== values.length)
        throw new MeasuredImprovementError(`${label} must not contain duplicates`);
    return values;
}

/** Require a positive integer no greater than `max`. */
export function positiveInteger(value: unknown, label: string, max: number): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max) {
        throw new MeasuredImprovementError(`${label} must be a positive integer no greater than ${max}`);
    }
    return parsed;
}

/** Require a finite non-negative number. */
export function finiteNonNegative(value: unknown, label: string): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0)
        throw new MeasuredImprovementError(`${label} must be finite and non-negative`);
    return parsed;
}

function evaluatorCommand(value: unknown, label: string): EvaluatorCommand & { args: string[] } {
    const record = objectRecord(value, label);
    if (typeof record.command !== 'string' || record.command.trim() === '') {
        throw new MeasuredImprovementError(`${label}.command must be a non-empty string`);
    }
    if (
        record.args !== undefined &&
        (!Array.isArray(record.args) || !record.args.every((arg) => typeof arg === 'string'))
    ) {
        throw new MeasuredImprovementError(`${label}.args must be an array of strings`);
    }
    return { command: record.command, args: (record.args as string[] | undefined) ?? [] };
}

/**
 * Normalize an explicit JSON/YAML-derived contract — the ONE runtime validator.
 *
 * Behavior is frozen by the existing measured-improvement runtime: unknown keys are ignored (so an
 * authored contract may carry narrative fields), duplicates and protected/target overlap are
 * refused, every bound is enforced against the engine ceiling, and `maxCostUsd` is validated here
 * but refused by {@link UNBOUNDED_COST_REFUSAL} where execution would begin.
 */
export function normalizeMeasuredImprovementContract(value: unknown): NormalizedMeasuredImprovementContract {
    const record = objectRecord(value, 'contract');
    const targetPaths = stringList(record.targetPaths, 'contract.targetPaths', true);
    const inputPaths = stringList(record.inputPaths ?? [], 'contract.inputPaths', false);
    const evaluatorPaths = stringList(record.evaluatorPaths, 'contract.evaluatorPaths', true);
    const protectedPaths = new Set([...inputPaths, ...evaluatorPaths]);
    const overlap = targetPaths.find((path) => protectedPaths.has(path));
    if (overlap !== undefined) throw new MeasuredImprovementError(`target path overlaps protected path: ${overlap}`);
    const metric = record.metric;
    if (metric !== 'maximize' && metric !== 'minimize') {
        throw new MeasuredImprovementError('contract.metric must be maximize or minimize');
    }
    const minGain = finiteNonNegative(record.minGain, 'contract.minGain');
    const repetitions = positiveInteger(
        record.repetitions,
        'contract.repetitions',
        IMPROVEMENT_ENGINE_LIMITS.repetitions,
    );
    const maxAttempts = positiveInteger(record.maxAttempts, 'contract.maxAttempts', IMPROVEMENT_ENGINE_LIMITS.attempts);
    const maxWallClockMs = positiveInteger(
        record.maxWallClockMs,
        'contract.maxWallClockMs',
        IMPROVEMENT_ENGINE_LIMITS.wallClockMs,
    );
    const evaluationTimeoutMs = positiveInteger(
        record.evaluationTimeoutMs,
        'contract.evaluationTimeoutMs',
        IMPROVEMENT_ENGINE_LIMITS.evaluationTimeoutMs,
    );
    const maxConsecutiveMisses = positiveInteger(
        record.maxConsecutiveMisses,
        'contract.maxConsecutiveMisses',
        maxAttempts,
    );
    const maxCostUsd =
        record.maxCostUsd === undefined ? undefined : finiteNonNegative(record.maxCostUsd, 'contract.maxCostUsd');
    const evaluatorRecord = objectRecord(record.evaluator, 'contract.evaluator');
    let evaluator: NormalizedMeasuredImprovementContract['evaluator'];
    if (evaluatorRecord.kind !== undefined) {
        if (evaluatorRecord.kind !== 'workflow-eval-receipt') {
            throw new MeasuredImprovementError('contract.evaluator.kind must be workflow-eval-receipt');
        }
        const bindingsPath = evaluatorRecord.bindingsPath;
        if (typeof bindingsPath !== 'string' || !evaluatorPaths.includes(bindingsPath)) {
            throw new MeasuredImprovementError(
                'contract.evaluator.bindingsPath must be one of contract.evaluatorPaths',
            );
        }
        if (metric !== 'minimize')
            throw new MeasuredImprovementError('workflow-eval receipts measure wall time: metric must be minimize');
        // Final validation draws the holdout split from the same bindings; a second evaluator would be ambiguous.
        if (record.finalEvaluator !== undefined) {
            throw new MeasuredImprovementError(
                'contract.finalEvaluator is not allowed with a workflow-eval-receipt evaluator',
            );
        }
        evaluator = { kind: 'workflow-eval-receipt', bindingsPath };
    } else {
        evaluator = evaluatorCommand(evaluatorRecord, 'contract.evaluator');
    }
    return {
        targetPaths,
        inputPaths,
        evaluatorPaths,
        evaluator,
        ...(record.finalEvaluator !== undefined
            ? { finalEvaluator: evaluatorCommand(record.finalEvaluator, 'contract.finalEvaluator') }
            : {}),
        metric,
        minGain,
        repetitions,
        maxAttempts,
        maxWallClockMs,
        evaluationTimeoutMs,
        maxConsecutiveMisses,
        ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
    };
}

/** Every file a contract declares as frozen input (targets first, then protected inputs/evaluators). */
export function allPaths(contract: NormalizedMeasuredImprovementContract): string[] {
    return [...contract.targetPaths, ...contract.inputPaths, ...contract.evaluatorPaths];
}

/** Require a project-relative path that resolves beneath `root` (no traversal, no absolute root). */
export function relativeContractPath(root: string, raw: unknown, label: string): string {
    if (typeof raw !== 'string' || raw.trim() === '' || isAbsolute(raw)) {
        throw new MeasuredImprovementError(`${label} must be a relative path`);
    }
    const normalizedRaw = raw.replaceAll('\\', '/');
    if (normalizedRaw === '.' || normalizedRaw.split('/').some((part) => part === '..')) {
        throw new MeasuredImprovementError(`${label} must not contain traversal`);
    }
    const rootPath = resolve(root);
    const absolute = resolve(rootPath, normalizedRaw);
    const rel = relative(rootPath, absolute);
    if (rel === '' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new MeasuredImprovementError(`${label} must resolve beneath the project root`);
    }
    return rel.replaceAll(sep, '/');
}

/** Expected real (symlink-free) path of `path` as seen from `root`. */
export function expectedRealPath(fs: FileSystem, root: string, path: string): string {
    if (fs.realPath === undefined) throw new MeasuredImprovementError(`${root} cannot be checked for symlinks`);
    const realRoot = normalize(fs.realPath(root));
    return normalize(join(realRoot, relative(resolve(root), resolve(path))));
}

/** Require an existing regular file that is not a symlink escaping `root`. */
export async function assertRegularFile(
    fs: FileSystem,
    path: string,
    label: string,
    root = dirname(path),
): Promise<void> {
    const stat = await fs.stat(path);
    if (stat === null || !stat.isFile())
        throw new MeasuredImprovementError(`${label} is missing or not a regular file`);
    if (fs.realPath === undefined) throw new MeasuredImprovementError(`${label} cannot be checked for symlinks`);
    const real = normalize(fs.realPath(path));
    if (real !== expectedRealPath(fs, root, path)) throw new MeasuredImprovementError(`${label} must not be a symlink`);
}

/** Hex SHA-256 of a file's UTF-8 bytes. */
export async function fileHash(fs: FileSystem, path: string): Promise<string> {
    return sha256(await fs.readFile(path));
}

/** Normalize a partial tunables override, rejecting unknown keys, nulls and wrong types. */
export function normalizeImprovementDefaults(value: unknown, label: string): ImprovementDefaults {
    const record = objectRecord(value, label);
    const allowed = new Set<string>(IMPROVEMENT_DEFAULT_KEYS);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) throw new MeasuredImprovementError(`${label}.${key} is not a profile default`);
    }
    const defaults: ImprovementDefaults = {};
    for (const key of IMPROVEMENT_DEFAULT_KEYS) {
        const raw = record[key];
        if (raw === undefined) continue;
        defaults[key] =
            key === 'minGain'
                ? finiteNonNegative(raw, `${label}.${key}`)
                : positiveIntegerWithoutCeiling(raw, `${label}.${key}`);
    }
    return defaults;
}

function positiveIntegerWithoutCeiling(value: unknown, label: string): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new MeasuredImprovementError(`${label} must be a positive integer`);
    }
    return parsed;
}

/** Reject `null` anywhere inside a merged binding value: absence must be an omitted key. */
export function assertNoNulls(value: unknown, label: string): void {
    if (value === null) throw new MeasuredImprovementError(`${label} must not be null`);
    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            assertNoNulls(item, `${label}[${index}]`);
        });
        return;
    }
    if (typeof value === 'object') {
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            assertNoNulls(item, `${label}.${key}`);
        }
    }
}

/**
 * Merge defined object members recursively; arrays and scalars replace whole values.
 *
 * This is the only merge rule in the seam, so a merged config, an explicit request and a run
 * override cannot each assemble settings differently.
 */
export function mergeImprovementRecords(
    base: Record<string, unknown>,
    overlay: Record<string, unknown>,
): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(overlay)) {
        const current = merged[key];
        merged[key] = isPlainRecord(value) && isPlainRecord(current) ? mergeImprovementRecords(current, value) : value;
    }
    return merged;
}

/** Plain-object test used by the merge rule (arrays are values, not records). */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse one bundled descriptor.
 *
 * Descriptors are trusted bundled DATA: they name an adapter asset, never a module to load, and an
 * unknown/mistyped field is refused rather than ignored so a shipped typo cannot silently resolve.
 */
export function parseImprovementProfileDefinition(value: unknown, id: string): ImprovementProfileDefinition {
    const record = objectRecord(value, `profile ${id}`);
    const allowed = new Set([
        'schemaVersion',
        'id',
        'version',
        'kind',
        'evaluatorAsset',
        'metric',
        'unit',
        'aggregation',
        'defaults',
        'requiredBindings',
    ]);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) throw new MeasuredImprovementError(`profile ${id}.${key} is not a descriptor field`);
    }
    if (record.schemaVersion !== 1) throw new MeasuredImprovementError(`profile ${id}.schemaVersion must be 1`);
    if (record.id !== id || !IMPROVEMENT_PROFILE_ID_PATTERN.test(id)) {
        throw new MeasuredImprovementError(`profile ${id}.id must match its descriptor file stem`);
    }
    const version = positiveIntegerWithoutCeiling(record.version, `profile ${id}.version`);
    const kind = record.kind;
    if (typeof kind !== 'string' || !(IMPROVEMENT_PROFILE_KINDS as readonly string[]).includes(kind)) {
        throw new MeasuredImprovementError(`profile ${id}.kind must be one of ${IMPROVEMENT_PROFILE_KINDS.join(', ')}`);
    }
    const profileKind = kind as ImprovementProfileKind;
    // workflow-eval measures through the top-level comparator; its asset is a protected JSON recipe.
    const evaluatorAsset = requireRelativeAsset(
        record.evaluatorAsset,
        `profile ${id}.evaluatorAsset`,
        profileKind === 'workflow-eval' ? '.recipe.json' : '.mjs',
    );
    const metric = record.metric;
    if (metric !== 'maximize' && metric !== 'minimize') {
        throw new MeasuredImprovementError(`profile ${id}.metric must be maximize or minimize`);
    }
    const unit = requireNonEmptyString(record.unit, `profile ${id}.unit`);
    const aggregation = requireNonEmptyString(record.aggregation, `profile ${id}.aggregation`);
    const defaults =
        record.defaults === undefined ? {} : normalizeImprovementDefaults(record.defaults, `profile ${id}.defaults`);
    const fields = IMPROVEMENT_BINDING_FIELDS[profileKind];
    const requiredBindings = stringList(record.requiredBindings ?? [], `profile ${id}.requiredBindings`, false);
    for (const name of requiredBindings) {
        if (!fields.includes(name)) {
            throw new MeasuredImprovementError(`profile ${id}.requiredBindings names unknown binding ${name}`);
        }
    }
    return {
        schemaVersion: 1,
        id,
        version,
        kind: profileKind,
        evaluatorAsset,
        metric,
        unit,
        aggregation,
        defaults,
        requiredBindings,
    };
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new MeasuredImprovementError(`${label} must be a non-empty string`);
    }
    return value;
}

function requireRelativeAsset(value: unknown, label: string, extension: string): string {
    const asset = requireNonEmptyString(value, label).replaceAll('\\', '/');
    if (
        isAbsolute(asset) ||
        asset.split('/').some((part) => part === '..' || part === '' || part === '.') ||
        !asset.startsWith(`${IMPROVEMENT_EVALUATORS_DIR}/`) ||
        !asset.endsWith(extension)
    ) {
        throw new MeasuredImprovementError(
            `${label} must be a relative ${IMPROVEMENT_EVALUATORS_DIR}/*${extension} asset`,
        );
    }
    return asset;
}

/**
 * Read the bundled profile catalog from a resolved config asset root.
 *
 * Injected on purpose: production passes `bundledConfigRoot()` from the composition root, while
 * tests pass a fixture directory (production descriptors arrive with tasks 1532/1533).
 */
export async function loadImprovementCatalog(
    fs: FileSystem,
    assetsRoot: string,
): Promise<ReadonlyMap<string, ImprovementProfileDefinition>> {
    const catalog = new Map<string, ImprovementProfileDefinition>();
    const dir = join(assetsRoot, IMPROVEMENT_PROFILES_DIR);
    if (!(await fs.exists(dir))) return catalog;
    for (const entry of (await fs.readDir(dir)).sort()) {
        if (!entry.endsWith('.json')) continue;
        const id = entry.slice(0, -'.json'.length);
        const text = await fs.readFile(join(dir, entry));
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            throw new MeasuredImprovementError(`profile ${id} is not valid JSON: ${entry}`);
        }
        if (catalog.has(id)) throw new MeasuredImprovementError(`duplicate improvement profile id: ${id}`);
        const descriptor = parseImprovementProfileDefinition(parsed, id);
        catalog.set(descriptor.id, descriptor);
    }
    return catalog;
}

/**
 * Which declared binding names are still unbound.
 *
 * Needs-input (not invalid) is the right outcome for these: a value is missing, not malformed, and
 * the caller can supply it without rewriting anything.
 */
export function missingImprovementBindings(required: readonly string[], merged: Record<string, unknown>): string[] {
    const missing: string[] = [];
    for (const name of required) {
        if (name === 'execution') {
            const execution = merged.execution;
            if (!isPlainRecord(execution)) {
                missing.push(name);
                continue;
            }
            if (execution.command === undefined) missing.push(`${name}.command`);
            if (execution.args === undefined) missing.push(`${name}.args`);
            if (execution.identity === undefined) missing.push(`${name}.identity`);
            continue;
        }
        const value = merged[name];
        if (value === undefined || (typeof value === 'string' && value.trim() === '')) missing.push(name);
        if (Array.isArray(value) && value.length === 0) missing.push(name);
    }
    return missing;
}

/**
 * Validate + default the kind-specific bindings.
 *
 * Bounds here are DECLARED binding policy (warmup/samples/spread/case count), not engine caps —
 * execution policy beyond them belongs to the adapter that reads `bindings.json`.
 */
/**
 * The protected workflow-eval bindings document a profile materializes (design §4): the target is the
 * workflow, `tuningCases`/`finalCases` are the `tuning`/`holdout` fixture bodies, plus any extras.
 */
export function workflowEvalBindingsDocument(bindings: NormalizedImprovementBindings): WorkflowEvalBindings {
    const binding = bindings.workflowEval;
    if (binding === undefined) throw new MeasuredImprovementError('workflow-eval bindings.workflowEval is required');
    const { fixtures, ...rest } = binding;
    return {
        schemaVersion: 1,
        metric: WORKFLOW_EVAL_METRIC,
        workflowPath: bindings.targetPath,
        fixtures: [
            { name: 'tuning', split: 'tuning', path: bindings.tuningCases },
            { name: 'holdout', split: 'holdout', path: bindings.finalCases },
            ...fixtures,
        ],
        ...rest,
    };
}

/** Every frozen file a workflow-eval binding names besides the two primary fixtures. */
export function workflowEvalEvidencePaths(bindings: NormalizedImprovementBindings): string[] {
    const binding = bindings.workflowEval;
    if (binding === undefined) return [];
    return [binding.fixtureConfigPath, ...binding.supportPaths, ...binding.fixtures.map((fixture) => fixture.path)];
}

/** Validate a profile's raw bindings against its kind's field set; throws `MeasuredImprovementError` on a stray or malformed field. */
export function normalizeImprovementBindings(
    kind: ImprovementProfileKind,
    value: Record<string, unknown>,
): NormalizedImprovementBindings {
    const fields = IMPROVEMENT_BINDING_FIELDS[kind];
    for (const key of Object.keys(value)) {
        if (!fields.includes(key)) throw new MeasuredImprovementError(`${kind} bindings.${key} is not a binding field`);
    }
    const bindings: NormalizedImprovementBindings = {
        targetPath: requireNonEmptyString(value.targetPath, `${kind} bindings.targetPath`).replaceAll('\\', '/'),
        tuningCases: requireNonEmptyString(value.tuningCases, `${kind} bindings.tuningCases`).replaceAll('\\', '/'),
        finalCases: requireNonEmptyString(value.finalCases, `${kind} bindings.finalCases`).replaceAll('\\', '/'),
        inputPaths:
            value.inputPaths === undefined ? [] : stringList(value.inputPaths, `${kind} bindings.inputPaths`, false),
    };
    if (value.settingsPath !== undefined) {
        bindings.settingsPath = requireNonEmptyString(value.settingsPath, `${kind} bindings.settingsPath`).replaceAll(
            '\\',
            '/',
        );
    }
    if (kind === 'code-latency') {
        bindings.exportName =
            value.exportName === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-latency'].exportName
                : requireNonEmptyString(value.exportName, 'code-latency bindings.exportName');
        bindings.warmupIterations =
            value.warmupIterations === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-latency'].warmupIterations
                : boundedInteger(value.warmupIterations, 'code-latency bindings.warmupIterations', 0, 1000);
        bindings.iterationsPerSample =
            value.iterationsPerSample === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-latency'].iterationsPerSample
                : boundedInteger(value.iterationsPerSample, 'code-latency bindings.iterationsPerSample', 1, 10_000);
        bindings.sampleCount =
            value.sampleCount === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-latency'].sampleCount
                : boundedInteger(value.sampleCount, 'code-latency bindings.sampleCount', 3, 21);
        bindings.maxRelativeSpread =
            value.maxRelativeSpread === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-latency'].maxRelativeSpread
                : boundedNumber(value.maxRelativeSpread, 'code-latency bindings.maxRelativeSpread', 0, 1);
    }
    if (kind === 'structured-prompt') {
        bindings.execution = requireExecutionBinding(value.execution);
        bindings.maxCases =
            value.maxCases === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['structured-prompt'].maxCases
                : boundedInteger(value.maxCases, 'structured-prompt bindings.maxCases', 1, 1000);
    }
    if (kind === 'code-peak-rss') {
        bindings.exportName =
            value.exportName === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-peak-rss'].exportName
                : requireNonEmptyString(value.exportName, 'code-peak-rss bindings.exportName');
        bindings.samples =
            value.samples === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-peak-rss'].samples
                : boundedInteger(value.samples, 'code-peak-rss bindings.samples', 3, 21);
        bindings.iterations =
            value.iterations === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-peak-rss'].iterations
                : boundedInteger(value.iterations, 'code-peak-rss bindings.iterations', 1, 10_000);
        bindings.maxRelativeSpread =
            value.maxRelativeSpread === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['code-peak-rss'].maxRelativeSpread
                : boundedNumber(value.maxRelativeSpread, 'code-peak-rss bindings.maxRelativeSpread', 0, 1);
        const mode = value.workloadMode ?? IMPROVEMENT_BINDING_DEFAULTS['code-peak-rss'].workloadMode;
        if (mode !== 'single-process') {
            throw new MeasuredImprovementError('code-peak-rss bindings.workloadMode must be single-process');
        }
        bindings.workloadMode = mode;
        bindings.controlPaths = requireRssControlPaths(value.controlPaths);
        bindings.minControlSeparationBytes = boundedInteger(
            value.minControlSeparationBytes,
            'code-peak-rss bindings.minControlSeparationBytes',
            1,
            8_000_000_000,
        );
    }
    if (kind === 'workflow-eval') {
        const parsed = workflowEvalProfileBindingSchema.safeParse(value.workflowEval);
        if (!parsed.success) {
            throw new MeasuredImprovementError(
                `workflow-eval bindings.workflowEval is invalid: ${parsed.error.message}`,
            );
        }
        bindings.workflowEval = parsed.data;
    }
    if (kind === 'loaded-skill-behavior') {
        bindings.execution = requireExecutionBinding(value.execution);
        bindings.maxCases =
            value.maxCases === undefined
                ? IMPROVEMENT_BINDING_DEFAULTS['loaded-skill-behavior'].maxCases
                : boundedInteger(value.maxCases, 'loaded-skill-behavior bindings.maxCases', 1, 1000);
        bindings.skillFiles = stringList(value.skillFiles, 'loaded-skill-behavior bindings.skillFiles', true);
        bindings.controlSkills = requireSkillControls(value.controlSkills, bindings.targetPath);
        bindings.executionIdentity = requireExecutionIdentity(value.executionIdentity);
    }
    return bindings;
}

/**
 * The good/broken control skills and the tuning-drawn case subset (design §4.2).
 *
 * The subset must be declared, not inferred: a control sweep over every case would silently grow the
 * frozen call bound, and an empty subset would qualify nothing.
 */
function requireSkillControls(value: unknown, targetPath: string): ImprovementSkillControls {
    const record = objectRecord(value, 'loaded-skill-behavior bindings.controlSkills');
    for (const key of Object.keys(record)) {
        if (!['good', 'broken', 'cases'].includes(key)) {
            throw new MeasuredImprovementError(
                `loaded-skill-behavior bindings.controlSkills.${key} is not a control field`,
            );
        }
    }
    const good = requireSkillManifest(record.good, 'loaded-skill-behavior bindings.controlSkills.good');
    const broken = requireSkillManifest(record.broken, 'loaded-skill-behavior bindings.controlSkills.broken');
    const cases = stringList(record.cases, 'loaded-skill-behavior bindings.controlSkills.cases', true);
    const manifests = [good, broken];
    for (const manifest of manifests) {
        if (!manifest.files.includes(manifest.entry)) {
            throw new MeasuredImprovementError(
                'loaded-skill-behavior control manifests must list their own entry in files',
            );
        }
    }
    if (good.entry === targetPath) {
        throw new MeasuredImprovementError(
            'loaded-skill-behavior controlSkills.good must not be the candidate entry: a control that is the candidate cannot detect substitution',
        );
    }
    return { good, broken, cases };
}

/** One skill manifest: an entry file plus the complete declared file set. */
function requireSkillManifest(value: unknown, label: string): { entry: string; files: string[] } {
    const record = objectRecord(value, label);
    for (const key of Object.keys(record)) {
        if (key !== 'entry' && key !== 'files') {
            throw new MeasuredImprovementError(`${label}.${key} is not a manifest field`);
        }
    }
    return {
        entry: requireNonEmptyString(record.entry, `${label}.entry`).replaceAll('\\', '/'),
        files: stringList(record.files, `${label}.files`, true),
    };
}

/** The frozen bridge identity every receipt must reproduce (executor/model plus optional version/settings). */
function requireExecutionIdentity(value: unknown): ImprovementExecutionIdentity {
    const record = objectRecord(value, 'loaded-skill-behavior bindings.executionIdentity');
    for (const key of Object.keys(record)) {
        if (!['executor', 'model', 'version', 'settingsHash'].includes(key)) {
            throw new MeasuredImprovementError(
                `loaded-skill-behavior bindings.executionIdentity.${key} is not an identity field`,
            );
        }
    }
    const identity: ImprovementExecutionIdentity = {
        executor: requireNonEmptyString(record.executor, 'bindings.executionIdentity.executor'),
        model: requireNonEmptyString(record.model, 'bindings.executionIdentity.model'),
    };
    if (record.version !== undefined) {
        identity.version = requireNonEmptyString(record.version, 'bindings.executionIdentity.version');
    }
    if (record.settingsHash !== undefined) {
        identity.settingsHash = requireNonEmptyString(record.settingsHash, 'bindings.executionIdentity.settingsHash');
    }
    return identity;
}

/**
 * The three frozen control modules of a `code-peak-rss` workload (design §4.1).
 *
 * All three are required: calibration is the only thing that turns a measured byte count into a
 * qualified one, so an absent slot is a malformed binding, not a defaultable option.
 */
function requireRssControlPaths(value: unknown): ImprovementRssControlPaths {
    const record = objectRecord(value, 'code-peak-rss bindings.controlPaths');
    const allowed = new Set(['low', 'high', 'wrong']);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new MeasuredImprovementError(`code-peak-rss bindings.controlPaths.${key} is not a control slot`);
        }
    }
    return {
        low: requireNonEmptyString(record.low, 'code-peak-rss bindings.controlPaths.low').replaceAll('\\', '/'),
        high: requireNonEmptyString(record.high, 'code-peak-rss bindings.controlPaths.high').replaceAll('\\', '/'),
        wrong: requireNonEmptyString(record.wrong, 'code-peak-rss bindings.controlPaths.wrong').replaceAll('\\', '/'),
    };
}

function requireExecutionBinding(value: unknown): ImprovementExecutionBinding {
    const record = objectRecord(value, 'structured-prompt bindings.execution');
    const allowed = new Set(['command', 'args', 'identity']);
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new MeasuredImprovementError(`structured-prompt bindings.execution.${key} is not a binding field`);
        }
    }
    const command = requireNonEmptyString(record.command, 'structured-prompt bindings.execution.command');
    const identity = requireNonEmptyString(record.identity, 'structured-prompt bindings.execution.identity');
    if (!Array.isArray(record.args) || !record.args.every((arg) => typeof arg === 'string')) {
        throw new MeasuredImprovementError('structured-prompt bindings.execution.args must be an array of strings');
    }
    return { command, args: record.args as string[], identity };
}

function boundedInteger(value: unknown, label: string, min: number, max: number): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new MeasuredImprovementError(`${label} must be an integer from ${min} to ${max}`);
    }
    return parsed;
}

function boundedNumber(value: unknown, label: string, min: number, max: number): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
        throw new MeasuredImprovementError(`${label} must be a number from ${min} to ${max}`);
    }
    return parsed;
}
