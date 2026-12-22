/**
 * A87 R6 / task 1669 — the Board on daisyUI 5.8.3, proven in a real browser.
 *
 * 5.8.3 moves component styles into nested `daisyui.l1.l2.l3` layers, so Tailwind utilities win
 * without `!`. The layer text, the tooltip typography and the badge border assertions fail on the
 * old 5.0.29 pin; the modal, select and multi-line tooltip checks pin the rest of the contract.
 *
 * Live receipts (result.json + light/dark screenshots) land in `.spur/run/daisyui-5.8.3/`.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoardToTemp, removeBoardBuild } from './test-helpers/board-build';
import { serveBoard } from './test-helpers/board-server';
import { availableBrowserBinary, launchBrowser } from './test-helpers/cdp';

const WEB_ROOT = fileURLToPath(new URL('../', import.meta.url));
const EVIDENCE_DIR = join(WEB_ROOT, '..', '..', '.spur/run/daisyui-5.8.3');
const EXPECTED_VERSION = '5.8.3';

const TASKS = [
    {
        wbs: '0001',
        name: 'Badge fixture',
        status: 'todo',
        type: 'issue',
        template: 'feature-bug',
        filePath: 'docs/tasks/0001.md',
    },
    { wbs: '0002', name: 'Plain fixture', status: 'todo', type: 'task', filePath: 'docs/tasks/0002.md' },
];

const SUMMARY = {
    kpis: {
        totalBilledTokens: 1234,
        cacheSavedTokens: 200,
        cacheSavedPercent: 16,
        sessionsCount: 2,
        toolCallsCount: 2,
        errorRate: 0,
    },
    timeSeries: [{ bucketStart: '2026-12-21T00:00:00.000Z', cacheHitRatio: 0.16, series: { probe: 10 } }],
    topModels: [{ id: 'probe', label: 'Probe', color: '#3987e5', tokens: 10, share: 1 }],
    topSources: [{ id: 'claude', label: 'Claude', color: '#3987e5', tokens: 10, share: 1 }],
    topTools: [{ id: 'bash', count: 1, errors: 0, errorRate: 0 }],
    skillsUsed: [],
    skillBreakdown: {
        bySkill: [],
        bySource: [],
        byInvocationKind: [],
        byCapability: [],
        trend: [],
        fresh: true,
    },
    cacheEfficiency: { hitRatio: 0.16, savedTokens: 200, totalRead: 1200 },
    kpiTrend: [],
    previousKpis: null,
    skillTimeSeries: [],
};

const FLEET = {
    path: '/fixture/project',
    enabled: true,
    strategy: { name: 'rest', version: 1 },
    orchestrator: { state: 'bound-online', instanceId: 'fixture-planner' },
    members: [],
    capacity: { total: 1, enabled: 1, writeCapable: 1, missing: [] },
    roles: [
        {
            name: 'coder',
            tier: 'standard',
            stages: ['implement', 'test', 'wrap'],
            electedExecutor: 'probe',
            candidateExecutors: ['probe'],
        },
    ],
    stages: [
        {
            id: 'implement',
            alias: '/sp:dev-run',
            description: 'Implement',
            role: 'coder',
            tier: 'standard',
            electedExecutor: 'probe',
            candidateExecutors: ['probe'],
        },
    ],
    executors: [{ name: 'probe', agent: 'claude', model: 'sonnet', tier: 'standard', disabled: false }],
};

const json = (body: unknown): Response => Response.json(body);

/** Minimal `/api/*` stub so each route renders the component the proof inspects. */
function api(_request: Request, pathname: string): Response | undefined {
    if (pathname === '/api/tasks') return json({ ok: true, data: TASKS });
    if (pathname === '/api/tasks/folders')
        return json({
            ok: true,
            data: [{ path: 'docs/tasks', label: 'Tasks' }],
            activeFolder: 'docs/tasks',
        });
    if (pathname === '/api/project') return json({ path: '/fixture/project', name: 'fixture' });
    if (pathname === '/api/project/fleet') return json(FLEET);
    if (pathname === '/api/processes') return json([]);
    if (pathname === '/api/search/status')
        return json({ ok: true, data: { rg: { available: false }, zg: { available: false, index: 'unknown' } } });
    if (pathname === '/api/project/files')
        return json({ entries: [{ path: 'index.ts', name: 'index.ts', kind: 'file' }] });
    if (pathname === '/api/history/summary') return json({ ok: true, data: SUMMARY });
    return undefined;
}

/** daisyUI's own version, read from the installed package (the CSS banner can lag). */
async function installedVersion(): Promise<string> {
    const url = import.meta.resolve('daisyui/package.json');
    return (JSON.parse(await Bun.file(fileURLToPath(url)).text()) as { version: string }).version;
}

/** Concatenated built CSS. */
async function builtCss(distDir: string): Promise<string> {
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
        for await (const entry of new Bun.Glob('**/*.css').scan({ cwd: dir, onlyFiles: true })) {
            files.push(join(dir, entry));
        }
    };
    await walk(distDir);
    const parts: string[] = [];
    for (const file of files) parts.push(await Bun.file(file).text());
    return parts.join('\n');
}

test.skipIf(availableBrowserBinary() === undefined)(
    `daisyUI ${EXPECTED_VERSION}: modal, tooltip, select and badge in both themes`,
    async () => {
        mkdirSync(EVIDENCE_DIR, { recursive: true });
        const version = await installedVersion();

        const build = await buildBoardToTemp();
        try {
            const layerPresent = (await builtCss(build)).includes('daisyui.l1.l2.l3');

            const server = serveBoard(build, { catalog: { catalogVersion: 1, host: null, modules: [] }, api });
            const browser = await launchBrowser();
            const rows: Array<Record<string, unknown>> = [];
            const shots: string[] = [];
            try {
                const page = await browser.newPage();
                const run = async <T>(expression: string): Promise<T> =>
                    browser.evaluate<T>(expression, { sessionId: page });
                const wait = (expression: string, label: string) =>
                    browser.waitFor(expression, { sessionId: page, label, timeoutMs: 30_000 });
                const screenshot = async (name: string): Promise<void> => {
                    const capture = (await browser.send('Page.captureScreenshot', { format: 'png' }, page)) as {
                        data: string;
                    };
                    writeFileSync(join(EVIDENCE_DIR, name), Buffer.from(capture.data, 'base64'));
                    shots.push(name);
                };
                const record = (check: string, theme: string, value: unknown) => rows.push({ check, theme, value });

                for (const theme of ['light', 'dark'] as const) {
                    // ── Files: modal focus, scroll lock, Escape, select padding ──
                    await browser.navigate(`${server.origin}/board/files`, page);
                    await wait(
                        'Boolean(document.querySelector("[data-testid=files-search-button]"))',
                        'files search button',
                    );
                    // The Board pins `html, body { overflow: hidden }` (board-layout.css), so the
                    // lock is judged against its own baseline: unchanged before open, still held after.
                    const baseline = await run<string>('getComputedStyle(document.documentElement).overflow');
                    await browser.click('[data-testid="files-search-button"]', page);
                    await wait('Boolean(document.querySelector("[data-testid=search-dialog]"))', 'search dialog');
                    await run(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
                    await wait(
                        `getComputedStyle(document.querySelector('[data-testid=search-dialog]').closest('.modal')).opacity === '1'`,
                        'search dialog fully visible',
                    );
                    const modal = await run<{
                        activeId: string;
                        overflow: string;
                        opacity: string;
                        selectPaddingLeft: string;
                        selectFontSize: string;
                    }>(`(() => {
                        const select = document.getElementById('search-mode');
                        const style = select ? getComputedStyle(select) : null;
                        return {
                            activeId: document.activeElement?.id ?? '',
                            overflow: getComputedStyle(document.documentElement).overflow,
                            opacity: getComputedStyle(document.querySelector('[data-testid=search-dialog]').closest('.modal')).opacity,
                            selectPaddingLeft: style?.paddingLeft ?? '',
                            selectFontSize: style?.fontSize ?? '',
                            selectWidth: select ? Math.round(select.getBoundingClientRect().width * 10) / 10 : 0,
                        };
                    })()`);
                    record('modal', theme, { ...modal, baseline });
                    await screenshot(`files-${theme}.png`);

                    await run(
                        `document.querySelector('[data-testid=search-dialog]').closest('.modal').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
                    );
                    await wait('!document.querySelector("[data-testid=search-dialog]")', 'search dialog closed');
                    await wait(
                        `document.activeElement?.getAttribute('data-testid') === 'files-search-button'`,
                        'focus restored to search trigger',
                    );
                    const afterEscape = await run<{ overflow: string; activeTestId: string }>(`({
                        overflow: getComputedStyle(document.documentElement).overflow,
                        activeTestId: document.activeElement?.getAttribute('data-testid') ?? '',
                    })`);
                    record('escape', theme, afterEscape);

                    // ── History: single-line tooltip typography ──
                    await browser.navigate(`${server.origin}/board/history`, page);
                    await run(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
                    await wait(
                        'Boolean(document.querySelector("[data-testid=summary-overview-tooltip]"))',
                        'summary overview tooltip',
                    );
                    const tooltip = await run<{
                        fontSize: string;
                        textAlign: string;
                        whiteSpace: string;
                        fontWeight: string;
                    }>(`(() => {
                        const host = document.querySelector('[data-testid=summary-overview-tooltip]');
                        const bubble = getComputedStyle(host, '::before');
                        return {
                            fontSize: bubble.fontSize,
                            textAlign: bubble.textAlign,
                            whiteSpace: bubble.whiteSpace,
                            fontWeight: bubble.fontWeight,
                        };
                    })()`);
                    record('tooltip', theme, tooltip);
                    await screenshot(`history-${theme}.png`);

                    // ── Settings › Agents: multi-line executor tooltip keeps lines + left alignment ──
                    await browser.navigate(`${server.origin}/board/settings/agents`, page);
                    await run(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
                    await wait(
                        'Boolean(document.querySelector("[data-role-executor-item=probe], [data-stage-executor-item=probe]"))',
                        'executor candidate badge',
                    );
                    const multi = await run<{
                        whiteSpace: string;
                        textAlign: string;
                        fontSize: string;
                        padding: string;
                        radius: string;
                    }>(`(() => {
                        const badge = document.querySelector('[data-role-executor-item=probe], [data-stage-executor-item=probe]');
                        const host = badge.closest('.tooltip');
                        const bubble = getComputedStyle(host, '::before');
                        return {
                            whiteSpace: bubble.whiteSpace,
                            textAlign: bubble.textAlign,
                            fontSize: bubble.fontSize,
                            padding: bubble.padding,
                            radius: bubble.borderRadius,
                        };
                    })()`);
                    record('multiline-tooltip', theme, multi);
                    await screenshot(`agents-${theme}.png`);

                    // ── Tasks: badge border follows its utility colour ──
                    await browser.navigate(`${server.origin}/board/tasks`, page);
                    await run(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
                    await wait('Boolean(document.querySelector(".badge"))', 'task badges');
                    const badges = await run<
                        Array<{ text: string; borderColor: string; fontSize: string; expectedBorder: string }>
                    >(`(() => {
                        const probe = (parent, className) => {
                            const el = document.createElement('span');
                            el.className = className;
                            el.style.cssText = 'position:absolute;visibility:hidden';
                            parent.appendChild(el);
                            const color = getComputedStyle(el).borderColor;
                            el.remove();
                            return color;
                        };
                        // Probe inside the card's own scope: the theme variables are scoped per module.
                        const scope = document.querySelector('.badge').parentElement ?? document.body;
                        const expectedBorder = probe(scope, 'border-spur-border');
                        const expectedAccent = probe(scope, 'border-spur-accent/40');
                        return Array.from(document.querySelectorAll('.badge')).map((el) => ({
                            text: (el.textContent ?? '').trim(),
                            borderColor: getComputedStyle(el).borderColor,
                            fontSize: getComputedStyle(el).fontSize,
                            expectedBorder,
                            expectedAccent,
                        }));
                    })()`);
                    record('badge', theme, badges);
                    const folderSelect = await run<{ fontSize: string; paddingLeft: string }>(`(() => {
                        const el = document.querySelector('[aria-label="Task phase folder"]');
                        const style = el ? getComputedStyle(el) : null;
                        return { fontSize: style?.fontSize ?? '', paddingLeft: style?.paddingLeft ?? '' };
                    })()`);
                    record('folder-select', theme, folderSelect);
                    await screenshot(`tasks-${theme}.png`);
                }
            } finally {
                await browser.close();
                server.stop();
            }
            writeFileSync(
                join(EVIDENCE_DIR, 'result.json'),
                `${JSON.stringify({ version, layerPresent, screenshots: shots, rows }, null, 2)}\n`,
            );

            // Every measured value is recorded first, so a failing pin still leaves its evidence.
            const valueAt = <T>(check: string, theme: string): T =>
                rows.find((row) => row.check === check && row.theme === theme)?.value as T;
            expect(layerPresent).toBe(true);
            for (const theme of ['light', 'dark'] as const) {
                const modal = valueAt<{
                    activeId: string;
                    overflow: string;
                    baseline: string;
                    opacity: string;
                    selectPaddingLeft: string;
                }>('modal', theme);
                const folderSelect = valueAt<{ fontSize: string; paddingLeft: string }>('folder-select', theme);
                expect(folderSelect.fontSize).toBe('12px');
                expect(folderSelect.paddingLeft).toBe('12px');
                expect(modal.activeId).toBe('search-query');
                expect(modal.overflow).toBe('hidden');
                expect(modal.opacity).toBe('1');
                expect(modal.selectPaddingLeft).toBe('12px');
                expect(valueAt<{ overflow: string; activeTestId: string }>('escape', theme).activeTestId).toBe(
                    'files-search-button',
                );
                expect(valueAt<{ overflow: string }>('escape', theme).overflow).toBe(modal.baseline);
                const tooltip = valueAt<{ fontSize: string; textAlign: string; whiteSpace: string }>('tooltip', theme);
                expect(tooltip.fontSize).toBe('11px');
                expect(tooltip.textAlign).toBe('left');
                const multi = valueAt<{ whiteSpace: string; textAlign: string; fontSize: string }>(
                    'multiline-tooltip',
                    theme,
                );
                expect(multi.whiteSpace).toBe('pre-line');
                expect(multi.textAlign).toBe('left');
                expect(multi.fontSize).toBe('11px');
                const badges = valueAt<
                    Array<{
                        text: string;
                        fontSize: string;
                        borderColor: string;
                        expectedBorder: string;
                    }>
                >('badge', theme);
                expect(badges.find((b) => b.text === 'issue')?.fontSize).toBe('10px');
                expect(badges.find((b) => b.text === 'issue')?.borderColor).toBe(
                    badges.find((b) => b.text === 'issue')?.expectedBorder,
                );
                expect(badges.find((b) => b.text === 'feature-bug')?.fontSize).toBe('10px');
            }
            expect(version).toBe(EXPECTED_VERSION);
        } finally {
            await removeBoardBuild(build);
        }
    },
    180_000,
);
