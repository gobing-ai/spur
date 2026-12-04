import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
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
import { childProcessEnv } from './child-env';

const KIND = 'measured-improvement';
const STATE_VERSION = 1;
const CANDIDATE_PLACEHOLDER = '{candidateDir}';
const MAX_REPETITIONS = 20;
const MAX_ATTEMPTS = 15;
const MAX_WALL_CLOCK_MS = 24 * 60 * 60 * 1000;
const MAX_EVALUATION_TIMEOUT_MS = 10 * 60 * 1000;

/** Direction in which a valid candidate must improve its measured score. */
export type ImprovementMetric = 'maximize' | 'minimize';

/** Evaluator executable and literal argv, invoked without a shell. */
export interface EvaluatorCommand {
    command: string;
    args?: string[];
}

/** Frozen, model-neutral experiment contract consumed by the builtin. */
export interface MeasuredImprovementContract {
    targetPaths: string[];
    inputPaths: string[];
    evaluatorPaths: string[];
    evaluator: EvaluatorCommand;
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

interface NormalizedContract extends MeasuredImprovementContract {
    targetPaths: string[];
    inputPaths: string[];
    evaluatorPaths: string[];
    evaluator: EvaluatorCommand & { args: string[] };
    finalEvaluator?: EvaluatorCommand & { args: string[] };
}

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

interface ImprovementState {
    schemaVersion: number;
    runId: string;
    workdir: string;
    executor: string;
    contract: NormalizedContract;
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

interface OperationOutcome {
    result: ActionResult;
    state?: ImprovementState;
}

class MeasuredImprovementError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'MeasuredImprovementError';
    }
}

function sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function nowIso(): string {
    return new Date().toISOString();
}

function objectRecord(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new MeasuredImprovementError(`${label} must be an object`);
    }
    return value as Record<string, unknown>;
}

function stringList(value: unknown, label: string, required: boolean): string[] {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.trim() !== '')) {
        throw new MeasuredImprovementError(`${label} must be an array of non-empty strings`);
    }
    const values = value.map((item) => (item as string).replaceAll('\\', '/'));
    if (required && values.length === 0) throw new MeasuredImprovementError(`${label} must not be empty`);
    if (new Set(values).size !== values.length)
        throw new MeasuredImprovementError(`${label} must not contain duplicates`);
    return values;
}

function positiveInteger(value: unknown, label: string, max: number): number {
    const parsed = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max) {
        throw new MeasuredImprovementError(`${label} must be a positive integer no greater than ${max}`);
    }
    return parsed;
}

function finiteNonNegative(value: unknown, label: string): number {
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

function normalizeContract(value: unknown): NormalizedContract {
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
    const repetitions = positiveInteger(record.repetitions, 'contract.repetitions', MAX_REPETITIONS);
    const maxAttempts = positiveInteger(record.maxAttempts, 'contract.maxAttempts', MAX_ATTEMPTS);
    const maxWallClockMs = positiveInteger(record.maxWallClockMs, 'contract.maxWallClockMs', MAX_WALL_CLOCK_MS);
    const evaluationTimeoutMs = positiveInteger(
        record.evaluationTimeoutMs,
        'contract.evaluationTimeoutMs',
        MAX_EVALUATION_TIMEOUT_MS,
    );
    const maxConsecutiveMisses = positiveInteger(
        record.maxConsecutiveMisses,
        'contract.maxConsecutiveMisses',
        maxAttempts,
    );
    const maxCostUsd =
        record.maxCostUsd === undefined ? undefined : finiteNonNegative(record.maxCostUsd, 'contract.maxCostUsd');
    return {
        targetPaths,
        inputPaths,
        evaluatorPaths,
        evaluator: evaluatorCommand(record.evaluator, 'contract.evaluator'),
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

function relativeContractPath(root: string, raw: unknown, label: string): string {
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
    return normalizedRaw;
}

function expectedRealPath(fs: FileSystem, root: string, path: string): string {
    if (fs.realPath === undefined) throw new MeasuredImprovementError(`${root} cannot be checked for symlinks`);
    const realRoot = normalize(fs.realPath(root));
    return normalize(join(realRoot, relative(resolve(root), resolve(path))));
}

async function assertRegularFile(fs: FileSystem, path: string, label: string, root = dirname(path)): Promise<void> {
    const stat = await fs.stat(path);
    if (stat === null || !stat.isFile())
        throw new MeasuredImprovementError(`${label} is missing or not a regular file`);
    if (fs.realPath === undefined) throw new MeasuredImprovementError(`${label} cannot be checked for symlinks`);
    const real = normalize(fs.realPath(path));
    if (real !== expectedRealPath(fs, root, path)) throw new MeasuredImprovementError(`${label} must not be a symlink`);
}

async function fileHash(fs: FileSystem, path: string): Promise<string> {
    return sha256(await fs.readFile(path));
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

function allPaths(contract: NormalizedContract): string[] {
    return [...contract.targetPaths, ...contract.inputPaths, ...contract.evaluatorPaths];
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
        await assertRegularFile(fs, join(state.workdir, state.contractPath), 'contractPath', state.workdir);
        if ((await fileHash(fs, join(state.workdir, state.contractPath))) !== state.contractFileHash) {
            return 'contract file changed during run';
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
        path === `.spur/run/${state.runId}/receipts/candidate.json` ||
        path === `.spur/run/${state.runId}/receipts/negative-control.json`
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

function improvement(contract: NormalizedContract, candidate: Measurement, incumbent: Measurement): number {
    return contract.metric === 'maximize' ? candidate.score - incumbent.score : incumbent.score - candidate.score;
}

function isMeaningfulImprovement(
    contract: NormalizedContract,
    candidate: Measurement,
    incumbent: Measurement,
): boolean {
    return (
        candidate.passed &&
        improvement(contract, candidate, incumbent) > 0 &&
        improvement(contract, candidate, incumbent) >= contract.minGain
    );
}

/** Runs bounded experiments while retaining the last validated incumbent. */
export class MeasuredImprovementActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(
        private readonly processExecutor: ProcessExecutor = new NodeProcessExecutor(),
        private readonly fileSystem: FileSystem = createNodeFileSystem(),
    ) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const operation = options.operation;
        try {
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
        const normalizedContract = normalizeContract(rawContract);
        for (const evaluator of [normalizedContract.evaluator, normalizedContract.finalEvaluator]) {
            if (evaluator === undefined) continue;
            for (const arg of [evaluator.command, ...evaluator.args]) {
                if (!/\.(?:mjs|cjs|js|ts|py|sh|json|jsonl|csv)$/.test(arg)) continue;
                const path = relativeContractPath(workdir, arg, 'evaluator dependency');
                if (!allPaths(normalizedContract).includes(path)) {
                    throw new MeasuredImprovementError(`evaluator dependency must be declared and frozen: ${path}`);
                }
            }
        }
        if (normalizedContract.maxCostUsd !== undefined) {
            throw new MeasuredImprovementError(
                'maxCostUsd is refused: complete mutation and evaluation cost is not observable; use an unbounded-cost contract and inspect null cost evidence',
            );
        }
        const paths = layout(workdir, context.runId);
        if (await this.fileSystem.exists(paths.state)) throw new MeasuredImprovementError('run is already initialized');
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
                independent: false,
                limitation:
                    normalizedContract.finalEvaluator === undefined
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
        const baseline = await evaluate(
            this.fileSystem,
            this.processExecutor,
            state,
            paths.baseline,
            normalizedContract.evaluator,
            'baseline',
        );
        if (baseline.measurement === null || !baseline.measurement.passed)
            throw new MeasuredImprovementError(
                `baseline evaluation failed: ${baseline.reason ?? 'hard correctness failed'}`,
            );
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

    private async calibrate(state: ImprovementState): Promise<OperationOutcome> {
        if (state.phase !== 'negative-ready')
            throw new MeasuredImprovementError('calibration is only allowed once before candidates');
        const sourceError = await sourceIntegrity(this.fileSystem, state);
        if (sourceError !== null) throw new MeasuredImprovementError(sourceError);
        const negative = await evaluate(
            this.fileSystem,
            this.processExecutor,
            state,
            state.paths.negative,
            state.contract.evaluator,
            'negative',
        );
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
        if (elapsedMs(state) >= state.contract.maxWallClockMs) {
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
        const edit = (await this.fileSystem.exists(state.paths.candidateEditReceipt))
            ? objectRecord(JSON.parse(await this.fileSystem.readFile(state.paths.candidateEditReceipt)), 'edit receipt')
            : null;
        const measurement =
            edit?.outcome === 'failed'
                ? { measurement: null, reason: 'candidate edit reported failure' }
                : await evaluate(
                      this.fileSystem,
                      this.processExecutor,
                      state,
                      state.paths.candidate,
                      state.contract.evaluator,
                      'candidate',
                  );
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
        const finalEvaluator = state.contract.finalEvaluator ?? state.contract.evaluator;
        const baseline = await evaluate(
            this.fileSystem,
            this.processExecutor,
            state,
            state.paths.baseline,
            finalEvaluator,
            'final',
        );
        const winner = await evaluate(
            this.fileSystem,
            this.processExecutor,
            state,
            state.paths.incumbent,
            finalEvaluator,
            'final',
        );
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
