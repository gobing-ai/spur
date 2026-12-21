/**
 * Workflow-owned dogfood run ledger, content-aware workspace proof and guarded report
 * publication (feature H41, task 1639).
 *
 * The dogfood pipeline drives ONE frozen testee invocation through host work items. This module
 * owns the deterministic half: input normalization, frozen plan + collision-safe report
 * reservation, bounded attempt/cursor state, content-aware workspace snapshots (porcelain-only
 * hashes are blind to content changes on already-dirty paths — baseline 1638), the @1.2 report
 * candidate + workflow certification, and per-file atomic publication with an authoritative
 * dual-readback receipt. No new workflow engine code; the YAML composes these operations.
 */
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { splitLaunchCommand } from '../../workflow/split-launch-command';
import { evaluateDogfoodGate, type GateResult } from './pipeline-detect';
import { validateReport } from './report';

const nodeFs = createNodeFileSystem();

/** Schema id for the frozen dogfood plan document. */
export const DOGFOOD_PLAN_SCHEMA = 'dogfood-plan/v1';
/** Schema id for the dogfood run state/cursor ledger. */
export const DOGFOOD_STATE_SCHEMA = 'dogfood-state/v1';
/** Schema id for one attempt receipt. */
export const DOGFOOD_ATTEMPT_SCHEMA = 'dogfood-attempt/v1';
/** Schema id for the workflow report certification. */
export const DOGFOOD_REPORT_CERT_SCHEMA = 'dogfood-report-cert/v1';
/** Schema id for publication intent and dual-readback receipts. */
export const DOGFOOD_PUBLICATION_SCHEMA = 'dogfood-publication/v1';
/** Legacy @1.2 dogfood report protocol string. */
export const DOGFOOD_PROTOCOL = 'sp:dogfood-testing@1.2';

/** Outer driver flags that accept the lenient single-dash spelling (`-max-retry 3`). */
const OUTER_SINGLE_DASH_FLAGS = ['max-retry', 'agent', 'chain-follow', 'full', 'task', 'save'] as const;

/** Normalize outer driver argv only — the quoted testee string is one token and stays untouched. */
export function normalizeOuterDogfoodArgv(argv: readonly string[]): string[] {
    return argv.map((token) => {
        for (const name of OUTER_SINGLE_DASH_FLAGS) {
            if (token === `-${name}`) return `--${name}`;
            if (token.startsWith(`-${name}=`)) return `--${name}=${token.slice(name.length + 2)}`;
        }
        return token;
    });
}

/** Parsed outer dogfood driver arguments (testee-scoped policy). */
export interface DogfoodOuterArgs {
    testee: string | null;
    maxRetry: number | null;
    maxRetryPresent: boolean;
    agent: string | null;
    chainFollow: boolean;
    full: boolean;
    task: boolean;
    error: string | null;
}

/**
 * Parse the outer driver argv. `--max-retry-present` is decided ONLY from this outer argv (or the
 * explicit value); an inner `--max-retry` inside the testee string never satisfies the outer gate.
 */
export function parseDogfoodOuterArgs(rawArgv: readonly string[]): DogfoodOuterArgs {
    const argv = normalizeOuterDogfoodArgv(rawArgv);
    const out: DogfoodOuterArgs = {
        testee: null,
        maxRetry: null,
        maxRetryPresent: false,
        agent: null,
        chainFollow: false,
        full: false,
        task: false,
        error: null,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] ?? '';
        if (a === '--max-retry') {
            out.maxRetryPresent = true;
            const raw = argv[++i] ?? '';
            if (!/^\d+$/.test(raw)) {
                out.error = `invalid --max-retry value '${raw}': expected a non-negative integer`;
                return out;
            }
            out.maxRetry = Number.parseInt(raw, 10);
        } else if (a.startsWith('--max-retry=')) {
            out.maxRetryPresent = true;
            const raw = a.slice('--max-retry='.length);
            if (!/^\d+$/.test(raw)) {
                out.error = `invalid --max-retry value '${raw}': expected a non-negative integer`;
                return out;
            }
            out.maxRetry = Number.parseInt(raw, 10);
        } else if (a === '--agent') {
            out.agent = argv[++i] ?? null;
        } else if (a.startsWith('--agent=')) {
            out.agent = a.slice('--agent='.length);
        } else if (a === '--chain-follow') out.chainFollow = true;
        else if (a === '--full') out.full = true;
        else if (a === '--task') out.task = true;
        else if (a === '--save') {
            // compatibility no-op
        } else if (!a.startsWith('-') && out.testee === null) out.testee = a;
    }
    if (out.testee === null || out.testee.length === 0) out.error = 'missing testee invocation';
    return out;
}

/** Testee classification kind. */
export type DogfoodClassification = 'slash-command' | 'agent-skill' | 'cli';

/** Deterministically classify a testee invocation by its leading shape. */
export function classifyTestee(testee: string): DogfoodClassification {
    const t = testee.trim();
    if (/^Skill\(/.test(t)) return 'agent-skill';
    if (/^\/sp[:/-]/.test(t)) return 'slash-command';
    return 'cli';
}

/** Deterministic testee slug: first token, command name only (baseline fixture shape). */
export function testeeSlug(testee: string): string {
    const first = testee.trim().split(/\s+/)[0] ?? 'testee';
    const slug = first
        .toLowerCase()
        .replace(/^[/$]+/, '')
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '');
    return (slug.length > 0 ? slug : 'testee').slice(0, 48);
}

/** One immutable plan step (executable or documentary observation row). */
export interface DogfoodPlanStep {
    id: string;
    label: string;
    executable: boolean;
    kind: 'execute' | 'observe-chained-legs';
}

/** Frozen run-scoped dogfood plan. */
export interface DogfoodPlan {
    schema: typeof DOGFOOD_PLAN_SCHEMA;
    runId: string;
    testee: string;
    classification: DogfoodClassification;
    testeeAgent: string | null;
    maxRetry: number;
    maxRetryExplicit: boolean;
    chainFollow: boolean;
    full: boolean;
    taskSink: boolean;
    saveNoop: true;
    steps: DogfoodPlanStep[];
    reservedPaths: { live: string; report: string };
    admission: GateResult;
    advisory: { implementHeavy: boolean; message: string | null };
    createdAt: string;
    planDigest: string;
}

/** Per-step cursor state in the run ledger. */
export interface DogfoodStepState {
    status: 'pending' | 'running' | 'settled';
    outcome: 'PASS' | 'FIXED' | 'UNRESOLVED' | 'N/A' | null;
    attempts: number;
    repairs: number;
    reason: string | null;
    settledAt: string | null;
}

/** One documentary `drift:external` ledger row. */
export interface DogfoodDriftRow {
    at: string;
    path: string;
    status: string;
    beforeHash: string | null;
    afterHash: string | null;
    note: string;
}

/** Dogfood run cursor/attempt/drift ledger. */
export interface DogfoodRunState {
    schema: typeof DOGFOOD_STATE_SCHEMA;
    runId: string;
    planDigest: string;
    startedAt: string;
    updatedAt: string;
    finishedAt: string | null;
    steps: Record<string, DogfoodStepState>;
    current: { stepId: string; kind: 'execute' | 'repair'; attemptId: string; attempt: number } | null;
    driftRows: DogfoodDriftRow[];
    lastSnapshotDigest: string | null;
}

/** One porcelain entry with its content hash. */
export interface WorkspaceEntry {
    status: string;
    path: string;
    contentHash: string | null;
}

/** Content-aware workspace snapshot. */
export interface WorkspaceSnapshot {
    schema: 'dogfood-workspace/v1';
    head: string;
    entries: WorkspaceEntry[];
    porcelainHash: string;
    digest: string;
}

/** One recorded attempt receipt. */
export interface DogfoodAttempt {
    schema: typeof DOGFOOD_ATTEMPT_SCHEMA;
    runId: string;
    stepId: string;
    kind: 'execute' | 'repair';
    attemptId: string;
    attempt: number;
    outcome: 'done' | 'failed' | 'unknown' | 'skipped';
    attribution: 'testee' | 'driver-repair';
    invocation: string | null;
    startedAt: string;
    finishedAt: string;
    reason: string | null;
    logPath: string | null;
    usage: null;
    noProgress: boolean;
    delta: Array<{ path: string; status: string; beforeHash: string | null; afterHash: string | null }>;
}

/** Workflow report certification record. */
export interface DogfoodReportCert {
    schema: typeof DOGFOOD_REPORT_CERT_SCHEMA;
    runId: string;
    planDigest: string;
    status: 'complete' | 'invalid';
    candidateDigest: string;
    ledgerDigest?: string;
    validShape: boolean;
    validErrors: string[];
    allStepsSettled: boolean;
    uniqueStepIds: boolean;
    reservedPathsMatch: boolean;
    runIdIdentity: boolean;
    costHonest: boolean;
    ok: boolean;
    errors: string[];
}

/** Finalize action result. */
export interface DogfoodReportResult {
    ok: boolean;
    reason: string | null;
    errors: string[];
    candidatePath: string | null;
    livePath: string;
    reportPath: string;
    candidateDigest: string | null;
    cert: DogfoodReportCert | null;
}

/** Publish action result. */
export interface DogfoodPublishResult {
    ok: boolean;
    status:
        | 'complete'
        | 'mirror-sync-pending'
        | 'unknown-proof-window'
        | 'candidate-invalid'
        | 'intent-digest-mismatch'
        | 'readback-failed'
        | 'task-sink-ambiguous';
    reason: string | null;
    candidateDigest: string | null;
    receiptPath: string | null;
    taskId: string | null;
}

/** Workdir + process executor needed by the ledger/publish API. */
export interface DogfoodWorkflowApi {
    cwd: string;
    executor?: ProcessExecutor;
}

/** SHA-256 hex digest of text or bytes. */
export function sha256Hex(text: string | Uint8Array): string {
    return createHash('sha256').update(text).digest('hex');
}

const runFile = (cwd: string, name: string): string => join(cwd, '.spur', 'run', name);
const attemptsDir = (cwd: string, runId: string): string => runFile(cwd, `${runId}-dogfood-attempts`);

async function readJson<T>(path: string): Promise<T | null> {
    try {
        return JSON.parse(nodeFs.readFile(path) as string) as T;
    } catch {
        return null;
    }
}

async function writeJson(path: string, value: unknown): Promise<void> {
    await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function exists(path: string): Promise<boolean> {
    return nodeFs.exists(path) === true;
}

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
        .join(',')}}`;
}

/** Per-file atomic replacement: write the sibling temp then rename over the target. */
async function writeFileAtomic(target: string, content: string): Promise<void> {
    const tmp = `${target}.${randomUUID()}.tmp`;
    nodeFs.writeFile(tmp, content);
    nodeFs.rename(tmp, target);
}

/** Path of the run's dogfood state ledger. */
export function planStatePath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-state.json`);
}

/** Path of the run's frozen dogfood plan. */
export function planPath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-plan.json`);
}

/** Path of one attempt receipt. */
export function attemptPath(cwd: string, runId: string, attemptId: string): string {
    return join(attemptsDir(cwd, runId), `${attemptId}.json`);
}

/** Legacy live ledger path for a dogfood run. */
export function liveDogfoodPath(runId: string): string {
    return `.spur/run/dogfood/${runId}.md`;
}

/**
 * Reserve the first free report path for this run: same-day slug collisions append `-2`, `-3`…
 * Same-run resume always returns its own reserved path; another run's reservation is never reused.
 */
export async function reserveReportPath(cwd: string, runId: string, date: string, slug: string): Promise<string> {
    const taken = new Set<string>();
    let entries: string[] = [];
    try {
        entries = nodeFs.readDir(runFile(cwd, '')) as string[];
    } catch {
        entries = [];
    }
    for (const name of entries) {
        if (!name.endsWith('-dogfood-plan.json')) continue;
        const other = await readJson<{ runId?: string; reservedPaths?: { report?: string } }>(runFile(cwd, name));
        if (other === null || other.runId === runId) continue;
        if (typeof other.reservedPaths?.report === 'string') taken.add(other.reservedPaths.report);
    }
    for (let n = 1; n < 1000; n++) {
        const suffix = n === 1 ? '' : `-${n}`;
        const candidate = `docs/dogfood/${date}-${slug}${suffix}-dogfood.md`;
        if (taken.has(candidate)) continue;
        if (await exists(join(cwd, candidate))) continue;
        const reservation = runFile(cwd, `dogfood-reservation-${sha256Hex(candidate)}.json`);
        if (await claimFile(cwd, reservation, { runId, candidate })) return candidate;
        const claim = await readJson<{ runId: string }>(reservation);
        if (claim?.runId === runId) return candidate;
    }
    throw new Error(`no free dogfood report path for ${slug} on ${date}`);
}

/** Effective outer retry policy: explicit value wins; default 2 only when the gate already permitted. */
export function effectiveMaxRetry(raw: string | number | null | undefined, gate: GateResult): number {
    if (raw !== null && raw !== undefined && raw !== '') {
        const value = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
        if (!Number.isInteger(value) || value < 0)
            throw new Error(`invalid max-retry '${raw}': expected a non-negative integer`);
        return value;
    }
    if (gate.refuse) throw new Error('max-retry required: admission gate refused without an explicit retry policy');
    return 2;
}

/** Derive the frozen plan steps for a testee (one execute step; optional chained-leg observation). */
export function derivePlanSteps(testee: string, chainFollow: boolean): DogfoodPlanStep[] {
    const steps: DogfoodPlanStep[] = [
        {
            id: 's1',
            label: '1 execute',
            executable: true,
            kind: 'execute',
        },
    ];
    // `--next` chains stop at the testing boundary by default; with --chain-follow the driver
    // only READS existing chained-leg artifacts — the observation row is never executed.
    if (chainFollow && /(?<![\w-])--next(?![\w-])/.test(testee)) {
        steps.push({
            id: 'o1',
            label: '2 observe chained legs (read-only evidence)',
            executable: false,
            kind: 'observe-chained-legs',
        });
    }
    return steps;
}

function initialState(plan: DogfoodPlan): DogfoodRunState {
    const steps: Record<string, DogfoodStepState> = {};
    for (const step of plan.steps) {
        steps[step.id] = {
            status: 'pending',
            outcome: null,
            attempts: 0,
            repairs: 0,
            reason: null,
            settledAt: null,
        };
    }
    return {
        schema: DOGFOOD_STATE_SCHEMA,
        runId: plan.runId,
        planDigest: plan.planDigest,
        startedAt: plan.createdAt,
        updatedAt: plan.createdAt,
        finishedAt: null,
        steps,
        current: null,
        driftRows: [],
        lastSnapshotDigest: null,
    };
}

function digestPlan(plan: Omit<DogfoodPlan, 'planDigest'>): string {
    return `sha256:${sha256Hex(canonicalJson(plan))}`;
}

/** Inputs to create or load the frozen plan. */
export interface CreatePlanInputs {
    runId: string;
    testee: string;
    admission: GateResult;
    maxRetry?: string | number | null;
    testeeAgent?: string | null;
    chainFollow?: boolean;
    full?: boolean;
    taskSink?: boolean;
    date?: string;
    now?: string;
}

/**
 * Create or load the frozen dogfood plan. A run's plan is immutable: re-entry returns the
 * existing frozen plan (resumable), never re-derives identities or reserved paths.
 */
export async function createOrLoadDogfoodPlan(
    cwd: string,
    inputs: CreatePlanInputs,
): Promise<{
    route: 'execute' | 'blocked';
    reason: string | null;
    plan: DogfoodPlan | null;
    state: DogfoodRunState | null;
}> {
    if (!/^[A-Za-z0-9._-]+$/.test(inputs.runId)) {
        return { route: 'blocked', reason: 'invalid run id', plan: null, state: null };
    }
    const existing = await readJson<DogfoodPlan>(planPath(cwd, inputs.runId));
    if (existing !== null && existing.schema === DOGFOOD_PLAN_SCHEMA) {
        const loaded = await loadPlanState(cwd, inputs.runId);
        if (loaded !== null) {
            const { state } = loaded;
            return { route: 'execute', reason: null, plan: existing, state };
        }
        return { route: 'blocked', reason: 'frozen plan has no matching run state', plan: existing, state: null };
    }
    let maxRetry: number;
    try {
        const admission = evaluateDogfoodGate(inputs.testee, {
            maxRetryPresent: inputs.maxRetry !== null && inputs.maxRetry !== undefined && inputs.maxRetry !== '',
        });
        if (admission.refuse || admission.exitCode !== 0) throw new Error('testee admission refused');
        maxRetry = effectiveMaxRetry(inputs.maxRetry ?? null, admission);
    } catch (error) {
        return {
            route: 'blocked',
            reason: error instanceof Error ? error.message : String(error),
            plan: null,
            state: null,
        };
    }
    const testee = inputs.testee.trim();
    if (testee.length === 0) return { route: 'blocked', reason: 'empty testee', plan: null, state: null };
    const date = inputs.date ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        return { route: 'blocked', reason: 'invalid report date', plan: null, state: null };
    const slug = testeeSlug(testee);
    let reportPath: string;
    try {
        reportPath = await reserveReportPath(cwd, inputs.runId, date, slug);
    } catch (error) {
        return {
            route: 'blocked',
            reason: error instanceof Error ? error.message : String(error),
            plan: null,
            state: null,
        };
    }
    const steps = derivePlanSteps(testee, inputs.chainFollow === true);
    const advisory = evaluateDogfoodGate(testee, {
        maxRetryPresent: inputs.maxRetry !== null && inputs.maxRetry !== undefined && inputs.maxRetry !== '',
        steps: steps.filter((s) => s.executable).map((s) => s.label),
    });
    const withoutDigest: Omit<DogfoodPlan, 'planDigest'> = {
        schema: DOGFOOD_PLAN_SCHEMA,
        runId: inputs.runId,
        testee,
        classification: classifyTestee(testee),
        testeeAgent: inputs.testeeAgent && inputs.testeeAgent.length > 0 ? inputs.testeeAgent : null,
        maxRetry,
        maxRetryExplicit: inputs.maxRetry !== null && inputs.maxRetry !== undefined && inputs.maxRetry !== '',
        chainFollow: inputs.chainFollow === true,
        full: inputs.full === true,
        taskSink: inputs.taskSink === true,
        saveNoop: true,
        steps,
        reservedPaths: { live: liveDogfoodPath(inputs.runId), report: reportPath },
        admission: evaluateDogfoodGate(testee, {
            maxRetryPresent: inputs.maxRetry !== null && inputs.maxRetry !== undefined && inputs.maxRetry !== '',
        }),
        advisory: { implementHeavy: advisory.implementHeavy, message: advisory.message },
        createdAt: inputs.now ?? new Date().toISOString(),
    };
    const plan: DogfoodPlan = { ...withoutDigest, planDigest: digestPlan(withoutDigest) };
    const state = initialState(plan);
    await writeJson(planPath(cwd, inputs.runId), plan);
    await writeJson(planStatePath(cwd, inputs.runId), state);
    return { route: 'execute', reason: null, plan, state };
}

/** Capture a content-aware workspace snapshot: HEAD + porcelain entries + per-path content hash. */
export async function captureWorkspaceSnapshot(cwd: string, executor: ProcessExecutor): Promise<WorkspaceSnapshot> {
    const headRes = await executor.run({
        command: 'git',
        args: ['rev-parse', 'HEAD'],
        cwd,
        forceBuffered: true,
        rejectOnError: false,
    });
    if (headRes.exitCode !== 0) throw new Error('dogfood workspace HEAD unavailable');
    const head = headRes.stdout.trim();
    const statusRes = await executor.run({
        command: 'git',
        args: ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
        cwd,
        forceBuffered: true,
        rejectOnError: false,
    });
    if (statusRes.exitCode !== 0) throw new Error('dogfood workspace status unavailable');
    const raw = statusRes.stdout;
    const tokens = raw.split('\0').filter((t) => t.length > 0);
    const entries: WorkspaceEntry[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i] ?? '';
        const status = token.slice(0, 2);
        const path = token.slice(3);
        if (path.length === 0) continue;
        if (status.startsWith('R') || status.startsWith('C')) i++; // skip the rename source token
        let contentHash: string | null = null;
        try {
            contentHash = sha256Hex(nodeFs.readFile(join(cwd, path)) as string);
        } catch {
            contentHash = null; // deleted or unreadable
        }
        entries.push({ status, path, contentHash });
    }
    entries.sort((a, b) => a.path.localeCompare(b.path));
    const porcelainHash = sha256Hex(entries.map((e) => `${e.status} ${e.path}`).join('\n'));
    const digest = sha256Hex(canonicalJson({ head, entries }));
    return { schema: 'dogfood-workspace/v1', head, entries, porcelainHash, digest };
}

/** Path-level diff between two workspace snapshots (content-aware). */
export function diffSnapshots(
    before: WorkspaceSnapshot,
    after: WorkspaceSnapshot,
): Array<{ path: string; status: string; beforeHash: string | null; afterHash: string | null }> {
    const mapBefore = new Map(before.entries.map((e) => [e.path, e]));
    const mapAfter = new Map(after.entries.map((e) => [e.path, e]));
    const paths = [...new Set([...mapBefore.keys(), ...mapAfter.keys()])].sort();
    const changed: Array<{ path: string; status: string; beforeHash: string | null; afterHash: string | null }> = [];
    for (const path of paths) {
        const b = mapBefore.get(path);
        const a = mapAfter.get(path);
        if (b !== undefined && a !== undefined) {
            if (b.contentHash !== a.contentHash || b.status !== a.status) {
                changed.push({ path, status: 'changed', beforeHash: b.contentHash, afterHash: a.contentHash });
            }
            continue;
        }
        if (b === undefined && a !== undefined) {
            changed.push({ path, status: 'added', beforeHash: null, afterHash: a.contentHash });
        } else if (b !== undefined && a === undefined) {
            changed.push({ path, status: 'removed', beforeHash: b.contentHash, afterHash: null });
        }
    }
    if (before.head !== after.head)
        changed.push({ path: 'HEAD', status: 'head-changed', beforeHash: before.head, afterHash: after.head });
    return changed;
}

async function loadPlanState(
    cwd: string,
    runId: string,
): Promise<{ plan: DogfoodPlan; state: DogfoodRunState } | null> {
    if (!/^[A-Za-z0-9._-]+$/.test(runId)) return null;
    const plan = await readJson<DogfoodPlan>(planPath(cwd, runId));
    const state = await readJson<DogfoodRunState>(planStatePath(cwd, runId));
    if (plan === null || state === null) return null;
    if (plan.schema !== DOGFOOD_PLAN_SCHEMA || state.schema !== DOGFOOD_STATE_SCHEMA) return null;
    if (plan.runId !== runId || state.runId !== runId || state.planDigest !== plan.planDigest) return null;
    const { planDigest, ...frozen } = plan;
    if (digestPlan(frozen) !== planDigest) return null;
    return { plan, state };
}

async function saveState(cwd: string, state: DogfoodRunState, now: string): Promise<void> {
    state.updatedAt = now;
    await writeJson(planStatePath(cwd, state.runId), state);
}

/** Marker naming the currently open attempt. */
export interface CurrentMarker {
    runId: string;
    stepId: string;
    kind: 'execute' | 'repair';
    attemptId: string;
    attempt: number;
    startedAt: string;
    before: WorkspaceSnapshot;
}

function currentMarkerPath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-current.json`);
}

/** Exclusive directory creation is a portable local claim; the text FileSystem has no exclusive-create operation. */
async function claimFile(cwd: string, path: string, value: unknown): Promise<boolean> {
    await nodeFs.ensureDir(dirname(path));
    const claim = await new NodeProcessExecutor().run({
        command: 'mkdir',
        args: [`${path}.lock`],
        cwd,
        forceBuffered: true,
        rejectOnError: false,
    });
    if (claim.exitCode !== 0) return false;
    await writeJson(path, value);
    return true;
}

/**
 * Select the next executable step and open its next bounded attempt. A settled step is skipped;
 * the attempt cap is 1 (initial) + maxRetry (driver repairs). Returns `done: true` when no
 * executable step remains.
 */
export async function startExecuteAttempt(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{
    ok: boolean;
    done: boolean;
    reason: string | null;
    marker: CurrentMarker | null;
    state: DogfoodRunState | null;
}> {
    const executor = api.executor ?? new NodeProcessExecutor();
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { ok: false, done: false, reason: 'frozen plan not found', marker: null, state: null };
    const { plan, state } = loaded;
    if (state.current !== null)
        return {
            ok: false,
            done: false,
            reason: 'attempt already open; settle or record unknown before continuing',
            marker: null,
            state,
        };
    const step = plan.steps.find((s) => s.executable && state.steps[s.id]?.status !== 'settled');
    if (step === undefined) return { ok: true, done: true, reason: null, marker: null, state };
    const stepState = state.steps[step.id];
    if (stepState === undefined)
        return { ok: false, done: false, reason: `unknown step ${step.id}`, marker: null, state };
    if (stepState.status === 'pending' && stepState.attempts === 0) stepState.status = 'running';
    const attempt = stepState.attempts + 1;
    if (attempt > plan.maxRetry + 1) {
        return { ok: false, done: false, reason: `attempt cap reached for ${step.id}`, marker: null, state };
    }
    stepState.attempts = attempt;
    stepState.status = 'running';
    const attemptId = `${step.id}-a${attempt}`;
    const before = await captureWorkspaceSnapshot(api.cwd, executor);
    const marker: CurrentMarker = {
        runId,
        stepId: step.id,
        kind: 'execute',
        attemptId,
        attempt,
        startedAt: now,
        before,
    };
    if (!(await claimFile(api.cwd, runFile(api.cwd, `${marker.runId}-dogfood-${marker.attemptId}.claim`), marker)))
        return { ok: false, done: false, reason: 'attempt already claimed or unavailable', marker: null, state };
    state.current = { stepId: step.id, kind: 'execute', attemptId, attempt };
    await saveState(api.cwd, state, now);
    await writeJson(currentMarkerPath(api.cwd, runId), marker);
    return { ok: true, done: false, reason: null, marker, state };
}

/** Open the next bounded driver-repair attempt for the step that just failed. */
export async function startRepairAttempt(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{ ok: boolean; reason: string | null; marker: CurrentMarker | null; state: DogfoodRunState | null }> {
    const executor = api.executor ?? new NodeProcessExecutor();
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { ok: false, reason: 'frozen plan not found', marker: null, state: null };
    const { plan, state } = loaded;
    if (state.current !== null) return { ok: false, reason: 'attempt already open', marker: null, state };
    const currentStepId = plan.steps.find((s) => s.executable)?.id;
    if (currentStepId === undefined) return { ok: false, reason: 'no step to repair', marker: null, state };
    const stepState = state.steps[currentStepId];
    if (stepState === undefined) return { ok: false, reason: `unknown step ${currentStepId}`, marker: null, state };
    if (stepState.repairs >= plan.maxRetry) {
        return { ok: false, reason: `repair cap reached for ${currentStepId}`, marker: null, state };
    }
    stepState.repairs += 1;
    const attemptId = `${currentStepId}-repair-${stepState.repairs}`;
    const before = await captureWorkspaceSnapshot(api.cwd, executor);
    const marker: CurrentMarker = {
        runId,
        stepId: currentStepId,
        kind: 'repair',
        attemptId,
        attempt: stepState.repairs,
        startedAt: now,
        before,
    };
    if (!(await claimFile(api.cwd, runFile(api.cwd, `${marker.runId}-dogfood-${marker.attemptId}.claim`), marker)))
        return { ok: false, reason: 'repair already claimed or unavailable', marker: null, state };
    state.current = { stepId: currentStepId, kind: 'repair', attemptId, attempt: stepState.repairs };
    await saveState(api.cwd, state, now);
    await writeJson(currentMarkerPath(api.cwd, runId), marker);
    return { ok: true, reason: null, marker, state };
}

/** Inputs to record a settled attempt. */
export interface RecordAttemptInputs {
    runId: string;
    outcome: 'done' | 'failed' | 'unknown' | 'skipped';
    reason?: string | null;
    logPath?: string | null;
    now?: string;
}

/**
 * Record the settled outcome of the current host work item: capture the after snapshot, bind the
 * delta to the attempt (testee or driver repair), compute no-progress and write the attempt file.
 */
export async function recordAttempt(
    api: DogfoodWorkflowApi,
    inputs: RecordAttemptInputs,
): Promise<{ ok: boolean; reason: string | null; attempt: DogfoodAttempt | null }> {
    const executor = api.executor ?? new NodeProcessExecutor();
    const now = inputs.now ?? new Date().toISOString();
    const loaded = await loadPlanState(api.cwd, inputs.runId);
    if (loaded === null) return { ok: false, reason: 'frozen plan not found', attempt: null };
    const { plan, state } = loaded;
    const marker = await readJson<CurrentMarker>(currentMarkerPath(api.cwd, inputs.runId));
    if (
        marker === null ||
        state.current === null ||
        marker.runId !== inputs.runId ||
        marker.attemptId !== state.current.attemptId ||
        marker.stepId !== state.current.stepId ||
        marker.kind !== state.current.kind
    )
        return { ok: false, reason: 'no active attempt marker', attempt: null };
    const path = attemptPath(api.cwd, inputs.runId, marker.attemptId);
    const existing = await readJson<DogfoodAttempt>(path);
    if (existing !== null)
        return {
            ok: existing.outcome === inputs.outcome,
            reason: existing.outcome === inputs.outcome ? null : 'attempt already settled with a different outcome',
            attempt: existing,
        };
    const after = await captureWorkspaceSnapshot(api.cwd, executor);
    const delta = diffSnapshots(marker.before, after);
    const priorDigest = state.lastSnapshotDigest;
    const noProgress =
        inputs.outcome === 'failed' &&
        delta.length === 0 &&
        priorDigest !== null &&
        priorDigest === marker.before.digest;
    const attempt: DogfoodAttempt = {
        schema: DOGFOOD_ATTEMPT_SCHEMA,
        runId: inputs.runId,
        stepId: marker.stepId,
        kind: marker.kind,
        attemptId: marker.attemptId,
        attempt: marker.attempt,
        outcome: inputs.outcome,
        attribution: marker.kind === 'repair' ? 'driver-repair' : 'testee',
        invocation: marker.kind === 'execute' ? plan.testee : null,
        startedAt: marker.startedAt,
        finishedAt: now,
        reason: inputs.reason ?? null,
        logPath: inputs.logPath ?? null,
        usage: null,
        noProgress,
        delta,
    };
    if (!(await claimFile(api.cwd, runFile(api.cwd, `${inputs.runId}-dogfood-${marker.attemptId}.settled`), attempt))) {
        return { ok: false, reason: 'attempt receipt already exists or cannot be written', attempt: null };
    }
    await writeJson(path, attempt);
    state.lastSnapshotDigest = after.digest;
    await writeJson(runFile(api.cwd, `${inputs.runId}-dogfood-last-snapshot.json`), after);
    await saveState(api.cwd, state, now);
    return { ok: true, reason: null, attempt };
}

/** The latest attempt for the current marker (or null when none was recorded). */
export async function readCurrentAttempt(api: DogfoodWorkflowApi, runId: string): Promise<DogfoodAttempt | null> {
    const marker = await readJson<CurrentMarker>(currentMarkerPath(api.cwd, runId));
    if (marker === null) return null;
    return readJson<DogfoodAttempt>(attemptPath(api.cwd, runId, marker.attemptId));
}

function settleStep(
    state: DogfoodRunState,
    stepId: string,
    outcome: DogfoodStepState['outcome'],
    reason: string | null,
    now: string,
): void {
    const step = state.steps[stepId];
    if (step === undefined) return;
    step.status = 'settled';
    step.outcome = outcome;
    step.reason = reason;
    step.settledAt = now;
}

/**
 * Diagnose the just-recorded attempt: settle the step (PASS/FIXED/UNRESOLVED) or route a bounded
 * repair. An `unknown` outcome is never retried (potential mutation — 1639 R2).
 */
export async function decideAttemptRoute(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{ route: 'monitor' | 'repair'; stepOutcome: DogfoodStepState['outcome'] | null; reason: string | null }> {
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { route: 'monitor', stepOutcome: null, reason: 'frozen plan not found' };
    const { plan, state } = loaded;
    const marker = await readJson<CurrentMarker>(currentMarkerPath(api.cwd, runId));
    const attempt =
        marker === null ? null : await readJson<DogfoodAttempt>(attemptPath(api.cwd, runId, marker.attemptId));
    if (marker === null || attempt === null)
        return { route: 'monitor', stepOutcome: null, reason: 'no attempt recorded' };
    const step = state.steps[marker.stepId];
    if (step === undefined) return { route: 'monitor', stepOutcome: null, reason: `unknown step ${marker.stepId}` };
    let route: 'monitor' | 'repair' = 'monitor';
    let stepOutcome: DogfoodStepState['outcome'] = null;
    let reason: string | null = null;
    if (attempt.outcome === 'done') {
        stepOutcome = step.repairs > 0 || attempt.attempt > 1 ? 'FIXED' : 'PASS';
        reason = attempt.reason;
        settleStep(state, marker.stepId, stepOutcome, reason, now);
    } else if (attempt.outcome === 'skipped') {
        stepOutcome = 'UNRESOLVED';
        reason = attempt.reason ?? 'testee was skipped';
        settleStep(state, marker.stepId, stepOutcome, reason, now);
    } else if (attempt.outcome === 'unknown') {
        stepOutcome = 'UNRESOLVED';
        reason = attempt.reason ?? 'outcome unknown — not retried (potential testee mutation)';
        settleStep(state, marker.stepId, stepOutcome, reason, now);
        await writeJson(runFile(api.cwd, `${runId}-dogfood-unknown.json`), {
            stepId: marker.stepId,
            attemptId: marker.attemptId,
            at: now,
        });
    } else {
        // failed
        const budgetLeft = step.repairs < plan.maxRetry;
        if (budgetLeft && !attempt.noProgress) {
            route = 'repair';
            stepOutcome = null;
            reason = attempt.reason ?? `attempt ${attempt.attempt} failed`;
        } else {
            stepOutcome = 'UNRESOLVED';
            reason = attempt.noProgress ? 'no progress — attempt left the workspace unchanged' : attempt.reason;
            settleStep(state, marker.stepId, stepOutcome, reason, now);
        }
    }
    state.current = null;
    await saveState(api.cwd, state, now);
    await writeJson(currentMarkerPath(api.cwd, runId), {});
    return { route, stepOutcome, reason };
}

/**
 * Outcome of the bounded driver-repair attempt: a real repair (non-empty workspace delta) routes
 * back to the next execute attempt; an empty or failed repair settles the step UNRESOLVED.
 */
export async function decideRepairRoute(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{ route: 'select' | 'monitor'; stepOutcome: DogfoodStepState['outcome'] | null; reason: string | null }> {
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { route: 'monitor', stepOutcome: null, reason: 'frozen plan not found' };
    const { state } = loaded;
    const marker = await readJson<CurrentMarker>(currentMarkerPath(api.cwd, runId));
    const attempt =
        marker === null ? null : await readJson<DogfoodAttempt>(attemptPath(api.cwd, runId, marker.attemptId));
    if (marker === null || attempt === null)
        return { route: 'monitor', stepOutcome: null, reason: 'no repair attempt recorded' };
    let route: 'select' | 'monitor' = 'select';
    let stepOutcome: DogfoodStepState['outcome'] | null = null;
    let reason: string | null = attempt.reason;
    if (attempt.outcome !== 'done' || attempt.delta.length === 0) {
        route = 'monitor';
        stepOutcome = 'UNRESOLVED';
        reason = attempt.reason ?? 'driver repair left the workspace unchanged';
        settleStep(state, marker.stepId, stepOutcome, reason, now);
    }
    state.current = null;
    await saveState(api.cwd, state, now);
    await writeJson(currentMarkerPath(api.cwd, runId), {});
    return { route, stepOutcome, reason };
}

/** Track external drift observed between attempts (not credited to any attempt or repair). */
export async function monitorRun(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{ ok: boolean; driftAdded: number; reason: string | null }> {
    const executor = api.executor ?? new NodeProcessExecutor();
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { ok: false, driftAdded: 0, reason: 'frozen plan not found' };
    const { state } = loaded;
    const snapshot = await captureWorkspaceSnapshot(api.cwd, executor);
    const prior = state.lastSnapshotDigest;
    let driftAdded = 0;
    if (prior !== null && prior !== snapshot.digest) {
        // Compare the current snapshot against the digest recorded after the last attempt: any
        // workspace state we cannot rebuild from the prior snapshot is unknown external drift.
        const priorEntries = await readJson<WorkspaceSnapshot>(runFile(api.cwd, `${runId}-dogfood-last-snapshot.json`));
        if (priorEntries === null) {
            for (const entry of snapshot.entries) {
                state.driftRows.push({
                    at: now,
                    path: entry.path,
                    status: 'drift',
                    beforeHash: null,
                    afterHash: entry.contentHash,
                    note: 'workspace changed since the last attempt with no recorded snapshot',
                });
                driftAdded += 1;
            }
        } else {
            for (const change of diffSnapshots(priorEntries, snapshot)) {
                state.driftRows.push({
                    at: now,
                    path: change.path,
                    status: 'drift',
                    beforeHash: change.beforeHash,
                    afterHash: change.afterHash,
                    note: `external change between attempts (${change.status})`,
                });
                driftAdded += 1;
            }
        }
    }
    state.lastSnapshotDigest = snapshot.digest;
    await writeJson(runFile(api.cwd, `${runId}-dogfood-last-snapshot.json`), snapshot);
    await saveState(api.cwd, state, now);
    return { ok: true, driftAdded, reason: null };
}

/** Settle remaining non-executable observation steps (N/A) and report whether execution remains. */
export async function nextStepRoute(
    api: DogfoodWorkflowApi,
    runId: string,
    now = new Date().toISOString(),
): Promise<{ ok: boolean; route: 'select' | 'finalize'; reason: string | null }> {
    const loaded = await loadPlanState(api.cwd, runId);
    if (loaded === null) return { ok: false, route: 'finalize', reason: 'frozen plan not found' };
    const { plan, state } = loaded;
    for (const step of plan.steps) {
        const stepState = state.steps[step.id];
        if (stepState === undefined || stepState.status === 'settled') continue;
        if (!step.executable) {
            const reason =
                step.kind === 'observe-chained-legs'
                    ? 'no chained-leg evidence was captured by this observation step; execution belongs to the testee'
                    : 'observation step';
            settleStep(state, step.id, 'N/A', reason, now);
        }
    }
    await saveState(api.cwd, state, now);
    const remaining = plan.steps.some((s) => s.executable && state.steps[s.id]?.status !== 'settled');
    return { ok: true, route: remaining ? 'select' : 'finalize', reason: null };
}

function parseFrontmatterLine(markdown: string, key: string): string | null {
    const match = markdown.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
    if (match?.[1] === undefined) return null;
    return match[1].trim().replace(/^"|"$/g, '');
}

function outcomeLabel(
    state: DogfoodStepState | undefined,
    executable: boolean,
): { outcome: string; finding: string; fixed: boolean } {
    if (!executable) return { outcome: 'N/A', finding: stepFindingReason(state), fixed: false };
    if (state?.outcome === 'PASS') return { outcome: 'PASS', finding: stepFindingReason(state), fixed: false };
    if (state?.outcome === 'FIXED') return { outcome: 'FIXED', finding: stepFindingReason(state), fixed: true };
    if (state?.outcome === 'UNRESOLVED')
        return { outcome: 'UNRESOLVED', finding: stepFindingReason(state), fixed: false };
    return { outcome: 'UNRESOLVED', finding: state?.reason ?? 'step did not settle', fixed: false };
}

function stepFindingReason(state: DogfoodStepState | undefined): string {
    const reason = state?.reason ?? null;
    if (reason === null || reason.length === 0) return '—';
    return reason.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 120);
}

function ledgerRowsFor(plan: DogfoodPlan, state: DogfoodRunState): string[] {
    const rows: string[] = [];
    for (const step of plan.steps) {
        const stepState = state.steps[step.id];
        const { outcome, finding } = outcomeLabel(stepState, step.executable);
        const attempts = stepState?.attempts ?? 0;
        const repairs = stepState?.repairs ?? 0;
        const fixApplied =
            repairs > 0 ? `driver repair x${repairs} (see \`.spur/run/${plan.runId}-dogfood-attempts/\`)` : '—';
        rows.push(
            `| ${step.label} | ${attempts} | ${outcome} | ${fixApplied} | ${finding} | ~unknown | ~unknown | — | host work item; attempt receipts under \`.spur/run/${plan.runId}-dogfood-attempts/\` | ~unknown |`,
        );
    }
    for (const drift of state.driftRows) {
        rows.push(
            `| drift:external | — | drift | ${drift.path} | P2 — workspace drift detected during run; attribution to external writer | — | — | — | ${drift.note} | — |`,
        );
    }
    return rows;
}

/** Built @1.2 report candidate plus its certification. */
export interface ReportCandidate {
    markdown: string;
    cert: DogfoodReportCert;
    candidateDigest: string;
    livePath: string;
    reportPath: string;
}

/** Deterministic @1.2 report candidate + workflow certification from the frozen plan and ledger. */
export function buildReportCandidate(
    plan: DogfoodPlan,
    state: DogfoodRunState,
    finishedAt: string,
    snapshot?: WorkspaceSnapshot | null,
): ReportCandidate {
    const errors: string[] = [];
    const allStepsSettled = plan.steps.every((s) => state.steps[s.id]?.status === 'settled');
    if (!allStepsSettled) errors.push('plan-steps-unsettled');
    const ids = plan.steps.map((s) => s.id);
    const uniqueStepIds = new Set(ids).size === ids.length;
    if (!uniqueStepIds) errors.push('duplicate-step-id');
    const live = plan.reservedPaths.live;
    const report = plan.reservedPaths.report;
    const stepRows = ledgerRowsFor(plan, state);
    const executedRows = plan.steps.length;
    const naCount = plan.steps.filter((s) => !s.executable).length;
    let fixed = 0;
    let unresolved = 0;
    for (const step of plan.steps) {
        const stepState = state.steps[step.id];
        if (!step.executable) continue;
        const { outcome } = outcomeLabel(stepState, step.executable);
        if (outcome === 'FIXED') fixed += 1;
        if (outcome === 'UNRESOLVED') unresolved += 1;
    }
    const findingsCount = state.driftRows.length;
    const resultToken = unresolved > 0 || naCount > 0 ? 'PARTIAL' : fixed > 0 ? 'PASS' : 'PASS';
    const result: 'PASS' | 'PARTIAL' | 'FAIL' =
        unresolved >= plan.steps.filter((s) => s.executable).length ? 'FAIL' : resultToken;
    const mode = plan.maxRetry === 0 ? 'observe-only' : 'fix';
    const minutes = Math.max(0, Math.round((Date.parse(finishedAt) - Date.parse(plan.createdAt)) / 60000));
    const unresolvedLines =
        unresolved === 0
            ? ['  • (none)']
            : plan.steps
                  .filter((s) => s.executable && outcomeLabel(state.steps[s.id], true).outcome === 'UNRESOLVED')
                  .map((s) => `  • ${s.label} — ${stepFindingReason(state.steps[s.id])}`);
    const fixedLines =
        fixed === 0
            ? ['  • (none)']
            : plan.steps
                  .filter((s) => state.steps[s.id]?.outcome === 'FIXED')
                  .map((s) => `  • ${s.label} (driver repair)`);
    const findingLines =
        findingsCount === 0
            ? ['  • (none)']
            : state.driftRows.map(
                  (d) => `  • P2 — workspace drift detected during run; attribution to external writer (${d.path})`,
              );
    const issuesUnresolved = unresolved === 0 ? ['- (none)'] : resolvedUnresolvedLines(plan, state);
    const findingsSection =
        findingsCount === 0
            ? '##### (none)'
            : state.driftRows
                  .map(
                      (d) =>
                          `- P2 — workspace drift detected during run; attribution to external writer — \`${d.path}\` (${d.note})`,
                  )
                  .join('\n');
    const maxRetryLine = plan.maxRetryExplicit ? String(plan.maxRetry) : `${plan.maxRetry} (default)`;
    const markdown = [
        '---',
        `run_id: ${plan.runId}`,
        'status: complete',
        `testee: "${plan.testee.replace(/"/g, '\\"')}"`,
        `classification: ${plan.classification}`,
        `mode: ${mode}`,
        `max_retry: ${plan.maxRetry}`,
        `testee_agent: ${plan.testeeAgent === null ? 'omitted' : plan.testeeAgent}`,
        `started_at: "${plan.createdAt}"`,
        `finished_at: "${finishedAt}"`,
        `live_path: ${live}`,
        `report_path: ${report}`,
        `protocol: ${DOGFOOD_PROTOCOL}`,
        'workspace_fingerprint:',
        `  head: "${snapshot?.head ?? 'unknown'}"`,
        `  porcelain_hash: ${snapshot === null || snapshot === undefined ? 'unknown' : `sha256:${snapshot.porcelainHash}`}`,
        `  taken_at: "${finishedAt}"`,
        '---',
        '',
        `## Dogfood Report — \`${plan.testee}\``,
        '',
        '### 1. Testee',
        '',
        `- **Command:** \`${plan.testee}\``,
        `- **Classification:** \`${plan.classification}\``,
        `- **Exact invocation:** \`${plan.testee}\``,
        `- **Repro:** \`${plan.testee}\``,
        `- **Testee agent:** ${plan.testeeAgent === null ? 'omitted (forwarded nothing)' : `\`${plan.testeeAgent}\` (testee-scoped only)`}`,
        `- **Mode:** ${mode === 'observe-only' ? 'observe-only (--max-retry 0)' : `fix (--max-retry ${maxRetryLine})`}`,
        `- **Run id:** \`${plan.runId}\` · **Live:** \`${live}\` · **Report:** \`${report}\``,
        `- **Source evidence:** run-scoped host work items; plan digest \`${plan.planDigest}\``,
        `- **Workflow:** \`dogfood-pipeline\` · frozen plan digest \`${plan.planDigest}\``,
        `- **Execution mode:** host work item; driver and testee separated (one frozen invocation per authorized attempt)`,
        '- **Measurement scope:** driver ledger (no provider meter — unknown rows excluded); external meter: none (`Meter: n/a`)',
        `- **Sample coverage:** ${executedRows}/${plan.steps.length} plan rows; attempt receipts under \`.spur/run/${plan.runId}-dogfood-attempts/\``,
        '',
        '### 2. Execution Summary',
        '',
        `- **Result:** ${result} \`(${fixed} fixed, ${unresolved} unresolved, ${findingsCount} findings)\``,
        `- **Wall-clock:** ~${minutes} min \`[~estimate]\``,
        `- **Steps:** ${plan.steps.length} derived, ${executedRows} executed, ${naCount} N/A`,
        `- **Fix attempts:** ${fixed} (one brief label per fix)`,
        '',
        '#### Cost',
        '',
        '- **Ledger estimate:** ~n/a total | ~n/a cached (~n/a% hit rate) `[~estimate]`',
        '- **Method:** provider usage not observable from this workflow ledger (no meter); confidence: LOW',
        '- **Meter:** n/a',
        '',
        '### 3. Monitor Ledger',
        '',
        '| Step | Attempts | Outcome | Fix Applied | Finding | Fresh Tokens | Cached Tokens | Cache % | Basis | Wall-clock |',
        '|------|----------|---------|-------------|---------|--------------|---------------|---------|-------|------------|',
        ...stepRows,
        '',
        '### 4. What We Did',
        '',
        `1. **Plan** — froze testee \`${plan.testee}\` with ${plan.steps.length} plan step(s) and reserved \`${report}\`.`,
        ...plan.steps.map((s) => {
            const stepState = state.steps[s.id];
            return `2. **${s.label}** — ${stepState?.status ?? 'pending'}${stepState?.reason ? `: ${stepState.reason.replace(/\n/g, ' ')}` : ''}.`;
        }),
        '',
        '### 5. Issues',
        '',
        '#### Fixed',
        '',
        ...(fixed === 0
            ? ['(none)']
            : plan.steps
                  .filter((s) => state.steps[s.id]?.outcome === 'FIXED')
                  .map((s) => `- ${s.label} — fixed within the bounded repair budget`)),
        '',
        '#### Unresolved',
        '',
        ...issuesUnresolved,
        '',
        '### 6. Findings',
        '',
        findingsSection,
        '',
        '── Dogfood Summary ──',
        `Result: ${result}   (${fixed} fixed, ${unresolved} unresolved, ${findingsCount} findings)`,
        'Tokens: ~n/a total  |  ~n/a cached (~n/a% hit rate)  [~estimate]',
        '',
        'Fixed issues:',
        ...fixedLines,
        '',
        'Unresolved issues:',
        ...unresolvedLines,
        '',
        'Findings (P1+P2):',
        ...findingLines,
        '',
        `[Live: ${live}]`,
        `[Report: ${report}]`,
        '',
    ].join('\n');

    const shape = validateReport(markdown);
    const validShape = shape.ok;
    if (!validShape) errors.push(...shape.errors.map((e) => `shape:${e}`));
    const runIdIdentity = parseFrontmatterLine(markdown, 'run_id') === plan.runId;
    if (!runIdIdentity) errors.push('run-id-identity');
    const fmLive = parseFrontmatterLine(markdown, 'live_path');
    const fmReport = parseFrontmatterLine(markdown, 'report_path');
    const reservedPathsMatch =
        fmLive === live &&
        fmReport === report &&
        markdown.includes(`[Live: ${live}]`) &&
        markdown.includes(`[Report: ${report}]`);
    if (!reservedPathsMatch) errors.push('reserved-paths-mismatch');
    const costHonest = markdown.includes('~n/a total') && markdown.includes('**Meter:** n/a');
    if (!costHonest) errors.push('cost-not-honest');
    const candidateDigest = `sha256:${sha256Hex(markdown)}`;
    const cert: DogfoodReportCert = {
        schema: DOGFOOD_REPORT_CERT_SCHEMA,
        runId: plan.runId,
        planDigest: plan.planDigest,
        status: errors.length === 0 ? 'complete' : 'invalid',
        candidateDigest,
        validShape,
        validErrors: shape.errors,
        allStepsSettled,
        uniqueStepIds,
        reservedPathsMatch,
        runIdIdentity,
        costHonest,
        ok: errors.length === 0,
        errors,
    };
    return { markdown, cert, candidateDigest, livePath: live, reportPath: report };
}

function resolvedUnresolvedLines(plan: DogfoodPlan, state: DogfoodRunState): string[] {
    const lines: string[] = [];
    for (const step of plan.steps) {
        if (!step.executable) continue;
        const stepState = state.steps[step.id];
        if (stepState?.outcome === 'UNRESOLVED') {
            lines.push(`- ${step.label} — ${stepFindingReason(stepState)}`);
        }
    }
    return lines.length === 0 ? ['- (none)'] : lines;
}

/** Bind the settled cursor to actual, identity-matched attempt receipts before finalization. */
async function attemptLedgerDigest(cwd: string, plan: DogfoodPlan, state: DogfoodRunState): Promise<string | null> {
    if (state.current !== null) return null;
    const receipts: DogfoodAttempt[] = [];
    for (const step of plan.steps) {
        if (!step.executable) continue;
        const settled = state.steps[step.id];
        if (
            settled?.status !== 'settled' ||
            settled.attempts < 1 ||
            settled.attempts > plan.maxRetry + 1 ||
            settled.repairs > plan.maxRetry
        )
            return null;
        let lastExecute: DogfoodAttempt | null = null;
        for (const kind of ['execute', 'repair'] as const) {
            const count = kind === 'execute' ? settled.attempts : settled.repairs;
            for (let n = 1; n <= count; n++) {
                const id = `${step.id}-${kind === 'execute' ? 'a' : 'repair-'}${n}`;
                const receipt = await readJson<DogfoodAttempt>(attemptPath(cwd, plan.runId, id));
                if (
                    receipt === null ||
                    receipt.schema !== DOGFOOD_ATTEMPT_SCHEMA ||
                    receipt.runId !== plan.runId ||
                    receipt.stepId !== step.id ||
                    receipt.attemptId !== id ||
                    receipt.kind !== kind ||
                    receipt.attempt !== n ||
                    receipt.invocation !== (kind === 'execute' ? plan.testee : null)
                )
                    return null;
                receipts.push(receipt);
                if (kind === 'execute') lastExecute = receipt;
            }
        }
        if ((settled.outcome === 'PASS' || settled.outcome === 'FIXED') !== (lastExecute?.outcome === 'done'))
            return null;
        if (settled.outcome === 'PASS' && settled.repairs !== 0) return null;
        if (settled.outcome === 'FIXED' && settled.repairs === 0) return null;
    }
    return `sha256:${sha256Hex(canonicalJson(receipts))}`;
}

/**
 * Build the report candidate from the ledger, write the canonical live ledger + candidate staging
 * file (untracked, safe inside a proof window) and return the workflow certification.
 */
export async function finalizeDogfoodReport(
    cwd: string,
    runId: string,
    now = new Date().toISOString(),
): Promise<DogfoodReportResult> {
    const loaded = await loadPlanState(cwd, runId);
    if (loaded === null) {
        return {
            ok: false,
            reason: 'frozen plan not found',
            errors: ['frozen-plan-missing'],
            candidatePath: null,
            livePath: liveDogfoodPath(runId),
            reportPath: '',
            candidateDigest: null,
            cert: null,
        };
    }
    const { plan, state } = loaded;
    const finishedAt = state.finishedAt ?? now;
    const snapshot = await readJson<WorkspaceSnapshot>(runFile(cwd, `${runId}-dogfood-last-snapshot.json`));
    const built = buildReportCandidate(plan, state, finishedAt, snapshot);
    const ledgerDigest = await attemptLedgerDigest(cwd, plan, state);
    if (ledgerDigest === null) {
        built.cert.errors.push('attempt-ledger-invalid');
        built.cert.ok = false;
        built.cert.status = 'invalid';
    } else built.cert.ledgerDigest = ledgerDigest;
    if (built.cert.ok && state.finishedAt === null) {
        state.finishedAt = finishedAt;
        await saveState(cwd, state, finishedAt);
    }
    const candidatePath = runFile(cwd, `${runId}-dogfood-report-candidate.md`);
    await writeFileAtomic(candidatePath, built.markdown);
    if (built.cert.ok) await writeFileAtomic(join(cwd, plan.reservedPaths.live), built.markdown);
    await writeJson(runFile(cwd, `${runId}-dogfood-report-cert.json`), built.cert);
    return {
        ok: built.cert.ok,
        reason: built.cert.ok ? null : 'report-certification-failed',
        errors: built.cert.errors,
        candidatePath: `.spur/run/${runId}-dogfood-report-candidate.md`,
        livePath: plan.reservedPaths.live,
        reportPath: plan.reservedPaths.report,
        candidateDigest: built.candidateDigest,
        cert: built.cert,
    };
}

/** Inputs to the guarded publish action. */
export interface PublishInputs {
    runId: string;
    proofWindow?: string | null;
    taskSink?: boolean;
    spurBin?: string;
    now?: string;
}

function publicationReceiptPath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-publication-receipt.json`);
}

function publicationIntentPath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-publication-intent.json`);
}

function taskSinkReceiptPath(cwd: string, runId: string): string {
    return runFile(cwd, `${runId}-dogfood-task-sink.json`);
}

/**
 * Publish the finalized report: per-file atomic replacement of the live ledger and the tracked
 * report path, then an authoritative dual-readback receipt. While a proof window is open the
 * tracked mirror stays frozen (live + intent only) and the run returns `mirror-sync-pending`.
 */
export async function publishDogfoodReport(
    api: DogfoodWorkflowApi,
    inputs: PublishInputs,
): Promise<DogfoodPublishResult> {
    const now = inputs.now ?? new Date().toISOString();
    const { cwd, runId } = { cwd: api.cwd, runId: inputs.runId };
    const window = (inputs.proofWindow ?? 'closed').trim();
    if (window !== 'closed' && window !== 'open') {
        return {
            ok: false,
            status: 'unknown-proof-window',
            reason: `unrecognized proofWindow '${window}'`,
            candidateDigest: null,
            receiptPath: null,
            taskId: null,
        };
    }
    const loaded = await loadPlanState(cwd, runId);
    if (loaded === null) {
        return {
            ok: false,
            status: 'candidate-invalid',
            reason: 'frozen plan not found',
            candidateDigest: null,
            receiptPath: null,
            taskId: null,
        };
    }
    const { plan, state } = loaded;
    const prior = await readJson<WorkspaceSnapshot>(runFile(cwd, `${runId}-dogfood-last-snapshot.json`));
    const built = buildReportCandidate(plan, state, state.finishedAt ?? now, prior);
    if (!built.cert.ok) {
        return {
            ok: false,
            status: 'candidate-invalid',
            reason: built.cert.errors.join('; '),
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    // 1639 R3: the published bytes must equal the candidate certified at finalize.
    const finalized = await readJson<DogfoodReportCert>(runFile(cwd, `${runId}-dogfood-report-cert.json`));
    const ledgerDigest = await attemptLedgerDigest(cwd, plan, state);
    const candidate = runFile(cwd, `${runId}-dogfood-report-candidate.md`);
    let stagedDigest: string | null = null;
    try {
        stagedDigest = `sha256:${sha256Hex(nodeFs.readFile(candidate) as string)}`;
    } catch {
        // Missing candidate cannot be published.
    }
    if (
        finalized === null ||
        !finalized.ok ||
        ledgerDigest === null ||
        finalized.ledgerDigest !== ledgerDigest ||
        finalized.runId !== runId ||
        finalized.planDigest !== plan.planDigest ||
        finalized.candidateDigest !== built.candidateDigest ||
        stagedDigest !== built.candidateDigest
    ) {
        return {
            ok: false,
            status: 'candidate-invalid',
            reason: 'missing or changed finalized candidate proof',
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    const intentPath = publicationIntentPath(cwd, runId);
    const intent = await readJson<{ candidateDigest?: string; report?: string }>(intentPath);
    if (
        intent !== null &&
        typeof intent.candidateDigest === 'string' &&
        intent.candidateDigest !== built.candidateDigest
    ) {
        return {
            ok: false,
            status: 'intent-digest-mismatch',
            reason: 'publication intent digest differs from the current candidate',
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    if (intent !== null && typeof intent.report === 'string' && intent.report !== plan.reservedPaths.report) {
        return {
            ok: false,
            status: 'intent-digest-mismatch',
            reason: 'publication intent report path differs from the reserved path',
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    const publishedSnapshot = await readJson<WorkspaceSnapshot>(
        runFile(cwd, `${runId}-dogfood-published-snapshot.json`),
    );
    const current = await captureWorkspaceSnapshot(cwd, api.executor ?? new NodeProcessExecutor());
    if (
        prior === null ||
        prior.digest !== state.lastSnapshotDigest ||
        diffSnapshots(publishedSnapshot ?? prior, current).some(
            (change) => intent === null || change.path !== plan.reservedPaths.report,
        )
    ) {
        return {
            ok: false,
            status: 'candidate-invalid',
            reason: 'workspace changed since the last observed snapshot',
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    if (window === 'open') {
        // Proof window open: freeze the tracked mirror; write live + pending intent only.
        await writeFileAtomic(join(cwd, plan.reservedPaths.live), built.markdown);
        await writeJson(publicationIntentPath(cwd, runId), {
            schema: DOGFOOD_PUBLICATION_SCHEMA,
            runId,
            candidateDigest: built.candidateDigest,
            live: plan.reservedPaths.live,
            report: plan.reservedPaths.report,
            status: 'mirror-sync-pending',
            createdAt: now,
        });
        return {
            ok: false,
            status: 'mirror-sync-pending',
            reason: 'proof window open — tracked mirror frozen',
            candidateDigest: built.candidateDigest,
            receiptPath: null,
            taskId: null,
        };
    }
    await writeJson(intentPath, {
        schema: DOGFOOD_PUBLICATION_SCHEMA,
        runId,
        candidateDigest: built.candidateDigest,
        live: plan.reservedPaths.live,
        report: plan.reservedPaths.report,
        status: 'publishing',
        createdAt: now,
    });
    // Per-file atomic replacement (two independent renames — never one two-path operation).
    await writeFileAtomic(join(cwd, plan.reservedPaths.live), built.markdown);
    await writeFileAtomic(join(cwd, plan.reservedPaths.report), built.markdown);
    const readback = async (path: string): Promise<string | null> => {
        try {
            return sha256Hex(nodeFs.readFile(path) as string);
        } catch {
            return null;
        }
    };
    let liveDigest = await readback(join(cwd, plan.reservedPaths.live));
    let reportDigest = await readback(join(cwd, plan.reservedPaths.report));
    if (liveDigest !== sha256Hex(built.markdown) || reportDigest !== sha256Hex(built.markdown)) {
        // Recover the mirror from the canonical candidate (validated temp + atomic rename again).
        await writeFileAtomic(join(cwd, plan.reservedPaths.report), built.markdown);
        await writeFileAtomic(join(cwd, plan.reservedPaths.live), built.markdown);
        liveDigest = await readback(join(cwd, plan.reservedPaths.live));
        reportDigest = await readback(join(cwd, plan.reservedPaths.report));
    }
    const expected = sha256Hex(built.markdown);
    if (liveDigest !== expected || reportDigest !== expected) {
        const failed = {
            schema: DOGFOOD_PUBLICATION_SCHEMA,
            runId,
            candidateDigest: built.candidateDigest,
            liveDigest,
            reportDigest,
            readback: 'mismatch',
            status: 'readback-failed',
            ok: false,
            at: now,
        };
        await writeJson(publicationReceiptPath(cwd, runId), failed);
        return {
            ok: false,
            status: 'readback-failed',
            reason: 'dual-readback mismatch — mirror not certified',
            candidateDigest: built.candidateDigest,
            receiptPath: receiptPathRel(cwd, runId),
            taskId: null,
        };
    }
    const receipt = {
        schema: DOGFOOD_PUBLICATION_SCHEMA,
        runId,
        candidateDigest: built.candidateDigest,
        liveDigest: `sha256:${liveDigest}`,
        reportDigest: `sha256:${reportDigest}`,
        live: plan.reservedPaths.live,
        report: plan.reservedPaths.report,
        readback: 'identical',
        status: 'complete',
        ok: true,
        at: now,
    };
    const sink = await recordTaskSinkOnce(api, plan, state, inputs, now);
    if (sink.status === 'ambiguous') {
        await writeJson(publicationReceiptPath(cwd, runId), { ...receipt, status: 'task-sink-ambiguous', ok: false });
        return {
            ok: false,
            status: 'task-sink-ambiguous',
            reason: sink.reason,
            candidateDigest: built.candidateDigest,
            receiptPath: receiptPathRel(cwd, runId),
            taskId: null,
        };
    }
    await writeJson(
        runFile(cwd, `${runId}-dogfood-published-snapshot.json`),
        await captureWorkspaceSnapshot(cwd, api.executor ?? new NodeProcessExecutor()),
    );
    await writeJson(publicationReceiptPath(cwd, runId), receipt);
    return {
        ok: true,
        status: 'complete',
        reason: null,
        candidateDigest: built.candidateDigest,
        receiptPath: receiptPathRel(cwd, runId),
        taskId: sink.taskId,
    };
}

function receiptPathRel(cwd: string, runId: string): string {
    const path = publicationReceiptPath(cwd, runId);
    return path.startsWith(`${cwd}/`)
        ? path.slice(cwd.length + 1)
        : `.spur/run/${runId}-dogfood-publication-receipt.json`;
}

/**
 * Optional `--task` sink: exactly once per run. An existing receipt is reused (never a second
 * create); an ambiguous create result is recorded and never retried.
 */
async function recordTaskSinkOnce(
    api: DogfoodWorkflowApi,
    plan: DogfoodPlan,
    state: DogfoodRunState,
    inputs: PublishInputs,
    now: string,
): Promise<{ status: 'skipped' | 'reused' | 'created' | 'ambiguous'; taskId: string | null; reason: string | null }> {
    if (inputs.taskSink !== true || plan.taskSink !== true) return { status: 'skipped', taskId: null, reason: null };
    const receiptPath = taskSinkReceiptPath(api.cwd, plan.runId);
    const existing = await readJson<{ status?: string; wbs?: string; reason?: string }>(receiptPath);
    if (existing !== null) {
        if (existing.status === 'created' && typeof existing.wbs === 'string') {
            return { status: 'reused', taskId: existing.wbs, reason: null };
        }
        return {
            status: 'ambiguous',
            taskId: null,
            reason: existing.reason ?? 'prior task-sink attempt recorded without a task id',
        };
    }
    // Persist the intent before dispatch: an interrupted create is uncertain and must never replay.
    if (
        !(await claimFile(api.cwd, receiptPath, {
            schema: 'dogfood-task-sink/v1',
            runId: plan.runId,
            status: 'pending',
            at: now,
        }))
    ) {
        return { status: 'ambiguous', taskId: null, reason: 'task-sink intent already exists or cannot be persisted' };
    }
    const executor = api.executor ?? new NodeProcessExecutor();
    const launch = splitLaunchCommand(inputs.spurBin ?? 'spur', 'dogfood task sink "spurBin"');
    if ('error' in launch) return { status: 'ambiguous', taskId: null, reason: launch.error };
    const title = `${plan.testee} dogfood findings`;
    const res = await executor.run({
        command: launch.command,
        args: [...launch.leadingArgs, 'task', 'create', title, '--template', 'review', '--skip-ready', '--json'],
        cwd: api.cwd,
        forceBuffered: true,
        rejectOnError: false,
    });
    let wbs: string | null = null;
    try {
        const parsed = JSON.parse(res.stdout.slice(res.stdout.indexOf('{'))) as { wbs?: string };
        if (typeof parsed.wbs === 'string' && /^\d{4}$/.test(parsed.wbs)) wbs = parsed.wbs;
    } catch {
        wbs = null;
    }
    if (res.exitCode !== 0 || wbs === null) {
        await writeJson(receiptPath, {
            schema: 'dogfood-task-sink/v1',
            runId: plan.runId,
            status: 'ambiguous',
            wbs: null,
            exitCode: res.exitCode,
            reason: 'task create result ambiguous — no retry to avoid a duplicate sink task',
            at: now,
        });
        return { status: 'ambiguous', taskId: null, reason: 'task create result ambiguous' };
    }
    const findings = [
        ...plan.steps
            .filter((step) => state.steps[step.id]?.outcome === 'UNRESOLVED')
            .map(
                (step) =>
                    `| P2 | ${plan.reservedPaths.report} | ${stepFindingReason(state.steps[step.id])} | Investigate the recorded testee failure |`,
            ),
        ...state.driftRows.map(
            (row) =>
                `| P2 | ${row.path.replace(/\|/g, '/')} | ${row.note.replace(/\|/g, '/')} | Review external workspace change |`,
        ),
    ];
    const background = `.spur/run/${plan.runId}-dogfood-task-background.md`;
    await writeFileAtomic(
        join(api.cwd, background),
        [
            '#### Review Findings',
            '',
            '| Severity | File | Finding | Recommendation |',
            '| --- | --- | --- | --- |',
            ...findings,
            '',
            `Dogfood report: ${plan.reservedPaths.report}`,
            '',
        ].join('\n'),
    );
    for (const args of [
        ['task', 'update', wbs, '--section', 'Background', '--from-file', background, '--json'],
        ['task', 'check', wbs, '--json'],
    ]) {
        const result = await executor.run({
            command: launch.command,
            args: [...launch.leadingArgs, ...args],
            cwd: api.cwd,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (result.exitCode !== 0) {
            await writeJson(receiptPath, {
                schema: 'dogfood-task-sink/v1',
                runId: plan.runId,
                status: 'ambiguous',
                wbs,
                reason: 'task created but findings update or check failed',
                at: now,
            });
            return { status: 'ambiguous', taskId: wbs, reason: 'task created but findings update or check failed' };
        }
    }
    await writeJson(receiptPath, {
        schema: 'dogfood-task-sink/v1',
        runId: plan.runId,
        status: 'created',
        wbs,
        at: now,
    });
    return { status: 'created', taskId: wbs, reason: null };
}
