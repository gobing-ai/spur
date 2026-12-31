registerHappyDom();

import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { SearchHit, SearchResponse, SearchStatus } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import { BoardSearch } from '../../../src/modules/files/BoardSearch';
import FilesShell from '../../../src/modules/files/FilesShell';
import { HitGroup, SearchDialog } from '../../../src/modules/files/SearchDialog';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

/** Type into a controlled field; happy-dom needs focusin/keyup for react-dom's input polyfill. */
function type(field: HTMLInputElement, value: string): void {
    fireEvent.focusIn(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyUp(field);
}

function makeStatus(): SearchStatus {
    return {
        rg: { available: true, version: '15.2.0' },
        zg: { available: true, version: '0.2.2', index: 'ready', hint: 'index ready' },
    };
}

function makeHit(overrides?: Partial<SearchHit>): SearchHit {
    return {
        rank: 1,
        path: 'src/app.ts',
        startLine: 2,
        endLine: 2,
        snippet: 'export const alpha = 1;',
        route: 'exact',
        matchedBy: ['exact'],
        lines: [
            { n: 1, text: 'line one', match: false },
            { n: 2, text: 'export const alpha = 1;', match: true },
            { n: 3, text: '', match: false },
        ],
        ...overrides,
    };
}

function makeResponse(overrides?: Partial<SearchResponse>): SearchResponse {
    return {
        query: 'alpha',
        mode: 'auto',
        scope: 'all',
        groups: { exact: [makeHit()], fuzzy: null },
        skipped: [{ route: 'fuzzy', reason: 'zg-not-installed', hint: 'install zg (bunx zg)' }],
        status: makeStatus(),
        ...overrides,
    } as SearchResponse;
}

/** Intercept Search oRPC HTTP requests via the production fetch seam. */
function mockSearchApi(response: SearchResponse = makeResponse(), status = makeStatus()) {
    const calls: Array<Record<string, unknown>> = [];
    setFetchForTesting((async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        const url = new URL(request.url);
        if (url.pathname.endsWith('/search/status')) return Response.json({ ok: true, data: status });
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(body);
        return Response.json({ ok: true, data: response });
    }) as typeof fetch);
    return { calls };
}

describe('SearchDialog (feature A341)', () => {
    test('HitGroup renders skipped degradation as inline reason + hint, never an error state', () => {
        const { container } = render(
            createElement(HitGroup, {
                label: 'Fuzzy',
                hits: null,
                skip: { reason: 'zg-not-installed', hint: 'install zg (bunx zg)' },
                onSelect: () => {},
            }),
        );
        const section = container.querySelector('section');
        expect(section?.getAttribute('aria-label')).toBe('Fuzzy group');
        expect(section?.textContent).toContain('skipped: zg-not-installed');
        expect(section?.textContent).toContain('install zg (bunx zg)');
        expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    test('focuses the query input on open and returns focus to the trigger on close/Escape/backdrop', async () => {
        const trigger = document.createElement('button');
        document.body.appendChild(trigger);
        trigger.focus();
        let closed = 0;
        const onClose = () => {
            closed += 1;
        };
        const status = makeStatus();
        status.zg.index = 'missing';
        mockSearchApi(makeResponse(), status);
        const view = render(createElement(SearchDialog, { open: true, onClose, onSelect: () => {} }));
        await view.findByText('Semantic index: missing');
        const input = view.container.querySelector('#search-query') as HTMLInputElement | null;
        expect(input).not.toBeNull();
        expect(document.activeElement).toBe(input);

        fireEvent.keyDown(input as HTMLInputElement, { key: 'Escape' });
        expect(closed).toBe(1);

        view.rerender(createElement(SearchDialog, { open: false, onClose, onSelect: () => {} }));
        expect(document.activeElement).toBe(trigger);

        // Backdrop click closes the dialog too.
        trigger.focus();
        status.zg.index = 'stale';
        view.rerender(createElement(SearchDialog, { open: true, onClose, onSelect: () => {} }));
        await view.findByText('Semantic index: stale');
        const modal = view.container.querySelector('.modal') as HTMLElement | null;
        expect(modal).not.toBeNull();
        fireEvent.click(modal as HTMLElement);
        expect(closed).toBe(2);
        trigger.remove();
    });

    test('keeps mode/scope/regex controls and sends them with the query', async () => {
        const { calls } = mockSearchApi();
        const { container } = render(
            createElement(SearchDialog, { open: true, onClose: () => {}, onSelect: () => {} }),
        );
        await waitFor(() => expect(container.querySelector('#search-query')).toBeTruthy());

        type(container.querySelector('#search-query') as HTMLInputElement, 'hybrid search');
        fireEvent.change(container.querySelector('#search-mode') as HTMLSelectElement, { target: { value: 'fuzzy' } });
        fireEvent.change(container.querySelector('#search-scope') as HTMLSelectElement, { target: { value: 'docs' } });
        fireEvent.click(container.querySelector('#search-regex') as HTMLInputElement);
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
        await waitFor(() => expect(calls.length).toBeGreaterThan(0));

        expect(calls[0]).toMatchObject({ query: 'hybrid search', mode: 'fuzzy', scope: 'docs', regex: true });
    });

    test('renders grouped results with inline skipped hint, never an error state', async () => {
        mockSearchApi();
        const { container } = render(
            createElement(SearchDialog, { open: true, onClose: () => {}, onSelect: () => {} }),
        );
        await waitFor(() => expect(container.querySelector('#search-query')).toBeTruthy());
        type(container.querySelector('#search-query') as HTMLInputElement, 'alpha');
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);

        await waitFor(() => expect(container.textContent).toContain('Exact (1)'));
        const text = container.textContent ?? '';
        expect(text).toContain('skipped: zg-not-installed');
        expect(text).toContain('install zg (bunx zg)');
        expect(container.querySelectorAll('.text-error')).toHaveLength(0);
    });

    test('shows real line numbers from hit.lines and emphasizes match lines', async () => {
        mockSearchApi(makeResponse({ skipped: [] }));
        const { container } = render(
            createElement(SearchDialog, { open: true, onClose: () => {}, onSelect: () => {} }),
        );
        await waitFor(() => expect(container.querySelector('#search-query')).toBeTruthy());
        type(container.querySelector('#search-query') as HTMLInputElement, 'alpha');
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
        await waitFor(() => expect(container.querySelector('[data-testid="search-hit"]')).not.toBeNull());

        const gutter = container.querySelector('[data-testid="files-line-numbers"]');
        expect(gutter).not.toBeNull();
        const rows = Array.from(gutter?.children ?? []).map((node) => ({
            number: node.textContent,
            match: node.getAttribute('data-match'),
            accent: node.className.includes('text-spur-accent'),
        }));
        expect(rows).toEqual([
            { number: '1', match: null, accent: false },
            { number: '2', match: 'true', accent: true },
            { number: '3', match: null, accent: false },
        ]);
        expect(container.querySelectorAll('[data-testid="search-match-band"]')).toHaveLength(1);
    });

    test('falls back to the snippet numbered from startLine when lines are absent', async () => {
        mockSearchApi(
            makeResponse({
                skipped: [],
                groups: {
                    exact: [
                        makeHit({
                            lines: undefined,
                            startLine: 5,
                            endLine: 5_000_000_000,
                            snippet: 'first hit\nsecond hit',
                        }),
                    ],
                    fuzzy: null,
                },
            }),
        );
        const { container } = render(
            createElement(SearchDialog, { open: true, onClose: () => {}, onSelect: () => {} }),
        );
        await waitFor(() => expect(container.querySelector('#search-query')).toBeTruthy());
        type(container.querySelector('#search-query') as HTMLInputElement, 'alpha');
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
        await waitFor(() => expect(container.querySelector('[data-testid="search-hit"]')).not.toBeNull());

        const gutterRows = Array.from(
            container.querySelector('[data-testid="files-line-numbers"]')?.children ?? [],
        ).map((node) => ({
            number: node.textContent,
            match: node.getAttribute('data-match'),
        }));
        expect(gutterRows).toEqual([
            { number: '5', match: 'true' },
            { number: '6', match: 'true' },
        ]);
        expect(container.querySelectorAll('[data-testid="search-match-band"]')).toHaveLength(2);
    });

    test('keeps the task/feature board deep link in the hit row', async () => {
        mockSearchApi(
            makeResponse({
                skipped: [],
                groups: {
                    exact: [
                        makeHit({ path: 'docs/tasks6/1664_context-lines.md', lines: undefined }),
                        makeHit({ path: 'docs/features/A342_search.md' }),
                        makeHit({ path: 'docs/features/B23_routing.md' }),
                        makeHit({ path: 'docs/features/A_foundation.md' }),
                    ],
                    fuzzy: null,
                },
            }),
        );
        const { container } = render(
            createElement(
                MemoryRouter,
                null,
                createElement(SearchDialog, { open: true, onClose: () => {}, onSelect: () => {} }),
            ),
        );
        await waitFor(() => expect(container.querySelector('#search-query')).toBeTruthy());
        type(container.querySelector('#search-query') as HTMLInputElement, 'alpha');
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);

        await waitFor(() => expect(container.querySelector('[data-testid="search-hit"]')).not.toBeNull());
        const link = container.querySelector('a[href="/board/tasks/1664"]');
        expect(link?.textContent).toContain('Open Task 1664');
        for (const id of ['A342', 'B23', 'A']) {
            expect(container.querySelector(`a[href="/board/features/${id}"]`)?.textContent).toContain(`Open ${id}`);
        }
    });
});

describe('FilesShell search entry (feature A341)', () => {
    test('the Project root header magnifier opens the dialog, Escape returns focus, and a hit selects the file preview', async () => {
        const previewCalls: string[] = [];
        setFetchForTesting((async (input: RequestInfo | URL) => {
            const request = input instanceof Request ? input : new Request(input);
            const url = new URL(request.url);
            if (url.pathname.endsWith('/search/status')) return Response.json({ ok: true, data: makeStatus() });
            if (url.pathname.endsWith('/search'))
                return Response.json({ ok: true, data: makeResponse({ skipped: [] }) });
            if (url.pathname.endsWith('/project/files/preview')) {
                const path = url.searchParams.get('path') ?? '';
                previewCalls.push(path);
                return Response.json({ path, content: 'export const alpha = 1;\n' });
            }
            return Response.json({
                entries: [
                    { kind: 'file', name: 'app.ts', path: 'src/app.ts' },
                    { kind: 'file', name: 'guide.md', path: 'docs/guide.md' },
                ],
            });
        }) as typeof fetch);

        const view = render(
            createElement(MemoryRouter, null, createElement(BoardSearch, null, createElement(FilesShell))),
        );
        const button = view.container.querySelector('[data-testid="files-search-button"]') as HTMLButtonElement | null;
        expect(button).not.toBeNull();
        expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
        expect(button?.getAttribute('aria-expanded')).toBe('false');
        expect(button?.getAttribute('title')).toBeTruthy();
        expect(button?.getAttribute('aria-label')).toBeTruthy();

        button?.focus();
        fireEvent.click(button as HTMLButtonElement);
        await waitFor(() => expect(view.container.querySelector('[data-testid="search-dialog"]')).not.toBeNull());
        expect(button?.getAttribute('aria-expanded')).toBe('true');
        const query = view.container.querySelector('#search-query') as HTMLInputElement | null;
        expect(document.activeElement).toBe(query);

        fireEvent.keyDown(query as HTMLInputElement, { key: 'Escape' });
        await waitFor(() => expect(view.container.querySelector('[data-testid="search-dialog"]')).toBeNull());
        expect(document.activeElement).toBe(button);

        fireEvent.click(button as HTMLButtonElement);
        await waitFor(() => expect(view.container.querySelector('#search-query')).not.toBeNull());
        type(view.container.querySelector('#search-query') as HTMLInputElement, 'alpha');
        fireEvent.submit(view.container.querySelector('[data-testid="search-dialog"] form') as HTMLFormElement);
        await waitFor(() => expect(view.container.querySelector('[data-testid="search-hit"]')).not.toBeNull());

        fireEvent.click(view.container.querySelector('[data-testid="search-hit"]') as HTMLElement);
        await waitFor(() => expect(view.container.querySelector('[data-testid="search-dialog"]')).toBeNull());
        await waitFor(() => expect(previewCalls).toEqual(['src/app.ts']));
        await waitFor(() =>
            expect(view.container.querySelector('[aria-label="File preview"]')?.textContent).toContain('src/app.ts'),
        );
    });
});
