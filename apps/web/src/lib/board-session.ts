import { closeAllEventSources } from './event-sources';
import { resolveApiUrl } from './rpc-client';
import { fetchWithTimeout, notifyAuthRequired } from './rpc-fetch';

/**
 * Board sign-out (G93 1706 R3): close every tracked EventSource immediately, ask the server to
 * clear the HttpOnly session cookie with `DELETE /api/session`, then show the sign-in view.
 * Never sends or reads credential values.
 */
export async function signOutBoard(): Promise<void> {
    closeAllEventSources();
    try {
        await fetchWithTimeout(
            new Request(`${resolveApiUrl()}/session`, {
                method: 'DELETE',
                credentials: 'same-origin',
            }),
        );
    } catch {
        // The sign-in view still opens; the cookie expires on its own when the server is down.
    } finally {
        notifyAuthRequired();
    }
}
