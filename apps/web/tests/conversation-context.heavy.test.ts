import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBoardToTemp, removeBoardBuild } from './test-helpers/board-build';
import { serveBoard } from './test-helpers/board-server';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

test.skipIf(availableBrowserBinary() === undefined)(
    '1555 R10: the browser continues and resets a confirmed conversation',
    async () => {
        const build = await buildBoardToTemp();
        const sends: Array<Record<string, unknown>> = [];
        let inboxAccepted: (() => void) | undefined;
        const firstInboxSend = new Promise<void>((done) => {
            inboxAccepted = done;
        });
        let releaseInbox: (() => void) | undefined;
        const inboxResponse = new Promise<void>((done) => {
            releaseInbox = done;
        });
        const server = serveBoard(build, {
            catalog: { catalogVersion: 1, host: null, modules: [] },
            api: async (request, pathname) => {
                if (pathname === '/api/tasks') return Response.json({ ok: true, data: [] });
                if (pathname === '/api/tasks/folders')
                    return Response.json({
                        data: [{ path: 'docs/tasks', label: 'Tasks' }],
                        activeFolder: 'docs/tasks',
                    });
                if (pathname === '/api/project') return Response.json({ path: '/fixture/project', name: 'fixture' });
                if (pathname === '/api/project/fleet')
                    return Response.json({
                        path: '/fixture/project',
                        members: [],
                        orchestrator: { state: 'bound-online', instanceId: 'fixture-planner' },
                        capacity: { total: 1, missing: [] },
                        strategy: { name: 'rest', version: 1 },
                    });
                if (pathname === '/api/a2a/threads/members')
                    return Response.json([{ id: 'fixture-planner', queued: 0, unread: 0 }]);
                if (pathname === '/api/a2a/threads/messages' && request.method === 'GET')
                    return Response.json({ messages: [], nextCursor: null });
                if (pathname === '/api/a2a/threads/messages' && request.method === 'POST') {
                    const input = (await request.json()) as Record<string, unknown>;
                    sends.push(input);
                    const id = `browser-message-${sends.length}`;
                    if (sends.length === 4) {
                        inboxAccepted?.();
                        await inboxResponse;
                    }
                    return Response.json({
                        replayed: false,
                        message: {
                            id,
                            threadId: input.contextId ?? id,
                            contextId: input.contextId ?? id,
                            fromId: 'operator',
                            toId: input.to,
                            body: input.body,
                            kind: 'chat',
                            status: 'queued',
                            attempts: 0,
                            error: null,
                            claimedAt: null,
                            deliveredAt: null,
                            readAt: null,
                            inReplyTo: null,
                            requestKey: input.requestKey,
                            taskId: null,
                            parentRunId: null,
                            createdAt: Date.now(),
                        },
                    });
                }
                if (pathname === '/api/a2a/requests') return Response.json([]);
                return Response.json({ error: 'Not Found' }, { status: 404 });
            },
        });
        const browser = await launchBrowser();
        try {
            const page = await browser.newPage();
            await browser.navigate(`${server.origin}/board/tasks`, page);
            await browser.waitFor(`Boolean(document.querySelector('[aria-label="Open agent prompt bar"]'))`, {
                sessionId: page,
            });
            await browser.click('[aria-label="Open agent prompt bar"]', page);
            const send = async (text: string) => {
                await browser.click('[aria-label="Agent prompt"]', page);
                await browser.send('Input.insertText', { text }, page);
                await browser.send(
                    'Input.dispatchKeyEvent',
                    { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
                    page,
                );
                await browser.waitFor(`document.querySelector('[aria-label="Agent prompt"]')?.value === ''`, {
                    sessionId: page,
                });
            };
            await send('first browser question');
            await send('same conversation follow-up');
            expect(sends).toHaveLength(2);
            expect(sends[1]?.contextId).toBe('browser-message-1');
            await browser.click('[aria-label="New conversation"]', page);
            await send('new browser conversation');
            expect(sends).toHaveLength(3);
            expect(sends[2]?.contextId).toBeUndefined();
            await browser.navigate(`${server.origin}/board/projects/inbox`, page);
            await browser.waitFor(
                `Boolean(document.querySelector('textarea[placeholder="Message fixture-planner as operator"]'))`,
                { sessionId: page },
            );
            const inboxSend = async (text: string) => {
                await browser.click('textarea[placeholder="Message fixture-planner as operator"]', page);
                await browser.send('Input.insertText', { text }, page);
                await browser.evaluate(
                    `document.querySelector('[aria-label="Inbox members"]').nextElementSibling.querySelector('button[type="submit"]').click()`,
                    { sessionId: page },
                );
            };
            await inboxSend('pending old conversation');
            await firstInboxSend;
            expect(
                await browser.evaluate(
                    `document.querySelector('[aria-label="Inbox members"]').nextElementSibling.querySelector('button[type="submit"]').disabled`,
                    { sessionId: page },
                ),
            ).toBe(true);
            await browser.evaluate(
                `Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'New conversation').click()`,
                { sessionId: page },
            );
            releaseInbox?.();
            // Wait for the old response to finish before starting the newly selected conversation.
            await browser.waitFor(
                `document.querySelector('textarea[placeholder="Message fixture-planner as operator"]').value === ''`,
                { sessionId: page },
            );
            await inboxSend('new inbox conversation');
            await browser.waitFor(
                `document.querySelector('textarea[placeholder="Message fixture-planner as operator"]').value === ''`,
                { sessionId: page },
            );
            expect(sends[4]?.contextId).toBeUndefined();
            const dir = resolve(import.meta.dir, '../../../.spur/run/1555-build');
            mkdirSync(dir, { recursive: true });
            const capture = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
            writeFileSync(resolve(dir, 'board-conversation.png'), Buffer.from(capture.data, 'base64'));
            writeFileSync(
                resolve(dir, 'board-conversation.json'),
                `${JSON.stringify(
                    {
                        pass: true,
                        browser: browser.version,
                        command:
                            'bun test --config=bunfig.heavy.toml ./apps/web/tests/conversation-context.heavy.test.ts',
                        sends,
                    },
                    null,
                    2,
                )}\n`,
            );
        } finally {
            releaseInbox?.();
            await browser.close();
            server.stop();
            removeBoardBuild(build);
        }
    },
    600_000,
);
