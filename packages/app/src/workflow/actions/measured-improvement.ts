import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { getEnvVars, type ImprovementConfig, workflowEvalBindingsSchema } from '@gobing-ai/spur-config';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import {
    atomicWriteJson,
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
    parseYamlObject,
} from '@gobing-ai/ts-runtime';
import { configuredSecretValues, redactAndBound } from '../../observability/agent-execution';
import type { RecordMeasuredOutcomeInput, RecordMeasuredOutcomeResult } from '../../services/evolution-service';
import {
    allPaths,
    assertRegularFile,
    type EvaluatorCommand,
    expectedRealPath,
    fileHash,
    type ImprovementMetric,
    isReceiptEvaluator,
    type MeasuredImprovementContract,
    MeasuredImprovementError,
    type NormalizedMeasuredImprovementContract,
    normalizeMeasuredImprovementContract,
    objectRecord,
    relativeContractPath,
    sha256,
    UNBOUNDED_COST_REFUSAL,
} from '../improvement/contract';
import type { ImprovementLineageInputs } from '../improvement/lineage';
import { outcomeDeltaPayload, validateOutcomeEvidence } from '../improvement/outcome';
import {
    type ImprovementPreparationRequest,
    type ImprovementPreparationResult,
    prepareImprovement,
} from '../improvement/prepare';
import { readWorkflowEvalReceipt } from '../improvement/workflow-eval/receipt';
import { loadWorkflowEvalRequest, writeWorkflowEvalRequest } from '../improvement/workflow-eval/request';
import { childProcessEnv } from './child-env';

/** Composition-root inputs for goal/profile preparation; no config is reloaded by the action. */
export interface MeasuredImprovementPreparationOptions {
    /** Already-resolved bundled config root; never reloaded by the action. */
    assetsRoot?: string;
    /** Already-merged project/global improvement slice from the composition root. */
    improvement?: ImprovementConfig;
    /** Materialization-only host runtime command. */
    runtimeCommand?: string;
    /**
     * Read-only proposal/SIM access for lineage binding (task 1537).
     *
     * Injected lazily by the composition root: when a request carries no lineage the reader is never
     * called, so no database is opened for an ordinary experiment.
     */
    lineageReader?: (proposalId: string) => Promise<ImprovementLineageInputs | null>;
    /**
     * Atomic, idempotent outcome recorder (task 1538).
     *
     * Injected by the composition root over `EvolutionService.recordMeasuredOutcome`; omitted means
     * record-only mode is unavailable and the invocation fails closed instead of writing anything.
     */
    outcomeRecorder?: (input: RecordMeasuredOutcomeInput) => Promise<RecordMeasuredOutcomeResult>;
}

export type { EvaluatorCommand, ImprovementMetric, MeasuredImprovementContract };

const KIND = 'measured-improvement';
const STATE_VERSION = 1;
const CANDIDATE_PLACEHOLDER = '{candidateDir}';

interface RawSample {
    command: string;
    args: string[];
    stdout: string;
    stderr: string;
    exitCode: number | null;
    durationMs: number;
    outcome?: string;
}

interface Measurement {
    score: number;
    passed: boolean;
    costUsd: number | null;
    samples: RawSample[];
    evaluator: 'baseline' | 'negative' | 'candidate' | 'final';
}

interface AttemptRecord {
    attempt: number;
    outcome: 'accepted' | 'rejected' | 'interrupted' | 'blocked';
    reason: string;
    measurement: Measurement | null;
    recordedAt: string;
    parentSnapshot?: string;
    hypothesis?: string;
}

interface ImprovementState extends ReceiptState {
    schemaVersion: number;
    runId: string;
    workdir: string;
    executor: string;
    contract: NormalizedMeasuredImprovementContract;
    contractHash: string;
    contractPath: string | null;
    contractFileHash: string | null;
    sourceHashes: Record<string, string>;
    baselineHashes: Record<string, string>;
    incumbentHashes: Record<string, string>;
    paths: {
        root: string;
        baseline: string;
        negative: string;
        candidate: string;
        incumbent: string;
        receiptDir: string;
        negativeEditReceipt: string;
        candidateEditReceipt: string;
        state: string;
        finalReceipt: string;
    };
    startedAt: string;
    updatedAt: string;
    phase: 'negative-ready' | 'calibrated' | 'candidate-ready' | 'evaluated' | 'finalizing' | 'done' | 'blocked';
    status: 'running' | 'done' | 'blocked';
    calibration: 'pending' | 'pass' | 'failed';
    attemptsUsed: number;
    consecutiveMisses: number;
    receiptCount: number;
    baseline: Measurement;
    incumbent: Measurement;
    attempts: AttemptRecord[];
    finalValidation: {
        independent: boolean;
        limitation: string;
        baseline: Measurement | null;
        winner: Measurement | null;
        verdict: 'pending' | 'pass' | 'fail';
    };
    recovery: {
        interruptedCandidates: number;
        lastEvent: string | null;
    };
}

/** Which measurement step a workflow-eval request answers (the continuation cursor). */
type MeasurementOperation = 'initialize' | 'calibrate' | 'evaluate' | 'finalize-baseline' | 'finalize-winner';

/** The one sealed request a paused parent waits on (design workflow-eval-improvement §6). */
interface PendingMeasurement {
    kind: 'workflow-eval-measurement';
    operation: MeasurementOperation;
    label: Measurement['evaluator'];
    snapshot: string;
    snapshotHashes: Record<string, string>;
    sequence: number;
    outerRepetition: number;
    requestId: string;
    requestHash: string;
    requestPath: string;
    receiptPath: string;
    deadline: string;
    issuedAt: string;
}

/** Completed outer repetitions of the in-flight measurement; never re-requested on resume. */
interface MeasurementCheckpoint {
    operation: MeasurementOperation;
    scores: number[];
    passed: boolean;
    samples: RawSample[];
}

interface MeasurementResult {
    measurement: Measurement | null;
    reason?: string;
    samples?: RawSample[];
}

/** A measurement either completes or pauses the run on a sealed request. */
type MeasurementStep = MeasurementResult | { pause: ActionResult };

/** Additive workflow-eval state; legacy process-evaluator states simply omit it. */
interface ReceiptState {
    measurementSequence?: number;
    pendingMeasurement?: PendingMeasurement;
    measurementCheckpoint?: MeasurementCheckpoint;
    consumedRequestHashes?: string[];
    finalCheckpoint?: { baseline: MeasurementResult };
}

interface OperationOutcome {
    result: ActionResult;
    state?: ImprovementState;
}

function nowIso(): string {
    return new Date().toISOString();
}

async function assertDirectory(fs: FileSystem, projectRoot: string, path: string): Promise<void> {
    let existing = path;
    while (!(await fs.exists(existing))) {
        const parent = dirname(existing);
        if (parent === existing) throw new MeasuredImprovementError('missing workspace root');
        existing = parent;
    }
    const stat = await fs.stat(existing);
    if (
        !stat?.isDirectory() ||
        fs.realPath === undefined ||
        normalize(fs.realPath(existing)) !== expectedRealPath(fs, projectRoot, existing)
    ) {
        throw new MeasuredImprovementError(`snapshot root must be a real directory without symlinks: ${path}`);
    }
}

async function copySnapshot(
    fs: FileSystem,
    sourceRoot: string,
    destination: string,
    paths: readonly string[],
    projectRoot: string,
): Promise<void> {
    await assertDirectory(fs, projectRoot, sourceRoot);
    await assertDirectory(fs, projectRoot, destination);
    if (await fs.exists(destination)) await fs.deleteFile(destination);
    await fs.ensureDir(destination);
    for (const path of paths) {
        const source = join(sourceRoot, path);
        const destinationPath = join(destination, path);
        await fs.ensureDir(dirname(destinationPath));
        await fs.writeFile(destinationPath, await fs.readFile(source));
    }
}

async function listFiles(fs: FileSystem, root: string, projectRoot: string): Promise<string[]> {
    await assertDirectory(fs, projectRoot, root);
    const files: string[] = [];
    async function walk(current: string): Promise<void> {
        for (const entry of (await fs.readDir(current)).sort()) {
            const path = join(current, entry);
            const stat = await fs.stat(path);
            if (stat === null) continue;
            if (fs.realPath === undefined)
                throw new MeasuredImprovementError(`candidate path cannot be checked for symlinks: ${path}`);
            const real = normalize(fs.realPath(path));
            if (real !== expectedRealPath(fs, root, path))
                throw new MeasuredImprovementError(`candidate path must not be a symlink: ${path}`);
            if (stat.isDirectory()) await walk(path);
            else if (stat.isFile()) files.push(relative(root, path).replaceAll(sep, '/'));
            else throw new MeasuredImprovementError(`candidate contains unsupported file: ${path}`);
        }
    }
    await walk(root);
    return files.sort();
}

function layout(workdir: string, runId: string): ImprovementState['paths'] {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) throw new MeasuredImprovementError('runId must be a single safe path segment');
    const root = join(workdir, '.spur', 'run', `${runId}-measured-improvement`);
    return {
        root,
        baseline: join(root, 'baseline'),
        negative: join(root, 'negative'),
        candidate: join(root, 'candidate'),
        incumbent: join(root, 'incumbent-0'),
        receiptDir: join(root, 'receipts'),
        negativeEditReceipt: join(root, 'negative-edit.receipt'),
        candidateEditReceipt: join(root, 'candidate-edit.receipt'),
        state: join(root, 'state.json'),
        finalReceipt: join(root, 'receipt.json'),
    };
}

function stateVars(state: ImprovementState): Record<string, string> {
    return {
        __improvementRoot: state.paths.root,
        __candidateDir: state.paths.candidate,
        __negativeDir: state.paths.negative,
        __negativeWorkdir: state.executor === 'host' ? state.workdir : state.paths.negative,
        __candidateWorkdir: state.executor === 'host' ? state.workdir : state.paths.candidate,
        __negativeEditReceipt: state.paths.negativeEditReceipt,
        __candidateEditReceipt: state.paths.candidateEditReceipt,
        __improvementCalibration: state.calibration,
        __improvementDecision: state.phase === 'done' ? 'done' : state.phase === 'blocked' ? 'final' : '',
    };
}

function elapsedMs(state: ImprovementState): number {
    return Math.max(0, Date.now() - Date.parse(state.startedAt));
}

async function sourceIntegrity(fs: FileSystem, state: ImprovementState): Promise<string | null> {
    for (const [path, expected] of Object.entries(state.sourceHashes)) {
        const absolute = join(state.workdir, path);
        try {
            await assertRegularFile(fs, absolute, `source ${path}`, state.workdir);
            const actual = await fileHash(fs, absolute);
            if (actual !== expected) return `source file changed during run: ${path}`;
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }
    if (state.contractPath !== null) {
        try {
            await assertRegularFile(fs, join(state.workdir, state.contractPath), 'contractPath', state.workdir);
            if ((await fileHash(fs, join(state.workdir, state.contractPath))) !== state.contractFileHash) {
                return 'contract file changed during run';
            }
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }
    return null;
}

async function candidateIntegrity(fs: FileSystem, state: ImprovementState): Promise<string | null> {
    const allowed = new Set(allPaths(state.contract));
    const files = (await listFiles(fs, state.paths.candidate, state.workdir)).filter(
        (path) => !isExecutorReceipt(state, path),
    );
    const undeclared = files.find((path) => !allowed.has(path));
    if (undeclared !== undefined) return `candidate changed undeclared file: ${undeclared}`;
    for (const path of [...state.contract.inputPaths, ...state.contract.evaluatorPaths]) {
        if (!files.includes(path)) return `candidate removed protected file: ${path}`;
        const actual = await fileHash(fs, join(state.paths.candidate, path));
        if (actual !== state.sourceHashes[path]) return `candidate modified protected context: ${path}`;
    }
    for (const path of state.contract.targetPaths) {
        if (!files.includes(path)) return `candidate removed target file: ${path}`;
    }
    return null;
}

function isExecutorReceipt(state: ImprovementState, path: string): boolean {
    return (
        path === `.spur/run/${state.runId}-agent-session.json` ||
        path.startsWith(`.spur/run/${state.runId}/agent-sessions/`) ||
        // G82 1549: every `agent.run` stage writes a typed stage handoff beside its receipt, so the
        // run's own handoff directory and receipt files are engine evidence, never candidate output.
        path.startsWith(`.spur/run/${state.runId}/handoffs/`) ||
        path.startsWith(`.spur/run/${state.runId}/receipts/`)
    );
}

async function snapshotHashes(
    fs: FileSystem,
    state: ImprovementState,
    snapshot: string,
): Promise<Record<string, string>> {
    const allowed = new Set(allPaths(state.contract));
    const files = (await listFiles(fs, snapshot, state.workdir)).filter((path) => !isExecutorReceipt(state, path));
    const undeclared = files.find((path) => !allowed.has(path));
    if (undeclared !== undefined) throw new MeasuredImprovementError(`snapshot changed undeclared file: ${undeclared}`);
    const missing = [...allowed].find((path) => !files.includes(path));
    if (missing !== undefined) throw new MeasuredImprovementError(`snapshot removed declared file: ${missing}`);
    const hashes: Record<string, string> = {};
    for (const path of files) hashes[path] = await fileHash(fs, join(snapshot, path));
    return hashes;
}

async function unchangedSnapshot(
    fs: FileSystem,
    state: ImprovementState,
    snapshot: string,
    expected: Record<string, string>,
): Promise<string | null> {
    try {
        const actual = await snapshotHashes(fs, state, snapshot);
        for (const [path, hash] of Object.entries(expected)) {
            if (actual[path] !== hash) return `snapshot changed while evaluator ran: ${path}`;
        }
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
    return null;
}

function parseMeasurement(stdout: string, raw: RawSample, evaluator: Measurement['evaluator']): Measurement | string {
    const trimmed = stdout.trim();
    if (trimmed === '') return 'evaluator returned empty stdout';
    let value: unknown;
    try {
        value = JSON.parse(trimmed) as unknown;
    } catch {
        return 'evaluator output is not strict JSON';
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return 'evaluator output must be an object';
    const record = value as Record<string, unknown>;
    const score = record.score;
    if (typeof score !== 'number' || !Number.isFinite(score)) return 'evaluator score must be finite';
    if (typeof record.passed !== 'boolean') return 'evaluator passed must be boolean';
    const cost = record.costUsd;
    if (cost !== undefined && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0)) {
        return 'evaluator costUsd must be finite and non-negative';
    }
    return {
        score,
        passed: record.passed,
        costUsd: typeof cost === 'number' ? cost : null,
        samples: [raw],
        evaluator,
    };
}

async function evaluate(
    fs: FileSystem,
    processExecutor: ProcessExecutor,
    state: ImprovementState,
    snapshot: string,
    evaluator: EvaluatorCommand & { args: string[] },
    label: Measurement['evaluator'],
): Promise<{ measurement: Measurement | null; reason?: string; samples?: RawSample[] }> {
    const sourceError = await sourceIntegrity(fs, state);
    if (sourceError !== null) return { measurement: null, reason: sourceError };
    const initialSnapshot = await snapshotHashes(fs, state, snapshot);
    const samples: RawSample[] = [];
    const scores: number[] = [];
    let passed = true;
    let totalCost = 0;
    let allCostsKnown = true;
    for (let index = 0; index < state.contract.repetitions; index += 1) {
        const remaining = state.contract.maxWallClockMs - elapsedMs(state);
        if (remaining <= 0) return { measurement: null, reason: 'elapsed limit exhausted before evaluation' };
        const args = evaluator.args.map((arg) => arg.replaceAll(CANDIDATE_PLACEHOLDER, snapshot));
        const result = await processExecutor
            .run({
                command: evaluator.command,
                args,
                cwd: snapshot,
                env: childProcessEnv({
                    SPUR_IMPROVEMENT_CANDIDATE_DIR: snapshot,
                    SPUR_IMPROVEMENT_PHASE: label,
                }),
                timeout: Math.min(remaining, state.contract.evaluationTimeoutMs),
                rejectOnError: false,
                forceBuffered: true,
            })
            .catch((error: unknown) => ({ error }));
        if ('error' in result) {
            return {
                measurement: null,
                samples,
                reason: redactAndBound(String(result.error), configuredSecretValues(getEnvVars()), 4096),
            };
        }
        const raw: RawSample = {
            command: redactAndBound(result.command, configuredSecretValues(getEnvVars()), 4096),
            args: result.args.map((arg) => redactAndBound(arg, configuredSecretValues(getEnvVars()), 4096)),
            stdout: redactAndBound(result.stdout, configuredSecretValues(getEnvVars()), 65536),
            stderr: redactAndBound(result.stderr, configuredSecretValues(getEnvVars()), 65536),
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            ...(result.outcome !== undefined ? { outcome: result.outcome } : {}),
        };
        samples.push(raw);
        const snapshotError = await unchangedSnapshot(fs, state, snapshot, initialSnapshot);
        if (snapshotError !== null) return { measurement: null, reason: snapshotError, samples };
        const afterSourceError = await sourceIntegrity(fs, state);
        if (afterSourceError !== null) return { measurement: null, reason: afterSourceError, samples };
        if (result.exitCode !== 0 || result.outcome === 'timeout' || result.outcome === 'error') {
            return {
                measurement: null,
                reason: `evaluator process failed (${result.outcome ?? result.exitCode})`,
                samples,
            };
        }
        const parsed = parseMeasurement(result.stdout, raw, label);
        if (typeof parsed === 'string') return { measurement: null, reason: parsed, samples };
        scores.push(parsed.score);
        passed = passed && parsed.passed;
        if (parsed.costUsd === null) allCostsKnown = false;
        else totalCost += parsed.costUsd;
    }
    const finalSnapshotError = await unchangedSnapshot(fs, state, snapshot, initialSnapshot);
    if (finalSnapshotError !== null) return { measurement: null, reason: finalSnapshotError };
    return {
        measurement: {
            score: scores.reduce((sum, score) => sum + score, 0) / scores.length,
            passed,
            costUsd: allCostsKnown ? totalCost : null,
            samples,
            evaluator: label,
        },
    };
}

function improvement(
    contract: NormalizedMeasuredImprovementContract,
    candidate: Measurement,
    incumbent: Measurement,
): number {
    return contract.metric === 'maximize' ? candidate.score - incumbent.score : incumbent.score - candidate.score;
}

function isMeaningfulImprovement(
    contract: NormalizedMeasuredImprovementContract,
    candidate: Measurement,
    incumbent: Measurement,
): boolean {
    return (
        candidate.passed &&
        improvement(contract, candidate, incumbent) > 0 &&
        improvement(contract, candidate, incumbent) >= contract.minGain
    );
}

function invalidPreparation(message: string): ImprovementPreparationResult {
    return { status: 'invalid', reasonCode: 'invalid-request', missingBindings: [], warnings: [message] };
}

function preparationOutcome(result: ImprovementPreparationResult, profileId?: string): ActionResult {
    const setVars: Record<string, string> = {
        __improvementPreparationStatus: result.status,
        __improvementPreparationReason: result.reasonCode,
    };
    if (result.contractPath !== undefined) setVars.contractPath = result.contractPath;
    if (profileId !== undefined) setVars.profileId = profileId;
    return { ok: true, data: { operation: 'prepare', ...result }, setVars };
}

/** Runs bounded experiments while retaining the last validated incumbent. */
export class MeasuredImprovementActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(
        private readonly processExecutor: ProcessExecutor = new NodeProcessExecutor(),
        private readonly fileSystem: FileSystem = createNodeFileSystem(),
        private readonly preparation: MeasuredImprovementPreparationOptions = {},
    ) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const operation = options.operation;
        try {
            if (operation === 'prepare') return await this.prepare(options, context);
            if (operation === 'initialize') return (await this.initialize(options, context)).result;
            const state = await this.readState(context);
            if (operation === 'calibrate') return (await this.calibrate(state)).result;
            if (operation === 'restore') return (await this.restore(state)).result;
            if (operation === 'evaluate') return (await this.evaluateCandidate(state)).result;
            if (operation === 'finalize') return (await this.finalize(state)).result;
            return { ok: false, error: `measured-improvement: unknown operation ${String(operation)}` };
        } catch (error) {
            return {
                ok: false,
                error: `measured-improvement: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
    }

    /**
     * Record-only mode (task 1538; design §5).
     *
     * Consumes one evidence file, validates it, and records through the injected atomic writer. It
     * never enters initialization, candidate editing, calibration or finalization, edits no source,
     * and records no per-candidate trial.
     */
    private async recordOutcome(rawPath: unknown, context: ActionRunContext): Promise<ActionResult> {
        const setVars: Record<string, string> = { __improvementOutcomeStatus: 'refused' };
        if (typeof rawPath !== 'string' || rawPath.trim() === '') {
            return {
                ok: true,
                data: { operation: 'recordOutcome', status: 'refused', reasonCode: 'missing-evidence-path' },
                setVars: { ...setVars, __improvementOutcomeDetail: 'missing-evidence-path' },
            };
        }
        const workdir = context.workdir ?? process.cwd();
        const absolute = isAbsolute(rawPath) ? rawPath : join(workdir, rawPath);
        let raw: unknown;
        try {
            raw = JSON.parse(await this.fileSystem.readFile(absolute));
        } catch (error) {
            return {
                ok: true,
                data: {
                    operation: 'recordOutcome',
                    status: 'refused',
                    reasonCode: 'unreadable-evidence',
                    detail: error instanceof Error ? error.message : String(error),
                },
                setVars: { ...setVars, __improvementOutcomeDetail: 'unreadable-evidence' },
            };
        }
        const validation = validateOutcomeEvidence(raw);
        if (validation.status !== 'ready' || validation.evidence === undefined || validation.trialId === undefined) {
            return {
                ok: true,
                data: {
                    operation: 'recordOutcome',
                    status: 'refused',
                    reasonCode: validation.reasonCode,
                    warnings: validation.warnings,
                },
                setVars: { ...setVars, __improvementOutcomeDetail: validation.reasonCode },
            };
        }
        const recorder = this.preparation.outcomeRecorder;
        if (recorder === undefined) {
            return {
                ok: true,
                data: { operation: 'recordOutcome', status: 'refused', reasonCode: 'recorder-unavailable' },
                setVars: { ...setVars, __improvementOutcomeDetail: 'recorder-unavailable' },
            };
        }
        const evidence = validation.evidence;
        try {
            const result = await recorder({
                proposalId: evidence.proposalId,
                experimentRunId: evidence.experimentRunId,
                trialId: validation.trialId,
                decision: evidence.decision,
                measuredDeltaJson: outcomeDeltaPayload(evidence, validation.decisionFingerprint as string),
                expectedStatus: evidence.proposalSnapshot.status,
                expectedUpdatedAt: evidence.proposalSnapshot.updatedAt,
                ...(evidence.rejection === undefined ? {} : { rootCause: evidence.rejection.rootCause }),
            });
            return {
                ok: true,
                data: {
                    operation: 'recordOutcome',
                    status: result.replayed ? 'replayed' : 'recorded',
                    trialId: result.trial.id,
                    decision: evidence.decision,
                    decisionFingerprint: validation.decisionFingerprint,
                },
                setVars: {
                    __improvementOutcomeStatus: result.replayed ? 'replayed' : 'recorded',
                    __improvementOutcomeDetail: evidence.decision,
                    __improvementOutcomeTrialId: result.trial.id,
                },
            };
        } catch (error) {
            return {
                ok: true,
                data: {
                    operation: 'recordOutcome',
                    status: 'refused',
                    reasonCode: 'refused-by-ledger',
                    detail: error instanceof Error ? error.message : String(error),
                },
                setVars: { ...setVars, __improvementOutcomeDetail: 'refused-by-ledger' },
            };
        }
    }

    private async prepare(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const outcomeEvidencePath = options.outcomeEvidencePath;
        if (outcomeEvidencePath !== undefined && outcomeEvidencePath !== '') {
            return this.recordOutcome(outcomeEvidencePath, context);
        }
        const profileProjection = options.profileId;
        if (profileProjection !== undefined && typeof profileProjection !== 'string') {
            return preparationOutcome(invalidPreparation('profileId projection must be a string'));
        }
        const raw = options.preparationRequest;
        if (raw === undefined || raw === '') {
            if (typeof profileProjection === 'string' && profileProjection !== '') {
                return preparationOutcome(
                    invalidPreparation('profileId requires a nonempty profile preparationRequest'),
                );
            }
            // Compatibility route: the authored contractPath stays the sole authority and no managed
            // preparation directory, profile default or extra validation pass is introduced.
            return preparationOutcome({
                status: 'ready',
                reasonCode: 'ready',
                missingBindings: [],
                warnings: [],
            });
        }
        if (typeof raw !== 'string') {
            return preparationOutcome(invalidPreparation('preparationRequest must be a JSON string'));
        }
        let parsed: unknown;
        try {
            // The transport is parsed exactly once; the resolver receives the typed object directly.
            parsed = JSON.parse(raw) as unknown;
        } catch (error) {
            return preparationOutcome(
                invalidPreparation(
                    `preparationRequest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
                ),
            );
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return preparationOutcome(invalidPreparation('preparationRequest must contain one JSON object'));
        }
        const supplied = parsed as Record<string, unknown>;
        if (supplied.runId !== undefined && supplied.runId !== context.runId) {
            return preparationOutcome(invalidPreparation('preparationRequest runId conflicts with context.runId'));
        }
        const mode = supplied.mode;
        if (mode !== 'profile' && mode !== 'contract') {
            return preparationOutcome(invalidPreparation('preparationRequest mode must be profile or contract'));
        }
        if (mode === 'profile') {
            if (
                typeof profileProjection === 'string' &&
                profileProjection !== '' &&
                profileProjection !== supplied.profileId
            ) {
                return preparationOutcome(invalidPreparation('profileId projection conflicts with preparationRequest'));
            }
            if (options.contractPath !== undefined && options.contractPath !== '') {
                return preparationOutcome(
                    invalidPreparation('contractPath conflicts with a profile preparationRequest'),
                );
            }
        } else {
            if (typeof profileProjection === 'string' && profileProjection !== '') {
                return preparationOutcome(invalidPreparation('profileId conflicts with contract preparation mode'));
            }
            if (
                typeof options.contractPath === 'string' &&
                options.contractPath !== '' &&
                options.contractPath !== supplied.contractPath
            ) {
                return preparationOutcome(invalidPreparation('contractPath conflicts with preparationRequest'));
            }
        }
        const request = { ...supplied, runId: context.runId } as ImprovementPreparationRequest;
        const projectedProfileId =
            mode === 'profile' && typeof supplied.profileId === 'string' ? supplied.profileId : undefined;
        if (mode === 'profile' && (this.preparation.assetsRoot === undefined || this.preparation.assetsRoot === '')) {
            return preparationOutcome(
                {
                    status: 'unavailable',
                    reasonCode: 'missing-evaluator-asset',
                    missingBindings: [],
                    warnings: ['bundled improvement assets are unavailable in this installation'],
                },
                projectedProfileId,
            );
        }
        const result = await prepareImprovement(request, {
            projectRoot: context.workdir ?? process.cwd(),
            assetsRoot: this.preparation.assetsRoot ?? '',
            ...(this.preparation.improvement !== undefined ? { improvement: this.preparation.improvement } : {}),
            ...(this.preparation.runtimeCommand !== undefined
                ? { runtimeCommand: this.preparation.runtimeCommand }
                : {}),
            ...(this.preparation.lineageReader !== undefined ? { lineageReader: this.preparation.lineageReader } : {}),
            fileSystem: this.fileSystem,
        });
        return preparationOutcome(result, projectedProfileId);
    }

    private statePath(context: ActionRunContext): string {
        return layout(context.workdir ?? process.cwd(), context.runId).state;
    }

    private async readState(context: ActionRunContext): Promise<ImprovementState> {
        const path = this.statePath(context);
        if (!(await this.fileSystem.exists(path))) throw new MeasuredImprovementError(`state is missing: ${path}`);
        await assertRegularFile(this.fileSystem, path, 'experiment state', context.workdir ?? process.cwd());
        const parsed = JSON.parse(await this.fileSystem.readFile(path)) as ImprovementState;
        if (parsed.schemaVersion !== STATE_VERSION || parsed.runId !== context.runId) {
            throw new MeasuredImprovementError('state identity or schema does not match this workflow run');
        }
        if (parsed.paths.state !== path || parsed.workdir !== (context.workdir ?? process.cwd())) {
            throw new MeasuredImprovementError('state workspace identity does not match this workflow run');
        }
        if (sha256(JSON.stringify(parsed.contract)) !== parsed.contractHash) {
            throw new MeasuredImprovementError('state contract hash does not match the frozen contract');
        }
        const canonical = layout(parsed.workdir, parsed.runId);
        for (const [key, expected] of Object.entries(canonical)) {
            if (key !== 'incumbent' && parsed.paths[key as keyof ImprovementState['paths']] !== expected) {
                throw new MeasuredImprovementError(`state path identity changed: ${key}`);
            }
        }
        if (
            dirname(parsed.paths.incumbent) !== canonical.root ||
            !/^incumbent-\d+$/.test(relative(canonical.root, parsed.paths.incumbent))
        ) {
            throw new MeasuredImprovementError('incumbent path escapes the experiment');
        }
        const declared = [...new Set(allPaths(parsed.contract))].sort();
        for (const hashes of [parsed.sourceHashes, parsed.baselineHashes, parsed.incumbentHashes]) {
            if (
                JSON.stringify(Object.keys(hashes).sort()) !== JSON.stringify(declared) ||
                Object.values(hashes).some((hash) => !/^[a-f0-9]{64}$/.test(hash))
            ) {
                throw new MeasuredImprovementError('state hash identities do not match declared files');
            }
        }
        for (const [snapshot, hashes] of [
            [parsed.paths.baseline, parsed.baselineHashes],
            [parsed.paths.incumbent, parsed.incumbentHashes],
        ] as const) {
            const drift = await unchangedSnapshot(this.fileSystem, parsed, snapshot, hashes);
            if (drift !== null) throw new MeasuredImprovementError(drift);
        }
        return parsed;
    }

    private async persist(state: ImprovementState, receipt: Record<string, unknown>): Promise<void> {
        state.updatedAt = nowIso();
        const receiptPath = join(state.paths.receiptDir, `${String(state.receiptCount).padStart(4, '0')}.json`);
        state.receiptCount += 1;
        await atomicWriteJson(receiptPath, receipt, this.fileSystem);
        await atomicWriteJson(state.paths.state, state, this.fileSystem);
    }

    private async initialize(options: Record<string, unknown>, context: ActionRunContext): Promise<OperationOutcome> {
        const workdir = context.workdir ?? process.cwd();
        const contractValue = options.contract;
        let rawContract: unknown = contractValue;
        let contractPath: string | null = null;
        if (rawContract === undefined) {
            contractPath = relativeContractPath(workdir, options.contractPath, 'contractPath');
            const absolute = join(workdir, contractPath);
            await assertRegularFile(this.fileSystem, absolute, 'contractPath', workdir);
            const text = await this.fileSystem.readFile(absolute);
            rawContract = /\.ya?ml$/i.test(contractPath) ? parseYamlObject(text) : (JSON.parse(text) as unknown);
        }
        const normalizedContract = normalizeMeasuredImprovementContract(rawContract);
        for (const evaluator of [normalizedContract.evaluator, normalizedContract.finalEvaluator]) {
            if (evaluator === undefined || isReceiptEvaluator(evaluator)) continue;
            for (const arg of [evaluator.command, ...evaluator.args]) {
                if (!/\.(?:mjs|cjs|js|ts|py|sh|json|jsonl|csv)$/.test(arg)) continue;
                const path = relativeContractPath(workdir, arg, 'evaluator dependency');
                if (!allPaths(normalizedContract).includes(path)) {
                    throw new MeasuredImprovementError(`evaluator dependency must be declared and frozen: ${path}`);
                }
            }
        }
        if (normalizedContract.maxCostUsd !== undefined) {
            throw new MeasuredImprovementError(UNBOUNDED_COST_REFUSAL);
        }
        const paths = layout(workdir, context.runId);
        if (await this.fileSystem.exists(paths.state)) {
            // A receipt-measured baseline re-enters here after its request was serviced (design §6).
            const existing = await this.readState(context);
            const resumable =
                existing.contractHash === sha256(JSON.stringify(normalizedContract)) &&
                (existing.pendingMeasurement?.operation === 'initialize' ||
                    existing.measurementCheckpoint?.operation === 'initialize');
            if (!resumable) throw new MeasuredImprovementError('run is already initialized');
            return await this.measureBaseline(existing, options);
        }
        const normalizedPaths = allPaths(normalizedContract).map((path) =>
            relativeContractPath(workdir, path, 'contract path'),
        );
        const sourceHashes: Record<string, string> = {};
        for (const path of normalizedPaths) {
            const absolute = join(workdir, path);
            await assertRegularFile(this.fileSystem, absolute, `source ${path}`, workdir);
            sourceHashes[path] = await fileHash(this.fileSystem, absolute);
        }
        const state: ImprovementState = {
            schemaVersion: STATE_VERSION,
            runId: context.runId,
            workdir,
            executor: context.vars.executor ?? 'host',
            contract: normalizedContract,
            contractHash: sha256(JSON.stringify(normalizedContract)),
            contractPath,
            contractFileHash:
                contractPath === null ? null : await fileHash(this.fileSystem, join(workdir, contractPath)),
            sourceHashes,
            baselineHashes: { ...sourceHashes },
            incumbentHashes: { ...sourceHashes },
            paths,
            startedAt: nowIso(),
            updatedAt: nowIso(),
            phase: 'negative-ready',
            status: 'running',
            calibration: 'pending',
            attemptsUsed: 0,
            consecutiveMisses: 0,
            receiptCount: 0,
            baseline: undefined as unknown as Measurement,
            incumbent: undefined as unknown as Measurement,
            attempts: [],
            finalValidation: {
                independent: isReceiptEvaluator(normalizedContract.evaluator),
                limitation: isReceiptEvaluator(normalizedContract.evaluator)
                    ? "final validation uses the declared holdout fixtures; their semantic independence is the case author's responsibility and no sandbox guarantee is claimed"
                    : normalizedContract.finalEvaluator === undefined
                      ? 'final validation reuses the evaluator; no independent holdout or sandbox guarantee is claimed'
                      : 'a separate final command is declared, but independent cases and host isolation are not proven',
                baseline: null,
                winner: null,
                verdict: 'pending',
            },
            recovery: { interruptedCandidates: 0, lastEvent: null },
        };
        const snapshotPaths = normalizedPaths;
        await copySnapshot(this.fileSystem, workdir, paths.baseline, snapshotPaths, workdir);
        await copySnapshot(this.fileSystem, workdir, paths.negative, snapshotPaths, workdir);
        await copySnapshot(this.fileSystem, workdir, paths.candidate, snapshotPaths, workdir);
        await copySnapshot(this.fileSystem, workdir, paths.incumbent, snapshotPaths, workdir);
        if (isReceiptEvaluator(normalizedContract.evaluator)) {
            await this.validateReceiptBindings(state, normalizedContract.evaluator.bindingsPath);
        }
        return await this.measureBaseline(state, options);
    }

    /**
     * Workflow-eval scope (design §4): exactly one workflow target, every fixture/config/support file
     * frozen as protected input, nonempty disjoint tuning/holdout splits with nonidentical bodies.
     */
    private async validateReceiptBindings(state: ImprovementState, bindingsPath: string): Promise<void> {
        const parsed = workflowEvalBindingsSchema.safeParse(
            JSON.parse(await this.fileSystem.readFile(join(state.paths.baseline, bindingsPath))),
        );
        if (!parsed.success)
            throw new MeasuredImprovementError(`workflow-eval bindings are invalid: ${parsed.error.message}`);
        const bindings = parsed.data;
        const { targetPaths, inputPaths } = state.contract;
        if (targetPaths.length !== 1 || targetPaths[0] !== normalize(bindings.workflowPath)) {
            throw new MeasuredImprovementError(
                'workflow-eval contracts mutate exactly one target: bindings.workflowPath',
            );
        }
        for (const path of [
            bindings.fixtureConfigPath,
            ...bindings.supportPaths,
            ...bindings.fixtures.map((f) => f.path),
        ]) {
            if (!inputPaths.includes(normalize(path))) {
                throw new MeasuredImprovementError(`workflow-eval file must be a frozen protected input: ${path}`);
            }
        }
        const names = bindings.fixtures.map((f) => f.name);
        if (new Set(names).size !== names.length)
            throw new MeasuredImprovementError('workflow-eval fixture names must be unique');
        const tuning = bindings.fixtures.filter((f) => f.split === 'tuning');
        const holdout = bindings.fixtures.filter((f) => f.split === 'holdout');
        if (tuning.length === 0 || holdout.length === 0) {
            throw new MeasuredImprovementError('workflow-eval needs nonempty tuning and holdout fixture splits');
        }
        const tuningHashes = new Set(tuning.map((f) => state.sourceHashes[normalize(f.path)]));
        const shared = holdout.find((f) => tuningHashes.has(state.sourceHashes[normalize(f.path)]));
        if (shared !== undefined) {
            throw new MeasuredImprovementError(
                `holdout fixture ${shared.name} has the same content as a tuning fixture`,
            );
        }
    }

    private async measureBaseline(
        state: ImprovementState,
        options: Record<string, unknown>,
    ): Promise<OperationOutcome> {
        const { paths, contract: normalizedContract, sourceHashes } = state;
        const step = await this.measure(state, paths.baseline, 'baseline', 'initialize');
        if ('pause' in step) return { result: step.pause, state };
        const baseline = step;
        if (baseline.measurement === null || !baseline.measurement.passed) {
            // Baseline only: a candidate's failure reason reaches later edit rounds, so evaluator output stays out of it.
            const printed = baseline.measurement === null ? baseline.samples?.at(-1)?.stderr.trim().slice(-1000) : '';
            const message = `baseline evaluation failed: ${baseline.reason ?? 'hard correctness failed'}${printed ? `: ${printed}` : ''}`;
            if (typeof options.profileId === 'string' && options.profileId !== '') {
                const unavailable = baseline.measurement === null;
                return {
                    result: {
                        ok: false,
                        // The explicit-contract error text is unchanged; goal/profile callers also get
                        // a structured reason instead of parsing that text.
                        error: `${KIND}: ${message}`,
                        data: {
                            operation: 'initialize',
                            status: unavailable ? 'unavailable' : 'repair-required',
                            reasonCode: unavailable ? 'baseline-unavailable' : 'repair-required',
                            baseline,
                        },
                    },
                };
            }
            throw new MeasuredImprovementError(message);
        }
        state.baseline = baseline.measurement;
        state.incumbent = baseline.measurement;
        await this.persist(state, {
            operation: 'initialize',
            contractHash: state.contractHash,
            sourceHashes,
            baseline,
            limits: normalizedContract,
            isolation: 'run-local file snapshots; not a security sandbox',
        });
        return {
            result: {
                ok: true,
                data: { operation: 'initialize', baseline, receipt: paths.state },
                setVars: stateVars(state),
            },
            state,
        };
    }

    /** One measurement: a process evaluator runs inline; a receipt evaluator may pause instead. */
    private async measure(
        state: ImprovementState,
        snapshot: string,
        label: Measurement['evaluator'],
        operation: MeasurementOperation,
    ): Promise<MeasurementStep> {
        const evaluator = state.contract.evaluator;
        if (isReceiptEvaluator(evaluator)) return await this.measureReceipt(state, snapshot, label, operation);
        const command = label === 'final' ? (state.contract.finalEvaluator ?? evaluator) : evaluator;
        return await evaluate(this.fileSystem, this.processExecutor, state, snapshot, command, label);
    }

    /**
     * Workflow-eval measurement (design §6): consume the pending receipt once, checkpoint it, and
     * either issue the next outer-repetition request (pausing) or return the completed mean. The
     * comparator is never launched here; a missing receipt re-pauses without mutating anything.
     */
    private async measureReceipt(
        state: ImprovementState,
        snapshot: string,
        label: Measurement['evaluator'],
        operation: MeasurementOperation,
    ): Promise<MeasurementStep> {
        const pending = state.pendingMeasurement;
        if (pending !== undefined) {
            if (pending.operation !== operation || pending.snapshot !== snapshot) {
                throw new MeasuredImprovementError(
                    `pending measurement ${pending.requestId} belongs to ${pending.operation}, not ${operation}`,
                );
            }
            const loaded = await loadWorkflowEvalRequest(state.workdir, pending.requestPath);
            if (loaded.requestHash !== pending.requestHash || loaded.request.requestId !== pending.requestId) {
                throw new MeasuredImprovementError(`pending request ${pending.requestId} was replaced`);
            }
            if (!(await this.fileSystem.exists(pending.receiptPath))) {
                return { pause: this.pauseResult(state, pending) };
            }
            const consumed = state.consumedRequestHashes ?? [];
            if (consumed.includes(pending.requestHash)) {
                throw new MeasuredImprovementError(`request ${pending.requestId} was already consumed`);
            }
            const { receipt, receiptHash } = await readWorkflowEvalReceipt(
                loaded.requestDir,
                loaded.request,
                loaded.requestHash,
            );
            let failure: string | null = null;
            const deadlineMs = Date.parse(pending.deadline);
            const completedMs = Date.parse(receipt.completedAt);
            if (
                !Number.isFinite(deadlineMs) ||
                !Number.isFinite(completedMs) ||
                Date.now() > deadlineMs ||
                completedMs > deadlineMs
            ) {
                failure = `late receipt: request ${pending.requestId} deadline ${pending.deadline} passed`;
            } else {
                failure =
                    (await unchangedSnapshot(this.fileSystem, state, snapshot, pending.snapshotHashes)) ??
                    (await sourceIntegrity(this.fileSystem, state));
                if (failure === null && (receipt.status !== 'measured' || receipt.score === null)) {
                    failure = `measurement refused: ${receipt.reason ?? 'no qualified score'}`;
                }
            }
            state.consumedRequestHashes = [...consumed, pending.requestHash];
            state.pendingMeasurement = undefined;
            const sample: RawSample = {
                command: 'workflow-eval-receipt',
                args: [pending.requestId],
                stdout: JSON.stringify({
                    receiptHash,
                    status: receipt.status,
                    passed: receipt.passed,
                    score: receipt.score,
                    reason: receipt.reason,
                    costUsd: null,
                    costLimitation: receipt.costLimitation,
                }),
                stderr: '',
                exitCode: 0,
                // The external wait is part of the measured interval and counts against elapsed limits.
                durationMs: Math.max(0, Date.now() - Date.parse(pending.issuedAt)),
            };
            const checkpoint = state.measurementCheckpoint ?? { operation, scores: [], passed: true, samples: [] };
            checkpoint.samples.push(sample);
            if (failure !== null) {
                const samples = checkpoint.samples;
                state.measurementCheckpoint = undefined;
                await this.persist(state, {
                    operation: 'measurement',
                    outcome: 'rejected',
                    requestId: pending.requestId,
                    receiptHash,
                    reason: failure,
                });
                return { measurement: null, reason: failure, samples };
            }
            checkpoint.scores.push(receipt.score as number);
            checkpoint.passed = checkpoint.passed && receipt.passed;
            state.measurementCheckpoint = checkpoint;
            await this.persist(state, {
                operation: 'measurement',
                outcome: 'consumed',
                requestId: pending.requestId,
                receiptHash,
            });
        }
        const checkpoint = state.measurementCheckpoint ?? { operation, scores: [], passed: true, samples: [] };
        if (checkpoint.operation !== operation) {
            throw new MeasuredImprovementError(
                `measurement checkpoint belongs to ${checkpoint.operation}, not ${operation}`,
            );
        }
        if (checkpoint.scores.length >= state.contract.repetitions) {
            state.measurementCheckpoint = undefined;
            return {
                measurement: {
                    score: checkpoint.scores.reduce((sum, score) => sum + score, 0) / checkpoint.scores.length,
                    passed: checkpoint.passed,
                    // Legacy tokenCost is history-window data: the experiment cost stays unknown (design §7).
                    costUsd: null,
                    samples: checkpoint.samples,
                    evaluator: label,
                },
            };
        }
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) return { measurement: null, reason: sourceError, samples: checkpoint.samples };
        const remaining = state.contract.maxWallClockMs - elapsedMs(state);
        if (remaining <= 0) {
            return {
                measurement: null,
                reason: 'elapsed limit exhausted before evaluation',
                samples: checkpoint.samples,
            };
        }
        const evaluator = state.contract.evaluator as { bindingsPath: string };
        const bindings = workflowEvalBindingsSchema.parse(
            JSON.parse(await this.fileSystem.readFile(join(snapshot, evaluator.bindingsPath))),
        );
        const snapshotHashesNow = await snapshotHashes(this.fileSystem, state, snapshot);
        const sequence = (state.measurementSequence ?? 0) + 1;
        const timeoutMs = Math.min(remaining, state.contract.evaluationTimeoutMs);
        const issued = await writeWorkflowEvalRequest({
            workdir: state.workdir,
            parentRunId: state.runId,
            sequence,
            operation,
            label,
            attempt: state.attemptsUsed,
            outerRepetition: checkpoint.scores.length,
            split: label === 'final' ? 'final' : 'tuning',
            bindings,
            bindingsRoot: snapshot,
            candidateRoot: snapshot,
            deadline: new Date(Date.now() + timeoutMs).toISOString(),
            timeoutMs,
        });
        state.measurementSequence = sequence;
        state.measurementCheckpoint = checkpoint;
        state.pendingMeasurement = {
            kind: 'workflow-eval-measurement',
            operation,
            label,
            snapshot,
            snapshotHashes: snapshotHashesNow,
            sequence,
            outerRepetition: checkpoint.scores.length,
            requestId: issued.request.requestId,
            requestHash: issued.requestHash,
            requestPath: issued.requestPath,
            receiptPath: join(issued.requestDir, 'result.json'),
            deadline: issued.request.deadline,
            issuedAt: nowIso(),
        };
        await this.persist(state, {
            operation: 'measurement-request',
            requestId: issued.request.requestId,
            requestHash: issued.requestHash,
            requestPath: issued.requestPath,
            measurementOperation: operation,
            outerRepetition: checkpoint.scores.length,
        });
        return { pause: this.pauseResult(state, state.pendingMeasurement) };
    }

    private pauseResult(state: ImprovementState, pending: PendingMeasurement): ActionResult {
        return {
            ok: true,
            pause: true,
            data: {
                operation: pending.operation,
                pause: {
                    kind: 'measurement',
                    request: { id: pending.requestId, path: pending.requestPath, hash: pending.requestHash },
                },
            },
            setVars: stateVars(state),
        };
    }

    private async calibrate(state: ImprovementState): Promise<OperationOutcome> {
        if (state.phase !== 'negative-ready')
            throw new MeasuredImprovementError('calibration is only allowed once before candidates');
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) throw new MeasuredImprovementError(sourceError);
        const step = await this.measure(state, state.paths.negative, 'negative', 'calibrate');
        if ('pause' in step) return { result: step.pause, state };
        const negative = step;
        const distinguishable =
            negative.measurement !== null &&
            (!negative.measurement.passed || improvement(state.contract, state.baseline, negative.measurement) > 0);
        state.calibration = distinguishable ? 'pass' : 'failed';
        state.phase = distinguishable ? 'calibrated' : 'blocked';
        state.status = distinguishable ? 'running' : 'blocked';
        await this.persist(state, {
            operation: 'calibrate',
            negative,
            distinguishable,
            reason: distinguishable
                ? null
                : (negative.reason ?? 'negative control was not distinguishable from baseline'),
        });
        return {
            result: {
                ok: true,
                data: { operation: 'calibrate', outcome: distinguishable ? 'calibrated' : 'blocked', negative },
                setVars: { ...stateVars(state), __improvementCalibration: state.calibration },
            },
            state,
        };
    }

    private async restore(state: ImprovementState): Promise<OperationOutcome> {
        if (state.status === 'done')
            throw new MeasuredImprovementError('finalized experiments cannot admit new candidates');
        if (state.calibration !== 'pass')
            throw new MeasuredImprovementError('candidate admission requires calibration');
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) throw new MeasuredImprovementError(sourceError);
        if (state.phase === 'candidate-ready') {
            state.attemptsUsed += 1;
            state.consecutiveMisses += 1;
            state.recovery.interruptedCandidates += 1;
            state.recovery.lastEvent = 'candidate workspace existed without a completed evaluation; restored incumbent';
            state.attempts.push({
                attempt: state.attemptsUsed,
                outcome: 'interrupted',
                reason: state.recovery.lastEvent,
                measurement: null,
                recordedAt: nowIso(),
            });
        }
        if (state.status === 'blocked') {
            await copySnapshot(
                this.fileSystem,
                state.paths.incumbent,
                state.paths.candidate,
                allPaths(state.contract),
                state.workdir,
            );
            state.phase = 'finalizing';
            await this.persist(state, {
                operation: 'restore',
                admitted: false,
                reason: 'run is blocked; no further candidate admission',
                recovery: state.recovery,
            });
            return {
                result: {
                    ok: true,
                    data: { operation: 'restore', admitted: false, reason: 'run is blocked' },
                    setVars: { ...stateVars(state), __improvementDecision: 'final' },
                },
                state,
            };
        }
        const admitted =
            state.attemptsUsed < state.contract.maxAttempts &&
            state.consecutiveMisses < state.contract.maxConsecutiveMisses &&
            elapsedMs(state) < state.contract.maxWallClockMs;
        if (await this.fileSystem.exists(state.paths.candidateEditReceipt)) {
            await this.fileSystem.deleteFile(state.paths.candidateEditReceipt);
        }
        await copySnapshot(
            this.fileSystem,
            state.paths.incumbent,
            state.paths.candidate,
            allPaths(state.contract),
            state.workdir,
        );
        state.phase = admitted ? 'candidate-ready' : 'finalizing';
        await this.persist(state, {
            operation: 'restore',
            admitted,
            attemptsUsed: state.attemptsUsed,
            consecutiveMisses: state.consecutiveMisses,
            elapsedMs: elapsedMs(state),
            recovery: state.recovery,
        });
        return {
            result: {
                ok: true,
                data: { operation: 'restore', admitted, recovery: state.recovery },
                setVars: { ...stateVars(state), __improvementDecision: admitted ? 'continue' : 'final' },
            },
            state,
        };
    }

    private async evaluateCandidate(state: ImprovementState): Promise<OperationOutcome> {
        if (state.calibration !== 'pass') {
            throw new MeasuredImprovementError('candidate evaluation requires a passing negative-control calibration');
        }
        if (state.phase !== 'candidate-ready' || state.status !== 'running') {
            throw new MeasuredImprovementError('candidate evaluation requires an admitted unfinished attempt');
        }
        // A pending request's deadline already bounds the wait; consuming it decides lateness.
        if (state.pendingMeasurement === undefined && elapsedMs(state) >= state.contract.maxWallClockMs) {
            const stopped = await this.restore(state);
            return {
                ...stopped,
                result: { ...stopped.result, setVars: { ...stateVars(state), __improvementDecision: 'final' } },
            };
        }
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) throw new MeasuredImprovementError(sourceError);
        const candidateError = await candidateIntegrity(this.fileSystem, state);
        if (candidateError !== null) {
            state.status = 'blocked';
            state.phase = 'blocked';
            await this.persist(state, { operation: 'evaluate', outcome: 'blocked', reason: candidateError });
            return {
                result: {
                    ok: true,
                    data: { operation: 'evaluate', outcome: 'blocked', reason: candidateError },
                    setVars: { ...stateVars(state), __improvementDecision: 'final' },
                },
                state,
            };
        }
        let edit: Record<string, unknown> | null = null;
        let editReceiptError: string | null = null;
        if (await this.fileSystem.exists(state.paths.candidateEditReceipt)) {
            try {
                edit = objectRecord(
                    JSON.parse(await this.fileSystem.readFile(state.paths.candidateEditReceipt)),
                    'edit receipt',
                );
            } catch (error) {
                editReceiptError = `candidate edit receipt is invalid: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
        let measurement: MeasurementResult;
        if (editReceiptError !== null) {
            measurement = { measurement: null, reason: editReceiptError };
        } else if (edit?.outcome === 'failed') {
            measurement = { measurement: null, reason: 'candidate edit reported failure' };
        } else {
            const step = await this.measure(state, state.paths.candidate, 'candidate', 'evaluate');
            // The attempt is counted only once its measurement completes, so resuming never double-counts.
            if ('pause' in step) return { result: step.pause, state };
            measurement = step;
        }
        state.attemptsUsed += 1;
        const accepted =
            measurement.measurement !== null &&
            isMeaningfulImprovement(state.contract, measurement.measurement, state.incumbent);
        const reason =
            measurement.measurement === null
                ? (measurement.reason ?? 'candidate evaluation failed')
                : accepted
                  ? 'candidate passed correctness and minimum gain'
                  : measurement.measurement.passed
                    ? 'candidate did not clear the minimum gain'
                    : 'candidate failed hard correctness';
        state.attempts.push({
            attempt: state.attemptsUsed,
            outcome: accepted ? 'accepted' : 'rejected',
            reason,
            measurement: measurement.measurement,
            recordedAt: nowIso(),
            parentSnapshot: state.paths.incumbent,
            ...((await this.fileSystem.exists(state.paths.candidateEditReceipt))
                ? {
                      hypothesis: redactAndBound(
                          await this.fileSystem.readFile(state.paths.candidateEditReceipt),
                          configuredSecretValues(getEnvVars()),
                          4096,
                      ),
                  }
                : {}),
        });
        if (accepted && measurement.measurement !== null) {
            const nextIncumbent = join(state.paths.root, `incumbent-${state.attemptsUsed}`);
            await copySnapshot(
                this.fileSystem,
                state.paths.candidate,
                nextIncumbent,
                allPaths(state.contract),
                state.workdir,
            );
            state.paths.incumbent = nextIncumbent;
            state.incumbentHashes = await snapshotHashes(this.fileSystem, state, nextIncumbent);
            state.incumbent = measurement.measurement;
            state.consecutiveMisses = 0;
        } else {
            state.consecutiveMisses += 1;
        }
        state.phase = 'evaluated';
        await this.persist(state, {
            operation: 'evaluate',
            outcome: accepted ? 'accepted' : 'rejected',
            reason,
            measurement,
            attempt: state.attemptsUsed,
            limits: {
                maxAttempts: state.contract.maxAttempts,
                maxConsecutiveMisses: state.contract.maxConsecutiveMisses,
                maxWallClockMs: state.contract.maxWallClockMs,
                elapsedMs: elapsedMs(state),
            },
        });
        return {
            result: {
                ok: true,
                data: { operation: 'evaluate', outcome: accepted ? 'accepted' : 'rejected', reason, measurement },
                setVars: { ...stateVars(state), __improvementDecision: accepted ? 'accepted' : 'rejected' },
            },
            state,
        };
    }

    private async finalize(state: ImprovementState): Promise<OperationOutcome> {
        if (state.status === 'done')
            return {
                result: { ok: true, data: { operation: 'finalize', replay: true }, setVars: stateVars(state) },
                state,
            };
        if (state.calibration !== 'pass') throw new MeasuredImprovementError('finalization requires calibration');
        if (state.status === 'blocked') {
            state.phase = 'blocked';
            state.finalValidation.verdict = 'fail';
            await this.persist(state, {
                operation: 'finalize',
                outcome: 'blocked',
                reason: 'run was blocked before final validation; incumbent remains confirmed but not validated for delivery',
                limitation: state.finalValidation.limitation,
            });
            await atomicWriteJson(state.paths.finalReceipt, state, this.fileSystem);
            return {
                result: {
                    ok: true,
                    data: { operation: 'finalize', outcome: 'blocked' },
                    setVars: { ...stateVars(state), __improvementDecision: 'failed' },
                },
                state,
            };
        }
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) throw new MeasuredImprovementError(sourceError);
        let baseline = state.finalCheckpoint?.baseline;
        if (baseline === undefined) {
            const step = await this.measure(state, state.paths.baseline, 'final', 'finalize-baseline');
            if ('pause' in step) return { result: step.pause, state };
            baseline = step;
            if (isReceiptEvaluator(state.contract.evaluator)) {
                // Keep the final baseline evidence across the winner's pause (design §6).
                state.finalCheckpoint = { baseline };
                await this.persist(state, { operation: 'finalize-baseline', baseline });
            }
        }
        const winnerStep = await this.measure(state, state.paths.incumbent, 'final', 'finalize-winner');
        if ('pause' in winnerStep) return { result: winnerStep.pause, state };
        const winner = winnerStep;
        state.finalCheckpoint = undefined;
        state.finalValidation.baseline = baseline.measurement;
        state.finalValidation.winner = winner.measurement;
        const valid =
            baseline.measurement !== null &&
            winner.measurement !== null &&
            baseline.measurement.passed &&
            winner.measurement.passed &&
            improvement(state.contract, winner.measurement, baseline.measurement) >= 0;
        state.finalValidation.verdict = valid ? 'pass' : 'fail';
        state.status = valid ? 'done' : 'blocked';
        state.phase = valid ? 'done' : 'blocked';
        await this.persist(state, {
            operation: 'finalize',
            outcome: valid ? 'done' : 'failed',
            baseline,
            winner,
            independent: state.finalValidation.independent,
            limitation: state.finalValidation.limitation,
        });
        await atomicWriteJson(state.paths.finalReceipt, state, this.fileSystem);
        return {
            result: {
                ok: true,
                data: { operation: 'finalize', outcome: valid ? 'done' : 'failed', baseline, winner },
                setVars: { ...stateVars(state), __improvementDecision: valid ? 'done' : 'failed' },
            },
            state,
        };
    }
}

/** Builtin registration key shared with the bundled workflow. */
export const measuredImprovementActionKind = KIND;
