/**
 * a2a-serve-e2e — prove `spur self serve` speaks A2A, driven by the unmodified `a2a` CLI (feature G9,
 * task 1336 R7; design `a2a-member-transport` §3.5).
 *
 * Usage: bun scripts/spur-dev.ts a2a-serve-e2e [--keep]
 *
 * One scratch project is scaffolded under `$TMPDIR` with a declared fleet member (`agent.fleet`
 * WITHOUT `enabled: true`, so nothing autostarts), `spur self serve` is started on a free port with the
 * A2A listener on, and the operator-installed `a2a` binary is the only client: `card get`,
 * `send --async`, `task get`, `task cancel`. Every step records its command, exit code, observed
 * evidence and the requirement it proves, and the run writes
 * `docs/reports/a2a-serve-e2e-receipt.json` (stable name, overwritten each run).
 *
 * The member's own run is NOT executed here — that is the two-install proof (task 1337). To still
 * exercise the receipt→state projection end to end, the `completed` step seeds one `coordination_runs`
 * row and one inbox reply in the scratch project's own database (the same rows a member loop writes)
 * and then reads the task back over HTTP with the CLI.
 *
 * Determinism: bounded polling of real HTTP state, no wall-clock assertions. Exit 0 = every step
 * passed, 1 = at least one failed, 2 = a precondition (the `a2a` binary) is missing.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { type Subprocess, spawn } from 'bun';
import {
    asRecord,
    freePort,
    jsonOf,
    scaffoldMinimalProject,
    waitForHealth as waitForServerHealth,
} from '../lib/e2e-harness';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const CLI = join(REPO_ROOT, 'apps/cli/src/index.ts');
const RECEIPT = join(REPO_ROOT, 'docs/reports/a2a-serve-e2e-receipt.json');
/** 1656 R5: pinned-upstream interop artifact (repeatable, secrets redacted). */
const INTEROP_ARTIFACT = join(REPO_ROOT, 'docs/reports/1656-a2a-cli-interop.json');
const TOKEN = 'a2a-e2e-token-1234';
const AUTH_ENV = 'SPUR_A2A_TOKEN';
const MEMBER_LOCAL = 'coder';

type StepStatus = 'passed' | 'failed' | 'skipped';

interface StepRow {
    step: string;
    requirement: string;
    command: string;
    exitCode: number;
    status: StepStatus;
    evidence: string;
}

const SUPPORTED_REAL_EXECUTORS = new Set(['codex', 'claude']);

export interface RealAgentPrereqResult {
    ok: boolean;
    reason?: string;
    a2aCliVersion?: string;
    executorVersion?: string;
    bunVersion?: string;
}

export interface MemberLoopHandle {
    stop(): Promise<void>;
    waitForDrainPass(timeoutMs?: number): Promise<void>;
    pauseClaimGate(): void;
    releaseClaimGate(): void;
}

export interface A2aServeE2eDeps {
    runCmd: (cmd: string[], cwd?: string) => Promise<{ code: number; out: string }>;
    startServeFn: (
        dir: string,
        port: number,
        enabled: boolean,
        gatewayPort?: number,
    ) => Subprocess<'ignore', 'pipe', 'pipe'>;
    waitForHealthFn: (port: number, budgetMs?: number) => Promise<boolean>;
    startMemberLoopFn: (opts: { scratchDir: string; member: string; executor: string }) => Promise<MemberLoopHandle>;
}

/** Validate installed prerequisites for `--real-agent <executor>`; never falls back to stub. */
export async function validateRealAgentPrereqs(
    executor: string,
    runCmd: (cmd: string[], cwd?: string) => Promise<{ code: number; out: string }> = run,
): Promise<RealAgentPrereqResult> {
    if (!SUPPORTED_REAL_EXECUTORS.has(executor)) {
        return { ok: false, reason: `unsupported --real-agent executor "${executor}" (expected codex or claude)` };
    }
    const a2aProbe = await runCmd([a2aCli.bin, '--version']);
    if (a2aProbe.code !== 0) {
        return { ok: false, reason: 'the `a2a` CLI is not on PATH (a2a-cli >= 0.4.0 is a prerequisite)' };
    }
    const execProbe = await runCmd([executor, '--version']);
    if (execProbe.code !== 0) {
        return { ok: false, reason: `the \`${executor}\` CLI is not on PATH or failed --version` };
    }
    const bunProbe = await runCmd(['bun', '--version']);
    if (bunProbe.code !== 0) {
        return { ok: false, reason: 'the `bun` runtime is not on PATH' };
    }
    return {
        ok: true,
        a2aCliVersion: a2aProbe.out.split('\n')[0] ?? '',
        executorVersion: execProbe.out.split('\n')[0] ?? '',
        bunVersion: bunProbe.out.split('\n')[0] ?? '',
    };
}

/** Assert duplicate replay returned the same task ID with exactly 1 DB request and 1 run row. */
export function assertReplayCounts(input: {
    requestCount: number;
    runCount: number;
    taskId: string;
    replayId: string;
}): void {
    if (input.replayId !== input.taskId) {
        throw new Error(`replayId=${input.replayId} did not match original taskId=${input.taskId}`);
    }
    if (input.requestCount !== 1) {
        throw new Error(`expected requestCount=1 after replay, got requestCount=${input.requestCount}`);
    }
    if (input.runCount !== 1) {
        throw new Error(`expected runCount=1 after replay, got runCount=${input.runCount}`);
    }
}

/** Extract non-empty artifact text from a completed task payload, or return null if missing. */
export function assertArtifactPresent(payload: unknown): string | null {
    const task = taskOf(payload);
    const artifacts = Array.isArray(task?.artifacts) ? task.artifacts : [];
    const parts = asRecord(artifacts[0])?.parts;
    const text = asRecord(Array.isArray(parts) ? parts[0] : null)?.text;
    if (typeof text !== 'string' || text.trim() === '') return null;
    return text.trim();
}

/**
 * 1656 R5: which `a2a` binary and credential mode the run uses. Defaults keep the operator's
 * PATH binary and `--auth Bearer`; `--a2a-bin` selects the pinned upstream release binary and
 * `--credential-helper` switches every call to the Bazel credential-helper protocol (the helper
 * reads its synthetic bearer from `A2A_E2E_CREDENTIAL` in the child env — never argv).
 */
const a2aCli: { bin: string; authArgs: string[]; extraEnv: Record<string, string> } = {
    bin: 'a2a',
    authArgs: ['--auth', `Bearer ${TOKEN}`],
    extraEnv: {},
};

/** Run one command, capturing stdout+stderr; never throws (a failure is a row). */
async function run(cmd: string[], cwd?: string): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(cmd, {
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...getEnvVars(), ...a2aCli.extraEnv },
        ...(cwd ? { cwd } : {}),
    });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const code = await proc.exited;
    return { code, out: `${out}${err}`.trim() };
}

/** `send` wraps the task (`{task}`); `task get`/`task cancel` also answer with `{task}` on this CLI. */
function taskOf(payload: unknown): Record<string, unknown> | null {
    const record = asRecord(payload);
    if (record === null) return null;
    return asRecord(record.task) ?? record;
}

function stateOf(payload: unknown): string {
    const task = taskOf(payload);
    const status = asRecord(task?.status);
    return typeof status?.state === 'string' ? status.state : '';
}

/** Poll `/api/health` until the server answers or the budget runs out. */
function waitForHealth(port: number, budgetMs = 30_000): Promise<boolean> {
    return waitForServerHealth(port, { budgetMs, intervalMs: 250 });
}

/** Scaffold the scratch project: a declared member, planning folders, nothing autostarted. */
function scaffold(dir: string, executor = 'claude'): void {
    scaffoldMinimalProject(dir, 'a2a-e2e', [
        'agent:',
        '  fleet:',
        '    strategy: rest',
        '    members:',
        `      - id: ${MEMBER_LOCAL}`,
        `        executor: ${executor}`,
    ]);
}

/** Start `spur self serve` for the scratch project with the A2A listener on (or off). */
function startServe(
    dir: string,
    port: number,
    enabled: boolean,
    gatewayPort?: number,
): Subprocess<'ignore', 'pipe', 'pipe'> {
    return spawn({
        cmd: ['bun', CLI, 'self', 'serve', '--port', String(port), '--host', '127.0.0.1', '--no-open'],
        cwd: dir,
        stdout: 'pipe',
        stderr: 'pipe',
        env: {
            ...getEnvVars(),
            // Keep throwaway e2e serve roots out of the operator's real ~/.config/spur/projects.json.
            SPUR_PROJECTS_FILE: join(dir, 'projects.json'),
            SPUR_SLASH_COMMANDS_FILE: join(dir, 'slash_commands.json'),
            ...(gatewayPort !== undefined ? { SPUR_GATEWAY_PORT: String(gatewayPort) } : {}),
            ...(enabled
                ? { SPUR_A2A_ENABLED: '1', SPUR_AUTH_TOKEN_ENV: AUTH_ENV, [AUTH_ENV]: TOKEN }
                : { SPUR_A2A_ENABLED: '0' }),
        },
    });
}

function startGatewayProxy(gatewayPort: number, targetPort: number, slug: string): ReturnType<typeof Bun.serve> {
    const prefix = `/${slug.toLowerCase()}`;
    return Bun.serve({
        port: gatewayPort,
        hostname: '127.0.0.1',
        async fetch(req) {
            const url = new URL(req.url);
            const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) || '/' : url.pathname;
            const upstream = new URL(`${path}${url.search}`, `http://127.0.0.1:${targetPort}`);
            const headers = new Headers(req.headers);
            headers.set('x-forwarded-host', `127.0.0.1:${gatewayPort}`);
            headers.set('x-forwarded-prefix', prefix);
            const upstreamRes = await fetch(upstream.toString(), {
                method: req.method,
                headers,
                body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
            });
            const resHeaders = new Headers(upstreamRes.headers);
            resHeaders.delete('content-encoding');
            resHeaders.delete('content-length');
            return new Response(upstreamRes.body, {
                status: upstreamRes.status,
                statusText: upstreamRes.statusText,
                headers: resHeaders,
            });
        },
    });
}

/** Seed a finished member run + its reply, the two rows a real member loop writes. */
async function seedCompletedRun(dir: string, taskId: string, answer: string): Promise<string> {
    const { createMigratedDb, CoordinationRunDao, InboxDao } = await import('@gobing-ai/spur-domain');
    const { InboxService } = await import('@gobing-ai/spur-app');
    const db = await createMigratedDb({ url: join(dir, '.spur', 'spur.db') });
    const message = await new InboxDao(db).get(taskId);
    if (message === null) throw new Error(`seeded task ${taskId} is not in the scratch inbox`);
    const runs = new CoordinationRunDao(db);
    const runId = `e2e-${taskId}`;
    await runs.insertStart({
        specId: message.toId,
        agentKind: 'claude',
        processId: null,
        runId,
        generation: 1,
        startedAt: new Date().toISOString(),
        messageIds: [taskId],
    });
    await runs.updateExit(runId, 'exited', new Date().toISOString(), '[]', {
        messageIds: [taskId],
        outcome: 'run-exit-only',
    });
    await new InboxService({ getDb: async () => db }).reply(taskId, message.toId, answer);
    await db.close?.();
    return runId;
}

function record(
    rows: StepRow[],
    step: string,
    requirement: string,
    command: string,
    exitCode: number,
    passed: boolean,
    evidence: string,
): void {
    rows.push({
        step,
        requirement,
        command,
        exitCode,
        status: passed ? 'passed' : 'failed',
        evidence: evidence.replaceAll(TOKEN, '[REDACTED]').slice(0, 2000),
    });
}

function parseCliOption(args: string[], flag: string): string | undefined {
    const idx = args.indexOf(flag);
    if (idx === -1 || idx + 1 >= args.length) return undefined;
    return args[idx + 1];
}

async function startRealMemberLoop(opts: {
    scratchDir: string;
    member: string;
    executor: string;
}): Promise<MemberLoopHandle> {
    const { A2aMemberTransport, DeliveryReconciler, FleetService, runAgentLoopCore } = await import(
        '@gobing-ai/spur-app'
    );
    const { loadSpurConfig } = await import('@gobing-ai/spur-config/loader');
    const { createCliContext } = await import('../../apps/cli/src/context');
    const { drainIntoPrompt, makeFleetRuntime, projectCardRefs, settleClaimedMessages } = await import(
        '../../apps/cli/src/commands/agent/shared'
    );
    const { attachSystemEventLedger } = await import('../../apps/cli/src/system-event-ledger');

    const loaded = await loadSpurConfig(opts.scratchDir);
    const context = await createCliContext({
        cwd: opts.scratchDir,
        ...(loaded !== null ? { spurConfig: loaded, agentConfig: loaded.agent } : {}),
        output: {
            write: () => undefined,
            error: (msg: string) => console.error(`[cli-ctx] ${msg}`),
        },
    });
    const fleet = new FleetService({
        cwd: context.cwd,
        fs: context.fs,
        spurConfig: await context.loadAgentConfig(context.cwd),
        roles: context.agentRoles,
        openDb: () => context.getDb(),
    });

    let gatePaused = false;
    let releaseGateFn: (() => void) | null = null;
    let inDrain = false;
    const idleWaiters: Array<() => void> = [];
    let drainPasses = 0;
    const passWaiters: Array<() => void> = [];

    const controller = new AbortController();

    const loopPromise = runAgentLoopCore(
        {
            cwd: context.cwd,
            getDb: () => context.getDb(),
            write: () => undefined,
            error: (msg: string) => console.error(`[member-loop] ${msg}`),
            agentService: (bus) => context.agentService({ events: bus }),
            fleet,
            makeStrategyRuntime: (emitPhase) => makeFleetRuntime(context, emitPhase),
            listAgentSpecs: () => fleet.listAgentSpecs(),
            reconciler: new DeliveryReconciler(context),
            drain: async (drainFlags) => {
                if (gatePaused) {
                    inDrain = false;
                    for (const fn of idleWaiters.splice(0)) fn();
                    await new Promise<void>((res) => {
                        releaseGateFn = res;
                    });
                }
                inDrain = true;
                try {
                    return await drainIntoPrompt(undefined, context, { ...drainFlags, drain: true });
                } finally {
                    inDrain = false;
                    drainPasses++;
                    for (const fn of passWaiters.splice(0)) fn();
                    for (const fn of idleWaiters.splice(0)) fn();
                }
            },
            settle: (claimed, outcome) => settleClaimedMessages(context, claimed, outcome),
            attachLedger: (bus) => attachSystemEventLedger(bus, context),
            a2aTurn: async (claimed, options) => {
                const declared = (await fleet.listFleetMembers()).find((c) => c.instanceId === opts.member);
                if (declared?.a2a === undefined && declared?.project === undefined) {
                    return claimed.map((claim) => ({
                        state: 'TASK_STATE_FAILED' as const,
                        messageId: claim.id,
                        metadata: { reason: `member "${opts.member}" has no A2A declaration` },
                    }));
                }
                return new A2aMemberTransport({
                    cwd: context.cwd,
                    getDb: () => context.getDb(),
                    env: context.env,
                    cardRefs: projectCardRefs(context),
                }).runClaimed(declared, claimed, options);
            },
            memberSession: {
                executors: context.agentConfig?.executors ?? [],
                env: context.env,
                getDb: () => context.getDb(),
                warn: (msg: string) => console.error(`[member-session] ${msg}`),
            },
        },
        {
            recipient: opts.member,
            pollMs: 200,
            flags: { spec: opts.member, poll: '200', agent: opts.executor },
            runtime: { signal: controller.signal },
        },
    );

    return {
        pauseClaimGate: () => {
            gatePaused = true;
        },
        releaseClaimGate: () => {
            gatePaused = false;
            releaseGateFn?.();
            releaseGateFn = null;
        },
        waitForDrainPass: async (timeoutMs = 5_000) => {
            const target = drainPasses + 1;
            if (drainPasses >= target) return;
            await new Promise<void>((res) => {
                const timer = setTimeout(res, timeoutMs);
                const check = () => {
                    if (drainPasses >= target) {
                        clearTimeout(timer);
                        res();
                    } else {
                        passWaiters.push(check);
                    }
                };
                passWaiters.push(check);
            });
        },
        stop: async () => {
            gatePaused = false;
            releaseGateFn?.();
            releaseGateFn = null;
            controller.abort();
            await loopPromise.catch(() => 0);
            if (inDrain) {
                await new Promise<void>((res) => {
                    const timer = setTimeout(res, 2_000);
                    idleWaiters.push(() => {
                        clearTimeout(timer);
                        res();
                    });
                });
            }
        },
    };
}

async function queryDbCounts(
    dir: string,
    requestKey: string,
    taskId: string,
): Promise<{ requestCount: number; runCount: number; runIds: string[]; agentKinds: string[] }> {
    const { createMigratedDb, CoordinationRunDao, InboxDao } = await import('@gobing-ai/spur-domain');
    const db = await createMigratedDb({ url: join(dir, '.spur', 'spur.db') });
    try {
        const msg = await new InboxDao(db).findByRequestKey(requestKey);
        const runs = await new CoordinationRunDao(db).listByMessageId(taskId);
        return {
            requestCount: msg === null ? 0 : 1,
            runCount: runs.length,
            runIds: runs.map((r) => r.run_id),
            agentKinds: runs.map((r) => r.agent_kind),
        };
    } finally {
        await db.close?.();
    }
}

async function pollTaskTerminal(
    runCmd: A2aServeE2eDeps['runCmd'],
    cardPath: string,
    taskId: string,
    budgetMs = 600_000,
): Promise<{ code: number; out: string; state: string; payload: unknown }> {
    const deadline = Date.now() + budgetMs;
    let last = { code: 1, out: '', state: '', payload: null as unknown };
    while (Date.now() < deadline) {
        const res = await runCmd([a2aCli.bin, '-a', cardPath, ...a2aCli.authArgs, 'task', 'get', taskId, '-o', 'json']);
        const payload = jsonOf(res.out);
        const state = stateOf(payload);
        last = { code: res.code, out: res.out, state, payload };
        if (
            state === 'TASK_STATE_COMPLETED' ||
            state === 'TASK_STATE_FAILED' ||
            state === 'TASK_STATE_CANCELED' ||
            state === 'TASK_STATE_REJECTED'
        ) {
            return last;
        }
        await Bun.sleep(400);
    }
    return last;
}

async function runRealAgentServeE2e(
    executor: string,
    outDir: string,
    keep: boolean,
    deps: A2aServeE2eDeps,
): Promise<number> {
    const prereq = await validateRealAgentPrereqs(executor, deps.runCmd);
    if (!prereq.ok) {
        console.error(`a2a-serve-e2e --real-agent ${executor}: ${prereq.reason}`);
        return 2;
    }

    const gitHead = await deps.runCmd(['git', 'rev-parse', 'HEAD'], REPO_ROOT);
    const scratch = mkdtempSync(join(tmpdir(), 'spur-a2a-real-e2e-'));
    scaffold(scratch, executor);
    writeFileSync(join(scratch, 'README.md'), '# G81 Real-Agent A2A Scratch\n');
    await deps.runCmd(['git', 'init'], scratch);
    await deps.runCmd(['git', 'config', 'user.email', 'e2e@example.com'], scratch);
    await deps.runCmd(['git', 'config', 'user.name', 'Spur E2E'], scratch);
    await deps.runCmd(['git', 'add', '.'], scratch);
    await deps.runCmd(['git', 'commit', '-m', 'chore: init scratch'], scratch);

    const port = await freePort();
    const gatewayPort = await freePort();
    const slug = basename(scratch);
    const member = `${slug}-${MEMBER_LOCAL}`;
    const root = `http://127.0.0.1:${port}`;
    const cardPath = `${root}/a2a/members/${member}/.well-known/agent-card.json`;
    const rows: StepRow[] = [];
    const timingsMs: Record<string, number> = {};
    const ids: Record<string, string | string[]> = {};
    const dbCounts: Record<string, number> = {};

    let serve: Subprocess<'ignore', 'pipe', 'pipe'> | undefined;
    let gatewayProxy: ReturnType<typeof Bun.serve> | undefined;
    let loop: MemberLoopHandle | undefined;
    let failed = false;

    try {
        gatewayProxy = startGatewayProxy(gatewayPort, port, slug);
        serve = deps.startServeFn(scratch, port, true, gatewayPort);
        const healthy = await deps.waitForHealthFn(port);
        record(
            rows,
            'serve-ready',
            'R1',
            `spur self serve --port ${port} (SPUR_A2A_ENABLED=1)`,
            healthy ? 0 : 1,
            healthy,
            healthy ? 'health ok' : 'server did not answer /api/health',
        );
        if (!healthy) throw new Error('spur self serve never became healthy');

        loop = await deps.startMemberLoopFn({ scratchDir: scratch, member, executor });

        // Step 1: Agent Card
        const cardRes = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'card',
            'get',
            '-o',
            'json',
        ]);
        const cardBody = asRecord(jsonOf(cardRes.out));
        const interfaces = Array.isArray(cardBody?.supportedInterfaces) ? cardBody.supportedInterfaces : [];
        const first = asRecord(interfaces[0]);
        const cardOk =
            cardRes.code === 0 &&
            cardBody?.name === member &&
            first?.protocolVersion === '1.0' &&
            first?.protocolBinding === 'HTTP+JSON';
        record(rows, 'card-get', 'R1', `a2a -a ${cardPath} card get -o json`, cardRes.code, cardOk, cardRes.out);
        if (!cardOk) throw new Error('card get failed');

        // Step 2: Real-agent Task 1 send + poll to completion + artifact + DB counts
        const runTag = randomUUID().slice(0, 8);
        const msg1Id = `g81-real-1-${runTag}`;
        ids.msg1Id = msg1Id;
        const payload1 = JSON.stringify({
            message: {
                messageId: msg1Id,
                role: 'ROLE_USER',
                parts: [{ text: 'Reply with only the exact token G81_A2A_OK and do not edit any files.' }],
            },
            configuration: { returnImmediately: true },
        });
        const t1Start = Date.now();
        const send1 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '-o',
            'json',
            '--request-payload',
            payload1,
        ]);
        const task1Id =
            typeof taskOf(jsonOf(send1.out))?.id === 'string' ? (taskOf(jsonOf(send1.out))?.id as string) : '';
        ids.task1Id = task1Id;
        if (send1.code !== 0 || task1Id === '') {
            record(rows, 'task1-send', 'R1', 'a2a send --request-payload <msg1>', send1.code, false, send1.out);
            throw new Error('task1 send failed');
        }
        const term1 = await pollTaskTerminal(deps.runCmd, cardPath, task1Id);
        timingsMs.task1ElapsedMs = Date.now() - t1Start;
        const artifact1 = assertArtifactPresent(term1.payload);
        const db1 = await queryDbCounts(scratch, `a2a:${member}:${msg1Id}`, task1Id);
        ids.run1Ids = db1.runIds;
        dbCounts.task1Requests = db1.requestCount;
        dbCounts.task1Runs = db1.runCount;
        const task1Ok =
            term1.code === 0 &&
            term1.state === 'TASK_STATE_COMPLETED' &&
            artifact1 !== null &&
            db1.requestCount === 1 &&
            db1.runCount === 1 &&
            db1.agentKinds.includes(executor);
        record(
            rows,
            'task1-real-complete',
            'R1',
            `a2a send --request-payload <msg1> && a2a task get ${task1Id}`,
            term1.code,
            task1Ok,
            `state=${term1.state} agent=${db1.agentKinds.join(',')} artifact=${String(artifact1)} requests=${db1.requestCount} runs=${db1.runCount}`,
        );
        if (!task1Ok) throw new Error(`task1 failed: state=${term1.state}`);

        // Step 3: Replay same messageId -> same taskId, DB counts still 1
        const replay1 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '-o',
            'json',
            '--request-payload',
            payload1,
        ]);
        const replayId =
            typeof taskOf(jsonOf(replay1.out))?.id === 'string' ? (taskOf(jsonOf(replay1.out))?.id as string) : '';
        const dbAfterReplay = await queryDbCounts(scratch, `a2a:${member}:${msg1Id}`, task1Id);
        dbCounts.replayRequests = dbAfterReplay.requestCount;
        dbCounts.replayRuns = dbAfterReplay.runCount;
        assertReplayCounts({
            requestCount: dbAfterReplay.requestCount,
            runCount: dbAfterReplay.runCount,
            taskId: task1Id,
            replayId,
        });
        record(
            rows,
            'task1-replay-idempotent',
            'R1',
            `a2a send --request-payload <msg1-replay>`,
            replay1.code,
            replay1.code === 0 && replayId === task1Id,
            `replayId=${replayId} requests=${dbAfterReplay.requestCount} runs=${dbAfterReplay.runCount}`,
        );

        // Step 4: Queued-cancel interlock behind controlled claim gate
        loop.pauseClaimGate();
        const msg2Id = `g81-real-2-${runTag}`;
        ids.msg2Id = msg2Id;
        const payload2 = JSON.stringify({
            message: {
                messageId: msg2Id,
                role: 'ROLE_USER',
                parts: [{ text: 'This queued request should be canceled before claim.' }],
            },
            configuration: { returnImmediately: true },
        });
        const send2 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '-o',
            'json',
            '--request-payload',
            payload2,
        ]);
        const task2Id =
            typeof taskOf(jsonOf(send2.out))?.id === 'string' ? (taskOf(jsonOf(send2.out))?.id as string) : '';
        ids.task2Id = task2Id;
        const cancel2 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'cancel',
            task2Id,
            '-o',
            'json',
        ]);
        loop.releaseClaimGate();
        await loop.waitForDrainPass(5_000);
        const get2 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'get',
            task2Id,
            '-o',
            'json',
        ]);
        const db2 = await queryDbCounts(scratch, `a2a:${member}:${msg2Id}`, task2Id);
        dbCounts.task2Runs = db2.runCount;
        const cancel2Ok =
            send2.code === 0 &&
            cancel2.code === 0 &&
            get2.code === 0 &&
            stateOf(jsonOf(get2.out)) === 'TASK_STATE_CANCELED' &&
            db2.runCount === 0;
        record(
            rows,
            'task2-queued-cancel',
            'R2',
            `a2a send <msg2> (gated) && a2a task cancel ${task2Id}`,
            cancel2.code,
            cancel2Ok,
            `state=${stateOf(jsonOf(get2.out))} runs=${db2.runCount}`,
        );
        if (!cancel2Ok)
            throw new Error(`task2 queued cancel failed: state=${stateOf(jsonOf(get2.out))} runs=${db2.runCount}`);

        // Step 5: Member loop is still live and accepts Task 3
        const msg3Id = `g81-real-3-${runTag}`;
        ids.msg3Id = msg3Id;
        const payload3 = JSON.stringify({
            message: {
                messageId: msg3Id,
                role: 'ROLE_USER',
                parts: [{ text: 'Reply with only the exact token G81_STILL_LIVE and do not edit any files.' }],
            },
            configuration: { returnImmediately: true },
        });
        const t3Start = Date.now();
        const send3 = await deps.runCmd([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '-o',
            'json',
            '--request-payload',
            payload3,
        ]);
        const task3Id =
            typeof taskOf(jsonOf(send3.out))?.id === 'string' ? (taskOf(jsonOf(send3.out))?.id as string) : '';
        ids.task3Id = task3Id;
        const term3 = await pollTaskTerminal(deps.runCmd, cardPath, task3Id);
        timingsMs.task3ElapsedMs = Date.now() - t3Start;
        const artifact3 = assertArtifactPresent(term3.payload);
        const db3 = await queryDbCounts(scratch, `a2a:${member}:${msg3Id}`, task3Id);
        ids.run3Ids = db3.runIds;
        dbCounts.task3Runs = db3.runCount;
        const task3Ok =
            send3.code === 0 &&
            term3.code === 0 &&
            term3.state === 'TASK_STATE_COMPLETED' &&
            artifact3 !== null &&
            db3.runCount === 1 &&
            db3.agentKinds.includes(executor);
        record(
            rows,
            'task3-member-still-live',
            'R2',
            `a2a send --request-payload <msg3> && a2a task get ${task3Id}`,
            term3.code,
            task3Ok,
            `state=${term3.state} agent=${db3.agentKinds.join(',')} artifact=${String(artifact3)} runs=${db3.runCount}`,
        );
        if (!task3Ok) throw new Error(`task3 failed: state=${term3.state}`);

        const tokenLeak = rows.some((row) => row.evidence.includes(TOKEN) || row.command.includes(TOKEN));
        record(
            rows,
            'token-not-echoed',
            'AC1',
            'receipt scan',
            0,
            !tokenLeak,
            tokenLeak ? 'token appears in receipt' : 'no token in any captured output or command',
        );
    } catch (error) {
        failed = true;
        record(
            rows,
            'harness',
            '—',
            'a2a-serve-e2e --real-agent',
            1,
            false,
            error instanceof Error ? error.message : String(error),
        );
    } finally {
        await loop?.stop().catch(() => undefined);
        serve?.kill();
        await serve?.exited.catch(() => undefined);
        gatewayProxy?.stop(true);
        if (!keep && !failed) {
            rmSync(scratch, { recursive: true, force: true });
        }
    }

    const receiptPath = join(outDir, 'g81-real-agent-a2a-receipt.json');
    const receipt = {
        artifact: 'g81-real-agent-a2a-receipt',
        generatedAt: new Date().toISOString(),
        executor,
        executorVersion: prereq.executorVersion ?? '',
        a2aCliVersion: prereq.a2aCliVersion ?? '',
        bunVersion: prereq.bunVersion ?? '',
        sourceProvenance: {
            gitCommit: gitHead.code === 0 ? gitHead.out.trim() : '',
            cliEntrypoint: 'apps/cli/src/index.ts',
            bundlePath: 'apps/cli/dist/index.js',
        },
        scratch: keep || failed ? scratch : '(removed)',
        port,
        ids,
        timingsMs,
        dbCounts,
        steps: rows,
        passed: rows.filter((r) => r.status === 'passed').length,
        failed: rows.filter((r) => r.status === 'failed').length,
    };
    mkdirSync(outDir, { recursive: true });
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 4)}\n`);
    console.log(`g81-real-agent-a2a receipt: ${relative(REPO_ROOT, receiptPath)}`);
    for (const row of rows) {
        console.log(
            `  ${row.status === 'passed' ? 'ok  ' : 'FAIL'} ${row.step} [${row.requirement}]: ${row.evidence.slice(0, 160)}`,
        );
    }
    return receipt.failed > 0 ? 1 : 0;
}

/** Drive the whole E2E and write the receipt. Returns the process exit code. */
export async function runA2aServeE2e(args: string[] = [], customDeps?: Partial<A2aServeE2eDeps>): Promise<number> {
    const keep = args.includes('--keep');
    const interop = args.includes('--interop');
    const a2aBin = parseCliOption(args, '--a2a-bin');
    const credentialHelper = parseCliOption(args, '--credential-helper');
    if (a2aBin !== undefined) a2aCli.bin = resolve(a2aBin);
    if (credentialHelper !== undefined) {
        a2aCli.authArgs = ['--credential-helper', resolve(credentialHelper)];
        // The synthetic bearer reaches the helper through the child environment only.
        a2aCli.extraEnv = { A2A_E2E_CREDENTIAL: TOKEN };
    }
    const realAgent = parseCliOption(args, '--real-agent');
    const outDirArg = parseCliOption(args, '--out-dir');
    const outDir = outDirArg ? resolve(outDirArg) : join(REPO_ROOT, 'docs/reports');
    const deps: A2aServeE2eDeps = {
        runCmd: customDeps?.runCmd ?? run,
        startServeFn: customDeps?.startServeFn ?? startServe,
        waitForHealthFn: customDeps?.waitForHealthFn ?? waitForHealth,
        startMemberLoopFn: customDeps?.startMemberLoopFn ?? startRealMemberLoop,
    };

    if (realAgent !== undefined) {
        return runRealAgentServeE2e(realAgent, outDir, keep, deps);
    }

    const probe = await deps.runCmd([a2aCli.bin, '--version']);
    if (probe.code !== 0) {
        console.error('a2a-serve-e2e: the `a2a` CLI is not on PATH (a2a-cli >= 0.4.0 is a prerequisite)');
        return 2;
    }

    const scratch = mkdtempSync(join(tmpdir(), 'spur-a2a-e2e-'));
    scaffold(scratch);
    const port = await freePort();
    // The member address is `<projectSlug>-<memberLocalId>`; an unregistered scratch tree slugs
    // from its directory basename (the same fallback FleetService uses).
    const member = `${basename(scratch)}-${MEMBER_LOCAL}`;
    const root = `http://127.0.0.1:${port}`;
    const cardPath = `${root}/a2a/members/${member}/.well-known/agent-card.json`;
    const rows: StepRow[] = [];
    const offTrees: string[] = [];
    let serve: Subprocess<'ignore', 'pipe', 'pipe'> | undefined;
    let offServe: Subprocess<'ignore', 'pipe', 'pipe'> | undefined;
    let gatewayProxy: ReturnType<typeof Bun.serve> | undefined;
    // a2a-cli >= 0.5.0 follows the card's supportedInterfaces URL; the card advertises the gateway
    // prefix, so the scratch run needs the tiny gateway proxy in front of the serve.
    const gatewayPort = await freePort();

    try {
        gatewayProxy = startGatewayProxy(gatewayPort, port, basename(scratch));
        serve = startServe(scratch, port, true, gatewayPort);
        const healthy = await waitForHealth(port);
        record(
            rows,
            'serve-ready',
            'R1',
            `spur self serve --port ${port}`,
            healthy ? 0 : 1,
            healthy,
            healthy ? 'health ok' : 'server did not answer /api/health',
        );
        if (!healthy) throw new Error('spur self serve never became healthy');

        // ── R2 / AC1 — the card ──
        const card = await run([a2aCli.bin, '-a', cardPath, ...a2aCli.authArgs, 'card', 'get', '-o', 'json']);
        const cardBody = asRecord(jsonOf(card.out));
        const interfaces = Array.isArray(cardBody?.supportedInterfaces) ? cardBody.supportedInterfaces : [];
        const first = asRecord(interfaces[0]);
        const capabilities = asRecord(cardBody?.capabilities);
        const cardOk =
            card.code === 0 &&
            cardBody?.name === member &&
            first?.protocolVersion === '1.0' &&
            first?.protocolBinding === 'HTTP+JSON' &&
            capabilities?.streaming === false &&
            capabilities?.pushNotifications === false;
        record(rows, 'card-get', 'R2 / AC1', `a2a -a ${cardPath} card get`, card.code, cardOk, card.out);

        // ── R3 / AC2 — a message becomes one keyed inbox request ──
        const send = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '--async',
            '-o',
            'json',
            '--text-part',
            'summarize the readme',
        ]);
        const taskId = typeof taskOf(jsonOf(send.out))?.id === 'string' ? (taskOf(jsonOf(send.out))?.id as string) : '';
        const sendOk = send.code === 0 && taskId !== '' && stateOf(jsonOf(send.out)) === 'TASK_STATE_SUBMITTED';
        record(rows, 'send-async', 'R3 / AC2', 'a2a send --async', send.code, sendOk, send.out);
        if (!sendOk) throw new Error('send --async did not create a task');

        const replay = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '--async',
            '-o',
            'json',
            '--text-part',
            'summarize the readme',
        ]);
        // A CLI-generated message id makes a byte-identical replay a NEW task, so idempotency is
        // proven by the keyed request in the module test; here the second task must simply exist.
        const replayId =
            typeof taskOf(jsonOf(replay.out))?.id === 'string' ? (taskOf(jsonOf(replay.out))?.id as string) : '';
        record(
            rows,
            'send-second-task',
            'R3',
            'a2a send --async',
            replay.code,
            replay.code === 0 && replayId !== '' && replayId !== taskId,
            `second task ${replayId}`,
        );

        // ── R4 / AC3 — the answer comes back as a text artifact ──
        const answer = 'the readme documents the CLI surface';
        const runId = await seedCompletedRun(scratch, taskId, answer);
        const completed = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'get',
            taskId,
            '-o',
            'json',
        ]);
        const completedTask = taskOf(jsonOf(completed.out));
        const artifacts = Array.isArray(completedTask?.artifacts) ? completedTask.artifacts : [];
        const parts = asRecord(artifacts[0])?.parts;
        const artifactText = asRecord(Array.isArray(parts) ? parts[0] : null)?.text;
        record(
            rows,
            'task-get-completed',
            'R4 / AC3',
            `a2a task get ${taskId}`,
            completed.code,
            completed.code === 0 &&
                stateOf(jsonOf(completed.out)) === 'TASK_STATE_COMPLETED' &&
                artifactText === answer,
            `run ${runId} → ${stateOf(jsonOf(completed.out))} artifact=${String(artifactText)}`,
        );

        // ── AC3 — the failed arm carries the reason ──
        const failedSend = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'send',
            '--async',
            '-o',
            'json',
            '--text-part',
            'this one fails',
        ]);
        const failedId =
            typeof taskOf(jsonOf(failedSend.out))?.id === 'string'
                ? (taskOf(jsonOf(failedSend.out))?.id as string)
                : '';
        const failedRun = await seedErroredRun(scratch, failedId);
        const failedTask = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'get',
            failedId,
            '-o',
            'json',
        ]);
        record(
            rows,
            'task-get-failed',
            'R4 / AC3',
            `a2a task get ${failedId}`,
            failedTask.code,
            failedTask.code === 0 && stateOf(jsonOf(failedTask.out)) === 'TASK_STATE_FAILED',
            `${failedRun} → ${stateOf(jsonOf(failedTask.out))}`,
        );

        // ── R5 / AC4 — cancel stops the task ──
        // AC4's precondition is a run IN PROGRESS: seed the live run row a member loop would own,
        // then cancel it through the CLI (the cancel path signals the supervisor and reads back).
        await seedRunningRun(scratch, replayId);
        const cancel = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'cancel',
            replayId,
            '-o',
            'json',
        ]);
        const afterCancel = await run([
            a2aCli.bin,
            '-a',
            cardPath,
            ...a2aCli.authArgs,
            'task',
            'get',
            replayId,
            '-o',
            'json',
        ]);
        record(
            rows,
            'task-cancel',
            'R5 / AC4',
            `a2a task cancel ${replayId}`,
            cancel.code,
            cancel.code === 0 && stateOf(jsonOf(afterCancel.out)) === 'TASK_STATE_CANCELED',
            `cancel→${stateOf(jsonOf(cancel.out))} get→${stateOf(jsonOf(afterCancel.out))}`,
        );

        // ── R6 / AC5 — a protocol call without the token is rejected and writes nothing.
        // Card discovery itself is public by design (1421 R3, reaffirmed by 1656 R1), so the probe
        // targets a bearer-only task route rather than the card. ──
        const unauthProbe = `${root}/a2a/members/${member}/tasks/no-such-task-id`;
        const unauthenticated = await fetch(unauthProbe);
        record(
            rows,
            'unauthenticated-refused',
            'R6 / AC5',
            `GET ${unauthProbe} (no Authorization)`,
            0,
            unauthenticated.status === 401,
            `HTTP ${unauthenticated.status}`,
        );

        // ── R1 / AC5 — off by default: no route exists ──
        // A second project, not a second server on the same one: one project is served by one
        // process (the project claim), so the default-config server gets its own scratch tree.
        const offScratch = mkdtempSync(join(tmpdir(), 'spur-a2a-off-'));
        scaffold(offScratch);
        offTrees.push(offScratch);
        const offPort = await freePort();
        offServe = startServe(offScratch, offPort, false);
        const offHealthy = await waitForHealth(offPort);
        const offCard = await fetch(
            `http://127.0.0.1:${offPort}/a2a/members/${basename(offScratch)}-${MEMBER_LOCAL}/.well-known/agent-card.json`,
            {
                headers: { Authorization: `Bearer ${TOKEN}` },
            },
        );
        record(
            rows,
            'endpoint-off',
            'R1 / AC5',
            `spur self serve (SPUR_A2A_ENABLED=0) :${offPort}`,
            0,
            offHealthy && offCard.status === 404,
            offHealthy ? `HTTP ${offCard.status}` : 'second server did not answer /api/health',
        );

        const tokenLeak = rows.some((row) => row.evidence.includes(TOKEN));
        record(
            rows,
            'token-not-echoed',
            'R6',
            'receipt scan',
            0,
            !tokenLeak,
            tokenLeak ? 'token appears in evidence' : 'no token in any captured output',
        );
    } catch (error) {
        record(rows, 'harness', '—', 'a2a-serve-e2e', 1, false, error instanceof Error ? error.message : String(error));
    } finally {
        serve?.kill();
        offServe?.kill();
        gatewayProxy?.stop(true);
        if (!keep) {
            rmSync(scratch, { recursive: true, force: true });
            for (const tree of offTrees) rmSync(tree, { recursive: true, force: true });
        }
    }

    const redacted = (value: string): string => value.replaceAll(TOKEN, '[redacted]');
    const steps = rows.map((row) => ({
        ...row,
        command: redacted(row.command),
        evidence: redacted(row.evidence),
    }));
    const receipt = {
        artifact: 'a2a-serve-e2e',
        generatedAt: new Date().toISOString(),
        a2aCliVersion: probe.out.split('\n')[0] ?? '',
        scratch: keep ? scratch : '(removed)',
        port,
        steps,
        passed: rows.filter((row) => row.status === 'passed').length,
        failed: rows.filter((row) => row.status === 'failed').length,
    };
    mkdirSync(join(REPO_ROOT, 'docs/reports'), { recursive: true });
    writeFileSync(RECEIPT, `${JSON.stringify(receipt, null, 4)}\n`);
    if (interop) {
        // 1656 R5: repeatable pinned-upstream proof; vendor disposition stays read-only.
        const interopArtifact = {
            artifact: '1656-a2a-cli-interop',
            task: '1656',
            requirement: 'R5',
            generatedAt: new Date().toISOString(),
            upstreamTag: 'v0.5.0',
            upstreamCommit: 'f89a323cb5b0b933afc73e3f7c29d34c11ea5792',
            cliVersion: redacted(probe.out.split('\n')[0] ?? ''),
            credentialMode:
                credentialHelper === undefined
                    ? 'auth-bearer'
                    : 'bazel-credential-helper (synthetic env-held bearer; get appended, URI JSON on stdin, JSON headers response on stdout)',
            cardCapabilities: { streaming: false, pushNotifications: false },
            vendorDisposition:
                'vendors/ read-only mirror untouched; pinned upstream release binary used from a temp dir; mirror refresh not authorized',
            steps,
            replay: { duplicateRequestKey: 'see replay step evidence' },
            passed: rows.filter((row) => row.status === 'passed').length,
            failed: rows.filter((row) => row.status === 'failed').length,
        };
        writeFileSync(INTEROP_ARTIFACT, `${JSON.stringify(interopArtifact, null, 4)}\n`);
        console.log(`a2a-serve-e2e interop artifact: ${relative(REPO_ROOT, INTEROP_ARTIFACT)}`);
    }

    console.log(`a2a-serve-e2e receipt: ${relative(REPO_ROOT, RECEIPT)}`);
    for (const row of rows) {
        console.log(
            `  ${row.status === 'passed' ? 'ok  ' : 'FAIL'} ${row.step} [${row.requirement}]: ${row.evidence.slice(0, 160)}`,
        );
    }
    if (receipt.failed > 0) {
        console.error(
            `a2a-serve-e2e: ${receipt.failed} step(s) failed: ${rows
                .filter((r) => r.status === 'failed')
                .map((r) => r.step)
                .join(', ')}`,
        );
        return 1;
    }
    return 0;
}

/** Seed a live run row (the `working` state AC4 cancels). */
async function seedRunningRun(dir: string, taskId: string): Promise<string> {
    const { createMigratedDb, CoordinationRunDao, InboxDao } = await import('@gobing-ai/spur-domain');
    const db = await createMigratedDb({ url: join(dir, '.spur', 'spur.db') });
    const message = await new InboxDao(db).get(taskId);
    if (message === null) throw new Error(`seeded task ${taskId} is not in the scratch inbox`);
    const runId = `e2e-run-${taskId}`;
    await new CoordinationRunDao(db).insertStart({
        specId: message.toId,
        agentKind: 'claude',
        processId: null,
        runId,
        generation: 1,
        startedAt: new Date().toISOString(),
        messageIds: [taskId],
    });
    await db.close?.();
    return runId;
}

/** Seed an errored run row (the failed arm of the projection). */
async function seedErroredRun(dir: string, taskId: string): Promise<string> {
    const { createMigratedDb, CoordinationRunDao, InboxDao } = await import('@gobing-ai/spur-domain');
    const db = await createMigratedDb({ url: join(dir, '.spur', 'spur.db') });
    const message = await new InboxDao(db).get(taskId);
    if (message === null) throw new Error(`seeded task ${taskId} is not in the scratch inbox`);
    const runs = new CoordinationRunDao(db);
    const runId = `e2e-fail-${taskId}`;
    await runs.insertStart({
        specId: message.toId,
        agentKind: 'claude',
        processId: null,
        runId,
        generation: 1,
        startedAt: new Date().toISOString(),
        messageIds: [taskId],
    });
    await runs.updateExit(runId, 'errored', new Date().toISOString(), '[]', {
        messageIds: [taskId],
        outcome: 'errored',
    });
    await db.close?.();
    return runId;
}

if (import.meta.main) {
    if (!existsSync(REPO_ROOT)) process.exit(2);
    process.exit(await runA2aServeE2e(process.argv.slice(2)));
}
