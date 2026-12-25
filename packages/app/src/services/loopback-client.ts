import { getEnvVars } from '@gobing-ai/spur-config';
import { isLoopbackBind } from './exposure-guard';
import { readLocalToken } from './local-token';

/**
 * App-owned loopback HTTP client helper (G93 1705 R5): Spur's own commands, services and
 * scripts add the machine-local token to requests aimed at a loopback listener and never to any
 * other host. A redirect is refused whenever the credential was attached, so the token cannot
 * travel to a different authority.
 */

export interface LoopbackAuthOptions {
    /** Environment the machine-local token is read from; defaults to the process env funnel. */
    env?: Record<string, string | undefined>;
    /** Explicit token override (`null` sends none); omitted reads the local token file. */
    token?: string | null;
}

/** True only for an http(s) URL whose hostname is loopback (localhost, 127/8, ::1). */
export function isLoopbackHttpUrl(input: string | URL): boolean {
    let url: URL;
    try {
        url = input instanceof URL ? input : new URL(input);
    } catch {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return isLoopbackBind(url.hostname);
}

/** The machine-local Authorization header value for `url`, or null when not loopback/token absent. */
export function loopbackAuthorization(url: string | URL, options: LoopbackAuthOptions = {}): string | null {
    if (!isLoopbackHttpUrl(url)) return null;
    const token = options.token !== undefined ? options.token : readLocalToken(options.env ?? getEnvVars());
    return token === null || token === '' ? null : `Bearer ${token}`;
}

/** Default Authorization header map for a loopback target (empty for any other host). */
export function loopbackAuthHeaders(url: string | URL, options: LoopbackAuthOptions = {}): Record<string, string> {
    const authorization = loopbackAuthorization(url, options);
    return authorization === null ? {} : { authorization };
}

function requestUrl(input: unknown): string {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.toString();
    if (input instanceof Request) return input.url;
    return String(input);
}

/** Any fetch-shaped implementation (narrower mocks and the platform fetch both fit). */
type FetchLike = (...args: never[]) => Promise<Response>;

/**
 * Wrap a fetch implementation: loopback targets get the machine-local bearer when no
 * Authorization header is present, and any credential-bearing request refuses redirects.
 * Non-loopback targets pass through untouched with no token.
 */
export function loopbackFetch<F extends FetchLike>(
    fetchImpl: F = fetch as unknown as F,
    options: LoopbackAuthOptions = {},
): F {
    const wrapped = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = requestUrl(input);
        if (!isLoopbackHttpUrl(url)) return fetchImpl(input as never, init as never);
        const sourceHeaders =
            init?.headers !== undefined ? init.headers : input instanceof Request ? input.headers : undefined;
        const headers = new Headers(sourceHeaders);
        let attached = false;
        if (!headers.has('authorization')) {
            const authorization = loopbackAuthorization(url, options);
            if (authorization !== null) {
                headers.set('authorization', authorization);
                attached = true;
            }
        }
        if (!attached && init === undefined && input instanceof Request) return fetchImpl(input as never);
        const nextInit: RequestInit = { ...init, headers };
        if (attached) nextInit.redirect = 'error';
        return fetchImpl(input as never, nextInit as never);
    };
    return wrapped as unknown as F;
}
