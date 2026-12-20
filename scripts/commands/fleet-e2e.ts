/**
 * fleet-e2e — prove the inbox-only agent fleet end to end and leave a repeatable receipt
 * (task 1077, feature G71 R8; plan `docs/plans/2026-10-04-agent-fleet-inbox-redesign.md` §1).
 *
 * Usage: bun scripts/spur-dev.ts fleet-e2e [--inject-failure <step>] [--guest-join-fixture] [--keep]
 *        bun scripts/spur-dev.ts fleet-e2e --matrix
 *        bun scripts/spur-dev.ts fleet-e2e --perf [--trials <n>] [--real-agents] [--agents <csv>] [--modes <csv>] [--keep]
 *
 * `--matrix` runs the EXECUTOR MATRIX instead of the fleet E2E (task 1238 R2/R3, feature D65): the
 * tracked fixture `packages/app/tests/fixtures/1238/executor-matrix-fixture.yaml` — one `agent.run`
 * stage and one decision gate — under the host, subprocess and fleet executors, comparing the action
 * sequence and the receipt shape each run leaves behind. It writes
 * `docs/reports/executor-matrix-receipt.json`. The fleet column runs on the same scratch fleet this
 * harness scaffolds for the E2E (declared `agent.fleet`, stub model on `PATH`, a real member loop);
 * if that scaffolding fails the column is `blocked` and NAMES the precondition — a blocked column
 * never counts as a pass, and the matrix exits 2 rather than 0.
 *
 * One scratch project under `$TMPDIR` is scaffolded, driven through the source-local CLI
 * (`bun run apps/cli/src/index.ts`), and torn down; the run writes
 * `docs/reports/fleet-e2e-receipt.json` (stable name, overwritten each run). Every step row
 * records its command, exit code, observed evidence and the assertion it proves.
 *
 * `--guest-join-fixture` points the guest-join step's predicate at a generated pre-1081 fixture
 * CLI (a tree that does not register `join`), so the R4 skip arm is EXECUTED rather than merely
 * reachable; that run writes its own receipt, `docs/reports/fleet-e2e-receipt-skip-arm.json`,
 * leaving the default land-arm receipt a truthful 9/9.
 *
 * Only the MODEL is stubbed (R3): a scratch `bin/` holding a stub binary named after the
 * declared member's agent type is prepended to `PATH`, so the member loop's real spawn path
 * runs a fake agent. The fleet declaration, the inbox, the keyed dispatch, the
 * `coordination_runs` receipt and `spur agent trace` are all the real thing.
 *
 * `--inject-failure <step>` flips that step's row to `failed` and exits 1 — the harness
 * itself must be able to fail.
 *
 * Determinism: bounded polling of real state, no wall-clock assertions, no random ids in the
 * compared projection (`[.steps[] | {step,status,assertion}]`). The receipt's ids and
 * timestamps are volatile by design.
 */
import { createHash } from 'node:crypto';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InboxService, laneForRequestKey, redactProbeOutput, StrategyRuntime } from '@gobing-ai/spur-app';
import { getEnvVar, getEnvVars } from '@gobing-ai/spur-config';
import { parseConfigYaml } from '@gobing-ai/spur-config/loader';
import {
    CoordinationRunDao,
    createMigratedDb,
    ProjectClaimDao,
    readMemberSessions,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import {
    type AgentName,
    getAgentSessionCapability,
    getAgentShim,
    TURN_SESSION_DRIVERS,
    type TurnBinary,
    type TurnSessionDriver,
} from '@gobing-ai/ts-ai-runner';
import { stringify as stringifyYaml } from 'yaml';
import {
    type BatchAgentInterval,
    type BatchAgentProvenance,
    type BatchGateEvidence,
    type BatchGateExecution,
    type BatchRealMeasurement,
    type BatchRealRunner,
    type BatchRealRunnerInput,
    type BatchRealRunnerOutput,
    type BatchTaskWindow,
    runBatchPerf,
} from './fleet-e2e-batch-perf';
import { type PerfMeasured, perfMeasured, runPairedTurnPerf, type TurnPerfComparison } from './fleet-e2e-turn-perf';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** The source-local CLI entry (this repo's own transport, never an installed binary). */
const CLI_ENTRY = join(REPO_ROOT, 'apps/cli/src/index.ts');
/** Stable receipt name — overwritten each run (1077 Q&A). */
const RECEIPT_PATH = join(REPO_ROOT, 'docs/reports/fleet-e2e-receipt.json');
/**
 * R4 skip-arm receipt (task 1077): the same harness with the guest-join leg's interrogated CLI
 * swapped for the generated pre-1081 fixture (`--guest-join-fixture`). A separate file so the
 * default land-arm receipt stays the truthful 9/9 it has always been.
 */
const SKIP_ARM_RECEIPT_PATH = join(REPO_ROOT, 'docs/reports/fleet-e2e-receipt-skip-arm.json');

/** The step list (§Design). Row order is the design's; see {@link runFleetE2e} for execution order. */
export const RECEIPT_STEPS = [
    'scaffold',
    'create-task',
    'start-loops',
    'dispatch-to-done',
    'orchestrator-reply',
    'kill-redispatch',
    'guest-join',
    'trace',
    'teardown',
] as const;
type StepName = (typeof RECEIPT_STEPS)[number];

/** The declared member's executor → agent type. The stub binary is named after the agent. */
const EXECUTOR_NAME = 'fast-lane';
const AGENT_TYPE = 'claude';
/**
 * The executor-matrix fixture (task 1238 R2/R3): a tracked definition, so the matrix proves the
 * dispatch contract from the repository rather than from a workflow the harness wrote for itself.
 */
export const MATRIX_FIXTURE_PATH = join(REPO_ROOT, 'packages/app/tests/fixtures/1238/executor-matrix-fixture.yaml');
/** Stable matrix receipt name — overwritten each run, like the fleet E2E receipt. */
export const MATRIX_RECEIPT_PATH = join(REPO_ROOT, 'docs/reports/executor-matrix-receipt.json');
/** The fixture's declared completion artifact (its `expectFile`). */
const MATRIX_TARGET_FILE = '.spur/run/executor-matrix-result.txt';
/** The marker the fixture's stage prompt carries, so the stub model knows it is a matrix turn. */
const MATRIX_STUB_PROMPT = 'EXECUTOR-MATRIX';
/**
 * The matrix's whole PATH: the scratch `bin/` first, then the OS defaults only. Agent resolution
 * therefore finds the stub model and NOT an agent installed on the operator's machine — the matrix
 * proves the dispatch contract, never a real model turn.
 */
function matrixPath(binDir: string): string {
    return [binDir, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
}
const PLANNER_LOCAL_ID = 'planner-1';
const CODER_LOCAL_ID = 'coder-1';
const TASK_TITLE = 'E2E inbox-only fleet task';
const HANG_TAG = 'e2e:hang';
/** The version the warm stub reports: the claude driver's own qualification pin, never a literal. */
const STUB_WARM_VERSION = getAgentSessionCapability(AGENT_TYPE as AgentName).verifiedAgainst;
const LOOP_POLL_MS = 1_000; // wake backstop: a prompt tick keeps dispatch latency far below the poll budgets below (G71 1077 R3).

/** Bounded waits. Generous enough for a cold `bun run` CLI start, never a wall-clock assertion. */
const BOUNDS = {
    loops: 90_000,
    dispatch: 120_000,
    done: 120_000,
    // The kill leg waits for a SECOND dispatch cycle after the done-task's turn has settled, so it
    // gets a wider budget than a single tick under load (G71 1077 R3).
    hang: 240_000,
    reply: 180_000,
    kill: 90_000,
    resume: 60_000,
    guest: 60_000,
    poll: 1_000,
} as const;

interface StepRow {
    step: string;
    command: string;
    exitCode: number | null;
    status: 'passed' | 'failed' | 'skipped';
    assertion: string;
    evidence: string;
}

/** One executed action as the run's trace reported it — the unit the matrix compares. */
export interface MatrixActionStep {
    node: string;
    actionKind: string;
    status: string;
}

/** Which executor ran the fixture (design `workflow-execution-foundation` §3.1). */
export type MatrixExecutor = 'host' | 'subprocess' | 'fleet';

/**
 * A column's verdict: `passed` (the run proved the contract), `failed` (it ran and broke it), or
 * `blocked` (it could not run because scaffolding was missing — never a pass).
 */
export type MatrixColumnStatus = 'passed' | 'failed' | 'blocked';

/** One executor's column in `docs/reports/executor-matrix-receipt.json`. */
export interface MatrixColumn {
    executor: MatrixExecutor;
    status: MatrixColumnStatus;
    runId: string | null;
    finalState: string | null;
    actions: MatrixActionStep[];
    /** Sorted receipt key names: the SHAPE the three executors must share (values are volatile). */
    receiptShape: string;
    /** The failed scaffolding precondition — set only with status `blocked`. */
    precondition: string | null;
    evidence: string;
}

/** What the host column observed. */
export interface MatrixHostProbe {
    pause: { runId: string; state: string; expectFiles: string[] } | null;
    /** Exit code of a `workflow continue` carrying a receipt for a DIFFERENT run. */
    mismatchedReceiptExitCode: number | null;
    finalState: string | null;
}

/** What a subprocess or fleet column observed. */
export interface MatrixRunProbe {
    finalState: string | null;
    receiptExecutor: string | null;
    /** Set when the column could not run at all — the scaffolding that failed. */
    precondition?: string | null;
}

/** A decided verdict with the reason the receipt records. */
export interface MatrixVerdict {
    status: MatrixColumnStatus;
    reason: string | null;
}

/** A gap the run could NOT close, recorded machine-readably instead of hidden in prose. */
interface ResidualRisk {
    id: string;
    summary: string;
    rootCause: string;
    evidence: string;
}

interface Receipt {
    schemaVersion: number;
    generatedAt: string;
    projectPath: string;
    /** Which CLI the guest-join step interrogated: the source-local transport or the pre-1081 fixture. */
    guestJoinCli: 'source-local' | 'pre-1081-fixture';
    /** Volatile: message/run ids are real but differ per run; only {step,status,assertion} is compared. */
    ids: Record<string, string | null>;
    steps: StepRow[];
    residualRisks: ResidualRisk[];
}

interface CliResult {
    exitCode: number;
    stdout: string;
    stderr: string;
    command: string;
}

interface RunState {
    scratch: string;
    binDir: string;
    stubPath: string;
    stubLog: string;
    plannerId: string;
    coderId: string;
    featureId: string | null;
    wbs: string | null;
    dispatchMessageId: string | null;
    dispatchRunId: string | null;
    replyMessageId: string | null;
    guestId: string | null;
    /** The CLI the guest-join step interrogates: the source-local transport, or the pre-1081 fixture. */
    guestJoinCliEntry: string;
    guestJoinCliLabel: string;
    loopPids: Array<number>;
    rows: Map<StepName, StepRow>;
    ids: Record<string, string | null>;
}

function nowLabel(): string {
    return new Date().toISOString();
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Run the source-local CLI in the scratch project and capture its streams. */
function cli(args: string[], cwd: string, options: { input?: string; env?: Record<string, string> } = {}): CliResult {
    return cliAs(CLI_ENTRY, 'spur', args, cwd, options);
}

/**
 * Run any CLI entry and capture its streams; `label` names it in the receipt's `command` column.
 * The guest-join step's predicate and the `--guest-join-fixture` skip arm (R4) both go through here,
 * so one code path serves the source-local transport and the generated pre-1081 fixture alike.
 */
function cliAs(
    entry: string,
    label: string,
    args: string[],
    cwd: string,
    options: { input?: string; env?: Record<string, string> } = {},
): CliResult {
    // `process.execPath` (this bun), not the bare name: the matrix runs its children on a
    // controlled PATH whose first entry is the scratch `bin/`, so resolving `bun` there would
    // either find the shim we wrote or nothing at all.
    const proc = Bun.spawnSync([process.execPath, 'run', entry, ...args], {
        cwd,
        env: { ...getEnvVars(), ...options.env },
        stdin: options.input === undefined ? 'ignore' : Buffer.from(options.input),
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return {
        exitCode: proc.exitCode ?? 1,
        stdout: proc.stdout.toString(),
        stderr: proc.stderr.toString(),
        command: `${label} ${args.join(' ')}`,
    };
}

/** Same, but a non-zero exit is a harness failure (the step's assertion depends on it). */
function cliOk(args: string[], cwd: string, options: { input?: string; env?: Record<string, string> } = {}): CliResult {
    return cliOkAs(CLI_ENTRY, 'spur', args, cwd, options);
}

/** {@link cliOk} for a non-source-local entry (the pre-1081 fixture, `--guest-join-fixture`). */
function cliOkAs(
    entry: string,
    label: string,
    args: string[],
    cwd: string,
    options: { input?: string; env?: Record<string, string> } = {},
): CliResult {
    const result = cliAs(entry, label, args, cwd, options);
    if (result.exitCode !== 0) {
        throw new Error(`${result.command} exited ${result.exitCode}: ${trimmed(result.stderr || result.stdout)}`);
    }
    return result;
}

/** Parse the CLI's `--json` payload, tolerating a leading banner on stdout. */
function jsonOf<T>(result: CliResult): T {
    const start = result.stdout.search(/[[{]/);
    if (start === -1) throw new Error(`${result.command} printed no JSON: ${trimmed(result.stdout)}`);
    return JSON.parse(result.stdout.slice(start)) as T;
}

function jsonOk<T>(args: string[], cwd: string, options: { env?: Record<string, string>; input?: string } = {}): T {
    return jsonOf<T>(cliOk(args, cwd, options));
}

function trimmed(text: string, max = 400): string {
    const flat = text.trim().replace(/\s+/g, ' ');
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function shellQuote(value: string): string {
    return `'${value.replaceAll("'", "'\\''")}'`;
}

function sleep(ms: number): Promise<void> {
    return new Promise((done) => setTimeout(done, ms));
}

/**
 * Start one member loop as a background process with the scratch `bin/` first on PATH. In the
 * fixture lane this resolves the stub; in the real lane it resolves only the source-local `spur`
 * shim while the installed agent binary remains the next PATH entry. Output goes to two files under
 * `.spur/logs/` (one stream each, so neither truncates the other).
 */
function spawnLoop(
    scratch: string,
    state: Pick<RunState, 'binDir' | 'stubLog'>,
    specId: string,
    suffix = '',
    env: Record<string, string> = {},
): number {
    const logDir = join(scratch, '.spur/logs');
    mkdirSync(logDir, { recursive: true });
    const child = Bun.spawn(
        [process.execPath, 'run', CLI_ENTRY, 'agent', 'loop', '--spec', specId, '--poll', String(LOOP_POLL_MS)],
        {
            cwd: scratch,
            env: {
                ...getEnvVars(),
                PATH: state.binDir === '' ? (getEnvVar('PATH') ?? '') : `${state.binDir}:${getEnvVar('PATH') ?? ''}`,
                // The stub resolves its own inputs from the environment the LOOP passes on: without
                // these three the stub runs with an empty CLI path, its first `Bun.spawnSync` throws,
                // and the turn dies right after logging its prompt — which looked like a hang
                // (3 failed dispatches, no .cli rows, no run rows). G71 1077 R3.
                SPUR_E2E_CLI: CLI_ENTRY,
                SPUR_E2E_PROJECT: scratch,
                SPUR_E2E_STUB_LOG: state.stubLog,
                ...env,
            },
            stdin: 'ignore',
            stdout: Bun.file(join(logDir, `loop-${specId}${suffix}.out.log`)),
            stderr: Bun.file(join(logDir, `loop-${specId}${suffix}.err.log`)),
        },
    );
    return child.pid;
}

/**
 * Bounded poll over REAL state. Returns the first non-undefined observation, or throws the
 * step's failure text — never a wall-clock assertion, only a deadline on an observable.
 */
async function pollUntil<T>(label: string, probe: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const observed = await probe();
        if (observed !== undefined) return observed;
        if (Date.now() >= deadline) throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}`);
        await sleep(BOUNDS.poll);
    }
}

/** The stub's JSONL prompt log, one record per model invocation. */
interface StubPrompt {
    at: string;
    spec: string | null;
    /** The stub process id — teardown proves a SIGKILLed loop left no orphan behind (F7). */
    pid?: number;
    argv: string[];
    stdin: string;
    prompt: string;
    directives: string[];
}

function readStubPrompts(state: RunState): StubPrompt[] {
    if (!existsSync(state.stubLog)) return [];
    return readFileSync(state.stubLog, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as StubPrompt);
}

function directiveFor(record: StubPrompt, wbs: string): string | undefined {
    return record.directives.find((directive) => new RegExp(`/sp:dev-run\\s+${wbs}\\b`).test(directive));
}

/**
 * The stubbed model. Tolerance is deliberate: the prompt may ride argv (one-shot print
 * dispatch) or stdin (persistent-stdin framing), so every source is scanned and every id is
 * derived by regex — the stub never depends on one shim's exact flag form. Its side effects
 * (task transitions, inbox replies) all run through the source-local CLI.
 */
function stubSource(): string {
    return `#!/usr/bin/env bun
// Generated by scripts/commands/fleet-e2e.ts — the stubbed model of the fleet E2E.
// It logs every received prompt and drives real task/message transitions through the CLI.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const argv = process.argv.slice(2);
const GATEWAY = ${JSON.stringify(join(REPO_ROOT, 'packages/config/src/index.ts'))};
const { getEnvVars } = await import(GATEWAY);
const env = getEnvVars();
// Task 1283 supervised-warm: with SPUR_E2E_STUB_WARM=1 the stub reports the version the claude
// stream-json driver is qualified against, so the member loop's REAL warm-turn dispatcher opens a
// session on it. Without the flag the version stays unqualified and every keyed turn falls back.
const warm = env.SPUR_E2E_STUB_WARM === '1';
if (argv.includes('--version')) {
    console.log(warm ? ${JSON.stringify(`${STUB_WARM_VERSION} (fleet-e2e-stub)`)} : 'fleet-e2e-stub 1.0.0');
    process.exit(0);
}
if (argv.includes('--help')) {
    console.log('fleet-e2e-stub — the stubbed model for the inbox-only fleet E2E');
    process.exit(0);
}
// The warm session: ONE long-lived process speaking claude stream-json (init → assistant → result
// per turn). Each turn's work is the one-shot stub run on the turn's prompt — the stubbed model —
// so cold and warm differ only in the member-side transport, which is what the lane measures.
if (warm && argv.includes('--input-format') && argv.includes('stream-json')) {
    const session = 'fleet-e2e-stub-' + process.pid;
    const emit = (record) => process.stdout.write(JSON.stringify({ session_id: session, ...record }) + '\\n');
    emit({ type: 'system', subtype: 'init' });
    for await (const line of console) {
        let frame;
        try { frame = JSON.parse(line); } catch { continue; }
        if (frame.type !== 'user') continue;
        const text = (frame.message?.content ?? []).map((part) => part.text ?? '').join('');
        emit({ type: 'system', subtype: 'init' });
        const turn = Bun.spawnSync([process.execPath, import.meta.path, text], {
            env: { ...env, SPUR_E2E_STUB_WARM: '' },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const out = turn.stdout.toString();
        emit({ type: 'assistant', message: { content: [{ type: 'text', text: out }] } });
        emit({ type: 'result', subtype: 'success', is_error: turn.exitCode !== 0, result: out });
    }
    process.exit(0);
}

const cli = env.SPUR_E2E_CLI ?? '';
const project = env.SPUR_E2E_PROJECT ?? process.cwd();
const logPath = env.SPUR_E2E_STUB_LOG ?? project + '/stub-prompts.jsonl';
const specId = env.SPUR_SPEC_ID ?? '';

let stdinText = '';
if (!process.stdin.isTTY) {
    await new Promise((done) => {
        const timer = setTimeout(done, 250);
        process.stdin.on('data', (chunk) => { stdinText += chunk.toString(); });
        process.stdin.on('end', () => { clearTimeout(timer); done(); });
        process.stdin.on('error', () => { clearTimeout(timer); done(); });
    });
}

const DIRECTIVE = /\\/sp:dev-run\\s+\\d{4}(?:\\s+--?[A-Za-z][\\w-]*)*/g;
// Directives are read from EVERY input shape (each argv slot, the stdin frame, and the joined text) because the shim may carry the prompt whole in one slot, split across slots, or on stdin (G71 1077 R3).
const sources = [...argv, stdinText, [...argv, stdinText].join(' ')];
const prompt = sources[sources.length - 1] ?? '';
const directives = sources.flatMap((source) => source.match(DIRECTIVE) ?? []);
// The hang gate asks the semantic question directly: this turn IS a resume.
const resumedTurn = prompt.includes('--continue');

appendFileSync(logPath, JSON.stringify({ at: new Date().toISOString(), spec: specId, pid: process.pid, argv, stdin: stdinText, prompt, directives }) + '\\n');

function cliRun(args, input) {
    // The stub must never die on a bad invocation: an unspawnable CLI is recorded and returned as a
    // failed call, so a turn reports the real reason instead of vanishing (G71 1077 R3).
    let proc;
    try {
        proc = Bun.spawnSync(['bun', 'run', cli, ...args], {
            cwd: project,
            stdin: input === undefined ? 'ignore' : Buffer.from(input),
            stdout: 'pipe',
            stderr: 'pipe',
        });
    } catch (error) {
        const detail = 'stub: CLI invocation failed: ' + (error && error.message ? error.message : String(error)) + ' (cli=' + JSON.stringify(cli) + ')';
        try { appendFileSync(logPath + '.cli', JSON.stringify({ at: new Date().toISOString(), spec: specId, args, exit: -1, stdout: '', stderr: detail }) + '\\n'); } catch {}
        process.stderr.write(detail + '\\n');
        return { exitCode: -1, stdout: '', stderr: detail };
    }
    // Every stub CLI call is logged with its exit code: a refused transition is otherwise
    // invisible from the outside and looked exactly like a hang (G71 1077 R3 diagnosis).
    try {
        appendFileSync(
            logPath + '.cli',
            JSON.stringify({
                at: new Date().toISOString(),
                spec: specId,
                args,
                exit: proc.exitCode ?? 1,
                stdout: proc.stdout.toString().slice(0, 400),
                stderr: proc.stderr.toString().slice(0, 400),
            }) + '\\n',
        );
    } catch {}
    return { exitCode: proc.exitCode ?? 1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function readJson(text) {
    const start = text.search(/[[{]/);
    return JSON.parse(text.slice(start));
}

const dispatch = /\\/sp:dev-run\\s+(\\d{4})/.exec(sources.join(' '));
const artifact = /prompt artifact:\\s*(\\S+)/.exec(prompt)?.[1];
if (artifact?.startsWith(project + '/.spur/run/')) sources.push(readFileSync(artifact, 'utf8'));
// The EXECUTOR MATRIX's stub model (task 1238): the fixture's stage is one short command-shaped
// prompt, so this turn writes the stage's declared expectFile — the engine appends the absolute
// target to the prompt — and stops. Nothing else about the turn is faked.
if (sources.join(' ').includes(${JSON.stringify(MATRIX_STUB_PROMPT)})) {
    const target = /absolute path: (\\S+)/.exec(sources.join(' '));
    const path = target !== null ? target[1] : project + '/' + ${JSON.stringify(MATRIX_TARGET_FILE)};
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'executor-matrix stub result\\n');
    process.stdout.write('stub: wrote ' + path + '\\n');
    process.exit(0);
}
if (dispatch !== null) {
    const wbs = dispatch[1];
    const directive = directives.find((entry) => entry.includes(wbs)) ?? '';
    const resumed = resumedTurn || directive.includes('--continue');
    const show = cliRun(['task', 'show', wbs, '--json']);
    const task = readJson(show.stdout);
    const manifest = task.frontmatter ?? (task.task && task.task.frontmatter) ?? {};
    const tags = Array.isArray(manifest.tags) ? manifest.tags : [];
    // Gate diagnosis: one line per dispatch-branch entry, naming what the gate will read.
    appendFileSync(logPath + '.gate', JSON.stringify({ at: new Date().toISOString(), spec: specId, wbs, resumedTurn, resumed, tags, directives }) + '\\n');
    // e2e:hang models a coder turn that must be killed mid-run: it blocks until the task is
    // resumed with --continue, which is the prompt that lets it finish.
    if (tags.includes(${JSON.stringify(HANG_TAG)}) && !resumed) {
        process.stderr.write('stub: hanging on task ' + wbs + ' until a --continue resume\\n');
        // A SIGKILLed loop cannot clean up its child: exit as soon as the parent is gone, so an
        // orphaned hang stub can never outlive the run (F7).
        const parent = process.ppid;
        for (;;) {
            await Bun.sleep(500);
            if (process.ppid !== parent || process.ppid === 1) {
                process.stderr.write('stub: parent loop gone — exiting the hung turn\\n');
                process.exit(137);
            }
        }
    }
    cliRun(['task', 'update', wbs, 'wip', '--no-lifecycle']);
    cliRun(
        ['task', 'update', wbs, '--section', 'Solution', '--from-file', '/dev/stdin', '--no-lifecycle'],
        'scripts/commands/fleet-e2e.ts:1 — the fleet-e2e stub closed ' + wbs + ' through the source-local CLI.\\n',
    );
    cliRun(
        ['task', 'update', wbs, '--section', 'Testing', '--from-file', '/dev/stdin', '--no-lifecycle'],
        'The stub drove ' + wbs + ' through the source-local CLI (todo -> wip -> testing -> done).\\n',
    );
    cliRun(['task', 'update', wbs, 'testing', '--no-lifecycle']);
    const done = cliRun(['task', 'update', wbs, 'done', '--force-done', '--reason', 'fleet-e2e stub', '--no-lifecycle', '--json']);
    process.stdout.write(done.stdout);
    process.exit(done.exitCode);
}

if (prompt.includes('status?')) {
    const inbox = cliRun(['message', 'inbox', '--agent', specId, '--json']);
    const messages = readJson(inbox.stdout).messages ?? [];
    const pending = messages.find((message) => String(message.body).includes('status?') && message.status !== 'replied');
    if (pending === undefined) {
        process.stderr.write('stub: no pending status? message in ' + specId + '\\n');
        process.exit(1);
    }
    const reply = cliRun(['message', 'reply', pending.id, 'idle']);
    process.stdout.write('replied ' + pending.id + ' (exit ' + reply.exitCode + ')\\n');
    process.exit(reply.exitCode);
}

process.stdout.write('stub: no action for this prompt\\n');
process.exit(0);
`;
}

/**
 * The pre-1081 `spur agent --help` command set, reconstructed from this repo's own history — the
 * parent of `0411c912b` ("hook-reported agent lifecycle and guest fleet occupancy (1080, 1081)"),
 * which added `report|join|leave`. A frozen historical snapshot: the visible command column is
 * `list, status, usage, doctor, run, wait, trace, start, stop, help` and, crucially, no `join`.
 * The wrapped descriptions are flattened to one line each — the probe reads the command column, not
 * commander's terminal-width wrapping, and a fixture must not depend on the reader's COLUMNS.
 */
const PRE_1081_AGENT_HELP = [
    'Usage: spur agent [options] [command]',
    '',
    'Options:',
    '  -h, --help                 display help for command',
    '',
    'Commands:',
    '  list [options]             List detected coding agents, or agent specs with --specs.',
    '  status [options]           Show agent specs with live process status and member session (requires spur self serve).',
    '  usage [options]            Run-once provider usage capture (codexbar) that refreshes quota-owned executor availability.',
    '  doctor [options] [agent]   Check agent readiness.',
    '  run [options] <prompt>     Execute a prompt or slash command via a coding agent.',
    '  wait [options] [specId]    Wait for a pinned occupant run to reach a lifecycle state. Address by spec id or --role.',
    '  trace [options] <runId>    Print one execution record: the run, its dispatch lineage, session ids and streams.',
    '  start [options] <spec-id>  Start a supervised agent process (requires spur self serve).',
    '  stop [options] <spec-id>   Stop a supervised agent process (requires spur self serve).',
    '  help [command]             display help for command',
    '',
].join('\n');

/**
 * The generated pre-1081 fixture CLI (`--guest-join-fixture`, R4). Its one job is to answer
 * `agent --help` with the pre-1081 command set above, so the guest-join predicate can be driven
 * against a CLI that does NOT register `join`. Hermetic: no machine path, no dependency on the
 * published bundle — a scratch file the harness writes and removes like the stub.
 */
function pre1081FixtureSource(): string {
    return `#!/usr/bin/env bun
// Generated by scripts/commands/fleet-e2e.ts — the pre-1081 fixture CLI (task 1077 R4).
const HELP = ${JSON.stringify(PRE_1081_AGENT_HELP)};
const argv = process.argv.slice(2);
if (argv[0] === 'agent' && (argv.includes('--help') || argv.includes('-h'))) {
    process.stdout.write(HELP + '\\n');
    process.exit(0);
}
process.stderr.write('fleet-e2e pre-1081 fixture: only agent --help is implemented\\n');
process.exit(1);
`;
}

/** `agent.fleet` for the scratch project: a planner orchestrator and one or more coders. */
function fleetConfigSection(agent = AGENT_TYPE, options: { maxWriters?: number; writerCount?: number } = {}): string {
    const writerCount = Math.max(1, options.writerCount ?? 1);
    const maxWriters = options.maxWriters === undefined ? null : Math.max(1, options.maxWriters);
    const members = Array.from({ length: writerCount }, (_, index) => {
        const id = `coder-${index + 1}`;
        return `      - { id: ${id}, role: coder, executor: ${EXECUTOR_NAME} }`;
    });
    return [
        '',
        'agent:',
        '  fleet:',
        '    enabled: true',
        '    strategy: gtd',
        ...(maxWriters === null ? [] : [`    maxWriters: ${maxWriters}`]),
        `    orchestrator: ${PLANNER_LOCAL_ID}`,
        '    members:',
        `      - { id: ${PLANNER_LOCAL_ID}, role: planner, purpose: orchestrator, executor: ${EXECUTOR_NAME} }`,
        ...members,
        '  executors:',
        `    - name: ${EXECUTOR_NAME}`,
        `      agent: ${agent}`,
        '      tier: standard',
        '      # fsWrite attestation: GTD only allocates a write-capable member (fleet-service.ts:512).',
        '      # fsRead/processSpawn: member BINDING (G75 R3) requires the full',
        '      # MEMBER_BINDING_CAPABILITIES set (fleet-guest-service.ts:189) — the attached perf',
        '      # lane binds the coder member as its fixture occupant.',
        '      executionCapabilities:',
        '        version: 1',
        '        axes:',
        '          fsRead:',
        '            state: available',
        '            provenance: native-known',
        '          fsWrite:',
        '            state: available',
        '            provenance: native-known',
        '          processSpawn:',
        '            state: available',
        '            provenance: native-known',
        '',
    ].join('\n');
}

function configureFleet(
    scratch: string,
    agent = AGENT_TYPE,
    options: { maxWriters?: number; writerCount?: number } = {},
): void {
    const path = join(scratch, '.spur/config.yaml');
    const config = parseConfigYaml(readFileSync(path, 'utf8'));
    const fleet = parseConfigYaml(fleetConfigSection(agent, options));
    config.agent = {
        ...(config.agent as Record<string, unknown> | undefined),
        ...(fleet.agent as Record<string, unknown>),
    };
    writeFileSync(path, stringifyYaml(config));
}

function fail(state: RunState, step: StepName, command: string, assertion: string, error: unknown): void {
    state.rows.set(step, {
        step,
        command,
        exitCode: 1,
        status: 'failed',
        assertion,
        evidence: `error: ${errorMessage(error)}`,
    });
}

function pass(state: RunState, step: StepName, command: string, assertion: string, evidence: string): void {
    state.rows.set(step, { step, command, exitCode: 0, status: 'passed', assertion, evidence });
}

const STEP_ONE_ASSERTION =
    'a scratch project scaffolds with a declared agent.fleet (gtd, planner-1 orchestrator, coder-1 member), the project strategy row reconciled to gtd, and a PATH stub named after the member agent type';
const STEP_TWO_ASSERTION =
    'a fleet:auto task is created through the source-local CLI and promoted to todo with a passing `task check --as wip` readiness gate';
const STEP_THREE_ASSERTION =
    'the planner and coder loops attach: a live orchestrator claim and a recorded fleet member session, with the stub first on PATH';
const STEP_FOUR_ASSERTION =
    'one keyed dispatch fleet:task:<wbs>:1 reaches the coder member, the member process runs the turn, and the task ends done';
const STEP_FIVE_ASSERTION =
    "an operator 'status?' message to the orchestrator is drained by the orchestrator loop and answered in the operator inbox";
const STEP_SIX_ASSERTION =
    'an unkeyed stdin delivery with no run row never holds dispatch; the hang task is dispatched as fleet:task:<wbs>:1 by the strategy alone (no operator message, no planner nudge); the coder loop is SIGKILLed mid-turn; the restarted loop finalizes the orphaned run errored before its first drain; and the strategy re-dispatches fleet:task:<wbs>:2 on its own';
const STEP_SEVEN_ASSERTION =
    'a joined guest occupant (agent join --role) pulls a dispatched review request through agent wait --inbox and its reply lands in the operator inbox';
// The pre-1081 row asserts the skip itself: no guest ran, so it must not carry the leg's assertion.
const STEP_SEVEN_SKIP_ASSERTION =
    'task 1081 has not landed on this tree, so the guest-join leg does not run: the row records the reason and no guest is joined';
const STEP_EIGHT_ASSERTION =
    'spur agent trace resolves the execution record of the dispatched turn: an agent node whose durable stream exists with content, over a loop-free lineage';
const STEP_NINE_ASSERTION = 'loop pids are killed, the guest leaves, and the scratch dir under $TMPDIR is removed';

const RESIDUAL_RISKS: ResidualRisk[] = [
    {
        id: 'strategy-dispatch-has-no-lineage-parent',
        summary:
            'A strategy dispatch records no parent run edge, so its execution record is a single-node lineage: the dispatch → member-turn depth of 2 requires the workflow dispatcher.',
        rootCause:
            "drainIntoPrompt sets parentRunId only from a workflow request key of the shape `<runId>/<state>` (apps/cli/src/commands/agent/shared.ts:449); the strategy's `fleet:task:<wbs>:<n>` key is deliberately excluded, so the member turn is a lineage root (packages/app/src/services/agent-run-executor.ts:364).",
        evidence:
            'the traced dispatch run reports parentRunId=null and nodes.length=1; its stream and status are still readable, which is what the step asserts.',
    },
];

function writeReceipt(state: RunState, scratch: string, path: string, guestJoinCli: Receipt['guestJoinCli']): void {
    const steps = RECEIPT_STEPS.map(
        (name) =>
            state.rows.get(name) ?? {
                step: name,
                command: '',
                exitCode: null,
                status: 'skipped' as const,
                assertion: '',
                evidence: 'step was never reached (an earlier step failed)',
            },
    );
    const receipt: Receipt = {
        schemaVersion: 1,
        generatedAt: nowLabel(),
        projectPath: scratch,
        guestJoinCli,
        ids: state.ids,
        steps,
        residualRisks: RESIDUAL_RISKS,
    };
    mkdirSync(join(REPO_ROOT, 'docs/reports'), { recursive: true });
    writeFileSync(path, `${JSON.stringify(receipt, null, 4)}\n`);
}

/** Parse `fleet-e2e` args. Unknown flags fail loudly rather than being ignored. */
function parseArgs(args: string[]): {
    injectFailure: StepName | null;
    keep: boolean;
    guestJoinFixture: boolean;
    matrix: boolean;
    perf: boolean;
    trials: number;
    realAgents: boolean;
    hostProbe: boolean;
    realHosts: boolean;
    /**
     * `--agents <csv>` as written, or `undefined` when the flag was absent. Validation belongs to
     * the MODE that consumes it (`--perf` only, since the host probe moved to a verb):
     * the two lanes have disjoint agent sets, so a shared validator would reject the other mode's
     * legitimate columns (G74 perf lane + G75 probe lane, merged 2026-10-24).
     */
    agents: string[] | undefined;
    /** `--modes <csv>` as written, or `undefined` when absent (perf lane validates + defaults). */
    modes: string[] | undefined;
} {
    let injectFailure: StepName | null = null;
    let keep = false;
    let guestJoinFixture = false;
    let matrix = false;
    let perf = false;
    let trials = 3;
    let realAgents = false;
    let hostProbe = false;
    const realHosts = false;
    let agents: string[] | undefined;
    let modes: string[] | undefined;
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--matrix') {
            // Task 1238 R3: the executor matrix is a MODE of this harness, not a second script —
            // it reuses the scratch project, the stub model and the fleet scaffolding below.
            matrix = true;
            continue;
        }
        if (arg === '--perf') {
            // Task 1273: the KPI arm — paired cold/resume trials per target agent, phase marks
            // joined from the real system-events ledger, receipts in docs/reports/.
            perf = true;
            continue;
        }
        if (arg === '--real-agents') {
            // Task 1276 (1273 Q&A, CLOSED): the paid lane is OPT-IN. The deterministic lane stubs
            // the model on PATH; this flag stops shadowing it so the member runs the installed
            // binary and a warm turn can actually be measured.
            realAgents = true;
            continue;
        }
        if (arg === '--host-probe') {
            // Task 1280 R1/R2: probe installed hosts and prove the portable loop with hooks absent.
            hostProbe = true;
            continue;
        }
        if (arg === '--real-hosts') {
            // AC3: strictly opt-in. The default lane never launches a real host.
            // `--real-hosts` belonged to the retired host-probe lane; keep parsing it so an old
            // invocation reaches the pointer instead of "unknown argument".

            continue;
        }
        if (arg === '--agents') {
            const value = args[index + 1];
            const requested = (value ?? '')
                .split(',')
                .map((entry) => entry.trim())
                .filter((entry) => entry !== '');
            if (requested.length === 0) {
                const known = PERF_AGENTS.join(', ');
                throw new Error(`--agents expects a csv of: ${known}`);
            }
            agents = requested;
            index++;
            continue;
        }
        if (arg === '--trials') {
            const value = args[index + 1];
            const parsed = value === undefined ? Number.NaN : Number.parseInt(value, 10);
            if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
                throw new Error('--trials expects an integer 1..10 (trials per agent per mode)');
            }
            trials = parsed;
            index++;
            continue;
        }
        if (arg === '--guest-join-fixture') {
            // R4 skip arm: point the guest-join predicate at the generated pre-1081 fixture CLI.
            guestJoinFixture = true;
            continue;
        }
        if (arg === '--modes') {
            // Task 1283: select which perf modes run. Validation (and the default set) belongs
            // to the perf lane — `--host-probe` shares the generic parser, not the contract.
            const value = args[index + 1];
            modes = (value ?? '')
                .split(',')
                .map((entry) => entry.trim())
                .filter((entry) => entry !== '');
            index++;
            continue;
        }
        if (arg === '--keep') {
            // Diagnostics keep the scratch project after the run: teardown normally removes it,
            // which used to destroy the only evidence a failed step had (stub prompts, DB rows).
            keep = true;
            continue;
        }
        if (arg === '--inject-failure') {
            const value = args[index + 1];
            if (value === undefined || !(RECEIPT_STEPS as readonly string[]).includes(value)) {
                throw new Error(`--inject-failure expects one of: ${RECEIPT_STEPS.join(', ')}`);
            }
            injectFailure = value as StepName;
            index++;
            continue;
        }
        throw new Error(
            `unknown argument "${arg}" (usage: fleet-e2e [--inject-failure <step>] [--guest-join-fixture] [--keep] | --matrix | --perf [--trials <n>] [--real-agents] [--agents <csv>] [--modes <csv>] | --host-probe [--real-hosts] [--agents <csv>])`,
        );
    }
    return {
        injectFailure,
        keep,
        guestJoinFixture,
        matrix,
        perf,
        trials,
        realAgents,
        hostProbe,
        realHosts,
        agents,
        modes,
    };
}

/**
 * The `--perf` argument surface alone (task 1276). `runFleetE2e` shares {@link parseArgs}; this
 * re-parse exists so the perf lane's defaults (`--agents` → every target, `--real-agents` off) are
 * pinned by a test without invoking the harness.
 */
export function parsePerfArgs(args: string[]): {
    trials: number;
    realAgents: boolean;
    agents: readonly string[];
    modes: readonly PerfMode[];
    keep: boolean;
} {
    const parsed = parseArgs(args);
    // The perf lane's own contract (1273 R4): unknown columns fail loudly instead of measuring
    // nothing, and an absent `--agents` means every target. The generic parse cannot do either —
    // `--host-probe` runs the same flag against a different agent set.
    const agents = parsed.agents ?? PERF_AGENTS;
    const unknown = agents.filter((name) => !(PERF_AGENTS as readonly string[]).includes(name));
    if (unknown.length > 0) throw new Error(`--agents expects a csv of: ${PERF_AGENTS.join(', ')}`);
    return {
        trials: parsed.trials,
        realAgents: parsed.realAgents,
        agents,
        modes: perfModesOf(parsed.modes),
        keep: parsed.keep,
    };
}

/**
 * Validate `--modes` (task 1283): absent means every mode; unknown names fail loudly instead of
 * silently measuring a subset. Present-but-empty (e.g. an unset `$MODES`) fails the same way —
 * it would measure nothing yet still emit a receipt — and duplicates dedupe so a repeated name
 * cannot double-run a lane's samples (task 1285). Shared by `parsePerfArgs` and the direct
 * `runFleetE2e` entry.
 */
export function perfModesOf(csv: string[] | undefined): readonly PerfMode[] {
    if (csv !== undefined && csv.length === 0)
        throw new Error(`--modes expects a csv of: ${ALL_PERF_MODES.join(', ')}`);
    const deduped = [...new Set(csv ?? ALL_PERF_MODES)];
    const unknown = deduped.filter((mode) => !ALL_PERF_MODES.includes(mode as PerfMode));
    if (unknown.length > 0) throw new Error(`--modes expects a csv of: ${ALL_PERF_MODES.join(', ')}`);
    return deduped as readonly PerfMode[];
}

interface AgentCommandProbe {
    verb: string;
    /** The interrogated CLI's `agent --help` command column contains `verb`. */
    listed: boolean;
    /** The probe invocation itself: recorded as the guest-join row's command/exitCode (R2). */
    help: CliResult;
}

/**
 * R4 (task 1081): `agent join|leave|wait --inbox` land with 1081, so the guest-join leg may run
 * only on a tree that registers them. `spur agent join --help` cannot answer that question:
 * commander falls through to the PARENT command for an unknown verb, so pre-1081
 * `agent join --help` exited 0 and printed the same `spur agent [options] [command]` help that
 * `agent bogus --help` prints today — verified on this tree, both exit 0. The parent help's
 * command list is the observable that differs: the `join [options]` line is listed only once
 * 1081 has landed. `cliEntry`/`cliLabel` are parameters so the SAME predicate can be driven against
 * the source-local transport AND the generated pre-1081 fixture (`--guest-join-fixture`); only ever
 * exercising the landed direction is how the exit-code probe passed review as a no-op.
 */
export function probeAgentCommand(
    scratch: string,
    verb: string,
    cliEntry: string = CLI_ENTRY,
    cliLabel = 'spur',
): AgentCommandProbe {
    const help = cliOkAs(cliEntry, cliLabel, ['agent', '--help'], scratch);
    // The command column is indented exactly two spaces; wrapped description lines are not.
    const listed = help.stdout.split('\n').some((line) => /^ {2}(\S+)/.exec(line)?.[1] === verb);
    return { verb, listed, help };
}

/** The guest-join predicate in boolean form (the observable the skip arm branches on). */
export function agentCommandListed(scratch: string, verb: string): boolean {
    return probeAgentCommand(scratch, verb).listed;
}

// ── executor matrix (task 1238 R2/R3) ───────────────────────────────────────────────────────────
//
// The matrix runs the tracked fixture under the three executors and compares what each run LEFT
// BEHIND — the action sequence in the trace and the receipt's key shape — instead of comparing what
// each executor printed. Every verdict below is a pure function of observations, so the decision
// contract is testable without a scratch fleet (fleet-e2e-matrix.test.ts pins the failure modes).

/** The action sequence a run's trace reported — the thing all three executors must share. */
export function matrixActionsOf(events: readonly Record<string, unknown>[]): MatrixActionStep[] {
    return events
        .filter((event) => event.kind === 'action')
        .map((event) => ({
            node: String(event.node ?? ''),
            actionKind: String(event.actionKind ?? ''),
            status: String(event.status ?? ''),
        }));
}

/**
 * The receipt's SHAPE: its sorted key names, joined. Values (run id, timestamps, executor) are
 * volatile; only which fields exist is the contract. A string, not an array, so the written
 * receipt stays one line per column and formats identically to the rest of `docs/reports/`.
 */
export function receiptShapeOf(receipt: Record<string, unknown>): string {
    return Object.keys(receipt).sort().join(',');
}

/**
 * The host column's verdict (design §3.2): the run must PAUSE at the stage with a work item, a
 * receipt naming another run must be REFUSED, and the real receipt must resume it to done.
 */
export function hostColumnVerdict(probe: MatrixHostProbe): MatrixVerdict {
    if (probe.pause === null) {
        return { status: 'failed', reason: 'the host run never paused with a work item at the agent.run stage' };
    }
    if (probe.mismatchedReceiptExitCode === null || probe.mismatchedReceiptExitCode === 0) {
        return {
            status: 'failed',
            reason: 'a receipt naming another run was not refused, so the resume is not bound to the paused run',
        };
    }
    if (probe.finalState !== 'done') {
        return {
            status: 'failed',
            reason: `the resumed run ended at '${probe.finalState ?? 'unknown'}', expected done`,
        };
    }
    return { status: 'passed', reason: null };
}

/**
 * A subprocess or fleet column's verdict: done plus a durable receipt naming THAT executor. A
 * column that could not run at all is `blocked` and names the scaffolding precondition — never a
 * pass, because a column that did not run proves nothing (task 1238 R3).
 */
export function runColumnVerdict(executor: MatrixExecutor, probe: MatrixRunProbe): MatrixVerdict {
    if (probe.precondition !== undefined && probe.precondition !== null && probe.precondition !== '') {
        return { status: 'blocked', reason: probe.precondition };
    }
    if (probe.finalState !== 'done') {
        return {
            status: 'failed',
            reason: `the ${executor} run ended at '${probe.finalState ?? 'unknown'}', expected done`,
        };
    }
    if (probe.receiptExecutor === null) {
        return { status: 'failed', reason: `the ${executor} run reached done without a durable receipt` };
    }
    if (probe.receiptExecutor !== executor) {
        return {
            status: 'failed',
            reason: `the ${executor} column's receipt names executor '${probe.receiptExecutor}'`,
        };
    }
    return { status: 'passed', reason: null };
}

/**
 * Compare the columns (1238 R2): every column that RAN must show the same action sequence and the
 * same receipt shape as the first one that ran. A blocked column is excluded from the comparison —
 * it has no run to compare — but a blocked column that does not name its precondition is itself a
 * mismatch, because that is the one way a block could hide.
 */
export function compareMatrixColumns(columns: readonly MatrixColumn[]): string[] {
    const mismatches: string[] = [];
    for (const column of columns) {
        if (column.status === 'blocked' && (column.precondition === null || column.precondition === '')) {
            mismatches.push(`${column.executor}: blocked without a named precondition`);
        }
    }
    const compared = columns.filter((column) => column.status !== 'blocked');
    const reference = compared[0];
    if (reference === undefined) return mismatches;
    for (const column of compared.slice(1)) {
        if (JSON.stringify(column.actions) !== JSON.stringify(reference.actions)) {
            mismatches.push(
                `${column.executor}: action sequence differs from ${reference.executor}'s ` +
                    `(${JSON.stringify(column.actions)} vs ${JSON.stringify(reference.actions)})`,
            );
        }
        if (column.receiptShape !== reference.receiptShape) {
            mismatches.push(
                `${column.executor}: receipt shape differs from ${reference.executor}'s ` +
                    `(${column.receiptShape} vs ${reference.receiptShape})`,
            );
        }
    }
    return mismatches;
}

/** 0 = every column passed; 1 = a column ran and broke the contract; 2 = a column was blocked. */
export function matrixExitCode(columns: readonly MatrixColumn[]): number {
    if (columns.some((column) => column.status === 'failed')) return 1;
    if (columns.some((column) => column.status === 'blocked')) return 2;
    return 0;
}

/** The matrix receipt (task 1238 R3) — the feature's repeatable E2E artifact. */
interface MatrixReceipt {
    schemaVersion: number;
    generatedAt: string;
    fixture: string;
    projectPath: string;
    columns: MatrixColumn[];
    comparison: {
        identical: boolean;
        /** How many columns actually ran — a two-column "identical" must never read as three. */
        compared: number;
        mismatches: string[];
    };
}

/** A workflow run's `--json` result, narrowed to what the matrix reads. */
interface MatrixRunResult {
    runId: string;
    status: string;
    finalState: string;
    reason?: string;
    pause?: { kind?: string; workItem?: { runId?: string; state?: string; expectFiles?: string[] } };
}

/**
 * Scaffold the matrix's own scratch project: a git repo, a project DB, the declared fleet (the
 * fleet column runs on the SAME scaffolding the fleet E2E uses) and a `bin/` holding the stub
 * model plus a `bun` shim, so the whole run resolves one fake agent and never touches an agent
 * installed on the operator's machine.
 */
async function scaffoldMatrixProject(scratch: string, binDir: string, env: Record<string, string>): Promise<string> {
    mkdirSync(binDir, { recursive: true });
    Bun.spawnSync(['git', 'init', '-q', '.'], { cwd: scratch });
    cliOk(['self', 'init', '--json'], scratch, { env });
    mkdirSync(join(scratch, 'docs/tasks'), { recursive: true });
    configureFleet(scratch);
    writeFileSync(join(binDir, AGENT_TYPE), stubSource());
    chmodSync(join(binDir, AGENT_TYPE), 0o755);
    // The stub's shebang is `#!/usr/bin/env bun`: without a bun on this controlled PATH the agent
    // is unspawnable and every column looks like a dispatch failure instead of a stub turn.
    writeFileSync(join(binDir, 'bun'), `#!/bin/sh\nexec ${process.execPath} "$@"\n`);
    chmodSync(join(binDir, 'bun'), 0o755);
    return scratch;
}

/** One workflow run of the fixture under one executor, and the artifacts it left. */
async function matrixColumn(
    scratch: string,
    executor: MatrixExecutor,
    run: MatrixRunResult,
    env: Record<string, string>,
): Promise<MatrixColumn> {
    const receiptFile = join(scratch, '.spur/run', run.runId, 'receipts', 'work.json');
    const receiptExecutor = existsSync(receiptFile)
        ? ((JSON.parse(readFileSync(receiptFile, 'utf8')) as { executor?: string }).executor ?? null)
        : null;
    const shape = existsSync(receiptFile)
        ? receiptShapeOf(JSON.parse(readFileSync(receiptFile, 'utf8')) as Record<string, unknown>)
        : '';
    const trace = jsonOk<{ events: Record<string, unknown>[] }>(['workflow', 'trace', run.runId, '--json'], scratch, {
        env,
    });
    const verdict = runColumnVerdict(executor, { finalState: run.finalState, receiptExecutor });
    return {
        executor,
        status: verdict.status,
        runId: run.runId,
        finalState: run.finalState,
        actions: matrixActionsOf(trace.events),
        receiptShape: shape,
        precondition: verdict.status === 'blocked' ? verdict.reason : null,
        evidence:
            verdict.reason ??
            `${executor}: ${run.status} -> ${run.finalState}; receipt=${receiptExecutor ?? 'none'}; actions=${matrixActionsOf(trace.events).length}`,
    };
}

/**
 * The stable name of a fleet column's failed precondition. The dispatch reason carries volatile
 * ids (the scratch member instance and the run), which would make the receipt differ on every
 * run; the CLASS is what the operator acts on. Anything unrecognized passes through unchanged —
 * an unnamed block is never silently generalized.
 */
export function matrixPrecondition(reason: string): string {
    const invalid = /Invalid agent id "([^"]+)"/.exec(reason);
    if (invalid !== null) {
        return (
            `fleet dispatch rejected the sender id '${(invalid[1] ?? '').replace(/[0-9a-f-]{36}/i, '<runId>')}' ` +
            '(validateAgentId: 2-64 chars, lowercase alphanumeric, "_" or "-") — the fleet surface cannot post ' +
            'a keyed message from a workflow run'
        );
    }
    return reason;
}

/** Token-minimal receipt for a column that could not run: `blocked` NAMES the precondition. */
function blockedColumn(executor: MatrixExecutor, precondition: string): MatrixColumn {
    return {
        executor,
        status: 'blocked',
        runId: null,
        finalState: null,
        actions: [],
        receiptShape: '',
        precondition,
        evidence: `blocked: ${precondition}`,
    };
}

export async function runExecutorMatrix(options: { keep?: boolean } = {}): Promise<number> {
    const scratch = join(realpathSync(tmpdir()), `spur-executor-matrix-${Date.now()}`);
    const binDir = join(scratch, 'bin');
    // The registry files live in the scratch dir: the matrix must not contend for (or write) the
    // operator's global project registry, which is what a sibling spur process's lock blocks.
    const env = {
        PATH: matrixPath(binDir),
        SPUR_HITL_AUTO_APPROVE: '1',
        SPUR_PROJECTS_FILE: join(scratch, 'projects.json'),
        SPUR_SLASH_COMMANDS_FILE: join(scratch, 'slash_commands.json'),
    };
    const columns: MatrixColumn[] = [];
    let db: Awaited<ReturnType<typeof createMigratedDb>> | undefined;
    const loopPids: number[] = [];

    try {
        await scaffoldMatrixProject(scratch, binDir, env);

        // ── host ────────────────────────────────────────────────────────────────
        try {
            // A host run PAUSES: `spur workflow run` exits 1 for any non-done status, so this reads
            // the JSON rather than treating the pause as a harness error.
            const run = jsonOf<MatrixRunResult>(
                cli(['workflow', 'run', MATRIX_FIXTURE_PATH, '--vars', '{"executor":"host"}', '--json'], scratch, {
                    env,
                }),
            );
            const workItem = run.pause?.workItem;
            const pause =
                run.status === 'paused' && workItem?.state === 'work' && workItem.runId === run.runId
                    ? { runId: run.runId, state: 'work', expectFiles: workItem.expectFiles ?? [] }
                    : null;
            // The mismatch probe: a receipt whose runId is NOT this run must be refused. It is
            // written beside the real one so the refusal is never served from a stale path.
            const mismatched = join(scratch, '.spur/run', run.runId, 'receipts', 'mismatched.json');
            mkdirSync(dirname(mismatched), { recursive: true });
            writeFileSync(
                mismatched,
                JSON.stringify(
                    {
                        runId: 'not-this-run',
                        state: 'work',
                        executor: 'host',
                        outcome: 'done',
                        startedAt: new Date().toISOString(),
                        finishedAt: null,
                        files: [],
                        reason: null,
                    },
                    null,
                    2,
                ),
            );
            const refused = cli(
                ['workflow', 'continue', run.runId, '--answer-text', mismatched, '--yes', '--json'],
                scratch,
                { env },
            );
            // The host's work: write the declared artifact, then its receipt (design §4.2).
            mkdirSync(join(scratch, '.spur/run'), { recursive: true });
            writeFileSync(join(scratch, MATRIX_TARGET_FILE), 'executor-matrix host result\n');
            const receiptFile = join(scratch, '.spur/run', run.runId, 'receipts', 'work.json');
            writeFileSync(
                receiptFile,
                JSON.stringify(
                    {
                        runId: run.runId,
                        state: 'work',
                        executor: 'host',
                        outcome: 'done',
                        startedAt: new Date().toISOString(),
                        finishedAt: new Date().toISOString(),
                        files: [MATRIX_TARGET_FILE],
                        reason: null,
                    },
                    null,
                    2,
                ),
            );
            const resumed = jsonOk<MatrixRunResult>(
                ['workflow', 'continue', run.runId, '--answer-text', receiptFile, '--yes', '--json'],
                scratch,
                { env },
            );
            const verdict = hostColumnVerdict({
                pause,
                mismatchedReceiptExitCode: refused.exitCode,
                finalState: resumed.finalState,
            });
            const trace = jsonOk<{ events: Record<string, unknown>[] }>(
                ['workflow', 'trace', run.runId, '--json'],
                scratch,
                { env },
            );
            columns.push({
                executor: 'host',
                status: verdict.status,
                runId: run.runId,
                finalState: resumed.finalState,
                actions: matrixActionsOf(trace.events),
                receiptShape: receiptShapeOf(JSON.parse(readFileSync(receiptFile, 'utf8')) as Record<string, unknown>),
                precondition: null,
                evidence:
                    verdict.reason ??
                    `paused at work with the work item; mismatched receipt refused (exit ${refused.exitCode}); resumed -> ${resumed.finalState}`,
            });
        } catch (error) {
            columns.push({
                executor: 'host',
                status: 'failed',
                runId: null,
                finalState: null,
                actions: [],
                receiptShape: '',
                precondition: null,
                evidence: `error: ${errorMessage(error)}`,
            });
        }

        // ── subprocess ──────────────────────────────────────────────────────────
        try {
            const run = jsonOk<MatrixRunResult>(['workflow', 'run', MATRIX_FIXTURE_PATH, '--json'], scratch, { env });
            columns.push(await matrixColumn(scratch, 'subprocess', run, env));
        } catch (error) {
            columns.push({
                executor: 'subprocess',
                status: 'failed',
                runId: null,
                finalState: null,
                actions: [],
                receiptShape: '',
                precondition: null,
                evidence: `error: ${errorMessage(error)}`,
            });
        }

        // ── fleet: the scratch fleet this harness scaffolds, or a named precondition ──
        let precondition: string | null = null;
        let coderId: string | null = null;
        try {
            const specs = jsonOk<{ specs: Array<{ id: string }> }>(['agent', 'list', '--specs', '--json'], scratch, {
                env,
            });
            coderId = specs.specs.map((spec) => spec.id).find((id) => id.endsWith(`-${CODER_LOCAL_ID}`)) ?? null;
            if (coderId === null) throw new Error(`the scratch fleet declared no ${CODER_LOCAL_ID} member`);
            db = await createMigratedDb({ url: join(scratch, '.spur/spur.db') });
            const openDb = db;
            // The loop inherits the matrix's whole env: its PATH (stub + shim) and the scratch
            // registry, so it neither resolves a real agent nor contends for the operator's
            // global `projects.json` lock.
            loopPids.push(spawnLoop(scratch, matrixRunState(scratch, binDir), coderId, '-matrix', env));
            await pollUntil(
                "the fleet coder's recorded member session",
                async () => {
                    const sessions = await readMemberSessions(openDb, [coderId ?? '']);
                    return sessions.size > 0 ? sessions : undefined;
                },
                BOUNDS.loops,
            );
        } catch (error) {
            precondition = `fleet scaffolding: ${errorMessage(error)}`;
        }
        if (precondition !== null) {
            columns.push(blockedColumn('fleet', precondition));
        } else {
            try {
                const result = cli(
                    ['workflow', 'run', MATRIX_FIXTURE_PATH, '--vars', '{"executor":"fleet"}', '--json'],
                    scratch,
                    { env },
                );
                const run = jsonOf<MatrixRunResult>(result);
                const column = await matrixColumn(scratch, 'fleet', run, env);
                // A fleet surface that is unavailable BEFORE dispatch is the scaffolding
                // precondition, not a contract failure: report it blocked and name it.
                if (column.status === 'failed' && /fleet executor unavailable/i.test(run.reason ?? '')) {
                    columns.push(
                        blockedColumn('fleet', matrixPrecondition(run.reason ?? 'fleet executor unavailable')),
                    );
                } else {
                    columns.push(column);
                }
            } catch (error) {
                columns.push({
                    executor: 'fleet',
                    status: 'failed',
                    runId: null,
                    finalState: null,
                    actions: [],
                    receiptShape: '',
                    precondition: null,
                    evidence: `error: ${errorMessage(error)}`,
                });
            }
        }
    } finally {
        for (const pid of loopPids) {
            try {
                process.kill(pid, 'SIGTERM');
            } catch {
                /* already gone */
            }
        }
        if (db !== undefined) {
            try {
                db.close();
            } catch {
                /* the scratch db is removed with the dir */
            }
        }
        const resolvedScratch = resolve(scratch);
        const resolvedTmp = realpathSync(tmpdir());
        // `--keep` keeps the scratch project for diagnosis (loop logs, DB rows, stub prompts);
        // a removed scratch destroys the only evidence a blocked column had.
        if (options.keep === true) {
            console.log(`executor matrix: scratch kept at ${resolvedScratch} (--keep)`);
        } else if (resolvedScratch.startsWith(`${resolvedTmp}/`)) {
            try {
                rmSync(resolvedScratch, { recursive: true, force: true });
            } catch {
                /* best effort: the receipt is already the evidence */
            }
        }
    }

    const mismatches = compareMatrixColumns(columns);
    const receipt: MatrixReceipt = {
        schemaVersion: 1,
        generatedAt: nowLabel(),
        fixture: 'packages/app/tests/fixtures/1238/executor-matrix-fixture.yaml',
        projectPath: scratch,
        columns,
        comparison: {
            identical: mismatches.length === 0,
            compared: columns.filter((column) => column.status !== 'blocked').length,
            mismatches,
        },
    };
    mkdirSync(dirname(MATRIX_RECEIPT_PATH), { recursive: true });
    writeFileSync(MATRIX_RECEIPT_PATH, `${JSON.stringify(receipt, null, 4)}\n`);

    console.log(`executor matrix receipt: ${MATRIX_RECEIPT_PATH}`);
    for (const column of columns) {
        const word = column.status === 'passed' ? 'ok  ' : column.status === 'blocked' ? 'BLOCK' : 'FAIL';
        console.log(`  ${word} ${column.executor}: ${trimmed(column.evidence, 160)}`);
    }
    for (const mismatch of mismatches) console.error(`executor matrix: ${mismatch}`);
    return matrixExitCode(columns);
}

/** The loop-side state the matrix's fleet column needs (the stub binary and its prompt log). */
function matrixRunState(scratch: string, binDir: string): RunState {
    return {
        scratch,
        binDir,
        stubPath: join(binDir, AGENT_TYPE),
        stubLog: join(scratch, 'stub-prompts.jsonl'),
        plannerId: '',
        coderId: '',
        featureId: null,
        wbs: null,
        dispatchMessageId: null,
        dispatchRunId: null,
        replyMessageId: null,
        guestId: null,
        guestJoinCliEntry: CLI_ENTRY,
        guestJoinCliLabel: 'spur',
        loopPids: [],
        rows: new Map(),
        ids: {},
    };
}

// ── Host capability probe — the REPORT moved to `spur agent doctor-hosts` (A94 1414) ──
// The capability rows are a shipped verb now; the guest-join E2E that lived here stays in this
// repository fixture lane (`--host-probe`), which is where a real host may be launched.
// ══════════════════════════════ Perf mode (task 1273) ══════════════════════════════

/** Stable receipt names — overwritten each run, same policy as the E2E receipt (1077 Q&A). */
const PERF_RECEIPT_JSON = join(REPO_ROOT, 'docs/reports/fleet-perf-receipt.json');
const PERF_RECEIPT_MD = join(REPO_ROOT, 'docs/reports/fleet-perf-receipt.md');
/** The KPI target matrix (task Q&A): the agents the fleet measures. */
const PERF_AGENTS = ['claude', 'codex', 'pi'] as const;

/**
 * The perf modes (task 1283): `supervised-cold`/`supervised-warm` are 1273/1276's keyed task-turn
 * lanes. `--modes` selects the subset to run. The retired `attached-ready` lane went with the
 * occupant-wait modules (G82 1544).
 */
/**
 * G76 1346 adds `batch`: the serial-vs-parallel integration-queue lane. It measures the ORCHESTRATION
 * (real lanes, real queue, deterministic member/gate windows), not an agent, and writes its own
 * `docs/reports/fleet-perf-batch-<date>.json` receipt.
 */
const ALL_PERF_MODES = ['supervised-cold', 'supervised-warm', 'batch'] as const;
export type PerfMode = (typeof ALL_PERF_MODES)[number];
/** One trial's deadline. The stub lane settles in seconds; this only bounds a genuinely hung turn. */
const PERF_TRIAL_TIMEOUT_MS = 90_000;
/**
 * The real-agent lane's deadline (task 1331). A real model turn runs the same pipeline the task
 * would in a repository — implement, quality gate and review — so the stub's 90 s bound fails a
 * healthy turn as `timed-out`. 15 minutes keeps a hung turn bounded while letting a real one settle.
 */
const PERF_REAL_TRIAL_TIMEOUT_MS = 900_000;
/** The fixed workload every trial runs — identical text, so the digest pins what was measured. */
const PERF_WORKLOAD = {
    title: 'Fleet perf trial task',
    ac: 'Scenario: AC1 - the fleet coder member closes this perf-trial task (req: R1)\n',
    design: 'The inbox-only GTD fleet dispatches this task to coder-1; the member process closes it.\n',
} as const;

const PERF_BATCH_WORKLOAD = {
    requirements:
        '- [ ] R1. Create results/{task}.json with task `{task}`, result `ready`, and digest equal to the lowercase SHA-256 of `{task}:ready`; validate it with the existing check.\n',
    ac: 'Scenario: AC1 - this task has a valid result artifact and passes the existing workload check (req: R1)\n',
    design: 'Write results/{task}.json using the exact fields in R1. Do not change tests or gate configuration. Run bun run check. Complete this task through the normal Spur pipeline. The benchmark harness commits completed lanes after the native worker exits and the task passes the done check. Do not commit or wait for commit approval. The generated feature INDEX is ignored to avoid derived-index conflicts between independent writers.\n',
} as const;

export type PerfTrialStatus = 'validated' | 'failed' | 'timed-out' | 'cancelled';

/** One observed phase mark, joined from the system_events ledger (`fleet.phase.*`). */
export interface PerfPhaseMark {
    phase: string;
    at: string;
    /** In-process monotonic offset (ms) when the producer reported one. */
    monotonicMs?: number;
    /** Correlation id when the mark carries one (claim/turn marks). */
    executionId?: string;
}

/**
 * The perf modes a trial ran under (task 1283): the workload, model/provider/reasoning columns and
 * trial-status vocabulary stay identical across lanes so the rows remain comparable (AC1).
 */
export interface PerfTrial {
    agent: string;
    mode: 'cold' | 'resume' | 'warm' | 'ephemeral';
    model: string;
    provider: string;
    reasoning: string;
    tokens: 'unavailable';
    resources: 'unavailable';
    status: PerfTrialStatus;
    /** enqueue → contract-validated, UTC wall clock on one host (same clock domain). */
    durationMs?: number;
    phases: PerfPhaseMark[];
    runId?: string;
    key?: string;
    /** The binary that executed the turn: the stub in this lane; host binaries stay provenance. */
    binary: { path: string; version: string | null } | null;
    /** The real host binary's `--version` — comparison context, not what ran. */
    hostBinaryVersion?: string;
    reason?: string;
}

export type { PerfMeasured } from './fleet-e2e-turn-perf';

/**
 * The warm-lane row (task 1276, G74 R1/AC1). Unlike `cold`/`resume` this row is QUALIFICATION
 * evidence, not a measurement: it names the installed binary, the version the driver was verified
 * against, and the driver's own verdict. It carries no latency — the lane's only trial modes are
 * `cold` and `resume`, so any number here would be a cold turn wearing a warm label, which is the
 * exact overclaim AC1 forbids.
 */
export interface PerfWarm {
    status: 'qualified' | 'unsupported';
    /** The driver's verdict, mirrored so a reader never has to re-derive it from `status`. */
    qualified: boolean;
    /** Probed binary; checkout-local paths are relative to the repository root. Null when absent. */
    binary: { path: string; version: string | null } | null;
    /** ts-ai-runner's registered driver for this agent (`null` = none registered yet). */
    driver: string | null;
    /** `AGENT_SESSION_CAPABILITY.<agent>.verifiedAgainst` — what the driver was verified against. */
    verifiedVersion: string | null;
    /** Pi's host PATH install, recorded apart from the selected executable (the repo pins no Pi). */
    provenance?: PiProvenance;
    reason?: string;
}

interface PiProvenance {
    host: WarmProbe['binary'];
}

/** What {@link warmRow} needs: the registered driver plus the probed binary identity. */
export interface WarmProbe {
    driver: TurnSessionDriver | null;
    binary: { path: string; version: string | null } | null;
    verifiedVersion: string | null;
    provenance?: PiProvenance;
}

/**
 * Decide one agent's warm row (task 1276 R1). The driver's own `qualify()` is the ONLY verdict —
 * this function never second-guesses a version itself, so a new qualified release only needs the
 * driver to move. Every refusal keeps a name and still records the binary it refused (AC1: the
 * row says WHICH binary was qualified or refused).
 */
export function warmRow(agent: string, probe: WarmProbe): PerfWarm {
    // Persist local binary identities relative to the checkout; qualify the original probe below.
    const binary = receiptBinary(probe.binary);
    const base = {
        binary,
        driver: probe.driver?.agent ?? null,
        verifiedVersion: probe.verifiedVersion,
        ...(probe.provenance === undefined
            ? {}
            : {
                  provenance: { host: receiptBinary(probe.provenance.host) },
              }),
    };
    if (probe.driver === null) {
        return {
            ...base,
            status: 'unsupported',
            qualified: false,
            reason: `no turn-session driver registered for agent '${agent}'`,
        };
    }
    if (probe.binary === null) {
        return { ...base, status: 'unsupported', qualified: false, reason: `${agent}: no installed binary resolved` };
    }
    if (probe.binary.version === null) {
        return {
            ...base,
            status: 'unsupported',
            qualified: false,
            reason: `${agent}: installed binary version could not be probed`,
        };
    }
    const qualification = probe.driver.qualify(probe.binary as TurnBinary);
    if (!qualification.qualified) {
        return { ...base, status: 'unsupported', qualified: false, reason: qualification.reason };
    }
    return { ...base, status: 'qualified', qualified: true };
}

function receiptBinary(binary: WarmProbe['binary']): WarmProbe['binary'] {
    if (binary === null) return null;
    return {
        ...binary,
        // External paths are tracked receipt content: never publish the operator's home directory.
        path: binary.path.startsWith(`${resolve(REPO_ROOT)}/`)
            ? relative(REPO_ROOT, binary.path)
            : redactProbeOutput(binary.path),
    };
}

/** Bound every provenance probe too; a failed/hung version command supplies no qualified version. */
function probeVersion(command: { command: string; args: string[] }, timeoutMs: number): WarmProbe['binary'] {
    try {
        const proc = Bun.spawnSync([command.command, ...command.args], {
            stdout: 'pipe',
            stderr: 'pipe',
            timeout: timeoutMs,
            killSignal: 'SIGKILL',
        });
        return {
            path: Bun.which(command.command) ?? command.command,
            version:
                proc.exitCode === 0 ? (/[0-9]+\.[0-9]+\.[0-9]+[^\s]*/.exec(proc.stdout.toString())?.[0] ?? null) : null,
        };
    } catch {
        return null;
    }
}

/**
 * Probe the installed binary for the warm lane. Version parsing mirrors the runner's own
 * `resolveTurnBinary` (first `x.y.z` token on stdout), so the row qualifies exactly the binary a
 * real turn would spawn.
 */
export function probeWarm(agent: string, timeoutMs = 5_000): WarmProbe {
    const driver = TURN_SESSION_DRIVERS.get(agent as AgentName) ?? null;
    let verifiedVersion: string | null = null;
    try {
        verifiedVersion = getAgentSessionCapability(agent as AgentName).verifiedAgainst;
    } catch {
        // An agent ts-ai-runner does not know has no capability row; the driver lookup already
        // refused it, so this stays evidence-free rather than throwing out of the perf lane.
        verifiedVersion = null;
    }
    let binary: WarmProbe['binary'] = null;
    try {
        binary = probeVersion(getAgentShim(agent as AgentName).getVersionCommand(), timeoutMs);
    } catch {
        binary = null;
    }
    if (agent !== 'pi') return { driver, binary, verifiedVersion };
    // `bun run` prepends the repository bin directory. Remove only that directory to identify
    // the host installation; never substitute it for the executable actually selected.
    const repositoryBin = resolve(REPO_ROOT, 'node_modules/.bin');
    const hostPath = (getEnvVar('PATH') ?? '')
        .split(':')
        .filter((path) => resolve(path) !== repositoryBin)
        .join(':');
    const hostPi = Bun.which('pi', { PATH: hostPath });
    return {
        driver,
        binary,
        verifiedVersion,
        provenance: {
            host: hostPi === null ? null : probeVersion({ command: hostPi, args: ['--version'] }, timeoutMs),
        },
    };
}

/**
 * Second-batch probe rows (task 1283 AC3): agents named by R3 that have no turn-session driver
 * yet. Each row reuses {@link PerfWarm} — QUALIFICATION evidence (driver verdict + probed binary),
 * never a latency — and stays OUT of every gain computation.
 */
const PERF_BATCH2_AGENTS = [
    ['grok-build', 'grok'],
    ['antigravity-cli', 'antigravity'],
] as const;

export interface PerfReceipt {
    schemaVersion: 1;
    generatedAt: string;
    revision: string;
    repeatCommand: string;
    workloadDigest: string;
    targets: { provisional: true; note: string; agents: readonly string[] };
    /** The modes this run selected (`--modes`; the full set when absent). */
    modes: readonly PerfMode[];
    trials: PerfTrial[];
    /** `warmTurns` measures supervised-warm on the shared workload; `warm` stays the qualification row. */
    measured: Record<
        string,
        {
            cold: PerfMeasured;
            resume: PerfMeasured;
            warm: PerfWarm;
            warmTurns?: PerfMeasured;
        }
    >;
    /** The paired deterministic lane; absent when neither supervised mode was selected. */
    turnComparison?: TurnPerfComparison;
    /** R3 second-batch probes — qualification rows only, excluded from gains. */
    batch2Probes: Array<{ agent: string } & PerfWarm>;
}

/** `--version` of the real host binary (probe targets), or null when absent. */
function hostBinaryVersion(bin: string): string | undefined {
    const proc = Bun.spawnSync([bin, '--version'], { stdout: 'pipe', stderr: 'pipe' });
    const text = proc.stdout.toString().trim().split('\n')[0] ?? '';
    return proc.exitCode === 0 && text !== '' ? text : undefined;
}

/** One agent column's scratch project: the E2E leg-1 scaffold, verbatim primitives. */
export async function scaffoldPerfProject(
    agent: string,
    options: { realAgents: boolean; maxWriters?: number; writerCount?: number; batchWorkload?: boolean } = {
        realAgents: false,
    },
): Promise<{
    scratch: string;
    binDir: string;
    stubPath: string;
    stubLog: string;
    plannerId: string;
    coderId: string;
    coderIds: string[];
    loopPids: number[];
    openDb(): Promise<Awaited<ReturnType<typeof createMigratedDb>>>;
}> {
    const scratch = join(realpathSync(tmpdir()), `spur-fleet-perf-${agent}-${Date.now()}`);
    const binDir = join(scratch, 'bin');
    const stubPath = join(binDir, AGENT_TYPE);
    const sourceSpurPath = join(binDir, 'spur');
    const stubLog = join(scratch, 'stub-prompts.jsonl');
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(binDir, { recursive: true });
    Bun.spawnSync(['git', 'init', '-q', '.'], { cwd: scratch });
    // Real members commit their work in scratch lanes. Keep the benchmark independent of the
    // operator's global Git identity so a clean CI/host installation cannot fail at commit time.
    Bun.spawnSync(['git', 'config', 'user.name', 'fleet-e2e'], { cwd: scratch });
    Bun.spawnSync(['git', 'config', 'user.email', 'fleet-e2e@example.invalid'], { cwd: scratch });
    cliOk(['self', 'init', '--json'], scratch);
    // The planner loop scans docs/tasks at startup — leg 1 creates the task before its loops
    // start, but the perf trials spawn loops first, so the dir must exist up front.
    mkdirSync(join(scratch, 'docs/tasks'), { recursive: true });
    configureFleet(scratch, options.realAgents ? agent : AGENT_TYPE, options);
    // The real-agent lane must NOT leave a fake binary named after the agent in the scratch tree:
    // the member resolves `claude` from PATH, and a stray stub would shadow the installed binary
    // for anyone reading the kept scratch project (task 1276 R1).
    if (!options.realAgents) {
        writeFileSync(stubPath, stubSource());
        chmodSync(stubPath, 0o755);
    } else {
        // The loop and any agent child must resolve this checkout's CLI, not a globally installed
        // `spur` (which may be an older release). Only the real agent binary is left for PATH
        // lookup, so this shim cannot accidentally act as the model.
        let sourceLauncher = `${shellQuote(process.execPath)} run ${shellQuote(CLI_ENTRY)} "$@"`;
        if (options.batchWorkload) {
            const gateAuditPath = join(scratch, '.spur/run/full-gate-executions.jsonl');
            const gateAuditScript = join(binDir, 'record-full-gate.ts');
            mkdirSync(join(scratch, '.spur/run'), { recursive: true });
            writeFileSync(gateAuditPath, '');
            writeFileSync(
                gateAuditScript,
                `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
const command = args.slice();
while (['--no-logo', '-v', '--cli-verbose'].includes(command[0] ?? '')) command.shift();
const fullCheck = command[0] === 'self' && command[1] === 'exec' && ['check', 'check-full', 'check-feature'].includes(command[2] ?? '');
const observation = fullCheck ? { id: crypto.randomUUID(), command: command.slice(0, 3), cwd: process.cwd(), startedAt: new Date().toISOString(), finishedAt: null, exitCode: null } : null;
const path = ${JSON.stringify(gateAuditPath)};
if (observation !== null) appendFileSync(path, JSON.stringify(observation) + '\\n');
const child = Bun.spawn([process.execPath, 'run', ${JSON.stringify(CLI_ENTRY)}, ...args], { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
const exitCode = await child.exited;
if (observation !== null) appendFileSync(path, JSON.stringify({ ...observation, finishedAt: new Date().toISOString(), exitCode }) + '\\n');
process.exit(exitCode);
`,
            );
            sourceLauncher = `${shellQuote(process.execPath)} ${shellQuote(gateAuditScript)} "$@"`;
        }
        writeFileSync(sourceSpurPath, `#!/bin/sh\nexec ${sourceLauncher}\n`);
        chmodSync(sourceSpurPath, 0o755);
        if (agent === 'claude') {
            // The SDK grants edits only; the scratch lifecycle also needs its CLI and quality gate.
            mkdirSync(join(scratch, '.claude'), { recursive: true });
            writeFileSync(
                join(scratch, '.claude/settings.json'),
                `${JSON.stringify({ permissions: { defaultMode: 'acceptEdits', allow: ['Bash(spur *)', 'Bash(git *)', 'Bash(bun *)', 'Skill(sp:*)'] } }, null, 4)}\n`,
            );
            const binary = Bun.which('claude');
            if (binary === null) throw new Error('real Claude benchmark requires an installed Claude binary');
            const policy = options.batchWorkload
                ? `The benchmark harness commits completed lanes in the disposable project ${scratch} and its ${scratch}.spur-lanes worktrees. Complete the normal Spur task pipeline using workflow variable wbs, not taskId. Receipts are JSON, never Markdown: use the current work item's runId and state, executor "host", outcome "done", actual ISO startedAt/finishedAt, actual files, and reason null. Create the receipt directory and pass its path to workflow continue --answer-text. The complete contract is in ${join(REPO_ROOT, 'plugins/sp/skills/spur-cli/references/workflows.md')} under Host work-item receipt; read that file directly if needed. Keep every mutation in the launch worktree; use absolute paths for source reads instead of changing into the Spur checkout or searching the whole filesystem. Report the verified result. Do not commit or request commit approval; the harness checks task completion and commits after the native worker exits. Never push or release.`
                : undefined;
            // Explicit caller settings also apply to fresh, not-yet-trusted scratch worktrees.
            writeFileSync(
                stubPath,
                `#!/bin/sh\nexec ${shellQuote(binary)} "$@" --settings ${shellQuote(join(scratch, '.claude/settings.json'))}${policy === undefined ? '' : ` --append-system-prompt ${shellQuote(policy)}`}\n`,
            );
            chmodSync(stubPath, 0o755);
        }
    }
    if (options.realAgents && options.batchWorkload) {
        mkdirSync(join(scratch, 'tests'), { recursive: true });
        writeFileSync(
            join(scratch, 'package.json'),
            `${JSON.stringify({ name: 'fleet-batch-workload', private: true, scripts: { check: 'bun test tests/benchmark-workload.test.ts' } }, null, 4)}\n`,
        );
        writeFileSync(
            join(scratch, 'tests/benchmark-workload.test.ts'),
            `import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
const files = existsSync('results') ? readdirSync('results').filter((name) => name.endsWith('.json')) : [];
test('at least one task result exists', () => expect(files.length).toBeGreaterThan(0));
for (const file of files) test('valid result ' + file, () => {
    const value = JSON.parse(readFileSync('results/' + file, 'utf8'));
    expect(value.task).toMatch(/^[0-9]{4}$/);
    expect(file).toBe(value.task + '.json');
    expect(value.result).toBe('ready');
    expect(value.digest).toBe(createHash('sha256').update(value.task + ':ready').digest('hex'));
});
for (const file of readdirSync('docs/tasks').filter((name) => name.endsWith('.md'))) {
    const body = readFileSync('docs/tasks/' + file, 'utf8');
    if (/^status: (wip|testing|done)$/m.test(body)) test('active or completed task has a result ' + file, () => {
        expect(existsSync('results/' + file.slice(0, 4) + '.json')).toBe(true);
    });
}
`,
        );
        const configPath = join(scratch, '.spur/config.yaml');
        const config = parseConfigYaml(readFileSync(configPath, 'utf8'));
        config.builder = {
            preset: 'none',
            actions: {
                check: 'bun run check',
                'check-full': 'bun run check',
                'check-feature': 'bun run check',
                test: 'bun run check',
            },
        };
        writeFileSync(configPath, `${JSON.stringify(config, null, 4)}\n`);
        writeFileSync(
            join(scratch, '.gitignore'),
            `${readFileSync(join(scratch, '.gitignore'), 'utf8')}\n.spur/*\n!.spur/config.yaml\n!.spur/rules/\n!.spur/workflows/\ndocs/features/INDEX.md\n`,
        );
    }
    // A real member runs the project's quality gate, and the gate's tree capture fails closed on an
    // unborn HEAD: every scaffold file reads as changed and the light gate can never pass. The stub
    // lane short-circuits the gate, so this commit is real-agent-only (task 1331).
    if (options.realAgents) {
        Bun.spawnSync(['git', 'add', '-A'], { cwd: scratch });
        Bun.spawnSync(
            [
                'git',
                '-c',
                'user.name=fleet-e2e',
                '-c',
                'user.email=fleet-e2e@example.invalid',
                'commit',
                '-qm',
                'fleet-perf scaffold',
            ],
            { cwd: scratch },
        );
    }
    const db = await createMigratedDb({ url: join(scratch, '.spur/spur.db') });
    const runtime = new StrategyRuntime({ openDb: async () => db } as never);
    await runtime.reconcileStrategy(scratch, 'gtd');
    const ids = jsonOk<{ specs: Array<{ id: string }> }>(['agent', 'list', '--specs', '--json'], scratch).specs.map(
        (spec) => spec.id,
    );
    const localId = (suffix: string): string => {
        const found = ids.find((candidate) => candidate.endsWith(`-${suffix}`));
        if (found === undefined) throw new Error(`fleet did not resolve member ${suffix}: ${ids.join(', ')}`);
        return found;
    };
    const coderIds = ids.filter((candidate) => /^.+-coder-[0-9]+$/.test(candidate)).sort((a, b) => a.localeCompare(b));
    if (coderIds.length === 0) throw new Error(`fleet did not resolve any coder members: ${ids.join(', ')}`);
    return {
        scratch,
        binDir,
        stubPath,
        stubLog,
        plannerId: localId(PLANNER_LOCAL_ID),
        coderId: localId(CODER_LOCAL_ID),
        coderIds,
        loopPids: [],
        openDb: async () => db,
    };
}

/** Create + prepare one perf-trial task (same readiness shape as the E2E done-task). */
function createPerfTask(scratch: string, hang: boolean, batchFeatureId?: string): string {
    const feature =
        batchFeatureId === undefined
            ? jsonOk<{ ref: { id: string } }>(['feature', 'create', `Fleet perf ${Date.now()}`, '--json'], scratch)
            : { ref: { id: batchFeatureId } };
    const created = jsonOk<{ wbs: string }>(
        ['task', 'create', hang ? `${PERF_WORKLOAD.title} (hang)` : PERF_WORKLOAD.title, '--skip-ready', '--json'],
        scratch,
    );
    const wbs = created.wbs;
    const batch = batchFeatureId !== undefined;
    if (batch)
        cliOk(
            ['task', 'update', wbs, '--section', 'Requirements', '--from-file', '/dev/stdin', '--no-lifecycle'],
            scratch,
            {
                input: PERF_BATCH_WORKLOAD.requirements.replaceAll('{task}', wbs),
            },
        );
    cliOk(['task', 'update', wbs, '--ac-altitude', 'task-local', '--no-lifecycle'], scratch);
    cliOk(['task', 'update', wbs, '--ac-numbering', 'task-local', '--no-lifecycle'], scratch);
    cliOk(['task', 'update', wbs, '--feature', feature.ref.id, '--no-lifecycle'], scratch);
    cliOk(
        ['task', 'update', wbs, '--section', 'Acceptance Criteria', '--from-file', '/dev/stdin', '--no-lifecycle'],
        scratch,
        {
            input: batch ? PERF_BATCH_WORKLOAD.ac : PERF_WORKLOAD.ac,
        },
    );
    cliOk(['task', 'update', wbs, '--section', 'Design', '--from-file', '/dev/stdin', '--no-lifecycle'], scratch, {
        input: batch ? PERF_BATCH_WORKLOAD.design.replaceAll('{task}', wbs) : PERF_WORKLOAD.design,
    });
    cliOk(
        [
            'task',
            'update',
            wbs,
            '--add-tag',
            'fleet:auto',
            ...(hang ? (['--add-tag', HANG_TAG] as const) : []),
            '--no-lifecycle',
        ],
        scratch,
    );
    cliOk(['task', 'update', wbs, 'todo', '--no-lifecycle'], scratch);
    return wbs;
}

interface PerfPhaseRowPayload {
    phase?: string;
    runId?: string;
    executionId?: string;
    taskId?: string;
    key?: string;
    ok?: boolean;
    monotonicMs?: number;
    /** `turn-settled` only: the native receipt; acceptance is the model interval start. */
    turn?: {
        mode?: string;
        fallbackReason?: string;
        acceptedAt?: string;
        terminalAt?: string;
        nativeOutcome?: string;
        nativeSessionId?: string;
        nativeTurnId?: string;
        model?: string;
        provider?: string;
        reasoning?: string;
    };
}

/** Every `fleet.phase.*` row in this scratch project, payload decoded. */
async function readPerfPhaseRows(
    dao: SystemEventDao,
): Promise<
    Array<{ name: string; at: string; sequence: number | null; runId: string | null; payload: PerfPhaseRowPayload }>
> {
    const rows = await dao.follow(0, 100_000);
    return rows
        .filter((row) => row.event_name.startsWith('fleet.phase.'))
        .map((row) => {
            // Task 1273: the ledger persists the v2 envelope {schemaVersion, data:{…}} —
            // read the bounded data block (fall back to a bare payload in tests).
            const parsed = row.payload_json === null ? {} : (JSON.parse(row.payload_json) as Record<string, unknown>);
            const data = (parsed.data ?? parsed) as PerfPhaseRowPayload;
            return {
                name: row.event_name.slice('fleet.phase.'.length),
                at: row.occurred_at,
                sequence: row.sequence,
                runId: row.run_id,
                payload: data,
            };
        });
}

interface RealBatchLaneObservation {
    startMs: number;
    endMs: number;
    wallMs: number;
    tasks: BatchTaskWindow[];
    intervals: BatchAgentInterval[] | null;
    gates: BatchGateEvidence[];
    gateExecutions: BatchGateExecution[] | null;
    landedTasks: number;
    linearLandings: boolean;
    commandHashes: string[];
}

interface RealBatchTaskIdentity {
    wbs: string;
    attempt: number;
    runId: string;
    key: string | undefined;
}

interface IntegratedBatchEvent {
    wbs: string;
    at: string;
    treeHash: string | null;
    gateReceiptId: string | null;
}

export interface GateTimingEvidence {
    status: BatchGateEvidence['status'];
    startedAt: string | null;
    finishedAt: string | null;
    durationMs: number | null;
    queueWaitMs: number | null;
    timingSource: 'gate-runtime' | 'check-row' | null;
    receiptPath: string | null;
    treeHash: string | null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/**
 * Convert the quality-gate's persisted check-receipt/v1 into timing evidence.
 *
 * `gateRuntimeMs` is the authoritative gate duration. Older receipts may omit it, so the sum of
 * their check-row durations is an explicit fallback. A missing/invalid duration or completion
 * timestamp stays unmeasured. A missing or mismatched receipt identity blocks the landing but
 * preserves otherwise valid timing as raw evidence; this helper never turns an absent receipt into
 * a zero-duration gate.
 */
export function gateTimingFromReceipt(
    receipt: unknown,
    receiptPath: string | null,
    eventTreeHash: string | null,
): GateTimingEvidence {
    const parsed = recordOf(receipt);
    const schemaValid = parsed?.schemaVersion === 'check-receipt/v1';
    const inputDigest =
        typeof parsed?.inputDigest === 'string' && parsed.inputDigest !== '' ? parsed.inputDigest : null;
    const treeHash = inputDigest ?? eventTreeHash;
    const treeMatchesIntegration = eventTreeHash === null || inputDigest === eventTreeHash;
    const status = parsed?.status === 'PASS' || parsed?.status === 'FAIL' ? parsed.status : 'BLOCKED';
    const completedAtValue = typeof parsed?.completedAt === 'string' ? Date.parse(parsed.completedAt) : Number.NaN;
    const finishedAt = Number.isFinite(completedAtValue) ? new Date(completedAtValue).toISOString() : null;
    const gateRuntimeMs = typeof parsed?.gateRuntimeMs === 'number' ? parsed.gateRuntimeMs : Number.NaN;
    const checks = Array.isArray(parsed?.checks) ? parsed.checks : [];
    const checkRuntimeMs = checks.reduce((total, row) => {
        const duration = recordOf(row)?.durationMs;
        return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? total + duration : total;
    }, 0);
    const hasCheckRuntime =
        checks.length > 0 &&
        Number.isFinite(checkRuntimeMs) &&
        checkRuntimeMs >= 0 &&
        checks.every((row) => {
            const duration = recordOf(row)?.durationMs;
            return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0;
        });
    const durationMs =
        Number.isFinite(gateRuntimeMs) && gateRuntimeMs >= 0 ? gateRuntimeMs : hasCheckRuntime ? checkRuntimeMs : null;
    const timingSource =
        durationMs === null
            ? null
            : Number.isFinite(gateRuntimeMs) && gateRuntimeMs >= 0
              ? 'gate-runtime'
              : 'check-row';
    const queueWaitValue = typeof parsed?.queueWaitMs === 'number' ? parsed.queueWaitMs : Number.NaN;
    const queueWaitMs = Number.isFinite(queueWaitValue) && queueWaitValue >= 0 ? queueWaitValue : null;
    const timingValid = schemaValid && status !== 'BLOCKED' && finishedAt !== null && durationMs !== null;
    const identityValid = receiptPath !== null && inputDigest !== null && treeMatchesIntegration;
    const valid = timingValid && identityValid;
    return {
        status: valid ? status : 'BLOCKED',
        startedAt: timingValid ? new Date(completedAtValue - durationMs).toISOString() : null,
        finishedAt: timingValid ? finishedAt : null,
        durationMs: timingValid ? durationMs : null,
        queueWaitMs,
        timingSource: timingValid ? timingSource : null,
        receiptPath,
        treeHash,
    };
}

async function perfGit(cwd: string, ...args: string[]): Promise<string> {
    const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (exitCode !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${trimmed(stderr)}`);
    return stdout.trim();
}

/** Scratch Git belongs to the benchmark; native agent permission policy stays intact. */
export async function commitFinishedBatchLane(
    cwd: string,
    wbs: string,
    finished: () => boolean | Promise<boolean>,
): Promise<boolean> {
    if (!existsSync(cwd)) return false;
    try {
        if (!(await finished()) || (await perfGit(cwd, 'status', '--porcelain')) === '') return false;
        await perfGit(cwd, 'add', '-A');
        await perfGit(cwd, 'commit', '-qm', `fleet-perf task ${wbs}`);
        return true;
    } catch (error) {
        // Integration may dispose this lane during validation; the next poll reads the landed base.
        if (!existsSync(cwd)) return false;
        throw error;
    }
}

const RUNTIME_SOURCE_PREFIXES = ['apps/', 'packages/', 'plugins/sp/', 'scripts/', 'config/'] as const;
const RUNTIME_ROOT_FILES = new Set(['biome.json', 'bun.lock', 'bunfig.toml', 'package.json', 'tsconfig.json']);

function isRuntimeSourcePath(path: string): boolean {
    const segments = path.split('/');
    if (segments.includes('.spur') || segments.includes('node_modules')) return false;
    return RUNTIME_ROOT_FILES.has(path) || RUNTIME_SOURCE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * Hash the source actually available to the local runner, including staged/unstaged tracked bytes and
 * non-ignored source files that are not in the index yet. Gitignored `.spur` run outputs are excluded.
 */
export async function sourceTreeDigest(cwd: string): Promise<string> {
    const revision = await perfGit(cwd, 'rev-parse', 'HEAD');
    const hash = createHash('sha256').update(revision).update('\0');
    const paths = (await perfGit(cwd, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'))
        .split('\0')
        .filter((path) => path !== '' && isRuntimeSourcePath(path))
        .sort();
    for (const path of paths) {
        hash.update(path).update('\0');
        try {
            hash.update(readFileSync(join(cwd, path)));
        } catch {
            hash.update('<missing>');
        }
        hash.update('\0');
    }
    return `sha256:${hash.digest('hex')}`;
}

function commandDigest(command: string): string {
    return `sha256:${createHash('sha256').update(command).digest('hex')}`;
}

function eventData(row: { payload_json: string | null }): Record<string, unknown> {
    if (row.payload_json === null) return {};
    try {
        const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
        const data = parsed.data;
        return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : parsed;
    } catch {
        return {};
    }
}

async function integratedBatchEvents(dao: SystemEventDao): Promise<Map<string, IntegratedBatchEvent>> {
    const rows = await dao.query({ name: 'fleet.task.integrated', limit: 100_000 });
    const events = new Map<string, IntegratedBatchEvent>();
    for (const row of rows) {
        const data = eventData(row);
        const wbs = typeof data.wbs === 'string' ? data.wbs : row.entity_id;
        if (wbs === null || wbs === undefined || wbs === '') continue;
        events.set(wbs, {
            wbs,
            at: row.occurred_at,
            treeHash: typeof data.treeHash === 'string' && data.treeHash !== '' ? data.treeHash : null,
            gateReceiptId:
                typeof data.gateReceiptId === 'string' && data.gateReceiptId !== '' ? data.gateReceiptId : null,
        });
    }
    return events;
}

function gateEvidenceFromProject(
    scratch: string,
    taskId: string,
    integratedEvent: IntegratedBatchEvent,
): BatchGateEvidence {
    const receiptPath = `.spur/run/${taskId}-check-receipt.json`;
    const absoluteReceiptPath = join(scratch, receiptPath);
    let receipt: unknown = null;
    try {
        receipt = JSON.parse(readFileSync(absoluteReceiptPath, 'utf8')) as unknown;
    } catch {
        /* The integrated event is retained as raw evidence; absent receipt keeps the gate blocked. */
    }
    const timing = gateTimingFromReceipt(receipt, receiptPath, integratedEvent.treeHash);
    let reused = false;
    try {
        reused = readFileSync(join(scratch, '.spur', 'run', `${taskId}-test-gate.log`), 'utf8').includes(
            'check.reused',
        );
    } catch {
        /* A missing log is a fresh/unknown execution, not proof of reuse. */
    }
    return { taskId, ...timing, reused };
}

function gateExecutionsFromProject(scratch: string): BatchGateExecution[] | null {
    try {
        const rows = readFileSync(join(scratch, '.spur/run/full-gate-executions.jsonl'), 'utf8')
            .split('\n')
            .filter((line) => line.trim() !== '')
            .map((line) => JSON.parse(line) as BatchGateExecution);
        return [...new Map(rows.map((row) => [row.id, row])).values()];
    } catch {
        return null;
    }
}

interface HistoryBatchSession {
    sessionId: string | null;
    sourceFile: string | null;
}

async function historyBatchSessions(
    project: Awaited<ReturnType<typeof createMigratedDb>>,
    agent: string,
    scratch: string,
    runIds: readonly string[],
): Promise<Map<string, HistoryBatchSession>> {
    if (runIds.length === 0) return new Map();
    // The importer is the only source of token facts. A failed import is evidence-unavailable,
    // never a zero-token estimate, so the qualification gate remains closed.
    const imported = cli(['history', 'import', '--source', agent, '--json', '--source-timeout', 'none'], scratch);
    if (imported.exitCode !== 0) return new Map();
    try {
        const placeholders = runIds.map(() => '?').join(', ');
        const rows = await project.queryAll<{
            run_id: string;
            session_id: string | null;
            source_file: string | null;
            file_count: number | string | null;
            session_count: number | string | null;
        }>(
            `SELECT hrs.run_id AS run_id,
                    MIN(hrs.session_id) AS session_id, MIN(m.source_file) AS source_file,
                    COUNT(DISTINCT m.source_file) AS file_count,
                    COUNT(DISTINCT hrs.session_id) AS session_count
             FROM history_run_session hrs
             JOIN history_message m ON m.source = hrs.source AND m.session_id = hrs.session_id
             WHERE hrs.exactness = 'exact' AND hrs.session_id IS NOT NULL AND hrs.run_id IN (${placeholders})
             GROUP BY hrs.run_id`,
            ...runIds,
        );
        const sessions = new Map<string, HistoryBatchSession>();
        for (const row of rows) {
            sessions.set(row.run_id, {
                sessionId: Number(row.session_count) === 1 ? row.session_id : null,
                sourceFile: Number(row.file_count) === 1 ? row.source_file : null,
            });
        }
        return sessions;
    } catch {
        return new Map();
    }
}

/** A resumed session contains other runs; only this native interval supplies token/model facts. */
export async function historyWindowMetadata(
    project: Awaited<ReturnType<typeof createMigratedDb>>,
    runId: string,
    interval: Pick<BatchAgentInterval, 'acceptedAt' | 'terminalAt'>,
): Promise<{ inputTokens: number | null; model: string | null }> {
    try {
        const row = await project.queryFirst<{
            input_tokens: number | string | null;
            model: string | null;
            model_count: number | string | null;
        }>(
            `SELECT SUM(m.input_tokens) AS input_tokens, MIN(NULLIF(m.model, '')) AS model,
                   COUNT(DISTINCT NULLIF(m.model, '')) AS model_count
            FROM history_message m
            WHERE EXISTS (SELECT 1 FROM history_run_session h WHERE h.run_id = ? AND h.exactness = 'exact'
                          AND h.source = m.source AND h.session_id = m.session_id)
              AND julianday(m.ts) BETWEEN julianday(?) AND julianday(?)`,
            runId,
            interval.acceptedAt,
            interval.terminalAt,
        );
        const value = Number(row?.input_tokens);
        return {
            inputTokens: Number.isFinite(value) && value > 0 ? value : null,
            model:
                Number(row?.model_count) === 1 && typeof row?.model === 'string' && row.model !== '' ? row.model : null,
        };
    } catch {
        return { inputTokens: null, model: null };
    }
}

/** Native CLI history boundaries, never process start/exit or the surrounding workflow duration. */
export function codexHistoryInterval(
    text: string,
    sessionId: string,
    identity: RealBatchTaskIdentity,
    window: { executionId: string; start: number; end: number },
): BatchAgentInterval | null {
    try {
        const records = text
            .split('\n')
            .filter((line) => line.trim() !== '')
            .map(
                (line) =>
                    JSON.parse(line) as {
                        type?: string;
                        timestamp?: string;
                        payload?: { id?: string; type?: string; turn_id?: string };
                    },
            );
        const sessions = records.filter((row) => row.type === 'session_meta');
        if (sessions.length !== 1 || sessions[0]?.payload?.id !== sessionId) return null;
        const starts = records.filter(
            (row) =>
                row.type === 'event_msg' &&
                row.payload?.type === 'task_started' &&
                Date.parse(row.timestamp ?? '') >= window.start &&
                Date.parse(row.timestamp ?? '') <= window.end,
        );
        if (starts.length !== 1) return null;
        const start = starts[0];
        const turnId = start?.payload?.turn_id;
        if (start === undefined || typeof turnId !== 'string' || turnId === '') return null;
        const ends = records.filter(
            (row) =>
                row.type === 'event_msg' && row.payload?.type === 'task_complete' && row.payload.turn_id === turnId,
        );
        if (ends.length !== 1) return null;
        const acceptedAt = start.timestamp ?? '';
        const terminalAt = ends[0]?.timestamp ?? '';
        const startedAtMs = Date.parse(acceptedAt);
        const finishedAtMs = Date.parse(terminalAt);
        if (!Number.isFinite(finishedAtMs) || finishedAtMs < startedAtMs || finishedAtMs > window.end) return null;
        return {
            taskId: identity.wbs,
            runId: identity.runId,
            executionId: window.executionId,
            acceptedAt,
            terminalAt,
            startedAtMs,
            finishedAtMs,
        };
    } catch {
        return null;
    }
}

export function nativeIntervalForTask(
    rows: Awaited<ReturnType<typeof readPerfPhaseRows>>,
    identity: RealBatchTaskIdentity,
): BatchAgentInterval | null {
    const runRows = rows.filter((row) => row.runId === identity.runId || row.payload.runId === identity.runId);
    const relevant = (runRows.length > 0 ? runRows : rows).filter(
        (row) =>
            row.payload.taskId === identity.wbs ||
            (identity.key !== undefined && row.payload.key === identity.key) ||
            row.payload.key?.includes(identity.wbs) === true ||
            row.runId === identity.runId ||
            row.payload.runId === identity.runId,
    );
    const claim = relevant.find((row) => row.name === 'claim');
    const executionId =
        typeof claim?.payload.executionId === 'string' && claim.payload.executionId !== ''
            ? claim.payload.executionId
            : undefined;
    if (claim === undefined || executionId === undefined) return null;
    const settled = relevant
        .filter(
            (row) =>
                row.name === 'turn-settled' && (executionId === undefined || row.payload.executionId === executionId),
        )
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
        .at(-1);
    const terminal = relevant
        .filter(
            (row) => row.name === 'terminal' && (executionId === undefined || row.payload.executionId === executionId),
        )
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
        .at(-1);
    const acceptedAt =
        typeof settled?.payload.turn?.acceptedAt === 'string' ? settled.payload.turn.acceptedAt : undefined;
    const terminalAt = settled?.payload.turn?.terminalAt;
    if (acceptedAt === undefined || terminalAt === undefined || terminal === undefined) return null;
    const startedAtMs = Date.parse(acceptedAt);
    const finishedAtMs = Date.parse(terminalAt);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(finishedAtMs) || finishedAtMs < startedAtMs) return null;
    const turnText = (value: unknown): string | undefined =>
        typeof value === 'string' && value !== '' ? value : undefined;
    return {
        taskId: identity.wbs,
        runId: identity.runId,
        ...(executionId === undefined ? {} : { executionId }),
        acceptedAt,
        terminalAt,
        startedAtMs,
        finishedAtMs,
        ...(turnText(settled?.payload.turn?.model) === undefined
            ? {}
            : { model: turnText(settled?.payload.turn?.model) }),
        ...(turnText(settled?.payload.turn?.provider) === undefined
            ? {}
            : { provider: turnText(settled?.payload.turn?.provider) }),
        ...(turnText(settled?.payload.turn?.reasoning) === undefined
            ? {}
            : { reasoning: turnText(settled?.payload.turn?.reasoning) }),
    };
}

async function runRealBatchLane(input: {
    agent: string;
    tasks: readonly string[];
    writerCount: number;
    maxWriters: number;
    trial: number;
    keep: boolean;
}): Promise<RealBatchLaneObservation> {
    const project = await scaffoldPerfProject(input.agent, {
        realAgents: true,
        maxWriters: input.maxWriters,
        writerCount: input.writerCount,
        batchWorkload: true,
    });
    const db = await project.openDb();
    const dao = new SystemEventDao(db);
    const runs = new CoordinationRunDao(db);
    const inbox = new InboxService({ getDb: async () => db });
    const claims = new ProjectClaimDao(db);
    const commandHashes = [
        commandDigest(
            `spur agent loop --spec ${project.plannerId} --poll ${LOOP_POLL_MS} | ${project.coderIds.slice(0, input.writerCount).join(',')}`,
        ),
        commandDigest(`spur task create ${PERF_WORKLOAD.title}`),
        commandDigest('spur task show <wbs> --json'),
    ];
    const stopLoops = async (): Promise<void> => {
        for (const pid of project.loopPids) {
            try {
                process.kill(pid, 'SIGTERM');
            } catch {
                /* already exited */
            }
        }
        project.loopPids = [];
        await sleep(1_000);
    };
    const startLoops = async (): Promise<void> => {
        for (const specId of [project.plannerId, ...project.coderIds.slice(0, input.writerCount)]) {
            project.loopPids.push(
                spawnLoop(
                    project.scratch,
                    { binDir: project.binDir, stubLog: project.stubLog },
                    specId,
                    `-batch-${input.trial}`,
                    {},
                ),
            );
        }
        await pollUntil(
            `${input.agent}: batch orchestrator claim`,
            async () => {
                const claim = await claims.get(project.scratch, 'orchestrator');
                return claim !== null && claim.expiresAt > Date.now() ? claim : undefined;
            },
            BOUNDS.loops,
        );
    };
    try {
        const feature = jsonOk<{ ref: { id: string } }>(
            ['feature', 'create', `Batch workload ${Date.now()}`, '--json'],
            project.scratch,
        );
        const wbsList = input.tasks.map(() => createPerfTask(project.scratch, false, feature.ref.id));
        // Lane worktrees branch from HEAD, so make the generated workload visible to every lane
        // before the real loops dispatch it. This commit is scratch-only provenance, not a corpus
        // write in the operator's checkout.
        await perfGit(project.scratch, 'add', 'docs/tasks', 'docs/features');
        await perfGit(
            project.scratch,
            '-c',
            'user.name=fleet-e2e',
            '-c',
            'user.email=fleet-e2e@example.invalid',
            'commit',
            '-qm',
            'fleet-perf workload',
        );
        const startMs = Date.now();
        const monotonicStartMs = performance.now();
        await startLoops();
        const identities = new Map<string, RealBatchTaskIdentity>();
        // Queued tasks need a wait budget for each wave of native executions.
        const batchTimeoutMs = PERF_REAL_TRIAL_TIMEOUT_MS * Math.ceil(wbsList.length / input.writerCount);
        await Promise.all(
            wbsList.map(async (wbs) => {
                await pollUntil(
                    `${input.agent}: batch task ${wbs} done`,
                    async () => {
                        const attempts = await inbox.taskAttempts(wbs);
                        const attempt = attempts[0];
                        if (attempt === undefined) return undefined;
                        const runRows = await runs.listByMessageId(attempt.id);
                        const run = runRows[0];
                        if (run === undefined || run.status !== 'exited') return undefined;
                        // Observe active turns through the ledger; repeated CLI boots compete with the measured agents.
                        const status = jsonOk<{ status: string }>(['task', 'show', wbs, '--json'], project.scratch);
                        if (status.status !== 'done') {
                            const lane = laneForRequestKey(
                                project.scratch,
                                { maxWriters: input.maxWriters },
                                attempt.requestKey ?? '',
                            );
                            if (run.status === 'exited' && lane !== null) {
                                await commitFinishedBatchLane(lane, wbs, () => {
                                    const laneTask = jsonOk<{ status: string }>(['task', 'show', wbs, '--json'], lane);
                                    if (laneTask.status !== 'done') return false;
                                    cliOk(['task', 'check', wbs, '--as', 'done', '--strict', '--json'], lane);
                                    return true;
                                });
                            }
                            return undefined;
                        }
                        const identity = {
                            wbs,
                            attempt: attempt.attempts,
                            runId: run.run_id,
                            key: attempt.requestKey ?? undefined,
                        } satisfies RealBatchTaskIdentity;
                        identities.set(wbs, identity);
                        return identity;
                    },
                    batchTimeoutMs,
                );
            }),
        );
        // The task status can settle before the serialized integration queue writes its marker.
        // Wait for the marker when it is observable, but retain missing evidence as an explicit
        // non-qualification rather than fabricating a landing or gate.
        let integrated = await integratedBatchEvents(dao);
        try {
            integrated = await pollUntil(
                `${input.agent}: batch integrations`,
                async () => {
                    const current = await integratedBatchEvents(dao);
                    return wbsList.every((wbs) => current.has(wbs)) ? current : undefined;
                },
                PERF_REAL_TRIAL_TIMEOUT_MS,
            );
        } catch {
            /* leave the partial map as raw evidence */
        }
        const endMs = Date.now();
        const wallMs = performance.now() - monotonicStartMs;
        await stopLoops();
        const rows = await readPerfPhaseRows(dao);
        const sessionMap = await historyBatchSessions(
            db,
            input.agent,
            project.scratch,
            [...identities.values()].map((v) => v.runId),
        );
        const taskRows: BatchTaskWindow[] = [];
        const intervals: BatchAgentInterval[] = [];
        const gates: BatchGateEvidence[] = [];
        for (const wbs of wbsList) {
            const identity = identities.get(wbs);
            const relevant = rows.filter(
                (row) =>
                    row.payload.taskId === wbs ||
                    row.payload.key?.includes(wbs) === true ||
                    (identity !== undefined && (row.runId === identity.runId || row.payload.runId === identity.runId)),
            );
            const enqueue = relevant.find((row) => row.name === 'enqueue');
            const terminal = relevant
                .filter((row) => row.name === 'terminal')
                .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                .at(-1);
            const integratedEvent = integrated.get(wbs);
            const history = identity === undefined ? undefined : sessionMap.get(identity.runId);
            let interval = identity === undefined ? null : nativeIntervalForTask(rows, identity);
            if (
                interval === null &&
                input.agent === 'codex' &&
                identity !== undefined &&
                history?.sessionId != null &&
                history.sourceFile != null
            ) {
                const ownRows = rows.filter(
                    (row) => row.runId === identity.runId || row.payload.runId === identity.runId,
                );
                const claim = ownRows.find((row) => row.name === 'claim');
                const executionId = claim?.payload.executionId;
                const terminal = ownRows
                    .filter((row) => row.name === 'terminal' && row.payload.executionId === executionId)
                    .at(-1);
                if (typeof executionId === 'string' && claim !== undefined && terminal !== undefined) {
                    try {
                        interval = codexHistoryInterval(
                            readFileSync(history.sourceFile, 'utf8'),
                            history.sessionId,
                            identity,
                            { executionId, start: Date.parse(claim.at), end: Date.parse(terminal.at) },
                        );
                    } catch {
                        /* Unreadable native evidence remains unqualified. */
                    }
                }
            }
            if (interval !== null) intervals.push(interval);
            const dispatchedAt = enqueue?.at ?? new Date(startMs).toISOString();
            const receiptAt = terminal?.at ?? new Date(endMs).toISOString();
            const metadata =
                identity === undefined || interval === null
                    ? { inputTokens: null, model: null }
                    : await historyWindowMetadata(db, identity.runId, interval);
            const inputTokens = metadata.inputTokens;
            const model = interval?.model ?? metadata.model;
            const provider = interval?.provider ?? null;
            const reasoning = interval?.reasoning ?? null;
            taskRows.push({
                wbs,
                dispatchedAt,
                receiptAt,
                integratedAt: integratedEvent?.at ?? receiptAt,
                ...(identity === undefined
                    ? {}
                    : { attempt: identity.attempt, runId: identity.runId, key: identity.key }),
                ...(interval?.executionId === undefined ? {} : { executionId: interval.executionId }),
                inputTokens,
                model,
                provider,
                reasoning,
            });
            if (integratedEvent !== undefined) {
                const gate = gateEvidenceFromProject(project.scratch, wbs, integratedEvent);
                gates.push(gate);
            }
        }
        const landedTasks = gates.filter(
            (gate) =>
                gate.status === 'PASS' &&
                gate.receiptPath !== null &&
                gate.treeHash !== null &&
                gate.durationMs !== null &&
                gate.durationMs !== undefined,
        ).length;
        const allIntervals = intervals.length === wbsList.length ? intervals : null;
        const merges = Number(await perfGit(project.scratch, 'rev-list', '--count', '--merges', 'HEAD'));
        return {
            startMs,
            endMs,
            wallMs,
            tasks: taskRows,
            intervals: allIntervals,
            gates,
            gateExecutions: gateExecutionsFromProject(project.scratch),
            landedTasks,
            linearLandings: merges === 0,
            commandHashes,
        };
    } finally {
        await stopLoops();
        try {
            db.close();
        } catch {
            /* cleanup owns the scratch DB */
        }
        if (!input.keep) {
            const resolvedScratch = resolve(project.scratch);
            const resolvedTmp = realpathSync(tmpdir());
            if (resolvedScratch.startsWith(`${resolvedTmp}/`))
                rmSync(resolvedScratch, { recursive: true, force: true });
        }
    }
}

/** CLI batches use the installed shim; warm-driver qualification belongs to the injected warm lane. */
export function batchCliBinary(agent: string): NonNullable<WarmProbe['binary']> {
    const binary = probeVersion(getAgentShim(agent as AgentName).getVersionCommand(), 5_000);
    if (binary === null || binary.version === null) {
        throw new Error(`${agent}: installed CLI version unavailable`);
    }
    return binary;
}

/** Existing real-agent scaffold, now used by the batch lane as a source of actual turn/gate evidence. */
export const runRealBatchPerf: BatchRealRunner = async (
    input: BatchRealRunnerInput,
): Promise<BatchRealRunnerOutput> => {
    const agents = input.agents.length > 0 ? input.agents : [AGENT_TYPE];
    const sourceTreeHash = await sourceTreeDigest(REPO_ROOT);
    const measurements: BatchRealMeasurement[] = [];
    const provenance: BatchAgentProvenance[] = [];
    for (const agent of agents) {
        const binary = receiptBinary(batchCliBinary(agent));
        const settingsDigest = `sha256:${createHash('sha256')
            .update(`${agent}\n${input.maxWriters}\n${input.workloadDigest}`)
            .digest('hex')}`;
        const agentProvenance: BatchAgentProvenance = {
            agent,
            binary,
            model: null,
            provider: null,
            reasoning: null,
            settingsDigest,
            sourceTreeHash,
            commandHashes: [commandDigest(input.repeatCommand)],
        };
        const agentMeasurements: BatchRealMeasurement[] = [];
        const trials = Math.max(1, input.trials);
        for (let trial = 1; trial <= trials; trial += 1) {
            const serial = await runRealBatchLane({
                agent,
                tasks: input.tasks,
                writerCount: 1,
                maxWriters: input.maxWriters,
                trial,
                keep: input.keep === true,
            });
            const parallel = await runRealBatchLane({
                agent,
                tasks: input.tasks,
                writerCount: input.maxWriters,
                maxWriters: input.maxWriters,
                trial,
                keep: input.keep === true,
            });
            agentMeasurements.push({
                agent,
                trial,
                maxWriters: input.maxWriters,
                serialStartMs: serial.startMs,
                serialEndMs: serial.endMs,
                parallelStartMs: parallel.startMs,
                parallelEndMs: parallel.endMs,
                serialWallMs: serial.wallMs,
                parallelWallMs: parallel.wallMs,
                serialTasks: serial.tasks,
                parallelTasks: parallel.tasks,
                serialIntervals: serial.intervals,
                parallelIntervals: parallel.intervals,
                serialGates: serial.gates,
                parallelGates: parallel.gates,
                serialGateExecutions: serial.gateExecutions,
                parallelGateExecutions: parallel.gateExecutions,
                serialLandedTasks: serial.landedTasks,
                parallelLandedTasks: parallel.landedTasks,
                linearLandings: serial.linearLandings && parallel.linearLandings,
                provenance: {
                    ...agentProvenance,
                    commandHashes: [
                        ...agentProvenance.commandHashes,
                        ...serial.commandHashes,
                        ...parallel.commandHashes,
                    ],
                },
            });
        }
        const observedValue = (field: 'model' | 'provider' | 'reasoning'): string | null => {
            const values = new Set(
                agentMeasurements
                    .flatMap((measurement) => measurement.parallelTasks)
                    .map((task) => task[field])
                    .filter((value): value is string => typeof value === 'string' && value !== ''),
            );
            return values.size === 1 ? ([...values][0] ?? null) : null;
        };
        const observedProvenance: BatchAgentProvenance = {
            ...agentProvenance,
            model: observedValue('model'),
            provider: observedValue('provider'),
            reasoning: observedValue('reasoning'),
        };
        for (const measurement of agentMeasurements) {
            measurement.provenance = {
                ...observedProvenance,
                commandHashes: measurement.provenance.commandHashes,
            };
        }
        provenance.push(observedProvenance);
        measurements.push(...agentMeasurements);
    }
    return { measurements, provenance };
};

// Biome format check is content-sensitive on JSON (short-array collapse at lineWidth 120), so
// hand-rolled stringify intermittently fails the repo gate; route the receipt through the repo's
// own formatter. shortcut: requires biome on PATH (repo devDependency); raw JSON if absent.
function writePerfReceipts(receipt: PerfReceipt, repeatCommand: string): void {
    const raw = `${JSON.stringify(receipt, null, 4)}\n`;
    const biome = Bun.which('biome') ?? `${import.meta.dir}/../../node_modules/.bin/biome`;
    const proc = Bun.spawnSync([biome, 'format', '--stdin-file-path', PERF_RECEIPT_JSON], {
        stdin: Buffer.from(raw),
        stdout: 'pipe',
        stderr: 'pipe',
    });
    writeFileSync(PERF_RECEIPT_JSON, proc.exitCode === 0 ? proc.stdout.toString() : raw);
    const lines: string[] = [
        '# Fleet performance receipt (task 1273)',
        '',
        `Generated: ${receipt.generatedAt}`,
        `Revision: ${receipt.revision}`,
        `Repeat: \`${repeatCommand}\``,
        `Workload digest: ${receipt.workloadDigest}`,
        'Executor settings: not applicable for deterministic stubs; real-agent defaults are unobserved. Token and resource usage: unavailable.',
        '',
        '> Provisional: the deterministic lane drives the SAME stub everywhere; host binaries are',
        '> provenance only. Deltas across agents mean nothing until the real-agent lane lands (1276–1278).',
        '',
        '## Trials',
        '',
        '| agent | mode | status | durationMs | phases observed | reason |',
        '| ----- | ---- | ------ | ---------- | --------------- | ------ |',
    ];
    for (const trial of receipt.trials) {
        lines.push(
            `| ${trial.agent} | ${trial.mode} | ${trial.status} | ${trial.durationMs ?? ''} | ${
                trial.phases.map((mark) => mark.phase).join('→') || 'none'
            } | ${trial.reason ?? ''} |`,
        );
    }
    lines.push('', '## Measured (p50/p95 of enqueue→validated, UTC wall clock, one host)', '');
    lines.push(
        '| agent | mode | p50Ms | p95Ms | completionRate | validatedPerHour |',
        '| ----- | ---- | ----- | ----- | -------------- | ---------------- |',
    );
    for (const [agent, modes] of Object.entries(receipt.measured)) {
        for (const [mode, m] of Object.entries(modes)) {
            if (mode === 'warm') {
                const warm = m as PerfWarm;
                lines.push(
                    warm.status === 'qualified'
                        ? `| ${agent} | ${mode} | — | — | — | — (qualified: ${warm.binary?.path ?? '?'} ${warm.binary?.version ?? '?'}, driver ${warm.driver ?? '?'}, verifiedAgainst ${warm.verifiedVersion ?? '?'}) |`
                        : `| ${agent} | ${mode} | — | — | — | — (${warm.reason ?? 'unsupported'}) |`,
                );
                continue;
            }
            const measuredRow = m as PerfMeasured;
            lines.push(
                measuredRow.status === 'unsupported'
                    ? `| ${agent} | ${mode} | — | — | — | — (${measuredRow.reason ?? 'unsupported'}) |`
                    : `| ${agent} | ${mode} | ${measuredRow.p50Ms ?? ''} | ${measuredRow.p95Ms ?? ''} | ${measuredRow.completionRate ?? ''} | ${measuredRow.validatedPerHour ?? ''} |`,
            );
        }
    }
    const piProvenance = receipt.measured.pi?.warm.provenance;
    if (piProvenance !== undefined) {
        lines.push(
            '',
            '## Pi executable provenance',
            '',
            '| install | path | version |',
            '| ------- | ---- | ------- |',
        );
        for (const [install, binary] of Object.entries(piProvenance)) {
            lines.push(`| ${install} | ${binary?.path ?? 'absent'} | ${binary?.version ?? 'unprobed'} |`);
        }
        lines.push('', 'The warm row qualifies the selected binary only; the other installation is provenance.');
    }
    if (receipt.turnComparison !== undefined) {
        lines.push(
            '',
            '## Paired keyed task-turn measurements (deterministic fixtures)',
            '',
            `Workload: ${receipt.turnComparison.workloadDigest}`,
            `Pinned settings: ${JSON.stringify(receipt.turnComparison.settings)}`,
            'Every mode uses the same bounded response and artifact contract. Pair order alternates.',
            'These measurements cover the real process/action-contract path with a local model fixture; they make no paid-model speed claim.',
            '',
            '| agent | mode | p50Ms | p95Ms | completionRate | validatedPerHour | child processes |',
            '| --- | --- | --- | --- | --- | --- | --- |',
        );
        for (const [agent, modes] of Object.entries(receipt.turnComparison.measured)) {
            for (const [mode, row] of Object.entries(modes)) {
                lines.push(
                    `| ${agent} | ${mode} | ${row.p50Ms ?? ''} | ${row.p95Ms ?? ''} | ${row.completionRate ?? 0} | ${row.validatedPerHour ?? ''} | ${receipt.turnComparison.processes[agent]?.[mode as PerfTrial['mode']] ?? ''} |`,
                );
            }
        }
    }
    if (receipt.batch2Probes.length > 0) {
        // Task 1283 AC3: second-batch probes are rows, never gains.
        lines.push(
            '',
            '## Batch-2 probes (R3)',
            '',
            '| agent | status | driver | binary | version | reason |',
            '| ----- | ------ | ------ | ------ | ------- | ------ |',
        );
        for (const probe of receipt.batch2Probes) {
            lines.push(
                `| ${probe.agent} | ${probe.status} | ${probe.driver ?? 'none'} | ${probe.binary?.path ?? 'absent'} | ${probe.binary?.version ?? '—'} | ${probe.reason ?? ''} |`,
            );
        }
        lines.push(
            '',
            'These agents have no turn-session driver yet; their rows are excluded from every gain computation.',
        );
    }
    lines.push(
        '',
        'Notes: durations use UTC wall clock across processes (one host clock domain);',
        'per-phase `monotonicMs` stays in-process. `gates` has no observable in the stub lane',
        '(the stub closes tasks without running quality gates) and is recorded absent.',
        'Warm rows (tasks 1276-1278) record QUALIFICATION of the installed binary — driver verdict,',
        'binary path and version; `warmTurns` rows measure supervised-warm trials on the shared workload, and a',
        'trial counts only when its turn receipt says it ran warm. The separate paired comparison measures',
        'cold/resume/warm task turns against one local fixture workload and feeds no Mode-comparison verdict.',
        'Repository-local binary paths are relative to the repository root; external home paths are redacted to `~`.',
        '',
    );
    writeFileSync(PERF_RECEIPT_MD, `${lines.join('\n')}\n`);
}

export async function runFleetPerf(options: {
    trials: number;
    keep: boolean;
    injectFailure: StepName | null;
    realAgents: boolean;
    agents: readonly string[];
    modes: readonly PerfMode[];
}): Promise<number> {
    // Mode selection (task 1283): the supervised lanes keep 1273's structure. The warm
    // QUALIFICATION row is cheap provenance and stays in every run so the receipt's measured
    // record keeps its shape.
    const modes = options.modes;
    const repeatCommand = `bun run fleet-e2e --perf --trials ${options.trials}${options.realAgents ? ' --real-agents' : ''}${options.agents.length === PERF_AGENTS.length ? '' : ` --agents ${options.agents.join(',')}`}${modes.length === ALL_PERF_MODES.length ? '' : ` --modes ${modes.join(',')}`}${options.injectFailure !== null ? ` --inject-failure ${options.injectFailure}` : ''}${options.keep ? ' --keep' : ''}`;
    const workloadDigest = `sha256:${createHash('sha256')
        .update(
            options.realAgents && modes.includes('batch')
                ? JSON.stringify(PERF_BATCH_WORKLOAD)
                : `${PERF_WORKLOAD.title}\n${PERF_WORKLOAD.ac}${PERF_WORKLOAD.design}`,
        )
        .digest('hex')}`;
    // The batch lane is repo-level (no agent column) and cheap: run it first, then continue with
    // the per-agent lanes when they were also selected.
    if (modes.includes('batch')) {
        const batch = await runBatchPerf({
            realAgents: options.realAgents,
            agents: options.agents,
            trials: options.trials,
            keep: options.keep,
            repeatCommand,
            workloadDigest,
            runRealAgents: runRealBatchPerf,
        });
        process.stdout.write(
            `fleet-perf batch: serial ${batch.receipt.serialWallMs}ms, parallel ${batch.receipt.parallelWallMs}ms, ` +
                `ratio ${batch.receipt.ratio?.toFixed(3) ?? 'n/a'} (target ${batch.receipt.target}) — ` +
                `${batch.receipt.pass ? 'PASS' : 'MISS'}${batch.receipt.gateShardingFlag ? ', gate sharding flagged' : ''}; ` +
                // 1555 R13: a measured ratio is not a qualification — say which one this is.
                `${batch.receipt.qualification.qualified ? 'QUALIFIED' : `unqualified (${batch.receipt.provenance}): ${batch.receipt.qualification.reasons.join('; ')}`}; ` +
                `receipt at ${batch.receiptPath}\n`,
        );
        if (batch.exitCode !== 0) return batch.exitCode;
        if (modes.length === 1) return 0;
    }
    const supervisedCold = modes.includes('supervised-cold');
    const supervisedWarm = modes.includes('supervised-warm');
    const revision = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: REPO_ROOT });
    if (revision.exitCode !== 0) throw new Error('fleet-perf: cannot record the repository revision');
    const setting = options.realAgents ? 'unavailable (agent default)' : 'not-applicable (deterministic stub)';
    const trialContext = {
        model: setting,
        provider: setting,
        reasoning: setting,
        tokens: 'unavailable' as const,
        resources: 'unavailable' as const,
    };
    const targets = PERF_AGENTS.filter((agent) => options.agents.includes(agent));
    const warmProbes = new Map<string, WarmProbe>();
    for (const agent of targets) warmProbes.set(agent, probeWarm(agent));
    const trials: PerfTrial[] = [];
    const failures: string[] = [];

    for (const agent of targets) {
        let project: Awaited<ReturnType<typeof scaffoldPerfProject>> | undefined;
        try {
            // `p` is the narrowed alias the async closures read; a captured `let` never narrows.
            const p = await scaffoldPerfProject(agent, { realAgents: options.realAgents });
            project = p;
            const hostVersion = hostBinaryVersion(agent);
            // The binary the row names: the stub in the deterministic lane, the installed binary
            // when the real-agent lane runs (task 1276 R1 — the row's provenance must be true).
            const binaryRow =
                (options.realAgents
                    ? (warmProbes.get(agent)?.binary ?? null)
                    : { path: p.stubPath, version: 'fleet-e2e-stub 1.0.0' }) ?? null;
            const warmBinary = options.realAgents
                ? binaryRow
                : { path: p.stubPath, version: `${STUB_WARM_VERSION} (fleet-e2e-stub)` };
            const dao = new SystemEventDao(await p.openDb());
            const runs = new CoordinationRunDao(await p.openDb());
            const inbox = new InboxService({ getDb: async () => await p.openDb() });
            // The supervised lanes dispatch through the member's pull loop, so the loops only
            // exist while a supervised lane runs.
            const startLoops = async (suffix: string, env: Record<string, string>): Promise<void> => {
                for (const specId of [p.plannerId, p.coderId]) {
                    p.loopPids.push(
                        spawnLoop(p.scratch, { binDir: p.binDir, stubLog: p.stubLog }, specId, suffix, env),
                    );
                }
                // Wait for the orchestrator claim so the first trial's dispatch has an owner.
                const claims = new ProjectClaimDao(await p.openDb());
                await pollUntil(
                    `${agent}: the planner orchestrator claim`,
                    async () => {
                        const claim = await claims.get(p.scratch, 'orchestrator');
                        return claim !== null && claim.expiresAt > Date.now() ? claim : undefined;
                    },
                    BOUNDS.loops,
                );
            };
            const stopLoops = async (): Promise<void> => {
                for (const pid of p.loopPids) {
                    try {
                        process.kill(pid, 'SIGTERM');
                    } catch {
                        /* already gone */
                    }
                }
                p.loopPids = [];
                await sleep(1_000);
            };
            if (supervisedCold) await startLoops('', {});

            const driveTrial = async (index: number, hang: boolean, lane: 'cold' | 'warm' = 'cold'): Promise<void> => {
                const mode: PerfTrial['mode'] = lane === 'warm' ? 'warm' : index === 0 ? 'cold' : 'resume';
                const wbs = createPerfTask(p.scratch, hang);
                let runId: string | undefined;
                let key: string | undefined;
                try {
                    const settled = await pollUntil(
                        `${agent} trial ${index} (${mode}${hang ? ', hang-armed' : ''}) to settle`,
                        async () => {
                            const done = jsonOk<{ status: string }>(['task', 'show', wbs, '--json'], p.scratch);
                            if (hang) {
                                // A hang-armed trial never closes: its deadline below IS the trial's
                                // failure verdict. Any keyed attempt observed counts as settled enough
                                // to attribute phases.
                                const attempts = await inbox.taskAttempts(wbs);
                                if (attempts.length === 0) return undefined;
                                return true;
                            }
                            if (done.status !== 'done') return undefined;
                            const attemptRows = await inbox.taskAttempts(wbs);
                            const attempt = attemptRows[0]; // newest first
                            if (attempt === undefined) return undefined;
                            const runRows = await runs.listByMessageId(attempt.id);
                            const run = runRows[0];
                            if (run === undefined) return undefined;
                            runId = run.run_id;
                            key = attempt.requestKey ?? undefined;
                            // The loop records the turn receipt only after the run returns, which is
                            // after the task already reads `done`; judging warmth earlier races it.
                            if (lane === 'warm') {
                                const rows = await readPerfPhaseRows(dao);
                                if (!rows.some((row) => row.name === 'turn-settled' && row.payload.runId === runId)) {
                                    return undefined;
                                }
                            }
                            return true;
                        },
                        options.realAgents ? PERF_REAL_TRIAL_TIMEOUT_MS : PERF_TRIAL_TIMEOUT_MS,
                    );
                    void settled;
                    const allRows = await readPerfPhaseRows(dao);
                    const phases: PerfPhaseMark[] = allRows
                        .filter(
                            (row) =>
                                row.payload.taskId === wbs ||
                                (runId !== undefined && (row.runId === runId || row.payload.runId === runId)) ||
                                // Task 1273: the claim row is the only wbs-carrying row on the
                                // member side when the strategy row is missing (resumed scratch).
                                (key !== undefined && row.payload.key === key),
                        )
                        // Task 1273: order by wall clock — `sequence` is the emitting
                        // process's event counter, not a global insert order.
                        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                        .map((row) => ({
                            phase: row.name,
                            at: row.at,
                            ...(row.payload.monotonicMs !== undefined ? { monotonicMs: row.payload.monotonicMs } : {}),
                            ...(typeof row.payload.executionId === 'string' && row.payload.executionId !== ''
                                ? { executionId: row.payload.executionId }
                                : {}),
                        }));
                    // Join identity: the keyed path's claim mark carries (runId, executionId)
                    // and its key names the task; a task turn terminal is the lifecycle
                    // `terminal` mark of THAT execution (svc.run lane — work-item envelopes
                    // don't exist here).
                    const claimRow = allRows.find(
                        (row) =>
                            row.name === 'claim' &&
                            (runId !== undefined
                                ? row.runId === runId || row.payload.runId === runId
                                : row.payload.key?.includes(wbs) === true),
                    );
                    const executionId =
                        typeof claimRow?.payload.executionId === 'string' ? claimRow.payload.executionId : undefined;
                    if (hang) {
                        trials.push({
                            ...trialContext,
                            agent,
                            mode,
                            status: 'timed-out',
                            phases,
                            ...(runId !== undefined ? { runId } : {}),
                            ...(key !== undefined ? { key } : {}),
                            binary: lane === 'warm' ? warmBinary : binaryRow,
                            ...(hostVersion !== undefined ? { hostBinaryVersion: hostVersion } : {}),
                            reason: `--inject-failure ${options.injectFailure}: synthetic timeout for a hang-tagged trial; stays in the denominator`,
                        });
                        return;
                    }
                    const enqueue = phases.find((mark) => mark.phase === 'enqueue');
                    // Workflow-lane contract completion when the envelope exists; otherwise the
                    // task turn's lifecycle terminal for THIS execution (svc.run lane — work-item
                    // envelopes don't exist for plain task dispatch).
                    const terminalAt = phases
                        .filter((mark) => mark.phase === 'terminal' && mark.executionId === executionId)
                        .at(-1)?.at;
                    const validatedAt = phases.find((mark) => mark.phase === 'contract-validated')?.at ?? terminalAt;
                    const done = jsonOk<{ status: string }>(['task', 'show', wbs, '--json'], p.scratch);
                    // A warm-lane trial counts only when the member's receipt says the turn ran warm;
                    // a fallback is a cold turn wearing a warm label (task 1276 AC1's overclaim).
                    const settledTurn = allRows.find(
                        (row) => row.name === 'turn-settled' && runId !== undefined && row.payload.runId === runId,
                    )?.payload.turn;
                    if (lane === 'warm' && settledTurn?.mode !== 'warm') {
                        trials.push({
                            ...trialContext,
                            agent,
                            mode,
                            status: 'failed',
                            phases,
                            ...(runId !== undefined ? { runId } : {}),
                            ...(key !== undefined ? { key } : {}),
                            binary: lane === 'warm' ? warmBinary : binaryRow,
                            ...(hostVersion !== undefined ? { hostBinaryVersion: hostVersion } : {}),
                            reason: `turn did not run warm: ${settledTurn === undefined ? 'no turn-settled receipt' : `${settledTurn.mode} (${settledTurn.fallbackReason ?? 'no reason'})`}`,
                        });
                        failures.push(`${agent} warm trial ${index}: not warm`);
                        return;
                    }
                    if (enqueue === undefined || validatedAt === undefined || done.status !== 'done') {
                        trials.push({
                            ...trialContext,
                            agent,
                            mode,
                            status: 'failed',
                            phases,
                            ...(runId !== undefined ? { runId } : {}),
                            ...(key !== undefined ? { key } : {}),
                            binary: lane === 'warm' ? warmBinary : binaryRow,
                            ...(hostVersion !== undefined ? { hostBinaryVersion: hostVersion } : {}),
                            reason: `missing ${enqueue === undefined ? 'enqueue' : executionId === undefined ? 'claim/executionId' : 'terminal'} phase or task status=${done.status}`,
                        });
                        failures.push(`${agent} trial ${index}: no validated terminal`);
                        return;
                    }
                    const durationMs = new Date(validatedAt).getTime() - new Date(enqueue.at).getTime();
                    trials.push({
                        ...trialContext,
                        agent,
                        mode,
                        status: 'validated',
                        durationMs,
                        phases,
                        ...(runId !== undefined ? { runId } : {}),
                        ...(key !== undefined ? { key } : {}),
                        binary: lane === 'warm' ? warmBinary : binaryRow,
                        ...(hostVersion !== undefined ? { hostBinaryVersion: hostVersion } : {}),
                    });
                } catch (error) {
                    // Deadline hit (hang arm) or an infrastructure error — the row records which.
                    const timedOut = errorMessage(error).includes('timed out');
                    trials.push({
                        ...trialContext,
                        agent,
                        mode,
                        status: hang ? 'timed-out' : timedOut ? 'timed-out' : 'failed',
                        phases: [],
                        binary: lane === 'warm' ? warmBinary : binaryRow,
                        ...(hostVersion !== undefined ? { hostBinaryVersion: hostVersion } : {}),
                        reason: errorMessage(error),
                    });
                    if (!hang) failures.push(`${agent} trial ${index}: ${errorMessage(error)}`);
                }
            };

            const quietBetweenTrials = async (): Promise<void> => {
                // The coder must be fully quiet so the next task's turn is clean.
                await pollUntil(
                    `${agent}: the coder to be quiet between trials`,
                    async () => {
                        if (await runs.hasRunning(p.coderId)) return undefined;
                        const queued = (await inbox.list(p.coderId, 'in', { limit: 500 })).messages.filter(
                            (row) => row.status === 'queued' || row.status === 'claimed',
                        );
                        return queued.length === 0 ? true : undefined;
                    },
                    BOUNDS.done,
                );
            };
            for (let index = 0; index < (supervisedCold ? options.trials : 0); index++) {
                await driveTrial(index, false);
                if (index < options.trials - 1) await quietBetweenTrials();
            }
            // The armed failure runs LAST in the first SELECTED agent's project only — a hung turn
            // holds the write slot and would block every later trial. Keyed on `targets`, not the
            // full roster, so a narrowed `--agents pi` run still arms it.
            if (options.injectFailure !== null && supervisedCold && agent === targets[0]) {
                await driveTrial(options.trials, true);
            }
            if (supervisedWarm) {
                // Fresh loops whose member holds ONE warm turn session across every trial on the
                // shared workload: same task shape, same dispatch, only the transport differs.
                // The stub lane opts the stub into the qualified protocol; real agents qualify on
                // their own binary.
                await stopLoops();
                await startLoops('-warm', options.realAgents ? {} : { SPUR_E2E_STUB_WARM: '1' });
                for (let index = 0; index < options.trials; index++) {
                    await driveTrial(index, false, 'warm');
                    if (index < options.trials - 1) await quietBetweenTrials();
                }
            }
        } catch (error) {
            failures.push(
                `${agent}: ${errorMessage(error)}\\n${error instanceof Error ? (error.stack ?? '').split('\n').slice(0, 6).join('\n') : ''}`,
            );
        } finally {
            const proj = project;
            if (proj !== undefined) {
                for (const pid of proj.loopPids) {
                    try {
                        process.kill(pid, 'SIGTERM');
                    } catch {
                        /* already gone */
                    }
                }
                await sleep(1_000);
                try {
                    (await proj.openDb()).close();
                } catch {
                    /* closed with the dir */
                }
                const resolvedScratch = resolve(proj.scratch);
                const resolvedTmp = realpathSync(tmpdir());
                if (resolvedScratch.startsWith(`${resolvedTmp}/`) && !options.keep) {
                    rmSync(resolvedScratch, { recursive: true, force: true });
                }
            }
        }
    }

    const measured: PerfReceipt['measured'] = {};
    for (const agent of targets) {
        const agentTrials = trials.filter((trial) => trial.agent === agent);
        const cold = perfMeasured(agentTrials, 'cold');
        const resume = perfMeasured(agentTrials, 'resume');
        measured[agent] = {
            cold,
            resume,
            warm: warmRow(agent, warmProbes.get(agent) ?? { driver: null, binary: null, verifiedVersion: null }),
            ...(supervisedWarm ? { warmTurns: perfMeasured(agentTrials, 'warm') } : {}),
        };
    }
    // The paired deterministic lane belongs to the supervised modes; a batch-only run skips it.
    const turnComparison =
        supervisedCold || supervisedWarm
            ? await runPairedTurnPerf(targets, options.trials, options.injectFailure !== null)
            : undefined;
    for (const trial of turnComparison?.trials ?? []) {
        if (trial.status !== 'validated' && !trial.injected)
            failures.push(`${trial.agent} ${trial.mode}: ${trial.reason}`);
    }
    // R3 second-batch probes: qualification rows only — no driver, no latency, excluded from gains.
    // The binary column is PATH provenance (`which`), so a later driver lands against evidence.
    const batch2Probes = PERF_BATCH2_AGENTS.map(([agent, bin]) => ({
        agent,
        ...warmRow(agent, {
            driver: null,
            binary:
                Bun.which(bin) !== null
                    ? { path: Bun.which(bin) as string, version: hostBinaryVersion(bin) ?? null }
                    : null,
            verifiedVersion: null,
        }),
    }));
    const receipt: PerfReceipt = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        revision: revision.stdout.toString().trim(),
        repeatCommand,
        workloadDigest,
        targets: {
            provisional: true,
            note: options.realAgents
                ? 'real-agent lane — the member ran the installed binary; deltas across agents compare different binaries'
                : 'deterministic stub lane — same binary everywhere; comparisons are provisional. Warm rows record qualification of the INSTALLED binary (tasks 1276-1278) and carry no latency',
            agents: targets,
        },
        /** The modes this run selected (`--modes`; the full set when absent). */
        modes,
        trials,
        measured,
        ...(turnComparison !== undefined ? { turnComparison } : {}),
        batch2Probes,
    };
    writePerfReceipts(receipt, repeatCommand);
    if (failures.length > 0) {
        process.stderr.write(
            `fleet-perf: ${failures.length} problem(s):\n${failures.map((f) => `  - ${f}`).join('\n')}\n`,
        );
        return 1;
    }
    process.stdout.write(
        `fleet-perf: ${trials.filter((t) => t.status === 'validated').length}/${trials.length} trials validated; receipts at ${PERF_RECEIPT_JSON} and ${PERF_RECEIPT_MD}\n`,
    );
    return 0;
}

export async function runFleetE2e(args: string[]): Promise<number> {
    const {
        injectFailure,
        keep,
        guestJoinFixture,
        matrix,
        perf,
        trials,
        realAgents,
        hostProbe,
        realHosts,
        agents,
        modes,
    } = parseArgs(args);
    if (hostProbe) {
        // The report is `spur agent doctor-hosts` now (A94 1414); this lane keeps the guest-join E2E.
        process.stderr.write(
            `fleet-e2e: the capability report moved to \`spur agent doctor-hosts\`${realHosts ? ' (pass --agents there)' : ''}\n`,
        );
        return 2;
    }
    if (matrix) return await runExecutorMatrix({ keep });
    // The perf lane owns its own default: absent `--agents` means every target (1273 R4).
    if (perf)
        return await runFleetPerf({
            trials,
            keep,
            injectFailure,
            realAgents,
            agents: agents ?? PERF_AGENTS,
            modes: perfModesOf(modes),
        });
    // Canonical scratch root: on macOS `os.tmpdir()` is a symlinked path, and the fleet
    // normalizes project paths (`normalizeProjectPath`), so a raw `/var/...` path would never
    // match the claim/session rows the loops write under `/private/var/...`.
    const scratch = join(realpathSync(tmpdir()), `spur-fleet-e2e-${Date.now()}`);
    // R4 skip arm: the guest-join leg interrogates a generated pre-1081 fixture instead of the
    // source-local transport, and the run writes its own receipt so the land-arm one stays 9/9.
    const fixturePath = join(scratch, 'pre1081-fixture.ts');
    const receiptPath = guestJoinFixture ? SKIP_ARM_RECEIPT_PATH : RECEIPT_PATH;
    const guestJoinCli: Receipt['guestJoinCli'] = guestJoinFixture ? 'pre-1081-fixture' : 'source-local';
    const state: RunState = {
        scratch,
        binDir: join(scratch, 'bin'),
        stubPath: join(scratch, 'bin', AGENT_TYPE),
        stubLog: join(scratch, 'stub-prompts.jsonl'),
        plannerId: '',
        coderId: '',
        featureId: null,
        wbs: null,
        dispatchMessageId: null,
        dispatchRunId: null,
        replyMessageId: null,
        guestId: null,
        guestJoinCliEntry: guestJoinFixture ? fixturePath : CLI_ENTRY,
        guestJoinCliLabel: guestJoinFixture ? 'spur-pre1081' : 'spur',
        loopPids: [],
        rows: new Map(),
        ids: {},
    };
    let db: Awaited<ReturnType<typeof createMigratedDb>> | undefined;

    try {
        // ── 1. scaffold ────────────────────────────────────────────────────────────────
        let scaffoldEvidence = '';
        try {
            rmSync(scratch, { recursive: true, force: true });
            mkdirSync(state.binDir, { recursive: true });
            Bun.spawnSync(['git', 'init', '-q', '.'], { cwd: scratch });
            cliOk(['self', 'init', '--json'], scratch);
            configureFleet(scratch);
            writeFileSync(state.stubPath, stubSource());
            chmodSync(state.stubPath, 0o755);
            // R4 skip arm: lay down the pre-1081 fixture CLI the guest-join leg will interrogate.
            if (guestJoinFixture) writeFileSync(fixturePath, pre1081FixtureSource());
            db = await createMigratedDb({ url: join(scratch, '.spur/spur.db') });
            // The same reconciliation `spur self serve` runs at start (apps/server/src/serve.ts:959-975):
            // the declared strategy reaches the persisted row before any loop resumes on it.
            const runtime = new StrategyRuntime({ openDb: async () => db } as never);
            await runtime.reconcileStrategy(scratch, 'gtd');
            const strategy = await runtime.getStrategy(scratch);
            if (strategy.name !== 'gtd') throw new Error(`strategy reconcile left ${strategy.name}, expected gtd`);
            const specs = jsonOk<{ specs: Array<{ id: string }> }>(
                ['agent', 'list', '--specs', '--json'],
                scratch,
            ).specs;
            const ids = specs.map((spec) => spec.id);
            // The instance id is `<projectSlug>-<memberLocalId>` (fleet-service.ts:470); read it
            // back from the CLI rather than predicting the slug.
            const localId = (suffix: string): string => {
                const found = ids.find((candidate) => candidate.endsWith(`-${suffix}`));
                if (found === undefined) throw new Error(`fleet did not resolve member ${suffix}: ${ids.join(', ')}`);
                return found;
            };
            state.plannerId = localId(PLANNER_LOCAL_ID);
            state.coderId = localId(CODER_LOCAL_ID);
            scaffoldEvidence = [
                `scratch=${scratch}`,
                `fleet=${ids.join(', ')}`,
                `strategy=${strategy.name} v${strategy.version}`,
                `stub=${state.stubPath} (PATH first)`,
            ].join(' | ');
            pass(
                state,
                'scaffold',
                'git init + spur self init + agent.fleet + PATH stub + strategy reconcile',
                STEP_ONE_ASSERTION,
                scaffoldEvidence,
            );
        } catch (error) {
            fail(state, 'scaffold', 'git init + spur self init + agent.fleet + PATH stub', STEP_ONE_ASSERTION, error);
        }
        state.ids = {
            planner: state.plannerId || null,
            coder: state.coderId || null,
            feature: null,
            wbs: null,
        };

        // ── 2. create-task ─────────────────────────────────────────────────────────────
        try {
            if (!existsSync(join(scratch, '.spur/spur.db'))) throw new Error('scaffold did not produce a project db');
            const feature = jsonOk<{ ref: { id: string } }>(['feature', 'create', 'Fleet e2e', '--json'], scratch);
            state.featureId = feature.ref.id;
            const created = jsonOk<{ wbs: string }>(['task', 'create', TASK_TITLE, '--skip-ready', '--json'], scratch);
            state.wbs = created.wbs;
            // The task-local AC/numbering pins keep the DD-09 feature-subset rule out of a
            // scratch task; the rest is what a real fleet:auto task looks like.
            cliOk(['task', 'update', state.wbs, '--ac-altitude', 'task-local', '--no-lifecycle'], scratch);
            cliOk(['task', 'update', state.wbs, '--ac-numbering', 'task-local', '--no-lifecycle'], scratch);
            cliOk(['task', 'update', state.wbs, '--feature', state.featureId, '--no-lifecycle'], scratch);
            const ac = `Scenario: AC1 - the fleet coder member closes this task (req: R1)\n`;
            const design = 'The inbox-only GTD fleet dispatches this task to coder-1; the member process closes it.\n';
            cliOk(
                [
                    'task',
                    'update',
                    state.wbs,
                    '--section',
                    'Acceptance Criteria',
                    '--from-file',
                    '/dev/stdin',
                    '--no-lifecycle',
                ],
                scratch,
                { input: ac },
            );
            cliOk(
                ['task', 'update', state.wbs, '--section', 'Design', '--from-file', '/dev/stdin', '--no-lifecycle'],
                scratch,
                { input: design },
            );
            cliOk(['task', 'update', state.wbs, '--add-tag', 'fleet:auto', '--no-lifecycle'], scratch);
            cliOk(['task', 'update', state.wbs, 'todo', '--no-lifecycle'], scratch);
            const shown = jsonOk<{ status: string; frontmatter: { tags?: string[] } }>(
                ['task', 'show', state.wbs, '--json'],
                scratch,
            );
            if (shown.status !== 'todo') throw new Error(`task status is ${shown.status}, expected todo`);
            if (!(shown.frontmatter.tags ?? []).includes('fleet:auto')) throw new Error('fleet:auto tag missing');
            state.ids.feature = state.featureId;
            state.ids.wbs = state.wbs;
            pass(
                state,
                'create-task',
                `spur task create + task update (${state.wbs}, tags fleet:auto)`,
                STEP_TWO_ASSERTION,
                `wbs=${state.wbs} status=todo tags=${(shown.frontmatter.tags ?? []).join(',')} feature=${state.featureId} readiness=task check --as wip PASS`,
            );
        } catch (error) {
            fail(state, 'create-task', 'spur task create + task update', STEP_TWO_ASSERTION, error);
        }

        // ── 3. start-loops ─────────────────────────────────────────────────────────────
        let loopsStarted = false;
        try {
            for (const id of [state.plannerId, state.coderId]) {
                state.loopPids.push(spawnLoop(scratch, state, id));
            }
            const openDb = db;
            if (openDb === undefined) throw new Error('no project db');
            const claimDao = new ProjectClaimDao(openDb);
            await pollUntil(
                'the planner orchestrator claim',
                async () => {
                    const claim = await claimDao.get(scratch, 'orchestrator');
                    return claim !== null && claim.expiresAt > Date.now() ? claim : undefined;
                },
                BOUNDS.loops,
            );
            await pollUntil(
                "the coder's recorded member session",
                async () => {
                    const sessions = await readMemberSessions(openDb, [state.coderId]);
                    return sessions.size > 0 ? sessions : undefined;
                },
                BOUNDS.loops,
            );
            loopsStarted = true;
            pass(
                state,
                'start-loops',
                `spur agent loop --spec ${state.plannerId} | --spec ${state.coderId}`,
                STEP_THREE_ASSERTION,
                `pids=${state.loopPids.join(',')} (stub first on PATH) orchestrator claim live member session recorded`,
            );
        } catch (error) {
            fail(
                state,
                'start-loops',
                'spur agent loop --spec planner-1 | --spec coder-1',
                STEP_THREE_ASSERTION,
                error,
            );
        }

        // ── 6. kill-redispatch: its OWN hang-tagged task, so the done-task above is never blocked ──
        let hungDirective: string | null = null;
        let resumedDirective: string | null = null;
        try {
            if (!loopsStarted || state.wbs === null)
                throw new Error('loops or task missing; no dispatch can be observed');
            const openDb = db;
            if (openDb === undefined) throw new Error('no project db');
            const runs = new CoordinationRunDao(openDb);
            const inboxRows = new InboxService({ getDb: async () => openDb });
            const keyedRows = (wbs: string) => inboxRows.taskAttempts(wbs);

            // (0) R1's E2E proof: ONE unkeyed conversational message to the persistent coder,
            // delivered through stdin with NO coordination run row — exactly the message class that
            // used to wedge GTD project-wide.
            //
            // It must be drained ALONE: `drainPending` claims every queued row into one batch, and a
            // batch carrying a `fleet:task:*` key runs through `svc.run`, whose receipt then names
            // this message id too (observed 2026-10-06 — the chat rode in 0001's keyed batch and
            // never produced the no-receipt state R1 is about). So wait for the coder to be quiet
            // first: the done task closed, no running turn, nothing queued.
            await pollUntil(
                'the coder to be quiet before the conversational message',
                async () => {
                    const done = jsonOk<{ status: string }>(['task', 'show', state.wbs ?? '', '--json'], scratch);
                    if (done.status !== 'done') return undefined;
                    if (await runs.hasRunning(state.coderId)) return undefined;
                    const queued = (await inboxRows.list(state.coderId, 'in', { limit: 500 })).messages.filter(
                        (row) => row.status === 'queued' || row.status === 'claimed',
                    );
                    return queued.length === 0 ? true : undefined;
                },
                BOUNDS.done,
            );
            const chat = jsonOk<{ msgId: string }>(
                ['message', 'send', '--to', state.coderId, 'status?', '--json'],
                scratch,
            );
            await pollUntil(
                'the unkeyed status? delivery (stdin accepted, no run row)',
                async () => {
                    const rows = jsonOk<{ messages: Array<{ id: string; status: string; runStatus?: string | null }> }>(
                        ['message', 'inbox', '--agent', state.coderId, '--json'],
                        scratch,
                    ).messages;
                    const row = rows.find((message) => message.id === chat.msgId);
                    // G11 renamed the consumed state `injected` → `claimed`: a chat row that a
                    // drain picked up is `claimed`, so only `queued` means "not delivered yet".
                    if (row === undefined || row.status === 'queued') return undefined;
                    // A run row here would make it a receipt-bearing delivery: this message must be
                    // delivered through stdin, alone, with no run row at all.
                    if ((await runs.listByMessageId(chat.msgId)).length > 0) {
                        throw new Error(
                            `the status? message ${chat.msgId} was claimed into a keyed run batch — it must be drained alone`,
                        );
                    }
                    return row;
                },
                BOUNDS.reply,
            );
            state.ids.chatMessage = chat.msgId;

            // (1) the hang leg needs a second, separately tagged task: tagging the done-task would
            // make its very first turn hang and `dispatch-to-done` could never close on its own.
            const hungTask = jsonOk<{ wbs: string }>(
                ['task', 'create', `${TASK_TITLE} (hang)`, '--skip-ready', '--json'],
                scratch,
            );
            // Same preparation as the done task: without real AC + Design the strategy's readiness
            // gate holds the hang task as not-ready — and without the feature link the strict
            // `--as wip` check fails L4.missing-feature-id, so the strategy would never dispatch it.
            cliOk(['task', 'update', hungTask.wbs, '--ac-altitude', 'task-local', '--no-lifecycle'], scratch);
            cliOk(['task', 'update', hungTask.wbs, '--ac-numbering', 'task-local', '--no-lifecycle'], scratch);
            if (state.featureId !== null) {
                cliOk(['task', 'update', hungTask.wbs, '--feature', state.featureId, '--no-lifecycle'], scratch);
            }
            cliOk(
                [
                    'task',
                    'update',
                    hungTask.wbs,
                    '--section',
                    'Acceptance Criteria',
                    '--from-file',
                    '/dev/stdin',
                    '--no-lifecycle',
                ],
                scratch,
                { input: 'Scenario: AC1 - the fleet coder member hangs on this task (req: R1)\n' },
            );
            cliOk(
                ['task', 'update', hungTask.wbs, '--section', 'Design', '--from-file', '/dev/stdin', '--no-lifecycle'],
                scratch,
                {
                    input: 'The inbox-only GTD fleet dispatches this task to coder-1; the stub blocks until a --continue resume.\n',
                },
            );
            cliOk(
                ['task', 'update', hungTask.wbs, '--add-tag', 'fleet:auto', '--add-tag', HANG_TAG, '--no-lifecycle'],
                scratch,
            );
            cliOk(['task', 'update', hungTask.wbs, 'todo', '--no-lifecycle'], scratch);
            const wbs = hungTask.wbs;
            // (a) the strategy dispatches the keyed attempt on its own. The orchestrator wakes on
            // `task.created`/`task.updated` (WAKE_EVENT_NAMES) and on the --poll backstop, so a task
            // created after the loops started IS followed — no operator dispatch message and no
            // planner nudge. The previous workaround did both and measured a receipt the unkeyed
            // path never writes.
            const attemptOne = await pollUntil(
                `the strategy to dispatch fleet:task:${wbs}:1`,
                async () => (await keyedRows(wbs)).find((row) => row.requestKey === `fleet:task:${wbs}:1`),
                BOUNDS.hang,
            );
            // The keyed turn writes its coordination row at invoke start; the stub then hangs.
            const runningRun = await pollUntil(
                'the hung keyed turn to start (run row running)',
                async () => (await runs.listByMessageId(attemptOne.id)).find((row) => row.status === 'running'),
                BOUNDS.kill,
            );
            const hung = await pollUntil(
                'the stub to receive the hung directive',
                async () =>
                    readStubPrompts(state).find(
                        (record) =>
                            directiveFor(record, wbs) !== undefined &&
                            !(directiveFor(record, wbs) ?? '').includes('--continue'),
                    ),
                BOUNDS.kill,
            );
            hungDirective = directiveFor(hung, wbs) ?? null;
            // (b) SIGKILL the coder loop mid-turn. SIGTERM already finalizes through
            // `AgentService.run`'s own handler, so only SIGKILL exercises R2's orphan.
            const coderPid = state.loopPids[1];
            process.kill(coderPid ?? 0, 'SIGKILL');
            // (c) restart the member. There is no harness-side recovery: the restarted loop reaps
            // its spec's orphaned `running` row before its first drain (R2), which gives the killed
            // attempt a definite receipt and wakes the orchestrator.
            const restartedPid = spawnLoop(scratch, state, state.coderId, '-restart');
            state.loopPids[1] = restartedPid;
            const terminalRun = await pollUntil(
                'the killed attempt to reach a terminal receipt',
                async () =>
                    (await runs.listByMessageId(attemptOne.id)).find(
                        (row) => row.status !== 'running' && row.completed_at !== null,
                    ),
                BOUNDS.kill,
            );
            // (d) the strategy re-dispatches under the next attempt key with no operator message.
            const attemptTwo = await pollUntil(
                `the strategy to re-dispatch fleet:task:${wbs}:2`,
                async () => (await keyedRows(wbs)).find((row) => row.requestKey === `fleet:task:${wbs}:2`),
                BOUNDS.dispatch,
            );
            const resumed = await pollUntil(
                'the stub to receive the resumed directive',
                async () => {
                    const records = readStubPrompts(state).filter((record) => directiveFor(record, wbs) !== undefined);
                    return records.find((record) => (directiveFor(record, wbs) ?? '').includes('--continue'));
                },
                BOUNDS.resume,
            );
            resumedDirective = directiveFor(resumed, wbs) ?? null;
            // The strategy must not have been held by that unkeyed delivery: no idle-hold row may
            // name it as a blocking (ambiguous) delivery (AC R1). A KEYED row in the crash window
            // between claim and `svc.run` may legitimately hold — that is the gate's remaining job.
            const keyedOnlyHolds = (await new SystemEventDao(openDb).query({ names: ['fleet.idle-hold'] })).filter(
                (row) => (row.payload_json ?? '').includes('unresolved-deliveries'),
            );
            const wedgeHolds = keyedOnlyHolds.filter((row) => (row.payload_json ?? '').includes(chat.msgId));
            if (wedgeHolds.length > 0) {
                throw new Error(
                    `the unkeyed delivery held dispatch: ${wedgeHolds.length} fleet.idle-hold row(s) name ${chat.msgId} as ambiguous`,
                );
            }
            pass(
                state,
                'kill-redispatch',
                `kill -KILL <coder loop>; restart spur agent loop --spec ${state.coderId} (no operator dispatch, no planner nudge)`,
                STEP_SIX_ASSERTION,
                [
                    `unkeyed delivered=${chat.msgId} status=delivered (stdin, no run row) — named by 0 of ${keyedOnlyHolds.length} unresolved-deliveries hold(s)`,
                    `attempt-1=${attemptOne.requestKey} run=${runningRun.run_id} hung directive=${hungDirective}`,
                    `killed → restarted pid=${restartedPid}; attempt-1 run=${terminalRun.run_id} status=${terminalRun.status} completed_at=${terminalRun.completed_at}`,
                    `attempt-2=${attemptTwo.requestKey} dispatched by the strategy; resumed directive=${resumedDirective}`,
                ].join(' | '),
            );
        } catch (error) {
            fail(
                state,
                'kill-redispatch',
                'kill -KILL <coder loop>; restart the coder loop (strategy-only re-dispatch)',
                STEP_SIX_ASSERTION,
                error,
            );
        }

        // ── 4. dispatch-to-done (the done-task's own keyed dispatch closes it) ──────────
        try {
            const wbs = state.wbs;
            if (wbs === null) throw new Error('no task to close');
            const done = await pollUntil(
                `task ${wbs} to reach done`,
                async () => {
                    const row = jsonOk<{ status: string }>(['task', 'show', wbs, '--json'], scratch);
                    if (row.status !== 'done') {
                        // Nudge the orchestrator through the real CLI so each poll is a prompt
                        // wake instead of waiting out its backstop poll: the loop ticks on every
                        // drain, and the deadline-bounded poll stays short (G71 1077 R3).
                        try {
                            cli(['message', 'send', '--to', state.plannerId, `tick for ${wbs}`, '--json'], scratch);
                        } catch {
                            /* the next poll retries */
                        }
                    }
                    return row.status === 'done' ? row : undefined;
                },
                BOUNDS.done,
            );
            const inbox = jsonOk<{
                messages: Array<{
                    id: string;
                    requestKey?: string | null;
                    runId?: string | null;
                    runStatus?: string | null;
                }>;
            }>(['message', 'inbox', '--agent', state.coderId, '--json'], scratch);
            const keyed = inbox.messages.find((message) => (message.requestKey ?? '').startsWith(`fleet:task:${wbs}:`));
            if (keyed === undefined) throw new Error(`no keyed fleet dispatch found for ${wbs}`);
            state.dispatchMessageId = keyed.id;
            // This leg runs AFTER kill-redispatch in source order, so the run id must come from this
            // task's own keyed row — never from shared state the hang leg could have written.
            state.dispatchRunId = keyed.runId ?? null;
            state.ids.dispatchMessage = keyed.id;
            pass(
                state,
                'dispatch-to-done',
                `spur task show ${wbs} --json (poll) + A2aTaskService/inbox check (${state.coderId})`,
                STEP_FOUR_ASSERTION,
                `status=${done.status} keyed message=${keyed.id} requestKey=${keyed.requestKey ?? 'unknown'} run=${state.dispatchRunId ?? 'unknown'} closure=the member's own turn`,
            );
        } catch (error) {
            fail(
                state,
                'dispatch-to-done',
                `spur task show ${state.wbs ?? '<wbs>'} --json (poll)`,
                STEP_FOUR_ASSERTION,
                error,
            );
        }

        // ── 5. orchestrator-reply ──────────────────────────────────────────────────────
        try {
            const sent = jsonOk<{ msgId: string }>(
                ['message', 'send', '--to', state.plannerId, 'status?', '--json'],
                scratch,
            );
            state.replyMessageId = sent.msgId;
            state.ids.replyMessage = sent.msgId;
            const reply = await pollUntil(
                'the orchestrator reply in the operator inbox',
                async () => {
                    const inbox = jsonOk<{ messages: Array<{ id: string; body: string; inReplyTo: string | null }> }>(
                        ['message', 'inbox', '--agent', 'operator', '--json'],
                        scratch,
                    );
                    return inbox.messages.find((message) => message.inReplyTo === sent.msgId);
                },
                BOUNDS.reply,
            );
            pass(
                state,
                'orchestrator-reply',
                `a2a.threads.send to ${state.plannerId} "status?" (${sent.msgId}) → operator thread reply`,
                STEP_FIVE_ASSERTION,
                `sent=${sent.msgId} reply=${reply.id} body=${trimmed(reply.body, 80)} inReplyTo=${reply.inReplyTo}`,
            );
        } catch (error) {
            fail(state, 'orchestrator-reply', 'a2a.threads.send to planner "status?"', STEP_FIVE_ASSERTION, error);
        }

        // ── 7. guest-join — R4: run only when task 1081 has landed; otherwise record `skipped`
        //    with the reason. The `agent join|leave|wait --inbox` verbs land with 1081, so probe
        //    for the verb before running the leg instead of recording a spurious failure.
        try {
            const probe = probeAgentCommand(scratch, 'join', state.guestJoinCliEntry, state.guestJoinCliLabel);
            if (!probe.listed) {
                // The row carries the probe invocation itself, so the skipped arm's command,
                // exit code and evidence are the real ones (R2), not a hand-written placeholder.
                state.rows.set('guest-join', {
                    step: 'guest-join',
                    command: probe.help.command,
                    exitCode: probe.help.exitCode,
                    status: 'skipped',
                    assertion: STEP_SEVEN_SKIP_ASSERTION,
                    evidence: `skipped: 1081 not landed (${probe.help.command} does not list the join command)`,
                });
            } else {
                const joined = jsonOk<{ guest: { id: string } }>(
                    ['agent', 'join', '--role', 'reviewer', '--id', 'reviewer-g', '--json'],
                    scratch,
                );
                state.guestId = joined.guest.id;
                const request = jsonOk<{ msgId: string }>(
                    ['message', 'send', '--to', state.guestId, `review request: ${state.wbs ?? 'task'}`, '--json'],
                    scratch,
                );
                // The harness plays the joined session: the real pull verb, then the (stubbed) model answer.
                const pull = jsonOk<{ id: string; pending: number }>(
                    ['agent', 'wait', '--inbox', state.guestId, '--timeout', '30000', '--json'],
                    scratch,
                );
                const inbox = jsonOk<{ messages: Array<{ id: string; body: string }> }>(
                    ['message', 'inbox', '--agent', state.guestId, '--json'],
                    scratch,
                );
                const pending = inbox.messages.find((message) => message.id === request.msgId);
                if (pending === undefined) throw new Error('the guest request was not in the guest inbox');
                cliOk(['message', 'reply', pending.id, 'lgtm: approved'], scratch);
                const operatorInbox = jsonOk<{ messages: Array<{ id: string; inReplyTo: string | null }> }>(
                    ['message', 'inbox', '--agent', 'operator', '--json'],
                    scratch,
                );
                const guestReply = await pollUntil(
                    "the guest's reply in the operator inbox",
                    async () =>
                        operatorInbox.messages.find((message) => message.inReplyTo === request.msgId) ?? undefined,
                    BOUNDS.guest,
                );
                const guestId = joined.guest.id;
                const left = jsonOk<{ guest?: { id: string } }>(['agent', 'leave', guestId, '--json'], scratch);
                state.guestId = null; // teardown must not leave a guest that already left
                pass(
                    state,
                    'guest-join',
                    `spur agent join --role reviewer --id ${guestId} → agent wait --inbox → message reply → agent leave`,
                    STEP_SEVEN_ASSERTION,
                    `guest=${guestId} request=${request.msgId} pending=${pull.pending} reply=${guestReply.id} left=${left.guest?.id ?? guestId}`,
                );
            }
        } catch (error) {
            fail(state, 'guest-join', 'spur agent join --role reviewer --id reviewer-g', STEP_SEVEN_ASSERTION, error);
        }

        // ── 8. trace ──────────────────────────────────────────────────────────────────
        try {
            let traceRoot = state.dispatchRunId;
            if (traceRoot === null) {
                // The strategy's keyed dispatch records no run correlation on the inbox row
                // (`residualRisks[strategy-dispatch-has-no-lineage-parent]`), so fall back to the
                // newest AGENT run record the coder's loop itself wrote — a durable artifact, not a
                // guess: the record header names the run.
                const runsDir = join(scratch, '.spur', 'memory', 'runs');
                const candidates = readdirSync(runsDir, { withFileTypes: true })
                    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
                    .map((entry) => entry.name)
                    .sort()
                    .reverse();
                for (const name of candidates) {
                    if (readFileSync(join(runsDir, name), 'utf8').startsWith('# spur agent run ')) {
                        traceRoot = name.replace(/\.md$/, '');
                        break;
                    }
                }
            }
            if (traceRoot === null) throw new Error('no dispatched run id to trace');
            const tree = jsonOk<{
                rootRunId: string;
                nodes: Array<{
                    runId: string;
                    kind: string;
                    status: string;
                    parentRunId: string | null;
                    sessionIds: string[];
                    logPath: string | null;
                }>;
            }>(['agent', 'trace', traceRoot, '--json'], scratch);
            const node = tree.nodes.find((entry) => entry.runId === traceRoot);
            if (node === undefined) throw new Error(`trace did not include the dispatched run ${traceRoot}`);
            if (node.kind !== 'agent') throw new Error(`trace node kind is ${node.kind}, expected agent`);
            if (node.logPath === null) throw new Error('the dispatched run has no durable stream');
            const stream = existsSync(node.logPath) ? readFileSync(node.logPath, 'utf8') : '';
            const lines = stream.split('\n').filter((line) => line.trim() !== '').length;
            if (lines === 0) throw new Error('the dispatched run stream is empty');
            if (!Array.isArray(node.sessionIds)) throw new Error('sessionIds is not an array');
            pass(
                state,
                'trace',
                `spur agent trace ${state.dispatchRunId} --json`,
                STEP_EIGHT_ASSERTION,
                `root=${tree.rootRunId} nodes=${tree.nodes.length} node=${node.kind}/${node.status} stream=${node.logPath} lines=${lines} sessionIds=[${node.sessionIds.join(',')}] parentRunId=${node.parentRunId ?? 'null'}`,
            );
        } catch (error) {
            fail(
                state,
                'trace',
                `spur agent trace ${state.dispatchRunId ?? '<run>'} --json`,
                STEP_EIGHT_ASSERTION,
                error,
            );
        }
    } catch (error) {
        // A harness-level failure (bad args, unmigratable scratch project) must still leave a receipt.
        state.rows.set('teardown', {
            step: 'teardown',
            command: '',
            exitCode: 1,
            status: 'failed',
            assertion: STEP_NINE_ASSERTION,
            evidence: `harness error: ${errorMessage(error)}`,
        });
    } finally {
        // ── 9. teardown ────────────────────────────────────────────────────────────────
        let teardownEvidence = '';
        const problems: string[] = [];
        try {
            for (const pid of state.loopPids) {
                try {
                    process.kill(pid, 'SIGTERM');
                } catch {
                    /* already gone */
                }
            }
            await sleep(1_000);
            // F7: the SIGKILLed loop could not clean up its hang stub. The stub exits when its
            // parent dies, so a pid still alive here is a real leak — named, not hidden.
            const liveStubPids = readStubPrompts(state)
                .map((record) => record.pid)
                .filter((pid): pid is number => pid !== undefined && !state.loopPids.includes(pid))
                .filter((pid, index, all) => all.indexOf(pid) === index)
                .filter((pid) => {
                    try {
                        process.kill(pid, 0);
                        return true;
                    } catch {
                        return false;
                    }
                });
            for (const pid of liveStubPids) {
                try {
                    process.kill(pid, 'SIGKILL');
                } catch {
                    /* exited between the probe and the kill */
                }
                problems.push(`stub pid ${pid} outlived the killed loop`);
            }
            if (state.guestId !== null) {
                const leave = cli(['agent', 'leave', state.guestId, '--json'], scratch);
                if (leave.exitCode !== 0) problems.push(`guest leave exited ${leave.exitCode}`);
            }
            if (db !== undefined) {
                try {
                    db.close();
                } catch {
                    /* the scratch db is removed with the dir */
                }
            }
            const resolvedScratch = resolve(scratch);
            const resolvedTmp = realpathSync(tmpdir());
            const insideTmp = resolvedScratch.startsWith(`${resolvedTmp}/`);
            if (!insideTmp) {
                problems.push(`refused to remove ${resolvedScratch}: outside ${resolvedTmp}`);
            } else if (!keep) {
                rmSync(resolvedScratch, { recursive: true, force: true });
            }
            teardownEvidence = [
                `killed pids=${state.loopPids.filter((pid) => pid !== undefined).join(',')}`,
                keep
                    ? `scratch kept at ${resolvedScratch} (--keep)`
                    : `scratch removed=${!existsSync(resolvedScratch)}`,
                problems.length > 0 ? `problems=${problems.join('; ')}` : 'problems=none',
            ].join(' | ');
            if (problems.length === 0) {
                pass(
                    state,
                    'teardown',
                    'kill loop pids + spur agent leave + rm -rf $TMPDIR/<scratch>',
                    STEP_NINE_ASSERTION,
                    teardownEvidence,
                );
            } else {
                // Reported, not thrown: a `throw` inside this `finally` would swallow the
                // harness's own failure and keep the receipt from being written.
                fail(
                    state,
                    'teardown',
                    'kill loop pids + spur agent leave + rm -rf $TMPDIR/<scratch>',
                    STEP_NINE_ASSERTION,
                    new Error(problems.join('; ')),
                );
            }
        } catch (error) {
            fail(
                state,
                'teardown',
                'kill loop pids + spur agent leave + rm -rf $TMPDIR/<scratch>',
                STEP_NINE_ASSERTION,
                error,
            );
        }
        // The receipt is written last, after teardown, so it reflects the whole run.
        if (injectFailure !== null) {
            const row = state.rows.get(injectFailure);
            if (row === undefined) {
                state.rows.set(injectFailure, {
                    step: injectFailure,
                    command: '',
                    exitCode: 1,
                    status: 'failed',
                    assertion: 'injected failure target',
                    evidence: `injected failure: --inject-failure ${injectFailure} (step was never reached)`,
                });
            } else {
                state.rows.set(injectFailure, {
                    ...row,
                    exitCode: 1,
                    status: 'failed',
                    evidence: `${row.evidence} | injected failure: --inject-failure ${injectFailure}`,
                });
            }
        }
        writeReceipt(state, scratch, receiptPath, guestJoinCli);
    }

    const steps = RECEIPT_STEPS.map((name) => state.rows.get(name));
    const failed = steps.filter((row) => row?.status === 'failed');
    console.log(`fleet-e2e receipt: ${receiptPath}`);
    for (const row of steps) {
        if (row === undefined) continue;
        console.log(
            `  ${row.status === 'passed' ? 'ok  ' : row.status === 'skipped' ? 'skip' : 'FAIL'} ${row.step}: ${trimmed(row.evidence, 160)}`,
        );
    }
    if (failed.length > 0) {
        console.error(`fleet-e2e: ${failed.length} step(s) failed: ${failed.map((row) => row?.step).join(', ')}`);
        return 1;
    }
    return 0;
}
