/**
 * G85 task 1687 — one isolated project that every operation surface really runs in.
 *
 * Nothing here calls a shared handler directly: the CLI is a child process, REST, MCP and A2A are
 * requests to the booted server app, and A2A/GTD turns are drained by real `spur agent loop`
 * processes. The only stand-in is the agent executable (`claude` on PATH). It does what the real
 * agent does with `/sp:dev-run <wbs>`: start the task pipeline in the environment it was given.
 */

import { Database } from 'bun:sqlite';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadSectionMatrix, registerSystemEventTap } from '@gobing-ai/spur-app';
import { getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import { createMigratedDb, type DbAdapter, ProjectStrategyDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../src/bootstrap';
import { createServerContext, type ServerContext } from '../../src/context';
import { isRelayedPayload } from '../../src/modules/events';
import { MIN_MCP_PROTOCOL_VERSION } from '../../src/modules/mcp/protocol';
import { runTaskActionJob } from '../../src/serve';
import { serverBootstrapConfig } from '../../src/server-config';
import { mockRuntime } from '../middleware/helpers';

export const WBS = '0400';
const TOKEN = 'operation-surfaces-token-1234';
const TOKEN_VAR = 'SPUR_OPERATION_SURFACES_TOKEN';
const REPO_ROOT = resolve(import.meta.dir, '../../../..');
const CLI = join(REPO_ROOT, 'apps/cli/src/index.ts');
const TASK_FILE = `docs/tasks/${WBS}_operation-surface-probe.md`;
const OUTPUT_FILE = 'src/output.txt';
export const FEATURE_ID = 'A1';
const FEATURE_FILE = `docs/features/${FEATURE_ID}_operation-surfaces.md`;

/** Every static check passes, so a refusal comes from the edge or the missing receipt. */
const featureBody = (status: string) => `---
schema_version: 1
id: ${FEATURE_ID}
name: operation surfaces
status: ${status}
priority: P1
created_at: "2026-12-22T00:00:00.000Z"
updated_at: "2026-12-22T00:00:00.000Z"
---

# ${FEATURE_ID}: operation surfaces

## Goal

Run one operation from every surface.

## Scope

In: every surface
Out: everything else

## Acceptance Criteria

- [ ] every surface agrees

## Tasks
`;

const CONFIG = `tasks:
  active: docs/tasks
  folders:
    docs/tasks:
      baseCounter: 0
features:
  dir: docs/features
agent:
  default: coder
  executors:
    - name: writer
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
    - name: checker
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
  fleet:
    enabled: true
    strategy: gtd
    orchestrator: planner
    maxWriters: 1
    laneRoot: ..
    members:
      - { id: planner, role: planner, purpose: orchestrator, executor: writer }
      - { id: coder, role: coder, executor: writer }
      - { id: reviewer, role: reviewer, executor: checker }
`;

const MATRIX = `variants:
  standard:
    todo:
      required: [Background, Plan]
      optional: []
    wip:
      required: [Background, Plan]
      optional: []
      gate: true
    testing:
      required: [Background, Plan]
      optional: []
    done:
      required: []
      optional: [Solution, Testing, Review]
`;

/** A task pipeline that changes one source file, so the effect is observed rather than declared. */
const PIPELINE = `name: task-pipeline
kind: state-machine
initialState: start
vars:
  wbs: ""
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'mkdir -p src && echo "$wbs" > ${OUTPUT_FILE}'
  - id: done
transitions:
  - from: start
    to: done
    guard: { kind: always }
terminalStates: [done]
`;

export interface TaskSeed {
    status?: string;
    /** Tag the task for GTD dispatch. */
    fleet?: boolean;
    /** Status of the parent feature, default `active`. */
    feature?: string;
    /** `false` leaves out the plan, so the task fails the `wip` check. */
    ready?: boolean;
}

export interface SurfaceHarness {
    root: string;
    db: DbAdapter;
    ctx: ServerContext;
    /** Reset the task and feature files and remove the pipeline's output before one surface runs. */
    seed(task?: TaskSeed): void;
    /** Take the current task and feature files as the baseline for the next observed effect. */
    settle(): void;
    /** What changed on disk, in the project or a lane, since the last seed: `code`, `corpus` or `none`. */
    observedEffect(): string;
    /** Every recorded pipeline run that carries an operation, in the project's database and each lane's. */
    operationRuns(): Array<{ status: string; workflow: string; operation: Record<string, unknown> }>;
    /** Stored `data` of every ledger event with this name, oldest first. */
    events(name: string): Promise<Array<Record<string, unknown>>>;
    taskStatus(): string;
    cli(args: string[], env?: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }>;
    api(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
    mcp(name: string, args: Record<string, unknown>): Promise<{ error?: string; result?: unknown }>;
    a2aSend(op: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>;
    /** Run the queued Board job the way the server's queue consumer does. */
    runQueuedJob(): Promise<void>;
    /** Run a real agent loop until `until` holds. */
    loop(member: string, until: () => Promise<boolean>): Promise<void>;
    /** Prompts the stub agent received since the last seed. */
    prompts(): string[];
    close(): Promise<void>;
}

export async function createSurfaceHarness(): Promise<SurfaceHarness> {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'spur-operation-surfaces-')));
    const root = join(parent, 'proj');
    const write = (path: string, body: string) => {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), body);
    };
    mkdirSync(join(root, 'docs', 'features'), { recursive: true });
    write('.spur/config.yaml', CONFIG);
    write('.spur/tasks/section-matrix.yaml', MATRIX);
    write('.spur/workflows/task-pipeline.yaml', PIPELINE);

    write(FEATURE_FILE, featureBody('active'));
    write('.gitignore', '.spur/run/\n.spur/*.db*\n');
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', '-c', 'user.name=spur', '-c', 'user.email=spur@example.test', ...args], {
            cwd: root,
        });
        if (result.exitCode !== 0) throw new Error(`git ${args[0]}: ${result.stderr.toString()}`);
    };
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-qm', 'base', '--no-verify');
    // A named member takes A2A write requests only in its own registered lane.
    git('worktree', 'add', '-q', '-b', 'lane/coder', join(parent, 'proj-coder-1'));

    const promptLog = join(parent, 'prompts.log');
    const bin = join(parent, 'bin');
    mkdirSync(bin);
    writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh
case "$*" in *--version*) echo "2.0.0 (Claude Code)"; exit 0;; esac
prompt=$(printf '%s\\n' "$@" | grep -o '/sp:dev-run.*' | head -1)
[ -z "$prompt" ] && exit 0
printf '%s\\n' "$prompt" >> "${promptLog}"
wbs=$(printf '%s' "$prompt" | grep -oE '[0-9]{4}' | head -1)
printf 'cwd=%s db=%s op=%s\\n' "$PWD" "$DATABASE_URL" "$SPUR_OPERATION" >> "${promptLog}.env"
exec "${process.execPath}" "${CLI}" workflow run task-pipeline --vars "{\\"wbs\\":\\"$wbs\\"}" --json
`,
    );
    writeFileSync(join(bin, 'spur'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
    for (const name of ['claude', 'spur']) chmodSync(join(bin, name), 0o755);

    const ambient = getEnvVars();
    const childEnv: Record<string, string> = Object.fromEntries(
        Object.entries(ambient).filter(
            (entry): entry is [string, string] =>
                entry[1] !== undefined && !entry[0].startsWith('SPUR_') && entry[0] !== 'DATABASE_URL',
        ),
    );
    Object.assign(childEnv, { HOME: parent, PATH: `${bin}:${ambient.PATH ?? ''}`, SPUR_TELEMETRY_DISABLED: 'true' });

    // The server's own agent subprocess resolves through this process's PATH.
    const previousPath = ambient.PATH;
    setEnvVar('PATH', childEnv.PATH);
    const previousTokenEnv = getEnvVar('SPUR_AUTH_TOKEN_ENV');
    setEnvVar(TOKEN_VAR, TOKEN);
    setEnvVar('SPUR_AUTH_TOKEN_ENV', TOKEN_VAR);

    const dbUrl = join(root, '.spur', 'spur.db');
    const db = await createMigratedDb({ url: dbUrl });
    await new ProjectStrategyDao(db).set(root, 'gtd');
    const env = {
        ...childEnv,
        NODE_ENV: 'test',
        SPUR_MCP_ENABLED: 'true',
        SPUR_A2A_ENABLED: 'true',
        SPUR_AUTH_TOKEN_ENV: TOKEN_VAR,
        [TOKEN_VAR]: TOKEN,
    };
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const tap = registerSystemEventTap(
        bus,
        new SystemEventDao(db),
        { warn: () => {}, debug: () => {} },
        { diagnosticEnabled: false, skip: isRelayedPayload },
    );
    const ctx = createServerContext(mockRuntime(), {
        cwd: root,
        fs: createNodeFileSystem(root),
        dbUrl,
        env,
        bootConfig: serverBootstrapConfig(env),
        eventsBus: bus,
        spurConfig: await loadSpurConfig(root),
        sectionMatrix: await loadSectionMatrix(root),
        jobQueueEnabled: true,
    });
    const app = createApp(mockRuntime(), { ctx });
    const auth = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
    const request = async (method: string, path: string, body?: unknown, headers: Record<string, string> = auth) => {
        const response = await app.request(path, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        return { status: response.status, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown> };
    };
    const corpus = () => [TASK_FILE, FEATURE_FILE].map((path) => readFileSync(join(root, path), 'utf8')).join('\0');
    let seeded = '';
    const lanes = () =>
        readdirSync(parent)
            .filter((name) => name.startsWith('proj-'))
            .map((name) => join(parent, name));

    const harness: SurfaceHarness = {
        root,
        db,
        ctx,
        seed: ({ status = 'todo', fleet = false, feature = 'active', ready = true } = {}) => {
            write(FEATURE_FILE, featureBody(feature));
            write(
                TASK_FILE,
                `---
schema_version: 1
name: operation surface probe
status: ${status}
priority: P1
tags: [${fleet ? 'fleet:auto' : ''}]
feature_id: A1
created_at: "2026-12-22T00:00:00.000Z"
updated_at: "2026-12-22T00:00:00.000Z"
---

## ${WBS}. Operation surface probe

### Background

Every surface runs this task.
${ready ? '\n### Plan\n\n1. Write the output file.\n' : ''}`,
            );
            seeded = corpus();
            for (const dir of [root, ...lanes()]) rmSync(join(dir, OUTPUT_FILE), { force: true });
            rmSync(promptLog, { force: true });
        },
        settle: () => {
            seeded = corpus();
        },
        operationRuns: () =>
            [root, ...lanes()]
                .map((dir) => join(dir, '.spur', 'spur.db'))
                .filter((path) => existsSync(path))
                .flatMap((path) => {
                    const store = new Database(path, { readonly: true });
                    try {
                        return store
                            .query<{ status: string; workflow: string; operation: string }, []>(
                                `SELECT status, workflow_name AS workflow, json_extract(metadata_json, '$.operation') AS operation
                                 FROM runs WHERE json_extract(metadata_json, '$.operation') IS NOT NULL ORDER BY rowid`,
                            )
                            .all()
                            .map((row) => ({ ...row, operation: JSON.parse(row.operation) }));
                    } finally {
                        store.close();
                    }
                }),
        events: async (name) => {
            await tap.flush();
            const rows = await db.queryAll<{ payload_json: string }>(
                'SELECT payload_json FROM system_events WHERE event_name = ? ORDER BY sequence',
                name,
            );
            return rows.map((row) => JSON.parse(row.payload_json).data as Record<string, unknown>);
        },
        observedEffect: () => {
            if ([root, ...lanes()].some((dir) => existsSync(join(dir, OUTPUT_FILE)))) return 'code';
            return corpus() === seeded ? 'none' : 'corpus';
        },
        taskStatus: () => /^status: (\S+)$/m.exec(readFileSync(join(root, TASK_FILE), 'utf8'))?.[1] ?? '',
        cli: async (args, env = {}) => {
            const proc = Bun.spawn([process.execPath, CLI, ...args], {
                cwd: root,
                env: { ...childEnv, ...env },
                stdout: 'pipe',
                stderr: 'pipe',
            });
            const [stdout, stderr, code] = await Promise.all([
                new Response(proc.stdout).text(),
                new Response(proc.stderr).text(),
                proc.exited,
            ]);
            return { code, stdout, stderr };
        },
        api: (method, path, body) => request(method, `/api${path}`, body),
        mcp: async (name, args) => {
            const { status, body } = await request(
                'POST',
                '/mcp',
                { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
                { ...auth, 'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION },
            );
            const error = body.error as { message?: string } | undefined;
            if (error !== undefined) return { error: error.message ?? `HTTP ${status}` };
            return { result: body.result };
        },
        a2aSend: (op) =>
            request('POST', '/a2a/members/proj-coder/message:send', {
                message: {
                    messageId: crypto.randomUUID(),
                    role: 'ROLE_USER',
                    parts: [{ mediaType: 'application/vnd.spur.op+json', data: op }],
                },
            }),
        runQueuedJob: async () => {
            const [job] = await db.queryAll<{ payload: string }>(
                'SELECT payload FROM queue_jobs ORDER BY rowid DESC LIMIT 1',
            );
            if (job === undefined) throw new Error('the Board action queued no job');
            await runTaskActionJob(ctx, env, JSON.parse(job.payload));
        },
        loop: async (member, until) => {
            const proc = Bun.spawn([process.execPath, CLI, 'agent', 'loop', '--spec', member, '--poll', '200'], {
                cwd: root,
                env: childEnv,
                stdout: 'pipe',
                stderr: 'pipe',
            });
            const output = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
            const deadline = Date.now() + 40_000;
            let met = false;
            while (!met && Date.now() < deadline && proc.exitCode === null) {
                await Bun.sleep(100);
                met = await until();
            }
            proc.kill('SIGTERM');
            const [stdout, stderr] = await output;
            await proc.exited;
            if (!met) throw new Error(`agent loop ${member} never got there\n${stdout}\n${stderr}`);
        },
        prompts: () =>
            existsSync(promptLog) ? readFileSync(promptLog, 'utf8').trim().split('\n').filter(Boolean) : [],
        close: async () => {
            tap.unsubscribe();
            await db.close();
            if (previousPath === undefined) removeEnvVar('PATH');
            else setEnvVar('PATH', previousPath);
            removeEnvVar(TOKEN_VAR);
            if (previousTokenEnv === undefined) removeEnvVar('SPUR_AUTH_TOKEN_ENV');
            else setEnvVar('SPUR_AUTH_TOKEN_ENV', previousTokenEnv);
            rmSync(parent, { recursive: true, force: true });
        },
    };
    return harness;
}
