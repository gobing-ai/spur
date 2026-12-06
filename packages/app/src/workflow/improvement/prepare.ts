/**
 * Deterministic improvement preparation (feature I64, task 1531; design §8.1–8.2).
 *
 * Two entry points, split by effects:
 * - {@link resolveImprovement} is PURE: mode + project settings + an injected profile catalog +
 *   explicit bindings in, a typed resolution out. It reads no file, no host state, spawns nothing
 *   and probes no capability, so its outcome is reproducible from its inputs alone.
 * - {@link prepareImprovement} owns the filesystem only: it validates declared evidence, hashes it,
 *   and publishes the managed artifacts atomically with the resolution record LAST.
 *
 * The merged `improvement` config slice and the bundled asset root are injected by the ADR-027
 * composition root — this module never calls `loadSpurConfig` and never invents per-leaf
 * global/project attribution from an already-merged object.
 */
import { basename, join, resolve } from 'node:path';
import {
    IMPROVEMENT_DEFAULT_KEYS,
    type ImprovementConfig,
    type ImprovementDefaults,
    type ImprovementProfileKind,
    WORKFLOW_EVAL_METRIC,
} from '@gobing-ai/spur-config';
import {
    atomicWriteFile,
    atomicWriteJson,
    createNodeFileSystem,
    type FileSystem,
    parseYamlObject,
} from '@gobing-ai/ts-runtime';
import {
    assertNoNulls,
    canonicalJson,
    expectedRealPath,
    fileHash,
    IMPROVEMENT_ENGINE_LIMITS,
    IMPROVEMENT_REQUIRED_BINDINGS,
    type ImprovementEffectiveValues,
    type ImprovementProfileDefinition,
    type ImprovementValueSource,
    type ImprovementValueSources,
    loadImprovementCatalog,
    mergeImprovementRecords,
    missingImprovementBindings,
    type NormalizedImprovementBindings,
    type NormalizedMeasuredImprovementContract,
    normalizeImprovementBindings,
    normalizeImprovementDefaults,
    normalizeMeasuredImprovementContract,
    objectRecord,
    relativeContractPath,
    sha256,
    UNBOUNDED_COST_REFUSAL,
    workflowEvalBindingsDocument,
    workflowEvalEvidencePaths,
} from './contract';
import {
    bindImprovementLineage,
    type ImprovementLineageInputs,
    type ImprovementLineageSnapshot,
    lineageSnapshotHash,
} from './lineage';

/** Semantic mode of a preparation request; goal-text interpretation belongs to task 1534. */
export type ImprovementPreparationMode = 'profile' | 'contract';

/** Explicit run-level overrides (the `--overrides` object of the future user entry). */
export interface ImprovementOverrides {
    defaults?: ImprovementDefaults;
    bindings?: Record<string, unknown>;
}

/** Select a bundled profile: pinned catalog id/version plus explicit target and binding intent. */
export interface ImprovementProfileRequest {
    mode: 'profile';
    runId: string;
    profileId: string;
    profileVersion?: number;
    targetPaths: string[];
    bindings?: Record<string, unknown>;
    overrides?: ImprovementOverrides;
    /**
     * Per-invocation proposal + measurement-context binding (task 1537).
     *
     * Preparation binds it against the RESOLVED experiment through the injected reader and seals the
     * snapshot; the pure resolver never sees it, so resolution stays effect-free.
     */
    lineage?: { proposalId: string; measurementContext?: unknown };
}

/** Preserve an authored JSON/YAML contract exactly as written. */
export interface ImprovementContractRequest {
    mode: 'contract';
    runId: string;
    contractPath: string;
    /** Per-invocation proposal binding; an explicit contract must declare its own context labels. */
    lineage?: { proposalId: string; measurementContext?: unknown };
}

/** One preparation request, discriminated by semantic mode. */
export type ImprovementPreparationRequest = ImprovementProfileRequest | ImprovementContractRequest;

/** Ready means prepared for baseline/calibration — never that either has passed. */
export type ImprovementPreparationStatus = 'ready' | 'needs-input' | 'unavailable' | 'invalid';

/** Machine-readable outcome; callers branch on this, never on free-form text. */
export type ImprovementPreparationReasonCode =
    | 'ready'
    | 'missing-binding'
    | 'missing-evidence'
    | 'unknown-profile'
    | 'unknown-profile-version'
    | 'missing-evaluator-asset'
    | 'invalid-request'
    | 'invalid-config'
    | 'invalid-profile'
    | 'invalid-bindings'
    | 'unsafe-path'
    | 'cap-exceeded'
    | 'unbounded-cost-required'
    | 'artifact-drift'
    | 'missing-proposal'
    | 'missing-measurement-context'
    | 'unknown-proposal'
    | 'proposal-not-bindable'
    | 'proposal-target-mismatch'
    | 'proposal-cooled-down'
    | 'invalid-measurement-context'
    | 'measurement-context-conflict';

/** Typed preparation outcome. Paths are project-relative and only present when ready. */
export interface ImprovementPreparationResult {
    status: ImprovementPreparationStatus;
    reasonCode: ImprovementPreparationReasonCode;
    /** Names of the binding/default values that are still missing (needs-input). */
    missingBindings: string[];
    /** Human-readable diagnostics; never includes secrets. */
    warnings: string[];
    contractPath?: string;
    resolutionPath?: string;
    resolutionIdentity?: string;
}

/** Managed artifact locations for one run (all project-relative, `/`-separated). */
export interface ImprovementArtifactFiles {
    artifactRoot: string;
    effectiveContract: string;
    bindings: string;
    adapter: string;
    resolution: string;
    /** Present only for a lineage-bound run: the frozen proposal/context/recall sidecars. */
    lineage?: string;
    memory?: string;
}

/** A profile resolution ready to materialize. */
export interface ImprovementProfilePlan {
    mode: 'profile';
    runId: string;
    profileId: string;
    profileVersion: number;
    descriptor: ImprovementProfileDefinition;
    effectiveValues: ImprovementEffectiveValues;
    valueSources: ImprovementValueSources;
    bindings: NormalizedImprovementBindings;
    targetPaths: string[];
    files: ImprovementArtifactFiles;
    /** Bound proposal + recall snapshot, already classified by the pure lineage binder. */
    lineageSnapshot?: ImprovementLineageSnapshot;
    /** The contract that will be published; already accepted by the one runtime normalizer. */
    contract: NormalizedMeasuredImprovementContract;
}

/** A contract-mode plan: the authored file stays the authority and is never rewritten. */
export interface ImprovementContractPlan {
    mode: 'contract';
    runId: string;
    contractPath: string;
    files: ImprovementArtifactFiles;
}

/** What a pure resolution produced. */
export type ImprovementResolutionPlan = ImprovementProfilePlan | ImprovementContractPlan;

/** Pure resolution outcome. */
export interface ImprovementResolution {
    status: ImprovementPreparationStatus;
    reasonCode: ImprovementPreparationReasonCode;
    missingBindings: string[];
    warnings: string[];
    plan?: ImprovementResolutionPlan;
}

/** Pure resolution inputs: project settings + injected catalog; no filesystem by construction. */
export interface ImprovementResolutionContext {
    projectRoot: string;
    catalog: ReadonlyMap<string, ImprovementProfileDefinition>;
    improvement?: ImprovementConfig;
    /**
     * Evaluator runtime command for the generated contract (e.g. the injected host binary).
     *
     * Omitted means the declared {@link IMPROVEMENT_RUNTIME_LABEL}: the pure resolver never reads
     * host state, so the running runtime binary is supplied by the materializing caller.
     */
    runtimeCommand?: string;
}

/** Filesystem preparation inputs; the composition root supplies the merged config and asset root. */
export interface ImprovementPreparationContext {
    projectRoot: string;
    assetsRoot: string;
    improvement?: ImprovementConfig;
    fileSystem?: FileSystem;
    /** Host runtime binary for the materialized evaluator argv (defaults to the running runtime). */
    runtimeCommand?: string;
    /**
     * Read-only lineage access, injected by the composition root (task 1537).
     *
     * Omitted means "no lineage available": a request that asks for lineage then fails closed with
     * `unavailable` instead of quietly preparing an unbound experiment.
     */
    lineageReader?: (proposalId: string) => Promise<ImprovementLineageInputs | null>;
}

/** One hashed project-relative input. */
export interface ImprovementSemanticFileIdentity {
    path: string;
    hash: string;
}

/** Canonical semantic projection hashed into `resolutionIdentity` (no run ids, roots or clocks). */
export interface ImprovementSemanticInput {
    schemaVersion: 1;
    mode: ImprovementPreparationMode;
    profile?: { id: string; version: number; kind: ImprovementProfileKind; descriptorHash: string };
    adapterHash?: string;
    effectiveValues?: ImprovementEffectiveValues;
    valueSources?: Record<string, ImprovementValueSource>;
    /**
     * The fully normalized binding policy — evaluator argv, tunables and case limits, i.e. the
     * frozen `bindings.json`.
     *
     * Binding policy is request-visible: a same-run request that changes only these values must
     * change the identity and fail closed as `artifact-drift`, never reuse stale frozen bindings.
     */
    bindings?: NormalizedImprovementBindings;
    contractPath?: string;
    /** Bound lineage identity: proposal + comparison key + the sealed snapshot hash (task 1537). */
    lineage?: { proposalId: string; comparisonKey: string; snapshotHash: string };
    files: ImprovementSemanticFileIdentity[];
    execution?: { runtime: 'bun'; identity: string | null };
}

/** One file the resolution record binds, named logically inside the run directory. */
export interface ImprovementOutputFile {
    kind: 'generated' | 'project';
    name: string;
    hash: string;
}

/** Exact engine-wide bridge-call ceiling for a structured-prompt experiment (design §8.4). */
export interface ImprovementRunCallBound {
    formula:
        | 'repetitions*((2+maxAttempts)*tuningCases+2*finalCases)'
        | 'repetitions*((2+maxAttempts)*(tuningCases+2*controlCases)+2*(finalCases+2*controlCases))'
        | 'repetitions*samples*((maxAttempts+2)*tuningCases+2*finalCases)';
    repetitions: number;
    maxAttempts: number;
    tuningCases: number;
    finalCases: number;
    /** Present for loaded-skill-behavior: the tuning-drawn control case subset size. */
    controlCases?: number;
    /** Present for workflow-eval: comparator passes per request. */
    samples?: number;
    maximumCalls: number;
}

/** The last-published manifest; it carries no hash of itself (no self-reference cycle). */
export interface ImprovementPreparationRecord {
    schemaVersion: 1;
    mode: ImprovementPreparationMode;
    profileSnapshot?: ImprovementProfileDefinition;
    valueSources: Record<string, ImprovementValueSource>;
    semanticInput: ImprovementSemanticInput;
    resolutionIdentity: string;
    effectiveContractHash: string;
    outputFiles: ImprovementOutputFile[];
    callBound?: ImprovementRunCallBound;
    createdAt: string;
}

/** Internal typed rejection: a normalizer message plus the reason code it maps to. */
class ResolutionRejection extends Error {
    readonly reasonCode: ImprovementPreparationReasonCode;
    readonly missingBindings: string[];

    constructor(reasonCode: ImprovementPreparationReasonCode, message: string, missingBindings: string[] = []) {
        super(message);
        this.name = 'ResolutionRejection';
        this.reasonCode = reasonCode;
        this.missingBindings = missingBindings;
    }
}

const GENERATED_ARTIFACTS = {
    adapter: 'adapter.mjs',
    bindings: 'bindings.json',
    effectiveContract: 'effective-contract.json',
    lineage: 'lineage.json',
    memory: 'memory.json',
} as const;

/**
 * The engine runtime family the resolved contract declares.
 *
 * The evaluator command is the host's own runtime binary — a MATERIALIZATION detail that
 * {@link prepareImprovement} injects. A pure resolution falls back to this label so its output is
 * reproducible from its inputs alone instead of varying with `process.execPath`.
 */
const IMPROVEMENT_RUNTIME_LABEL = 'bun' as const;

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function statusFor(reasonCode: ImprovementPreparationReasonCode): ImprovementPreparationStatus {
    if (reasonCode === 'ready') return 'ready';
    if (reasonCode === 'missing-binding' || reasonCode === 'missing-evidence') return 'needs-input';
    if (reasonCode === 'missing-proposal' || reasonCode === 'missing-measurement-context') return 'needs-input';
    if (reasonCode === 'unknown-proposal') return 'unavailable';
    if (reasonCode === 'missing-evaluator-asset') return 'unavailable';
    return 'invalid';
}

function rejection(reasonCode: ImprovementPreparationReasonCode, message: string, missingBindings: string[] = []) {
    return new ResolutionRejection(reasonCode, message, missingBindings);
}

function failure(
    reasonCode: ImprovementPreparationReasonCode,
    message: string,
    missingBindings: string[] = [],
): ImprovementPreparationResult {
    return { status: statusFor(reasonCode), reasonCode, missingBindings, warnings: [message] };
}

function toResult(resolution: ImprovementResolution): ImprovementPreparationResult {
    return {
        status: resolution.status,
        reasonCode: resolution.reasonCode,
        missingBindings: resolution.missingBindings,
        warnings: resolution.warnings,
    };
}

function readyResult(
    files: ImprovementArtifactFiles,
    contractPath: string,
    resolutionIdentity: string,
): ImprovementPreparationResult {
    return {
        status: 'ready',
        reasonCode: 'ready',
        missingBindings: [],
        warnings: [],
        contractPath,
        resolutionPath: files.resolution,
        resolutionIdentity,
    };
}

/** A workflow-eval profile ships a protected JSON comparison recipe, not an executable adapter. */
const WORKFLOW_EVAL_RECIPE = 'recipe.json';

function artifactFiles(
    runId: string,
    withLineage = false,
    adapterName: string = GENERATED_ARTIFACTS.adapter,
): ImprovementArtifactFiles {
    const artifactRoot = `.spur/run/${runId}-improvement-preparation`;
    return {
        artifactRoot,
        effectiveContract: `${artifactRoot}/${GENERATED_ARTIFACTS.effectiveContract}`,
        bindings: `${artifactRoot}/${GENERATED_ARTIFACTS.bindings}`,
        adapter: `${artifactRoot}/${adapterName}`,
        resolution: `${artifactRoot}/resolution.json`,
        ...(withLineage
            ? {
                  lineage: `${artifactRoot}/${GENERATED_ARTIFACTS.lineage}`,
                  memory: `${artifactRoot}/${GENERATED_ARTIFACTS.memory}`,
              }
            : {}),
    };
}

function requireRunId(runId: unknown): string {
    if (typeof runId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(runId)) {
        throw rejection('invalid-request', 'runId must be a single safe path segment');
    }
    return runId;
}

/** Validate a path that must name exactly one project file (no absolute path, traversal or glob). */
function safeRelativePath(projectRoot: string, raw: unknown, label: string): string {
    let value: string;
    try {
        value = relativeContractPath(projectRoot, raw, label);
    } catch (error) {
        throw rejection('unsafe-path', messageOf(error));
    }
    if (/[*?[\]{}]/.test(value)) {
        throw rejection('unsafe-path', `${label} must name one file, not a glob: ${value}`);
    }
    return value;
}

function requireTargetPaths(projectRoot: string, raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length === 0) {
        throw rejection('invalid-request', 'targetPaths must declare at least one target file');
    }
    const paths = raw.map((item, index) => safeRelativePath(projectRoot, item, `targetPaths[${index}]`));
    if (new Set(paths).size !== paths.length)
        throw rejection('invalid-request', 'targetPaths must not contain duplicates');
    return paths;
}

function uniqueSorted(values: readonly string[]): string[] {
    return [...new Set(values)].sort();
}

/** Every project file a merged profile binding declares as evidence or protected input. */
function bindingEvidencePaths(bindings: NormalizedImprovementBindings): string[] {
    return [
        bindings.tuningCases,
        bindings.finalCases,
        ...(bindings.settingsPath === undefined ? [] : [bindings.settingsPath]),
        ...bindings.inputPaths,
        // code-peak-rss control modules are frozen evidence: calibration must be reproducible from
        // the same bytes, so they are hashed into the resolution identity and protected inputs.
        ...(bindings.controlPaths === undefined
            ? []
            : [bindings.controlPaths.low, bindings.controlPaths.high, bindings.controlPaths.wrong]),
        // loaded-skill-behavior: both control manifests are protected evidence (they qualify loading).
        // The candidate's own files are TARGETS — see resolveProfile, which folds them into the
        // contract's targetPaths so an edit to the skill is the thing being measured.
        ...(bindings.controlSkills === undefined
            ? []
            : [...bindings.controlSkills.good.files, ...bindings.controlSkills.broken.files]),
        // workflow-eval: fixture config, support files and extra fixtures are frozen comparator inputs.
        ...workflowEvalEvidencePaths(bindings),
    ];
}

interface ValidatedProfileEntry {
    version: number;
    defaults?: ImprovementDefaults;
    bindings?: Record<string, unknown>;
}

/** Validate one merged-config profile entry; the loader already merged global + project layers. */
function configEntry(improvement: ImprovementConfig | undefined, profileId: string): ValidatedProfileEntry | undefined {
    if (improvement === undefined) return undefined;
    const root = objectRecord(improvement, 'improvement');
    for (const key of Object.keys(root)) {
        if (key !== 'profiles') throw rejection('invalid-config', `improvement.${key} is not a configuration key`);
    }
    if (root.profiles === undefined) return undefined;
    const profiles = objectRecord(root.profiles, 'improvement.profiles');
    const raw = profiles[profileId];
    if (raw === undefined) return undefined;
    const entry = objectRecord(raw, `improvement.profiles.${profileId}`);
    for (const key of Object.keys(entry)) {
        if (key !== 'version' && key !== 'defaults' && key !== 'bindings') {
            throw rejection('invalid-config', `improvement.profiles.${profileId}.${key} is not a configuration key`);
        }
    }
    if (typeof entry.version !== 'number' || !Number.isInteger(entry.version) || entry.version <= 0) {
        throw rejection('invalid-config', `improvement.profiles.${profileId}.version must be a positive integer`);
    }
    return {
        version: entry.version,
        ...(entry.defaults === undefined
            ? {}
            : { defaults: normalizeImprovementDefaults(entry.defaults, `improvement.profiles.${profileId}.defaults`) }),
        ...(entry.bindings === undefined
            ? {}
            : { bindings: objectRecord(entry.bindings, `improvement.profiles.${profileId}.bindings`) }),
    };
}

function normalizeOverrides(raw: unknown): ImprovementOverrides {
    if (raw === undefined) return {};
    const record = objectRecord(raw, 'overrides');
    for (const key of Object.keys(record)) {
        if (key !== 'defaults' && key !== 'bindings') {
            throw rejection('invalid-request', `overrides.${key} is not an override key`);
        }
    }
    return {
        ...(record.defaults === undefined
            ? {}
            : { defaults: normalizeImprovementDefaults(record.defaults, 'overrides.defaults') }),
        ...(record.bindings === undefined ? {} : { bindings: objectRecord(record.bindings, 'overrides.bindings') }),
    };
}

/** Bundled -> merged-config -> run-override precedence with per-key provenance. */
function resolveEffectiveValues(
    descriptor: ImprovementProfileDefinition,
    entry: ValidatedProfileEntry | undefined,
    overrides: ImprovementOverrides,
): { effectiveValues: ImprovementEffectiveValues; valueSources: ImprovementValueSources } {
    const effectiveValues = {} as ImprovementEffectiveValues;
    const valueSources = {} as ImprovementValueSources;
    const missing: string[] = [];
    for (const key of IMPROVEMENT_DEFAULT_KEYS) {
        const candidates: Array<[ImprovementValueSource, number | undefined]> = [
            ['run-override', overrides.defaults?.[key]],
            ['merged-config', entry?.defaults?.[key]],
            ['bundled', descriptor.defaults[key]],
        ];
        const chosen = candidates.find(([, value]) => value !== undefined);
        if (chosen === undefined) {
            missing.push(key);
            continue;
        }
        effectiveValues[key] = chosen[1] as number;
        valueSources[key] = chosen[0];
    }
    if (missing.length > 0) {
        throw rejection('missing-binding', `unbound improvement settings: ${missing.join(', ')}`, missing);
    }
    return { effectiveValues, valueSources };
}

/** Enforce the existing engine ceilings after merging — refuse, never clamp. */
function assertWithinEngineCaps(values: ImprovementEffectiveValues): void {
    const ceilings: Array<[keyof ImprovementEffectiveValues, number]> = [
        ['repetitions', IMPROVEMENT_ENGINE_LIMITS.repetitions],
        ['maxAttempts', IMPROVEMENT_ENGINE_LIMITS.attempts],
        ['maxWallClockMs', IMPROVEMENT_ENGINE_LIMITS.wallClockMs],
        ['evaluationTimeoutMs', IMPROVEMENT_ENGINE_LIMITS.evaluationTimeoutMs],
    ];
    for (const [key, ceiling] of ceilings) {
        if (values[key] > ceiling) {
            throw rejection('cap-exceeded', `${key} ${String(values[key])} exceeds the engine ceiling ${ceiling}`);
        }
    }
    if (values.maxConsecutiveMisses > values.maxAttempts) {
        throw rejection(
            'cap-exceeded',
            `maxConsecutiveMisses ${String(values.maxConsecutiveMisses)} exceeds maxAttempts ${String(values.maxAttempts)}`,
        );
    }
}

function resolveProfile(
    request: ImprovementProfileRequest,
    context: ImprovementResolutionContext,
): ImprovementProfilePlan {
    const runId = requireRunId(request.runId);
    const targetPaths = requireTargetPaths(context.projectRoot, request.targetPaths);
    if (typeof request.profileId !== 'string' || request.profileId.trim() === '') {
        throw rejection('invalid-request', 'profileId must be a non-empty string');
    }
    const overrides = normalizeOverrides(request.overrides);
    const entry = configEntry(context.improvement, request.profileId);
    const descriptor = context.catalog.get(request.profileId);
    if (descriptor === undefined) {
        throw rejection('unknown-profile', `profile ${request.profileId} is not in the bundled catalog`);
    }
    if (entry !== undefined && entry.version !== descriptor.version) {
        throw rejection(
            'unknown-profile-version',
            `configured profile ${descriptor.id} version ${String(entry.version)} does not exist; the catalog ships ${String(descriptor.version)}`,
        );
    }
    if (request.profileVersion !== undefined && request.profileVersion !== descriptor.version) {
        throw rejection(
            'unknown-profile-version',
            `requested profile version ${String(request.profileVersion)} does not exist; the catalog ships ${String(descriptor.version)}`,
        );
    }

    const { effectiveValues, valueSources } = resolveEffectiveValues(descriptor, entry, overrides);
    assertWithinEngineCaps(effectiveValues);

    const requestBindings = request.bindings ?? {};
    try {
        assertNoNulls(entry?.bindings, 'improvement bindings');
        assertNoNulls(requestBindings, 'request bindings');
        assertNoNulls(overrides.bindings, 'override bindings');
    } catch (error) {
        throw rejection('invalid-bindings', messageOf(error));
    }
    const mergedBindings = mergeImprovementRecords(
        mergeImprovementRecords(entry?.bindings ?? {}, requestBindings),
        overrides.bindings ?? {},
    );
    const required = uniqueSorted([...IMPROVEMENT_REQUIRED_BINDINGS[descriptor.kind], ...descriptor.requiredBindings]);
    const missingBindings = missingImprovementBindings(required, mergedBindings);
    if (missingBindings.length > 0) {
        throw rejection('missing-binding', `unbound profile bindings: ${missingBindings.join(', ')}`, missingBindings);
    }
    let bindings: NormalizedImprovementBindings;
    try {
        bindings = normalizeImprovementBindings(descriptor.kind, mergedBindings);
    } catch (error) {
        throw rejection('invalid-bindings', messageOf(error));
    }

    bindings.targetPath = safeRelativePath(context.projectRoot, bindings.targetPath, 'bindings.targetPath');
    bindings.tuningCases = safeRelativePath(context.projectRoot, bindings.tuningCases, 'bindings.tuningCases');
    bindings.finalCases = safeRelativePath(context.projectRoot, bindings.finalCases, 'bindings.finalCases');
    if (bindings.settingsPath !== undefined) {
        bindings.settingsPath = safeRelativePath(context.projectRoot, bindings.settingsPath, 'bindings.settingsPath');
    }
    if (bindings.controlPaths !== undefined) {
        bindings.controlPaths = {
            low: safeRelativePath(context.projectRoot, bindings.controlPaths.low, 'bindings.controlPaths.low'),
            high: safeRelativePath(context.projectRoot, bindings.controlPaths.high, 'bindings.controlPaths.high'),
            wrong: safeRelativePath(context.projectRoot, bindings.controlPaths.wrong, 'bindings.controlPaths.wrong'),
        };
    }
    if (bindings.skillFiles !== undefined) {
        bindings.skillFiles = bindings.skillFiles.map((path, index) =>
            safeRelativePath(context.projectRoot, path, `bindings.skillFiles[${index}]`),
        );
    }
    if (bindings.controlSkills !== undefined) {
        const safeSkill = (manifest: { entry: string; files: string[] }, label: string) => ({
            entry: safeRelativePath(context.projectRoot, manifest.entry, `${label}.entry`),
            files: manifest.files.map((path, index) =>
                safeRelativePath(context.projectRoot, path, `${label}.files[${index}]`),
            ),
        });
        bindings.controlSkills = {
            good: safeSkill(bindings.controlSkills.good, 'bindings.controlSkills.good'),
            broken: safeSkill(bindings.controlSkills.broken, 'bindings.controlSkills.broken'),
            cases: bindings.controlSkills.cases,
        };
    }
    bindings.inputPaths = bindings.inputPaths.map((path, index) =>
        safeRelativePath(context.projectRoot, path, `bindings.inputPaths[${index}]`),
    );
    if (bindings.workflowEval !== undefined) {
        const binding = bindings.workflowEval;
        bindings.workflowEval = {
            ...binding,
            fixtureConfigPath: safeRelativePath(
                context.projectRoot,
                binding.fixtureConfigPath,
                'bindings.workflowEval.fixtureConfigPath',
            ),
            supportPaths: binding.supportPaths.map((path, index) =>
                safeRelativePath(context.projectRoot, path, `bindings.workflowEval.supportPaths[${index}]`),
            ),
            fixtures: binding.fixtures.map((fixture, index) => ({
                ...fixture,
                path: safeRelativePath(
                    context.projectRoot,
                    fixture.path,
                    `bindings.workflowEval.fixtures[${index}].path`,
                ),
            })),
        };
        // Design §4: exactly one mutable workflow; everything the comparator reads is protected.
        if (targetPaths.length !== 1) {
            throw rejection('invalid-bindings', 'a workflow-eval experiment mutates exactly one workflow target');
        }
    }
    if (!targetPaths.includes(bindings.targetPath)) {
        throw rejection(
            'invalid-bindings',
            `bindings.targetPath ${bindings.targetPath} is not one of the declared targetPaths`,
        );
    }
    const protectedPaths = new Set(bindingEvidencePaths(bindings));
    const overlap = targetPaths.find((path) => protectedPaths.has(path));
    if (overlap !== undefined) {
        throw rejection('unsafe-path', `target path overlaps a protected or evidence path: ${overlap}`);
    }

    const workflowEval = descriptor.kind === 'workflow-eval';
    const files = artifactFiles(
        runId,
        request.lineage !== undefined,
        workflowEval ? WORKFLOW_EVAL_RECIPE : GENERATED_ARTIFACTS.adapter,
    );
    // A loaded-skill experiment measures the candidate's instruction bytes, so every declared skill
    // file is a target (editable by the mutation loop) rather than a frozen input.
    const effectiveTargets =
        descriptor.kind === 'loaded-skill-behavior' && bindings.skillFiles !== undefined
            ? uniqueSorted([...targetPaths, ...bindings.skillFiles])
            : targetPaths;
    const runtimeCommand = context.runtimeCommand ?? IMPROVEMENT_RUNTIME_LABEL;
    const contract = normalizeContractOrReject({
        targetPaths: effectiveTargets,
        inputPaths: uniqueSorted([
            ...bindingEvidencePaths(bindings),
            files.bindings,
            files.resolution,
            ...(files.lineage === undefined ? [] : [files.lineage]),
            ...(files.memory === undefined ? [] : [files.memory]),
        ]),
        evaluatorPaths: [files.adapter, files.bindings],
        // workflow-eval measures through sealed requests serviced at the top level (design §6), never a process.
        ...(workflowEval
            ? { evaluator: { kind: 'workflow-eval-receipt', bindingsPath: files.bindings } }
            : {
                  evaluator: { command: runtimeCommand, args: [files.adapter, files.bindings, bindings.tuningCases] },
                  finalEvaluator: {
                      command: runtimeCommand,
                      args: [files.adapter, files.bindings, bindings.finalCases],
                  },
              }),
        metric: descriptor.metric,
        ...effectiveValues,
    });
    return {
        mode: 'profile',
        runId,
        profileId: descriptor.id,
        profileVersion: descriptor.version,
        descriptor,
        effectiveValues,
        valueSources,
        bindings,
        targetPaths: effectiveTargets,
        files,
        contract,
    };
}

function normalizeContractOrReject(value: unknown): NormalizedMeasuredImprovementContract {
    try {
        return normalizeMeasuredImprovementContract(value);
    } catch (error) {
        throw rejection('invalid-config', messageOf(error));
    }
}

/**
 * Contract mode: validate the request shape only.
 *
 * The authored file itself is read, normalized and hashed during preparation — a pure resolver has
 * no filesystem by construction, so content validation cannot happen here.
 */
function resolveContract(
    request: ImprovementContractRequest,
    context: ImprovementResolutionContext,
): ImprovementContractPlan {
    const runId = requireRunId(request.runId);
    const contractPath = safeRelativePath(context.projectRoot, request.contractPath, 'contractPath');
    return { mode: 'contract', runId, contractPath, files: artifactFiles(runId) };
}

/**
 * Resolve a preparation request without touching the filesystem.
 *
 * Never spawns a process, model, evaluator, version probe or health check: local string/number work
 * plus the injected catalog only.
 */
export function resolveImprovement(
    request: ImprovementPreparationRequest,
    context: ImprovementResolutionContext,
): ImprovementResolution {
    try {
        const plan = request.mode === 'profile' ? resolveProfile(request, context) : resolveContract(request, context);
        return { status: 'ready', reasonCode: 'ready', missingBindings: [], warnings: [], plan };
    } catch (error) {
        // Any other normalizer message is a malformed supplied value, never a crash.
        const resolved = error instanceof ResolutionRejection ? error : rejection('invalid-config', messageOf(error));
        return {
            status: statusFor(resolved.reasonCode),
            reasonCode: resolved.reasonCode,
            missingBindings: resolved.missingBindings,
            warnings: [resolved.message],
        };
    }
}

type ProjectFileStatus = 'ok' | 'missing' | 'unsafe';

/** Classify one declared input: present regular file, absent, or refused (directory/symlink escape). */
async function projectFileStatus(fs: FileSystem, root: string, relativePath: string): Promise<ProjectFileStatus> {
    const absolute = join(root, relativePath);
    const stat = await fs.stat(absolute);
    if (stat === null) return 'missing';
    if (!stat.isFile()) return 'unsafe';
    if (fs.realPath === undefined) return 'ok';
    return fs.realPath(absolute) === expectedRealPath(fs, root, absolute) ? 'ok' : 'unsafe';
}

/** Reuse a validated artifact set for an identical repeat; refuse anything else in this run. */
async function reconcileArtifacts(
    fs: FileSystem,
    projectRoot: string,
    files: ImprovementArtifactFiles,
    contractPath: string,
    resolutionIdentity: string,
    mode: ImprovementPreparationMode,
): Promise<ImprovementPreparationResult | null> {
    const absolute = (relativePath: string): string => join(projectRoot, relativePath);
    const resolutionExists = await fs.exists(absolute(files.resolution));
    if (!resolutionExists) {
        for (const path of [files.effectiveContract, files.bindings, files.adapter]) {
            if (await fs.exists(absolute(path))) {
                return failure(
                    'artifact-drift',
                    `partial preparation artifacts in ${files.artifactRoot}: resolution.json is missing; use a new run`,
                );
            }
        }
        return null;
    }
    let record: ImprovementPreparationRecord;
    try {
        record = JSON.parse(await fs.readFile(absolute(files.resolution))) as ImprovementPreparationRecord;
    } catch (error) {
        return failure('artifact-drift', `unreadable resolution record: ${messageOf(error)}; use a new run`);
    }
    if (record.schemaVersion !== 1 || record.mode !== mode) {
        return failure('artifact-drift', 'resolution record identity changed; use a new run');
    }
    if (record.resolutionIdentity !== resolutionIdentity) {
        return failure(
            'artifact-drift',
            `a different request already prepared ${files.artifactRoot}; use a new run instead of reshaping evidence`,
        );
    }
    for (const file of record.outputFiles) {
        const path = file.kind === 'generated' ? absolute(join(files.artifactRoot, file.name)) : absolute(file.name);
        if (!(await fs.exists(path))) {
            return failure('artifact-drift', `frozen artifact ${file.name} is missing; use a new run`);
        }
        if ((await fileHash(fs, path)) !== file.hash) {
            return failure('artifact-drift', `frozen artifact ${file.name} changed after preparation; use a new run`);
        }
    }
    return readyResult(files, contractPath, resolutionIdentity);
}

/**
 * Project the exact repeated-case call ceiling into the published resolution manifest.
 *
 * This is derived from the same frozen effective values and case documents the engine consumes; a
 * malformed case document is left to the evaluator's strict validation rather than changing
 * preparation's existing failure modes.
 */
/**
 * Worst-case fixture executions a workflow-eval experiment can request (design §7): every outer
 * repetition runs `samples` passes over the tuning fixtures for baseline, negative control and each
 * attempt, and over the holdout fixtures for both final substeps.
 */
function workflowEvalRunBound(plan: ImprovementProfilePlan): { callBound?: ImprovementRunCallBound } {
    const document = workflowEvalBindingsDocument(plan.bindings);
    const { repetitions, maxAttempts } = plan.effectiveValues;
    const tuningCases = document.fixtures.filter((fixture) => fixture.split === 'tuning').length;
    const finalCases = document.fixtures.length - tuningCases;
    return {
        callBound: {
            formula: 'repetitions*samples*((maxAttempts+2)*tuningCases+2*finalCases)',
            repetitions,
            maxAttempts,
            tuningCases,
            finalCases,
            samples: document.samples,
            maximumCalls: repetitions * document.samples * ((maxAttempts + 2) * tuningCases + 2 * finalCases),
        },
    };
}

/** Null when the bundled recipe is a meaningful workflow-eval comparison recipe, else why not. */
function workflowEvalRecipeError(bytes: string): string | null {
    let recipe: Record<string, unknown>;
    try {
        recipe = JSON.parse(bytes) as Record<string, unknown>;
    } catch {
        return 'is not JSON';
    }
    if (recipe.kind !== 'workflow-eval-comparison-recipe' || recipe.metric !== WORKFLOW_EVAL_METRIC) {
        return `must be a workflow-eval-comparison-recipe for ${WORKFLOW_EVAL_METRIC}`;
    }
    return null;
}

async function structuredPromptCallBound(
    plan: ImprovementProfilePlan,
    absolute: (relativePath: string) => string,
    fs: FileSystem,
): Promise<{ callBound?: ImprovementRunCallBound }> {
    if (plan.descriptor.kind === 'loaded-skill-behavior') {
        return await loadedSkillCallBound(plan, absolute, fs);
    }
    if (plan.descriptor.kind === 'workflow-eval') return workflowEvalRunBound(plan);
    if (plan.descriptor.kind !== 'structured-prompt') return {};
    try {
        const [tuning, final] = await Promise.all([
            fs.readFile(absolute(plan.bindings.tuningCases)),
            fs.readFile(absolute(plan.bindings.finalCases)),
        ]);
        const tuningDocument = JSON.parse(tuning) as unknown;
        const finalDocument = JSON.parse(final) as unknown;
        if (!Array.isArray(tuningDocument) || !Array.isArray(finalDocument)) return {};
        const { repetitions, maxAttempts } = plan.effectiveValues;
        const tuningCases = tuningDocument.length;
        const finalCases = finalDocument.length;
        return {
            callBound: {
                formula: 'repetitions*((2+maxAttempts)*tuningCases+2*finalCases)',
                repetitions,
                maxAttempts,
                tuningCases,
                finalCases,
                maximumCalls: repetitions * ((2 + maxAttempts) * tuningCases + 2 * finalCases),
            },
        };
    } catch {
        return {};
    }
}

/**
 * Declared bridge-call ceiling for a loaded-skill-behavior experiment (design §4.2).
 *
 * Two control calls per control case precede each split call, and the final split runs twice, so the
 * bound is `r * ((2+A)*(T+2C) + 2*(F+2C))`. A malformed case document is left to the adapter's strict
 * validation rather than inventing a number here.
 */
async function loadedSkillCallBound(
    plan: ImprovementProfilePlan,
    absolute: (relativePath: string) => string,
    fs: FileSystem,
): Promise<{ callBound?: ImprovementRunCallBound }> {
    try {
        const [tuning, final] = await Promise.all([
            fs.readFile(absolute(plan.bindings.tuningCases)),
            fs.readFile(absolute(plan.bindings.finalCases)),
        ]);
        const tuningDocument = JSON.parse(tuning) as unknown;
        const finalDocument = JSON.parse(final) as unknown;
        const controls = plan.bindings.controlSkills?.cases.length;
        if (!Array.isArray(tuningDocument) || !Array.isArray(finalDocument) || controls === undefined) return {};
        const { repetitions, maxAttempts } = plan.effectiveValues;
        const tuningCases = tuningDocument.length;
        const finalCases = finalDocument.length;
        return {
            callBound: {
                formula: 'repetitions*((2+maxAttempts)*(tuningCases+2*controlCases)+2*(finalCases+2*controlCases))',
                repetitions,
                maxAttempts,
                tuningCases,
                finalCases,
                controlCases: controls,
                maximumCalls:
                    repetitions * ((2 + maxAttempts) * (tuningCases + 2 * controls) + 2 * (finalCases + 2 * controls)),
            },
        };
    } catch {
        return {};
    }
}

async function prepareProfile(
    plan: ImprovementProfilePlan,
    context: { projectRoot: string; assetsRoot: string; fs: FileSystem },
): Promise<ImprovementPreparationResult> {
    const { projectRoot, assetsRoot, fs } = context;
    const assetStatus = await projectFileStatus(fs, assetsRoot, plan.descriptor.evaluatorAsset);
    if (assetStatus !== 'ok') {
        return failure(
            'missing-evaluator-asset',
            `bundled evaluator asset ${plan.descriptor.evaluatorAsset} is ${assetStatus === 'missing' ? 'missing' : 'not a regular file'}`,
        );
    }
    const evidencePaths = uniqueSorted([...plan.targetPaths, ...bindingEvidencePaths(plan.bindings)]);
    const unsafe: string[] = [];
    const missing: string[] = [];
    for (const path of evidencePaths) {
        const status = await projectFileStatus(fs, projectRoot, path);
        if (status === 'unsafe') unsafe.push(path);
        if (status === 'missing') missing.push(path);
    }
    if (unsafe.length > 0) {
        return failure('unsafe-path', `declared input is not a regular project file: ${unsafe.join(', ')}`);
    }
    if (missing.length > 0) {
        return failure('missing-evidence', `missing declared input: ${missing.join(', ')}`, missing);
    }

    const adapterBytes = await fs.readFile(join(assetsRoot, plan.descriptor.evaluatorAsset));
    if (plan.descriptor.kind === 'workflow-eval') {
        const recipeError = workflowEvalRecipeError(adapterBytes);
        if (recipeError !== null) {
            return failure(
                'missing-evaluator-asset',
                `bundled recipe ${plan.descriptor.evaluatorAsset} ${recipeError}`,
            );
        }
    }
    const projectFiles: ImprovementSemanticFileIdentity[] = [];
    for (const path of evidencePaths) {
        projectFiles.push({ path, hash: await fileHash(fs, join(projectRoot, path)) });
    }
    // Design §4.1: the three control modules must be distinct files, or calibration compares a
    // workload against itself and qualifies nothing.
    if (plan.bindings.controlPaths !== undefined) {
        const control = plan.bindings.controlPaths;
        const hashes = [control.low, control.high, control.wrong].map(
            (path) => projectFiles.find((file) => file.path === path)?.hash,
        );
        if (new Set(hashes).size !== hashes.length) {
            return failure(
                'invalid-bindings',
                'controlPaths.low, .high and .wrong must name three files with different content',
                ['controlPaths'],
            );
        }
    }
    const semanticInput: ImprovementSemanticInput = {
        schemaVersion: 1,
        mode: 'profile',
        profile: {
            id: plan.descriptor.id,
            version: plan.descriptor.version,
            kind: plan.descriptor.kind,
            descriptorHash: sha256(canonicalJson(plan.descriptor)),
        },
        adapterHash: sha256(adapterBytes),
        effectiveValues: plan.effectiveValues,
        valueSources: plan.valueSources,
        bindings: plan.bindings,
        ...(plan.lineageSnapshot === undefined
            ? {}
            : {
                  lineage: {
                      proposalId: plan.lineageSnapshot.proposal.id,
                      comparisonKey: plan.lineageSnapshot.comparisonKey,
                      snapshotHash: lineageSnapshotHash(plan.lineageSnapshot),
                  },
              }),
        files: projectFiles,
        execution: { runtime: IMPROVEMENT_RUNTIME_LABEL, identity: plan.bindings.execution?.identity ?? null },
    };
    const resolutionIdentity = sha256(canonicalJson(semanticInput));
    const existing = await reconcileArtifacts(
        fs,
        projectRoot,
        plan.files,
        plan.files.effectiveContract,
        resolutionIdentity,
        'profile',
    );
    if (existing !== null) return existing;

    const absolute = (relativePath: string): string => join(projectRoot, relativePath);
    await fs.ensureDir(absolute(plan.files.artifactRoot));
    await atomicWriteJson(
        absolute(plan.files.bindings),
        plan.descriptor.kind === 'workflow-eval' ? workflowEvalBindingsDocument(plan.bindings) : plan.bindings,
        fs,
    );
    await atomicWriteFile(absolute(plan.files.adapter), adapterBytes, fs);
    await atomicWriteJson(absolute(plan.files.effectiveContract), plan.contract, fs);
    if (plan.lineageSnapshot !== undefined && plan.files.lineage !== undefined && plan.files.memory !== undefined) {
        await atomicWriteJson(absolute(plan.files.lineage), plan.lineageSnapshot, fs);
        // The recall sidecar holds only the bounded partition, so reading it never implies a live read.
        await atomicWriteJson(absolute(plan.files.memory), plan.lineageSnapshot.recall, fs);
    }
    const outputFiles: ImprovementOutputFile[] = [
        {
            kind: 'generated',
            name: basename(plan.files.adapter),
            hash: await fileHash(fs, absolute(plan.files.adapter)),
        },
        {
            kind: 'generated',
            name: GENERATED_ARTIFACTS.bindings,
            hash: await fileHash(fs, absolute(plan.files.bindings)),
        },
        {
            kind: 'generated',
            name: GENERATED_ARTIFACTS.effectiveContract,
            hash: await fileHash(fs, absolute(plan.files.effectiveContract)),
        },
        ...(plan.files.lineage === undefined || plan.files.memory === undefined
            ? []
            : [
                  {
                      kind: 'generated' as const,
                      name: GENERATED_ARTIFACTS.lineage,
                      hash: await fileHash(fs, absolute(plan.files.lineage)),
                  },
                  {
                      kind: 'generated' as const,
                      name: GENERATED_ARTIFACTS.memory,
                      hash: await fileHash(fs, absolute(plan.files.memory)),
                  },
              ]),
        ...projectFiles.map((file) => ({ kind: 'project' as const, name: file.path, hash: file.hash })),
    ];
    const record: ImprovementPreparationRecord = {
        schemaVersion: 1,
        mode: 'profile',
        profileSnapshot: plan.descriptor,
        valueSources: plan.valueSources,
        semanticInput,
        resolutionIdentity,
        effectiveContractHash: sha256(canonicalJson(plan.contract)),
        outputFiles,
        ...(await structuredPromptCallBound(plan, absolute, fs)),
        createdAt: new Date().toISOString(),
    };
    // Published last: a reader never observes a resolution without its frozen inputs.
    await atomicWriteJson(absolute(plan.files.resolution), record, fs);
    return readyResult(plan.files, plan.files.effectiveContract, resolutionIdentity);
}

async function prepareContract(
    plan: ImprovementContractPlan,
    context: { projectRoot: string; fs: FileSystem },
): Promise<ImprovementPreparationResult> {
    const { projectRoot, fs } = context;
    const status = await projectFileStatus(fs, projectRoot, plan.contractPath);
    if (status === 'missing') {
        return failure('missing-evidence', `contract is missing: ${plan.contractPath}`, [plan.contractPath]);
    }
    if (status === 'unsafe') {
        return failure('unsafe-path', `contract is not a regular project file: ${plan.contractPath}`);
    }
    const absoluteContract = join(projectRoot, plan.contractPath);
    const text = await fs.readFile(absoluteContract);
    let raw: unknown;
    try {
        raw = /\.ya?ml$/i.test(plan.contractPath) ? parseYamlObject(text) : (JSON.parse(text) as unknown);
    } catch (error) {
        return failure('invalid-config', `contract is unreadable: ${messageOf(error)}`);
    }
    let normalized: NormalizedMeasuredImprovementContract;
    try {
        normalized = normalizeMeasuredImprovementContract(raw);
    } catch (error) {
        return failure('invalid-config', messageOf(error));
    }
    if (normalized.maxCostUsd !== undefined) return failure('unbounded-cost-required', UNBOUNDED_COST_REFUSAL);

    const contractHash = await fileHash(fs, absoluteContract);
    const semanticInput: ImprovementSemanticInput = {
        schemaVersion: 1,
        mode: 'contract',
        contractPath: plan.contractPath,
        files: [{ path: plan.contractPath, hash: contractHash }],
    };
    const resolutionIdentity = sha256(canonicalJson(semanticInput));
    const existing = await reconcileArtifacts(
        fs,
        projectRoot,
        plan.files,
        plan.contractPath,
        resolutionIdentity,
        'contract',
    );
    if (existing !== null) return existing;

    const record: ImprovementPreparationRecord = {
        schemaVersion: 1,
        mode: 'contract',
        valueSources: {},
        semanticInput,
        resolutionIdentity,
        effectiveContractHash: sha256(canonicalJson(normalized)),
        outputFiles: [{ kind: 'project', name: plan.contractPath, hash: contractHash }],
        createdAt: new Date().toISOString(),
    };
    await fs.ensureDir(join(projectRoot, plan.files.artifactRoot));
    await atomicWriteJson(join(projectRoot, plan.files.resolution), record, fs);
    // The authored contract remains the engine's authority; its path is never rewritten.
    return {
        status: 'ready',
        reasonCode: 'ready',
        missingBindings: [],
        warnings: [],
        contractPath: plan.contractPath,
        resolutionPath: plan.files.resolution,
        resolutionIdentity,
    };
}

/**
 * Bind the operator-declared proposal against the RESOLVED experiment (task 1537).
 *
 * The reader is injected so this module never opens a database; a missing reader is `unavailable`,
 * not a silently unbound run. The classification of recalled rows is pure (see `lineage.ts`).
 */
async function bindRequestedLineage(
    requested: { proposalId: string; measurementContext?: unknown },
    plan: ImprovementResolutionPlan,
    context: ImprovementPreparationContext,
): Promise<ReturnType<typeof bindImprovementLineage>> {
    if (context.lineageReader === undefined) {
        return {
            status: 'invalid',
            reasonCode: 'unknown-proposal',
            warnings: ['lineage binding needs the proposal/SIM reader, which this installation does not provide'],
        };
    }
    let inputs: ImprovementLineageInputs | null;
    try {
        inputs = await context.lineageReader(requested.proposalId);
    } catch (error) {
        return {
            status: 'invalid',
            reasonCode: 'unknown-proposal',
            warnings: [`lineage lookup failed: ${messageOf(error)}`],
        };
    }
    const targets = plan.mode === 'profile' ? plan.targetPaths : [];
    const contract = plan.mode === 'profile' ? plan.contract : undefined;
    const declared = (requested.measurementContext ?? {}) as { unit?: unknown; aggregation?: unknown };
    const resolved =
        contract === undefined
            ? {
                  // An explicit contract carries no unit/aggregation vocabulary, so the declared labels
                  // are the only ones available — they are required, never inferred.
                  metric: 'minimize' as const,
                  unit: String(declared.unit ?? ''),
                  aggregation: String(declared.aggregation ?? ''),
                  contract: {
                      targetPaths: [],
                      inputPaths: [],
                      evaluatorPaths: [],
                      evaluator: { command: '', args: [] },
                      metric: 'minimize' as const,
                      minGain: 0,
                      repetitions: 1,
                      maxAttempts: 1,
                      maxWallClockMs: 1,
                      evaluationTimeoutMs: 1,
                      maxConsecutiveMisses: 1,
                  },
              }
            : {
                  metric: contract.metric,
                  unit: plan.mode === 'profile' ? plan.descriptor.unit : '',
                  aggregation: plan.mode === 'profile' ? plan.descriptor.aggregation : '',
                  contract,
              };
    const binding = bindImprovementLineage({
        proposalId: requested.proposalId,
        measurementContext: requested.measurementContext,
        targets,
        resolved,
        inputs,
    });
    return binding;
}

/**
 * Prepare one run's improvement experiment.
 *
 * Filesystem effects only: no model, evaluator, version probe or capability check is spawned, and a
 * published artifact set is never repaired in place — inconsistent evidence fails closed as
 * `artifact-drift` and the operator starts a new run.
 */
export async function prepareImprovement(
    request: ImprovementPreparationRequest,
    context: ImprovementPreparationContext,
): Promise<ImprovementPreparationResult> {
    const projectRoot = resolve(context.projectRoot);
    const fs = context.fileSystem ?? createNodeFileSystem(projectRoot);
    let catalog: ReadonlyMap<string, ImprovementProfileDefinition>;
    try {
        catalog = request.mode === 'profile' ? await loadImprovementCatalog(fs, context.assetsRoot) : new Map();
    } catch (error) {
        return failure('invalid-profile', messageOf(error));
    }
    const resolution = resolveImprovement(request, {
        projectRoot,
        catalog,
        improvement: context.improvement,
        // The host's runtime binary is a materialization detail, never part of resolved semantics.
        runtimeCommand: context.runtimeCommand ?? process.execPath,
    });
    if (resolution.status !== 'ready' || resolution.plan === undefined) return toResult(resolution);
    const requestedLineage = request.lineage;
    if (requestedLineage === undefined) {
        return resolution.plan.mode === 'profile'
            ? prepareProfile(resolution.plan, { projectRoot, assetsRoot: context.assetsRoot, fs })
            : prepareContract(resolution.plan, { projectRoot, fs });
    }
    const bound = await bindRequestedLineage(requestedLineage, resolution.plan, context);
    if (bound.status !== 'ready' || bound.snapshot === undefined) {
        return {
            status: statusFor(bound.reasonCode === 'missing-proposal' ? 'missing-binding' : 'invalid-request'),
            reasonCode: bound.reasonCode,
            missingBindings: bound.reasonCode === 'missing-proposal' ? ['lineage.proposalId'] : [],
            warnings: bound.warnings,
        };
    }
    return resolution.plan.mode === 'profile'
        ? prepareProfile(
              { ...resolution.plan, lineageSnapshot: bound.snapshot },
              {
                  projectRoot,
                  assetsRoot: context.assetsRoot,
                  fs,
              },
          )
        : prepareContract(resolution.plan, { projectRoot, fs });
}
