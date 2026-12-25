import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGatewayHandler } from '@gobing-ai/spur-app';
import { runIntegrationsE2e } from '../../../../scripts/commands/integrations-e2e';
import { buildBoardToTemp, removeBoardBuild, WEB_ROOT } from '../test-helpers/board-build';
import { availableBrowserBinary, launchBrowser } from '../test-helpers/cdp';

const reports = join(WEB_ROOT, '../../.spur/run/integrations-proof');

test.skipIf(availableBrowserBinary() === undefined)(
    'A89 integrated protocol surfaces, redirects, isolation and gateway setup',
    async () => {
        const build = await buildBoardToTemp();
        mkdirSync(reports, { recursive: true });
        try {
            const code = await runIntegrationsE2e([], {
                webDistPath: build,
                receiptPath: join(reports, 'integrations-e2e-receipt.json'),
                verifyBoard: async (root) => {
                    let enabled = true;
                    const gateway = Bun.serve({
                        hostname: '127.0.0.1',
                        port: 0,
                        fetch: (request, server) =>
                            createGatewayHandler({
                                port: server.port ?? 0,
                                listProjects: async () => [],
                                ensureUpstream: async () => Number(new URL(root).port),
                                ...(enabled
                                    ? {
                                          mcp: (request: Request) => fetch(new Request(`${root}/mcp`, request)),
                                          mcpAuth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true },
                                      }
                                    : {}),
                            })(request),
                    });
                    const failingBoard = Bun.serve({
                        hostname: '127.0.0.1',
                        port: 0,
                        fetch: async (request) => {
                            const url = new URL(request.url);
                            if (url.pathname.startsWith('/api/integrations/')) {
                                return Response.json({}, { status: 500 });
                            }
                            const upstream = await fetch(
                                new Request(new URL(url.pathname + url.search, root), request),
                            );
                            const headers = new Headers(upstream.headers);
                            headers.delete('content-encoding');
                            headers.delete('content-length');
                            return new Response(upstream.body, { status: upstream.status, headers });
                        },
                    });
                    try {
                        const browser = await launchBrowser();
                        try {
                            const page = await browser.newPage();
                            const dom = <T>(expression: string) => browser.evaluate<T>(expression, { sessionId: page });
                            const wait = (expression: string) =>
                                browser.waitFor(expression, { sessionId: page, label: expression });
                            const selector = (value: string) => `document.querySelector(${JSON.stringify(value)})`;
                            const exists = (value: string) => wait(`Boolean(${selector(value)})`);
                            const click = (value: string) => dom(`${selector(value)}.click()`);
                            const content = (value: string) => dom<string>(`${selector(value)}.textContent`);
                            const open = async (path: string, target = path, origin = root) => {
                                await browser.navigate(`${origin}${path}`, page);
                                await wait(`location.pathname + location.search === ${JSON.stringify(target)}`);
                            };
                            for (const query of ['', '?tab=summary', '?tab=unknown']) {
                                await open(`/board/integrations${query}`, '/board/settings/general');
                                await exists('[data-service-surface=project-mcp]');
                            }
                            await open('/board/integrations/old/bookmark', '/board/settings/general');
                            await exists('[data-service-surface=project-mcp]');
                            expect(
                                await dom(
                                    'Array.from(document.querySelectorAll("a[href]")).some(a => a.textContent.trim() === "Integrations" || new URL(a.href, location.href).pathname === "/board/integrations")',
                                ),
                            ).toBe(false);
                            expect(
                                await dom(
                                    'Array.from(document.querySelectorAll("[data-service-surface]"), e => e.dataset.serviceSurface).sort()',
                                ),
                            ).toEqual(['a2a', 'gateway', 'gateway-mcp', 'project-mcp']);
                            const command = await content('[data-service-surface=project-mcp] code');
                            const projectStatus = (await (await fetch(`${root}/api/integrations/status`)).json()) as {
                                mcp: { url: string };
                                gateway: { served: boolean };
                            };
                            expect(projectStatus.gateway.served).toBe(false);
                            expect(await content('[data-service-surface=gateway]')).toContain('Standalone backend');
                            expect(command).toBe(`spur mcp --url ${projectStatus.mcp.url}`);
                            expect(command).not.toContain('integrations-e2e-mcp-token');
                            expect(await content('[data-service-surface=project-mcp]')).toContain('on · token unset');
                            expect(await content('[data-service-surface=a2a]')).toContain('on');
                            const copied = await dom<string>(`(() => {
                                let copied = '';
                                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { copied = value; } } });
                                document.querySelector('[data-service-surface=project-mcp] button').click();
                                return copied;
                            })()`);
                            expect(copied).toBe(command);
                            for (const theme of ['light', 'dark']) {
                                await dom(`document.documentElement.setAttribute('data-theme', '${theme}')`);
                                const capture = (await browser.send(
                                    'Page.captureScreenshot',
                                    { format: 'png' },
                                    page,
                                )) as {
                                    data: string;
                                };
                                writeFileSync(
                                    join(reports, `integrations-e2e-services-${theme}.png`),
                                    Buffer.from(capture.data, 'base64'),
                                );
                            }
                            await open('/board/integrations?tab=mcp', '/board/observability?tab=mcp');
                            await exists('[data-testid=mcp-tool-row-sp_task_list] details');
                            await wait(
                                'Array.from(document.querySelectorAll("[data-testid^=mcp-tool-row-]")).some(r => r.cells[7].textContent.trim() === "0" && r.querySelector("details"))',
                            );
                            expect(
                                Number(await content('[data-testid=mcp-tool-row-sp_task_list] td:nth-child(8)')),
                            ).toBeGreaterThan(0);
                            await click('[data-testid=mcp-tool-row-sp_task_list] summary');
                            expect(
                                await content('[data-testid=mcp-tool-row-sp_task_list] details[open] pre'),
                            ).toContain('type');
                            await wait('document.body?.innerText.includes("Exposure findings")');
                            expect(await dom<string>('document.body.innerText')).toContain('duplicate');
                            await dom(
                                'Array.from(document.querySelectorAll("summary")).find(e => e.textContent === "Diagnostics").click()',
                            );
                            await exists('[data-testid=integrations-mcp-calls]');
                            expect(await content('[data-testid=integrations-mcp-calls]')).toContain('sp_task_list');
                            await open(
                                '/board/integrations?tab=a2a&a2a.kind=request',
                                '/board/observability?tab=a2a&a2a.kind=request',
                            );
                            await exists('[data-testid=integrations-a2a-sequence-grid]');
                            expect(await dom(`${selector('[data-testid=integrations-a2a-filter-kind]')}.value`)).toBe(
                                'request',
                            );
                            await click('[data-testid=integrations-a2a-filter-clear]');
                            await wait('!new URLSearchParams(location.search).has("a2a.kind")');
                            await dom(
                                'Array.from(document.querySelectorAll("summary")).find(e => e.textContent === "Diagnostics").click()',
                            );
                            await exists('[data-testid=integrations-a2a-usage-members]');
                            await exists('[data-testid=integrations-a2a-tasks]');
                            expect(await content('[data-testid=integrations-a2a-tasks]')).toContain('a2a');
                            await open('/board/settings/agents');
                            await exists('[data-testid=integrations-mcp-readiness] li');
                            await open('/board/projects/fleet');
                            await exists('[data-testid=integrations-a2a-members]');
                            const members = await content('[data-testid=integrations-a2a-members]');
                            expect(members).toContain('inbound');
                            expect(members).toContain('outbound');
                            await click('[data-testid=integrations-a2a-card-load]');
                            await exists('[data-testid=integrations-a2a-card-json]');
                            expect(await content('[data-testid=integrations-a2a-card-json]')).toContain('"name"');
                            expect(await dom<string>('document.body.innerHTML')).not.toMatch(
                                /integrations-e2e-(?:mcp|a2a)-token/,
                            );
                            // The fault proxy answers HTTP 500 for integrations reads; all other reads reach the real serve.
                            for (const [path, diagnostic, own] of [
                                ['/board/settings/general', 'Protocol status unavailable', '[data-runtime-grid]'],
                                ['/board/settings/agents', 'MCP readiness unavailable', '[data-roles-grid]'],
                                [
                                    '/board/projects/fleet',
                                    'A2A members unavailable',
                                    '[data-fleet-section] [data-roster-entry]',
                                ],
                                [
                                    '/board/observability?tab=mcp',
                                    'Failed to load MCP catalog',
                                    '[data-testid=mcp-tool-row-sp_task_list]',
                                ],
                                [
                                    '/board/observability?tab=a2a',
                                    'Failed to load cooperation sequence',
                                    '[data-testid=observability-a2a-totals]',
                                ],
                            ] as const) {
                                await open(path, path, failingBoard.url.origin);
                                await wait(`document.body?.innerText.includes(${JSON.stringify(diagnostic)})`);
                                await exists(own);
                            }
                            await browser.navigate(gateway.url.href, page);
                            await exists('#mcp-setup-trigger');
                            await dom('document.querySelector("#mcp-setup-trigger").focus()');
                            await click('#mcp-setup-trigger');
                            await exists('#mcp-setup:modal');
                            await dom(`for (const [id, value] of [['mcp-agent', 'codex'], ['mcp-transport', 'http']]) {
                            const select = document.getElementById(id); select.value = value; select.dispatchEvent(new Event('change'));
                        }`);
                            await exists('[data-mcp-config="codex:http"]:not([hidden])');
                            expect(await content('[data-mcp-config="codex:http"] code[data-mcp-code]')).toContain(
                                `${gateway.url.origin}/mcp`,
                            );
                            expect(await content('#mcp-setup')).toContain('SPUR_MCP_TOKEN');
                            expect(await dom<string>('document.body.innerHTML')).not.toContain(
                                'integrations-e2e-mcp-token',
                            );
                            await dom(
                                `const select = document.getElementById('mcp-transport'); select.value = 'gateway-stdio'; select.dispatchEvent(new Event('change'));`,
                            );
                            await exists('[data-mcp-config="codex:gateway-stdio"]:not([hidden])');
                            expect(
                                await content('[data-mcp-config="codex:gateway-stdio"] code[data-mcp-code]'),
                            ).toContain('--gateway');
                            for (const type of ['rawKeyDown', 'keyUp'])
                                await browser.send(
                                    'Input.dispatchKeyEvent',
                                    { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
                                    page,
                                );
                            await wait(
                                '!document.querySelector("#mcp-setup:modal") && document.activeElement.id === "mcp-setup-trigger"',
                            );
                            enabled = false;
                            await browser.navigate(gateway.url.href, page);
                            await exists('#mcp-setup-trigger');
                            await click('#mcp-setup-trigger');
                            await exists('#mcp-setup[data-mcp-setup=off]:modal');
                            expect(await content('#mcp-setup')).toContain('server.mcp.enabled');
                            expect(await content('#mcp-setup')).toContain('spur projects start --gateway');
                            expect(await dom('document.querySelectorAll("#mcp-setup [data-mcp-code]").length')).toBe(0);
                            return 'A89 R1–R10, R12–R13: redirects, Services, tool join/schema/calls, sequence/filter/intake/tasks, members/readiness, four isolated failures, gateway setup on/off, light/dark screenshots';
                        } finally {
                            await browser.close();
                        }
                    } finally {
                        failingBoard.stop(true);
                        gateway.stop(true);
                    }
                },
            });
            expect(code).toBe(0);
            const receipt = JSON.parse(readFileSync(join(reports, 'integrations-e2e-receipt.json'), 'utf8'));
            expect(receipt.verdict).toBe('PASS');
            for (const step of ['integrations-board', 'mcp-fleet-handoff']) {
                expect(receipt.steps).toContainEqual(expect.objectContaining({ step, status: 'passed' }));
            }
        } finally {
            await removeBoardBuild(build);
        }
    },
    600_000,
);
