registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import type { ProjectFileEntry } from '@gobing-ai/spur-contracts';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import { BoardSearch } from '../../../src/modules/files/BoardSearch';
import FilesShell from '../../../src/modules/files/FilesShell';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

afterAll(teardownHappyDom);

afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

function typeInto(field: HTMLInputElement, value: string): void {
    fireEvent.focusIn(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyUp(field);
}

const ROOT_ENTRIES: ProjectFileEntry[] = [
    { kind: 'directory', name: 'docs', path: 'docs' },
    { kind: 'file', name: 'index.ts', path: 'index.ts' },
];

const NESTED_GUIDE_ENTRIES: ProjectFileEntry[] = [
    { kind: 'file', name: 'guide.md', path: 'docs/guide.md' },
    { kind: 'file', name: 'deep-guide.txt', path: 'docs/nested/deep-guide.txt' },
];

test('renders file name filter inside left panel, searches via projectFiles.list, previews matched file, and clears cleanly', async () => {
    const listCalls: Array<{ path?: string; query?: string }> = [];
    const previewCalls: Array<{ path: string }> = [];

    setFetchForTesting((async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        const url = new URL(request.url);
        if (url.pathname === '/api/project/files/preview') {
            const path = url.searchParams.get('path') ?? '';
            previewCalls.push({ path });
            return Response.json({ path, content: '# Guide Content\nHello world\n' });
        }
        const path = url.searchParams.get('path') ?? undefined;
        const query = url.searchParams.get('query') ?? undefined;
        const call: { path?: string; query?: string } = {};
        if (path !== undefined) call.path = path;
        if (query !== undefined) call.query = query;
        listCalls.push(call);
        if (query === 'guide') {
            return Response.json({ entries: NESTED_GUIDE_ENTRIES });
        }
        if (query === 'nonexistent') {
            return Response.json({ entries: [] });
        }
        return Response.json({ entries: ROOT_ENTRIES });
    }) as typeof fetch);

    const view = render(createElement(MemoryRouter, null, createElement(BoardSearch, null, createElement(FilesShell))));
    const dock = view.container.querySelector('#files-tree-dock') as HTMLElement | null;
    expect(dock).not.toBeNull();
    if (!dock) throw new Error('expected #files-tree-dock');

    expect(within(dock).getByRole('heading', { name: 'Project root' })).toBeDefined();
    await within(dock).findByText('index.ts');
    expect(dock.querySelector('details[open]')).toBeNull();

    const input = within(dock).getByPlaceholderText('Filter files...') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('Filter project files');

    typeInto(input, 'guide');

    await waitFor(() => {
        expect(listCalls.some((c) => c.query === 'guide')).toBe(true);
    });

    await within(dock).findByText('guide.md');
    expect(within(dock).queryByText('docs')).toBeDefined();
    expect(within(dock).queryByText('deep-guide.txt')).not.toBeNull();
    expect(within(dock).queryByText('docs/nested')).not.toBeNull();
    expect(within(dock).queryByText('index.ts')).toBeNull();

    const guideButton = dock.querySelector('[data-file-path="docs/guide.md"]') as HTMLButtonElement | null;
    expect(guideButton).not.toBeNull();
    if (!guideButton) throw new Error('expected matched file button');
    fireEvent.click(guideButton);

    await waitFor(() => {
        expect(previewCalls).toEqual([{ path: 'docs/guide.md' }]);
    });
    await view.findByText('Hello world');

    typeInto(input, 'nonexistent');
    await within(dock).findByText('No files match "nonexistent".');

    const emptyClearButton = within(dock).getAllByRole('button', { name: 'Clear filter' })[1];
    expect(emptyClearButton).toBeDefined();
    if (!emptyClearButton) throw new Error('expected empty-state Clear filter button');
    await act(async () => {
        fireEvent.click(emptyClearButton);
    });

    expect(input.value).toBe('');
    await within(dock).findByText('index.ts');
    expect(dock.querySelector('[data-filtered-file-list]')).toBeNull();
});
