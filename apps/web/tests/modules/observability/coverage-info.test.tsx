import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import CoverageInfo, {
    PartialSourceLines,
    partialSources,
    usePartialSources,
} from '../../../src/modules/observability/CoverageInfo';
import type { ObservabilityTimeRange } from '../../../src/modules/observability/tabs';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

const HOUR = 3_600_000;
const task = {
    source: 'events' as const,
    name: 'task',
    limit: 10_000,
    oldestAt: new Date(Date.now() - 2 * HOUR).toISOString(),
};

function respond(response: () => Response) {
    setFetchForTesting(Object.assign(async () => response(), { preconnect: () => {} }) as unknown as typeof fetch);
}

function Probe({ timeRange }: { timeRange: ObservabilityTimeRange }) {
    const partial = usePartialSources('events', timeRange);
    return (
        <CoverageInfo tab="probe" partial={(partial?.length ?? 0) > 0}>
            <PartialSourceLines partial={partial} />
        </CoverageInfo>
    );
}

describe('CoverageInfo (1681 R9)', () => {
    test('a range is partial only when it starts before the oldest kept row', () => {
        expect(partialSources([task], new Date(Date.now() - HOUR).toISOString())).toEqual([]);
        expect(partialSources([task], new Date(Date.now() - 4 * HOUR).toISOString())).toEqual([task]);
        expect(partialSources([task], undefined)).toEqual([task]);
    });

    test('details open on hover, on focus and on click', () => {
        const view = render(<CoverageInfo tab="probe">Kept in full.</CoverageInfo>);
        const icon = view.getByTestId('observability-probe-coverage-info');
        const panel = () => view.queryByTestId('observability-probe-coverage-panel');
        expect(panel()).toBeNull();
        fireEvent.mouseEnter(icon);
        expect(panel()?.textContent).toContain('Kept in full.');
        fireEvent.blur(icon);
        expect(panel()).toBeNull();
        fireEvent.focus(icon);
        expect(panel()?.textContent).toContain('Kept in full.');
        fireEvent.click(icon);
        expect(panel()?.getAttribute('data-pinned')).toBe('true');
    });

    test('labels partial data and names the trimmed source, ignoring other kinds', async () => {
        respond(() => Response.json({ trimmed: [task, { ...task, source: 'decisions', name: 'decisions' }] }));
        const view = render(<Probe timeRange="24h" />);
        const icon = view.getByTestId('observability-probe-coverage-info');
        await waitFor(() => expect(icon.textContent).toContain('Partial data'));
        fireEvent.focus(icon);
        const text = view.getByTestId('observability-probe-coverage-panel').textContent ?? '';
        expect(text).toContain('task: older rows removed');
        expect(text).not.toContain('decisions');
        view.rerender(<Probe timeRange="1h" />);
        await waitFor(() => expect(icon.textContent).not.toContain('Partial data'));
    });

    test('a failed check says the status is unknown instead of claiming full coverage', async () => {
        respond(() => new Response('down', { status: 500 }));
        const view = render(<Probe timeRange="all" />);
        fireEvent.focus(view.getByTestId('observability-probe-coverage-info'));
        await waitFor(() =>
            expect(view.getByTestId('observability-probe-coverage-panel').textContent).toContain('unknown'),
        );
        expect(view.getByTestId('observability-probe-coverage-info').textContent).not.toContain('Partial data');
    });
});
