import { afterEach, describe, expect, test } from 'bun:test';
import {
    closeAllEventSources,
    trackEventSource,
    trackedEventSourceCount,
    untrackEventSource,
} from '../../src/lib/event-sources';

afterEach(() => closeAllEventSources());

function fakeSource(closed: string[]): EventSource {
    return {
        close: () => closed.push('closed'),
    } as unknown as EventSource;
}

describe('browser EventSource tracking (G93 1706 R3)', () => {
    test('tracks opened sources, untracks cleanly, and closes every tracked source immediately', () => {
        const closed: string[] = [];
        const first = fakeSource(closed);
        const second = fakeSource(closed);
        const untrackFirst = trackEventSource(first);
        trackEventSource(second);
        expect(trackedEventSourceCount()).toBe(2);
        untrackFirst();
        expect(trackedEventSourceCount()).toBe(1);
        closeAllEventSources();
        expect(closed).toEqual(['closed']);
        expect(trackedEventSourceCount()).toBe(0);
    });

    test('untrack removes a source without closing it', () => {
        const closed: string[] = [];
        const source = fakeSource(closed);
        trackEventSource(source);
        untrackEventSource(source);
        expect(trackedEventSourceCount()).toBe(0);
        expect(closed).toEqual([]);
    });
});
