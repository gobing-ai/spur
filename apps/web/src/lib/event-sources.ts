/**
 * Browser-owned EventSource tracking (G93 1706 R3): every stream the Board opens registers here so
 * sign-out and authentication loss close all of them immediately, not on the next reconnect timer.
 */
const tracked = new Set<EventSource>();

/** Register one EventSource; returns an untrack cleanup for the owner's normal close path. */
export function trackEventSource(source: EventSource): () => void {
    tracked.add(source);
    return () => {
        tracked.delete(source);
    };
}

/** Remove a source from the registry without closing it. */
export function untrackEventSource(source: EventSource): void {
    tracked.delete(source);
}

/** Close every tracked EventSource immediately (sign-out and unauthorized teardown). */
export function closeAllEventSources(): void {
    for (const source of [...tracked]) {
        tracked.delete(source);
        try {
            source.close();
        } catch {
            // Already closed.
        }
    }
}

/** Test seam: number of tracked sources. */
export function trackedEventSourceCount(): number {
    return tracked.size;
}
