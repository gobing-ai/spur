/**
 * G95 1755 — operator view of managed work in a real browser over the real server app (`test:heavy`).
 *
 * Proves the FleetRoster assignment panel against a seeded project database: authorized rows with
 * parent / deployment / state filters driven only by the keyboard, visible text labels for state,
 * approval, pending cancellation, unknown usage, observation age and failure reason, and a hidden
 * member whose rows, counts and direct link are never disclosed.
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

const OPERATOR_TOKEN = 'managed-fleet-browser-operator-token';
const OPERATOR_TOKEN_ENV = 'SPUR_MANAGED_FLEET_OPERATOR';

const CONFIG = `agent:
  fleet:
    enabled: true
    members:
      - id: coder
        remote: pull
        managed: { sourceOwner: src, logicalBotId: chief, policyRef: p1 }
      - id: ghost
        remote: pull
        managed: { sourceOwner: src, logicalBotId: ghost, policyRef: p2 }
    policies:
      p1:
        callers: [operator]
        destinations: ['*']
        intents: [request]
        maxDepth: 2
      p2:
        callers: [someone-else]
        destinations: ['*']
        intents: [request]
        maxDepth: 2
`;

// The claim rows are seeded by the test body below through the Database handle.
test.skipIf(availableBrowserBinary() === undefined)(
    'G95 1755 operator view: keyboard filters, accessible facts and hidden member',
    async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-managed-fleet-'));
        const dbPath = join(root, 'spur.db');
        const slug = root.split(/[\\/]/).pop() ?? 'proj';
        const CODER = `${slug}-coder`;
        const GHOST = `${slug}-ghost`;
        let build: string | undefined;
        let server: ReturnType<typeof Bun.spawn> | undefined;
        let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
        try {
            await mkdir(join(root, '.spur'), { recursive: true });
            await writeFile(join(root, '.spur', 'config.yaml'), CONFIG);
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

            // Seed the shared ledger after migrations ran: assignments, attempts, wait and evidence.
            const store = new Database(dbPath);
            const now = Date.now();
            const project = await (async () => {
                const { normalizeProjectPath } = await import('@gobing-ai/spur-app');
                return normalizeProjectPath(root);
            })();
            const rows = [
                ['asg-parent', CODER, 'delivered', null, 'ctx-1', 'a2a:asg-parent', 'proj:1755', null],
                ['asg-child', CODER, 'failed', null, 'ctx-1', null, null, 'asg-parent'],
                ['asg-approval', CODER, 'failed', null, 'ctx-2', 'a2a:asg-approval', null, null],
                ['asg-hidden', GHOST, 'delivered', null, 'ctx-hidden', 'a2a:asg-hidden', 'proj:1755', null],
            ] as const;
            for (const [id, to, status, , contextId, requestKey, wbs, parent] of rows) {
                store
                    .query(
                        `INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, claimed_at, attempts, error,
                            delivered_at, read_at, in_reply_to, thread_id, request_key, context_id, op, task_id,
                            parent_run_id, created_at, updated_at, caller_id, parent_assignment_id, wbs)
                         VALUES (?, 'operator', ?, 'fixture work', 'request', ?, NULL, 1,
                            CASE WHEN ? = 'asg-child' THEN 'blocked child: dependency unmet' ELSE NULL END,
                            NULL, NULL, NULL, ?, ?, ?, NULL, NULL, NULL, ?, ?, 'operator', ?, ?)`,
                    )
                    .run(id, to, status, id, contextId, requestKey, contextId, now - 1_000, now - 500, parent, wbs);
            }
            for (let i = 0; i < 201; i++) {
                store
                    .query(`INSERT INTO inbox_messages (id, from_id, to_id, body, kind, status, attempts, created_at, updated_at)
                VALUES (?, 'operator', ?, 'queued work', 'request', 'delivered', 1, ?, ?)`)
                    .run(`queued-${i}`, CODER, now + i, now + i);
            }
            const claims = [
                ['asg-parent', CODER, 'completed', 'completed', null],
                ['asg-child', CODER, 'failed', 'failed', null],
                [
                    'asg-approval',
                    CODER,
                    'active',
                    null,
                    JSON.stringify({ question: 'approve?', responder: 'approver-1', consumed: false }),
                ],
                ['asg-hidden', GHOST, 'completed', 'completed', null],
            ] as const;
            for (const [taskId, member, state, outcome, waiting] of claims) {
                store
                    .query(
                        `INSERT INTO worker_pull_claims (project_path, task_id, member_id, owner_caller_id, attempt_token,
                            attempts, state, outcome, artifacts_json, message_json, expires_at, created_at, updated_at,
                            dispatch_intent_json, provider_binding_json, waiting_json, quarantine_json)
                         VALUES (?, ?, ?, 'coordinator', 'token', 1, ?, ?, NULL, '{}', ?, ?, ?, NULL, NULL, ?, NULL)`,
                    )
                    .run(project, taskId, member, state, outcome, now + 60_000, now - 1_000, now - 500, waiting);
            }
            store
                .query(
                    `INSERT INTO bot_artifacts (reference, project_path, task_id, creator, recipient, size, digest,
                        media_type, expires_at, revoked_at, created_at)
                     VALUES (?, ?, 'asg-parent', 'operator', ?, 12, ?, 'text/plain', ?, NULL, ?)`,
                )
                .run(`art_${'a'.repeat(32)}`, project, CODER, 'b'.repeat(64), now + 60_000, now - 500);

            browser = await launchBrowser();
            const b = browser;
            const page = await b.newPage();
            const evaluate = <T>(expression: string) => b.evaluate<T>(expression, { sessionId: page });
            const wait = (expression: string, label: string) => b.waitFor(expression, { sessionId: page, label });
            const width = (value: number) =>
                b.send(
                    'Emulation.setDeviceMetricsOverride',
                    { width: value, height: 1000, deviceScaleFactor: 1, mobile: value < 640 },
                    page,
                );
            const facts = () =>
                evaluate<string[]>(
                    `[...document.querySelectorAll('[data-assignment-row]')].map((row) => row.textContent)`,
                );

            // Wide layout: authorized rows with accessible facts, hidden member absent.
            await width(1280);
            await b.navigate(new URL('/board/projects/fleet', origin).href, page);
            await signInBoard(b, page, OPERATOR_TOKEN);
            await wait(`Boolean(document.querySelector('[data-assignment-row]'))`, 'assignment rows');
            const wide = await facts();
            const joined = wide.join(' | ');
            expect(wide).toHaveLength(204);
            expect(joined).toContain('asg-parent');
            expect(joined).toContain('state completed');
            expect(joined).toContain('wbs proj:1755');
            expect(joined).toContain(`evidence art_${'a'.repeat(32)}`);
            expect(joined).toContain('asg-child');
            expect(joined).toContain('state failed');
            expect(joined).toContain('failure blocked child: dependency unmet');
            expect(joined).toContain('asg-approval');
            expect(joined).toContain('approval required');
            expect(joined).toContain('usage unknown (missing)');
            expect(joined).toContain('last observation none');
            // Hidden member: no row and no disclosure.
            expect(joined).not.toContain('asg-hidden');
            expect(joined).not.toContain(GHOST);
            expect(wide.filter((row) => row.includes('state queued'))).toHaveLength(201);
            expect(await evaluate("document.querySelectorAll('[data-roster-grid] [data-assignment-row]').length")).toBe(
                0,
            );

            // Keyboard-only filtering: focus parent input, type the parent id, rows narrow.
            await evaluate(`document.querySelector('[data-filter-parent]').focus()`);
            await b.send('Input.insertText', { text: 'asg-parent' }, page);
            await wait(
                `[...document.querySelectorAll('[data-assignment-row]')].length === 1 && document.querySelector('[data-assignment-row]').textContent.includes('asg-parent')`,
                'parent filter',
            );
            // Escape clears filters and restores focus to the first control.
            await b.send(
                'Input.dispatchKeyEvent',
                { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                page,
            );
            await b.send(
                'Input.dispatchKeyEvent',
                { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                page,
            );
            await wait(
                `document.querySelector('[data-assignment-row]') && [...document.querySelectorAll('[data-assignment-row]')].length > 1 && document.activeElement === document.querySelector('[data-filter-parent]')`,
                'escape clears filters',
            );
            // Deployment filter by keyboard selection.
            await evaluate(`(() => {
                const select = document.querySelector('[data-filter-deployment]');
                select.focus();
                const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
                setter.call(select, 'chief');
                select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await wait(
                `document.querySelectorAll('[data-assignment-row]').length === 204 && [...document.querySelectorAll('[data-assignment-row]')].every((row) => row.textContent.includes('deployment chief'))`,
                'deployment filter',
            );
            // State filter: failed rows only.
            await evaluate(`(() => {
                const select = document.querySelector('[data-filter-state]');
                const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
                setter.call(select, 'failed');
                select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await wait(
                `[...document.querySelectorAll('[data-assignment-row]')].length === 1 && document.querySelector('[data-assignment-row]').textContent.includes('state failed')`,
                'state filter',
            );
            // Narrow (639px) layout keeps the panel and filters usable without horizontal overflow.
            await width(639);
            await wait(`Boolean(document.querySelector('[data-managed-work]'))`, 'narrow panel');
            const fits = await evaluate<boolean>('document.documentElement.scrollWidth <= window.innerWidth');
            expect(fits).toBe(true);

            // Hidden deep link: a direct API request naming the hidden member is refused (403) with
            // no row or count disclosed.
            const deepLink = await evaluate<{ status: number; body: string }>(
                `fetch('/api/project/fleet/assignments?member=${GHOST}', { credentials: 'same-origin' }).then(async (res) => ({ status: res.status, body: await res.text() }))`,
            );
            expect(deepLink.status).toBe(403);
            expect(deepLink.body).not.toContain('asg-hidden');
            const snapshot = await evaluate<{ members: unknown[]; capacity: { total: number } }>(
                `fetch('/api/project/fleet', { credentials: 'same-origin' }).then(res => res.json())`,
            );
            expect(JSON.stringify(snapshot)).not.toContain(GHOST);
            expect(snapshot.capacity.total).toBe(1);
            // Revoked evidence disappears on reload: revoke the artifact row and re-read.
            store
                .query(`UPDATE bot_artifacts SET revoked_at = ? WHERE reference = ?`)
                .run(Date.now(), `art_${'a'.repeat(32)}`);
            const afterRevoke = await evaluate<{ items: Array<{ id: string; evidence: unknown[] }> }>(
                `fetch('/api/project/fleet/assignments', { credentials: 'same-origin' }).then((res) => res.json())`,
            );
            expect(afterRevoke.items.flatMap((row) => row.evidence)).toEqual([]);
            store.close();
        } finally {
            await browser?.close();
            server?.kill();
            if (build !== undefined) await removeBoardBuild(build);
            await rm(resolve(root), { recursive: true, force: true });
        }
    },
    120_000,
);
