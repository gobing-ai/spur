import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import FeaturesShell from '../../../src/modules/features/FeaturesShell';
import { FEATURE_STATUSES, featureStatusLabel } from '../../../src/modules/features/status-icons';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';
import { FakePlanningSource } from '../../lib/planning-source.fixture';

let originalEventSource: typeof EventSource;

beforeAll(() => {
    registerHappyDom();
    originalEventSource = globalThis.EventSource;
});

afterAll(teardownHappyDom);

afterEach(() => {
    cleanup();
    resetFetchForTesting();
    globalThis.EventSource = originalEventSource;
    FakePlanningSource.instances = [];
});

const FIXTURE_FEATURES = [
    { id: 'A', name: 'Root Alpha', status: 'done', filePath: 'A.md' },
    { id: 'A1', name: 'Child Active', status: 'active', filePath: 'A1.md' },
    { id: 'A2', name: 'Child Blocked', status: 'blocked', filePath: 'A2.md' },
    { id: 'A21', name: 'Grandchild Backlog', status: 'backlog', filePath: 'A21.md' },
    { id: 'B', name: 'Root Beta', status: 'done', filePath: 'B.md' },
    { id: 'B1', name: 'Child Deprecated', status: 'deprecated', filePath: 'B1.md' },
];

async function renderFeaturesShell(fixture = FIXTURE_FEATURES) {
    globalThis.EventSource = FakePlanningSource as unknown as typeof EventSource;
    setFetchForTesting((async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        const path = new URL(request.url).pathname;
        if (path.endsWith('/features')) {
            return Response.json({ ok: true, data: fixture });
        }
        return Response.json({ ok: true, data: [] });
    }) as typeof fetch);

    const view = render(createElement(MemoryRouter, null, createElement(FeaturesShell)));
    const first = fixture[0];
    if (first) await view.findByText(first.name);
    return view;
}

test('places the status filter icon button inside the left panel header and not in the module header actions', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement | null;
    expect(dock).not.toBeNull();
    const actions = view.container.querySelector('[data-features-actions]') as HTMLElement | null;
    expect(actions).not.toBeNull();

    const filterButtons = view.getAllByRole('button', { name: 'Filter features by status' });
    expect(filterButtons).toHaveLength(1);
    const filterButton = filterButtons[0];
    expect(filterButton).toBeDefined();
    if (!dock || !actions || !filterButton) throw new Error('expected dock, actions, and filter button');
    expect(dock.contains(filterButton)).toBe(true);
    expect(actions.contains(filterButton)).toBe(false);
});

test('opens status filter menu with All and canonical statuses with accurate counts', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });

    fireEvent.click(filterButton);
    expect(filterButton.getAttribute('aria-expanded')).toBe('true');

    const menu = dock.querySelector('[data-filter-menu]') as HTMLElement | null;
    expect(menu).not.toBeNull();
    if (!menu) throw new Error('expected filter menu');

    const expectedCounts: Record<string, number> = {
        backlog: 1,
        active: 1,
        verifying: 0,
        blocked: 1,
        done: 2,
        cancelled: 0,
        deprecated: 1,
    };

    const allOption = within(menu).getByRole('button', { name: /All/ });
    expect(allOption.textContent).toContain('6');

    for (const st of FEATURE_STATUSES) {
        const label = featureStatusLabel(st);
        const option = within(menu).getByRole('button', { name: new RegExp(label) });
        expect(option.textContent).toContain(String(expectedCounts[st] ?? 0));
    }
});

test('filters feature tree while preserving ancestors and renders active filter clear strip', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });

    fireEvent.click(filterButton);
    const menu = dock.querySelector('[data-filter-menu]') as HTMLElement;
    fireEvent.click(within(menu).getByRole('button', { name: /Blocked/ }));

    expect(dock.querySelector('[data-filter-menu]')).toBeNull();
    expect(filterButton.className).toContain('text-spur-accent');

    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Child Blocked')).not.toBeNull();
    expect(within(dock).queryByText('Child Active')).toBeNull();
    expect(within(dock).queryByText('Grandchild Backlog')).toBeNull();
    expect(within(dock).queryByText('Root Beta')).toBeNull();
    expect(within(dock).queryByText('Child Deprecated')).toBeNull();

    const activeStrip = dock.querySelector('[data-active-status-filter]') as HTMLElement | null;
    expect(activeStrip).not.toBeNull();
    if (!activeStrip) throw new Error('expected active status filter strip');
    expect(activeStrip.textContent).toContain('Blocked');
    expect(activeStrip.textContent).toContain('(1)');

    const clearButton = within(activeStrip).getByRole('button', { name: 'Clear status filter' });
    fireEvent.click(clearButton);

    expect(dock.querySelector('[data-active-status-filter]')).toBeNull();
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
    expect(within(dock).queryByText('Child Active')).not.toBeNull();
});

test('shows empty filter state with Show all reset when status has zero matches', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });

    fireEvent.click(filterButton);
    const menu = dock.querySelector('[data-filter-menu]') as HTMLElement;
    fireEvent.click(within(menu).getByRole('button', { name: /Verifying/ }));

    expect(within(dock).getByText('No features match status filter "verifying".')).toBeDefined();
    const showAllButton = within(dock).getByRole('button', { name: 'Show all' });
    fireEvent.click(showAllButton);

    expect(dock.querySelector('[data-active-status-filter]')).toBeNull();
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
});

test('clears filter via menu Reset and All options', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });

    fireEvent.click(filterButton);
    fireEvent.click(
        within(dock.querySelector('[data-filter-menu]') as HTMLElement).getByRole('button', { name: /Active/ }),
    );
    expect(within(dock).queryByText('Root Beta')).toBeNull();

    fireEvent.click(filterButton);
    fireEvent.click(
        within(dock.querySelector('[data-filter-menu]') as HTMLElement).getByRole('button', { name: 'Reset' }),
    );
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();

    fireEvent.click(filterButton);
    fireEvent.click(
        within(dock.querySelector('[data-filter-menu]') as HTMLElement).getByRole('button', { name: /Active/ }),
    );
    expect(within(dock).queryByText('Root Beta')).toBeNull();

    fireEvent.click(filterButton);
    fireEvent.click(
        within(dock.querySelector('[data-filter-menu]') as HTMLElement).getByRole('button', { name: /All/ }),
    );
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();
});

test('dismisses status filter menu on Escape, outside mousedown, and tree collapse', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });

    fireEvent.click(filterButton);
    expect(dock.querySelector('[data-filter-menu]')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();

    fireEvent.click(filterButton);
    expect(dock.querySelector('[data-filter-menu]')).not.toBeNull();
    fireEvent.mouseDown(view.getByTestId('detail-workspace'));
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();

    fireEvent.click(filterButton);
    expect(dock.querySelector('[data-filter-menu]')).not.toBeNull();
    const collapseButton = view.getByRole('button', { name: 'Collapse feature tree' });
    fireEvent.click(collapseButton);
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();

    const expandButton = view.getByRole('button', { name: 'Expand feature tree' });
    fireEvent.click(expandButton);
    expect(dock.querySelector('[data-filter-menu]')).toBeNull();
});

function selectStatusInDock(dock: HTMLElement, statusPattern: RegExp) {
    const filterButton = within(dock).getByRole('button', { name: 'Filter features by status' });
    fireEvent.click(filterButton);
    const menu = dock.querySelector('[data-filter-menu]') as HTMLElement | null;
    if (!menu) throw new Error('expected filter menu');
    fireEvent.click(within(menu).getByRole('button', { name: statusPattern }));
}

test('auto-expands collapsed ancestors when filtered and restores prior fold state on clear', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;

    const collapseAlpha = within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' });
    fireEvent.click(collapseAlpha);
    expect(within(dock).queryByText('Child Blocked')).toBeNull();

    selectStatusInDock(dock, /Blocked/);
    expect(within(dock).queryByText('Child Blocked')).not.toBeNull();
    const alphaFoldWhileFiltered = within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' });
    expect(alphaFoldWhileFiltered.getAttribute('aria-expanded')).toBe('true');

    const clearButton = within(dock).getByRole('button', { name: 'Clear status filter' });
    fireEvent.click(clearButton);

    const alphaFoldRestored = within(dock).getByRole('button', { name: 'Expand A: Root Alpha' });
    expect(alphaFoldRestored.getAttribute('aria-expanded')).toBe('false');
    expect(within(dock).queryByText('Child Blocked')).toBeNull();
});

test('re-expands branches when switching between active filters and preserves original pre-filter fold state', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;

    fireEvent.click(within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' }));
    expect(within(dock).queryByText('Child Blocked')).toBeNull();

    selectStatusInDock(dock, /Blocked/);
    expect(within(dock).queryByText('Child Blocked')).not.toBeNull();

    fireEvent.click(within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' }));
    expect(within(dock).queryByText('Child Blocked')).toBeNull();

    selectStatusInDock(dock, /Backlog/);
    expect(within(dock).queryByText('Grandchild Backlog')).not.toBeNull();
    expect(within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' }).getAttribute('aria-expanded')).toBe(
        'true',
    );
    expect(within(dock).getByRole('button', { name: 'Collapse A2: Child Blocked' }).getAttribute('aria-expanded')).toBe(
        'true',
    );

    selectStatusInDock(dock, /All/);
    expect(within(dock).getByRole('button', { name: 'Expand A: Root Alpha' }).getAttribute('aria-expanded')).toBe(
        'false',
    );
    expect(within(dock).queryByText('Child Blocked')).toBeNull();
});

test('dims non-matching context ancestors and highlights matching rows when filtered', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;

    expect(dock.querySelectorAll('[data-filter-state]')).toHaveLength(0);

    selectStatusInDock(dock, /Blocked/);

    const ancestorRow = within(dock).getByText('Root Alpha').closest('[data-filter-state]') as HTMLElement | null;
    expect(ancestorRow).not.toBeNull();
    expect(ancestorRow?.getAttribute('data-filter-state')).toBe('ancestor');
    expect(ancestorRow?.className).toContain('opacity-55');
    expect(ancestorRow?.className).toContain('text-spur-text-muted');

    const matchRow = within(dock).getByText('Child Blocked').closest('[data-filter-state]') as HTMLElement | null;
    expect(matchRow).not.toBeNull();
    expect(matchRow?.getAttribute('data-filter-state')).toBe('match');
    expect(matchRow?.className).toContain('border-spur-accent');
    expect(matchRow?.className).toContain('font-medium');

    fireEvent.click(within(dock).getByRole('button', { name: 'Clear status filter' }));
    expect(dock.querySelectorAll('[data-filter-state]')).toHaveLength(0);
});

test('resets tree scroll position to top when status filter changes', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const scrollContainer = dock.querySelector('.overflow-y-auto') as HTMLElement | null;
    expect(scrollContainer).not.toBeNull();
    if (!scrollContainer) throw new Error('expected tree scroll container');

    scrollContainer.scrollTop = 240;
    expect(scrollContainer.scrollTop).toBe(240);

    selectStatusInDock(dock, /Blocked/);
    expect(scrollContainer.scrollTop).toBe(0);
});

test('renders matching features even when an intermediate parent is absent', async () => {
    const orphanFixture = [
        { id: 'C', name: 'Root Gamma', status: 'done', filePath: 'C.md' },
        { id: 'C12', name: 'Orphan Blocked', status: 'blocked', filePath: 'C12.md' },
    ];
    const view = await renderFeaturesShell(orphanFixture);
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;

    selectStatusInDock(dock, /Blocked/);
    expect(within(dock).queryByText('Orphan Blocked')).not.toBeNull();
});

function typeInto(field: HTMLInputElement, value: string): void {
    fireEvent.focusIn(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.keyUp(field);
}

test('renders name filter input in left panel and filters features by name, ID, and slug while preserving ancestors', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const input = within(dock).getByPlaceholderText('Filter features...') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('Filter features');

    fireEvent.click(within(dock).getByRole('button', { name: 'Collapse A: Root Alpha' }));
    expect(within(dock).queryByText('Child Blocked')).toBeNull();

    const scrollContainer = dock.querySelector('.overflow-y-auto') as HTMLElement | null;
    if (!scrollContainer) throw new Error('expected tree scroll container');
    scrollContainer.scrollTop = 180;

    typeInto(input, 'child-blocked');

    expect(scrollContainer.scrollTop).toBe(0);
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Child Blocked')).not.toBeNull();
    expect(within(dock).queryByText('Root Beta')).toBeNull();
    expect(within(dock).queryByText('Child Active')).toBeNull();

    const ancestorRow = within(dock).getByText('Root Alpha').closest('[data-filter-state]') as HTMLElement | null;
    const matchRow = within(dock).getByText('Child Blocked').closest('[data-filter-state]') as HTMLElement | null;
    expect(ancestorRow?.getAttribute('data-filter-state')).toBe('ancestor');
    expect(matchRow?.getAttribute('data-filter-state')).toBe('match');

    typeInto(input, 'b1');
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
    expect(within(dock).queryByText('Child Deprecated')).not.toBeNull();
    expect(within(dock).queryByText('Root Alpha')).toBeNull();

    const clearInputButton = within(dock).getByRole('button', { name: 'Clear filter' });
    fireEvent.click(clearInputButton);

    expect(input.value).toBe('');
    expect(within(dock).getByRole('button', { name: 'Expand A: Root Alpha' }).getAttribute('aria-expanded')).toBe(
        'false',
    );
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
});

test('composes name filter with status filter and shows zero-match empty state with clear control', async () => {
    const view = await renderFeaturesShell();
    const dock = view.container.querySelector('#feature-tree-dock') as HTMLElement;
    const input = within(dock).getByPlaceholderText('Filter features...') as HTMLInputElement;

    selectStatusInDock(dock, /Done/);
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();

    typeInto(input, 'Beta');
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();
    expect(within(dock).queryByText('Root Alpha')).toBeNull();

    typeInto(input, 'no-such-feature');
    expect(within(dock).getByText('No features match "no-such-feature" with status "done".')).toBeDefined();
    fireEvent.click(within(dock).getByRole('button', { name: 'Clear filters' }));

    expect(input.value).toBe('');
    expect(dock.querySelector('[data-active-status-filter]')).toBeNull();
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
    expect(within(dock).queryByText('Root Beta')).not.toBeNull();

    typeInto(input, 'zzz-missing');
    expect(within(dock).getByText('No features match "zzz-missing".')).toBeDefined();
    const clearButtons = within(dock).getAllByRole('button', { name: 'Clear filter' });
    expect(clearButtons).toHaveLength(2);
    const emptyClearButton = clearButtons[1];
    if (!emptyClearButton) throw new Error('expected empty-state Clear filter button');
    fireEvent.click(emptyClearButton);
    expect(within(dock).queryByText('Root Alpha')).not.toBeNull();
});
