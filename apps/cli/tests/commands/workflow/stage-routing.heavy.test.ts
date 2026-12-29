/**
 * B22 task 1741 R4 — integrated routing-policy proof through the real CLI entry.
 *
 * Each case builds an isolated project (own HOME, `.spur/config.yaml`, SQLite DB, git repo) with
 * stub `claude` / `codex` / `pi` binaries on PATH, runs
 * `bun <repo>/apps/cli/src/index.ts workflow run task-pipeline.yaml --vars … --json`, and records
 * the routed evidence (`executor`, `tierUsed`, `routedFloor`, `routeReason`, `vendor`, `account`)
 * from `spur workflow trace --json` plus quota climb rows and quota-wait pauses.
 *
 * The matrix is written to the source checkout's `.spur/run/b22-routing-proof.json` for task 1742.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';

const repoRoot = join(import.meta.dir, '..', '..', '..', '..', '..');
const cliEntry = join(repoRoot, 'apps', 'cli', 'src', 'index.ts');
const proofPath = join(repoRoot, '.spur', 'run', 'b22-routing-proof.json');

const CAPS =
    'executionCapabilities: { version: 1, axes: { fsWrite: { state: available, provenance: operator-configured }, processSpawn: { state: available, provenance: operator-configured } } }';

interface CaseConfig {
    id: string;
    routing: string | null;
    priority: string;
    complexity: string;
    executor?: 'host' | 'auto';
    failAgent?: string;
    pendingResetMs?: number;
    quotaMaxClimbs?: number;
    /** Replaces the default three executors. */
    executors?: Array<{ name: string; agent: string; model: string; tier: string; account?: string }>;
    approve?: string;
    gateFails?: boolean;
}

interface Dispatch {
    node: string;
    executor?: string;
    routeStage?: string;
    routedFloor?: string;
    tierUsed?: string;
    routeReason?: string;
    vendor?: string;
    account?: string;
    failover?: string;
    vendorFallbackReason?: string;
}

interface CaseResult {
    id: string;
    routing: string | null;
    taskPriority: string;
    taskComplexity: string;
    status: string;
    finalState: string | null;
    dispatches: Dispatch[];
    climbs: Array<Record<string, unknown>>;
    quotaWait: Record<string, unknown> | null;
}

const STUB = `#!/usr/bin/env bun
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
const argv = process.argv.slice(2);
const opt = (key) => { const hit = argv.find((a) => a.startsWith('--stub-' + key + '=')); return hit === undefined ? undefined : hit.slice(('--stub-' + key + '=').length); };
const passthrough = argv.filter((a) => !a.startsWith('--stub-'));
const name = opt('agent') ?? 'stub';
const log = opt('log');
if (log !== undefined) appendFileSync(log, JSON.stringify({ name, argv: passthrough }) + '\\n');
if (passthrough.includes('--version')) { console.log('1.0.0'); process.exit(0); }
const fail = opt('fail');
if (fail !== undefined && fail !== '' && (fail === name || passthrough.includes(fail))) {
    process.stderr.write('rate limit exceeded: quota exhausted for this account\\n');
    process.exit(1);
}
const prompt = passthrough.join(' ');
if (prompt.includes('--mode implement')) {
    mkdirSync('src', { recursive: true });
    appendFileSync('src/value.txt', 'implemented ' + name + ' ' + Date.now() + '\\n');
    const wbs = opt('wbs') ?? '0001';
    const file = '.spur/run/stub-solution-' + wbs + '.md';
    mkdirSync('.spur/run', { recursive: true });
    writeFileSync(file, 'Fixture change map: \\\`src/value.txt:1\\\` — the stub wrote the value.\\n');
    Bun.spawnSync(['bun', opt('cli') ?? '', 'task', 'update', wbs, '--section', 'Solution', '--from-file', file], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
}
console.log('ok');
`;

function writeStubBins(binDir: string, logPath: string, failAgent?: string): void {
    mkdirSync(binDir, { recursive: true });
    const script = join(binDir, 'agent-stub.ts');
    writeFileSync(script, STUB, { mode: 0o755 });
    for (const name of ['claude', 'codex', 'pi']) {
        writeFileSync(
            join(binDir, name),
            `#!/bin/sh\nexec bun ${script} --stub-agent=${name} --stub-log=${logPath} --stub-cli=${cliEntry} --stub-wbs=0001 --stub-fail=${failAgent ?? ''} "$@"\n`,
            { mode: 0o755 },
        );
    }
    writeFileSync(logPath, '');
}

function fixtureTask(config: CaseConfig): string {
    return `---
schema_version: 1
name: Fixture task
status: todo
template: standard
created_at: "2026-12-29T00:00:00.000Z"
updated_at: "2026-12-29T00:00:00.000Z"
priority: ${config.priority}
complexity: ${config.complexity}
---

## 0001. Fixture task

### Background

Fixture background for the routing proof.

### Requirements

- R1. Store the fixture value.

### Acceptance Criteria

- AC1 — the fixture value is stored (req: R1)

### Design

Fixture design: one module writes one value.

### Plan

1. Write the value.
`;
}

function fixtureConfig(config: CaseConfig): string {
    const lines: string[] = ['planning:', '  tasks:', '    active: docs/tasks', 'agent:'];
    if (config.routing !== null) {
        lines.push(config.routing);
    }
    lines.push('  executors:');
    if (config.executors !== undefined) {
        for (const { name, account, ...rest } of config.executors) {
            lines.push(`    - name: ${name}`, ...Object.entries(rest).map(([key, value]) => `      ${key}: ${value}`));
            if (account !== undefined) lines.push(`      account: ${account}`);
            lines.push(`      ${CAPS}`);
        }
        return `${lines.join('\n')}\n`;
    }
    lines.push(
        `    - name: claude-s`,
        '      agent: claude',
        '      model: claude-test',
        '      tier: standard',
        `      ${CAPS}`,
    );
    lines.push(
        `    - name: codex-n`,
        '      agent: codex',
        '      model: gpt-test',
        '      tier: capable-1',
        `      ${CAPS}`,
    );
    lines.push(
        `    - name: pi-c`,
        '      agent: pi',
        '      model: gemini-test',
        '      tier: capable-2',
        `      ${CAPS}`,
    );
    return `${lines.join('\n')}\n`;
}

const DEFAULT_ROUTING = 'policy';

function routingBlock(config: CaseConfig): string | null {
    if (config.routing === null) return null;
    const lines = [
        '  routing:',
        '    enabled: true',
        `    design: { feature: capable-3, task: capable-2, approve: [${config.approve ?? 'P0, P1'}] }`,
        '    implement: { simple: standard, normal: capable-1, complex: capable-2 }',
        '    verify: { default: capable-2, P0: capable-3, P1: capable-3, prefer_other_vendor: true }',
        '    repair: { same_tier: 1, then: capable-2 }',
    ];
    const climbs = config.quotaMaxClimbs ?? 3;
    lines.push(`    quota: { climb: [P0, P1], max_wait_minutes: 60, max_climbs: ${climbs} }`);
    return lines.join('\n');
}

function lastJsonObject(text: string): Record<string, unknown> {
    const start = text.lastIndexOf('\n{');
    const candidate = start >= 0 ? text.slice(start + 1) : text.slice(text.indexOf('{'));
    return JSON.parse(candidate) as Record<string, unknown>;
}

function runCli(
    args: string[],
    cwd: string,
    env: Record<string, string>,
): { stdout: string; stderr: string; exitCode: number } {
    const childEnv: Record<string, string | undefined> = {
        ...(getEnvVars() as Record<string, string | undefined>),
        ...env,
    };
    // The test preload sets SPUR_SKIP_PROJECT_CONFIG for in-process loads; a subprocess run
    // against a fixture project must read that project's `.spur/config.yaml`.
    delete childEnv.SPUR_SKIP_PROJECT_CONFIG;
    const proc = Bun.spawnSync(['bun', cliEntry, ...args], {
        cwd,
        env: childEnv,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return {
        stdout: proc.stdout.toString(),
        stderr: proc.stderr.toString(),
        exitCode: proc.exitCode ?? 1,
    };
}

function runCase(config: CaseConfig): CaseResult {
    const root = mkdtempSync(join(tmpdir(), `b22-proof-${config.id}-`));
    const home = join(root, 'home');
    const proj = join(root, 'proj');
    const binDir = join(root, 'bin');
    const logPath = join(root, 'invocations.log');
    mkdirSync(join(proj, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(proj, '.spur'), { recursive: true });
    mkdirSync(home, { recursive: true });
    writeStubBins(binDir, logPath, config.failAgent);
    // The light gate runs these two scripts; without them every case dies at the gate and never
    // reaches verification.
    const check = config.gateFails === true ? 'false' : 'true';
    writeFileSync(
        join(proj, 'package.json'),
        `${JSON.stringify({ name: 'fixture', type: 'module', scripts: { 'test-pre-check': check, 'test-post-check': check } })}\n`,
    );
    writeFileSync(join(proj, '.gitignore'), '.spur/spur.db*\n.spur/run/\n.spur/memory/\n.spur/workflow/\nsrc/\n');
    const routingText = routingBlock(config);
    writeFileSync(
        join(proj, '.spur', 'config.yaml'),
        fixtureConfig({ ...config, routing: routingText === null ? null : routingText }),
    );
    writeFileSync(join(proj, 'docs', 'tasks', '0001_fixture-task.md'), fixtureTask(config));
    const env: Record<string, string> = {
        HOME: home,
        PATH: `${binDir}:${(getEnvVars() as Record<string, string | undefined>).PATH ?? ''}`,
    };
    const gitEnv: Record<string, string | undefined> = {
        ...(getEnvVars() as Record<string, string | undefined>),
        ...env,
    };
    delete gitEnv.SPUR_SKIP_PROJECT_CONFIG;
    const git = (args: string[]) =>
        Bun.spawnSync(['git', ...args], { cwd: proj, stdout: 'pipe', stderr: 'pipe', env: gitEnv });
    git(['init', '-q']);
    git(['config', 'user.email', 'proof@example.invalid']);
    git(['config', 'user.name', 'proof']);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'chore: fixture']);
    // Optional near-reset pending row for the quota-wait case.
    if (config.pendingResetMs !== undefined) {
        const until = new Date(Date.now() + config.pendingResetMs).toISOString();
        const seed = runCli(['self', 'migrate'], proj, env);
        void seed;
        const dbProbe = Bun.spawnSync(
            [
                'bun',
                '-e',
                `const {Database}=require('bun:sqlite');const db=new Database(${JSON.stringify(
                    join(proj, '.spur', 'spur.db'),
                )});db.run("INSERT INTO agent_executor_updates (project_id, executor_name, observation_id, observed_at, agent, model, disabled, owner, layer, skipped_reason, resets_at, applied_observation_id, applied_at, attempts, retry_after, last_error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",['.', 'codex-n', 'obs-wait', '2026-12-29T00:00:00.000Z', 'codex', 'gpt-test', 1, 'quota', 'project', null, ${JSON.stringify(
                    until,
                )}, null, null, 0, null, null]);`,
            ],
            { cwd: proj, stdout: 'pipe', stderr: 'pipe', env },
        );
        if (dbProbe.exitCode !== 0) {
            throw new Error(`seed failed: ${dbProbe.stderr.toString()}`);
        }
    }
    const vars: Record<string, string> = {
        wbs: '0001',
        profile: 'auto',
        qualityGateCmd: 'true',
    };
    if (config.executor === 'host') {
        vars.executor = 'host';
    } else {
        vars.agent = 'auto';
        vars.implementAgent = 'auto';
    }
    const run = runCli(['workflow', 'run', 'task-pipeline.yaml', '--vars', JSON.stringify(vars), '--json'], proj, env);
    let runRow: Record<string, unknown>;
    try {
        runRow = lastJsonObject(run.stdout);
    } catch {
        throw new Error(`run failed to emit JSON: ${run.stdout.slice(-500)}\n${run.stderr.slice(-500)}`);
    }
    const runId = String(runRow.runId ?? '');
    const trace = runCli(['workflow', 'trace', runId, '--json'], proj, env);
    const traceJson = lastJsonObject(trace.stdout) as {
        events?: Array<Record<string, unknown>>;
        climbs?: Array<Record<string, unknown>>;
    };
    const dispatches: Dispatch[] = [];
    for (const event of traceJson.events ?? []) {
        if (event.kind !== 'action' || event.actionKind !== 'agent.run') continue;
        const result = (event.result ?? {}) as Record<string, unknown>;
        dispatches.push({
            node: String(event.node ?? ''),
            ...(typeof result.executor === 'string' ? { executor: result.executor } : {}),
            ...(typeof result.routeStage === 'string' ? { routeStage: result.routeStage } : {}),
            ...(typeof result.routedFloor === 'string' ? { routedFloor: result.routedFloor } : {}),
            ...(typeof result.tierUsed === 'string' ? { tierUsed: result.tierUsed } : {}),
            ...(typeof result.routeReason === 'string' ? { routeReason: result.routeReason } : {}),
            ...(typeof result.vendor === 'string' ? { vendor: result.vendor } : {}),
            ...(typeof result.account === 'string' ? { account: result.account } : {}),
            ...(typeof result.failover === 'string' ? { failover: result.failover } : {}),
            ...(typeof result.vendorFallbackReason === 'string'
                ? { vendorFallbackReason: result.vendorFallbackReason }
                : {}),
        });
    }
    const waitPath = join(proj, '.spur', 'run', `${runId}-quota-wait.json`);
    let quotaWait: Record<string, unknown> | null = null;
    try {
        quotaWait = JSON.parse(readFileSync(waitPath, 'utf8')) as Record<string, unknown>;
    } catch {
        quotaWait = null;
    }
    const result: CaseResult = {
        id: config.id,
        routing: config.routing,
        taskPriority: config.priority,
        taskComplexity: config.complexity,
        status: String(runRow.status ?? ''),
        finalState: typeof runRow.finalState === 'string' ? runRow.finalState : null,
        dispatches,
        climbs: traceJson.climbs ?? [],
        quotaWait,
    };
    rmSync(root, { recursive: true, force: true });
    return result;
}

function implementDispatch(result: CaseResult): Dispatch {
    const dispatch = result.dispatches.find((d) => d.node === 'implement');
    if (dispatch === undefined) throw new Error(`case ${result.id}: no implement dispatch`);
    return dispatch;
}

const cases: CaseResult[] = [];

const HEAVY_TIMEOUT_MS = 180_000;

test(
    'no policy keeps legacy routing',
    () => {
        const result = runCase({
            id: 'no-policy',
            routing: null,
            priority: 'P2',
            complexity: 'complex',
        });
        cases.push(result);
        const dispatch = implementDispatch(result);
        expect(dispatch.executor).toBe('claude-s');
        expect(dispatch.routeReason).toBe('legacy');
        expect(dispatch.routedFloor).toBeUndefined();
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'routing floors: simple, normal and complex elect different tiers',
    () => {
        for (const [complexity, executor, floor] of [
            ['simple', 'claude-s', 'standard'],
            ['normal', 'codex-n', 'capable-1'],
            ['complex', 'pi-c', 'capable-2'],
        ] as const) {
            const result = runCase({
                id: `routing-${complexity}`,
                routing: DEFAULT_ROUTING,
                priority: 'P2',
                complexity,
            });
            cases.push(result);
            const dispatch = implementDispatch(result);
            expect(dispatch.executor, complexity).toBe(executor);
            expect(dispatch.routedFloor, complexity).toBe(floor);
            expect(dispatch.routeReason, complexity).toBe('routing-policy');
        }
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'P1 needs approval and pauses on the host executor before any coding',
    () => {
        const result = runCase({
            id: 'p1-approval-pause',
            routing: DEFAULT_ROUTING,
            priority: 'P1',
            complexity: 'normal',
            executor: 'host',
        });
        cases.push(result);
        expect(result.status).toBe('paused');
        expect(result.finalState).toBe('design-approval');
        expect(result.dispatches).toHaveLength(0);
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'P2 design proceeds automatically to the routed coder',
    () => {
        const result = runCase({
            id: 'p2-continues',
            routing: DEFAULT_ROUTING,
            priority: 'P2',
            complexity: 'normal',
        });
        cases.push(result);
        const dispatch = implementDispatch(result);
        expect(dispatch.executor).toBe('codex-n');
        expect(dispatch.routeReason).toBe('routing-policy');
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'a quota exhaustion climbs to the next tier and records a durable climb',
    () => {
        const result = runCase({
            id: 'quota-climb',
            routing: DEFAULT_ROUTING,
            priority: 'P2',
            complexity: 'normal',
            failAgent: 'codex',
        });
        cases.push(result);
        const dispatch = implementDispatch(result);
        expect(dispatch.executor).toBe('pi-c');
        expect(dispatch.failover).toBe('codex-n→pi-c');
        expect(result.climbs.length).toBeGreaterThan(0);
        expect(result.climbs[0]).toMatchObject({
            stage: 'implement',
            fromExecutor: 'codex-n',
            fromTier: 'capable-1',
            toExecutor: 'pi-c',
            toTier: 'capable-2',
            wbs: '0001',
        });
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'a lower-priority quota exhaustion waits for a near reset and pauses',
    () => {
        const result = runCase({
            id: 'quota-wait',
            routing: DEFAULT_ROUTING,
            priority: 'P3',
            complexity: 'normal',
            failAgent: 'codex',
            pendingResetMs: 10 * 60_000,
        });
        cases.push(result);
        expect(result.status).toBe('paused');
        expect(result.finalState).toBe('implement');
        expect(result.quotaWait).not.toBeNull();
        expect(typeof result.quotaWait?.until).toBe('string');
        expect(result.climbs).toHaveLength(0);
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'an exhausted climb cap refuses the climb and fails the stage',
    () => {
        const result = runCase({
            id: 'cap-used',
            routing: DEFAULT_ROUTING,
            priority: 'P2',
            complexity: 'normal',
            failAgent: 'codex',
            quotaMaxClimbs: 0,
        });
        cases.push(result);
        expect(result.status).toBe('failed');
        expect(result.climbs).toHaveLength(0);
    },
    HEAVY_TIMEOUT_MS,
);

const CODEX_N = { name: 'codex-n', agent: 'codex', model: 'gpt-test', tier: 'capable-1' };
const PI_C = { name: 'pi-c', agent: 'pi', model: 'gemini-test', tier: 'capable-2' };
const NORMAL_P2 = { routing: DEFAULT_ROUTING, priority: 'P2', complexity: 'normal' };

test(
    'quota on one account fails over to another account behind the same CLI',
    () => {
        const result = runCase({
            ...NORMAL_P2,
            id: 'same-cli-other-account',
            failAgent: 'gpt-first',
            executors: [
                { ...CODEX_N, name: 'codex-a', model: 'gpt-first', account: 'first' },
                { ...CODEX_N, name: 'codex-b', account: 'second' },
                PI_C,
            ],
        });
        cases.push(result);
        const dispatch = implementDispatch(result);
        expect(dispatch.failover).toBe('codex-a→codex-b');
        expect(dispatch.account).toBe('second');
        expect(result.climbs).toHaveLength(0);
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'quota on one account skips every CLI that spends it',
    () => {
        const result = runCase({
            ...NORMAL_P2,
            id: 'one-account-two-clis',
            failAgent: 'codex',
            executors: [
                { ...CODEX_N, account: 'shared' },
                { name: 'pi-n', agent: 'pi', model: 'gpt-test', tier: 'capable-1', account: 'shared' },
                PI_C,
            ],
        });
        cases.push(result);
        expect(implementDispatch(result).failover).toBe('codex-n→pi-c');
        expect(result.climbs[0]).toMatchObject({ toExecutor: 'pi-c', toTier: 'capable-2' });
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'P1 climbs at once even when the reset is near',
    () => {
        const result = runCase({
            ...NORMAL_P2,
            id: 'p1-climb',
            priority: 'P1',
            approve: 'P0',
            failAgent: 'codex',
            pendingResetMs: 10 * 60_000,
        });
        cases.push(result);
        expect(implementDispatch(result).executor).toBe('pi-c');
        expect(result.climbs[0]).toMatchObject({ stage: 'implement', toTier: 'capable-2' });
        expect(result.quotaWait).toBeNull();
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'the second repair climbs a tier',
    () => {
        const result = runCase({ ...NORMAL_P2, id: 'second-repair', gateFails: true });
        cases.push(result);
        const repairs = result.dispatches.filter((d) => d.routeStage === 'repair');
        expect(repairs.map((d) => [d.executor, d.routedFloor])).toEqual([
            ['codex-n', 'capable-1'],
            ['pi-c', 'capable-2'],
        ]);
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'verification prefers another vendor and records why when it cannot',
    () => {
        const CODEX_C = { ...CODEX_N, name: 'codex-c', tier: 'capable-2' };
        const verifyOf = (result: CaseResult) => result.dispatches.find((d) => d.routeStage === 'verify');
        const other = runCase({ ...NORMAL_P2, id: 'verify-other-vendor', executors: [CODEX_N, CODEX_C, PI_C] });
        cases.push(other);
        expect(verifyOf(other)?.executor).toBe('pi-c');
        expect(verifyOf(other)?.vendorFallbackReason).toBeUndefined();

        const same = runCase({ ...NORMAL_P2, id: 'verify-same-vendor', executors: [CODEX_N, CODEX_C] });
        cases.push(same);
        expect(verifyOf(same)?.executor).toBe('codex-c');
        expect(verifyOf(same)?.vendorFallbackReason).toBeTruthy();
    },
    HEAVY_TIMEOUT_MS,
);

test(
    'writes the repeatable evidence file',
    () => {
        mkdirSync(join(repoRoot, '.spur', 'run'), { recursive: true });
        const proof = {
            schemaVersion: 1,
            task: '1741',
            feature: 'B22',
            generatedAt: new Date().toISOString(),
            cli: cliEntry,
            cases,
        };
        writeFileSync(proofPath, `${JSON.stringify(proof, null, 4)}\n`);
        expect(readFileSync(proofPath, 'utf8')).toContain('quota-climb');
    },
    HEAVY_TIMEOUT_MS,
);
