/**
 * CLI transport for `spur agent dogfood-run` — the hidden deterministic half of the
 * dogfood-pipeline workflow (feature H41, task 1639).
 *
 * One hidden verb with `--action <state-action>` keeps every workflow shell action to a single
 * logical command (ADR-115 composition budget): preflight, plan, select, settle (host work item),
 * decide, repair-start, repair-result, monitor, next, finalize, publish. Each action writes its
 * route token under `.spur/run/<runId>-dogfood-<state>-route.txt` and returns exit 0, so the YAML
 * transitions read the route and never treat a routed abort as an engine step failure.
 */
import { join } from 'node:path';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { evaluateDogfoodGate, type GateResult } from './pipeline-detect';
import {
    createOrLoadDogfoodPlan,
    decideAttemptRoute,
    decideRepairRoute,
    finalizeDogfoodReport,
    monitorRun,
    nextStepRoute,
    publishDogfoodReport,
    recordAttempt,
    startExecuteAttempt,
    startRepairAttempt,
} from './workflow';

const nodeFs = createNodeFileSystem();

/** Usage text for the hidden `spur agent dogfood-run` transport. */
export const DOGFOOD_RUN_USAGE = `Usage:
  spur agent dogfood-run --action <action> --run <runId> [options] [--json]

Actions (each writes its route token under .spur/run/<runId>-dogfood-<state>-route.txt):
  preflight     --testee <invocation> --max-retry <n|""> --executor <host|other>
  plan          --testee <invocation> --max-retry <n|""> [--agent <name>] [--chain-follow bool]
                [--full bool] [--task bool] [--date YYYY-MM-DD]
  select        opens the next bounded execute attempt and its before snapshot
  settle        --outcome done|failed|unknown|skipped [--reason <text>] [--log <path>] (host work item)
  decide        classify the recorded attempt outcome
  repair-start  opens the next bounded driver-repair attempt
  repair-result classify the recorded repair outcome
  monitor       record content-aware workspace drift since the last attempt
  next          settle observation rows (N/A) and route select|finalize
  finalize      build + certify the @1.2 candidate (live ledger only)
  publish       --proof-window open|closed [--task-sink bool] [--spur-bin <bin>]

Exit codes:
  0  action completed (route token carries proceed/repair/abort semantics)
  1  usage error or unrecoverable transport failure`;

type Flags = Record<string, string | boolean>;

/** Minimal flag parser shared by the hidden dogfood verbs (`--flag value`, `--flag=value`). */
export function parseDogfoodFlags(
    argv: readonly string[],
    switches: string[] = [],
): { flags: Flags; error: string | null } {
    const flags: Flags = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i] ?? '';
        if (!a.startsWith('--')) continue;
        const eq = a.indexOf('=');
        const name = eq >= 0 ? a.slice(2, eq) : a.slice(2);
        if (switches.includes(name)) {
            flags[name] = eq >= 0 ? a.slice(eq + 1) : true;
            continue;
        }
        if (eq >= 0) {
            flags[name] = a.slice(eq + 1);
            continue;
        }
        const value = argv[i + 1];
        if (value === undefined) return { flags, error: `missing value for --${name}` };
        flags[name] = value;
        i += 1;
    }
    return { flags, error: null };
}

const str = (value: string | boolean | undefined): string => (typeof value === 'string' ? value : '');
const boolFlag = (value: string | boolean | undefined): boolean => value === true || value === 'true';

/** Runner dependencies (workdir + optional process executor for git). */
export interface DogfoodRunnerDeps {
    cwd: string;
    executor?: ProcessExecutor;
}

async function writeRunFile(cwd: string, name: string, body: string): Promise<void> {
    nodeFs.writeFile(join(cwd, '.spur', 'run', name), body);
}

function routeOut(
    cwd: string,
    runId: string,
    state: string,
    route: string,
    extra: object = {},
): { exitCode: number; stdout: string; stderr: string } {
    // Route files are written by the caller (await) — this only shapes the JSON result.
    void cwd;
    void runId;
    void state;
    return { exitCode: 0, stdout: `${JSON.stringify({ ok: true, route, ...extra }, null, 2)}\n`, stderr: '' };
}

function fail(exitCode: number, reason: string, usage = ''): { exitCode: number; stdout: string; stderr: string } {
    return { exitCode, stdout: `${JSON.stringify({ ok: false, reason }, null, 2)}\n`, stderr: usage };
}

/** Run one `dogfood-run --action` step. Always returns a route (exit 0) unless usage is broken. */
export async function runDogfoodRunCli(
    argv: readonly string[],
    deps: DogfoodRunnerDeps,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    const { flags, error } = parseDogfoodFlags(argv);
    if (error !== null) return fail(1, error, DOGFOOD_RUN_USAGE);
    const action = str(flags.action);
    const runId = str(flags.run);
    if (action === '' || runId === '') return fail(1, 'missing --action or --run', DOGFOOD_RUN_USAGE);
    if (!/^[A-Za-z0-9._-]+$/.test(runId)) return fail(1, 'invalid run id');
    const api = { cwd: deps.cwd, ...(deps.executor !== undefined ? { executor: deps.executor } : {}) };
    const now = str(flags.now) || undefined;

    if (action === 'preflight') {
        const testee = str(flags.testee);
        const maxRetry = str(flags['max-retry']);
        const executorName = str(flags.executor);
        let route = 'plan';
        if (executorName !== 'host') route = 'blocked';
        if (maxRetry.length > 0 && !/^\d+$/.test(maxRetry)) route = 'blocked';
        if (testee.trim().length === 0) route = 'blocked';
        let admission: GateResult | null = null;
        if (route === 'plan') {
            admission = evaluateDogfoodGate(testee, { maxRetryPresent: maxRetry.length > 0 });
            await writeRunFile(
                deps.cwd,
                `${runId}-dogfood-preflight-admission.json`,
                `${JSON.stringify(admission, null, 2)}\n`,
            );
            if (admission.refuse || admission.exitCode !== 0) route = 'aborted';
        }
        await writeRunFile(deps.cwd, `${runId}-dogfood-preflight-route.txt`, `${route}\n`);
        return routeOut(deps.cwd, runId, 'preflight', route, { admission });
    }

    if (action === 'plan') {
        const testee = str(flags.testee);
        const maxRetry = str(flags['max-retry']);
        const admissionRaw = await readRunFile(deps.cwd, `${runId}-dogfood-preflight-admission.json`);
        let admission: GateResult | null = null;
        try {
            admission = admissionRaw === null ? null : (JSON.parse(admissionRaw) as GateResult);
        } catch {
            admission = null;
        }
        if (admission === null) {
            await writeRunFile(deps.cwd, `${runId}-dogfood-plan-route.txt`, 'blocked\n');
            return routeOut(deps.cwd, runId, 'plan', 'blocked', { reason: 'preflight admission missing' });
        }
        const date = str(flags.date);
        const out = await createOrLoadDogfoodPlan(deps.cwd, {
            runId,
            testee,
            admission,
            maxRetry: maxRetry.length > 0 ? maxRetry : null,
            testeeAgent: str(flags.agent) || null,
            chainFollow: boolFlag(flags['chain-follow']),
            full: boolFlag(flags.full),
            taskSink: boolFlag(flags.task),
            ...(date.length > 0 ? { date } : {}),
            ...(now !== undefined ? { now } : {}),
        });
        const route = out.route === 'execute' ? 'select' : 'blocked';
        await writeRunFile(deps.cwd, `${runId}-dogfood-plan-route.txt`, `${route}\n`);
        return routeOut(deps.cwd, runId, 'plan', route, {
            reason: out.reason,
            planDigest: out.plan?.planDigest ?? null,
        });
    }

    if (action === 'select') {
        const out = await startExecuteAttempt(api, runId, now);
        let route = 'blocked';
        if (out.ok) route = out.done ? 'next' : 'execute';
        await writeRunFile(deps.cwd, `${runId}-dogfood-select-route.txt`, `${route}\n`);
        await writeRunFile(deps.cwd, `${runId}-dogfood-select-stepId.txt`, `${out.marker?.stepId ?? ''}\n`);
        await writeRunFile(deps.cwd, `${runId}-dogfood-select-attemptId.txt`, `${out.marker?.attemptId ?? ''}\n`);
        await writeRunFile(deps.cwd, `${runId}-dogfood-select-attempt.txt`, `${out.marker?.attempt ?? ''}\n`);
        return routeOut(deps.cwd, runId, 'select', route, { reason: out.reason });
    }

    if (action === 'settle') {
        const outcome = str(flags.outcome);
        if (!['done', 'failed', 'unknown', 'skipped'].includes(outcome)) {
            return fail(0, `invalid --outcome '${outcome}'`);
        }
        const out = await recordAttempt(api, {
            runId,
            outcome: outcome as 'done' | 'failed' | 'unknown' | 'skipped',
            reason: str(flags.reason) || null,
            logPath: str(flags.log) || null,
            ...(now !== undefined ? { now } : {}),
        });
        return {
            exitCode: out.ok ? 0 : 1,
            stdout: `${JSON.stringify({ ok: out.ok, reason: out.reason, attemptId: out.attempt?.attemptId ?? null, outcome: out.attempt?.outcome ?? null, delta: out.attempt?.delta.map((d) => d.path) ?? [], noProgress: out.attempt?.noProgress ?? null }, null, 2)}\n`,
            stderr: '',
        };
    }

    if (action === 'decide') {
        const out = await decideAttemptRoute(api, runId, now);
        await writeRunFile(deps.cwd, `${runId}-dogfood-diagnose-route.txt`, `${out.route}\n`);
        return routeOut(deps.cwd, runId, 'diagnose', out.route, { stepOutcome: out.stepOutcome, reason: out.reason });
    }

    if (action === 'repair-start') {
        const out = await startRepairAttempt(api, runId, now);
        await writeRunFile(deps.cwd, `${runId}-dogfood-repair-attemptId.txt`, `${out.marker?.attemptId ?? ''}\n`);
        return routeOut(deps.cwd, runId, 'repair-start', out.ok ? 'started' : 'failed', { reason: out.reason });
    }

    if (action === 'repair-result') {
        const out = await decideRepairRoute(api, runId, now);
        await writeRunFile(deps.cwd, `${runId}-dogfood-repair-route.txt`, `${out.route}\n`);
        return routeOut(deps.cwd, runId, 'repair-result', out.route, {
            stepOutcome: out.stepOutcome,
            reason: out.reason,
        });
    }

    if (action === 'monitor') {
        const out = await monitorRun(api, runId, now);
        await writeRunFile(deps.cwd, `${runId}-dogfood-monitor-route.txt`, 'next\n');
        return routeOut(deps.cwd, runId, 'monitor', 'next', { driftAdded: out.driftAdded, reason: out.reason });
    }

    if (action === 'next') {
        const out = await nextStepRoute(api, runId, now);
        await writeRunFile(deps.cwd, `${runId}-dogfood-next-route.txt`, `${out.route}\n`);
        return routeOut(deps.cwd, runId, 'next', out.route, { reason: out.reason });
    }

    if (action === 'finalize') {
        const out = await finalizeDogfoodReport(deps.cwd, runId, now);
        const route = out.ok ? 'publish' : 'aborted';
        await writeRunFile(deps.cwd, `${runId}-dogfood-finalize-route.txt`, `${route}\n`);
        return routeOut(deps.cwd, runId, 'finalize', route, {
            errors: out.errors,
            candidateDigest: out.candidateDigest,
        });
    }

    if (action === 'publish') {
        const out = await publishDogfoodReport(
            { cwd: deps.cwd, executor: deps.executor ?? new NodeProcessExecutor() },
            {
                runId,
                proofWindow: str(flags['proof-window']) || 'closed',
                taskSink: boolFlag(flags['task-sink']),
                spurBin: str(flags['spur-bin']) || 'spur',
                ...(now !== undefined ? { now } : {}),
            },
        );
        const route = out.ok ? 'done' : 'aborted';
        await writeRunFile(deps.cwd, `${runId}-dogfood-publish-route.txt`, `${route}\n`);
        return routeOut(deps.cwd, runId, 'publish', route, out);
    }

    return fail(1, `unknown action '${action}'`, DOGFOOD_RUN_USAGE);
}

async function readRunFile(cwd: string, name: string): Promise<string | null> {
    try {
        return nodeFs.readFile(join(cwd, '.spur', 'run', name)) as string;
    } catch {
        return null;
    }
}
