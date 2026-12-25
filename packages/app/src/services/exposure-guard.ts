import { buildConfigFromEnv, type SpurConfig } from '@gobing-ai/spur-config';

/**
 * Fail-closed exposure policy (task 1656 R1): an external listener or a gateway forwarding path
 * must never expose an MCP/A2A surface that an unauthenticated caller can reach.
 *
 * The bind address is the ONLY exposure signal: an attacker-controlled `Host`/`X-Forwarded-Host`
 * header never flips a loopback listener into "external" (that would be a request-shape policy,
 * not a bind policy). `localhost`, `127.0.0.0/8`, `::1` and IPv4-mapped loopback are loopback;
 * every other address — including wildcards (`0.0.0.0`, `::`) and unparsable values — is external.
 */

export type ExposedSurface = 'mcp' | 'a2a';

/** One exposed surface as configured at a listener (the surface's own switch; unified token authenticates it). */
export interface SurfaceExposure {
    surface: ExposedSurface;
    enabled: boolean;
}

const IPV4_HOST = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLoopbackIpv4(host: string): boolean | null {
    const match = IPV4_HOST.exec(host);
    if (match === null) return null;
    const octets = match.slice(1, 5).map((part) => Number(part));
    if (octets.some((octet) => !Number.isInteger(octet) || octet > 255)) return null;
    return octets[0] === 127;
}

function isLoopbackIpv6(host: string): boolean {
    const expanded = host.toLowerCase();
    return (
        expanded === '::1' ||
        expanded === '0:0:0:0:0:0:0:1' ||
        expanded === '::ffff:7f00:1' ||
        expanded === '::ffff:127.0.0.1' ||
        expanded === '0:0:0:0:0:ffff:7f00:1' ||
        expanded === '0:0:0:0:0:ffff:127.0.0.1'
    );
}

/** True only for parsed loopback addresses; wildcard, unknown and external values are false. */
export function isLoopbackBind(host: string): boolean {
    const raw = host.trim().toLowerCase();
    const unwrapped = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
    if (unwrapped === 'localhost') return true;
    const v4 = isLoopbackIpv4(unwrapped);
    if (v4 !== null) return v4;
    if (unwrapped.includes(':')) return isLoopbackIpv6(unwrapped);
    return false;
}

function tokenPresent(tokenEnv: string | null | undefined, env: Record<string, string | undefined>): boolean {
    if (typeof tokenEnv !== 'string' || tokenEnv === '') return false;
    const value = env[tokenEnv];
    return typeof value === 'string' && value !== '';
}

/** The refusal message for one surface: names the surface, the address and the config remedy. */
function surfaceViolation(
    surface: ExposedSurface,
    host: string,
    item: SurfaceExposure,
    env: Record<string, string | undefined>,
    configPrefix: string,
    unifiedTokenEnv: string | null | undefined,
): string | null {
    if (!item.enabled) return null;
    if (tokenPresent(unifiedTokenEnv, env)) return null;
    const keys = `${configPrefix}.${surface}`;
    const named =
        typeof unifiedTokenEnv === 'string' && unifiedTokenEnv !== '' ? ` (${unifiedTokenEnv} is unset or empty)` : '';
    return (
        `refusing external listener on "${host}": ${keys} is enabled but server.auth.tokenEnv has no token${named} — ` +
        'set the variable named by server.auth.tokenEnv to a non-empty operator token and restart, or bind a loopback host'
    );
}

/** Every exposure refusal for a listener about to bind `host` (empty means safe to bind). */
export function exposureViolations(args: {
    host: string;
    surfaces: readonly SurfaceExposure[];
    env: Record<string, string | undefined>;
    configPrefix?: string;
    /** NAME of the unified operator token variable (`server.auth.tokenEnv`); its value lives in `env`. */
    authTokenEnv?: string | null;
}): string[] {
    if (isLoopbackBind(args.host)) return [];
    const prefix = args.configPrefix ?? 'server';
    const out: string[] = [];
    for (const item of args.surfaces) {
        const violation = surfaceViolation(item.surface, args.host, item, args.env, prefix, args.authTokenEnv);
        if (violation !== null) out.push(violation);
    }
    return out;
}

/** Throw one actionable error listing every violation; a clean configuration returns void. */
export function assertSafeListenerExposure(args: {
    host: string;
    surfaces: readonly SurfaceExposure[];
    env: Record<string, string | undefined>;
    configPrefix?: string;
    authTokenEnv?: string | null;
}): void {
    const violations = exposureViolations(args);
    if (violations.length > 0) throw new Error(violations.join('; '));
}

/**
 * Gateway forwarding exposure check (task 1656 R1): the effective configuration of the target
 * project is validated for the surface a gateway route is about to forward, regardless of the
 * gateway's own bind address — a loopback gateway is still an ingress when it is tunnelled.
 * `config` is the project's loaded config (null reads as env-only defaults).
 */
export function forwardingExposureViolation(args: {
    surface: ExposedSurface;
    projectName: string;
    config: Pick<SpurConfig, 'server'> | null;
    env: Record<string, string | undefined>;
}): string | null {
    let effective: ReturnType<typeof buildConfigFromEnv>;
    try {
        effective = buildConfigFromEnv(args.env, args.config);
    } catch (error) {
        // A config that fails validation is exactly the unsafe case: refuse closed, never forward.
        const reason = error instanceof Error ? error.message : String(error);
        return (
            `refusing to forward the ${args.surface.toUpperCase()} route to project "${args.projectName}": its ` +
            `server.${args.surface} configuration is invalid (${reason.split('\n')[0]})`
        );
    }
    const surfaceConfig = effective.server[args.surface];
    const label = args.surface.toUpperCase();
    if (surfaceConfig.enabled !== true) return null;
    const unifiedTokenEnv = effective.server.auth?.tokenEnv ?? null;
    if (tokenPresent(unifiedTokenEnv, args.env)) return null;
    const named = unifiedTokenEnv === null || unifiedTokenEnv === '' ? '' : ` (${unifiedTokenEnv} is unset or empty)`;
    return (
        `refusing to forward the ${label} route to project "${args.projectName}": its ` +
        `server.auth.tokenEnv has no token${named} — ` +
        `set the variable named by server.auth.tokenEnv for that project, or disable server.${args.surface}.enabled`
    );
}
