import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import ToolUsingTab, { mcpOperationalHref } from '../../../src/modules/history/ToolUsingTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(cleanup);
afterAll(teardownHappyDom);

function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

function renderToolUsing() {
    return render(
        <MemoryRouter initialEntries={['/board/history']}>
            <LocationProbe />
            <Routes>
                <Route path="/board/history" element={<ToolUsingTab />} />
                <Route path="/board/observability" element={<div data-testid="mcp-destination" />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe('History Tool Using → Observability MCP link (1666 R4)', () => {
    test('links to the MCP tab and states the two populations stay separate', () => {
        const view = renderToolUsing();
        const link = view.getByTestId('history-tool-using-mcp-link');
        expect(link.getAttribute('href')).toBe('/board/observability?tab=mcp');
        expect(mcpOperationalHref()).toBe('/board/observability?tab=mcp');
        const copy = link.textContent ?? '';
        expect(copy).toContain('Imported agent tool usage');
        expect(copy).toContain('local MCP server counts');
        expect(copy).toContain('separate populations');
    });

    test('keyboard activation navigates once to the MCP tab', () => {
        const view = renderToolUsing();
        const link = view.getByTestId('history-tool-using-mcp-link');
        fireEvent.keyDown(link, { key: 'Enter' });
        expect(view.getByTestId('location-probe').textContent).toBe('/board/observability?tab=mcp');
        expect(view.getByTestId('mcp-destination')).toBeTruthy();
    });
});
