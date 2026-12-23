/**
 * External Jobs section of the Jobs tab in a real browser (D93 task 1480 R3 / Plan "browser check").
 *
 * Opens the old `?tab=external-jobs` link, which must land on Jobs. The two routes the section uses
 * are stubbed: the list returns one waiting
 * job until the cancel POST lands, then nothing. Drives list → Cancel → Confirm → empty state with
 * real clicks and writes one screenshot per step to `.spur/run/e2e/external-jobs-*.png`.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { serveBoard } from '../test-helpers/board-server';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

const reports = join(WEB_ROOT, '../../.spur/run/e2e');
const KEY = 'render:render-image';
const row = {
    key: KEY,
    node: 'render',
    provider: 'image-gen',
    jobId: 'j-1',
    state: 'running',
    progress: 0.4,
    message: null,
    submittedAt: '2026-11-28T00:00:00.000Z',
    elapsedMs: 42_000,
    runId: 'aa9c5f7b-e080-4f70-8fbd-e7286407525d',
    workflow: 'render-flow',
    runStatus: 'running',
};

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test.skipIf(availableBrowserBinary() === undefined)(
    'External Jobs section lists a waiting job, confirms a cancel, and empties (1480 R3)',
    async () => {
        const build = await buildBoardToTemp();
        let cancelled = 0;
        const server = serveBoard(build, {
            api: (request, pathname) => {
                if (pathname === '/api/runs/external-jobs') return json({ items: cancelled > 0 ? [] : [row] });
                if (pathname === `/api/runs/${row.runId}/cancel` && request.method === 'POST') {
                    cancelled += 1;
                    return json({
                        runId: row.runId,
                        finalized: true,
                        externalCancels: [{ key: KEY, jobId: 'j-1', ok: true, message: 'cancelled j-1' }],
                    });
                }
                return undefined;
            },
        });
        const browser = await launchBrowser();
        mkdirSync(reports, { recursive: true });
        const shot = async (page: string, name: string) => {
            const capture = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as { data: string };
            writeFileSync(join(reports, `external-jobs-${name}.png`), Buffer.from(capture.data, 'base64'));
        };
        try {
            const page = await browser.newPage();
            await browser.navigate(`${server.origin}/board/observability?tab=external-jobs`, page);
            const rowSel = `[data-testid="external-job-row-${KEY}"]`;
            await browser.waitFor(`Boolean(document.querySelector('${rowSel}'))`, {
                sessionId: page,
                label: 'waiting job row',
                timeoutMs: 30_000,
            });
            expect(
                await browser.evaluate<boolean>(
                    `Boolean(document.querySelector('[data-testid="external-jobs-section"] ${rowSel}'))`,
                    { sessionId: page },
                ),
            ).toBe(true);
            const cells = await browser.evaluate<string[]>(
                `Array.from(document.querySelectorAll('${rowSel} td'), (td) => td.textContent.trim())`,
                { sessionId: page },
            );
            expect(
                await browser.evaluate(`document.querySelector('a[href*="${row.runId}"]')?.getAttribute('href')`, {
                    sessionId: page,
                }),
            ).toBe(`/board/observability?tab=trace&runId=${row.runId}`);
            expect(cells.slice(0, 7)).toEqual(['image-gen', '—', 'j-1', 'render', 'running', '40%', '42s']);
            await shot(page, 'list');

            await browser.click(`[data-testid="external-job-cancel-${KEY}"]`, page);
            await browser.waitFor(`Boolean(document.querySelector('[data-testid="external-job-confirm-${KEY}"]'))`, {
                sessionId: page,
                label: 'cancel confirmation',
            });
            // The first click only asks; nothing reached the server yet.
            expect(cancelled).toBe(0);
            await shot(page, 'confirm');

            await browser.click(`[data-testid="external-job-confirm-${KEY}"]`, page);
            await browser.waitFor(`Boolean(document.querySelector('[data-testid="external-jobs-empty"]'))`, {
                sessionId: page,
                label: 'empty state after cancel',
            });
            expect(cancelled).toBe(1);
            await shot(page, 'empty');
        } finally {
            await browser.close();
            server.stop();
            await removeBoardBuild(build);
        }
    },
    180_000,
);
