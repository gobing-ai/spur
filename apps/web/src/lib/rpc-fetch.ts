import { closeAllEventSources } from './event-sources';

// ── Injectable fetch seam for tests ───────────────────────────────────
// Tests inject a mock fetch via setFetchForTesting instead of mutating
// globalThis.fetch. This keeps the no-globalthis-fetch-mutation rule
// enforceable (http-boundaries.yaml strict preset). ADR-005 §4 Type Seam.
let _testFetch: typeof fetch | undefined;

/** Event dispatched when a 401 response means the Board must show the sign-in view. */
export const AUTH_REQUIRED_EVENT = 'spur-auth-required';
/** Event dispatched by stream errors asking the auth gate to probe the session once. */
export const AUTH_CHECK_EVENT = 'spur-auth-check';

function dispatchBoardEvent(name: string): void {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
    window.dispatchEvent(new Event(name));
}

/** Shared 401 handling: close tracked streams and show the sign-in view. */
export function notifyAuthRequired(): void {
    closeAllEventSources();
    dispatchBoardEvent(AUTH_REQUIRED_EVENT);
}

/** Ask the mounted auth gate to probe the session (stream error gave no HTTP status). */
export function requestAuthCheck(): void {
    dispatchBoardEvent(AUTH_CHECK_EVENT);
}

/** Replace the fetch implementation for the current test. Call resetFetchForTesting in afterEach. */
export function setFetchForTesting(fn: typeof fetch): void {
    _testFetch = fn;
}

/** Restore the platform fetch after a test. */
export function resetFetchForTesting(): void {
    _testFetch = undefined;
}

/** Default abort deadline for board API calls, in milliseconds. */
export const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

/**
 * Timeout-wrapped fetch — aborts via `AbortController` after `ms` (default 30s).
 */
export function fetchWithTimeout(request: Request, ms = DEFAULT_FETCH_TIMEOUT_MS): Promise<Response> {
    const controller = new AbortController();
    const handle = setTimeout(
        () => controller.abort(new DOMException(`Request timed out after ${ms}ms`, 'TimeoutError')),
        ms,
    );
    const origSignal = request.signal;
    const onAbort = () => controller.abort(origSignal.reason);
    if (origSignal.aborted) onAbort();
    else origSignal.addEventListener('abort', onAbort, { once: true });
    const req = new Request(request, { signal: controller.signal });
    const fetcher = _testFetch ?? fetch;
    return fetcher(req)
        .finally(() => {
            clearTimeout(handle);
            origSignal.removeEventListener('abort', onAbort);
        })
        .then((response) => {
            if (response.status === 401) notifyAuthRequired();
            return response;
        });
}

/**
 * Adapter: matches OpenAPILink's fetch signature and delegates to fetchWithTimeout.
 */
export function apiFetchWithTimeout(request: Request): Promise<Response> {
    return fetchWithTimeout(request, DEFAULT_FETCH_TIMEOUT_MS);
}
