import {
    bootstrapMachineLocalToken,
    type CallerPrincipal,
    ensureLocalToken,
    hasExplicitHome,
    hasForwardingHeaders,
    isGenuinelyLocalIngress,
    isLoopbackBind,
    localTokenPath,
    narrowToDelegatedScopes,
    normalizeProjectPath,
    operatorPrincipal,
    readLocalToken,
    remoteAddressFromRequest,
} from '@gobing-ai/spur-app';
import { buildConfigFromEnv, getEnvVars, type SpurConfig } from '@gobing-ai/spur-config';

export { bootstrapMachineLocalToken, ensureLocalToken, hasExplicitHome, localTokenPath, readLocalToken };

/**
 * The one bearer guard behind the agent-facing protocol surfaces (task 1375): the a2a and mcp
 * modules call it per route and differ only in realm and error envelope, which arrive as the
 * `realm` option and the two body builders — the guard itself knows no surface shape and no
 * `ServerContext`, so 1376 can hook `onDenied` and 1382 can reuse it for the gateway root.
 *
 * Task 1656 R2: the guard also resolves machine-local per-caller credentials. Task 1704 R1/R2/R6:
 * one resolver accepts the unified operator token (`server.auth.tokenEnv`), the machine-local
 * operator token on genuinely loopback calls, then verified caller credentials. G94 retired the
 * per-surface legacy token and unauthenticated switch; those keys fail config loading.
 * Explicit invalid credentials fail 401; absent credentials follow the existing surface policy;
 * a verified caller outside its project limit fails 403. No actor or forwarding header grants
 * identity.
 */

/** Why a request was refused: no token variable at mount, no `Bearer ` header, a failed comparison, or a project limit. */
export type BearerDenyReason = 'missing' | 'mismatch' | 'unset' | 'forbidden';

/** The explicit protocol surface this guard protects. */
export type GuardSurface = 'mcp' | 'a2a' | 'gateway-mcp';

/** Options for `bearerGuard`: realm, token variable NAMEs, the env map, surface facts and body builders. */
export interface BearerGuardOptions {
    /** The challenge realm: 'spur-a2a' | 'spur-mcp' (1382 adds 'spur-gateway-mcp'). */
    realm: string;
    /** Explicit surface (G93 1704): mcp, a2a or gateway-mcp. */
    surface?: GuardSurface;
    /** The NAME of the unified operator token variable (`server.auth.tokenEnv`) — never the value. */
    tokenEnv?: string | null;
    /** The map token variables are read from: `bearerEnv(ctx)` at the call site. */
    env: Record<string, string | undefined>;
    /** The surface's 401 body builder (its own error envelope). */
    unauthenticated: () => unknown;
    /** The surface's 500 body builder for the misconfigured (unset token) case. */
    unconfigured: () => unknown;
    /** 403 body builder for a verified caller outside its project restriction. */
    forbidden?: (message: string) => Response;
    /** Refusal seam (1376 wires `auth.denied`); never receives token material. */
    onDenied?: (denial: { reason: BearerDenyReason; path: string }) => void;
    /** 1656 R2: resolve a per-caller credential; returns null for unknown/expired tokens. */
    resolveCaller?: (token: string) => CallerPrincipal | null;
    /** Effective target project for a project-scoped surface (raw path or canonical identity). */
    targetProject?: string | null;
    /** True only when the listener itself binds a loopback address (local credential classification). */
    listenerLoopback?: boolean;
}

/** The request facts the guard reads: Authorization header, path, Host and optional peer address. */
export interface GuardRequest {
    req: {
        header(name: string): string | undefined;
        path: string;
        raw?: Request;
    };
    /** Bun/Hono server object or `{ server }`, used for `requestIP` when `remoteAddress` is absent. */
    env?: unknown;
    /** Injected peer address (gateway adapters capture it before calling the runtime). */
    remoteAddress?: string;
}

/** One authentication outcome: a refusal Response, or the verified principal. */
export interface GuardAuthentication {
    denied: Response | null;
    principal: CallerPrincipal | null;
}

/** The guard a mount site holds: whether a credential is configured, and the per-route checks. */
export interface BearerGuard {
    /** False when no credential source is usable: the mount site warns; every request gets 500. */
    configured: boolean;
    /** The per-route check: a refusal Response, or null when the request may proceed. */
    authorize: (c: GuardRequest) => Response | null;
    /** 1656 R2: authenticate and return the verified principal (scoped caller, operator, anonymous). */
    authenticate: (c: GuardRequest) => GuardAuthentication;
}

/** The bearer token this surface accepts, from the variable `tokenEnv` names (R6). */
function requiredToken(tokenEnv: string | null | undefined, env: Record<string, string | undefined>): string | null {
    if (tokenEnv === null || tokenEnv === undefined) return null;
    // The token value reaches this process only through the configured variable; it is never
    // written to the corpus, a receipt or a log. @gobing-ai/spur-app already redacts any
    // env value whose name matches /token|secret|credential/.
    const value = env[tokenEnv];
    return value === undefined || value === '' ? null : value;
}

/** Constant-time-ish comparison: never short-circuit on the first differing byte. */
function sameToken(provided: string | undefined, expected: string): boolean {
    if (provided === undefined) return false;
    const a = new TextEncoder().encode(provided);
    const b = new TextEncoder().encode(expected);
    let diff = a.length ^ b.length;
    for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
    return diff === 0;
}

/** Extract the bearer token from the Authorization header, or undefined when absent/not Bearer. */
function bearerToken(c: GuardRequest): string | undefined {
    const header = c.req.header('Authorization') ?? '';
    if (!header.startsWith('Bearer ')) return undefined;
    const token = header.slice('Bearer '.length).trim();
    return token === '' ? undefined : token;
}

// ---- Local ingress classification ----

function remoteAddressOf(c: GuardRequest): string | undefined {
    if (c.remoteAddress !== undefined) return c.remoteAddress;
    return remoteAddressFromRequest(c.req.raw, c.env);
}

/** A call is local only when listener, remote address and Host are loopback and no forwarding header is present. */
export function isGenuinelyLocalRequest(c: GuardRequest, args: { listenerLoopback?: boolean }): boolean {
    if (args.listenerLoopback !== true) return false;
    return isGenuinelyLocalIngress({
        listenerLoopback: true,
        remoteAddress: remoteAddressOf(c),
        hostHeader: c.req.header('host'),
        forwardingHeaders: hasForwardingHeaders((name) => c.req.header(name)),
    });
}

// ---- Guard implementation ----

function callerAllowsProject(principal: CallerPrincipal, normalizedTarget: string): boolean {
    if (principal.projects === undefined) return true;
    return principal.projects.some((entry) => normalizeProjectPath(entry) === normalizedTarget);
}

/** Build the bearer guard for one protocol surface: resolves configured operator, local and caller credentials. */
export function bearerGuard(options: BearerGuardOptions): BearerGuard {
    const unifiedToken = requiredToken(options.tokenEnv, options.env);
    const anyOperatorToken = unifiedToken !== null;
    const normalizedTarget =
        options.targetProject === undefined || options.targetProject === null
            ? null
            : normalizeProjectPath(options.targetProject);
    const configuredLocalToken = readLocalToken(options.env);

    const unauthenticated = (): Response =>
        Response.json(options.unauthenticated(), {
            status: 401,
            headers: { 'WWW-Authenticate': `Bearer realm="${options.realm}"` },
        });

    const forbidden = (message: string): Response =>
        options.forbidden !== undefined
            ? options.forbidden(message)
            : Response.json({ error: { code: 'FORBIDDEN', message } }, { status: 403 });

    /** The operator, or the narrower caller a gateway forwarded under the operator credential. */
    const operator = (c: GuardRequest): CallerPrincipal =>
        narrowToDelegatedScopes(operatorPrincipal(), (name) => c.req.header(name));

    const authenticate = (c: GuardRequest): GuardAuthentication => {
        const path = c.req.path;
        const localToken = readLocalToken(options.env);
        const provided = bearerToken(c);
        const localMatch = localToken !== null && provided !== undefined && sameToken(provided, localToken);
        // No configured operator token: still accept a valid machine-local token on genuinely loopback
        // ingress (R6); everything else fails closed with the surface's unconfigured response.
        if (!anyOperatorToken) {
            if (localMatch) {
                if (isGenuinelyLocalRequest(c, { listenerLoopback: options.listenerLoopback })) {
                    return { denied: null, principal: operator(c) };
                }
                options.onDenied?.({ reason: 'mismatch', path });
                return { denied: unauthenticated(), principal: null };
            }
            options.onDenied?.({ reason: 'unset', path });
            return { denied: Response.json(options.unconfigured(), { status: 500 }), principal: null };
        }
        if (provided === undefined) {
            options.onDenied?.({ reason: 'missing', path });
            return { denied: unauthenticated(), principal: null };
        }
        if (unifiedToken !== null && sameToken(provided, unifiedToken)) {
            return { denied: null, principal: operator(c) };
        }
        // Machine-local operator token: genuinely loopback ingress only.
        if (localToken !== null && sameToken(provided, localToken)) {
            if (isGenuinelyLocalRequest(c, { listenerLoopback: options.listenerLoopback })) {
                return { denied: null, principal: operator(c) };
            }
            options.onDenied?.({ reason: 'mismatch', path });
            return { denied: unauthenticated(), principal: null };
        }
        // An unconfigured surface keeps its existing loud 500 for every other credential.
        const caller = options.resolveCaller?.(provided) ?? null;
        if (caller !== null) {
            if (normalizedTarget !== null && !callerAllowsProject(caller, normalizedTarget)) {
                options.onDenied?.({ reason: 'forbidden', path });
                return {
                    denied: forbidden('caller credential is not permitted for the requested project'),
                    principal: null,
                };
            }
            return { denied: null, principal: caller };
        }
        options.onDenied?.({ reason: 'mismatch', path });
        return { denied: unauthenticated(), principal: null };
    };

    return {
        configured: anyOperatorToken || configuredLocalToken !== null,
        authorize: (c) => authenticate(c).denied,
        authenticate,
    };
}

/** The environment the token variable is read from: an injected map, else the sanctioned funnel. */
export function bearerEnv(ctx: object): Record<string, string | undefined> {
    // `env` is an options-level injection (CreateServerContextOptions), not declared on
    // ServerContext — same cast the a2a/mcp modules carried before this extraction.
    const injected = (ctx as { env?: Record<string, string | undefined> }).env;
    return injected ?? getEnvVars();
}

/**
 * Effective auth facts for a project surface: the unified operator token variable NAME
 * (`server.auth.tokenEnv`) and whether the listener bind is loopback. The bound
 * `ctx.listenerHost` (`startServer` `options.host`, including `spur self serve --host`) decides
 * locality; the configured `server.host` is only the fallback for embedded/test contexts. A
 * config that cannot be resolved fails closed: no unified token and no local-listener
 * classification.
 */
export function listenerAuthSettings(
    ctx: object,
    env: Record<string, string | undefined>,
): { tokenEnv: string | null; listenerLoopback: boolean } {
    const {
        spurConfig = null,
        listenerHost,
        bootConfig,
    } = ctx as {
        spurConfig?: Pick<SpurConfig, 'server'> | null;
        listenerHost?: string;
        bootConfig?: () => { auth?: { tokenEnv: string | null } } | undefined;
    };
    // The resolved boot config (derived from the same env + config) already carries the unified
    // token variable name; the env/config path remains the fallback for contexts without it.
    const bootTokenEnv = typeof bootConfig === 'function' ? (bootConfig()?.auth?.tokenEnv ?? null) : null;
    try {
        const config = buildConfigFromEnv(env, spurConfig);
        return {
            tokenEnv: bootTokenEnv ?? config.server.auth?.tokenEnv ?? null,
            listenerLoopback: isLoopbackBind(listenerHost ?? config.server.host),
        };
    } catch {
        return { tokenEnv: bootTokenEnv, listenerLoopback: false };
    }
}
