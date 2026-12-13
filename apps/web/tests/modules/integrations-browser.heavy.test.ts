import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runIntegrationsE2e } from '../../../../scripts/commands/integrations-e2e';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

const reports = join(WEB_ROOT, '../../.spur/run/integrations-proof');

test.skipIf(availableBrowserBinary() === undefined)(
    'A82 live protocol and Board proof writes a receipt and both screenshots',
    async () => {
        const build = await buildBoardToTemp();
        mkdirSync(reports, { recursive: true });
        try {
            const code = await runIntegrationsE2e([], {
                webDistPath: build,
                receiptPath: join(reports, 'integrations-e2e-receipt.json'),
                verifyBoard: async (root) => {
                    const browser = await launchBrowser();
                    try {
                        const page = await browser.newPage();
                        await browser.navigate(`${root}/board/integrations`, page);
                        await browser
                            .waitFor('Boolean(document.querySelector("[data-testid=integrations-summary-table]"))', {
                                sessionId: page,
                                label: 'live Integrations summary',
                                timeoutMs: 30_000,
                            })
                            .catch(async (error) => {
                                const pageText = await browser.evaluate<string>(
                                    'document.body.innerText.slice(-2000)',
                                    { sessionId: page },
                                );
                                throw new Error(`Live Board failed to render: ${pageText}`, { cause: error });
                            });
                        const rows = await browser.evaluate<string[]>(
                            'Array.from(document.querySelectorAll("[data-testid^=integrations-row-]"), (row) => row.getAttribute("data-testid"))',
                            { sessionId: page },
                        );
                        expect(rows.sort()).toEqual([
                            'integrations-row-a2a-inbound',
                            'integrations-row-a2a-outbound',
                            'integrations-row-gateway-mcp',
                            'integrations-row-project-mcp',
                        ]);
                        const states = await browser.evaluate<string[]>(
                            '["project-mcp","a2a-inbound"].map((name) => document.querySelector("[data-testid=integrations-row-" + name + "] td:nth-child(2)").textContent)',
                            { sessionId: page },
                        );
                        expect(states).toEqual(['on · token unset', 'on']);
                        const error = await browser.evaluate<boolean>(
                            'Boolean(document.querySelector("[data-testid=integrations-row-project-mcp] .badge-error"))',
                            { sessionId: page },
                        );
                        expect(error).toBe(true);
                        // Task 1437 R6: the live page must name the served build, so a stale server is visible.
                        const runtime = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-server-runtime]").textContent',
                            { sessionId: page },
                        );
                        expect(runtime).toMatch(/^server v\d+\.\d+\.\d+ · up /);
                        const openDetails = async (title: string) => {
                            const label = JSON.stringify(title);
                            await browser.evaluate(
                                `Array.from(document.querySelectorAll('button')).find(button => button.getAttribute('aria-label') === ${label}).click()`,
                                { sessionId: page },
                            );
                            await browser.waitFor(`document.querySelector('dialog:modal')?.ariaLabel === ${label}`, {
                                sessionId: page,
                                label: title,
                                timeoutMs: 5000,
                            });
                        };
                        expect(
                            await browser.evaluate('Boolean(document.querySelector("dialog:modal"))', {
                                sessionId: page,
                            }),
                        ).toBe(false);
                        await openDetails('Summary details');
                        // 1439 R1: the live window is populated by this run's own MCP calls, so the
                        // tool-latency slice must show them rather than an empty state.
                        const usageTools = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-usage-tools]")?.textContent ?? ""',
                            { sessionId: page },
                        );
                        expect(usageTools).toContain('sp_task_list');
                        await browser.send(
                            'Input.dispatchKeyEvent',
                            { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                            page,
                        );
                        await browser.send(
                            'Input.dispatchKeyEvent',
                            { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                            page,
                        );
                        await browser.waitFor(
                            '!document.querySelector("dialog:modal") && document.activeElement?.ariaLabel === "Summary details"',
                            {
                                sessionId: page,
                                label: 'Escape dismisses Summary details and restores focus',
                                timeoutMs: 5000,
                            },
                        );
                        for (const theme of ['light', 'dark']) {
                            await browser.evaluate(`document.documentElement.setAttribute('data-theme', '${theme}')`, {
                                sessionId: page,
                            });
                            const capture = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as {
                                data: string;
                            };
                            writeFileSync(
                                join(reports, `integrations-e2e-summary-${theme}.png`),
                                Buffer.from(capture.data, 'base64'),
                            );
                        }
                        // 1438 R2: the MCP tab names the namespace, keeps the refused exposure's
                        // remedy visible, and offers a project command that names no token value.
                        await browser.evaluate('document.querySelector("#integrations-tab-mcp").click()', {
                            sessionId: page,
                        });
                        await browser.waitFor(
                            'Boolean(document.querySelector("[data-testid=integrations-mcp-tools]"))',
                            { sessionId: page, label: 'live Integrations MCP tab', timeoutMs: 30_000 },
                        );
                        const namespace = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-mcp-namespace]")?.textContent ?? ""',
                            { sessionId: page },
                        );
                        expect(namespace).toContain('e2e');
                        const exposure = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-mcp-exposure]")?.textContent ?? ""',
                            { sessionId: page },
                        );
                        expect(exposure).toContain('duplicate');
                        expect(
                            await browser.evaluate(
                                'document.querySelector("[data-testid=integrations-mcp-tools] thead").classList.contains("sticky")',
                                { sessionId: page },
                            ),
                        ).toBe(true);
                        await openDetails('MCP details');
                        const command = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-mcp-project-command]")?.textContent ?? ""',
                            { sessionId: page },
                        );
                        expect(command).toContain('spur mcp --url');
                        const copied = await browser.evaluate<string>(
                            `(() => {
                                let copied = '';
                                Object.defineProperty(navigator, 'clipboard', {
                                    configurable: true,
                                    value: { writeText: async (text) => { copied = text; } },
                                });
                                document.querySelector('[data-testid="integrations-mcp-project-command"]')
                                    .parentElement.parentElement.querySelector('button').click();
                                return copied;
                            })()`,
                            { sessionId: page },
                        );
                        expect(copied).toBe(command);
                        await browser.evaluate(
                            'document.querySelector(\'dialog:modal button[aria-label="Close details"]\').click()',
                            { sessionId: page },
                        );
                        await browser.waitFor(
                            '!document.querySelector("dialog:modal") && document.activeElement?.ariaLabel === "MCP details"',
                            { sessionId: page, label: 'MCP close button restores focus', timeoutMs: 5000 },
                        );
                        // 1440 R1: the A2A card inspector fetches the live public card on demand and
                        // renders it as text; the live listener has one member, so no warning shows.
                        await browser.evaluate('document.querySelector("#integrations-tab-a2a").click()', {
                            sessionId: page,
                        });
                        await openDetails('A2A configuration');
                        await browser.waitFor(
                            'Boolean(document.querySelector("[data-testid=integrations-a2a-members]"))',
                            { sessionId: page, label: 'live Integrations A2A tab', timeoutMs: 30_000 },
                        );
                        expect(
                            await browser.evaluate<boolean>(
                                'Boolean(document.querySelector("[data-testid=integrations-a2a-no-inbound]"))',
                                { sessionId: page },
                            ),
                        ).toBe(false);
                        await browser.evaluate(
                            'document.querySelector("[data-testid=integrations-a2a-card-load]").click()',
                            { sessionId: page },
                        );
                        await browser.waitFor(
                            'Boolean(document.querySelector("[data-testid=integrations-a2a-card-json]"))',
                            { sessionId: page, label: 'live Agent Card JSON', timeoutMs: 30_000 },
                        );
                        const cardJson = await browser.evaluate<string>(
                            'document.querySelector("[data-testid=integrations-a2a-card-json]").textContent',
                            { sessionId: page },
                        );
                        expect(cardJson).toContain('"name"');
                        const examples = await browser.evaluate<string>(
                            'document.querySelector("[data-testid^=integrations-a2a-examples-]").textContent',
                            { sessionId: page },
                        );
                        expect(examples).toContain('a2a card get -o json');
                        await browser.evaluate(
                            "document.querySelector('dialog:modal [data-details-backdrop]').click()",
                            { sessionId: page },
                        );
                        await browser.waitFor(
                            '!document.querySelector("dialog:modal") && document.activeElement?.ariaLabel === "A2A configuration"',
                            {
                                sessionId: page,
                                label: 'A2A backdrop dismissal restores focus',
                                timeoutMs: 5000,
                            },
                        );
                        return 'Summary health and visible diagnostics; three on-demand panels; Escape and focus restoration; Database-style MCP catalog and command copy; A2A Agent Card inspection';
                    } finally {
                        await browser.close();
                    }
                },
            });
            expect(code).toBe(0);
            const receipt = JSON.parse(readFileSync(join(reports, 'integrations-e2e-receipt.json'), 'utf8')) as {
                verdict: string;
                steps: Array<{ step: string; status: string }>;
            };
            expect(receipt.verdict).toBe('PASS');
            expect(receipt.steps).toContainEqual(
                expect.objectContaining({ step: 'integrations-board', status: 'passed' }),
            );
            expect(receipt.steps).toContainEqual(
                expect.objectContaining({ step: 'mcp-fleet-handoff', status: 'passed' }),
            );
        } finally {
            await removeBoardBuild(build);
        }
    },
    600_000,
);
