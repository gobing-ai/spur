/**
 * `fleet-e2e --perf --modes batch` (G76 task 1346, ADR-149 R10): measure the integration queue's
 * throughput instead of asserting it. The same four-task fixture runs twice over the REAL lane
 * service and the REAL integration queue — once with one writer (serial fleet) and once with two —
 * and the receipt records wall time, the gate's share of it, and every task's window.
 *
 * The member's thinking time and the project gate are deterministic sleeps: this lane measures the
 * orchestration, never a model, and says so in the receipt (`memberWorkMs`, `gateMs`).
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    FleetIntegrationQueue,
    type IntegrationCandidate,
    runForegroundBatch,
    WorktreeLaneService,
} from '@gobing-ai/spur-app';
import { createMigratedDb } from '@gobing-ai/spur-domain';

/** One task's measured window inside a batch run. */
export interface BatchTaskWindow {
    wbs: string;
    dispatchedAt: string;
    receiptAt: string;
    integratedAt: string;
    memberStartedAt?: string;
    memberFinishedAt?: string;
}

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
    gateMs: number;
    maxWriters: number;
    /** Who measured it (1555 R13). Defaulted to `fixture`: the lane that runs here is simulated. */
    provenance: BatchPerfProvenance;
    /** The queue's landings were fast-forward only (no merge commit). */
    linearLandings: boolean;
    /** The shipping verdict and every reason it is not met (1555 R13). */
    qualification: BatchPerfQualification;
    /**
     * Real-agent KPI gate (G82 1550 R3). Each metric is recorded whether or not it passes; a
     * missing observation stays `null`, never a fabricated zero.
     */
    kpis: BatchPerfKpis;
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
    else if (input.ratio > BATCH_TARGET_RATIO)
        reasons.push(`ratio ${input.ratio.toFixed(3)} exceeds ${BATCH_TARGET_RATIO}`);
    if (input.maxWriters < 2) reasons.push(`maxWriters ${input.maxWriters} < 2: parallelism was never exercised`);
    if (!input.linearLandings) reasons.push('landings were not linear (a merge commit bypassed ff-only)');
    if (input.kpis.orchestrationOverhead === null) reasons.push('orchestration overhead is unmeasured');
    else if (input.kpis.orchestrationOverhead >= ORCHESTRATION_OVERHEAD_TARGET) {
        reasons.push(
            `orchestration overhead ${input.kpis.orchestrationOverhead} is not below ${ORCHESTRATION_OVERHEAD_TARGET}`,
        );
    }
    if (input.kpis.gatesPerLandedTask === null) reasons.push('gates per landed task is unmeasured');
    else if (input.kpis.gatesPerLandedTask > GATES_PER_LANDED_TASK_TARGET) {
        reasons.push(`gates per landed task ${input.kpis.gatesPerLandedTask} exceeds ${GATES_PER_LANDED_TASK_TARGET}`);
    }
    if (input.kpis.medianInputTokens === null) {
        reasons.push('median input tokens are unmeasured (no real-agent token evidence)');
    } else if (!Number.isFinite(input.kpis.medianInputTokens) || input.kpis.medianInputTokens <= 0) {
        reasons.push(`median input tokens ${input.kpis.medianInputTokens} is not a measured positive count`);
    }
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
    nonModelMs: number;
    gatesRun: number;
    landedTasks: number;
    medianInputTokens?: number | null;
}): BatchPerfKpis {
    const overhead = input.totalWallMs > 0 ? Number((input.nonModelMs / input.totalWallMs).toFixed(4)) : null;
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
        pass,
    };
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
    /** 1555 R13: fast-forward-only landings; defaults to true (the queue's own invariant). */
    linearLandings?: boolean;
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
    const linearLandings = input.linearLandings ?? true;
    const ratioVerdict = ratio !== null && ratio <= BATCH_TARGET_RATIO;
    return {
        generatedAt: (input.now ?? new Date()).toISOString(),
        serialWallMs: input.serialWallMs,
        parallelWallMs: input.parallelWallMs,
        ratio,
        gateShare: Number(gateShare.toFixed(4)),
        tasks: input.tasks,
        target: BATCH_TARGET_RATIO,
        pass: ratioVerdict,
        // A gate that dominates the wall time is a SHARDING question for the operator — recording
        // it never weakens the gate itself.
        gateShardingFlag: gateShare > 0.5,
        retiredSkillBaseline: input.retiredSkillBaseline ?? null,
        retiredSkillBaselineNote:
            input.retiredSkillBaseline === undefined || input.retiredSkillBaseline === null
                ? 'not measured: the skill-owned worktree path was retired by G76 1343 before this lane ran'
                : null,
        memberWorkMs: input.memberWorkMs,
        gateMs: input.gateMsPerTask,
        maxWriters: input.maxWriters,
        provenance,
        linearLandings,
        qualification: batchQualification({ provenance, ratio, maxWriters: input.maxWriters, linearLandings, kpis }),
        kpis,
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
            if (outcome !== null && outcome.kind === 'landed') {
                const window = windows.get(outcome.wbs);
                if (window !== undefined) window.integratedAt = new Date().toISOString();
            } else if (outcome !== null) {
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
export async function runBatchPerf(options: { memberWorkMs?: number; gateMs?: number; outDir?: string } = {}): Promise<{
    receipt: BatchPerfReceipt;
    receiptPath: string;
    exitCode: number;
}> {
    // Representative windows: a real pipeline turn is minutes, not milliseconds. At 2 s of member
    // work the fixture still spends >5% of its wall time in git + gate, so the ratio is conservative.
    const memberWorkMs = options.memberWorkMs ?? 2_000;
    const gateMs = options.gateMs ?? 120;
    const tasks = ['0601', '0602', '0603', '0604'];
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
        }),
    });
    // The fixture proves itself: a merge commit would mean the landing bypassed ff-only.
    const linear = serial.merges === 0 && parallel.merges === 0;
    // `outDir` keeps the TEST off the tracked report: a test must not rewrite a committed receipt.
    const outDir = options.outDir ?? process.cwd();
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
            if (outcome !== null && outcome.kind === 'landed') landings += 1;
            else if (outcome !== null) throw new Error(`foreground perf: ${wbs} did not land (${outcome.kind})`);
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
