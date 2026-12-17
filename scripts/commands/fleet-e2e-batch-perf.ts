/**
 * `fleet-e2e --perf --modes batch` (G76 task 1346, ADR-149 R10): measure the integration queue's
 * throughput instead of asserting it. The default fixture lane runs the same four-task workload
 * twice over the REAL lane service and REAL integration queue — once with one writer (serial fleet)
 * and once with two — while the opt-in `--real-agents` lane drives installed agent binaries and
 * retains native turn, history, gate and landing evidence.
 *
 * Fixture member thinking time and gate time are deterministic sleeps, so that lane measures
 * orchestration only and says so in the receipt (`memberWorkMs`, `gateMs`). A real-agent receipt is
 * never synthesized from those sleeps.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    FleetIntegrationQueue,
    type IntegrationCandidate,
    normalizeProjectPath,
    runForegroundBatch,
    WorktreeLaneService,
} from '@gobing-ai/spur-app';
import { createMigratedDb, ProjectClaimDao } from '@gobing-ai/spur-domain';

/** One task's measured window inside a batch run. */
export interface BatchTaskWindow {
    wbs: string;
    dispatchedAt: string;
    receiptAt: string;
    integratedAt: string;
    memberStartedAt?: string;
    memberFinishedAt?: string;
    attempt?: number;
    runId?: string;
    executionId?: string;
    key?: string;
    /** Correlated native-agent input tokens; null means the history evidence was unavailable. */
    inputTokens?: number | null;
    /** Native history/turn metadata; null means that source did not expose the field. */
    model?: string | null;
    provider?: string | null;
    reasoning?: string | null;
}

/** One accepted native-agent interval, retained as raw evidence for the KPI calculation. */
export interface BatchAgentInterval {
    taskId: string;
    runId?: string;
    executionId?: string;
    acceptedAt: string;
    terminalAt: string;
    startedAtMs: number;
    finishedAtMs: number;
    model?: string | null;
    provider?: string | null;
    reasoning?: string | null;
}

/** One real full-gate observation. Reused PASS receipts are not executions. */
export interface BatchGateEvidence {
    taskId: string;
    status: 'PASS' | 'FAIL' | 'BLOCKED';
    startedAt: string | null;
    finishedAt: string | null;
    /** Gate runtime copied from check-receipt/v1; absent means this older raw fixture is unmeasured. */
    durationMs?: number | null;
    /** Host-wide lock wait recorded by check-receipt/v1, when present. */
    queueWaitMs?: number | null;
    /** Which receipt field supplied durationMs. */
    timingSource?: 'gate-runtime' | 'check-row' | null;
    reused: boolean;
    receiptPath: string | null;
    treeHash: string | null;
}

/** Append-only observation of an actual full builder check, including failed attempts. */
export interface BatchGateExecution {
    id: string;
    command: string[];
    cwd: string;
    startedAt: string;
    finishedAt: string | null;
    exitCode: number | null;
}

/** Installed executable/settings identity for one real-agent measurement. */
export interface BatchAgentProvenance {
    agent: string;
    binary: { path: string; version: string | null } | null;
    model: string | null;
    provider: string | null;
    reasoning: string | null;
    settingsDigest: string;
    sourceTreeHash: string | null;
    commandHashes: string[];
}

/** Raw serial and parallel observations returned by the existing real-agent scaffold. */
export interface BatchRealMeasurement {
    agent: string;
    trial: number;
    maxWriters: number;
    serialStartMs: number;
    serialEndMs: number;
    parallelStartMs: number;
    parallelEndMs: number;
    serialWallMs: number;
    parallelWallMs: number;
    serialTasks: BatchTaskWindow[];
    parallelTasks: BatchTaskWindow[];
    serialIntervals: BatchAgentInterval[] | null;
    parallelIntervals: BatchAgentInterval[] | null;
    serialGates: BatchGateEvidence[];
    parallelGates: BatchGateEvidence[];
    /** Older receipts without the execution audit cannot qualify gate-count KPIs. */
    serialGateExecutions?: BatchGateExecution[] | null;
    parallelGateExecutions?: BatchGateExecution[] | null;
    serialLandedTasks: number;
    parallelLandedTasks: number;
    linearLandings: boolean;
    provenance: BatchAgentProvenance;
}

export interface BatchRealRunnerInput {
    tasks: readonly string[];
    maxWriters: number;
    agents: readonly string[];
    trials: number;
    workloadDigest: string;
    repeatCommand: string;
    keep?: boolean;
}

export interface BatchRealRunnerOutput {
    measurements: BatchRealMeasurement[];
    provenance: BatchAgentProvenance[];
}

export type BatchRealRunner = (input: BatchRealRunnerInput) => Promise<BatchRealRunnerOutput>;

export type BatchPerfLane = 'deterministic-fixture' | 'real-agent';

/** Parallel member work occupies the union of its measured intervals, never their sum. */
export function activeMemberWallMs(intervals: readonly (readonly [number, number])[]): number {
    let end = Number.NEGATIVE_INFINITY;
    let total = 0;
    for (const [startedAt, finishedAt] of [...intervals].sort((a, b) => a[0] - b[0])) {
        if (!Number.isFinite(startedAt) || !Number.isFinite(finishedAt) || finishedAt < startedAt) {
            throw new Error('batch perf: invalid member interval');
        }
        total += Math.max(0, finishedAt - Math.max(startedAt, end));
        end = Math.max(end, finishedAt);
    }
    return total;
}

/** The batch lane's receipt (design §"Receipt"); the shape is the contract. */
export interface BatchPerfReceipt {
    generatedAt: string;
    serialWallMs: number;
    parallelWallMs: number;
    /** parallel / serial — lower is better; `null` when the serial run did not complete. */
    ratio: number | null;
    /** The project gate's share of the parallel wall time (0..1). */
    gateShare: number;
    tasks: BatchTaskWindow[];
    target: number;
    pass: boolean;
    gateShardingFlag: boolean;
    /** The retired skill-path baseline: only recorded from a pre-1343 run, else null with a reason. */
    retiredSkillBaseline: { wallMs: number } | null;
    retiredSkillBaselineNote: string | null;
    memberWorkMs: number;
    /** Aggregate gate runtime in milliseconds; null when real gate evidence is incomplete. */
    gateRuntimeMs: number | null;
    /** Legacy per-task gate duration field; real mode uses the observed average when complete. */
    gateMs: number;
    maxWriters: number;
    /** Who measured it (1555 R13). Defaulted to `fixture`: the lane that runs here is simulated. */
    provenance: BatchPerfProvenance;
    /** Explicit lane label; a real-agent label is only emitted by the installed-agent runner. */
    lane: BatchPerfLane;
    /** Qualification is nullable for fixture measurements, never an implicit fixture PASS. */
    qualificationPass: boolean | null;
    /** The queue's landings were fast-forward only (no merge commit). */
    linearLandings: boolean;
    /** The shipping verdict and every reason it is not met (1555 R13). */
    qualification: BatchPerfQualification;
    /**
     * Real-agent KPI gate (G82 1550 R3). Each metric is recorded whether or not it passes; a
     * missing observation stays `null`, never a fabricated zero.
     */
    kpis: BatchPerfKpis;
    repeatCommand: string | null;
    workloadDigest: string | null;
    provenanceDetails: BatchAgentProvenance[];
    rawMeasurements: BatchRealMeasurement[];
    measurementError: string | null;
}

/** The four KPIs G82 1550 R3 requires, plus the targets they are judged against. */
export interface BatchPerfKpis {
    /** Orchestration overhead = non-model share of total wall time; target < 0.05. */
    orchestrationOverhead: number | null;
    orchestrationOverheadTarget: number;
    /** Full gates run per landed task; target <= 1.2. */
    gatesPerLandedTask: number | null;
    gatesPerLandedTaskTarget: number;
    /** Median input tokens per task, from `spur history analyze`-shaped evidence; null when unmeasured. */
    medianInputTokens: number | null;
    /** Number of successful landed tasks represented by the denominator; null when unmeasured. */
    successfulTasks: number | null;
    /** True when every observed KPI is inside its target (unmeasured ones do not fail the gate). */
    pass: boolean;
}

/** Who produced the measurement. A fixture is a measurement, never a qualification (1555 R13). */
export type BatchPerfProvenance = 'real-agent' | 'fixture';

/**
 * Qualification is a separate verdict from `pass` (1555 R13, F14).
 *
 * `pass` says "every MEASURED metric is inside its target" — useful while iterating, and true for an
 * all-unmeasured block. Qualification is what the release gate needs, and the post-release review found
 * it could be claimed by a fixture that measured nothing: overhead `null`, no token evidence, and a
 * ratio from a simulated 2 s turn.
 *
 * Qualification therefore requires ALL of: a real-agent run, every KPI measured (a finite median
 * input-token count included), the ratio inside target, at least two writers, and linear landings.
 * Each unmet condition is named, so a non-PASS receipt says exactly what evidence is missing.
 */
export interface BatchPerfQualification {
    qualified: boolean;
    reasons: string[];
}

export function batchQualification(input: {
    provenance: BatchPerfProvenance;
    ratio: number | null;
    maxWriters: number;
    linearLandings: boolean;
    kpis: BatchPerfKpis;
}): BatchPerfQualification {
    const reasons: string[] = [];
    if (input.provenance !== 'real-agent') reasons.push('provenance is a deterministic fixture, not installed agents');
    if (input.ratio === null) reasons.push('no ratio: the serial run did not complete');
    else if (!Number.isFinite(input.ratio)) reasons.push(`ratio ${input.ratio} is not finite`);
    else if (input.ratio > BATCH_TARGET_RATIO)
        reasons.push(`ratio ${input.ratio.toFixed(3)} exceeds ${BATCH_TARGET_RATIO}`);
    if (!Number.isInteger(input.maxWriters) || input.maxWriters < 2) {
        reasons.push(`maxWriters ${input.maxWriters} < 2: parallelism was never exercised`);
    }
    if (!input.linearLandings) reasons.push('landings were not linear (a merge commit bypassed ff-only)');
    if (input.kpis.orchestrationOverhead === null) reasons.push('orchestration overhead is unmeasured');
    else if (!Number.isFinite(input.kpis.orchestrationOverhead)) {
        reasons.push(`orchestration overhead ${input.kpis.orchestrationOverhead} is not finite`);
    } else if (input.kpis.orchestrationOverhead >= ORCHESTRATION_OVERHEAD_TARGET) {
        reasons.push(
            `orchestration overhead ${input.kpis.orchestrationOverhead} is not below ${ORCHESTRATION_OVERHEAD_TARGET}`,
        );
    }
    if (input.kpis.gatesPerLandedTask === null) reasons.push('gates per landed task is unmeasured');
    else if (!Number.isFinite(input.kpis.gatesPerLandedTask)) {
        reasons.push(`gates per landed task ${input.kpis.gatesPerLandedTask} is not finite`);
    } else if (input.kpis.gatesPerLandedTask > GATES_PER_LANDED_TASK_TARGET) {
        reasons.push(`gates per landed task ${input.kpis.gatesPerLandedTask} exceeds ${GATES_PER_LANDED_TASK_TARGET}`);
    }
    if (input.kpis.medianInputTokens === null) {
        reasons.push('median input tokens are unmeasured (no real-agent token evidence)');
    } else if (!Number.isFinite(input.kpis.medianInputTokens) || input.kpis.medianInputTokens <= 0) {
        reasons.push(`median input tokens ${input.kpis.medianInputTokens} is not a measured positive count`);
    }
    if (
        input.kpis.successfulTasks === null ||
        !Number.isFinite(input.kpis.successfulTasks) ||
        input.kpis.successfulTasks <= 0
    ) {
        reasons.push('successful landed tasks are unmeasured or zero');
    }
    if (!input.kpis.pass) reasons.push('KPI block reports a failed target');
    return { qualified: reasons.length === 0, reasons };
}

/** The target ratio (G76 R10): parallel at most 0.6 of the serial fleet's wall time. */
export const BATCH_TARGET_RATIO = 0.6;

/** G82 1550 R3 targets: orchestration overhead below 5%, gates per landed task at most 1.2. */
export const ORCHESTRATION_OVERHEAD_TARGET = 0.05;
export const GATES_PER_LANDED_TASK_TARGET = 1.2;

/**
 * The KPI block from raw measurements (pure). `nonModelMs` is wall time the batch spent outside a
 * member turn (claim, lane, queue, gate); `gatesRun` counts FULL gate runs over the batch.
 */
export function batchPerfKpis(input: {
    totalWallMs: number;
    nonModelMs: number | null;
    gatesRun: number;
    landedTasks: number;
    medianInputTokens?: number | null;
    successfulTasks?: number | null;
}): BatchPerfKpis {
    if (!Number.isFinite(input.totalWallMs) || input.totalWallMs < 0)
        throw new Error('batch perf: invalid total wall time');
    if (input.nonModelMs !== null && (!Number.isFinite(input.nonModelMs) || input.nonModelMs < 0)) {
        throw new Error('batch perf: invalid non-model wall time');
    }
    const overhead =
        input.totalWallMs > 0 && input.nonModelMs !== null
            ? Number((input.nonModelMs / input.totalWallMs).toFixed(4))
            : null;
    const gatesPerTask = input.landedTasks > 0 ? Number((input.gatesRun / input.landedTasks).toFixed(2)) : null;
    const pass =
        (overhead === null || overhead < ORCHESTRATION_OVERHEAD_TARGET) &&
        (gatesPerTask === null || gatesPerTask <= GATES_PER_LANDED_TASK_TARGET);
    return {
        orchestrationOverhead: overhead,
        orchestrationOverheadTarget: ORCHESTRATION_OVERHEAD_TARGET,
        gatesPerLandedTask: gatesPerTask,
        gatesPerLandedTaskTarget: GATES_PER_LANDED_TASK_TARGET,
        medianInputTokens: input.medianInputTokens ?? null,
        successfulTasks:
            input.successfulTasks === undefined
                ? input.landedTasks > 0
                    ? input.landedTasks
                    : null
                : input.successfulTasks,
        pass,
    };
}

/**
 * Union accepted native-agent intervals after clipping them to the measured batch. A missing
 * observation is `null`, not zero: zero is a measured interval and would incorrectly certify
 * orchestration overhead.
 */
export function acceptedAgentIntervalMs(
    intervals:
        | readonly Pick<BatchAgentInterval, 'startedAtMs' | 'finishedAtMs'>[]
        | readonly { startedAt: number; finishedAt: number }[]
        | null,
    batchStartMs: number,
    batchEndMs: number,
): number | null {
    if (intervals === null || intervals.length === 0) return null;
    if (!Number.isFinite(batchStartMs) || !Number.isFinite(batchEndMs) || batchEndMs < batchStartMs) {
        throw new Error('batch perf: invalid batch interval');
    }
    const clipped: Array<[number, number]> = [];
    for (const interval of intervals) {
        const startedAtMs = 'startedAtMs' in interval ? interval.startedAtMs : interval.startedAt;
        const finishedAtMs = 'finishedAtMs' in interval ? interval.finishedAtMs : interval.finishedAt;
        if (!Number.isFinite(startedAtMs) || !Number.isFinite(finishedAtMs) || finishedAtMs < startedAtMs) {
            throw new Error('batch perf: invalid accepted-agent interval');
        }
        const start = Math.max(batchStartMs, startedAtMs);
        const end = Math.min(batchEndMs, finishedAtMs);
        if (end > start) clipped.push([start, end]);
    }
    return activeMemberWallMs(clipped);
}

/**
 * The receipt from raw measurements. Pure, so the rules are testable without a run:
 * `pass = ratio <= 0.6`, and a gate share above half raises the sharding flag instead of
 * relaxing the gate. A failing ratio is reported, never asserted away.
 */
export function batchPerfReceipt(input: {
    serialWallMs: number;
    parallelWallMs: number;
    gateMs: number;
    tasks: BatchTaskWindow[];
    memberWorkMs: number;
    gateMsPerTask: number;
    maxWriters: number;
    /** G82 1550 R3: the KPI block (defaults to an all-unmeasured block with `pass: true`). */
    kpis?: BatchPerfKpis;
    /** 1555 R13: who measured it. Defaults to `fixture` — the conservative answer. */
    provenance?: BatchPerfProvenance;
    lane?: BatchPerfLane;
    /** 1555 R13: fast-forward-only landings; defaults to true (the queue's own invariant). */
    linearLandings?: boolean;
    repeatCommand?: string | null;
    workloadDigest?: string | null;
    provenanceDetails?: BatchAgentProvenance[];
    rawMeasurements?: BatchRealMeasurement[];
    measurementError?: string | null;
    gateRuntimeMs?: number | null;
    now?: Date;
    retiredSkillBaseline?: { wallMs: number } | null;
}): BatchPerfReceipt {
    const ratio = input.serialWallMs > 0 ? input.parallelWallMs / input.serialWallMs : null;
    const gateShare = input.parallelWallMs > 0 ? input.gateMs / input.parallelWallMs : 0;
    const kpis =
        input.kpis ??
        batchPerfKpis({
            totalWallMs: input.parallelWallMs,
            nonModelMs: input.gateMs,
            gatesRun: 0,
            landedTasks: 0,
        });
    const provenance = input.provenance ?? 'fixture';
    const lane = input.lane ?? (provenance === 'real-agent' ? 'real-agent' : 'deterministic-fixture');
    const linearLandings = input.linearLandings ?? true;
    const ratioVerdict = ratio !== null && Number.isFinite(ratio) && ratio <= BATCH_TARGET_RATIO;
    const qualification = batchQualification({ provenance, ratio, maxWriters: input.maxWriters, linearLandings, kpis });
    if (input.measurementError) {
        qualification.qualified = false;
        qualification.reasons.push(input.measurementError);
    }
    return {
        generatedAt: (input.now ?? new Date()).toISOString(),
        serialWallMs: input.serialWallMs,
        parallelWallMs: input.parallelWallMs,
        ratio,
        gateShare: Number(gateShare.toFixed(4)),
        tasks: input.tasks,
        target: BATCH_TARGET_RATIO,
        // Fixture `pass` retains its measured-ratio semantics. Real mode cannot claim PASS unless
        // the complete qualification contract passes, including provenance and every KPI.
        pass: lane === 'real-agent' ? qualification.qualified : ratioVerdict,
        // A gate that dominates the wall time is a SHARDING question for the operator — recording
        // it never weakens the gate itself.
        gateShardingFlag: gateShare > 0.5,
        retiredSkillBaseline: input.retiredSkillBaseline ?? null,
        retiredSkillBaselineNote:
            input.retiredSkillBaseline === undefined || input.retiredSkillBaseline === null
                ? 'not measured: the skill-owned worktree path was retired by G76 1343 before this lane ran'
                : null,
        memberWorkMs: input.memberWorkMs,
        gateRuntimeMs: input.gateRuntimeMs ?? input.gateMs,
        gateMs: input.gateMsPerTask,
        maxWriters: input.maxWriters,
        provenance,
        lane,
        qualificationPass: lane === 'real-agent' ? qualification.qualified : null,
        linearLandings,
        qualification,
        kpis,
        repeatCommand: input.repeatCommand ?? null,
        workloadDigest: input.workloadDigest ?? null,
        provenanceDetails: input.provenanceDetails ?? [],
        rawMeasurements: input.rawMeasurements ?? [],
        measurementError: input.measurementError ?? null,
    };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function git(cwd: string, ...args: string[]): Promise<string> {
    const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) throw new Error(`git ${args.join(' ')}: ${err}`);
    return out.trim();
}

/**
 * Run the fixture once: open one lane per task, simulate the member's turn, then land each finished
 * lane through the queue. `maxWriters` bounds how many member turns overlap, which is exactly the
 * serial-vs-parallel difference this lane measures.
 */
async function runFixture(tasks: string[], maxWriters: number, memberWorkMs: number, gateMs: number) {
    const base = await mkdtemp(join(tmpdir(), 'spur-batch-perf-'));
    const repo = join(base, 'repo');
    await mkdir(join(repo, 'src'), { recursive: true });
    await writeFile(join(repo, 'src', 'seed.ts'), 'export const seed = 1;\n');
    await writeFile(join(repo, '.gitignore'), '.spur/\n');
    await git(repo, 'init', '-q', '-b', 'main');
    // Repo-local identity: `git rebase` rewrites commits and needs a committer identity; a bare CI
    // runner has no global git config, so `-c` on a single command does not cover the queue's rebase.
    await git(repo, 'config', 'user.email', 't@t');
    await git(repo, 'config', 'user.name', 't');
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-qm', 'init');
    const db = await createMigratedDb({ url: ':memory:' });
    // `drainOne`'s integrate claim is fenced on a live orchestrator claim with the same ownerEpoch;
    // without one every drain answers null and the lane measures zero gates while still "landing".
    await new ProjectClaimDao(db).claim(normalizeProjectPath(repo), 'orchestrator', 'batch-perf', 600_000);
    const lanes = new WorktreeLaneService({ projectPath: repo, laneRoot: join(base, 'lanes'), getDb: async () => db });
    const candidates: IntegrationCandidate[] = [];
    const memberIntervals: Array<[number, number]> = [];
    let gateTotalMs = 0;
    const queue = new FleetIntegrationQueue({
        baseBranch: 'main',
        lanes,
        getDb: async () => db,
        candidates: async () => candidates,
        runGate: async () => {
            const started = Date.now();
            await sleep(gateMs);
            gateTotalMs += Date.now() - started;
            return 'PASS';
        },
        featureOf: async () => 'G76',
        syncFeature: async () => undefined,
    });
    const windows = new Map<string, BatchTaskWindow>();
    const startedAll = Date.now();
    // Landings are serialized by design (one `integrate` claim) but they OVERLAP the remaining
    // members' work, exactly as the tick does in production: one chained promise per landing.
    let landing = Promise.resolve();
    let opening = Promise.resolve<Awaited<ReturnType<WorktreeLaneService['open']>>>(
        undefined as unknown as Awaited<ReturnType<WorktreeLaneService['open']>>,
    );
    const openLane = (wbs: string, attempt: number) => {
        const next = opening.then(() => lanes.open(wbs, attempt));
        opening = next;
        return next;
    };
    const landWhenFinished = (wbs: string): Promise<void> => {
        landing = landing.then(async () => {
            const outcome = await queue.drainOne(repo, { ownerEpoch: 1 });
            // A null drain is a refused claim, not a landing: failing loud keeps the receipt's gate
            // and landing counts honest.
            if (outcome === null) {
                throw new Error(`batch perf: ${wbs} integrate claim refused`);
            } else if (outcome.kind === 'landed') {
                const window = windows.get(outcome.wbs);
                if (window !== undefined) window.integratedAt = new Date().toISOString();
            } else {
                throw new Error(`batch perf: ${wbs} did not land (${outcome.kind})`);
            }
        });
        return landing;
    };
    try {
        // Dispatch in waves of `maxWriters`: with one writer the turns are strictly serial.
        for (let index = 0; index < tasks.length; index += maxWriters) {
            const wave = tasks.slice(index, index + maxWriters);
            await Promise.all(
                wave.map(async (wbs) => {
                    const attempt = 1;
                    const lane = await openLane(wbs, attempt);
                    const dispatchedAt = new Date().toISOString();
                    const memberStartedAt = Date.now();
                    await sleep(memberWorkMs);
                    const memberFinishedAt = Date.now();
                    memberIntervals.push([memberStartedAt, memberFinishedAt]);
                    await mkdir(join(lane.path, 'src'), { recursive: true });
                    await writeFile(join(lane.path, 'src', `${wbs}.ts`), `export const task${wbs} = ${wbs};\n`);
                    await git(lane.path, 'add', '-A');
                    await git(lane.path, 'commit', '-qm', `${wbs} work`);
                    candidates.push({ wbs, attempt });
                    windows.set(wbs, {
                        wbs,
                        dispatchedAt,
                        memberStartedAt: new Date(memberStartedAt).toISOString(),
                        memberFinishedAt: new Date(memberFinishedAt).toISOString(),
                        receiptAt: new Date().toISOString(),
                        integratedAt: new Date().toISOString(),
                    });
                    await landWhenFinished(wbs);
                }),
            );
        }
        await landing;
        const wallMs = Date.now() - startedAll;
        const merges = Number(await git(repo, 'rev-list', '--count', '--merges', 'HEAD'));
        return {
            wallMs,
            gateTotalMs,
            memberActiveMs: activeMemberWallMs(memberIntervals),
            windows: [...windows.values()].sort((a, b) => a.wbs.localeCompare(b.wbs)),
            merges,
        };
    } finally {
        await rm(base, { recursive: true, force: true });
    }
}

/**
 * Run the batch lane and write its receipt. Serial first (one writer), then parallel
 * (`maxWriters: 2`), so both runs share the fixture definition and the machine state.
 */
export interface RunBatchPerfOptions {
    memberWorkMs?: number;
    gateMs?: number;
    outDir?: string;
    realAgents?: boolean;
    agents?: readonly string[];
    trials?: number;
    repeatCommand?: string;
    workloadDigest?: string;
    keep?: boolean;
    runRealAgents?: BatchRealRunner;
}

function realBatchReceipt(
    options: RunBatchPerfOptions,
    tasks: readonly string[],
    repeatCommand: string | null,
    workloadDigest: string | null,
    measurementError: string,
): BatchPerfReceipt {
    const kpis = batchPerfKpis({
        totalWallMs: 0,
        nonModelMs: null,
        gatesRun: 0,
        landedTasks: 0,
        successfulTasks: 0,
        medianInputTokens: null,
    });
    return batchPerfReceipt({
        serialWallMs: 0,
        parallelWallMs: 0,
        gateMs: 0,
        gateRuntimeMs: null,
        tasks: [],
        memberWorkMs: 0,
        gateMsPerTask: 0,
        maxWriters: 0,
        provenance: 'real-agent',
        lane: 'real-agent',
        linearLandings: false,
        kpis,
        repeatCommand,
        workloadDigest,
        measurementError: `${measurementError}; tasks=${tasks.join(',')}; trials=${options.trials ?? 1}`,
    });
}

function completeGateExecutionAudit(executions: BatchGateExecution[] | null | undefined, landings: number): boolean {
    return (
        Array.isArray(executions) &&
        landings > 0 &&
        executions.filter((execution) => execution.exitCode === 0).length >= landings &&
        new Set(executions.map((execution) => execution.id)).size === executions.length &&
        executions.every(
            (execution) =>
                typeof execution.id === 'string' &&
                execution.id !== '' &&
                Array.isArray(execution.command) &&
                execution.command[0] === 'self' &&
                execution.command[1] === 'exec' &&
                ['check', 'check-full', 'check-feature'].includes(execution.command[2] ?? '') &&
                typeof execution.cwd === 'string' &&
                execution.cwd !== '' &&
                typeof execution.startedAt === 'string' &&
                Number.isFinite(Date.parse(execution.startedAt)) &&
                typeof execution.finishedAt === 'string' &&
                Number.isFinite(Date.parse(execution.finishedAt)) &&
                Date.parse(execution.finishedAt) >= Date.parse(execution.startedAt) &&
                execution.exitCode !== null &&
                Number.isInteger(execution.exitCode) &&
                execution.exitCode >= 0,
        )
    );
}

function aggregateRealMeasurements(
    output: BatchRealRunnerOutput,
    options: RunBatchPerfOptions,
    tasks: readonly string[],
    repeatCommand: string,
    workloadDigest: string,
): BatchPerfReceipt {
    const measurements = output.measurements;
    if (measurements.length === 0) {
        return realBatchReceipt(
            options,
            tasks,
            repeatCommand,
            workloadDigest,
            'real-agent runner returned no measurements',
        );
    }
    const serialWallMs = median(measurements.map((measurement) => measurement.serialWallMs));
    const parallelWallMs = median(measurements.map((measurement) => measurement.parallelWallMs));
    const parallelIntervals = measurements.map((measurement) => {
        const activeMs = acceptedAgentIntervalMs(
            measurement.parallelIntervals,
            measurement.parallelStartMs,
            measurement.parallelEndMs,
        );
        return activeMs !== null && activeMs <= measurement.parallelWallMs ? activeMs : null;
    });
    const nonModelMs = median(
        parallelIntervals
            .map((activeMs, index) => {
                const measurement = measurements[index];
                return activeMs === null || measurement === undefined
                    ? null
                    : Math.max(0, measurement.parallelWallMs - activeMs);
            })
            .filter((value): value is number => value !== null),
    );
    const allParallelTasks = measurements.flatMap((measurement) => measurement.parallelTasks);
    const tokenValues = allParallelTasks
        .map((task) => task.inputTokens)
        .filter(
            (value): value is number => value !== null && value !== undefined && Number.isFinite(value) && value > 0,
        );
    const expectedTokens = allParallelTasks.length;
    const medianInputTokens =
        tokenValues.length === expectedTokens && tokenValues.length > 0 ? median(tokenValues) : null;
    const parallelGates = measurements.flatMap((measurement) => measurement.parallelGates);
    const parallelLandedTasks = measurements.reduce((total, measurement) => total + measurement.parallelLandedTasks, 0);
    const completeGateEvidence =
        parallelLandedTasks > 0 &&
        parallelGates.length === parallelLandedTasks &&
        parallelGates.every(
            (gate) =>
                gate.status === 'PASS' &&
                gate.receiptPath !== null &&
                gate.treeHash !== null &&
                gate.startedAt !== null &&
                gate.finishedAt !== null &&
                Number.isFinite(gate.durationMs) &&
                (gate.durationMs ?? -1) >= 0,
        );
    const gateRuntimeMs = parallelGates.reduce((total, gate) => {
        const duration = gate.durationMs;
        return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? total + duration : total;
    }, 0);
    const completeExecutions = measurements.every(
        (measurement) =>
            completeGateExecutionAudit(measurement.serialGateExecutions, measurement.serialLandedTasks) &&
            completeGateExecutionAudit(measurement.parallelGateExecutions, measurement.parallelLandedTasks),
    );
    const fullGateCount = measurements.reduce(
        (total, measurement) => total + (measurement.parallelGateExecutions?.length ?? 0),
        0,
    );
    const kpis = batchPerfKpis({
        totalWallMs: parallelWallMs,
        nonModelMs: parallelIntervals.every((value) => value !== null) ? nonModelMs : null,
        gatesRun: completeGateEvidence && completeExecutions ? fullGateCount : 0,
        // A missing gate receipt is not zero gates: leave the ratio unmeasured so qualification
        // fails closed instead of certifying an incomplete real run.
        landedTasks: completeGateEvidence && completeExecutions ? parallelLandedTasks : 0,
        successfulTasks: parallelLandedTasks > 0 ? parallelLandedTasks : null,
        medianInputTokens,
    });
    const first = measurements[0];
    if (first === undefined) throw new Error('batch perf: aggregate received no measurements');
    const completeEvidence = measurements.every((measurement) => {
        const observed = measurement.provenance;
        const serialActiveMs = acceptedAgentIntervalMs(
            measurement.serialIntervals,
            measurement.serialStartMs,
            measurement.serialEndMs,
        );
        return (
            measurement.serialTasks.length === tasks.length &&
            measurement.parallelTasks.length === tasks.length &&
            new Set(measurement.serialTasks.map((task) => task.wbs)).size === tasks.length &&
            new Set(measurement.parallelTasks.map((task) => task.wbs)).size === tasks.length &&
            measurement.serialTasks.every((task) =>
                measurement.parallelTasks.some((other) => other.wbs === task.wbs),
            ) &&
            measurement.serialLandedTasks === tasks.length &&
            measurement.parallelLandedTasks === tasks.length &&
            measurement.serialIntervals?.length === tasks.length &&
            measurement.parallelIntervals?.length === tasks.length &&
            serialActiveMs !== null &&
            serialActiveMs > 0 &&
            serialActiveMs <= measurement.serialWallMs &&
            observed.agent === measurement.agent &&
            Boolean(observed.binary?.path && observed.binary.version) &&
            Boolean(observed.sourceTreeHash && observed.settingsDigest && observed.commandHashes.length > 0) &&
            typeof observed.model === 'string' &&
            observed.model !== '' &&
            measurement.serialTasks.length > 0 &&
            measurement.serialTasks.length === measurement.parallelTasks.length &&
            [...measurement.serialTasks, ...measurement.parallelTasks].every((task) => task.model === observed.model) &&
            output.provenance.some(
                (entry) =>
                    entry.agent === observed.agent &&
                    entry.binary?.path === observed.binary?.path &&
                    entry.binary?.version === observed.binary?.version &&
                    entry.sourceTreeHash === observed.sourceTreeHash &&
                    entry.settingsDigest === observed.settingsDigest &&
                    entry.model === observed.model,
            )
        );
    });
    return batchPerfReceipt({
        serialWallMs,
        parallelWallMs,
        gateMs: completeGateEvidence ? gateRuntimeMs : 0,
        gateRuntimeMs: completeGateEvidence ? gateRuntimeMs : null,
        tasks: first.parallelTasks,
        memberWorkMs: nonModelMs === null ? 0 : Math.max(0, parallelWallMs - nonModelMs),
        gateMsPerTask: completeGateEvidence && parallelLandedTasks > 0 ? gateRuntimeMs / parallelLandedTasks : 0,
        maxWriters: Math.max(...measurements.map((measurement) => measurement.maxWriters)),
        provenance: 'real-agent',
        lane: 'real-agent',
        linearLandings: measurements.every((measurement) => measurement.linearLandings),
        kpis,
        repeatCommand,
        workloadDigest,
        provenanceDetails: output.provenance,
        rawMeasurements: measurements,
        measurementError: completeEvidence
            ? null
            : 'installed-agent workload/native evidence or provenance is incomplete, or serial/parallel models differ',
    });
}

export async function runBatchPerf(options: RunBatchPerfOptions = {}): Promise<{
    receipt: BatchPerfReceipt;
    receiptPath: string;
    exitCode: number;
}> {
    const tasks = ['0601', '0602', '0603', '0604'];
    const outDir = options.outDir ?? process.cwd();
    const repeatCommand = options.repeatCommand ?? null;
    const workloadDigest = options.workloadDigest ?? null;
    if (options.realAgents === true) {
        const receipt =
            options.runRealAgents === undefined
                ? realBatchReceipt(
                      options,
                      tasks,
                      repeatCommand,
                      workloadDigest,
                      'real-agent mode was selected without the installed-agent runner',
                  )
                : await (async () => {
                      try {
                          const runner = options.runRealAgents;
                          if (runner === undefined) throw new Error('real-agent runner disappeared');
                          const digest = workloadDigest ?? batchFixtureDigest([...tasks], 0, 0);
                          const command = repeatCommand ?? 'fleet-e2e --perf --modes batch --real-agents';
                          const output = await runner({
                              tasks,
                              maxWriters: 2,
                              agents: options.agents ?? [],
                              trials: options.trials ?? 1,
                              workloadDigest: digest,
                              repeatCommand: command,
                              keep: options.keep,
                          });
                          return aggregateRealMeasurements(output, options, tasks, command, digest);
                      } catch (error) {
                          return realBatchReceipt(
                              options,
                              tasks,
                              repeatCommand,
                              workloadDigest,
                              `real-agent runner failed: ${error instanceof Error ? error.message : String(error)}`,
                          );
                      }
                  })();
        const receiptPath = join(
            outDir,
            'docs',
            'reports',
            `fleet-perf-batch-${receipt.generatedAt.slice(0, 10)}.json`,
        );
        mkdirSync(join(outDir, 'docs', 'reports'), { recursive: true });
        writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 4)}\n`);
        return { receipt, receiptPath, exitCode: receipt.qualificationPass === true ? 0 : 1 };
    }
    // Representative windows: a real pipeline turn is minutes, not milliseconds. At 2 s of member
    // work the fixture still spends >5% of its wall time in git + gate, so the ratio is conservative.
    const memberWorkMs = options.memberWorkMs ?? 2_000;
    const gateMs = options.gateMs ?? 120;
    const serial = await runFixture(tasks, 1, memberWorkMs, gateMs);
    const parallel = await runFixture(tasks, 2, memberWorkMs, gateMs);
    const receipt = batchPerfReceipt({
        serialWallMs: serial.wallMs,
        parallelWallMs: parallel.wallMs,
        gateMs: parallel.gateTotalMs,
        tasks: parallel.windows,
        memberWorkMs,
        gateMsPerTask: gateMs,
        maxWriters: 2,
        // 1555 R13: an explicit fixture provenance, and the landings this run actually produced.
        provenance: 'fixture',
        linearLandings: serial.merges === 0 && parallel.merges === 0,
        // G82 1550 R3: the fixture measures the ORCHESTRATION share (everything that is not a member
        // turn) and the gates it actually ran. Token counts come from a real-agent run, so the
        // deterministic lane records them as unmeasured rather than inventing a number.
        kpis: batchPerfKpis({
            totalWallMs: parallel.wallMs,
            nonModelMs: Math.max(0, parallel.wallMs - parallel.memberActiveMs),
            // One integration gate per landed task in this fixture (the queue gates each rebase).
            gatesRun: parallel.windows.length,
            landedTasks: parallel.windows.length,
            successfulTasks: parallel.windows.length,
        }),
        lane: 'deterministic-fixture',
        repeatCommand,
        workloadDigest,
    });
    // The fixture proves itself: a merge commit would mean the landing bypassed ff-only.
    const linear = serial.merges === 0 && parallel.merges === 0;
    // `outDir` keeps the TEST off the tracked report: a test must not rewrite a committed receipt.
    const receiptPath = join(outDir, 'docs', 'reports', `fleet-perf-batch-${receipt.generatedAt.slice(0, 10)}.json`);
    mkdirSync(join(outDir, 'docs', 'reports'), { recursive: true });
    writeFileSync(receiptPath, `${JSON.stringify({ ...receipt, linearLandings: linear }, null, 4)}\n`);
    // A failing ratio is reported, not asserted away: the lane exits 0 when it MEASURED, and the
    // receipt carries the verdict. 1555 R13: this lane is a DETERMINISTIC FIXTURE, so its receipt is
    // `qualified: false` by construction — a fixture measurement can never certify the real-agent KPI
    // gate, and only a real-agent run missing evidence turns a non-zero exit.
    return { receipt, receiptPath, exitCode: linear ? 0 : 1 };
}

export interface ConvergencePerfReport {
    schemaVersion: 1;
    generatedAt: string;
    lane: 'deterministic-fixture';
    workloadDigest: string;
    memberWorkMs: number;
    gateMs: number;
    pairs: number;
    trials: Array<{
        pair: number;
        oldSerialMs: number;
        newSerialMs: number;
        parallelMs: number;
        gates: number;
        landings: number;
    }>;
    medians: {
        oldSerialP50Ms: number;
        newSerialP50Ms: number;
        parallelP50Ms: number;
    };
    ratios: {
        serialVsOld: number;
        parallelVsNewSerial: number;
    };
    pass: boolean;
}

async function runForegroundFixture(
    tasks: readonly string[],
    maxWriters: number,
    memberWorkMs: number,
    gateMs: number,
): Promise<{ wallMs: number; gates: number; landings: number }> {
    const base = await mkdtemp(join(tmpdir(), 'spur-fg-perf-'));
    const repo = join(base, 'repo');
    await mkdir(repo, { recursive: true });
    await git(repo, 'init', '-b', 'main');
    await writeFile(join(repo, 'README.md'), 'seed\n');
    await git(repo, 'config', 'user.email', 't@example.com');
    await git(repo, 'config', 'user.name', 't');
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-qm', 'init');
    const db = await createMigratedDb({ url: ':memory:' });
    // Same fence as the batch lane: the integrate claim needs a live orchestrator claim at epoch 1.
    await new ProjectClaimDao(db).claim(normalizeProjectPath(repo), 'orchestrator', 'batch-perf', 600_000);
    const lanes = new WorktreeLaneService({ projectPath: repo, laneRoot: join(base, 'lanes'), getDb: async () => db });
    const candidates: IntegrationCandidate[] = [];
    let gates = 0;
    let landings = 0;
    const queue = new FleetIntegrationQueue({
        baseBranch: 'main',
        lanes,
        getDb: async () => db,
        candidates: async () => candidates,
        runGate: async () => {
            gates += 1;
            await sleep(gateMs);
            return 'PASS';
        },
        featureOf: async () => 'G81',
        syncFeature: async () => undefined,
    });
    let landing = Promise.resolve();
    let opening = Promise.resolve<Awaited<ReturnType<WorktreeLaneService['open']>>>(
        undefined as unknown as Awaited<ReturnType<WorktreeLaneService['open']>>,
    );
    const openLane = (wbs: string, attempt: number) => {
        const next = opening.then(() => lanes.open(wbs, attempt));
        opening = next;
        return next;
    };
    const land = (wbs: string) => {
        landing = landing.then(async () => {
            const outcome = await queue.drainOne(repo, { ownerEpoch: 1 });
            if (outcome === null) throw new Error(`foreground perf: ${wbs} integrate claim refused`);
            else if (outcome.kind === 'landed') landings += 1;
            else throw new Error(`foreground perf: ${wbs} did not land (${outcome.kind})`);
        });
        return landing;
    };
    const started = Date.now();
    try {
        const res = await runForegroundBatch(
            { orderedTaskIds: tasks, maxWriters, executor: 'host', batchId: `fg-perf-${maxWriters}` },
            {
                listTasks: async () => tasks.map((wbs) => ({ wbs, status: 'todo', dependencies: [] })),
                dispatchTask: async (wbs) => {
                    const attempt = 1;
                    const lane = await openLane(wbs, attempt);
                    await sleep(memberWorkMs);
                    await mkdir(join(lane.path, 'src'), { recursive: true });
                    await writeFile(join(lane.path, 'src', `${wbs}.ts`), `export const t${wbs} = ${wbs};\n`);
                    await git(lane.path, 'add', '-A');
                    await git(lane.path, 'commit', '-qm', `${wbs} work`);
                    candidates.push({ wbs, attempt });
                    await land(wbs);
                    return { wbs, status: 'done' };
                },
            },
        );
        if (res.end !== 'completed') throw new Error(`foreground perf ended ${res.end}`);
        await landing;
        return { wallMs: Date.now() - started, gates, landings };
    } finally {
        await db.close();
        await rm(base, { recursive: true, force: true });
    }
}

function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.5) - 1] ?? 0;
}

/** Paired actual-loop convergence perf proof (G81 1514 R3/AC1). */
export async function runForegroundConvergencePerf(
    options: { memberWorkMs?: number; gateMs?: number; pairs?: number; outPath?: string } = {},
): Promise<ConvergencePerfReport> {
    const memberWorkMs = options.memberWorkMs ?? 1_500;
    const gateMs = options.gateMs ?? 80;
    const pairs = options.pairs ?? 3;
    const tasks = ['0601', '0602', '0603', '0604'];
    const trials: ConvergencePerfReport['trials'] = [];
    for (let pair = 0; pair < pairs; pair++) {
        const oldS = await runFixture(tasks, 1, memberWorkMs, gateMs);
        const newS = await runForegroundFixture(tasks, 1, memberWorkMs, gateMs);
        const par = await runForegroundFixture(tasks, 2, memberWorkMs, gateMs);
        trials.push({
            pair,
            oldSerialMs: oldS.wallMs,
            newSerialMs: newS.wallMs,
            parallelMs: par.wallMs,
            gates: newS.gates + par.gates,
            landings: newS.landings + par.landings,
        });
    }
    const oldSerialP50Ms = median(trials.map((t) => t.oldSerialMs));
    const newSerialP50Ms = median(trials.map((t) => t.newSerialMs));
    const parallelP50Ms = median(trials.map((t) => t.parallelMs));
    const serialVsOld = oldSerialP50Ms > 0 ? Math.round((newSerialP50Ms / oldSerialP50Ms) * 10_000) / 10_000 : 1;
    const parallelVsNewSerial = newSerialP50Ms > 0 ? Math.round((parallelP50Ms / newSerialP50Ms) * 10_000) / 10_000 : 1;
    const report: ConvergencePerfReport = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        lane: 'deterministic-fixture',
        workloadDigest: batchFixtureDigest(tasks, memberWorkMs, gateMs),
        memberWorkMs,
        gateMs,
        pairs,
        trials,
        medians: { oldSerialP50Ms, newSerialP50Ms, parallelP50Ms },
        ratios: { serialVsOld, parallelVsNewSerial },
        pass: serialVsOld <= 1.05 && parallelVsNewSerial <= 0.6,
    };
    const outPath = options.outPath ?? join(process.cwd(), 'docs', 'reports', 'g81-batch-convergence-perf.json');
    mkdirSync(join(outPath, '..'), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 4)}\n`);
    return report;
}

/** A stable digest of the fixture definition, so two receipts can be compared meaningfully. */
export function batchFixtureDigest(tasks: string[], memberWorkMs: number, gateMs: number): string {
    return `sha256:${createHash('sha256')
        .update(`${tasks.join(',')}|${memberWorkMs}|${gateMs}`)
        .digest('hex')}`;
}
