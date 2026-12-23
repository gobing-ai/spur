registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useMediaQuery } from '../../src/lib/use-media-query';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';

afterAll(teardownHappyDom);

const original = globalThis.matchMedia;
afterEach(() => {
    cleanup();
    globalThis.matchMedia = original;
});

test('reads the query, follows its changes and stops listening on unmount', () => {
    const listeners = new Set<(event: { matches: boolean }) => void>();
    globalThis.matchMedia = ((media: string) => ({
        media,
        matches: media === '(max-width: 639px)',
        addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
    })) as unknown as typeof globalThis.matchMedia;

    const { result, unmount } = renderHook(() => useMediaQuery('(max-width: 639px)'));
    expect(result.current).toBe(true);
    act(() => {
        for (const listener of listeners) listener({ matches: false });
    });
    expect(result.current).toBe(false);
    unmount();
    expect(listeners.size).toBe(0);
});

test('is false where matchMedia is missing', () => {
    // @ts-expect-error an environment without matchMedia
    globalThis.matchMedia = undefined;
    expect(renderHook(() => useMediaQuery('(max-width: 639px)')).result.current).toBe(false);
});
