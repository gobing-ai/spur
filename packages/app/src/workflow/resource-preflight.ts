import { createHash, randomUUID } from 'node:crypto';
import { createJobQueue, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import {
    createNodeFileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import { computeProofInputFingerprint, readProofInputContents } from './proof-input-fingerprint';

/** Supported host-pressure probes (task 1765). Only one exists today. */
export type ResourcePreflightProbe = 'darwin-memory-pressure';

/** Literal Darwin memory-pressure levels (`kern.memorystatus_vm_pressure_level`). */
export type PressureLevel = 1 | 2 | 4;

/** Validated, normalized `options.resourcePreflight` policy. */
export interface ResourcePreflightPolicy {
    probe: ResourcePreflightProbe;
    maxLevel: PressureLevel;
    initialDelayMs: number;
    maxDelayMs: number;
    deadlineMs: number;
    maxProbes: number;
}

/** Timing defaults applied when a policy omits them. */
export const RESOURCE_PREFLIGHT_DEFAULTS = {
    initialDelayMs: 5_000,
    maxDelayMs: 30_000,
    deadlineMs: 120_000,
    maxProbes: 8,
} as const;

/** Upper bound for any timing window (24h). */
export const RESOURCE_PREFLIGHT_MAX_WINDOW_MS = 86_400_000;

/** Fixed argv of the Darwin memory-pressure probe — never a shell string. */
export const RESOURCE_PREFLIGHT_PROBE_ARGV: readonly string[] = ['-n', 'kern.memorystatus_vm_pressure_level'];

/** Absolute path of the Darwin pressure probe binary. */
export const RESOURCE_PREFLIGHT_PROBE_BIN = '/usr/sbin/sysctl';

/** Run-metadata key holding the current resource-preflight decision record. */
export const RESOURCE_PREFLIGHT_METADATA_KEY = 'resourcePreflight';

/** Queue kind for one delayed re-probe of a resource-blocked stage (task 1765). */
export const RESOURCE_PREFLIGHT_WAKE_JOB = 'workflow.resource-preflight.wake';

const POLICY_KEYS = new Set(['probe', 'maxLevel', 'initialDelayMs', 'maxDelayMs', 'deadlineMs', 'maxProbes']);

const positiveSafeInt = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * Validate a declared `options.resourcePreflight` policy. Rejects unknown keys, unsupported probes,
 * non-literal levels and out-of-range timings; applies the documented defaults to omitted fields.
 */
export function parseResourcePreflightPolicy(
    raw: unknown,
): { ok: true; policy: ResourcePreflightPolicy } | { ok: false; reason: string } {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, reason: 'resourcePreflight must be an object' };
    }
    const record = raw as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!POLICY_KEYS.has(key)) return { ok: false, reason: `resourcePreflight: unknown key '${key}'` };
    }
    if (record.probe !== 'darwin-memory-pressure') {
        return {
            ok: false,
            reason: `resourcePreflight.probe must be 'darwin-memory-pressure' (got ${JSON.stringify(record.probe)})`,
        };
    }
    if (record.maxLevel !== 1 && record.maxLevel !== 2 && record.maxLevel !== 4) {
        return {
            ok: false,
            reason: `resourcePreflight.maxLevel must be the literal level 1, 2 or 4 (got ${JSON.stringify(record.maxLevel)})`,
        };
    }
    const timing = (key: 'initialDelayMs' | 'maxDelayMs' | 'deadlineMs'): number | string => {
        const value = record[key] ?? RESOURCE_PREFLIGHT_DEFAULTS[key];
        return positiveSafeInt(value) ? value : `${key} must be a positive safe integer`;
    };
    const initialDelayMs = timing('initialDelayMs');
    if (typeof initialDelayMs === 'string') return { ok: false, reason: `resourcePreflight.${initialDelayMs}` };
    const maxDelayMs = timing('maxDelayMs');
    if (typeof maxDelayMs === 'string') return { ok: false, reason: `resourcePreflight.${maxDelayMs}` };
    const deadlineMs = timing('deadlineMs');
    if (typeof deadlineMs === 'string') return { ok: false, reason: `resourcePreflight.${deadlineMs}` };
    if (deadlineMs > RESOURCE_PREFLIGHT_MAX_WINDOW_MS) {
        return { ok: false, reason: `resourcePreflight.deadlineMs exceeds ${RESOURCE_PREFLIGHT_MAX_WINDOW_MS}` };
    }
    if (initialDelayMs > maxDelayMs || maxDelayMs > deadlineMs) {
        return { ok: false, reason: 'resourcePreflight requires initialDelayMs ≤ maxDelayMs ≤ deadlineMs' };
    }
    const maxProbes = record.maxProbes ?? RESOURCE_PREFLIGHT_DEFAULTS.maxProbes;
    if (!Number.isSafeInteger(maxProbes) || (maxProbes as number) < 1 || (maxProbes as number) > 64) {
        return { ok: false, reason: 'resourcePreflight.maxProbes must be an integer between 1 and 64' };
    }
    return {
        ok: true,
        policy: {
            probe: 'darwin-memory-pressure',
            maxLevel: record.maxLevel,
            initialDelayMs,
            maxDelayMs,
            deadlineMs,
            maxProbes: maxProbes as number,
        },
    };
}

/** One probe outcome against the host. */
export interface PressureProbeResult {
    /** `ok` = at or below the limit; `pressure` = above it; `unavailable` = no trustworthy reading. */
    status: 'ok' | 'pressure' | 'unavailable';
    level: PressureLevel | null;
    reason: string;
}

/** Injectable seams for the host-pressure probe. */
export interface PressureProbeDeps {
    platform?: string;
    processExecutor?: ProcessExecutor;
    now?: () => number;
}

/**
 * Probe the local host's memory pressure for one policy. Reads the fixed Darwin sysctl argv through
 * the injected process executor (never a shell) under a bounded budget; anything other than a
 * trimmed literal 1, 2 or 4 is `unavailable` (fail-closed, never a fabricated level).
 */
export async function probeHostPressure(
    policy: ResourcePreflightPolicy,
    deps: PressureProbeDeps,
    budgetMs: number,
): Promise<PressureProbeResult> {
    const platform = deps.platform ?? process.platform;
    if (platform !== 'darwin') return { status: 'unavailable', level: null, reason: 'unsupported-platform' };
    const executor = deps.processExecutor ?? new NodeProcessExecutor();
    const timeout = Math.max(1, Math.min(1_000, budgetMs));
    let result: ProcessResult;
    try {
        result = await executor.run({
            command: RESOURCE_PREFLIGHT_PROBE_BIN,
            args: [...RESOURCE_PREFLIGHT_PROBE_ARGV],
            timeout,
        });
    } catch {
        return { status: 'unavailable', level: null, reason: 'probe-failed' };
    }
    if (result.exitCode !== 0 || result.outcome === 'timeout') {
        return {
            status: 'unavailable',
            level: null,
            reason: result.outcome === 'timeout' ? 'probe-timeout' : 'probe-exit-nonzero',
        };
    }
    const trimmed = result.stdout.trim();
    if (trimmed !== '1' && trimmed !== '2' && trimmed !== '4') {
        return { status: 'unavailable', level: null, reason: 'probe-unrecognized-reading' };
    }
    const level = Number(trimmed) as PressureLevel;
    return level > policy.maxLevel
        ? { status: 'pressure', level, reason: 'pressure-exceeded' }
        : { status: 'ok', level, reason: 'pressure-within-limit' };
}

/** One persisted 1-based observation of a blocked (or admitting) stage. */
export interface PressureObservation {
    n: number;
    observedAt: string;
    level: PressureLevel | null;
    reason: string;
    nextProbeAt: string | null;
    deadlineAt: string;
    nextAction: string;
}

/** Lifecycle of a durable resource-preflight decision record. */
export type ResourcePreflightStatus = 'waiting' | 'admitted' | 'stale' | 'exhausted' | 'cancelled';

/** The durable decision record stored under run metadata `resourcePreflight`. */
export interface ResourcePreflightRecord {
    schema: 'spur.resource-preflight/v1';
    /** Monotonic per-run generation of a logical stage entry (never derived from a probe row). */
    generation: number;
    state: string;
    member: string;
    status: ResourcePreflightStatus;
    policy: ResourcePreflightPolicy;
    /** Digest of the pinned inputs (tree, inputs, definition, member); hashes only. */
    identity: string;
    workdir: string;
    startedAt: string;
    deadlineAt: string;
    dueAt: string | null;
    owner: string | null;
    probes: number;
    observations: PressureObservation[];
    reason: string | null;
    nextAction: string;
}

/** Read the persisted resource-preflight record out of run metadata (tolerant of legacy rows). */
export function readResourcePreflightRecord(metadata: unknown): ResourcePreflightRecord | null {
    if (metadata === null || typeof metadata !== 'object') return null;
    const raw = (metadata as Record<string, unknown>)[RESOURCE_PREFLIGHT_METADATA_KEY];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Partial<ResourcePreflightRecord>;
    if (typeof record.state !== 'string' || typeof record.generation !== 'number') return null;
    if (
        record.status !== 'waiting' &&
        record.status !== 'admitted' &&
        record.status !== 'stale' &&
        record.status !== 'exhausted' &&
        record.status !== 'cancelled'
    ) {
        return null;
    }
    // json_patch drops null-valued keys on write, so every nullable field is normalized here.
    return {
        ...(record as ResourcePreflightRecord),
        dueAt: typeof record.dueAt === 'string' ? record.dueAt : null,
        owner: typeof record.owner === 'string' ? record.owner : null,
        reason: typeof record.reason === 'string' ? record.reason : null,
        observations: (record.observations ?? []).map((observation) => ({
            ...observation,
            nextProbeAt: typeof observation.nextProbeAt === 'string' ? observation.nextProbeAt : null,
        })),
    };
}

/** The wire/view shape the shared progress DTO and Board render (redacted at persist time). */
export interface ResourcePreflightView {
    status: ResourcePreflightStatus;
    state: string;
    generation: number;
    reason: string | null;
    maxLevel: PressureLevel;
    probes: number;
    maxProbes: number;
    startedAt: string;
    deadlineAt: string;
    dueAt: string | null;
    nextAction: string;
    observations: PressureObservation[];
}

/** Project a durable record onto the bounded, redacted view exposed by trace/Board. */
export function resourcePreflightView(record: ResourcePreflightRecord): ResourcePreflightView {
    return {
        status: record.status,
        state: record.state,
        generation: record.generation,
        reason: record.reason,
        maxLevel: record.policy.maxLevel,
        probes: record.probes,
        maxProbes: record.policy.maxProbes,
        startedAt: record.startedAt,
        deadlineAt: record.deadlineAt,
        dueAt: record.dueAt,
        nextAction: record.nextAction,
        observations: record.observations,
    };
}

/** `min(initialDelayMs × 2^(n−1), maxDelayMs, remaining)` after observation `n`. */
export function nextProbeDelayMs(policy: ResourcePreflightPolicy, n: number, remainingMs: number): number {
    const raw = policy.initialDelayMs * 2 ** Math.max(0, n - 1);
    return Math.max(0, Math.min(raw, policy.maxDelayMs, Math.max(0, remainingMs)));
}

/** Inputs a stage pins before it may be admitted (hashes only, never prompt text). */
export interface PreflightIdentityInputs {
    runId: string;
    state: string;
    member: string;
    definitionDigest: string;
    inputDigest: string;
    treeFingerprint: string;
    policyDigest: string;
    predecessorDigests: readonly string[];
}

/** Canonical digest of a normalized policy — the limit and timings a wait pins. */
export function policyDigest(policy: ResourcePreflightPolicy): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                policy.probe,
                policy.maxLevel,
                policy.initialDelayMs,
                policy.maxDelayMs,
                policy.deadlineMs,
                policy.maxProbes,
            ]),
        )
        .digest('hex');
}

/** Canonical digest over the pinned identity inputs. */
export function preflightIdentityDigest(inputs: PreflightIdentityInputs): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                inputs.runId,
                inputs.state,
                inputs.member,
                inputs.definitionDigest,
                inputs.inputDigest,
                inputs.treeFingerprint,
                inputs.policyDigest,
                [...inputs.predecessorDigests].sort(),
            ]),
        )
        .digest('hex');
}

/** Inputs for {@link computePreflightIdentity}. */
export interface ComputePreflightIdentityOptions {
    cwd: string;
    runId: string;
    state: string;
    member: string;
    definitionDigest: string;
    input: string;
    taskFile?: string;
    featureFile?: string;
    predecessorDigests?: readonly string[];
    /** Normalized policy digest; a changed limit or timing between pause and wake is stale. */
    policyDigest: string;
}

/**
 * Recompute the pinned identity from the recorded workdir: proof-input tree fingerprint, task and
 * feature contents, the resolved prompt input, the definition digest and the member. Any change
 * between pause and wake makes this digest differ, so the wait fails as stale instead of dispatching.
 */
export async function computePreflightIdentity(options: ComputePreflightIdentityOptions): Promise<string> {
    // The tree fingerprint always runs real git; never route it through an injected probe executor.
    const fileSystem = createNodeFileSystem(options.cwd);
    const specs = await readProofInputContents(fileSystem, options.cwd, options);
    if (!specs.ok) throw new Error(specs.error);
    const treeFingerprint = await computeProofInputFingerprint({
        cwd: options.cwd,
        fileSystem,
        ...specs,
    });
    const inputDigest = createHash('sha256').update(options.input).digest('hex');
    return preflightIdentityDigest({
        runId: options.runId,
        state: options.state,
        member: options.member,
        definitionDigest: options.definitionDigest,
        inputDigest,
        treeFingerprint,
        policyDigest: options.policyDigest,
        predecessorDigests: options.predecessorDigests ?? [],
    });
}

/** Payload of one delayed re-probe job: which paused stage, which generation, which owner wrote it. */
export interface ResourcePreflightWakePayload {
    runId: string;
    state: string;
    generation: number;
    owner: string | null;
    probeIndex: number;
}

/** Enqueue one delayed re-probe of a resource-blocked stage. */
export type ResourcePreflightWakeEnqueuer = (
    db: DbAdapter,
    payload: ResourcePreflightWakePayload,
    delayMs: number,
) => Promise<void>;

/** Default enqueuer: a delayed queue job on the project database. */
export const enqueueResourcePreflightWake: ResourcePreflightWakeEnqueuer = async (db, payload, delayMs) => {
    const queue = await createJobQueue<ResourcePreflightWakePayload>(db);
    await queue.enqueue(RESOURCE_PREFLIGHT_WAKE_JOB, payload, { delay: Math.max(0, delayMs) });
};

/** Inputs for one admission decision of a preflight-declared stage. */
export interface ResourcePreflightRunContext {
    getDb: () => Promise<DbAdapter>;
    runId: string;
    state: string;
    member: string;
    workdir: string;
    input: string;
    definitionDigest: string;
    taskFile?: string;
    featureFile?: string;
    predecessorDigests?: readonly string[];
    processExecutor?: ProcessExecutor;
    platform?: string;
    now?: () => number;
    enqueue?: ResourcePreflightWakeEnqueuer;
    /** The validated policy the declaring state carries; a changed limit or timing makes a wait stale. */
    policy: ResourcePreflightPolicy;
    /** Label of the consumer that persisted the pause (the run's owner attempt). */
    ownerAttempt?: string | null;
}

/** Outcome of one admission decision. */
export type ResourcePreflightOutcome =
    | { kind: 'admitted'; record: ResourcePreflightRecord }
    | { kind: 'pause'; record: ResourcePreflightRecord }
    | { kind: 'stale'; record: ResourcePreflightRecord; reason: string }
    | { kind: 'exhausted'; record: ResourcePreflightRecord; reason: string };

const OPERATOR_ACTION_WAIT = 'wait for host pressure to recover (spur workflow trace --view progress)';
const OPERATOR_ACTION_STALE = 'start a fresh run: the pinned tree, inputs or policy changed while waiting';
const OPERATOR_ACTION_EXHAUSTED = 'relieve host pressure, then start a fresh verification run';
const OPERATOR_ACTION_ADMITTED = 'dispatch to the selected local member';

/**
 * Decide admission for one resource-preflight-declared fleet stage. Reads the durable record from
 * run metadata, recomputes the pinned identity, probes the host within the remaining budget and
 * persists the 1-based observation. Blocked waits persist `waiting` and arm one delayed wake;
 * identity drift is `stale`; an elapsed deadline or spent probe budget is `exhausted`.
 */
export async function runResourcePreflight(ctx: ResourcePreflightRunContext): Promise<ResourcePreflightOutcome> {
    const db = await ctx.getDb();
    const run = await new RunDao(db).findById(ctx.runId);
    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(run?.metadataJson ?? '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const now = ctx.now ?? (() => Date.now());
    const nowMs = now();
    const policy = ctx.policy;
    const identity = await computePreflightIdentity({
        cwd: ctx.workdir,
        ...(ctx.taskFile ? { taskFile: ctx.taskFile } : {}),
        ...(ctx.featureFile ? { featureFile: ctx.featureFile } : {}),
        runId: ctx.runId,
        state: ctx.state,
        member: ctx.member,
        definitionDigest: ctx.definitionDigest,
        input: ctx.input,
        policyDigest: policyDigest(policy),
        ...(ctx.predecessorDigests !== undefined ? { predecessorDigests: ctx.predecessorDigests } : {}),
    });
    const existing = readResourcePreflightRecord(metadata);
    const sameStage = existing !== null && existing.state === ctx.state;
    if (sameStage) {
        const prior = existing as ResourcePreflightRecord;
        if (prior.status === 'admitted') {
            return {
                kind: 'stale',
                record: prior,
                reason: 'delivery already admitted, reconcile the existing delivery before retrying',
            };
        }
        if (prior.status === 'stale' || prior.status === 'exhausted') {
            return { kind: prior.status, record: prior, reason: prior.reason ?? prior.status };
        }
        if (prior.status === 'cancelled') {
            return { kind: 'stale', record: prior, reason: prior.reason ?? 'cancelled' };
        }
    }
    const continuing = sameStage && (existing as ResourcePreflightRecord).status === 'waiting';
    const generation = continuing ? (existing as ResourcePreflightRecord).generation : (existing?.generation ?? 0) + 1;
    const startedAt = continuing ? (existing as ResourcePreflightRecord).startedAt : new Date(nowMs).toISOString();
    const deadlineAt = continuing
        ? (existing as ResourcePreflightRecord).deadlineAt
        : new Date(nowMs + policy.deadlineMs).toISOString();
    const probes = continuing ? (existing as ResourcePreflightRecord).probes : 0;
    const observations = continuing ? [...(existing as ResourcePreflightRecord).observations] : [];
    const base: ResourcePreflightRecord = {
        schema: 'spur.resource-preflight/v1',
        generation,
        state: ctx.state,
        member: ctx.member,
        status: 'waiting',
        policy,
        identity,
        workdir: ctx.workdir,
        startedAt,
        deadlineAt,
        dueAt: null,
        owner: ctx.ownerAttempt ?? null,
        probes,
        observations,
        reason: null,
        nextAction: OPERATOR_ACTION_WAIT,
    };
    const persist = async (record: ResourcePreflightRecord): Promise<ResourcePreflightRecord> => {
        await new RunDao(db).mergeMetadataIfStatus(ctx.runId, { [RESOURCE_PREFLIGHT_METADATA_KEY]: record }, [
            'running',
            'paused',
        ]);
        return record;
    };
    if (continuing && (existing?.identity !== identity || existing.workdir !== ctx.workdir)) {
        const stale = await persist({
            ...base,
            status: 'stale',
            reason: 'pinned tree, inputs, definition or member changed while waiting',
            nextAction: OPERATOR_ACTION_STALE,
        });
        return { kind: 'stale', record: stale, reason: stale.reason ?? 'stale' };
    }
    const deadlineMs = Date.parse(deadlineAt);
    const remaining = deadlineMs - now();
    if (remaining <= 0) {
        const exhausted = await persist({
            ...base,
            status: 'exhausted',
            reason: 'deadline elapsed without an admitted pressure reading',
            nextAction: OPERATOR_ACTION_EXHAUSTED,
        });
        return { kind: 'exhausted', record: exhausted, reason: exhausted.reason ?? 'exhausted' };
    }
    const probe = await probeHostPressure(
        policy,
        {
            ...(ctx.processExecutor !== undefined ? { processExecutor: ctx.processExecutor } : {}),
            ...(ctx.platform !== undefined ? { platform: ctx.platform } : {}),
            now,
        },
        remaining,
    );
    const n = probes + 1;
    const finished = now();
    const observedAt = new Date(finished).toISOString();
    const expired = finished >= deadlineMs;
    if (probe.status === 'ok' && !expired) {
        const observation: PressureObservation = {
            n,
            observedAt,
            level: probe.level,
            reason: probe.reason,
            nextProbeAt: null,
            deadlineAt,
            nextAction: OPERATOR_ACTION_ADMITTED,
        };
        const admitted = await persist({
            ...base,
            status: 'admitted',
            probes: n,
            observations: [...observations, observation],
            dueAt: null,
            reason: null,
            nextAction: OPERATOR_ACTION_ADMITTED,
        });
        return { kind: 'admitted', record: admitted };
    }
    if (expired || n >= policy.maxProbes) {
        const observation: PressureObservation = {
            n,
            observedAt,
            level: probe.level,
            reason: probe.reason,
            nextProbeAt: null,
            deadlineAt,
            nextAction: OPERATOR_ACTION_EXHAUSTED,
        };
        const exhausted = await persist({
            ...base,
            status: 'exhausted',
            probes: n,
            observations: [...observations, observation],
            dueAt: null,
            reason: expired
                ? 'deadline elapsed during probe'
                : `probe budget spent (${n}/${policy.maxProbes}): ${probe.reason}`,
            nextAction: OPERATOR_ACTION_EXHAUSTED,
        });
        return { kind: 'exhausted', record: exhausted, reason: exhausted.reason ?? 'exhausted' };
    }
    const delayMs = nextProbeDelayMs(policy, n, deadlineMs - finished);
    const dueAt = new Date(finished + delayMs).toISOString();
    const observation: PressureObservation = {
        n,
        observedAt,
        level: probe.level,
        reason: probe.reason,
        nextProbeAt: dueAt,
        deadlineAt,
        nextAction: OPERATOR_ACTION_WAIT,
    };
    const waiting = await persist({
        ...base,
        status: 'waiting',
        probes: n,
        observations: [...observations, observation],
        dueAt,
        reason: probe.status === 'unavailable' ? `probe unavailable: ${probe.reason}` : 'host pressure above limit',
        nextAction: OPERATOR_ACTION_WAIT,
    });
    const enqueue = ctx.enqueue ?? enqueueResourcePreflightWake;
    await enqueue(db, { runId: ctx.runId, state: ctx.state, generation, owner: waiting.owner, probeIndex: n }, delayMs);
    return { kind: 'pause', record: waiting };
}

/** Result of one wake handled by the daemon's queue consumer. */
export interface ResourcePreflightWakeOutcome {
    outcome: 'resumed' | 'ignored' | 'rearmed' | 'stale' | 'exhausted';
    reason?: string;
}

/** Dependencies of the served wake handler. */
export interface ResourcePreflightWakeHandlerDeps {
    getDb: () => Promise<DbAdapter>;
    /** Resume the paused run through the app resume service, passing the expected generation and owner. */
    resume: (runId: string, expected: { generation: number; owner: string | null }) => Promise<unknown>;
    enqueue?: ResourcePreflightWakeEnqueuer;
    now?: () => number;
}

/**
 * Atomically claim a waiting record for one wake so exactly one consumer re-probes. The conditional
 * write is the single-winner fence; the engine's resume-ownership CAS remains the second fence.
 */
export async function claimPreflightWake(
    db: DbAdapter,
    runId: string,
    expected: { state: string; generation: number; owner: string | null },
): Promise<string | null> {
    const token = randomUUID();
    const won = await new RunDao(db).claimResourcePreflightOwner(runId, expected, token);
    return won ? token : null;
}

/**
 * Serve handler for one delayed re-probe wake (task 1765). A wake whose generation, owner or pause
 * already moved is ignored; a wake that arrived before its due time re-arms for the remainder; a
 * matching wake hands the expected generation and owner to the resume service, which claims the run
 * through the engine ownership CAS so only the winner re-probes.
 */
export async function handleResourcePreflightWake(
    deps: ResourcePreflightWakeHandlerDeps,
    payload: ResourcePreflightWakePayload,
): Promise<ResourcePreflightWakeOutcome> {
    const db = await deps.getDb();
    const now = deps.now ?? (() => Date.now());
    const row = await new RunDao(db).findById(payload.runId);
    if (row === null || row === undefined) return { outcome: 'ignored', reason: 'run-missing' };
    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row.metadataJson ?? '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const record = readResourcePreflightRecord(metadata);
    if (record === null) return { outcome: 'ignored', reason: 'no-record' };
    if (record.status === 'admitted' || record.status === 'cancelled') {
        return { outcome: 'ignored', reason: `status-${record.status}` };
    }
    if (record.status === 'stale' || record.status === 'exhausted') {
        return { outcome: record.status };
    }
    if (
        record.probes !== payload.probeIndex ||
        record.state !== payload.state ||
        record.generation !== payload.generation ||
        record.owner !== payload.owner
    ) {
        return { outcome: 'ignored', reason: 'stale-wake' };
    }
    const dueMs = record.dueAt === null ? 0 : Date.parse(record.dueAt);
    const nowMs = now();
    if (Number.isFinite(dueMs) && nowMs < dueMs) {
        const enqueue = deps.enqueue ?? enqueueResourcePreflightWake;
        await enqueue(db, payload, dueMs - nowMs);
        return { outcome: 'rearmed', reason: 'not-due' };
    }
    // Expiry must also re-enter the engine so the run fails instead of skipping the paused stage.
    const claimedOwner = await claimPreflightWake(db, payload.runId, {
        state: record.state,
        generation: record.generation,
        owner: record.owner,
    });
    if (claimedOwner === null) return { outcome: 'ignored', reason: 'claimed-by-another-consumer' };
    await deps.resume(payload.runId, { generation: record.generation, owner: claimedOwner });
    return { outcome: 'resumed' };
}

/** Find the due resource-preflight waits across runs (for startup and periodic reconciliation). */
export async function dueResourcePreflightWaits(db: DbAdapter, nowMs: number): Promise<ResourcePreflightWakePayload[]> {
    const rows = await new RunDao(db).listActiveRuns();
    const due: ResourcePreflightWakePayload[] = [];
    for (const row of rows) {
        if (row.status !== 'paused' && row.status !== 'interrupted') continue;
        const run = await new RunDao(db).findById(row.id);
        let metadata: Record<string, unknown> = {};
        try {
            metadata = JSON.parse(run?.metadataJson ?? '{}') as Record<string, unknown>;
        } catch {
            metadata = {};
        }
        const record = readResourcePreflightRecord(metadata);
        if (record === null || record.status !== 'waiting') continue;
        const dueMs = record.dueAt === null ? 0 : Date.parse(record.dueAt);
        if (Number.isFinite(dueMs) && dueMs > nowMs) continue;
        due.push({
            runId: row.id,
            state: record.state,
            generation: record.generation,
            owner: record.owner,
            probeIndex: record.probes,
        });
    }
    return due;
}

/** Mark the waiting record cancelled (the run was cancelled before dispatch). */
export async function cancelResourcePreflight(db: DbAdapter, runId: string): Promise<boolean> {
    const row = await new RunDao(db).findById(runId);
    if (row === null || row === undefined) return false;
    let metadata: Record<string, unknown> = {};
    try {
        metadata = JSON.parse(row.metadataJson ?? '{}') as Record<string, unknown>;
    } catch {
        metadata = {};
    }
    const record = readResourcePreflightRecord(metadata);
    if (record === null || record.status !== 'waiting') return false;
    await new RunDao(db).mergeMetadata(runId, {
        [RESOURCE_PREFLIGHT_METADATA_KEY]: {
            ...record,
            status: 'cancelled',
            dueAt: null,
            reason: 'run cancelled while waiting for host capacity',
            nextAction: 'none — the run was cancelled',
        },
    });
    return true;
}
