import { isLoopbackBind } from './exposure-guard';

/**
 * Local ingress classification shared by the project API guard and the gateway (G93 1705 R2):
 * a call is local only when the listener, remote address and `Host` are loopback and no
 * forwarding header is present. Everything else — including tunnel traffic — is external.
 */

/** The header names whose presence marks client ingress forwarding provenance. */
export const FORWARDING_HEADER_NAMES = [
    'forwarded',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-port',
    'x-forwarded-prefix',
    'x-real-ip',
    'x-client-ip',
    'via',
] as const;

/** True when the request carries any forwarding header (case-insensitive header lookup). */
export function hasForwardingHeaders(getHeader: (name: string) => string | undefined): boolean {
    return FORWARDING_HEADER_NAMES.some((name) => getHeader(name) !== undefined);
}

/** The hostname of an HTTP `Host` header, or undefined when the header is absent/blank. */
export function hostHeaderHostname(host: string | undefined): string | undefined {
    const trimmed = host?.trim();
    if (trimmed === undefined || trimmed === '') return undefined;
    if (trimmed.startsWith('[')) {
        const end = trimmed.indexOf(']');
        return end > 1 ? trimmed.slice(1, end) : undefined;
    }
    const firstColon = trimmed.indexOf(':');
    const lastColon = trimmed.lastIndexOf(':');
    if (firstColon > 0 && firstColon === lastColon) return trimmed.slice(0, firstColon);
    return trimmed;
}

/** Loopback socket address check; an IPv6 zone suffix is ignored. */
export function isLoopbackRemoteAddress(address: string | undefined): boolean {
    if (address === undefined || address === '') return false;
    return isLoopbackBind(address.replace(/%.*$/, ''));
}

/** The ingress facts that decide locality; all must be loopback/local for a genuinely local call. */
export interface IngressFacts {
    listenerLoopback: boolean;
    remoteAddress: string | undefined;
    hostHeader: string | undefined;
    forwardingHeaders: boolean;
}

/** A call is local only when listener, remote address and Host are loopback and no forwarding header is present. */
export function isGenuinelyLocalIngress(facts: IngressFacts): boolean {
    if (facts.listenerLoopback !== true) return false;
    if (facts.forwardingHeaders) return false;
    const hostname = hostHeaderHostname(facts.hostHeader);
    if (hostname === undefined || !isLoopbackBind(hostname)) return false;
    return isLoopbackRemoteAddress(facts.remoteAddress);
}

/**
 * Read the socket peer address from a Bun/Hono request env: accepts the server object directly or
 * `{ server }`. Returns undefined when the runtime exposes no requestIP (unknown provenance).
 */
export function remoteAddressFromRequest(raw: Request | undefined, env: unknown): string | undefined {
    if (raw === undefined) return undefined;
    const server =
        env !== null && typeof env === 'object' && 'server' in env ? (env as { server?: unknown }).server : env;
    const requestIP = (server as { requestIP?: unknown } | null | undefined)?.requestIP;
    if (typeof requestIP !== 'function') return undefined;
    try {
        const info = (requestIP as (request: Request) => unknown).call(server, raw);
        if (info !== null && typeof info === 'object' && typeof (info as { address?: unknown }).address === 'string') {
            return (info as { address: string }).address;
        }
    } catch {
        return undefined;
    }
    return undefined;
}

/** Extract the bearer token from an Authorization header, or undefined when absent/not Bearer. */
export function extractBearerToken(header: string | null | undefined): string | undefined {
    if (header === null || header === undefined) return undefined;
    if (!header.startsWith('Bearer ')) return undefined;
    const token = header.slice('Bearer '.length).trim();
    return token === '' ? undefined : token;
}
