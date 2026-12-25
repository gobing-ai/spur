/**
 * Shared SSE stream helpers used by team live-tail and events planning streams.
 * One keepalive implementation so the two modules cannot drift (task 0241 R8).
 */

/** SSE heartbeat interval; tests may shorten it to prove keepalive revalidation. */
const DEFAULT_SSE_KEEPALIVE_INTERVAL_MS = 15_000;
let keepaliveIntervalMs = DEFAULT_SSE_KEEPALIVE_INTERVAL_MS;

/** Current keepalive interval in milliseconds. */
export function sseKeepaliveIntervalMs(): number {
    return keepaliveIntervalMs;
}

/** Test seam: override the keepalive interval (undefined restores 15s). */
export function setSseKeepaliveIntervalMsForTests(ms: number | undefined): void {
    keepaliveIntervalMs = ms ?? DEFAULT_SSE_KEEPALIVE_INTERVAL_MS;
}

/** Keepalive revalidation hook: returns false (and runs onUnauthorized) when access ended. */
export interface SseKeepaliveGuard {
    stillAuthorized: () => boolean;
    onUnauthorized: () => void;
}

/** SSE heartbeat — revalidates the opening credential, then enqueues a keepalive comment unless closed. */
export function sendSseKeepalive(
    closed: { current: boolean },
    controller: ReadableStreamDefaultController,
    encoder: TextEncoder,
    guard?: SseKeepaliveGuard,
): void {
    if (closed.current) return;
    if (guard !== undefined && !guard.stillAuthorized()) {
        guard.onUnauthorized();
        return;
    }
    try {
        controller.enqueue(encoder.encode(': keepalive\n\n'));
    } catch {
        // Controller already closed.
    }
}

/** Enqueue a framed SSE `data:` payload; returns false when the controller is closed. */
export function enqueueSseFrame(
    closed: { current: boolean },
    controller: ReadableStreamDefaultController,
    encoder: TextEncoder,
    frame: unknown,
): boolean {
    if (closed.current) return false;
    try {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
        return true;
    } catch {
        return false;
    }
}
