/**
 * E722 acceptance proof (task 1690 R6, docs/design/operation-trace.md §7) — `test:heavy` only.
 *
 * Builds the Board, serves it from the real server app over a seeded temporary project and database,
 * and drives Chromium: Operations list → Trace → message, at desktop width and at 639 px. The component
 * suite is `operation-trace.heavy.test.ts`; this file is separate because happy-dom replaces the globals
 * the browser client needs. Writes `.spur/run/operation-trace.json` and its screenshots.
 */
import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getEnvVars } from '@gobing-ai/spur-config';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from './test-helpers/board-build';
import { signInBoard } from './test-helpers/board-signin';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

const ARTIFACT_DIR = resolve(WEB_ROOT, '../../.spur/run');
const SECRET = 'fake-operation-trace-secret-77';
const OPERATOR_TOKEN = 'operation-trace-browser-operator-token';
const OPERATOR_TOKEN_ENV = 'SPUR_OPERATION_TRACE_OPERATOR';
const id = (digit: number) => `${String(digit).repeat(8)}-0000-4000-8000-000000000000`;
const HOST_RUN = id(1);
const FLEET_RUN = id(2);
const FLEET_MEMBER = id(3);
const FAILED_RUN = id(4);
const FAILED_MEMBER = id(5);
const OLD_RUN = id(6);
const MESSAGE = id(7);
const FAILED_MESSAGE = id(8);
const UNKNOWN_MESSAGE = id(9);

const taskFile = (wbs: string, status: string) => `---
schema_version: 1
name: Fixture ${wbs}
status: ${status}
template: feature-impl
created_at: 2026-12-22T00:00:00.000Z
updated_at: 2026-12-22T00:00:00.000Z
---

## ${wbs}. Fixture ${wbs}
`;

function seed(db: Database, now: number): void {
    const iso = (offset: number) => new Date(now + offset).toISOString();
    const run = (runId: string, status: string, operation?: Record<string, unknown>) =>
        db
            .query(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', ?, ?, ?, ?, ?, ?)`,
            )
            .run(
                runId,
                status,
                iso(-60_000),
                iso(-50_000),
                JSON.stringify(operation ? { operation } : {}),
                now - 60_000,
                now - 50_000,
            );
    // The engine's stored envelope: `error` on top, the runner's facts under `data`.
    const action = (runId: string, ok: boolean, data: Record<string, unknown>, error?: string) =>
        db
            .query(
                `INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, created_at, updated_at)
                 VALUES (?, ?, 'implement', 'agent.run', ?, 9000, ?, ?, ?, ?, ?)`,
            )
            .run(
                `action-${runId}`,
                runId,
                ok ? 'done' : 'failed',
                ok ? 1 : 0,
                JSON.stringify({ ok, error, data }),
                iso(-59_000),
                now - 59_000,
                now - 50_000,
            );
    const member = (runId: string, parentRunId: string, status: string, messageIds: string[]) =>
        db
            .query(
                `INSERT INTO coordination_runs (spec_id, agent_kind, run_id, generation, status, started_at, completed_at, message_ids_json, parent_run_id)
                 VALUES ('proj-coder', 'claude', ?, 1, ?, ?, ?, ?, ?)`,
            )
            .run(runId, status, iso(-58_000), iso(-51_000), JSON.stringify(messageIds), parentRunId);

    // A dispatched stage carries its own operation, whose id is the message id.
    const message = (messageId: string, threadId: string) =>
        db
            .query(
                `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, thread_id, request_key, op, created_at, updated_at)
                 VALUES (?, 'operator', 'proj-coder', 'work item body', 'request', 'delivered', ?, ?, ?, ?, ?)`,
            )
            .run(
                messageId,
                threadId,
                `a2a:proj-coder:${messageId}`,
                JSON.stringify({ schema: 'spur.op/v1', type: 'stage', id: 'implement', action: 'run' }),
                now - 58_500,
                now - 58_500,
            );

    run(HOST_RUN, 'done', { operationId: 'op-host', op: 'task.run', target: '0401', origin: 'cli', caller: 'cli' });
    action(HOST_RUN, true, { surface: 'host', agent: 'host-agent' });

    run(FLEET_RUN, 'done', { operationId: 'op-fleet', op: 'task.run', target: '0400', origin: 'gtd', caller: 'gtd' });
    action(FLEET_RUN, true, { surface: 'fleet', memberId: 'proj-coder', messageId: MESSAGE });
    member(FLEET_MEMBER, FLEET_RUN, 'exited', [MESSAGE]);
    message(MESSAGE, 'thread-fleet');

    run(FAILED_RUN, 'failed', {
        operationId: 'op-parent',
        op: 'task.run',
        target: '0402',
        origin: 'rest',
        caller: 'board',
    });
    action(
        FAILED_RUN,
        false,
        { surface: 'fleet', memberId: 'proj-coder', messageId: FAILED_MESSAGE },
        `Fleet work-item contract failed; inspect member run ${FAILED_MEMBER}`,
    );
    run(FAILED_MEMBER, 'failed', {
        operationId: FAILED_MESSAGE,
        op: 'stage.run',
        target: 'implement',
        origin: 'workflow',
        caller: 'task-pipeline',
        parentOperationId: 'op-parent',
    });
    member(FAILED_MEMBER, FAILED_RUN, 'errored', [FAILED_MESSAGE]);
    message(FAILED_MESSAGE, 'thread-failed');
    action(FAILED_MEMBER, false, { stderrTail: `tsc failed: token ${SECRET} rejected` }, 'exit 1');

    run(OLD_RUN, 'done');
    action(OLD_RUN, true, {});
}

test.skipIf(availableBrowserBinary() === undefined)(
    'R6 — operations are found, traced to their cause and linked to their message in a real browser',
    async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-operation-trace-'));
        const dbPath = join(root, '.spur', 'spur.db');
        let build: string | undefined;
        let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
        let server: ReturnType<typeof Bun.spawn> | undefined;
        let db: Database | undefined;
        try {
            await mkdir(join(root, '.spur'), { recursive: true });
            await mkdir(join(root, 'docs', 'tasks'), { recursive: true });
            for (const [wbs, status] of [
                ['0400', 'testing'],
                ['0401', 'done'],
                ['0402', 'wip'],
            ] as const) {
                await writeFile(join(root, 'docs', 'tasks', `${wbs}_fixture.md`), taskFile(wbs, status));
            }
            build = await buildBoardToTemp();
            const serverRoot = join(WEB_ROOT, '../server');
            const url = (path: string) => JSON.stringify(pathToFileURL(join(serverRoot, path)).href);
            server = Bun.spawn(
                [
                    process.execPath,
                    '-e',
                    `const [, root, build, dbUrl] = process.argv;
                    const { createServerContext } = await import(${url('src/context.ts')});
                    const { mockRuntime } = await import(${url('tests/middleware/helpers.ts')});
                    const { createApp } = await import(${url('src/bootstrap.ts')});
                    const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
                    const fs = createNodeFileSystem(root);
                    const appRt = mockRuntime();
                    const ctx = createServerContext(appRt, { cwd: root, webDistPath: build, fs, dbUrl });
                    await ctx.getDb();
                    const app = createApp(appRt, { fs, ctx });
                    console.log(Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch }).url.href);`,
                    root,
                    build,
                    dbPath,
                ],
                {
                    cwd: serverRoot,
                    stdout: 'pipe',
                    stderr: 'inherit',
                    env: {
                        ...getEnvVars(),
                        HOME: root,
                        SPUR_FAKE_API_TOKEN: SECRET,
                        // G94: protected local API calls need the unified operator credential; the
                        // browser exchanges it for the Board session cookie after the first open.
                        SPUR_AUTH_TOKEN_ENV: OPERATOR_TOKEN_ENV,
                        [OPERATOR_TOKEN_ENV]: OPERATOR_TOKEN,
                    },
                },
            );
            const reader = (server.stdout as ReadableStream<Uint8Array>).getReader();
            const decoder = new TextDecoder();
            let origin = '';
            while (!origin.includes('\n')) {
                const chunk = await reader.read();
                if (chunk.done) throw new Error('The fixture server exited before listening.');
                origin += decoder.decode(chunk.value, { stream: true });
            }
            reader.releaseLock();
            origin = origin.trim();

            const store = new Database(dbPath);
            db = store;
            seed(store, Date.now());
            const tables = ['runs', 'action_runs', 'coordination_runs', 'inbox_messages'];
            const counts = () =>
                Object.fromEntries(
                    tables.map((table) => [
                        table,
                        (store.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
                    ]),
                );
            const before = counts();

            browser = await launchBrowser();
            const b = browser;
            const page = await b.newPage();
            const evaluate = <T>(expression: string) => b.evaluate<T>(expression, { sessionId: page });
            const wait = (expression: string, label: string) => b.waitFor(expression, { sessionId: page, label });
            const waitSelector = (selector: string) =>
                wait(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, selector);
            const width = (value: number) =>
                b.send(
                    'Emulation.setDeviceMetricsOverride',
                    { width: value, height: 1000, deviceScaleFactor: 1, mobile: value < 640 },
                    page,
                );
            const screenshots: string[] = [];
            const screenshot = async (name: string) => {
                const { data } = (await b.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
                await mkdir(ARTIFACT_DIR, { recursive: true });
                await writeFile(join(ARTIFACT_DIR, name), Buffer.from(data, 'base64'));
                screenshots.push(`.spur/run/${name}`);
            };
            const open = (path: string) => b.navigate(new URL(path, origin).href, page);
            const rowsText = () =>
                evaluate<string[]>(
                    `[...document.querySelectorAll('[data-testid="observability-operations-row"]')].map((row) => row.textContent)`,
                );
            const openRow = (needle: string) =>
                evaluate(
                    `[...document.querySelectorAll('[data-testid="observability-operations-row"]')].find((row) => row.textContent.includes(${JSON.stringify(needle)})).querySelector('button').click()`,
                );
            const steps = () =>
                evaluate<string[]>(
                    `[...document.querySelectorAll('[data-trace-step]')].map((step) => step.textContent)`,
                );
            const fits = () => evaluate<boolean>('document.documentElement.scrollWidth <= window.innerWidth');

            // ── The list (R1, AC1) ──
            await width(1280);
            await open('/board/observability?tab=a2a');
            await signInBoard(b, page, OPERATOR_TOKEN);
            await waitSelector('[data-testid="observability-operations-table"]');
            const list = await rowsText();
            const row = (needle: string) => list.find((text) => text.includes(needle)) ?? '';
            expect(list).toHaveLength(5); // three task runs, two stages; the old run has no operation
            expect(row('0400')).toContain('completed');
            expect(row('0400')).toContain('not done — task 0400 status testing');
            expect(row('0401')).toContain('host-agent');
            expect(row('44444444')).toContain('stage.run');
            await screenshot('operation-trace-list-desktop.png');

            // ── List → failed stage in its parent's trace, cause redacted ──
            await openRow('44444444');
            await waitSelector('[data-testid="trace-step-cause"]');
            expect(
                await evaluate<string>(`document.querySelector('[data-trace-node]').getAttribute('data-trace-node')`),
            ).toBe(FAILED_RUN);
            const failed = (await steps()).join('\n');
            // The parent's step names the member's own error, not the generic contract text.
            expect((await steps())[0]).toContain('tsc failed: token [REDACTED] rejected');
            expect(failed).not.toContain('inspect member run');
            expect(await evaluate<string>('document.documentElement.outerHTML')).not.toContain(SECRET);
            await screenshot('operation-trace-tree-desktop.png');

            // ── Trace → message (R4, AC2) ──
            await open(`/board/observability?tab=trace&runId=${FLEET_RUN}`);
            await waitSelector('[data-testid="trace-step-message"]');
            const fleet = (await steps()).join('\n');
            expect(fleet).toContain('completed');
            expect(fleet).toContain('not done — task 0400 status testing');
            await b.click('[data-testid="trace-step-message"]', page);
            await waitSelector(`[data-testid="integrations-a2a-arrow-detail-${MESSAGE}"]`);
            const detail = `document.querySelector('[data-testid="integrations-a2a-arrow-detail-${MESSAGE}"]').textContent`;
            await wait(`${detail}.includes('stage.run')`, 'the receipt operation');
            const message = await evaluate<string>(detail);
            await screenshot('operation-trace-message-desktop.png');

            await open(`/board/observability?tab=a2a&a2a.messageId=${UNKNOWN_MESSAGE}`);
            await wait(`document.body.textContent.includes('message not found')`, 'message not found');

            // ── Host work has no message; an old run shows absent facts, not invented ones ──
            await open(`/board/observability?tab=trace&runId=${HOST_RUN}`);
            await waitSelector('[data-trace-step]');
            const hostMessageLinks = await evaluate<number>(
                `document.querySelectorAll('[data-testid="trace-step-message"]').length`,
            );
            expect(hostMessageLinks).toBe(0);
            await open(`/board/observability?tab=trace&runId=${OLD_RUN}`);
            await waitSelector('[data-trace-step]');
            const old = (await steps()).join('\n');
            expect(old).toContain('not recorded');
            expect(old).not.toContain('not-recorded');

            // ── 639 px: nothing scrolls sideways ──
            await width(639);
            await open('/board/observability?tab=a2a');
            await waitSelector('[data-testid="observability-operations-stacked"]');
            expect(await fits()).toBe(true);
            await screenshot('operation-trace-list-639.png');
            await openRow('44444444');
            await waitSelector('[data-testid="trace-step-cause"]');
            expect(await fits()).toBe(true);
            await screenshot('operation-trace-tree-639.png');

            const after = counts();
            expect(after).toEqual(before);
            await writeFile(
                join(ARTIFACT_DIR, 'operation-trace.json'),
                `${JSON.stringify({ browser: b.version, list, failed, fleet, message, old, hostMessageLinks, before, after, screenshots }, null, 2)}\n`,
            );
        } finally {
            await browser?.close();
            server?.kill();
            db?.close();
            await rm(root, { recursive: true, force: true });
            await removeBoardBuild(build);
        }
    },
    { timeout: 300_000 },
);
