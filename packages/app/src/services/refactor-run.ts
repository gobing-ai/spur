/**
 * Host-owned guarded refactor run service (feature D97, task 1652 R1–R3).
 *
 * Consumes the deterministic validator/policy/sealed-plan contract of 1651
 * (`services/refactor-findings`) and owns only the host halves a workflow state machine cannot
 * delegate to a model: freezing the scope/check input proof, running the operator-trusted check
 * through the shared `command.gate` primitive, applying one sealed finding at a time to the
 * working tree without touching the index, verifying the full postimage, reverse-own-hunk
 * rollback with verified restored state and an independent restored-tree check, readback of an
 * interrupted mutation (never replaying completed writes), and the run evidence ledger/report.
 *
 * Deliberate boundaries:
 * - no generic rollback platform: every reverse is the exact sealed preimage of THIS finding's
 *   targets after a verified owned postimage, never `git checkout`/`reset`/`--hard`;
 * - no staging or committing: the index is observed (`git ls-files -s -z`) and must stay
 *   byte-identical, preserving pre-staged hunks and earlier applied findings;
 * - statuses come from host receipts only (baseline/gate/rollback/policy), never a model claim;
 *   an unknown or drifted outcome stays `open` plus a `blocked` ledger outcome, never fabricated
 *   `applied`/`reverted`.
 */
import { dirname, join } from 'node:path';
import {
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    NodeSyncProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import { z } from 'zod';
import { CommandGateActionRunner, type CommandGateOutcome } from '../workflow/actions/command-gate';
import { resolveRunArtifactPath } from '../workflow/actions/run-path';
import { canonicalJson, sha256 } from '../workflow/improvement/contract';
import { createGitAlternateTree } from '../workflow/proof-input-fingerprint';
import {
    decideRefactorFixPolicy,
    mergeRefactorFindings,
    parseRefactorFindingsArtifact,
    planRequiresHostApproval,
    type RefactorFinding,
    type RefactorFindingsError,
    type RefactorFixPolicy,
    type RefactorFixPolicyDecision,
    type RefactorFocus,
    type RefactorPlanApproval,
    type RefactorStatus,
    type ResolvedRefactorScope,
    type ResolvedTrustedCheck,
    rankRefactorFindings,
    recordRefactorApproval,
    resolveRefactorFocus,
    resolveRefactorScope,
    resolveTrustedCheck,
    revalidateSealedRefactorPlan,
    type ScopeKind,
    type ScopeSnapshot,
    type SealedRefactorPlan,
    sealRefactorPlan,
    trustedCheckIdentity,
    validateRefactorApproval,
    validateRefactorFindings,
    validateSealedRefactorPlan,
} from './refactor-findings';

/** Effective run mode (host interactive or headless). */
export type RefactorRunMode = 'interactive' | 'headless';
/** Host-recorded outcome for one finding attempt. */
export type RefactorRunOutcome = 'open' | 'applied' | 'reverted' | 'deferred' | 'rejected' | 'blocked';

/** Snapshot state of one scoped file (existence, regular text, hash, mode). */
export interface RefactorFileState {
    exists: boolean;
    regular: boolean;
    sha256: string | null;
    mode: string | null;
    lineCount: number | null;
}
/** Git index entry for a declared target path. */
export interface RefactorIndexEntry {
    mode: string;
    blob: string;
    stage: string;
}
/** Frozen tree/index snapshot used for preimage and restoration proofs. */
export interface RefactorSnapshot {
    schema: 'spur.refactor-snapshot/v1';
    files: Record<string, RefactorFileState>;
    indexDigest: string;
    targetIndex: Record<string, RefactorIndexEntry | null>;
    treeDigest: string;
    workspaceTree: string;
}
/** Persisted host approval artifact header. */
export interface RefactorApprovalFile {
    schema: 'spur.refactor-approval/v1';
}

/** Ledger record for one finding attempt (plan/approval/apply/check/rollback). */
export interface RefactorAttemptRecord {
    attempt: number;
    findingId: string;
    outcome: RefactorRunOutcome;
    reason?: string;
    planDigest?: string;
    approval?: 'approved' | 'rejected' | 'deferred';
    apply?: { applied: boolean; readback: 'fresh' | 'reconciled'; preDigest?: string; postDigest?: string };
    gate?: { status: CommandGateOutcome; exitCode: number; inputDigest?: string };
    rollback?: { outcome: 'restored-verified' | 'held-drift' | 'reconciled'; restoredDigest?: string };
    restoredGate?: { status: CommandGateOutcome; exitCode: number; inputDigest?: string };
    errors?: RefactorFindingsError[];
}

/** Frozen attempt base captured before untrusted patch authoring. */
export interface RefactorAttemptBase {
    attempt: number;
    findingId: string;
    snapshot: RefactorSnapshot;
    inputDigest: string;
}

/** Persisted objective gate receipt (scope/lens and apply batch). */
export interface RefactorObjectiveRecord {
    gates: 'skipped' | 'confirm';
    source: 'auto' | 'headless' | 'operator-explicit';
    validationDigest: string;
    scope: {
        kind: ScopeKind;
        label: string;
        fileCount: number;
        lenses: RefactorFocus[];
        reportLine: string;
    };
    batch: { applyOrder: string[] };
    scopeDecision?: 'confirmed' | 'declined' | 'deferred';
    batchDecision?: 'confirmed' | 'declined' | 'deferred';
}

/** Run ledger persisted as .spur/run/<runId>-refactor-run.json. */
export interface RefactorRunLedger {
    schema: 'spur.refactor-run/v1';
    runId: string;
    scope: { kind: ScopeKind; label: string; files: string[] };
    focus: {
        requested: string;
        auto: boolean;
        lenses: RefactorFocus[];
        counts: Partial<Record<RefactorFocus, number>>;
        reportLine: string;
    };
    fixPolicy: RefactorFixPolicy;
    mode: RefactorRunMode;
    auto: boolean;
    description: string;
    trustedCheck: ResolvedTrustedCheck | null;
    frozenSnapshot: RefactorSnapshot | null;
    frozenInputDigest: string;
    baseline?: { status: CommandGateOutcome; exitCode: number; inputDigest: string } | null;
    validated?: {
        inputDigest: string;
        validationDigest: string;
        findingsDigest: string;
        count: number;
        rankedIds: string[];
        actionable: string[];
        deferred: string[];
        reportOnly: string[];
        held: string[];
        policy: RefactorFixPolicyDecision;
    } | null;
    attemptBase: RefactorAttemptBase | null;
    objective?: RefactorObjectiveRecord | null;
    cursor: number;
    statuses: Record<string, RefactorStatus>;
    outcomes: Record<string, RefactorRunOutcome>;
    attempts: Record<string, RefactorAttemptRecord>;
    currentProof: {
        status: 'PASS';
        inputDigest: string;
        source: 'baseline' | 'finding' | 'restored';
        findingId?: string;
    } | null;
    stop: { outcome: 'failed' | 'blocked'; reason: string } | null;
    finalState?: string;
}

/** Route, vars and structured errors returned by one host operation. */
export interface RefactorOpResult {
    route: string;
    vars: Record<string, string>;
    errors?: RefactorFindingsError[];
}

/** Injectable dependencies for the guarded refactor host operations. */
export interface RefactorHostDeps {
    processExecutor?: ProcessExecutor;
    fileSystem?: FileSystem;
    git?: (workdir: string, args: string[]) => GitRunResult;
}

interface GitRunResult {
    status: number;
    stdout: string;
}

const RUN_PREFIX = '-refactor';
const INDEX_FILE_TIMEOUT_MS = 900_000;

function prefixed(runId: string, suffix: string): string {
    return `${runId}${RUN_PREFIX}${suffix}`;
}
function attemptPrefix(runId: string, attempt: number): string {
    return prefixed(runId, `-attempt-${attempt}`);
}

async function writeArtifact(workdir: string, name: string, content: string): Promise<string> {
    const fs = createNodeFileSystem(workdir);
    const abs = await resolveRunArtifactPath(fs, workdir, `.spur/run/${name}`);
    await fs.ensureDir(dirname(abs));
    await fs.writeFile(abs, content);
    return abs;
}

function artifactFsPath(workdir: string, name: string): string {
    return join(workdir, '.spur', 'run', name);
}

async function readArtifactText(workdir: string, name: string): Promise<string | null> {
    const fs = createNodeFileSystem(workdir);
    const abs = artifactFsPath(workdir, name);
    const stat = await fs.stat(abs);
    if (stat === null || !stat.isFile()) return null;
    return await fs.readFile(abs);
}

async function readArtifactJson<T>(workdir: string, name: string): Promise<T | null> {
    const text = await readArtifactText(workdir, name);
    if (text === null) return null;
    try {
        return JSON.parse(text) as T;
    } catch {
        return null;
    }
}

async function writeJsonArtifact(workdir: string, name: string, value: unknown): Promise<void> {
    await writeArtifact(workdir, name, `${JSON.stringify(value, null, 2)}\n`);
}

function defaultGitRunner(workdir: string): (args: string[]) => GitRunResult {
    const executor = new NodeSyncProcessExecutor();
    return (args: string[]): GitRunResult => {
        const run = executor.runSync({ command: 'git', args, cwd: workdir });
        return { status: run.exitCode ?? 1, stdout: run.stdout ?? '' };
    };
}

function runGit(deps: RefactorHostDeps, workdir: string, args: string[]): GitRunResult {
    if (deps.git !== undefined) return deps.git(workdir, args);
    return defaultGitRunner(workdir)(args);
}

async function fileMode(fs: FileSystem, abs: string): Promise<string | null> {
    try {
        const stat = await fs.stat(abs);
        if (stat === null) return null;
        const bunStat = await Bun.file(abs).stat();
        return (bunStat.mode & 0o777).toString(8).padStart(4, '0');
    } catch {
        return null;
    }
}

function scopeIdentity(scope: { kind: ScopeKind; label: string; files: string[] }): {
    kind: ScopeKind;
    label: string;
    files: string[];
} {
    return { kind: scope.kind, label: scope.label, files: [...scope.files] };
}

function proofDigestOf(
    check: ResolvedTrustedCheck,
    scope: { kind: ScopeKind; label: string; files: string[] },
    snapshot: RefactorSnapshot,
): string {
    return `sha256:${sha256(
        canonicalJson({
            trustedCheck: check.identity,
            scope: scopeIdentity(scope),
            treeDigest: snapshot.treeDigest,
            indexDigest: snapshot.indexDigest,
        }),
    )}`;
}

function errorCodes(errors: readonly RefactorFindingsError[] | undefined): string {
    if (errors === undefined || errors.length === 0) return 'unknown';
    return [...new Set(errors.map((error) => error.code))].sort().join(',');
}

function cleanText(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function parseBool(value: unknown): boolean {
    return value === true || value === 'true';
}

/** Effective run mode: explicit var wins; host executor is interactive, any other surface headless. */
export function resolveRefactorMode(raw: string | undefined, executor: string | undefined): RefactorRunMode {
    const mode = (raw ?? '').trim();
    if (mode === 'interactive') return 'interactive';
    if (mode === 'headless') return 'headless';
    if ((executor ?? '').trim() === 'host') return 'interactive';
    return 'headless';
}

async function inspectScopedFile(root: string, relPath: string, fs: FileSystem): Promise<RefactorFileState> {
    const segments = relPath.split('/');
    if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
        return { exists: false, regular: false, sha256: null, mode: null, lineCount: null };
    }
    const abs = join(root, ...segments);
    const stat = await fs.stat(abs);
    if (stat === null) return { exists: false, regular: false, sha256: null, mode: null, lineCount: null };
    if (!stat.isFile()) return { exists: true, regular: false, sha256: null, mode: null, lineCount: null };
    if (typeof fs.realPath === 'function') {
        let real: string;
        try {
            real = fs.realPath(abs);
        } catch {
            return { exists: true, regular: false, sha256: null, mode: null, lineCount: null };
        }
        if (real !== abs) return { exists: true, regular: false, sha256: null, mode: null, lineCount: null };
    }
    const content = await fs.readFile(abs);
    return {
        exists: true,
        regular: true,
        sha256: `sha256:${sha256(content)}`,
        mode: await fileMode(fs, abs),
        lineCount: countLines(content),
    };
}

function countLines(text: string): number {
    if (text.length === 0) return 0;
    const parts = text.split('\n');
    return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

/** Project the host pre/post snapshot onto 1651's scope-snapshot shape (raw hex sha256). */
function toScopeSnapshot(snapshot: RefactorSnapshot): ScopeSnapshot {
    const files: ScopeSnapshot['files'] = {};
    for (const [path, state] of Object.entries(snapshot.files)) {
        if (!state.regular || state.sha256 === null || state.mode === null) continue;
        files[path] = {
            sha256: state.sha256.startsWith('sha256:') ? state.sha256.slice('sha256:'.length) : state.sha256,
            mode: state.mode,
            lineCount: state.lineCount ?? 0,
        };
    }
    return { files };
}

function captureIndex(
    deps: RefactorHostDeps,
    workdir: string,
    targets: readonly string[],
): { digest: string; entries: Record<string, RefactorIndexEntry | null> } | null {
    const all = runGit(deps, workdir, ['ls-files', '-s', '-z']);
    if (all.status !== 0) return null;
    const entries: Record<string, RefactorIndexEntry | null> = {};
    for (const target of targets) entries[target] = null;
    if (targets.length > 0) {
        const list = runGit(deps, workdir, ['ls-files', '-s', '-z', '--', ...targets]);
        if (list.status !== 0) return null;
        for (const record of list.stdout.split('\u0000')) {
            if (record === '') continue;
            const tab = record.indexOf('\t');
            if (tab < 0) continue;
            const meta = record.slice(0, tab).split(' ');
            const path = record.slice(tab + 1);
            const [mode, blob, stage] = meta;
            if (mode === undefined || blob === undefined || stage === undefined) continue;
            if (Object.hasOwn(entries, path)) entries[path] = { mode, blob, stage };
        }
    }
    return { digest: `sha256:${sha256(all.stdout)}`, entries };
}

async function captureSnapshot(
    deps: RefactorHostDeps,
    workdir: string,
    scope: { root: string; kind: ScopeKind; label: string; files: string[] },
    targets: readonly string[],
): Promise<RefactorSnapshot | null> {
    const index = captureIndex(deps, workdir, targets);
    if (index === null) return null;
    const fs = createNodeFileSystem(scope.root);
    const files: Record<string, RefactorFileState> = {};
    for (const path of scope.files) files[path] = await inspectScopedFile(scope.root, path, fs);
    let workspaceTree: string;
    try {
        workspaceTree = await createGitAlternateTree(workdir, []);
    } catch {
        return null;
    }
    const treeDigest = `sha256:${sha256(canonicalJson({ files, indexDigest: index.digest, workspaceTree }))}`;
    return {
        schema: 'spur.refactor-snapshot/v1',
        files,
        indexDigest: index.digest,
        targetIndex: index.entries,
        treeDigest,
        workspaceTree,
    };
}

/** Verify a full working-tree transition changed only the sealed target paths. */
function outsideTargets(
    deps: RefactorHostDeps,
    workdir: string,
    before: RefactorSnapshot,
    after: RefactorSnapshot,
    targets: readonly string[],
): boolean {
    if (!before.workspaceTree || !after.workspaceTree) return true;
    const diff = runGit(deps, workdir, [
        'diff-tree',
        '-r',
        '--no-commit-id',
        '--name-only',
        '-z',
        '--no-renames',
        before.workspaceTree,
        after.workspaceTree,
    ]);
    return diff.status !== 0 || diff.stdout.split('\0').some((path) => path !== '' && !targets.includes(path));
}

function snapshotsEqual(left: RefactorSnapshot | null, right: RefactorSnapshot | null): boolean {
    if (left === null || right === null) return false;
    return canonicalJson(left) === canonicalJson(right);
}

async function readLedger(workdir: string, runId: string): Promise<RefactorRunLedger | null> {
    return await readArtifactJson<RefactorRunLedger>(workdir, prefixed(runId, '-run.json'));
}

async function writeLedger(workdir: string, ledger: RefactorRunLedger): Promise<void> {
    await writeJsonArtifact(workdir, prefixed(ledger.runId, '-run.json'), ledger);
}

async function readFindings(workdir: string, runId: string): Promise<RefactorFinding[] | null> {
    const text = await readArtifactText(workdir, prefixed(runId, '-findings.json'));
    if (text === null) return null;
    try {
        const parsed = JSON.parse(text) as unknown;
        return Array.isArray(parsed) ? (parsed as RefactorFinding[]) : null;
    } catch {
        return null;
    }
}

async function writeFindings(workdir: string, runId: string, findings: readonly RefactorFinding[]): Promise<void> {
    await writeArtifact(workdir, prefixed(runId, '-findings.json'), `${JSON.stringify(findings, null, 2)}\n`);
}

function trustedCheckOf(ledger: RefactorRunLedger): ResolvedTrustedCheck | null {
    const check = ledger.trustedCheck;
    if (check === null) return null;
    if (trustedCheckIdentity(check) !== check.identity) return null;
    return check;
}

async function currentScopeOf(
    workdir: string,
    ledger: RefactorRunLedger,
): Promise<{ ok: true; scope: ResolvedRefactorScope } | { ok: false; errors: RefactorFindingsError[] }> {
    const scopeArg = ledger.scope.kind === 'working-tree' ? null : ledger.scope.label;
    const resolved = await resolveRefactorScope({ workdir, scope: scopeArg });
    if (!resolved.ok) return resolved;
    if (canonicalJson(scopeIdentity(resolved.scope)) !== canonicalJson(scopeIdentity(ledger.scope))) {
        return {
            ok: false,
            errors: [{ code: 'scope-drift', message: 'current resolved scope differs from the frozen scope' }],
        };
    }
    return resolved;
}

/** Run the operator-trusted check through the shared command.gate primitive (literal argv). */
async function runTrustedCheck(
    deps: RefactorHostDeps,
    workdir: string,
    runId: string,
    check: ResolvedTrustedCheck,
    label: string,
    vars: Record<string, string>,
): Promise<{ status: CommandGateOutcome; exitCode: number }> {
    const fs = deps.fileSystem ?? createNodeFileSystem(workdir);
    const runner = new CommandGateActionRunner(deps.processExecutor ?? new NodeProcessExecutor(), fs);
    const result = await runner.execute(
        {
            id: label,
            executable: check.executable,
            args: [...check.args],
            resultFile: `.spur/run/${label}.status`,
            logFile: `.spur/run/${label}.log`,
            softFail: true,
            timeoutMs: INDEX_FILE_TIMEOUT_MS,
        },
        {
            runId,
            stateOrNodeId: label,
            workdir,
            vars,
            env: {},
        },
    );
    const data = (result.data ?? {}) as { status?: CommandGateOutcome; exitCode?: number };
    if (!result.ok) return { status: 'BLOCKED', exitCode: typeof data.exitCode === 'number' ? data.exitCode : -1 };
    return { status: data.status ?? 'BLOCKED', exitCode: typeof data.exitCode === 'number' ? data.exitCode : -1 };
}

function parseGateStatusText(text: string): CommandGateOutcome {
    const token = text.trim();
    if (token === 'PASS' || token === 'FAIL' || token === 'BLOCKED') return token;
    return 'BLOCKED';
}

async function gateStatusFile(
    workdir: string,
    label: string,
): Promise<{ status: CommandGateOutcome; logPath: string } | null> {
    const text = await readArtifactText(workdir, `${label}.status`);
    if (text === null) return null;
    return { status: parseGateStatusText(text), logPath: `.spur/run/${label}.log` };
}

async function writeResidualDiff(
    deps: RefactorHostDeps,
    workdir: string,
    ledger: RefactorRunLedger,
    suffix: string,
    snapshot: RefactorSnapshot,
): Promise<string> {
    const paths = ledger.scope.kind === 'working-tree' ? [...ledger.scope.files] : [ledger.scope.label];
    const diff = runGit(deps, workdir, ['diff', 'HEAD', '--', ...paths]);
    const record = {
        schema: 'spur.refactor-residual/v1',
        findingId: suffix,
        snapshot,
        diff: diff.stdout,
        ...(diff.status !== 0 ? { diffStatus: diff.status } : {}),
    };
    const name = `${suffix}-residual.json`;
    await writeJsonArtifact(workdir, name, record);
    return `.spur/run/${name}`;
}

function findingById(findings: readonly RefactorFinding[], id: string): RefactorFinding | undefined {
    return findings.find((finding) => finding.id === id);
}

function attemptFor(ledger: RefactorRunLedger, findingId: string, attempt: number): RefactorAttemptRecord {
    const existing = ledger.attempts[findingId];
    if (existing !== undefined && existing.attempt === attempt) return existing;
    const created: RefactorAttemptRecord = { attempt, findingId, outcome: 'open' };
    ledger.attempts[findingId] = created;
    return created;
}

function varsBase(route: string): Record<string, string> {
    return { refactorRoute: route };
}

function objectiveAnswer(raw: unknown): 'confirmed' | 'declined' | 'deferred' {
    const value = cleanText(raw, '').trim().toLowerCase();
    if (value === 'yes') return 'confirmed';
    if (value === 'no') return 'declined';
    return 'deferred';
}

function objectiveArtifactName(runId: string): string {
    return prefixed(runId, '-objective.json');
}

async function writeObjectiveArtifact(
    workdir: string,
    runId: string,
    objective: RefactorObjectiveRecord,
): Promise<void> {
    await writeJsonArtifact(workdir, objectiveArtifactName(runId), {
        schema: 'spur.refactor-objective/v1',
        runId,
        ...objective,
    });
}

function objectiveNextRoute(ledger: RefactorRunLedger): 'confirm-scope' | 'confirm-batch' | 'select' {
    const objective = ledger.objective;
    if (objective === undefined || objective === null || objective.gates === 'skipped') return 'select';
    if (objective.scopeDecision !== 'confirmed') return 'confirm-scope';
    if (objective.batch.applyOrder.length > 0 && objective.batchDecision === undefined) return 'confirm-batch';
    return 'select';
}

/** Interactive non-auto objective gates: auto-eligible findings require scope/focus + batch yes. */
function objectiveGateSatisfied(ledger: RefactorRunLedger, findingId: string): boolean {
    const policy = ledger.validated?.policy;
    if (policy === undefined || policy.objectiveGates !== 'confirm' || !policy.applyOrder.includes(findingId)) {
        return true;
    }
    const objective = ledger.objective;
    return (
        objective !== undefined &&
        objective !== null &&
        objective.scopeDecision === 'confirmed' &&
        objective.batchDecision === 'confirmed'
    );
}

function failLedger(runId: string, reason: string, partial: Partial<RefactorRunLedger> = {}): RefactorRunLedger {
    return {
        schema: 'spur.refactor-run/v1',
        runId,
        scope: { kind: 'working-tree', label: '.', files: [] },
        focus: { requested: 'auto', auto: true, lenses: [], counts: {}, reportLine: 'focus=unresolved' },
        fixPolicy: 'none',
        mode: 'interactive',
        auto: false,
        description: '',
        trustedCheck: null,
        frozenSnapshot: null,
        frozenInputDigest: '',
        attemptBase: null,
        objective: null,
        cursor: 0,
        statuses: {},
        outcomes: {},
        attempts: {},
        currentProof: null,
        stop: { outcome: 'failed', reason },
        ...partial,
    };
}

/** Inputs accepted by resolveRefactorRun. */
export interface ResolveRefactorRunInput {
    workdir: string;
    runId: string;
    scope?: string | null;
    focus?: string | null;
    description?: string;
    fixPolicy: string;
    mode?: string;
    executor?: string;
    auto?: boolean | string;
    checkCommand?: string | null;
}

/** Freeze scope, focus set/order, description, fixPolicy, trusted check and the input proof. */
export async function resolveRefactorRun(
    input: ResolveRefactorRunInput,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const { workdir, runId } = input;
    const mode = resolveRefactorMode(input.mode, input.executor);
    const auto = parseBool(input.auto);
    const fixPolicyRaw = input.fixPolicy.trim() === '' ? 'none' : input.fixPolicy.trim();
    const description = input.description ?? '';
    const stopResolve = async (reason: string, errors: RefactorFindingsError[]): Promise<RefactorOpResult> => {
        const ledger = failLedger(runId, reason, { mode, auto, description });
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report'), errors };
    };
    if (!['none', 'blockers-first', 'all'].includes(fixPolicyRaw)) {
        return stopResolve(`resolve:invalid-fix-policy:${fixPolicyRaw}`, [
            { code: 'invalid-fix-policy', message: `unknown fix policy: ${fixPolicyRaw}` },
        ]);
    }
    const fixPolicy = fixPolicyRaw as RefactorFixPolicy;
    const scopeInput = input.scope === undefined || input.scope === null ? undefined : input.scope;
    const scopeArg = scopeInput !== undefined && scopeInput.trim() === '' ? undefined : scopeInput;
    const scopeResolved = await resolveRefactorScope({
        workdir,
        ...(scopeArg !== undefined ? { scope: scopeArg } : {}),
    });
    if (!scopeResolved.ok) return stopResolve(`resolve:${errorCodes(scopeResolved.errors)}`, scopeResolved.errors);
    const scope = scopeResolved.scope;
    const focusResolved = resolveRefactorFocus({
        focus: input.focus === undefined || input.focus === null || input.focus.trim() === '' ? 'auto' : input.focus,
        files: scope.files,
    });
    if (!focusResolved.ok) return stopResolve(`resolve:${errorCodes(focusResolved.errors)}`, focusResolved.errors);
    const checkResolved = resolveTrustedCheck({
        operator:
            input.checkCommand === undefined || input.checkCommand === null || input.checkCommand.trim() === ''
                ? null
                : input.checkCommand,
        project: null,
    });
    if (!checkResolved.ok) return stopResolve(`resolve:${errorCodes(checkResolved.errors)}`, checkResolved.errors);
    const targets: string[] = [];
    const snapshot = await captureSnapshot(deps, workdir, scope, targets);
    if (snapshot === null) {
        const errors: RefactorFindingsError[] = [{ code: 'index-unavailable', message: 'git index could not be read' }];
        return stopResolve(`resolve:index-unavailable`, errors);
    }
    const frozenInputDigest = proofDigestOf(checkResolved.check, scope, snapshot);
    const ledger: RefactorRunLedger = {
        schema: 'spur.refactor-run/v1',
        runId,
        scope: scopeIdentity(scope),
        focus: focusResolved.focus,
        fixPolicy,
        mode,
        auto,
        description,
        trustedCheck: checkResolved.check,
        frozenSnapshot: snapshot,
        frozenInputDigest,
        attemptBase: null,
        objective: null,
        cursor: 0,
        statuses: {},
        outcomes: {},
        attempts: {},
        currentProof: null,
        stop: null,
    };
    await writeLedger(workdir, ledger);
    return {
        route: 'baseline',
        vars: {
            refactorRoute: 'baseline',
            scopeLabel: scope.label,
            scopeKind: scope.kind,
            scopeFileCount: String(scope.files.length),
            focusReport: focusResolved.focus.reportLine,
            fixPolicy,
            runMode: mode,
            runAuto: auto ? 'true' : 'false',
            checkIdentity: checkResolved.check.identity,
            frozenInputDigest,
        },
    };
}

/** Run one trusted baseline check (cached for unchanged inputs); a red baseline is a hard stop. */
export async function runRefactorBaseline(
    workdir: string,
    runId: string,
    contextVars: Record<string, string> = {},
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const check = trustedCheckOf(ledger);
    if (check === null || ledger.frozenSnapshot === null) {
        ledger.stop = { outcome: 'failed', reason: 'run-unresolved' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok) {
        ledger.stop = { outcome: 'failed', reason: `baseline:${errorCodes(scopeCurrent.errors)}` };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report'), errors: scopeCurrent.errors };
    }
    const snapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (snapshot === null) {
        ledger.stop = { outcome: 'failed', reason: 'baseline:index-unavailable' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const inputDigest = proofDigestOf(check, scopeCurrent.scope, snapshot);
    if (inputDigest !== ledger.frozenInputDigest) {
        ledger.stop = { outcome: 'failed', reason: 'baseline:scope-drift' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    // Unchanged inputs reuse the recorded baseline receipt: no extra gate dispatch on resume.
    if (ledger.baseline !== undefined && ledger.baseline !== null && ledger.baseline.inputDigest === inputDigest) {
        return {
            route: ledger.baseline.status === 'PASS' ? 'analyze' : 'report',
            vars: {
                refactorRoute: ledger.baseline.status === 'PASS' ? 'analyze' : 'report',
                baselineStatus: ledger.baseline.status,
            },
        };
    }
    const run = await runTrustedCheck(deps, workdir, runId, check, prefixed(runId, '-baseline'), contextVars);
    ledger.baseline = { status: run.status, exitCode: run.exitCode, inputDigest };
    if (run.status !== 'PASS') {
        ledger.stop = { outcome: 'failed', reason: refreshStopReason(run.status) };
        await writeLedger(workdir, ledger);
        return {
            route: 'report',
            vars: { refactorRoute: 'report', baselineStatus: run.status },
        };
    }
    // Scope drift includes check side-effects: a gate that mutated a relevant file is not a green
    // baseline for the frozen scope.
    const afterScope = await currentScopeOf(workdir, ledger);
    const afterSnapshot = afterScope.ok ? await captureSnapshot(deps, workdir, afterScope.scope, []) : null;
    if (!afterScope.ok || afterSnapshot === null || !snapshotsEqual(afterSnapshot, snapshot)) {
        ledger.baseline = { status: 'BLOCKED', exitCode: run.exitCode, inputDigest };
        ledger.stop = { outcome: 'failed', reason: 'baseline-scope-drift' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: { refactorRoute: 'report', baselineStatus: 'BLOCKED' } };
    }
    ledger.currentProof = { status: 'PASS', inputDigest, source: 'baseline' };
    await writeLedger(workdir, ledger);
    return {
        route: 'analyze',
        vars: { refactorRoute: 'analyze', baselineStatus: 'PASS', currentProofDigest: inputDigest },
    };
}

function refreshStopReason(status: CommandGateOutcome): string {
    if (status === 'FAIL') return 'baseline-red';
    return 'baseline-blocked';
}

async function gateArtifactCacheHit(
    workdir: string,
    label: string,
    expectedInputDigest: string,
): Promise<{ status: CommandGateOutcome; exitCode: number } | null> {
    const statusFile = await gateStatusFile(workdir, label);
    if (statusFile === null) return null;
    const meta = await readArtifactJson<{ inputDigest?: string; exitCode?: number }>(workdir, `${label}.meta.json`);
    if (meta === null || meta.inputDigest !== expectedInputDigest) return null;
    const exitCode = typeof meta.exitCode === 'number' ? meta.exitCode : -1;
    if (
        (statusFile.status === 'PASS' && exitCode !== 0) ||
        (statusFile.status === 'FAIL' && exitCode !== 1) ||
        (await readArtifactText(workdir, `${label}.log`)) === null
    )
        return { status: 'BLOCKED', exitCode: -1 };
    return { status: statusFile.status, exitCode };
}

/** Validate the model-proposed findings against the frozen scope and freeze the finite cursor. */
export async function validateRefactorRun(
    workdir: string,
    runId: string,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const stop = async (reason: string, errors: RefactorFindingsError[]): Promise<RefactorOpResult> => {
        ledger.stop = { outcome: 'failed', reason };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report'), errors };
    };
    if (ledger.baseline?.status !== 'PASS' || ledger.currentProof === null || ledger.frozenSnapshot === null) {
        return stop('validate:baseline-not-green', [
            { code: 'baseline-not-green', message: 'validation requires a green baseline' },
        ]);
    }
    const check = trustedCheckOf(ledger);
    if (check === null)
        return stop('validate:trusted-check-invalid', [
            { code: 'trusted-check-invalid', message: 'trusted check identity drifted' },
        ]);
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok) return stop(`validate:${errorCodes(scopeCurrent.errors)}`, scopeCurrent.errors);
    const snapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (snapshot === null)
        return stop('validate:index-unavailable', [
            { code: 'index-unavailable', message: 'git index could not be read' },
        ]);
    if (!snapshotsEqual(snapshot, ledger.frozenSnapshot)) {
        return stop('validate:proposal-generation-mutated-tree', [
            { code: 'scope-drift', message: 'the untrusted proposal generation modified the frozen scope' },
        ]);
    }
    const inputDigest = proofDigestOf(check, scopeCurrent.scope, snapshot);
    if (inputDigest !== ledger.currentProof.inputDigest) {
        return stop('validate:proof-drift', [
            { code: 'proof-drift', message: 'current tree differs from the proof receipt' },
        ]);
    }
    const candidateText = await readArtifactText(workdir, prefixed(runId, '-findings.candidate.json'));
    if (candidateText === null) {
        return stop('validate:findings-missing', [
            { code: 'findings-missing', message: 'the lens work item wrote no findings artifact' },
        ]);
    }
    const validationDigest = `sha256:${sha256(
        canonicalJson({
            inputDigest,
            candidateDigest: `sha256:${sha256(candidateText)}`,
            focus: ledger.focus.lenses,
            fixPolicy: ledger.fixPolicy,
            mode: ledger.mode,
            auto: ledger.auto,
        }),
    )}`;
    // Unchanged inputs reuse the validated artifact; no extra validation dispatch.
    if (
        ledger.validated !== undefined &&
        ledger.validated !== null &&
        ledger.validated.validationDigest === validationDigest
    ) {
        const existing = await readFindings(workdir, runId);
        if (existing !== null) {
            const route = objectiveNextRoute(ledger);
            const batchOrder = ledger.objective?.batch.applyOrder ?? ledger.validated.policy.applyOrder;
            return {
                route,
                vars: {
                    refactorRoute: route,
                    findingsCount: String(existing.length),
                    actionableCount: String(ledger.validated.actionable.length),
                    batchReport: batchOrder.join(', ') || 'none',
                    validated: 'cached',
                },
            };
        }
    }
    const parsed = await parseRefactorFindingsArtifact(candidateText, {
        scope: scopeCurrent.scope,
        snapshot: toScopeSnapshot(snapshot),
        focusLenses: ledger.focus.lenses,
    });
    if (!parsed.ok) return stop(`validate:${errorCodes(parsed.errors)}`, parsed.errors);
    const merged = mergeRefactorFindings(parsed.findings);
    const ranked = rankRefactorFindings(merged);
    const policy = decideRefactorFixPolicy(ranked, { policy: ledger.fixPolicy, mode: ledger.mode, auto: ledger.auto });
    if (!policy.ok) return stop(`validate:${errorCodes(policy.errors)}`, policy.errors);
    const decision = policy.decision;
    const actionable = [...decision.applyOrder, ...decision.approveQueue];
    for (const finding of ranked) ledger.statuses[finding.id] = decision.statuses[finding.id] ?? 'open';
    for (const finding of ranked)
        ledger.outcomes[finding.id] = ledger.statuses[finding.id] === 'deferred' ? 'deferred' : 'open';
    const findings: RefactorFinding[] = ranked.map((finding) => ({
        ...finding,
        status: ledger.statuses[finding.id] ?? 'open',
    }));
    await writeFindings(workdir, runId, findings);
    const findingsDigest = `sha256:${sha256(`${JSON.stringify(findings, null, 2)}\n`)}`;
    ledger.validated = {
        inputDigest,
        validationDigest,
        findingsDigest,
        count: findings.length,
        rankedIds: ranked.map((finding) => finding.id),
        actionable,
        deferred: decision.deferred,
        reportOnly: decision.reportOnly,
        held: decision.held,
        policy: decision,
    };
    ledger.cursor = 0;
    ledger.objective = {
        gates: decision.objectiveGates,
        source: decision.objectiveGates === 'skipped' ? (ledger.auto ? 'auto' : 'headless') : 'operator-explicit',
        validationDigest,
        scope: {
            kind: ledger.scope.kind,
            label: ledger.scope.label,
            fileCount: ledger.scope.files.length,
            lenses: [...ledger.focus.lenses],
            reportLine: ledger.focus.reportLine,
        },
        batch: { applyOrder: [...decision.applyOrder] },
    };
    await writeObjectiveArtifact(workdir, runId, ledger.objective);
    await writeJsonArtifact(workdir, prefixed(runId, '-plan.json'), {
        schema: 'spur.refactor-run-plan/v1',
        runId,
        inputDigest,
        validationDigest,
        findingsDigest,
        fixPolicy: ledger.fixPolicy,
        mode: ledger.mode,
        auto: ledger.auto,
        rankedIds: ledger.validated.rankedIds,
        actionable,
        deferred: decision.deferred,
        reportOnly: decision.reportOnly,
        held: decision.held,
        objectiveGates: decision.objectiveGates,
        approveQueue: decision.approveQueue,
        reportLine: ledger.focus.reportLine,
    });
    await writeLedger(workdir, ledger);
    const route = objectiveNextRoute(ledger);
    return {
        route,
        vars: {
            refactorRoute: route,
            findingsCount: String(findings.length),
            actionableCount: String(actionable.length),
            batchReport: decision.applyOrder.join(', ') || 'none',
            validated: 'fresh',
        },
    };
}

/** Record the explicit objective scope/lens confirmation (interactive non-auto runs only). */
export async function confirmRefactorObjectiveScope(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const objective = ledger.objective;
    if (objective === undefined || objective === null || objective.gates !== 'confirm') {
        ledger.stop = { outcome: 'blocked', reason: 'objective:no-pending-scope-gate' };
        await writeLedger(workdir, ledger);
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'objective-gate-missing', message: 'no objective scope confirmation is pending' }],
        };
    }
    const decision = objectiveAnswer(contextVars.objectiveScopeAnswer);
    objective.scopeDecision = decision;
    await writeObjectiveArtifact(workdir, runId, objective);
    if (decision !== 'confirmed') {
        ledger.stop = { outcome: 'failed', reason: `objective:scope-${decision}` };
        await writeLedger(workdir, ledger);
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [
                {
                    code: `objective-scope-${decision}`,
                    message: `operator did not confirm the frozen scope/lens set (${decision})`,
                },
            ],
        };
    }
    await writeLedger(workdir, ledger);
    const next = objective.batch.applyOrder.length > 0 ? 'confirm-batch' : 'select';
    return {
        route: next,
        vars: { refactorRoute: next, objectiveScopeDecision: 'confirmed' },
    };
}

/** Record the explicit objective apply-batch confirmation (interactive non-auto runs only). */
export async function confirmRefactorObjectiveBatch(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const objective = ledger.objective;
    if (objective === undefined || objective === null || objective.gates !== 'confirm') {
        ledger.stop = { outcome: 'blocked', reason: 'objective:no-pending-batch-gate' };
        await writeLedger(workdir, ledger);
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'objective-gate-missing', message: 'no objective apply-batch confirmation is pending' }],
        };
    }
    if (objective.scopeDecision !== 'confirmed') {
        ledger.stop = { outcome: 'blocked', reason: 'objective:scope-not-confirmed' };
        await writeLedger(workdir, ledger);
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [
                {
                    code: 'objective-scope-not-confirmed',
                    message: 'apply-batch confirmation requires scope confirmation',
                },
            ],
        };
    }
    const decision = objectiveAnswer(contextVars.objectiveBatchAnswer);
    objective.batchDecision = decision;
    if (decision !== 'confirmed') {
        const deferredIds = objective.batch.applyOrder;
        for (const id of deferredIds) {
            ledger.statuses[id] = 'deferred';
            ledger.outcomes[id] = 'deferred';
        }
        if (ledger.validated !== undefined && ledger.validated !== null) {
            ledger.validated.actionable = ledger.validated.actionable.filter((id) => !deferredIds.includes(id));
            ledger.cursor = 0;
        }
        const findings = await readFindings(workdir, runId);
        if (findings !== null) {
            const next = findings.map((finding) =>
                deferredIds.includes(finding.id) ? { ...finding, status: 'deferred' as const } : finding,
            );
            await writeFindings(workdir, runId, next);
        }
    }
    await writeObjectiveArtifact(workdir, runId, objective);
    await writeLedger(workdir, ledger);
    return {
        route: 'select',
        vars: {
            refactorRoute: 'select',
            objectiveBatchDecision: decision,
            ...(ledger.validated !== undefined && ledger.validated !== null
                ? { actionableCount: String(ledger.validated.actionable.length) }
                : {}),
        },
    };
}

/** Advance the finite frozen findings cursor to the next actionable finding. */
export async function selectRefactorFinding(
    workdir: string,
    runId: string,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    if (ledger.stop !== null) return { route: 'report', vars: varsBase('report') };
    const validated = ledger.validated;
    if (validated === undefined || validated === null) return { route: 'report', vars: varsBase('report') };
    const actionable = validated.actionable;
    if (ledger.cursor < 0 || ledger.cursor >= actionable.length) {
        return { route: 'report', vars: varsBase('report') };
    }
    const findingId = actionable[ledger.cursor];
    if (findingId === undefined) return { route: 'report', vars: varsBase('report') };
    const findings = await readFindings(workdir, runId);
    const finding = findings === null ? undefined : findingById(findings, findingId);
    if (finding === undefined) {
        ledger.stop = { outcome: 'failed', reason: 'select:finding-missing' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const attempt = ledger.cursor + 1;
    const check = trustedCheckOf(ledger);
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (check === null || !scopeCurrent.ok) {
        ledger.stop = { outcome: 'blocked', reason: 'select:scope-or-check-drift' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const snapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (snapshot === null || ledger.currentProof === null) {
        ledger.stop = { outcome: 'blocked', reason: 'select:index-unavailable' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const inputDigest = proofDigestOf(check, scopeCurrent.scope, snapshot);
    if (inputDigest !== ledger.currentProof.inputDigest) {
        ledger.stop = { outcome: 'blocked', reason: 'select:proof-drift' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const attemptRecord = attemptFor(ledger, findingId, attempt);
    const requiresApproval = planRequiresHostApproval(finding);
    // `--auto` skips objective gates only: an interactive auto run still pauses for the host taste
    // gate, so only headless defers a confirm/cutting/breaking finding before preparation.
    const headless = ledger.mode === 'headless';
    const baseVars: Record<string, string> = {
        currentFindingId: findingId,
        currentAttempt: String(attempt),
        currentSeverity: finding.severity,
        currentPreservation: finding.preservation,
        currentEligibility: finding.fix_eligibility,
    };
    if (requiresApproval && headless) {
        attemptRecord.outcome = 'deferred';
        attemptRecord.reason = 'host-approval-required-headless';
        ledger.attemptBase = null;
        await writeLedger(workdir, ledger);
        return { route: 'defer', vars: { ...baseVars, refactorRoute: 'defer' } };
    }
    ledger.attemptBase = { attempt, findingId, snapshot, inputDigest };
    await writeLedger(workdir, ledger);
    return { route: 'prepare', vars: { ...baseVars, refactorRoute: 'prepare' } };
}

const patchCandidateSchema = z
    .object({
        findingId: z.string().min(1),
        edits: z
            .array(
                z
                    .object({
                        path: z.string().min(1),
                        afterContent: z.string(),
                        afterMode: z.string().min(1).optional(),
                    })
                    .strict(),
            )
            .min(1),
    })
    .strict();

/** Validate the untrusted scratch patch plan natively, seal the exact plan and bind its digest. */
export async function sealRefactorFinding(
    workdir: string,
    runId: string,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const base = ledger.attemptBase;
    if (base === null) {
        ledger.stop = { outcome: 'blocked', reason: 'seal:no-attempt-base' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const { attempt, findingId } = base;
    const record = attemptFor(ledger, findingId, attempt);
    const block = async (reason: string, errors: RefactorFindingsError[]): Promise<RefactorOpResult> => {
        record.outcome = 'blocked';
        record.reason = reason;
        record.errors = errors;
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
            errors,
        };
    };
    const check = trustedCheckOf(ledger);
    if (check === null)
        return block('seal:trusted-check-invalid', [
            { code: 'trusted-check-invalid', message: 'trusted check identity drifted' },
        ]);
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok) return block(`seal:${errorCodes(scopeCurrent.errors)}`, scopeCurrent.errors);
    const snapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (snapshot === null)
        return block('seal:index-unavailable', [{ code: 'index-unavailable', message: 'git index could not be read' }]);
    if (!snapshotsEqual(snapshot, base.snapshot)) {
        return block('seal:scope-drift-by-proposal', [
            { code: 'scope-drift', message: 'the untrusted patch proposal generation modified the scoped tree' },
        ]);
    }
    if (proofDigestOf(check, scopeCurrent.scope, snapshot) !== base.inputDigest) {
        return block('seal:proof-drift', [
            { code: 'proof-drift', message: 'current tree differs from the attempt base proof' },
        ]);
    }
    const findings = await readFindings(workdir, runId);
    const finding = findings === null ? undefined : findingById(findings, findingId);
    if (finding === undefined)
        return block('seal:finding-missing', [{ code: 'finding-missing', message: `no finding ${findingId}` }]);
    if (finding.status !== 'open') {
        return block('seal:finding-not-open', [
            { code: 'finding-not-open', message: `finding ${findingId} status is ${finding.status}` },
        ]);
    }
    if (!objectiveGateSatisfied(ledger, findingId)) {
        return block('seal:objective-confirmation-missing', [
            {
                code: 'objective-confirmation-missing',
                message:
                    'interactive non-auto apply of an auto-eligible finding requires objective scope/focus and apply-batch confirmation',
            },
        ]);
    }
    const freshValidation = await validateRefactorFindings([finding], {
        scope: scopeCurrent.scope,
        snapshot: toScopeSnapshot(snapshot),
        focusLenses: ledger.focus.lenses,
    });
    if (!freshValidation.ok) return block(`seal:${errorCodes(freshValidation.errors)}`, freshValidation.errors);
    const candidateText = await readArtifactText(workdir, `${attemptPrefix(runId, attempt)}-patch.candidate.json`);
    if (candidateText === null) {
        return block('seal:patch-missing', [
            { code: 'patch-missing', message: 'the prepare-patch work item wrote no patch plan' },
        ]);
    }
    let candidateRaw: unknown;
    try {
        candidateRaw = JSON.parse(candidateText) as unknown;
    } catch (error) {
        return block('seal:patch-malformed', [
            { code: 'patch-malformed', message: `patch plan is not valid JSON: ${(error as Error).message}` },
        ]);
    }
    const candidate = patchCandidateSchema.safeParse(candidateRaw);
    if (!candidate.success) {
        return block('seal:patch-malformed', [
            { code: 'patch-malformed', message: 'patch plan does not match the declared shape' },
        ]);
    }
    if (candidate.data.findingId !== findingId) {
        return block('seal:patch-finding-mismatch', [
            { code: 'patch-finding-mismatch', message: `patch plan names ${candidate.data.findingId}` },
        ]);
    }
    const sealed = await sealRefactorPlan({
        runId,
        attempt,
        finding,
        scope: scopeCurrent.scope,
        trustedCheck: check,
        edits: candidate.data.edits.map((edit) => ({
            path: edit.path,
            afterContent: edit.afterContent,
            ...(edit.afterMode !== undefined ? { afterMode: edit.afterMode } : {}),
        })),
    });
    if (!sealed.ok) return block(`seal:${errorCodes(sealed.errors)}`, sealed.errors);
    const plan = sealed.plan;
    await writeJsonArtifact(workdir, `${attemptPrefix(runId, attempt)}-plan.json`, plan);
    await writeJsonArtifact(workdir, `${attemptPrefix(runId, attempt)}-patch.json`, {
        schema: 'spur.refactor-patch/v1',
        findingId,
        attempt,
        patchDigest: plan.patchDigest,
        targets: plan.targets.map((target) => ({
            path: target.path,
            preimage: { sha256: target.preimage.sha256, mode: target.preimage.mode },
            after: { sha256: target.after.sha256, mode: target.after.mode },
        })),
    });
    record.planDigest = plan.planDigest;
    const requiresApproval = planRequiresHostApproval(plan.finding);
    if (requiresApproval && ledger.mode === 'headless') {
        return block('seal:approval-not-authorized', [
            { code: 'approval-not-authorized', message: 'headless runs cannot authorize a taste finding' },
        ]);
    }
    const route = requiresApproval ? 'approve' : 'apply';
    await writeLedger(workdir, ledger);
    return {
        route,
        vars: {
            refactorRoute: route,
            currentFindingId: findingId,
            currentAttempt: String(attempt),
            sealedPlanDigest: plan.planDigest,
            patchDigest: plan.patchDigest,
            currentProofDigest: base.inputDigest,
            scopeLabel: ledger.scope.label,
            checkIdentity: check.identity,
        },
    };
}

/** Record an explicit host approval answer against the exact sealed plan digest. */
export async function recordRefactorFindingApproval(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const base = ledger.attemptBase;
    const findingId = cleanText(contextVars.currentFindingId, base?.findingId ?? '');
    const attempt = base?.attempt ?? Number(contextVars.currentAttempt ?? '0');
    if (findingId === '' || !Number.isInteger(attempt) || attempt < 1) {
        ledger.stop = { outcome: 'blocked', reason: 'approval:no-current-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = attemptFor(ledger, findingId, attempt);
    const block = async (reason: string, errors: RefactorFindingsError[]): Promise<RefactorOpResult> => {
        record.outcome = 'blocked';
        record.reason = reason;
        record.errors = errors;
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
            errors,
        };
    };
    if (ledger.mode === 'headless') {
        record.outcome = 'deferred';
        record.reason = 'approval-not-authorized-headless';
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
        };
    }
    const planRaw = await readArtifactJson<unknown>(workdir, `${attemptPrefix(runId, attempt)}-plan.json`);
    if (planRaw === null)
        return block('approval:plan-missing', [{ code: 'plan-missing', message: 'sealed plan is missing' }]);
    const checkedPlan = validateSealedRefactorPlan(planRaw);
    if (!checkedPlan.ok) return block(`approval:${errorCodes(checkedPlan.errors)}`, checkedPlan.errors);
    if (
        checkedPlan.plan.runId !== runId ||
        checkedPlan.plan.finding.id !== findingId ||
        checkedPlan.plan.attempt !== attempt ||
        checkedPlan.plan.planDigest !== record.planDigest
    )
        return block('approval:plan-identity-mismatch', [
            { code: 'plan-identity-mismatch', message: 'sealed plan differs from the recorded attempt' },
        ]);
    const answerRaw = cleanText(contextVars.approvalAnswer, '').trim().toLowerCase();
    const answer =
        answerRaw === 'yes' || answerRaw === 'no' || answerRaw === 'defer'
            ? answerRaw
            : answerRaw === 'cancel' || answerRaw === ''
              ? 'defer'
              : null;
    if (answer === null) {
        return block('approval:approval-invalid-answer', [
            { code: 'approval-invalid-answer', message: `unknown approval answer: ${answerRaw}` },
        ]);
    }
    const approval = recordRefactorApproval(planRaw, { source: 'host-explicit', value: answer });
    if (!approval.ok) return block(`approval:${errorCodes(approval.errors)}`, approval.errors);
    await writeJsonArtifact(workdir, `${attemptPrefix(runId, attempt)}-approval.json`, approval.approval);
    record.approval = approval.approval.decision;
    const vars: Record<string, string> = {
        currentFindingId: findingId,
        currentAttempt: String(attempt),
        approvalDecision: approval.approval.decision,
        sealedPlanDigest: checkedPlan.plan.planDigest,
    };
    if (approval.approval.decision === 'approved') {
        await writeLedger(workdir, ledger);
        return { route: 'apply', vars: { ...vars, refactorRoute: 'apply' } };
    }
    record.outcome = approval.approval.decision === 'rejected' ? 'rejected' : 'deferred';
    record.reason = approval.approval.decision === 'rejected' ? 'operator-declined' : 'operator-deferred';
    await writeLedger(workdir, ledger);
    return { route: 'record', vars: { ...vars, refactorRoute: 'record' } };
}

/** Host-recorded deferral for a confirm/cutting/breaking finding under headless mode. */
export async function deferRefactorFinding(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const findingId = cleanText(contextVars.currentFindingId, '');
    const attempt = Number(cleanText(contextVars.currentAttempt, '0'));
    if (findingId === '' || !Number.isInteger(attempt) || attempt < 1) {
        ledger.stop = { outcome: 'blocked', reason: 'defer:no-current-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = attemptFor(ledger, findingId, attempt);
    record.outcome = 'deferred';
    record.reason = 'host-approval-required-headless';
    ledger.attemptBase = null;
    await writeLedger(workdir, ledger);
    return {
        route: 'record',
        vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
    };
}

interface ApplyIntent {
    schema: 'spur.refactor-intent/v1';
    kind: 'apply' | 'rollback';
    planDigest: string;
    targets: Array<{ path: string; before: string; after: string; mode: string }>;
    state: 'pending' | 'complete';
}

function intendedStateOf(
    snapshot: RefactorSnapshot,
    target: { path: string; before: string; after: string; mode: string },
): 'before' | 'after' | 'other' {
    const state = snapshot.files[target.path];
    if (state === undefined || !state.exists || !state.regular || state.mode !== target.mode) return 'other';
    if (state.sha256 === target.after) return 'after';
    if (state.sha256 === target.before) return 'before';
    return 'other';
}

/** Apply the sealed exact patch without staging, verify the full postimage and keep the index intact. */
export async function applyRefactorFinding(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const base = ledger.attemptBase;
    const findingId = cleanText(contextVars.currentFindingId, base?.findingId ?? '');
    const attempt = base?.attempt ?? Number(cleanText(contextVars.currentAttempt, '0'));
    if (findingId === '' || !Number.isInteger(attempt) || attempt < 1) {
        ledger.stop = { outcome: 'blocked', reason: 'apply:no-current-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = attemptFor(ledger, findingId, attempt);
    const fail = async (
        reason: string,
        errors: RefactorFindingsError[],
        residual?: string,
    ): Promise<RefactorOpResult> => {
        record.outcome = 'blocked';
        record.reason = reason;
        record.errors = errors;
        if (residual !== undefined) record.apply = { applied: false, readback: 'reconciled' };
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
            errors,
        };
    };
    const check = trustedCheckOf(ledger);
    if (check === null)
        return fail('apply:trusted-check-invalid', [
            { code: 'trusted-check-invalid', message: 'trusted check identity drifted' },
        ]);
    const planRaw = await readArtifactJson<SealedRefactorPlan>(workdir, `${attemptPrefix(runId, attempt)}-plan.json`);
    if (planRaw === null)
        return fail('apply:plan-missing', [{ code: 'plan-missing', message: 'sealed plan is missing' }]);
    // Integrity, identity and trusted check are checked BEFORE any readback so a malformed,
    // tampered or unauthorized plan can never be reconciled against. Validate the raw plan first;
    // deriving approval from an unvalidated `finding` field would throw instead of blocking.
    const planChecked = validateSealedRefactorPlan(planRaw);
    if (!planChecked.ok) return fail(`apply:${errorCodes(planChecked.errors)}`, planChecked.errors);
    const plan = planChecked.plan;
    const approvalRaw = await readArtifactJson<RefactorPlanApproval>(
        workdir,
        `${attemptPrefix(runId, attempt)}-approval.json`,
    );
    const requireApproval = planRequiresHostApproval(plan.finding);
    if (requireApproval && ledger.mode === 'headless') {
        return fail('apply:approval-not-authorized', [
            { code: 'approval-not-authorized', message: 'headless runs cannot authorize a taste finding' },
        ]);
    }
    if (
        plan.runId !== runId ||
        plan.finding.id !== findingId ||
        plan.attempt !== attempt ||
        plan.planDigest !== record.planDigest
    ) {
        return fail('apply:plan-identity-mismatch', [
            { code: 'plan-identity-mismatch', message: 'sealed plan identity differs' },
        ]);
    }
    if (
        plan.trustedCheck.identity !== check.identity ||
        plan.trustedCheck.executable !== check.executable ||
        canonicalJson(plan.trustedCheck.args) !== canonicalJson(check.args)
    ) {
        return fail('apply:trusted-check-mismatch', [
            { code: 'trusted-check-mismatch', message: 'trusted check differs from the sealed plan check identity' },
        ]);
    }
    if (!objectiveGateSatisfied(ledger, findingId)) {
        return fail('apply:objective-confirmation-missing', [
            {
                code: 'objective-confirmation-missing',
                message:
                    'interactive non-auto apply of an auto-eligible finding requires objective scope/focus and apply-batch confirmation',
            },
        ]);
    }
    if (requireApproval) {
        if (approvalRaw === null) {
            return fail('apply:approval-missing', [
                { code: 'approval-missing', message: 'explicit host approval required' },
            ]);
        }
        const approvalChecked = validateRefactorApproval(planRaw, approvalRaw);
        if (!approvalChecked.ok) return fail(`apply:${errorCodes(approvalChecked.errors)}`, approvalChecked.errors);
    }
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok) return fail(`apply:${errorCodes(scopeCurrent.errors)}`, scopeCurrent.errors);
    const targets = plan.targets.map((target) => target.path);
    const currentSnapshotBase = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
    if (currentSnapshotBase === null)
        return fail('apply:index-unavailable', [{ code: 'index-unavailable', message: 'git index could not be read' }]);
    const expectedTargets: ApplyIntent['targets'] = plan.targets.map((target) => ({
        path: target.path,
        before: target.preimage.sha256,
        after: target.after.sha256,
        mode: target.preimage.mode,
    }));
    const preName = `${attemptPrefix(runId, attempt)}-pre.json`;
    const intentName = `${attemptPrefix(runId, attempt)}-apply-intent.json`;
    const existingIntent = await readArtifactJson<ApplyIntent>(workdir, intentName);
    if (existingIntent !== null) {
        if (
            existingIntent.kind !== 'apply' ||
            existingIntent.planDigest !== plan.planDigest ||
            canonicalJson(existingIntent.targets) !== canonicalJson(expectedTargets)
        )
            return fail('apply:intent-mismatch', [
                { code: 'intent-mismatch', message: 'apply intent differs from sealed plan' },
            ]);
        // Interrupted apply readback: reconcile intent against actual data; never replay a write.
        const states = expectedTargets.map((target) => intendedStateOf(currentSnapshotBase, target));
        const allAfter = states.every((state) => state === 'after');
        const allBefore = states.every((state) => state === 'before');
        if (allAfter) {
            const preSnapshot = await readArtifactJson<RefactorSnapshot>(workdir, preName);
            if (preSnapshot === null)
                return fail('apply:preimage-missing', [
                    { code: 'preimage-missing', message: 'interrupted apply has no preimage snapshot' },
                ]);
            {
                const collateral: RefactorFindingsError[] = [];
                if (currentSnapshotBase.indexDigest !== preSnapshot.indexDigest) {
                    collateral.push({
                        code: 'index-changed',
                        message: 'the git index changed during the interrupted apply',
                    });
                }
                if (canonicalJson(currentSnapshotBase.targetIndex) !== canonicalJson(preSnapshot.targetIndex)) {
                    collateral.push({
                        code: 'index-changed',
                        message: 'a target index entry changed during the interrupted apply',
                    });
                }
                for (const path of scopeCurrent.scope.files) {
                    if (targets.includes(path)) continue;
                    if (canonicalJson(currentSnapshotBase.files[path]) !== canonicalJson(preSnapshot.files[path])) {
                        collateral.push({
                            code: 'postimage-collateral',
                            message: `non-target scope file changed: ${path}`,
                        });
                    }
                }
                if (outsideTargets(deps, workdir, preSnapshot, currentSnapshotBase, targets))
                    collateral.push({
                        code: 'postimage-collateral',
                        message: 'working tree changed outside sealed targets',
                    });
                if (collateral.length > 0) {
                    const residual = await writeResidualDiff(
                        deps,
                        workdir,
                        ledger,
                        attemptPrefix(runId, attempt),
                        currentSnapshotBase,
                    );
                    return fail(`apply:${errorCodes(collateral)}`, collateral, residual);
                }
            }
            const postSnapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
            if (postSnapshot === null)
                return fail('apply:index-unavailable', [
                    { code: 'index-unavailable', message: 'git index could not be read' },
                ]);
            const postDigest = proofDigestOf(check, scopeCurrent.scope, postSnapshot);
            const postName = `${attemptPrefix(runId, attempt)}-post.json`;
            if ((await readArtifactJson<RefactorSnapshot>(workdir, postName)) === null) {
                await writeJsonArtifact(workdir, postName, postSnapshot);
            }
            const cachedGate = await gateArtifactCacheHit(workdir, `${attemptPrefix(runId, attempt)}-gate`, postDigest);
            record.apply = { applied: true, readback: 'reconciled', postDigest };
            if (cachedGate !== null) {
                record.gate = { status: cachedGate.status, exitCode: cachedGate.exitCode, inputDigest: postDigest };
                if (cachedGate.status === 'PASS') {
                    record.outcome = 'applied';
                    ledger.currentProof = { status: 'PASS', inputDigest: postDigest, source: 'finding', findingId };
                    await writeLedger(workdir, ledger);
                    return {
                        route: 'record',
                        vars: {
                            refactorRoute: 'record',
                            currentFindingId: findingId,
                            currentAttempt: String(attempt),
                            postApplyDigest: postDigest,
                        },
                    };
                }
                if (cachedGate.status === 'FAIL') {
                    await writeLedger(workdir, ledger);
                    return {
                        route: 'rollback',
                        vars: {
                            refactorRoute: 'rollback',
                            currentFindingId: findingId,
                            currentAttempt: String(attempt),
                            postApplyDigest: postDigest,
                        },
                    };
                }
                return fail('apply:check-blocked', [
                    { code: 'check-blocked', message: 'cached check receipt is BLOCKED' },
                ]);
            }
            await writeLedger(workdir, ledger);
            return {
                route: 'check',
                vars: {
                    refactorRoute: 'check',
                    currentFindingId: findingId,
                    currentAttempt: String(attempt),
                    postApplyDigest: postDigest,
                },
            };
        }
        const residual = await writeResidualDiff(
            deps,
            workdir,
            ledger,
            attemptPrefix(runId, attempt),
            currentSnapshotBase,
        );
        return fail(
            allBefore ? 'apply:interrupted-unknown' : 'apply:interrupted-partial',
            [
                {
                    code: allBefore ? 'apply-interrupted-unknown' : 'apply-interrupted-partial',
                    message: `interrupted apply readback: targets are ${states.join(',')}; residual preserved at ${residual}`,
                },
            ],
            residual,
        );
    }
    const revalidated = await revalidateSealedRefactorPlan({
        workdir,
        plan: planRaw,
        trustedCheck: check,
        ...(approvalRaw !== null ? { approval: approvalRaw } : {}),
        requireApproval,
    });
    if (!revalidated.ok) return fail(`apply:${errorCodes(revalidated.errors)}`, revalidated.errors);
    const currentDigest = proofDigestOf(check, scopeCurrent.scope, currentSnapshotBase);
    if (ledger.currentProof === null || ledger.currentProof.inputDigest !== currentDigest) {
        return fail('apply:proof-drift', [
            { code: 'proof-drift', message: 'current tree/proof differs from the latest PASS receipt' },
        ]);
    }
    // Exact preimage precondition immediately before any write.
    const fs = createNodeFileSystem(scopeCurrent.scope.root);
    for (const target of plan.targets) {
        const state = currentSnapshotBase.files[target.path];
        if (state === undefined || !state.exists || !state.regular) {
            const residual = await writeResidualDiff(
                deps,
                workdir,
                ledger,
                attemptPrefix(runId, attempt),
                currentSnapshotBase,
            );
            return fail(
                'apply:preimage-unavailable',
                [{ code: 'preimage-unavailable', message: `target unavailable: ${target.path}` }],
                residual,
            );
        }
        if (state.sha256 !== target.preimage.sha256 || state.mode !== target.preimage.mode) {
            const residual = await writeResidualDiff(
                deps,
                workdir,
                ledger,
                attemptPrefix(runId, attempt),
                currentSnapshotBase,
            );
            return fail(
                'apply:preimage-drift',
                [{ code: 'preimage-drift', message: `target preimage changed: ${target.path}` }],
                residual,
            );
        }
    }
    await writeJsonArtifact(workdir, preName, currentSnapshotBase);
    const preDigest = currentDigest;
    await writeJsonArtifact(workdir, intentName, {
        schema: 'spur.refactor-intent/v1',
        kind: 'apply',
        planDigest: plan.planDigest,
        targets: expectedTargets,
        state: 'pending',
    } satisfies ApplyIntent);
    for (const target of plan.targets) {
        const abs = join(scopeCurrent.scope.root, ...target.path.split('/'));
        await fs.ensureDir(dirname(abs));
        const current = await inspectScopedFile(scopeCurrent.scope.root, target.path, fs);
        if (current.sha256 !== target.preimage.sha256 || current.mode !== target.preimage.mode)
            return fail('apply:preimage-drift', [
                { code: 'preimage-drift', message: `target changed before write: ${target.path}` },
            ]);
        await fs.writeFile(abs, target.after.content);
    }
    const postSnapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
    if (postSnapshot === null) {
        const residual = await writeResidualDiff(
            deps,
            workdir,
            ledger,
            attemptPrefix(runId, attempt),
            currentSnapshotBase,
        );
        return fail(
            'apply:postimage-unverifiable',
            [{ code: 'postimage-unverifiable', message: 'index could not be read after write' }],
            residual,
        );
    }
    const mismatches: RefactorFindingsError[] = [];
    for (const target of plan.targets) {
        const state = postSnapshot.files[target.path];
        if (
            state === undefined ||
            !state.exists ||
            !state.regular ||
            state.sha256 !== target.after.sha256 ||
            state.mode !== target.after.mode
        ) {
            mismatches.push({ code: 'postimage-mismatch', message: `postimage mismatch for ${target.path}` });
        }
    }
    for (const path of scopeCurrent.scope.files) {
        if (targets.includes(path)) continue;
        const before = currentSnapshotBase.files[path];
        const after = postSnapshot.files[path];
        if (canonicalJson(before) !== canonicalJson(after)) {
            mismatches.push({ code: 'postimage-collateral', message: `non-target scope file changed: ${path}` });
        }
    }
    if (postSnapshot.indexDigest !== currentSnapshotBase.indexDigest) {
        mismatches.push({
            code: 'index-changed',
            message: 'the git index changed during apply (staging is never allowed)',
        });
    }
    if (canonicalJson(postSnapshot.targetIndex) !== canonicalJson(currentSnapshotBase.targetIndex)) {
        mismatches.push({ code: 'index-changed', message: 'a target index entry changed during apply' });
    }
    if (outsideTargets(deps, workdir, currentSnapshotBase, postSnapshot, targets))
        mismatches.push({ code: 'postimage-collateral', message: 'working tree changed outside sealed targets' });
    if (mismatches.length > 0) {
        const residual = await writeResidualDiff(deps, workdir, ledger, attemptPrefix(runId, attempt), postSnapshot);
        return fail(`apply:${errorCodes(mismatches)}`, mismatches, residual);
    }
    await writeJsonArtifact(workdir, intentName, {
        schema: 'spur.refactor-intent/v1',
        kind: 'apply',
        planDigest: plan.planDigest,
        targets: expectedTargets,
        state: 'complete',
    } satisfies ApplyIntent);
    await writeJsonArtifact(workdir, `${attemptPrefix(runId, attempt)}-post.json`, postSnapshot);
    const postDigest = proofDigestOf(check, scopeCurrent.scope, postSnapshot);
    record.apply = { applied: true, readback: 'fresh', preDigest, postDigest };
    await writeLedger(workdir, ledger);
    return {
        route: 'check',
        vars: {
            refactorRoute: 'check',
            currentFindingId: findingId,
            currentAttempt: String(attempt),
            postApplyDigest: postDigest,
        },
    };
}

/** Run the actual independent trusted check once for the applied finding and route on its receipt. */
export async function checkRefactorFinding(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const base = ledger.attemptBase;
    const findingId = cleanText(contextVars.currentFindingId, base?.findingId ?? '');
    const attempt = base?.attempt ?? Number(cleanText(contextVars.currentAttempt, '0'));
    if (findingId === '' || !Number.isInteger(attempt) || attempt < 1) {
        ledger.stop = { outcome: 'blocked', reason: 'check:no-current-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = attemptFor(ledger, findingId, attempt);
    const fail = async (
        reason: string,
        errors: RefactorFindingsError[],
        snapshot: RefactorSnapshot,
    ): Promise<RefactorOpResult> => {
        record.outcome = 'blocked';
        record.reason = reason;
        record.errors = errors;
        const residual = await writeResidualDiff(deps, workdir, ledger, attemptPrefix(runId, attempt), snapshot);
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: {
                refactorRoute: 'record',
                currentFindingId: findingId,
                currentAttempt: String(attempt),
                residualPath: residual,
            },
            errors,
        };
    };
    if (record.apply?.applied !== true) {
        ledger.stop = { outcome: 'blocked', reason: 'check:not-applied' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const check = trustedCheckOf(ledger);
    if (check === null) return { route: 'report', vars: varsBase('report') };
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok) {
        ledger.stop = { outcome: 'blocked', reason: `check:${errorCodes(scopeCurrent.errors)}` };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const postSnapshot = await readArtifactJson<RefactorSnapshot>(
        workdir,
        `${attemptPrefix(runId, attempt)}-post.json`,
    );
    const before = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (before === null || postSnapshot === null) {
        ledger.stop = { outcome: 'blocked', reason: 'check:postimage-missing' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const inputDigest = proofDigestOf(check, scopeCurrent.scope, before);
    if (
        proofDigestOf(check, scopeCurrent.scope, postSnapshot) !== inputDigest ||
        record.apply.postDigest !== inputDigest
    )
        return fail(
            'check-postimage-drift',
            [{ code: 'check-postimage-drift', message: 'working tree differs from the verified applied postimage' }],
            before,
        );
    const label = `${attemptPrefix(runId, attempt)}-gate`;
    let gate = await gateArtifactCacheHit(workdir, label, inputDigest);
    if (gate === null) {
        const run = await runTrustedCheck(deps, workdir, runId, check, label, contextVars);
        gate = run;
    }
    const afterSnapshot = await captureSnapshot(deps, workdir, scopeCurrent.scope, []);
    if (afterSnapshot === null) {
        ledger.stop = { outcome: 'blocked', reason: 'check:index-unavailable' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    record.gate = { status: gate.status, exitCode: gate.exitCode, inputDigest };
    // Scope drift includes check side-effects on relevant files or the index.
    if (!snapshotsEqual(afterSnapshot, before)) {
        return fail(
            'check-scope-drift',
            [{ code: 'check-scope-drift', message: 'the trusted check command mutated a scoped file or the index' }],
            afterSnapshot,
        );
    }
    await writeJsonArtifact(workdir, `${label}.meta.json`, { inputDigest, exitCode: gate.exitCode });
    if (gate.status === 'PASS') {
        record.outcome = 'applied';
        ledger.currentProof = { status: 'PASS', inputDigest, source: 'finding', findingId };
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: {
                refactorRoute: 'record',
                currentFindingId: findingId,
                currentAttempt: String(attempt),
                gateStatus: 'PASS',
                currentProofDigest: inputDigest,
            },
        };
    }
    if (gate.status === 'FAIL') {
        await writeLedger(workdir, ledger);
        return {
            route: 'rollback',
            vars: {
                refactorRoute: 'rollback',
                currentFindingId: findingId,
                currentAttempt: String(attempt),
                gateStatus: 'FAIL',
            },
        };
    }
    return fail(
        'check-blocked',
        [{ code: 'check-blocked', message: `trusted check outcome BLOCKED (exit ${gate.exitCode})` }],
        afterSnapshot,
    );
}

/** Reverse only this finding's verified owned edit, verify restored state, recheck the restored tree. */
export async function rollbackRefactorFinding(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const base = ledger.attemptBase;
    const findingId = cleanText(contextVars.currentFindingId, base?.findingId ?? '');
    const attempt = base?.attempt ?? Number(cleanText(contextVars.currentAttempt, '0'));
    if (findingId === '' || !Number.isInteger(attempt) || attempt < 1) {
        ledger.stop = { outcome: 'blocked', reason: 'rollback:no-current-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = attemptFor(ledger, findingId, attempt);
    const rollbackName = `${attemptPrefix(runId, attempt)}-rollback.json`;
    const hold = async (
        reason: string,
        errors: RefactorFindingsError[],
        snapshot: RefactorSnapshot | null,
        rollbackOutcome: 'held-drift' | 'reconciled',
    ): Promise<RefactorOpResult> => {
        record.outcome = 'blocked';
        record.reason = reason;
        record.errors = errors;
        record.rollback = { outcome: rollbackOutcome };
        const residual =
            snapshot === null
                ? undefined
                : await writeResidualDiff(deps, workdir, ledger, attemptPrefix(runId, attempt), snapshot);
        await writeJsonArtifact(workdir, rollbackName, {
            schema: 'spur.refactor-rollback/v1',
            findingId,
            attempt,
            outcome: rollbackOutcome,
            reason,
            errors,
            ...(residual !== undefined ? { residual } : {}),
        });
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
            errors,
        };
    };
    const planRaw = await readArtifactJson<SealedRefactorPlan>(workdir, `${attemptPrefix(runId, attempt)}-plan.json`);
    const preSnapshot = await readArtifactJson<RefactorSnapshot>(workdir, `${attemptPrefix(runId, attempt)}-pre.json`);
    const postSnapshot = await readArtifactJson<RefactorSnapshot>(
        workdir,
        `${attemptPrefix(runId, attempt)}-post.json`,
    );
    const check = trustedCheckOf(ledger);
    if (planRaw === null || preSnapshot === null || postSnapshot === null || check === null) {
        ledger.stop = { outcome: 'blocked', reason: 'rollback:evidence-missing' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    if (record.gate?.status !== 'FAIL') {
        return hold(
            'rollback:gate-not-failed',
            [{ code: 'gate-not-failed', message: 'rollback only follows a red per-finding check' }],
            null,
            'reconciled',
        );
    }
    if (record.apply?.applied !== true) {
        ledger.stop = { outcome: 'blocked', reason: 'rollback:not-applied' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const planChecked = validateSealedRefactorPlan(planRaw);
    if (!planChecked.ok)
        return hold(`rollback:${errorCodes(planChecked.errors)}`, planChecked.errors, null, 'reconciled');
    const plan = planChecked.plan;
    if (
        plan.runId !== runId ||
        plan.finding.id !== findingId ||
        plan.attempt !== attempt ||
        plan.planDigest !== record.planDigest
    )
        return hold(
            'rollback:plan-identity-mismatch',
            [{ code: 'plan-identity-mismatch', message: 'sealed plan differs from recorded attempt' }],
            null,
            'reconciled',
        );
    const scopeCurrent = await currentScopeOf(workdir, ledger);
    if (!scopeCurrent.ok)
        return hold(`rollback:${errorCodes(scopeCurrent.errors)}`, scopeCurrent.errors, null, 'reconciled');
    const targets = plan.targets.map((target) => target.path);
    const expectedTargets: ApplyIntent['targets'] = plan.targets.map((target) => ({
        path: target.path,
        before: target.preimage.sha256,
        after: target.after.sha256,
        mode: target.preimage.mode,
    }));
    const current = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
    if (current === null) {
        ledger.stop = { outcome: 'blocked', reason: 'rollback:index-unavailable' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const states = expectedTargets.map((target) => intendedStateOf(current, target));
    const intentName = `${attemptPrefix(runId, attempt)}-rollback-intent.json`;
    const existingIntent = await readArtifactJson<ApplyIntent>(workdir, intentName);
    let restoredSnapshot: RefactorSnapshot;
    let reconciledRollback = false;
    if (existingIntent !== null) {
        if (
            existingIntent.kind !== 'rollback' ||
            existingIntent.planDigest !== plan.planDigest ||
            canonicalJson(existingIntent.targets) !== canonicalJson(expectedTargets)
        )
            return hold(
                'rollback:intent-mismatch',
                [{ code: 'intent-mismatch', message: 'rollback intent differs from sealed plan' }],
                current,
                'reconciled',
            );
        // Interrupted rollback readback: never replay a write; reconcile the exact owned edit.
        const allBefore = states.every((state) => state === 'before');
        const allAfter = states.every((state) => state === 'after');
        if (!allBefore) {
            return hold(
                allAfter ? 'rollback:interrupted-unknown' : 'rollback:interrupted-partial',
                [
                    {
                        code: allAfter ? 'rollback-interrupted-unknown' : 'rollback-interrupted-partial',
                        message: `interrupted rollback readback: targets are ${states.join(',')}; residual preserved`,
                    },
                ],
                current,
                'reconciled',
            );
        }
        // Interrupted readback must prove the whole snapshot equals the sealed preimage: targets
        // before, collateral files and index digest/target entries, not just target state names.
        if (!snapshotsEqual(current, preSnapshot)) {
            return hold(
                'rollback:interrupted-drift',
                [
                    {
                        code: 'rollback-interrupted-drift',
                        message:
                            'interrupted rollback readback differs from the sealed preimage snapshot (collateral or index drift)',
                    },
                ],
                current,
                'reconciled',
            );
        }
        restoredSnapshot = current;
        reconciledRollback = true;
    } else {
        // Reverse is allowed only while the exact owned postimage and the rest of the scope are intact.
        if (!snapshotsEqual(current, postSnapshot)) {
            return hold(
                'rollback:drift-detected',
                [{ code: 'rollback-drift', message: 'working tree or index drifted after apply; refusing to reverse' }],
                current,
                'held-drift',
            );
        }
        const fs = createNodeFileSystem(scopeCurrent.scope.root);
        await writeJsonArtifact(workdir, intentName, {
            schema: 'spur.refactor-intent/v1',
            kind: 'rollback',
            planDigest: plan.planDigest,
            targets: expectedTargets,
            state: 'pending',
        } satisfies ApplyIntent);
        for (const target of plan.targets) {
            const abs = join(scopeCurrent.scope.root, ...target.path.split('/'));
            const beforeWrite = await inspectScopedFile(scopeCurrent.scope.root, target.path, fs);
            if (beforeWrite.sha256 !== target.after.sha256 || beforeWrite.mode !== target.after.mode)
                return hold(
                    'rollback:drift-detected',
                    [{ code: 'rollback-drift', message: `target changed before reverse: ${target.path}` }],
                    current,
                    'held-drift',
                );
            await fs.writeFile(abs, target.preimage.content);
        }
        const captured = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
        if (captured === null) {
            ledger.stop = { outcome: 'blocked', reason: 'rollback:index-unavailable' };
            await writeLedger(workdir, ledger);
            return { route: 'report', vars: varsBase('report') };
        }
        restoredSnapshot = captured;
        const verified: RefactorFindingsError[] = [];
        for (const target of plan.targets) {
            const state = restoredSnapshot.files[target.path];
            if (
                state === undefined ||
                !state.exists ||
                !state.regular ||
                state.sha256 !== target.preimage.sha256 ||
                state.mode !== target.preimage.mode
            ) {
                verified.push({ code: 'rollback-verify-failed', message: `restored target mismatch: ${target.path}` });
            }
        }
        for (const path of scopeCurrent.scope.files) {
            if (targets.includes(path)) continue;
            if (canonicalJson(restoredSnapshot.files[path]) !== canonicalJson(preSnapshot.files[path])) {
                verified.push({
                    code: 'rollback-verify-failed',
                    message: `non-target file changed during rollback: ${path}`,
                });
            }
        }
        if (restoredSnapshot.indexDigest !== preSnapshot.indexDigest) {
            verified.push({ code: 'index-changed', message: 'the git index changed during rollback' });
        }
        if (canonicalJson(restoredSnapshot.targetIndex) !== canonicalJson(preSnapshot.targetIndex)) {
            verified.push({ code: 'index-changed', message: 'a target index entry changed during rollback' });
        }
        if (!snapshotsEqual(restoredSnapshot, preSnapshot)) {
            verified.push({
                code: 'rollback-verify-failed',
                message: 'restored tree does not equal the sealed preimage state',
            });
        }
        if (verified.length > 0) {
            record.outcome = 'blocked';
            record.reason = `rollback:${errorCodes(verified)}`;
            record.errors = verified;
            record.rollback = { outcome: 'reconciled' };
            const residual = await writeResidualDiff(
                deps,
                workdir,
                ledger,
                attemptPrefix(runId, attempt),
                restoredSnapshot,
            );
            await writeJsonArtifact(workdir, rollbackName, {
                schema: 'spur.refactor-rollback/v1',
                findingId,
                attempt,
                outcome: 'reconciled',
                reason: record.reason,
                errors: verified,
                residual,
            });
            await writeLedger(workdir, ledger);
            return {
                route: 'record',
                vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
                errors: verified,
            };
        }
        await writeJsonArtifact(workdir, intentName, {
            schema: 'spur.refactor-intent/v1',
            kind: 'rollback',
            planDigest: plan.planDigest,
            targets: expectedTargets,
            state: 'complete',
        } satisfies ApplyIntent);
    }
    const restoredDigest = proofDigestOf(check, scopeCurrent.scope, restoredSnapshot);
    await writeJsonArtifact(workdir, rollbackName, {
        schema: 'spur.refactor-rollback/v1',
        findingId,
        attempt,
        outcome: reconciledRollback ? 'reconciled' : 'restored-verified',
        preimageDigest: proofDigestOf(check, scopeCurrent.scope, preSnapshot),
        restoredDigest,
        indexDigest: restoredSnapshot.indexDigest,
        targets: plan.targets.map((target) => ({
            path: target.path,
            restoredSha256: target.preimage.sha256,
            mode: target.preimage.mode,
        })),
    });
    // Independent trusted check on the restored pre-finding tree; unchanged proof reuses its receipt.
    const restoredLabel = `${attemptPrefix(runId, attempt)}-restored-gate`;
    let restoredGate = await gateArtifactCacheHit(workdir, restoredLabel, restoredDigest);
    if (restoredGate === null) {
        const run = await runTrustedCheck(deps, workdir, runId, check, restoredLabel, contextVars);
        restoredGate = run;
    }
    const afterRestored = await captureSnapshot(deps, workdir, scopeCurrent.scope, targets);
    if (afterRestored === null || !snapshotsEqual(afterRestored, restoredSnapshot)) {
        record.outcome = 'blocked';
        record.reason = 'rollback:restored-check-scope-drift';
        record.errors = [{ code: 'restored-check-scope-drift', message: 'restored check mutated a scoped file' }];
        record.rollback = { outcome: reconciledRollback ? 'reconciled' : 'restored-verified', restoredDigest };
        const residual = await writeResidualDiff(
            deps,
            workdir,
            ledger,
            attemptPrefix(runId, attempt),
            afterRestored ?? restoredSnapshot,
        );
        await writeJsonArtifact(workdir, rollbackName, {
            schema: 'spur.refactor-rollback/v1',
            findingId,
            attempt,
            outcome: 'reconciled',
            reason: record.reason,
            errors: record.errors,
            residual,
            restoredDigest,
        });
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: { refactorRoute: 'record', currentFindingId: findingId, currentAttempt: String(attempt) },
            errors: record.errors,
        };
    }
    await writeJsonArtifact(workdir, `${restoredLabel}.meta.json`, {
        inputDigest: restoredDigest,
        exitCode: restoredGate.exitCode,
    });
    record.rollback = { outcome: reconciledRollback ? 'reconciled' : 'restored-verified', restoredDigest };
    record.restoredGate = { status: restoredGate.status, exitCode: restoredGate.exitCode, inputDigest: restoredDigest };
    if (restoredGate.status === 'PASS') {
        record.outcome = 'reverted';
        ledger.currentProof = { status: 'PASS', inputDigest: restoredDigest, source: 'restored', findingId };
        await writeLedger(workdir, ledger);
        return {
            route: 'record',
            vars: {
                refactorRoute: 'record',
                currentFindingId: findingId,
                currentAttempt: String(attempt),
                restoredGateStatus: 'PASS',
                currentProofDigest: restoredDigest,
            },
        };
    }
    record.outcome = 'blocked';
    record.reason = restoredGate.status === 'FAIL' ? 'rollback:restored-gate-failed' : 'rollback:restored-gate-blocked';
    record.errors = [
        {
            code: restoredGate.status === 'FAIL' ? 'restored-gate-failed' : 'restored-gate-blocked',
            message: `restored pre-finding tree check ended ${restoredGate.status} (exit ${restoredGate.exitCode})`,
        },
    ];
    await writeLedger(workdir, ledger);
    return {
        route: 'record',
        vars: {
            refactorRoute: 'record',
            currentFindingId: findingId,
            currentAttempt: String(attempt),
            restoredGateStatus: restoredGate.status,
        },
        errors: record.errors,
    };
}

/** Single host writer of finding statuses, per-attempt outcome artifacts and stop routing. */
export async function recordRefactorOutcome(
    workdir: string,
    runId: string,
    contextVars: Record<string, string>,
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    const findingId = cleanText(contextVars.currentFindingId, '');
    if (findingId === '') {
        ledger.stop = { outcome: 'blocked', reason: 'record:no-current-finding' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const record = ledger.attempts[findingId];
    if (record === undefined) {
        ledger.stop = { outcome: 'blocked', reason: 'record:no-attempt' };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    const outcome = record.outcome === 'open' ? 'blocked' : record.outcome;
    if (record.outcome === 'open') record.reason = record.reason ?? 'record:missing-outcome';
    ledger.outcomes[findingId] = outcome;
    const currentStatus: RefactorStatus = ledger.statuses[findingId] ?? 'open';
    const mapped: RefactorStatus =
        outcome === 'applied'
            ? 'applied'
            : outcome === 'reverted'
              ? 'reverted'
              : outcome === 'deferred'
                ? 'deferred'
                : outcome === 'rejected'
                  ? 'rejected'
                  : currentStatus;
    ledger.statuses[findingId] = mapped;
    const findings = await readFindings(workdir, runId);
    if (findings !== null) {
        const next = findings.map((finding) => (finding.id === findingId ? { ...finding, status: mapped } : finding));
        await writeFindings(workdir, runId, next);
    }
    await writeJsonArtifact(workdir, `${attemptPrefix(runId, record.attempt)}-outcome.json`, {
        schema: 'spur.refactor-outcome/v1',
        runId,
        findingId,
        attempt: record.attempt,
        outcome,
        status: mapped,
        ...(record.reason !== undefined ? { reason: record.reason } : {}),
        ...(record.planDigest !== undefined ? { planDigest: record.planDigest } : {}),
        ...(record.approval !== undefined ? { approval: record.approval } : {}),
        ...(record.apply !== undefined ? { apply: record.apply } : {}),
        ...(record.gate !== undefined ? { gate: record.gate } : {}),
        ...(record.rollback !== undefined ? { rollback: record.rollback } : {}),
        ...(record.restoredGate !== undefined ? { restoredGate: record.restoredGate } : {}),
        ...(record.errors !== undefined && record.errors.length > 0 ? { errors: record.errors } : {}),
    });
    if (outcome === 'blocked') {
        const reason = record.reason ?? 'blocked';
        ledger.stop = { outcome: reason === 'rollback:restored-gate-failed' ? 'failed' : 'blocked', reason };
        await writeLedger(workdir, ledger);
        return { route: 'report', vars: varsBase('report') };
    }
    await writeLedger(workdir, ledger);
    return {
        route: 'next',
        vars: {
            refactorRoute: 'next',
            currentFindingId: findingId,
            currentAttempt: String(record.attempt),
            attemptOutcome: outcome,
        },
    };
}

/** Advance the bounded cursor after a recorded outcome; never revisits a finding. */
export async function advanceRefactorCursor(workdir: string, runId: string): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    if (ledger === null)
        return {
            route: 'report',
            vars: varsBase('report'),
            errors: [{ code: 'ledger-missing', message: 'no run ledger' }],
        };
    if (ledger.stop !== null) return { route: 'report', vars: varsBase('report') };
    ledger.cursor += 1;
    ledger.attemptBase = null;
    await writeLedger(workdir, ledger);
    return { route: 'select', vars: { refactorRoute: 'select' } };
}

/** Publish the report from validated host statuses and verify the final tree before done. */
export async function reportRefactorRun(
    workdir: string,
    runId: string,
    deps: RefactorHostDeps = {},
): Promise<RefactorOpResult> {
    const ledger = await readLedger(workdir, runId);
    let finalRoute: 'done' | 'failed' | 'blocked' = 'done';
    if (ledger === null) {
        finalRoute = 'failed';
        await writeArtifact(
            workdir,
            `${runId}${RUN_PREFIX}-report.md`,
            `# Refactor run report — ${runId}\n\n- Status: failed (run ledger missing)\n`,
        );
        return { route: 'failed', vars: varsBase('failed') };
    }
    if (ledger.stop !== null) {
        finalRoute = ledger.stop.outcome;
    } else if (ledger.currentProof !== null && ledger.trustedCheck !== null && ledger.frozenSnapshot !== null) {
        const check = trustedCheckOf(ledger);
        const scopeCurrent = await currentScopeOf(workdir, ledger);
        const snapshot = scopeCurrent.ok ? await captureSnapshot(deps, workdir, scopeCurrent.scope, []) : null;
        if (
            check === null ||
            !scopeCurrent.ok ||
            snapshot === null ||
            proofDigestOf(check, scopeCurrent.scope, snapshot) !== ledger.currentProof.inputDigest
        ) {
            ledger.stop = { outcome: 'blocked', reason: 'report:final-tree-drift' };
            finalRoute = 'blocked';
        }
    }
    const findings = await readFindings(workdir, runId);
    const rows = findings ?? [];
    const validated = ledger.validated ?? null;
    const order = validated !== null ? validated.rankedIds : rows.map((row) => row.id);
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    const orderedRows = order.map((id) => byId.get(id)).filter((row): row is RefactorFinding => row !== undefined);
    const lines: string[] = [];
    lines.push(`# Refactor run report — ${runId}`);
    lines.push('');
    lines.push(`- Final state: ${finalRoute}`);
    lines.push(`- Scope: ${ledger.scope.kind} \`${ledger.scope.label}\` (${ledger.scope.files.length} files)`);
    lines.push(`- Focus: ${ledger.focus.reportLine}`);
    lines.push(`- Lenses: ${ledger.focus.lenses.join(', ') || 'none'}`);
    lines.push(`- Fix policy: ${ledger.fixPolicy} (mode=${ledger.mode}, auto=${ledger.auto ? 'true' : 'false'})`);
    if (ledger.description !== '') lines.push(`- Description: ${ledger.description}`);
    if (ledger.trustedCheck !== null) {
        lines.push(
            `- Trusted check: ${ledger.trustedCheck.source} \`${[ledger.trustedCheck.executable, ...ledger.trustedCheck.args].join(' ')}\` (${ledger.trustedCheck.identity})`,
        );
    } else {
        lines.push('- Trusted check: unavailable');
    }
    lines.push(`- Frozen input digest: ${ledger.frozenInputDigest || 'unavailable'}`);
    lines.push(
        `- Baseline: ${ledger.baseline ? `${ledger.baseline.status} (exit ${ledger.baseline.exitCode})` : 'not-run'}${
            ledger.baseline?.status === 'FAIL' ? ' — hard stop; no edits applied' : ''
        }`,
    );
    if (ledger.objective !== undefined && ledger.objective !== null) {
        const objective = ledger.objective;
        const decisions = [
            objective.scopeDecision !== undefined ? `scope=${objective.scopeDecision}` : null,
            objective.batchDecision !== undefined ? `batch=${objective.batchDecision}` : null,
        ]
            .filter((part): part is string => part !== null)
            .join(', ');
        lines.push(
            `- Objective gates: ${objective.gates} (${objective.source}${decisions !== '' ? `, ${decisions}` : ''})`,
        );
    } else {
        lines.push('- Objective gates: not-run');
    }
    lines.push(
        `- Current proof: ${ledger.currentProof ? `${ledger.currentProof.status} (${ledger.currentProof.source}, ${ledger.currentProof.inputDigest})` : 'none'}`,
    );
    if (ledger.stop !== null) lines.push(`- Stop: ${ledger.stop.outcome} (${ledger.stop.reason})`);
    lines.push(`- Findings artifact: .spur/run/${prefixed(runId, '-findings.json')} (${rows.length} findings)`);
    lines.push('');
    lines.push('## Findings');
    lines.push('');
    if (orderedRows.length === 0) {
        lines.push('None.');
    } else {
        lines.push('| ID | Severity | Focus | Rung | Preservation | Eligibility | Status | Outcome | Evidence |');
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
        for (const row of orderedRows) {
            const outcome = ledger.outcomes[row.id] ?? 'open';
            const evidence = row.evidence.map((anchor) => `${anchor.file}:${anchor.line}`).join(', ');
            lines.push(
                `| ${row.id} | ${row.severity} | ${row.focus} | ${row.rung} | ${row.preservation} | ${row.fix_eligibility} | ${row.status} | ${outcome} | ${evidence} |`,
            );
        }
    }
    lines.push('');
    for (const outcome of ['applied', 'reverted', 'deferred', 'rejected', 'blocked'] as const) {
        const ids = orderedRows.filter((row) => (ledger.outcomes[row.id] ?? 'open') === outcome).map((row) => row.id);
        lines.push(`## ${outcome[0]?.toUpperCase()}${outcome.slice(1)} (${ids.length})`);
        lines.push('');
        if (ids.length === 0) {
            lines.push('None.');
        } else {
            for (const id of ids) {
                const record = ledger.attempts[id];
                const policyDeferred =
                    outcome === 'deferred' && validated !== null && validated.deferred.includes(id)
                        ? 'host-approval-required-headless'
                        : undefined;
                const objectiveDeferred =
                    outcome === 'deferred' &&
                    ledger.objective !== undefined &&
                    ledger.objective !== null &&
                    ledger.objective.batchDecision !== undefined &&
                    ledger.objective.batchDecision !== 'confirmed' &&
                    ledger.objective.batch.applyOrder.includes(id)
                        ? `objective-apply-batch-${ledger.objective.batchDecision}`
                        : undefined;
                const reason = record?.reason ?? policyDeferred ?? objectiveDeferred;
                lines.push(`- \`${id}\`${reason !== undefined ? ` — ${reason}` : ''}`);
            }
        }
        lines.push('');
    }
    if (validated !== null) {
        lines.push(`## Discovery only (${validated.reportOnly.length + validated.held.length})`);
        lines.push('');
        lines.push(`- Report-only (suggest): ${validated.reportOnly.join(', ') || 'none'}`);
        lines.push(`- Held by policy: ${validated.held.join(', ') || 'none'}`);
        lines.push('');
    }
    lines.push('## Attempts');
    lines.push('');
    const attemptEntries = Object.entries(ledger.attempts).sort((a, b) => a[1].attempt - b[1].attempt);
    if (attemptEntries.length === 0) {
        lines.push('None.');
    } else {
        lines.push('| Attempt | Finding | Plan | Approval | Apply | Check | Rollback | Restored check | Outcome |');
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
        for (const [, record] of attemptEntries) {
            lines.push(
                `| ${record.attempt} | ${record.findingId} | ${record.planDigest ?? 'none'} | ${record.approval ?? 'none'} | ${
                    record.apply
                        ? `${record.apply.applied ? 'applied' : 'not-applied'} (${record.apply.readback})`
                        : 'none'
                } | ${record.gate ? `${record.gate.status} (exit ${record.gate.exitCode})` : 'none'} | ${
                    record.rollback?.outcome ?? 'none'
                } | ${record.restoredGate ? `${record.restoredGate.status} (exit ${record.restoredGate.exitCode})` : 'none'} | ${record.outcome} |`,
            );
        }
    }
    lines.push('');
    await writeArtifact(workdir, `${runId}${RUN_PREFIX}-report.md`, `${lines.join('\n')}\n`);
    ledger.finalState = finalRoute;
    await writeLedger(workdir, ledger);
    return { route: finalRoute, vars: varsBase(finalRoute) };
}

export { artifactFsPath, readArtifactJson, writeJsonArtifact };
